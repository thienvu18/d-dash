import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdapterRegistry, createDashboardRuntime } from "../dist/index.js";

const ok = { status: "success", frames: [] };
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(ids, options = {}) {
  const registry = createAdapterRegistry();
  const events = [], calls = [], targets = [];
  const datasource = {
    id: "ds",
    query(request, context) {
      calls.push([request.metric, context.signal, request.timeRange]);
      return options.query?.(request.metric) ?? ok;
    },
  };
  registry.registerDatasource(datasource);
  registry.registerVisualization({
    type: "vis",
    render(request, target) {
      targets.push(target);
      return options.render?.(target);
    },
    resize(target) { targets.push(target); },
  });
  const runtime = createDashboardRuntime({
    registry, onEvent: e => { events.push(e); return options.onEvent?.(e); },
    maxConcurrentWidgets: options.limit, widgetTimeoutMs: options.timeout,
    now: () => 1234,
  });
  const widgets = ids.map(id => ({
    id, layoutId: id, datasource: "ds", query: { metric: id }, visualization: { type: "vis" },
  }));
  const session = {
    dashboard: { dashboardId: "d", widgets, layout: [] }, widgets,
    dashboardTimeRange: { from: 1, to: 2, source: "dashboard" },
  };
  const input = { session, context: { traceId: "test" } };
  const register = () => runtime.registerWidgetTargets(Object.fromEntries(ids.map(id => [id, id])));
  return { runtime, register, registry, input, events, calls, targets };
}

async function replaceQueuedTarget() {
  const gate = Promise.withResolvers();
  const { runtime, input, targets } = setup(["w"], { limit: 1, query: () => gate.promise });
  const request = { ...input, scope: {}, widgetId: "w" };
  const capture = runtime.collectWidgetFrames(input);
  const queued = runtime.executeWidget({ ...request, target: "A" });
  const unregister = runtime.registerWidgetTargets({ w: "B" }, { scope: request.scope });
  gate.resolve(ok);
  await capture;
  assert.equal((await queued).status, "fulfilled");
  assert.deepEqual(targets, ["A"]);
  return { runtime, request, unregister, targets };
}

test("RT67 a queued explicit target cannot replace a newer registration", async () => {
  const { runtime, request, targets } = await replaceQueuedTarget();
  assert.equal((await runtime.executeWidget(request)).status, "fulfilled");
  assert.deepEqual(targets, ["A", "B"]);
});

test("RT68 removing the newer registration does not revive a queued target", async () => {
  const { runtime, request, unregister, targets } = await replaceQueuedTarget();
  unregister();
  const result = await runtime.executeWidget(request);
  assert.equal(result.status, "rejected");
  assert.equal(result.error.code, "RUNTIME_TARGET_MISSING");
  assert.deepEqual(targets, ["A"]);
});

test("RT69 a pre-aborted explicit target leaves the registration intact", async () => {
  const { runtime, input, targets, register } = setup(["w"]);
  register();
  const request = { ...input, widgetId: "w" };
  const result = await runtime.executeWidget({ ...request, target: "A", signal: AbortSignal.abort() });
  assert.equal(result.status, "cancelled");
  assert.equal((await runtime.executeWidget(request)).status, "fulfilled");
  assert.deepEqual(targets, ["w"]);
});

test("a rejected observer promise does not escape the runtime", async t => {
  const log = t.mock.method(console, "error", () => {});
  const { runtime, input, register } = setup(["a"], {
    async onEvent() { throw new Error("async observer failed"); },
  });
  register();
  assert.equal((await runtime.executeAllWidgets(input))[0].status, "fulfilled");
  await flush();
  assert.equal(log.mock.calls.length, 2);
});

