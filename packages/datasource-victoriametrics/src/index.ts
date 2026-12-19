import type {
  DataField,
  DataFrame,
  DatasourceAdapter,
  DatasourceCapabilities,
  DatasourceQueryRequest,
  DatasourceQueryResult,
  RuntimeContext,
  DDashErrorCode,
  MetricDefinition,
  MetricSearchResult,
  VisualizationKind,
} from "@d-dash/core";

/** Minimal fetch function contract consumed by this adapter. */
export type FetchFn = (
  url: string,
  init?: FetchRequestInit,
) => Promise<FetchResponse>;

/** Minimal request-init shape for injected fetch clients. */
export type FetchRequestInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
};

/** Minimal fetch response shape consumed by this adapter. */
export type FetchResponse = {
  ok: boolean;
  status: number;
  statusText: string;
  json(): Promise<unknown>;
};

/** Configuration options for creating the VictoriaMetrics datasource adapter. */
export type VictoriaMetricsDatasourceAdapterOptions = {
  id: string;
  baseUrl: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /**
   * Default `step` for range queries when the caller provides neither
   * `filters.step` nor `stepSeconds`.
   */
  defaultStep?: string;
  /** Metric discovery path. Defaults to `/api/v1/label/__name__/values`. */
  metricsPath?: string;
  /** Metric search path for paginated search. Defaults to `/api/v1/series/metadata`. */
  searchMetricsPath?: string;
  fetch?: FetchFn;
};

type VmRangeResult = {
  metric?: Record<string, string>;
  values: [number | string, number | string][];
};

type VmInstantResult = {
  metric?: Record<string, string>;
  value: [number | string, number | string];
};

type VmSuccessEnvelope = {
  status: "success";
  data?: {
    resultType?: "matrix" | "vector" | string;
    result?: Array<VmRangeResult | VmInstantResult>;
  };
  errorType?: string;
  error?: string;
};

const CAPABILITIES: DatasourceCapabilities = {
  supportsRangeStep: true,
  supportsAdHocFilters: true,
  supportsMetadataDiscovery: true,
  supportsMetricSearch: true,
};

const DEFAULT_VISUALIZATIONS: VisualizationKind[] = [
  "timeseries",
  "gauge",
  "table",
  "text",
  "html",
];

function toNumber(value: number | string): number {
  return typeof value === "number" ? value : Number(value);
}

function shouldUseInstantQuery(filters?: Record<string, unknown>): boolean {
  const mode = filters?.mode;
  return mode === "instant";
}

// Precedence: filters.step (adapter-specific, kept for existing dashboards),
// then the core stepSeconds, then the adapter default.
function resolveStep(
  filters: Record<string, unknown> | undefined,
  stepSeconds: number | undefined,
  defaultStep: string,
): string {
  const step = filters?.step;
  if (typeof step === "string" && step.trim() !== "") {
    return step;
  }
  if (stepSeconds !== undefined) {
    return `${stepSeconds}s`;
  }
  return defaultStep;
}

function metricToFieldName(metric: Record<string, string> | undefined): string {
  if (!metric || Object.keys(metric).length === 0) {
    return "value";
  }

  const name = metric.__name__;
  if (typeof name === "string" && name.trim() !== "") {
    return name;
  }

  return "value";
}

function normalizeRangeResult(result: VmRangeResult): DataFrame {
  const timeValues: number[] = [];
  const metricValues: number[] = [];

  for (const pair of result.values ?? []) {
    timeValues.push(toNumber(pair[0]) * 1000);
    metricValues.push(toNumber(pair[1]));
  }

  const timeField: DataField = {
    name: "time",
    type: "time",
    values: timeValues,
  };

  const valueField: DataField = {
    name: metricToFieldName(result.metric),
    type: "number",
    values: metricValues,
    labels: result.metric,
  };

  return { fields: [timeField, valueField] };
}

function normalizeInstantResult(result: VmInstantResult): DataFrame {
  const timestamp = toNumber(result.value?.[0] ?? 0) * 1000;
  const value = toNumber(result.value?.[1] ?? 0);

  return {
    fields: [
      {
        name: "time",
        type: "time",
        values: [timestamp],
      },
      {
        name: metricToFieldName(result.metric),
        type: "number",
        values: [value],
        labels: result.metric,
      },
    ],
  };
}

function buildFramesFromVmEnvelope(envelope: VmSuccessEnvelope): DataFrame[] {
  const resultType = envelope.data?.resultType;
  const results = envelope.data?.result ?? [];

  if (resultType === "vector") {
    return results.map((entry) =>
      normalizeInstantResult(entry as VmInstantResult),
    );
  }

  return results.map((entry) => normalizeRangeResult(entry as VmRangeResult));
}

type VmMetricDiscoveryEnvelope = {
  status?: string;
  data?: string[];
};

function normalizeVmMetricDiscoveryResponse(
  raw: unknown,
  datasourceId: string,
): MetricDefinition[] {
  const envelope = raw as VmMetricDiscoveryEnvelope;
  if (!Array.isArray(envelope.data)) {
    return [];
  }

  return envelope.data
    .filter((name) => typeof name === "string" && name.trim().length > 0)
    .map((name) => ({
      id: name,
      name,
      unit: "",
      datasource: datasourceId,
      supportedVisualizations: DEFAULT_VISUALIZATIONS,
    }));
}

