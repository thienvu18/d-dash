# @d-dash/datasource-victoriametrics

## 0.2.2

### Patch Changes

- b7dcec9: Support @d-dash/core 0.5.x while retaining the existing 0.4.x range.

  REST and VictoriaMetrics queries forward runtime cancellation to their HTTP
  transport while retaining the existing adapter timeout.

## 0.2.1

### Patch Changes

- 656d612: Add optional, experimental query steps. `PersistedDashboard.stepSeconds` sets a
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

## 0.2.0

### Minor Changes

- Add searchMetrics method to DatasourceAdapter and DashboardRuntime with supportsMetricSearch capability

## 0.1.3

### Patch Changes

- replace stat with gauge

## 0.1.2

### Patch Changes

- Bump core deps

## 1.0.0

### Patch Changes

- Updated dependencies [6ad835b]
  - @d-dash/core@0.2.0

## 0.1.1

### Patch Changes

- bump deps
- Updated dependencies
  - @d-dash/core@0.1.1
