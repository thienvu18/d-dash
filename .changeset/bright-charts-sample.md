---
"@d-dash/core": patch
"@d-dash/datasource-grpc": patch
"@d-dash/datasource-victoriametrics": patch
---

Add optional, experimental query steps. `PersistedDashboard.stepSeconds` sets a
default range-query step in seconds and `PersistedWidget.stepSeconds` overrides
it next to `timeRange`. The runtime resolves the step into
`ResolvedWidgetExecutionRequest.resolvedStep` and forwards it as
`DatasourceQueryRequest.stepSeconds`. The new `supportsRangeStep` capability
follows `supportsAdHocFilters`: `false` rejects a widget's own step with
`CAPABILITY_MISMATCH` and drops an inherited dashboard step. Validation reports
`INVALID_STEP_SECONDS` for non-positive or non-integer steps. Point budgets stay
with each datasource.

The gRPC adapter forwards `stepSeconds`, exposes `supportsRangeStep` as an
option, and now also preserves `details` from error responses. The
VictoriaMetrics adapter declares `supportsRangeStep` and uses `stepSeconds`
when `filters.step` is absent.

Released as a patch so existing `^0.4.x` peer ranges keep working: every change
is an optional, additive field marked `@experimental`, and dashboards without
steps behave as before.