/** Creates a d-dash datasource adapter backed by VictoriaMetrics HTTP APIs. */
export function createVictoriaMetricsDatasourceAdapter(
  options: VictoriaMetricsDatasourceAdapterOptions,
): DatasourceAdapter {
  const fetchImpl: FetchFn = options.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 30_000;
  const defaultStep = options.defaultStep ?? "60s";

  return {
    id: options.id,
    capabilities: CAPABILITIES,

    async getMetrics(): Promise<MetricDefinition[]> {
      const path = options.metricsPath ?? "/api/v1/label/__name__/values";
      const normalizedPath = path.startsWith("/") ? path : `/${path}`;

      try {
        const response = await fetchImpl(
          `${options.baseUrl}${normalizedPath}`,
          {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              ...options.headers,
            },
          },
        );

        if (!response.ok) {
          return [];
        }

        const raw = await response.json();
        return normalizeVmMetricDiscoveryResponse(raw, options.id);
      } catch {
        return [];
      }
    },

    async searchMetrics(
      query: string,
      limit: number,
      offset: number = 0,
    ): Promise<MetricSearchResult> {
      // VictoriaMetrics supports metric search via /api/v1/label/__name__/values
      // with filtering on the server side when using Select API
      // For simplicity, we use client-side filtering and pagination on top of getMetrics
      const path = options.searchMetricsPath ?? "/api/v1/label/__name__/values";
      const normalizedPath = path.startsWith("/") ? path : `/${path}`;

      try {
        const response = await fetchImpl(
          `${options.baseUrl}${normalizedPath}`,
          {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              ...options.headers,
            },
          },
        );

        if (!response.ok) {
          return { metrics: [], total: 0, hasMore: false };
        }

        const raw = await response.json();
        let allMetrics = normalizeVmMetricDiscoveryResponse(raw, options.id);

        // Apply query filter (case-insensitive substring match)
        if (query) {
          const lowerQuery = query.toLowerCase();
          allMetrics = allMetrics.filter((m) =>
            m.id.toLowerCase().includes(lowerQuery),
          );
        }

        const total = allMetrics.length;
        const paginated = allMetrics.slice(offset, offset + limit);

        return {
          metrics: paginated,
          total,
          hasMore: offset + limit < total,
        };
      } catch {
        return { metrics: [], total: 0, hasMore: false };
      }
    },

    async query(
      request: DatasourceQueryRequest,
      context: RuntimeContext,
    ): Promise<DatasourceQueryResult> {
      const filters =
        (request.filters as Record<string, unknown> | undefined) ?? undefined;
      const instant = shouldUseInstantQuery(filters);
      const endpoint = instant ? "/api/v1/query" : "/api/v1/query_range";

      const payload: Record<string, unknown> = {
        query: request.metric,
      };

      if (instant) {
        payload.time = Math.floor(request.timeRange.to / 1000);
      } else {
        payload.start = Math.floor(request.timeRange.from / 1000);
        payload.end = Math.floor(request.timeRange.to / 1000);
        payload.step = resolveStep(filters, request.stepSeconds, defaultStep);
      }

      if (context.traceId) {
        payload.traceId = context.traceId;
      }

      const callerSignal = context.signal;
      const controller = timeoutMs > 0 ? new AbortController() : undefined;
      const abortRequest = () => controller?.abort(callerSignal?.reason);
      const timeoutId = controller && setTimeout(() => controller.abort(), timeoutMs);
      if (controller) callerSignal?.addEventListener("abort", abortRequest, { once: true });

      try {
        callerSignal?.throwIfAborted();
        const response = await fetchImpl(`${options.baseUrl}${endpoint}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...options.headers,
          },
          body: JSON.stringify(payload),
          signal: controller?.signal ?? callerSignal,
        });

        if (!response.ok) {
          return {
            status: "error",
            frames: [],
            error: {
              code: "DATASOURCE_HTTP_ERROR",
              message: `HTTP ${response.status} from datasource '${options.id}'.`,
              retriable: response.status >= 500,
            },
          };
        }

        const raw = (await response.json()) as VmSuccessEnvelope;

        if (raw.status !== "success") {
          return {
            status: "error",
            frames: [],
            error: {
              code: "DATASOURCE_QUERY_FAILED",
              message: raw.error ?? "VictoriaMetrics query failed.",
              retriable: false,
            },
          };
        }

        const frames = buildFramesFromVmEnvelope(raw);

        return {
          status: "success",
          frames,
        };
      } catch (error) {
        const cancelled = callerSignal?.aborted;
        const isAbort = error instanceof Error && error.name === "AbortError";

        return {
          status: "error",
          frames: [],
          error: {
            code: "DATASOURCE_QUERY_FAILED" as DDashErrorCode,
            message: cancelled
              ? `Request to datasource '${options.id}' was cancelled.`
              : isAbort
                ? `Request to datasource '${options.id}' timed out.`
                : `Network error querying datasource '${options.id}'.`,
            retriable: !cancelled && !isAbort,
          },
        };
      } finally {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
          callerSignal?.removeEventListener("abort", abortRequest);
        }
      }
    },
  };
}
