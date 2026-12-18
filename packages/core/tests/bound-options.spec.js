import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdapterRegistry, createDashboardRuntime } from "../dist/index.js";

const context = { traceId: "test" };
const ok = { status: "success", frames: [] };

function setup(ids, variables = [], query = () => ok) {
  const registry = createAdapterRegistry();
  const events = [], targets = [];
  registry.registerDatasource({ id: "ds", query });
  registry.registerVisualization({
    type: "vis",
    render(_, target) { targets.push(target); },
  });
  const runtime = createDashboardRuntime({
    registry, maxConcurrentWidgets: 1, onEvent: event => events.push(event),
  });
  const widgets = ids.map(id => ({
    id, layoutId: id, datasource: "ds", query: { metric: id }, visualization: { type: "vis" },
  }));
  const bound = runtime.createBoundSession({
    dashboard: { dashboardId: "d", widgets, variables }, widgets,
    dashboardTimeRange: { from: 1, to: 2, source: "dashboard" },
    resolvedVariables: { previous: "value" },
  });
  return { bound, runtime, events, targets };
}

test("bound variable update renders only in the supplied scope", async () => {
  const { bound, targets } = setup(["a"]);
  const scope = {};
  bound.registerWidgetTargets({ a: "other" });
  bound.registerWidgetTargets({ a: "mine" }, { scope });
  await bound.updateVariables({}, context, { scope });
  assert.deepEqual(targets, ["mine"]);
});

test("bound variable update forwards run ID, priority and dependencies", async () => {
  const { bound, events, targets } = setup(["a", "b", "c"]);
  bound.registerWidgetTargets({ a: "a", b: "b", c: "c" });
  await bound.updateVariables({}, context, {
    runId: "update", priority: ["a", "c", "b"], dependencies: { a: ["c"] },
  });
  assert.deepEqual(targets, ["c", "a", "b"]);
  assert.ok(events.every(event => event.runId === "update"));
});

const variables = ["first", "second"].map(name => ({
  name, type: "query", datasource: "ds", query: name,
}));

test("cancelled variable update cannot mutate the session or execute widgets", async () => {
  const controller = new AbortController();
  const gate = Promise.withResolvers();
  const { bound, targets } = setup(["a"], variables, () => gate.promise);
  bound.registerWidgetTargets({ a: "a" });
  const pending = bound.updateVariables({}, context, { signal: controller.signal });
  controller.abort();
  gate.resolve(ok);
  assert.deepEqual(await pending, [{ widgetId: "a", status: "cancelled" }]);
  assert.deepEqual(bound.session.resolvedVariables, { previous: "value" });
  assert.deepEqual(targets, []);
});

for (const outcome of ["reject", "resolve"]) {
  test(`aborting a variable query stops subsequent queries after late ${outcome}`, async () => {
    const controller = new AbortController();
    const calls = [];
    const gate = Promise.withResolvers();
    const { runtime, bound } = setup([], variables, (request, ctx) => {
      calls.push([request.metric, ctx.signal]);
      return gate.promise;
    });
    const pending = runtime.resolveVariables(bound.session, {}, controller.signal);
    controller.abort();
    gate[outcome](outcome === "resolve" ? ok : new Error("transport cancelled"));
    await assert.rejects(pending, { name: "AbortError" });
    assert.deepEqual(calls, [["first", controller.signal]]);
  });
}
