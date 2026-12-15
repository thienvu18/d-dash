# @d-dash/datasource-victoriametrics

VictoriaMetrics-backed `DatasourceAdapter` for d-dash.

## Usage

```ts
import { createVictoriaMetricsDatasourceAdapter } from "@d-dash/datasource-victoriametrics";

registry.registerDatasource(
  createVictoriaMetricsDatasourceAdapter({
    id: "vm",
    baseUrl: "https://vm.example.com",
    defaultStep: "60s",
  }),
);
```

Query mode handling:

- range mode (default): `/api/v1/query_range`
- instant mode (`filters.mode === "instant"`): `/api/v1/query`

Range step precedence:

1. `filters.step` (duration string such as `"15s"`), kept for existing dashboards.
2. `stepSeconds` from the core query request (widget step, else dashboard step).
3. The `defaultStep` option.

The adapter declares `supportsRangeStep: true`.

The VictoriaMetrics adapter accepts single-metric requests. Aggregate requests
return `CAPABILITY_MISMATCH` before any HTTP call.

Responses are normalized to d-dash frames (`time` + numeric value fields), preserving metric labels as field labels.

## Metric discovery

`getMetrics()` is implemented and queries
`GET /api/v1/label/__name__/values` by default. Override with `metricsPath`
when your VictoriaMetrics endpoint is mounted behind a custom route.

## Metric search

`searchMetrics(query, limit, offset)` is implemented. The adapter fetches all metric names from
`/api/v1/label/__name__/values` and performs client-side filtering and pagination.

The adapter sets `supportsMetricSearch: true` by default.
