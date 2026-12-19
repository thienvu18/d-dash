# @d-dash/core

## 0.5.0

### Minor Changes

- b7dcec9: Breaking: runtime and bound session widget calls return discriminated
  per-widget outcomes. `executeWidget`, `executeAllWidgets` and the new
  `collectWidgetFrames` resolve to `fulfilled` with `result`, `rejected` with
  `error`, or `cancelled`. Handle each status before reading result frames. The
  standalone execution helper still returns the datasource result.

  Widget runs share one scheduler per runtime: `maxConcurrentWidgets` (default 3),
  a per-widget `widgetTimeoutMs` (default 60 s, `RUNTIME_WIDGET_TIMEOUT`),
  `dependencies`, `priority`, `runId` and caller-owned cancellation through
  `signal`, with the new `widget.execute.cancelled` event. `collectWidgetFrames`
  queries without rendering into live targets. Targets and grids are isolated per
  caller `scope`, and `registerWidgetTargets` returns a cleanup function.

  Runtime events carry a required `runId`. Update event producers and test
  fixtures to supply it. The `widget.execute.completed` event also includes the
  datasource `result` alongside its existing `status`.

  Release target registrations with the function returned by `registerWidgetTargets`.
  `mountDashboard` releases its grid entry and resize subscription. See the
  [0.5.0 migration guide](https://github.com/thienvu18/d-dash/blob/main/docs/MIGRATION.md).

## 0.4.2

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

## 0.4.1

### Patch Changes

- Fix display title not substitute by vars

## 0.4.0

### Minor Changes

- Add searchMetrics method to DatasourceAdapter and DashboardRuntime with supportsMetricSearch capability

## 0.3.2

### Patch Changes

- Resolves the double substitution cycle

## 0.3.1

### Patch Changes

- replace stat with gauge

## 0.3.0

### Minor Changes

- feat: add variable substitution for widget text/html/titles, dependent chained queries, schema scoping for tenant, and the new @d-dash/builder SDK package.
- feat: Add gauge/bar/pie/heatmap type to echart adapter. Add variables to core

## 0.2.0

### Minor Changes

- 6ad835b: simplify host workflow

## 0.1.1

### Patch Changes

- bump deps