for (const type of ["started", "completed", "failed", "cancelled"]) {
  test(`throwing ${type} observer cannot block the queue or change outcomes`, { timeout: 1000 }, async t => {
    const observerError = new Error("observer failed");
    const log = t.mock.method(console, "error", () => {});
    const { runtime, register, input, calls } = setup(["a", "b"], {
      limit: 1,
      query(metric) {
        if (type === "failed" && metric === "a") throw new Error("query failed");
        return ok;
      },
      onEvent(event) {
        if (event.widgetId === "a" && event.type === `widget.execute.${type}`) throw observerError;
      },
    });
    register();
    const controller = new AbortController();
    const batch = runtime.executeAllWidgets({ ...input, signal: controller.signal });
    if (type === "cancelled") controller.abort();
    const results = await batch;
    assert.deepEqual(results.map(r => r.status), type === "cancelled"
      ? ["cancelled", "cancelled"]
      : [type === "failed" ? "rejected" : "fulfilled", "fulfilled"]);
    assert.deepEqual(calls.map(([id]) => id), type === "cancelled" ? ["a"] : ["a", "b"]);
    assert.equal(log.mock.calls.some(call => call.arguments.includes(observerError)), true);
    assert.equal((await runtime.executeWidget({ ...input, widgetId: "b" })).status, "fulfilled");
  });
}

test("one runtime queue across batch, single and snapshot; fill slots without waiting for a wave", async () => {
  const gate = Promise.withResolvers();
  const ids = Array.from({ length: 10 }, (_, i) => String(i));
  const { runtime, input, calls, targets, register, events } = setup(ids, { query: () => gate.promise });
  register();
  const all = runtime.executeAllWidgets(input);
  const one = runtime.executeWidget({ ...input, widgetId: "1", target: "1" });
  const capture = runtime.collectWidgetFrames(input);
  await flush();
  assert.equal(calls.length, 3);
  gate.resolve(ok);
  const [results, single, frames] = await Promise.all([all, one, capture]);
  assert.deepEqual(results.map(r => r.widgetId), ids);
  assert.equal(single.status, "fulfilled");
  assert.deepEqual(frames, results);
  assert.equal(targets.length, 11);
  assert.equal(events.length, 22);
});

test("priority respects dependencies, skips unknown ids and breaks cycles", async () => {
  const gate = Promise.withResolvers();
  const ids = ["a", "b", "c", "d", "e", "f"];
  const { runtime, input, calls, targets, register } = setup(ids, {
    limit: 2, query: id => id === "a" ? gate.promise : ok,
  });
  register();
  const all = runtime.executeAllWidgets({
    ...input, priority: ["?", "c", "a"],
    dependencies: { c: ["b"], b: ["a"], d: ["?", "d"], e: ["f"], f: ["e"] },
  });
  await flush();
  assert.equal(calls[0][0], "a");
  assert.deepEqual(new Set(targets), new Set(["d", "e", "f"]));
  gate.reject(new Error("failed"));
  const results = await all;
  assert.equal(results[0].status, "rejected");
  assert.deepEqual(targets.slice(-2), ["b", "c"]);
  assert.deepEqual(results.map(r => r.widgetId), ids);
});

test("query and render exceptions are isolated, datasource errors preserve frames", async () => {
  const error = { status: "error", frames: [], error: { code: "DATASOURCE_QUERY_FAILED", message: "x" } };
  const { runtime, input, register, events } = setup(["a","b","c","d","e","f"], {
    query(id) {
      if (id === "a") return error;
      if (id === "b") throw Error("sync");
      if (id === "c") return Promise.reject(Error("async"));
      return ok;
    },
    render(id) {
      if (id === "d") throw Error("sync");
      if (id === "e") return Promise.reject(Error("async"));
    },
  });
  register();
  const all = await runtime.executeAllWidgets(input);
  assert.deepEqual(all.map(r => r.status), ["fulfilled","rejected","rejected","rejected","rejected","fulfilled"]);
  assert.equal(all[0].result, error);
  assert.equal(events.find(e => e.type === "widget.execute.completed").result, error);
  const bound = runtime.createBoundSession(input.session);
  assert.equal((await bound.executeWidget({ context: input.context, widgetId: "a" })).result, error);
  assert.equal((await bound.executeWidget({ context: input.context, widgetId: "b" })).status, "rejected");
});

test("collector needs no target, keeps session time and values, no events", async () => {
  const { runtime, input, events, calls } = setup(["a","b","c"], {
    query(id) {
      const error = { code: "DATASOURCE_QUERY_FAILED", message: "x" };
      if (id === "a") return { status: "partial", frames: [], error };
      if (id === "b") return { status: "error", frames: [], error };
      throw Error("failed");
    },
  });
  const result = await runtime.collectWidgetFrames(input);
  assert.deepEqual(result.map(r => r.result?.status ?? r.status), ["partial","error","rejected"]);
  assert.deepEqual(calls[0][2], input.session.dashboardTimeRange);
  assert.equal(runtime.serializeSession(input.session, {}).capturedAt, 1234);
  assert.deepEqual(events, []);
});

