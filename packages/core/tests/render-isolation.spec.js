import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdapterRegistry, createDashboardRuntime } from "../dist/index.js";

for (const [mode, reason] of [
  ["deferred commit", "abort"], ["deferred commit", "timeout"],
  ["signal guard", "abort"], ["signal guard", "timeout"],
]) {
  test(`${mode} prevents a late async render overwriting the next render after ${reason}`, async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const registry = createAdapterRegistry();
    const gate = Promise.withResolvers();
    const started = Promise.withResolvers();
    const writes = [];
    registry.registerDatasource({
      id: "ds",
      query: () => ({ status: "success", frames: [] }),
    });
    registry.registerVisualization({
      type: "vis",
      async render({ context }, target) {
        if (context.traceId === "old") {
          started.resolve();
          await gate.promise; // Preparation may ignore the abort signal.
        }
        const commit = (...args) => {
          assert.equal(args.length, 0);
          target.value = context.traceId;
          writes.push(target.value);
        };
        if (mode === "deferred commit") return commit;
        if (!context.signal?.aborted) commit();
      },
    });
    const runtime = createDashboardRuntime({ registry, widgetTimeoutMs: 100 });
    const target = {};
    const session = {
      dashboard: { dashboardId: "d" },
      dashboardTimeRange: { from: 0, to: 1, source: "dashboard" },
      widgets: [{ id: "a", datasource: "ds", query: { metric: "m" }, visualization: { type: "vis" } }],
    };
    const controller = new AbortController();
    const run = (traceId, signal) => runtime.executeWidget({
      session, widgetId: "a", context: { traceId }, signal, target,
    });
    const old = run("old", controller.signal);
    await started.promise;
    if (reason === "abort") controller.abort();
    else t.mock.timers.tick(100);
    const outcome = await old;
    assert.equal(outcome.status, reason === "abort" ? "cancelled" : "rejected");
    if (reason === "timeout") assert.equal(outcome.error.code, "RUNTIME_WIDGET_TIMEOUT");
    const next = run("new");
    assert.equal((await next).status, "fulfilled");
    assert.equal(target.value, "new");
    gate.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(target.value, "new");
    assert.deepEqual(writes, ["new"]);
  });
}
