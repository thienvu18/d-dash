import { strict as assert } from "node:assert";
import { describe, test } from "node:test";

import { createGrpcDatasourceAdapter } from "../dist/index.js";

function makeContext() {
  return { traceId: "trace-grpc-1" };
}

function makeTimeRange() {
  return { from: 1_710_000_000_000, to: 1_710_003_600_000 };
}

describe("createGrpcDatasourceAdapter", () => {
  test("exposes metric aggregation only when configured and forwards the aggregate envelope", async () => {
    const envelopes = [];
    const client = {
      async query(envelope) {
        envelopes.push(envelope);
        return { status: "success", frames: [] };
      },
    };
    const unconfigured = createGrpcDatasourceAdapter({ id: "grpc", client });
    assert.equal(Object.hasOwn(unconfigured.capabilities, "supportsMetricAggregation"), false);

    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client,
      supportsMetricAggregation: ["avg"],
    });
    assert.deepEqual(adapter.capabilities.supportsMetricAggregation, ["avg"]);

    const metrics = ["sensor-1::temp", "sensor-2::temp"];
    const timeRange = makeTimeRange();
    const context = makeContext();
    const filters = { site: "lab" };
    const result = await adapter.query({
      metrics,
      aggregation: "avg",
      timeRange,
      stepSeconds: 300,
      filters,
    }, context);

    assert.equal(result.status, "success");
    assert.deepEqual(envelopes, [{
      metrics,
      aggregation: "avg",
      from: timeRange.from,
      to: timeRange.to,
      stepSeconds: 300,
      filters,
      context,
    }]);
  });

  test("forwards configured steps and preserves datasource error details", async () => {
    const error = {
      code: "SENSOR_UNAVAILABLE",
      message: "Sensor unavailable",
      details: { sensorId: "sensor-1" },
      retriable: false,
    };
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      supportsRangeStep: true,
      client: {
        async query(request) {
          assert.equal(request.stepSeconds, 30);
          return { status: "error", frames: [], error };
        },
      },
    });
    assert.equal(adapter.capabilities.supportsRangeStep, true);
    const result = await adapter.query({
      metric: "cpu",
      timeRange: makeTimeRange(),
      stepSeconds: 30,
    }, makeContext());
    assert.deepEqual(result.error, error);
  });
  test("adapter id matches options.id", () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query() {
          return { status: "success", frames: [] };
        },
      },
    });

    assert.equal(adapter.id, "grpc");
  });

  test("declares ad hoc filter capability", () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query() {
          return { status: "success", frames: [] };
        },
      },
    });

    assert.equal(adapter.capabilities?.supportsAdHocFilters, true);
  });

  test("declares metadata discovery when getMetrics is provided", () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query() {
          return { status: "success", frames: [] };
        },
        async getMetrics() {
          return [];
        },
      },
    });

    assert.equal(adapter.capabilities?.supportsMetadataDiscovery, true);
  });

  test("query maps request to gRPC envelope", async () => {
    let lastEnvelope;
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query(envelope) {
          lastEnvelope = envelope;
          return { status: "success", frames: [] };
        },
      },
    });

    await adapter.query(
      {
        metric: "cpu.usage",
        timeRange: makeTimeRange(),
        filters: { host: "srv-1" },
      },
      makeContext(),
    );

    assert.equal(lastEnvelope.metric, "cpu.usage");
    assert.equal(lastEnvelope.from, 1_710_000_000_000);
    assert.equal(lastEnvelope.to, 1_710_003_600_000);
    assert.deepEqual(lastEnvelope.filters, { host: "srv-1" });
    assert.equal(lastEnvelope.context.traceId, "trace-grpc-1");
  });

  test("normalizes success response frames", async () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query() {
          return {
            status: "success",
            frames: [
              {
                fields: [
                  { name: "time", type: "time", values: [1_000_000] },
                  {
                    name: "cpu",
                    type: "number",
                    values: [50],
                    labels: { host: "srv-1" },
                  },
                ],
              },
            ],
          };
        },
      },
    });

    const result = await adapter.query(
      { metric: "cpu", timeRange: makeTimeRange() },
      makeContext(),
    );

    assert.equal(result.status, "success");
    assert.equal(result.frames.length, 1);
    assert.equal(result.frames[0].fields[1].name, "cpu");
    assert.deepEqual(result.frames[0].fields[1].labels, { host: "srv-1" });
  });

  test("maps partial response with structured error", async () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query() {
          return {
            status: "partial",
            frames: [],
            error: {
              code: "PARTIAL_DATA",
              message: "Shard timed out",
              retriable: true,
            },
          };
        },
      },
    });

    const result = await adapter.query(
      { metric: "cpu", timeRange: makeTimeRange() },
      makeContext(),
    );

    assert.equal(result.status, "partial");
    assert.equal(result.error.code, "PARTIAL_DATA");
    assert.equal(result.error.retriable, true);
  });

  test("maps error response with fallback error code", async () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query() {
          return {
            status: "error",
            frames: [],
            error: { message: "failed" },
          };
        },
      },
    });

    const result = await adapter.query(
      { metric: "cpu", timeRange: makeTimeRange() },
      makeContext(),
    );

    assert.equal(result.status, "error");
    assert.equal(result.error.code, "DATASOURCE_QUERY_FAILED");
    assert.equal(result.error.message, "failed");
  });

  test("maps retriable transport error using gRPC code", async () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query() {
          const error = new Error("unavailable");
          error.code = "UNAVAILABLE";
          throw error;
        },
      },
    });

    const result = await adapter.query(
      { metric: "cpu", timeRange: makeTimeRange() },
      makeContext(),
    );

    assert.equal(result.status, "error");
    assert.equal(result.error.code, "DATASOURCE_QUERY_FAILED");
    assert.equal(result.error.retriable, true);
  });

  test("getMetrics maps string and object metric definitions", async () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query() {
          return { status: "success", frames: [] };
        },
        async getMetrics() {
          return [
            "cpu.usage",
            {
              id: "mem.usage",
              name: "Memory Usage",
              unit: "bytes",
              supportedVisualizations: ["timeseries"],
            },
          ];
        },
      },
    });

    const metrics = await adapter.getMetrics();

    assert.equal(metrics.length, 2);
    assert.equal(metrics[0].id, "cpu.usage");
    assert.equal(metrics[1].name, "Memory Usage");
    assert.deepEqual(metrics[1].supportedVisualizations, ["timeseries"]);
  });

  test("getMetrics returns empty array when client does not support discovery", async () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query() {
          return { status: "success", frames: [] };
        },
      },
    });

    const metrics = await adapter.getMetrics();
    assert.deepEqual(metrics, []);
  });

  // ---------------------------------------------------------------------------
  // Metric search
  // ---------------------------------------------------------------------------

  test("adapter declares supportsMetricSearch capability when client provides it", () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async searchMetrics() {
          return { metrics: [], total: 0, hasMore: false };
        },
        async query() {
          return { status: "success", frames: [] };
        },
      },
    });
    assert.equal(adapter.capabilities?.supportsMetricSearch, true);
  });

  test("adapter does not declare supportsMetricSearch when client lacks it", () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async query() {
          return { status: "success", frames: [] };
        },
      },
    });
    assert.equal(adapter.capabilities?.supportsMetricSearch, undefined);
  });

  test("searchMetrics calls client.searchMetrics with positional arguments", async () => {
    let capturedArgs = null;
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async searchMetrics(query, limit, offset) {
          capturedArgs = { query, limit, offset };
          return {
            metrics: [{ id: "cpu.usage", name: "CPU Usage" }],
            total: 1,
            hasMore: false,
          };
        },
        async query() {
          return { status: "success", frames: [] };
        },
      },
    });

    const result = await adapter.searchMetrics("cpu", 10, 0);

    assert.equal(capturedArgs.query, "cpu");
    assert.equal(capturedArgs.limit, 10);
    assert.equal(capturedArgs.offset, 0);
    assert.equal(result.metrics.length, 1);
    assert.equal(result.metrics[0].id, "cpu.usage");
    assert.equal(result.total, 1);
    assert.equal(result.hasMore, false);
  });

  test("searchMetrics returns empty MetricSearchResult when client throws", async () => {
    const adapter = createGrpcDatasourceAdapter({
      id: "grpc",
      client: {
        async searchMetrics() {
          throw new Error("gRPC error");
        },
        async query() {
          return { status: "success", frames: [] };
        },
      },
    });

    const result = await adapter.searchMetrics("cpu", 10, 0);

    assert.equal(result.metrics.length, 0);
    assert.equal(result.total, 0);
    assert.equal(result.hasMore, false);
  });
});