for (const method of ["collectWidgetFrames", "executeAllWidgets"]) {
  test(method + " abort cancels running and queued work, drops late results", async () => {
    const gate = Promise.withResolvers();
    const controller = new AbortController();
    const { runtime, input, calls, events, targets, register } = setup(["a","b","c"], {
      limit: 1, query: () => gate.promise,
    });
    register();
    const all = runtime[method]({ ...input, dependencies: { c: ["a"] }, signal: controller.signal, runId: "old" });
    await flush();
    controller.abort();
    const results = await all;
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1].aborted, true);
    assert.ok(results.every(r => r.status === "cancelled"));
    const next = runtime.executeAllWidgets({ ...input, runId: "new" });
    await flush();
    assert.equal(calls.length, 2);
    gate.resolve(ok);
    await next;
    assert.equal(targets.length, 3);
    const old = events.filter(e => e.runId === "old");
    assert.equal(old.length, method === "executeAllWidgets" ? 4 : 0);
    assert.ok(old.slice(1).every(e => e.type === "widget.execute.cancelled"));
  });
}

test("timeout frees a slot even when adapter ignores abort", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gate = Promise.withResolvers();
  const { runtime, input, calls, targets, register } = setup(["a","b"], {
    limit: 1, timeout: 100, query: id => id === "a" ? gate.promise : ok,
  });
  register();
  const all = runtime.executeAllWidgets(input);
  await flush();
  t.mock.timers.tick(100);
  await flush();
  assert.equal(calls.length, 2);
  const results = await all;
  assert.equal(results[0].error.code, "RUNTIME_WIDGET_TIMEOUT");
  assert.ok(calls[0][1].aborted);
  gate.resolve(ok);
  await flush();
  assert.deepEqual(targets, ["b"]);
});

test("scope-aware target lookup, stale cleanup, explicit target wins", async () => {
  const { runtime, input, targets, calls } = setup(["a"]);
  const first = {}, second = {}, target = { group: "sync", el: {} };
  const remove = runtime.registerWidgetTargets({ a: "old" }, { scope: first });
  runtime.registerWidgetTargets({ a: target }, { scope: first });
  const other = runtime.registerWidgetTargets({ a: "second" }, { scope: second });
  remove();
  const single = { ...input, widgetId: "a" };
  await runtime.executeWidget({ ...single, scope: first });
  await runtime.executeWidget({ ...single, scope: second });
  other();
  assert.equal((await runtime.executeWidget({ ...single, scope: second })).error.code, "RUNTIME_TARGET_MISSING");
  assert.equal(calls.length, 2);
  const clear = runtime.registerWidgetTargets({ a: "original" });
  await runtime.executeWidget({ ...single, target: "direct" });
  clear();
  await runtime.executeWidget(single);
  assert.deepEqual(targets, [target, "second", "direct", "direct"]);
});

test("mount binds resize before query, abort tears down scope", async () => {
  const controller = new AbortController();
  let subscribed = false;
  const { runtime, registry, input, calls } = setup(["a"], {
    query() { assert.ok(subscribed); return new Promise(() => {}); },
  });
  registry.registerGrid({
    id: "grid", applyLayout() {},
    subscribeLayoutChanges() { subscribed = true; return () => { subscribed = false; }; },
  });
  const scope = {};
  const unregister = runtime.registerWidgetTargets({ a: {} }, { scope });
  const mount = runtime.mountDashboard({ ...input, gridId: "grid", gridTarget: {}, scope, signal: controller.signal });
  await flush();
  assert.equal(calls.length, 1);
  assert.ok(subscribed);
  controller.abort();
  const result = await mount;
  assert.equal(result.widgetResults[0].status, "cancelled");
  assert.equal(subscribed, false);
  unregister();
  assert.equal((await runtime.executeWidget({ ...input, scope, widgetId: "a" })).error.code, "RUNTIME_TARGET_MISSING");
});

