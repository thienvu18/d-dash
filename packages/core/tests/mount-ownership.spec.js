import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdapterRegistry, createDashboardRuntime } from "../dist/index.js";

function setup(delay) {
  const registry = createAdapterRegistry();
  const waiting = Promise.withResolvers();
  const release = Promise.withResolvers();
  const queries = [], renders = [], subscriptions = [], removed = [], resizes = [];
  const handlers = new Map();
  const signals = [];
  registry.registerGrid({
    id: "grid",
    applyLayout(_, target) {
      if (target === "A" && delay === "layout") {
        waiting.resolve();
        return release.promise;
      }
    },
    async subscribeLayoutChanges(target, handler) {
      subscriptions.push(target);
      if (target === "A" && delay === "subscription") {
        waiting.resolve();
        await release.promise;
      }
      handlers.set(target, handler);
      return () => {
        removed.push(target);
        handlers.delete(target);
      };
    },
  });
  registry.registerDatasource({
    id: "ds",
    query(_, context) {
      queries.push(context.traceId);
      if (delay === "query" && context.traceId === "A") {
        signals.push(context.signal);
        waiting.resolve();
        return release.promise;
      }
      return { status: "success", frames: [] };
    },
  });
  registry.registerVisualization({
    type: "vis",
    render(request, target) { renders.push([request.context.traceId, target]); },
    resize(target) { resizes.push(target); },
  });
  const runtime = createDashboardRuntime({ registry, maxConcurrentWidgets: 1 });
  const widgets = [{
    id: "w", layoutId: "w", datasource: "ds", query: { metric: "m" }, visualization: { type: "vis" },
  }];
  if (delay === "query") widgets.push({ ...widgets[0], id: "w2", layoutId: "w2" });
  const session = {
    dashboard: { dashboardId: "d", widgets, layout: [] }, widgets,
    dashboardTimeRange: { from: 1, to: 2, source: "dashboard" },
  };
  function mount(target, scope, register = true) {
    if (register) runtime.registerWidgetTargets(Object.fromEntries(widgets.map(w => [w.id, target])), { scope });
    return runtime.mountDashboard({
      session, scope, gridId: "grid", gridTarget: target, context: { traceId: target },
    });
  }
  const resize = target => handlers.get(target)([{ widgetId: "w" }]);
  return { runtime, session, mount, waiting: waiting.promise, resume: release.resolve, signals, queries, renders, subscriptions, removed, resize, resizes };
}

for (const [id, delay] of [["RT59", "layout"], ["RT60", "subscription"]]) {
  test(`${id} replacing a mount during ${delay} cancels it without touching the new grid`, async () => {
    const app = setup(delay);
    const pending = app.mount("A");
    await app.waiting;
    const current = await app.mount("B");
    app.resume();
    const old = await pending;
    assert.deepEqual(old.widgetResults, [{ widgetId: "w", status: "cancelled" }]);
    assert.equal(current.widgetResults[0].status, "fulfilled");
    assert.deepEqual(app.queries, ["B"]);
    assert.deepEqual(app.renders, [["B", "B"]]);
    assert.deepEqual(app.subscriptions, delay === "layout" ? ["B"] : ["A", "B"]);
    assert.deepEqual(app.removed, delay === "layout" ? [] : ["A"]);
    old.unmount();
    app.resize("B");
    assert.deepEqual(app.resizes, ["B"]);
    current.unmount();
    assert.deepEqual(app.removed, app.subscriptions);
  });
}

test("RT59 late cleanup preserves an existing target reused by the replacement grid", async () => {
  const app = setup("layout");
  const pending = app.mount("A");
  await app.waiting;
  const current = await app.mount("B", undefined, false);
  app.resume();
  const old = await pending;
  assert.equal(old.widgetResults[0].status, "cancelled");
  assert.deepEqual(app.renders, [["B", "A"]]);
  app.resize("B");
  assert.deepEqual(app.resizes, ["A"]);
  current.unmount();
});

test("RT59 replacing a mount cancels active and queued widgets and releases capacity", async () => {
  const app = setup("query");
  const pending = app.mount("A");
  await app.waiting;
  const replacement = app.mount("B");
  await new Promise(resolve => setImmediate(resolve));
  const queriesBeforeRelease = [...app.queries];
  const aborted = app.signals[0].aborted;
  app.resume({ status: "success", frames: [] });
  const [old, current] = await Promise.all([pending, replacement]);
  assert.deepEqual(queriesBeforeRelease, ["A", "B", "B"]);
  assert.equal(aborted, true);
  assert.deepEqual(old.widgetResults.map(x => x.status), ["cancelled", "cancelled"]);
  assert.deepEqual(current.widgetResults.map(x => x.status), ["fulfilled", "fulfilled"]);
  assert.deepEqual(app.queries, ["A", "B", "B"]);
  assert.deepEqual(app.renders, [["B", "B"], ["B", "B"]]);
  old.unmount();
  app.resize("B");
  assert.deepEqual(app.resizes, ["B"]);
  current.unmount();
});

test("RT61 concurrent mounts with distinct scopes render and resize independently", async () => {
  const app = setup("layout");
  const pending = app.mount("A", {});
  await app.waiting;
  const second = await app.mount("B", {});
  app.resume();
  const first = await pending;
  assert.equal(first.widgetResults[0].status, "fulfilled");
  assert.equal(second.widgetResults[0].status, "fulfilled");
  assert.deepEqual(app.queries, ["B", "A"]);
  assert.deepEqual(app.renders, [["B", "B"], ["A", "A"]]);
  app.resize("A");
  first.unmount();
  app.resize("B");
  assert.deepEqual(app.resizes, ["A", "B"]);
  second.unmount();
  assert.deepEqual(app.removed, ["A", "B"]);
});

test("RT63 an unknown replacement grid leaves the current target and resize listener intact", async () => {
  const app = setup();
  const current = await app.mount("A");
  await assert.rejects(app.runtime.mountDashboard({
    session: app.session, gridId: "missing", gridTarget: "B", context: { traceId: "B" },
  }), { code: "REGISTRY_ADAPTER_NOT_FOUND" });
  app.resize("A");
  const refreshed = await app.runtime.executeWidget({
    session: app.session, widgetId: "w", context: { traceId: "refresh" },
  });
  assert.equal(refreshed.status, "fulfilled");
  assert.deepEqual(app.renders, [["A", "A"], ["refresh", "A"]]);
  assert.deepEqual(app.resizes, ["A"]);
  current.unmount();
});

test("the caller can unregister its target after an explicit retry and unmount", async () => {
  const { runtime, session, mount, renders, removed } = setup();
  const scope = {};
  const target = {};
  const unregister = runtime.registerWidgetTargets({ w: target }, { scope });
  const current = await mount("A", scope, false);
  const retry = { session, scope, widgetId: "w", context: { traceId: "retry" } };
  assert.equal((await runtime.executeWidget({ ...retry, target })).status, "fulfilled");

  current.unmount();
  assert.deepEqual(removed, ["A"]);
  assert.equal((await runtime.executeWidget(retry)).status, "fulfilled");
  unregister();
  assert.equal((await runtime.executeWidget(retry)).error.code, "RUNTIME_TARGET_MISSING");
  assert.deepEqual(renders, [["A", target], ["retry", target], ["retry", target]]);
});
