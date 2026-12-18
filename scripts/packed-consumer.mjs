// Copied into the clean RT56 consumer so all imports resolve to installed packages.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdapterRegistry, createDashboardRuntime } from "@d-dash/core";
import { DashboardBuilder, WidgetBuilder } from "@d-dash/builder";
import { createEChartsAdapters } from "@d-dash/adapter-echarts";
import { createGridstackAdapter } from "@d-dash/adapter-gridstack";
import { createHtmlAdapters } from "@d-dash/adapter-html";
import { createTableAdapter } from "@d-dash/adapter-table";
import { createGrpcDatasourceAdapter } from "@d-dash/datasource-grpc";
import { createRestDatasourceAdapter } from "@d-dash/datasource-rest";
import { createVictoriaMetricsDatasourceAdapter } from "@d-dash/datasource-victoriametrics";

test("RT56 packed builder and adapters work with the installed core registry and runtime", async () => {
  const registry = createAdapterRegistry();
  registry.registerGrid(createGridstackAdapter({ GridStack: {} }));
  for (const vis of [...createHtmlAdapters(), ...createEChartsAdapters({}), createTableAdapter()]) {
    registry.registerVisualization(vis);
  }
  registry.registerDatasource(createRestDatasourceAdapter({ id: "rest", baseUrl: "https://example.invalid" }));
  registry.registerDatasource(createVictoriaMetricsDatasourceAdapter({ id: "vm", baseUrl: "https://example.invalid" }));
  let calls = 0;
  registry.registerDatasource(createGrpcDatasourceAdapter({
    id: "grpc",
    client: { async query() { calls++; return { status: "success", frames: [] }; } },
  }));
  const runtime = createDashboardRuntime({ registry });
  const dashboard = new DashboardBuilder("rt56").title("Consumer")
    .timeRange({ type: "relative", value: "now-1h" })
    .addWidget(new WidgetBuilder("w", "l").datasource("grpc").query("cpu").visualization("text"))
    .addLayoutItem({ id: "l", x: 0, y: 0, w: 6, h: 4 }).build();
  const target = { el: { innerHTML: "" } };
  await runtime.executeWidget({
    session: runtime.createSession(dashboard), widgetId: "w", target, context: { traceId: "rt56" },
  });
  assert.equal(calls, 1);
  assert.ok(target.el.innerHTML.length > 0);
});