function mountPair(options) {
  const app = setup(["a"], options);
  const layouts = [], listeners = new Map();
  app.registry.registerGrid({
    id: "grid",
    applyLayout(_, target) { layouts.push(target); },
    subscribeLayoutChanges(target, handler) {
      listeners.set(target, handler);
      return () => listeners.delete(target);
    },
  });
  app.register();
  const mount = (gridTarget, signal) => app.runtime.mountDashboard({
    ...app.input, gridId: "grid", gridTarget, runId: gridTarget, signal,
  });
  return { ...app, layouts, listeners, mount };
}

test("RT64 a pre-aborted replacement emits cancellation without applying a new layout", async () => {
  const app = mountPair();
  const current = await app.mount("A");
  const skipped = await app.mount("B", AbortSignal.abort());
  assert.deepEqual(skipped.widgetResults, [{ widgetId: "a", status: "cancelled" }]);
  assert.deepEqual(app.events.filter(e => e.runId === "B").map(e => [e.widgetId, e.type]),
    [["a", "widget.execute.cancelled"]]);
  assert.equal(app.calls.length, 1);
  assert.deepEqual(app.layouts, ["A"]);
  assert.deepEqual([...app.listeners.keys()], ["A"]);
  app.listeners.get("A")([{ widgetId: "a" }]);
  assert.deepEqual(app.targets, ["a", "a"]);
  current.unmount();
});

test("RT65 a pre-aborted replacement leaves the active query running", async () => {
  const gate = Promise.withResolvers();
  const app = mountPair({ query: () => gate.promise });
  const pending = app.mount("A");
  await flush();
  assert.equal(app.calls.length, 1);
  const skipped = await app.mount("B", AbortSignal.abort());
  const aborted = app.calls[0][1].aborted;
  gate.resolve(ok);
  const current = await pending;
  assert.equal(skipped.widgetResults[0].status, "cancelled");
  assert.equal(aborted, false);
  assert.equal(current.widgetResults[0].status, "fulfilled");
  assert.deepEqual(app.targets, ["a"]);
  current.unmount();
});

test("RT66 repeated unmount of a pre-aborted replacement preserves the current target and grid", async () => {
  const app = mountPair();
  const current = await app.mount("A");
  const skipped = await app.mount("B", AbortSignal.abort());
  skipped.unmount();
  skipped.unmount();
  const result = await app.runtime.executeWidget({ ...app.input, widgetId: "a" });
  assert.equal(result.status, "fulfilled");
  app.listeners.get("A")([{ widgetId: "a" }]);
  assert.deepEqual(app.targets, ["a", "a", "a"]);
  current.unmount();
  assert.equal(app.listeners.size, 0);
});

function failingGridCleanup(t, options) {
  const { runtime, registry, input, calls, targets } = setup(["a"], options);
  const unsubscribe = t.mock.fn(() => { throw new Error("unsubscribe failed"); });
  t.mock.method(console, "error", () => {});
  registry.registerGrid({
    id: "grid", applyLayout() {},
    subscribeLayoutChanges() { return unsubscribe; },
  });
  const scope = {};
  runtime.registerWidgetTargets({ a: "old" }, { scope });
  return {
    runtime, calls, targets, unsubscribe,
    input: { ...input, scope, gridId: "grid", gridTarget: {} },
  };
}

test("RT47 throwing unsubscribe releases the grid and leaves widget registration to its caller", async t => {
  const { runtime, input, targets } = failingGridCleanup(t);
  const { unmount } = await runtime.mountDashboard(input);
  unmount();
  const result = await runtime.executeWidget({ ...input, widgetId: "a" });
  assert.equal(result.status, "fulfilled");
  assert.deepEqual(targets, ["old", "old"]);
  await assert.rejects(runtime.bindLayoutResize(input.session, input), { code: "RUNTIME_TARGET_MISSING" });
});

test("RT48 abort preserves cancellation and runs throwing cleanup only once", async t => {
  const { runtime, input, calls, unsubscribe } = failingGridCleanup(t, {
    query: () => new Promise(() => {}),
  });
  const controller = new AbortController();
  const mount = runtime.mountDashboard({ ...input, signal: controller.signal });
  await flush();
  assert.equal(calls.length, 1);
  controller.abort();
  const { widgetResults, unmount } = await mount;
  assert.equal(widgetResults[0].status, "cancelled");
  unmount();
  assert.equal(unsubscribe.mock.callCount(), 1);
  await assert.rejects(runtime.bindLayoutResize(input.session, input), { code: "RUNTIME_TARGET_MISSING" });
});

