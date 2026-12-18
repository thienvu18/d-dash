---
"@d-dash/core": minor
---

Breaking: runtime and bound session widget calls return discriminated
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