test("RT49 repeated unmount preserves newer target and grid registrations", async t => {
  const { runtime, input, targets, unsubscribe } = failingGridCleanup(t);
  const { unmount } = await runtime.mountDashboard(input);
  runtime.registerWidgetTargets({ a: "new" }, input);
  const next = await runtime.mountDashboard({ ...input, gridTarget: {} });
  unmount();
  unmount();
  assert.equal(unsubscribe.mock.callCount(), 1);
  const result = await runtime.executeWidget({ ...input, widgetId: "a" });
  assert.equal(result.status, "fulfilled");
  assert.deepEqual(targets, ["old", "new", "new"]);
  await runtime.bindLayoutResize(input.session, input);
  next.unmount();
});

test("RT57 a throwing unsubscribe cannot resize during cleanup or after remount", async t => {
  const { runtime, registry, input, targets } = setup(["a"]);
  const changes = [{ widgetId: "a" }];
  const listeners = [];
  t.mock.method(console, "error", () => {});
  registry.registerGrid({
    id: "grid", applyLayout() {},
    subscribeLayoutChanges(target, handler) {
      listeners.push(handler);
      return () => {
        if (target === "old") {
          handler(changes);
          throw new Error("unsubscribe failed");
        }
      };
    },
  });
  runtime.registerWidgetTargets({ a: "old" });
  const first = await runtime.mountDashboard({ ...input, gridId: "grid", gridTarget: "old" });
  first.unmount();
  runtime.registerWidgetTargets({ a: "new" });
  const second = await runtime.mountDashboard({ ...input, gridId: "grid", gridTarget: "new" });
  listeners[0](changes);
  listeners[1](changes);
  assert.deepEqual(targets, ["old", "new", "new"]);
  second.unmount();
});

test("RT58 replacing the grid invalidates the old listener before unsubscribe", async () => {
  const { runtime, registry, input, targets } = setup(["a"]);
  const listeners = [];
  registry.registerGrid({
    id: "grid", applyLayout() {},
    subscribeLayoutChanges(_, handler) {
      listeners.push(handler);
      return () => {};
    },
  });
  const gridTarget = {};
  const layout = { session: input.session, gridId: "grid", target: gridTarget };
  runtime.registerWidgetTargets({ a: "old" });
  await runtime.applyDashboardLayout(layout);
  const stopOld = await runtime.bindLayoutResize(input.session);
  runtime.registerWidgetTargets({ a: "new" });
  await runtime.applyDashboardLayout(layout);
  const stopNew = await runtime.bindLayoutResize(input.session);
  listeners[0]([{ widgetId: "a" }]);
  assert.deepEqual(targets, []);
  listeners[1]([{ widgetId: "a" }]);
  assert.deepEqual(targets, ["new"]);
  stopOld();
  stopNew();
});

test("validate limits and settle empty dashboards", async () => {
  for (const n of [-1, 0, NaN, Infinity]) {
    assert.throws(() => setup([], { limit: n }), RangeError);
    assert.throws(() => setup([], { timeout: n }), RangeError);
  }
  const { runtime, input } = setup([]);
  assert.deepEqual(await runtime.executeAllWidgets(input), []);
});

test("direct calls keep their own target while queued behind another call", async () => {
  const { runtime, input, targets } = setup(["a"], { limit: 1 });
  const widget = { ...input, widgetId: "a" };
  await Promise.all(["first", "second", "third"].map(target =>
    runtime.executeWidget({ ...widget, target })));
  assert.deepEqual(targets, ["first", "second", "third"]);
});

test("explicit priority only changes start order and leaves unlisted ids stable", async () => {
  const { runtime, input, calls, register } = setup(["a", "b", "c"], { limit: 1 });
  register();
  const results = await runtime.executeAllWidgets({ ...input, priority: ["c"] });
  assert.deepEqual(calls.map(([id]) => id), ["c", "a", "b"]);
  assert.deepEqual(results.map(r => r.widgetId), ["a", "b", "c"]);
});
