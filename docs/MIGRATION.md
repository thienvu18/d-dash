# Migrating @d-dash/core from 0.4.x to 0.5.0

## Handle per-widget outcomes

`DashboardRuntime.executeWidget` and the bound-session equivalent used to return
the datasource result directly. Check the execution outcome first:

```ts
const outcome = await runtime.executeWidget({ session, widgetId, target, context });
switch (outcome.status) {
  case "fulfilled":
    useDatasourceResult(outcome.result);
    break;
  case "rejected":
    handleWidgetFailure(outcome.error);
    break;
  case "cancelled":
    break;
}
```

`executeAllWidgets`, `mountDashboard().widgetResults`, and bound-session
`updateVariables` return the same outcome per widget, in session order. Handle
failures individually instead of relying on a batch rejection. Invalid API
calls, such as requesting a widget absent from the session, can still reject.
The standalone `executeWidget` export still returns `DatasourceQueryResult`.

A fulfilled outcome carries a datasource `result` with status `success`,
`partial`, or `error`. Use `collectWidgetFrames` for query-only execution and
`serializeSession` to pack frames into the existing snapshot format.

## Update run and event handling

Batch, single-widget and query-only work share one queue per runtime. The default
limit is three active jobs and the default timeout is 60 seconds per widget,
starting when the widget leaves the queue. Timeouts produce a rejected outcome
with `RUNTIME_WIDGET_TIMEOUT`. Tune `maxConcurrentWidgets` and `widgetTimeoutMs`
when creating the runtime.

Pass the caller's `AbortSignal` as the run's `signal`. The runtime forwards a
per-widget signal in adapter context and skips rendering after cancellation.
Network cancellation depends on the datasource forwarding the signal to its
transport. When an asynchronous visualization writes to a target itself, it must
check the signal before writing. See the [adapter example](../packages/core/README.md#migrating-asynchronous-visualization-adapters).

All `RuntimeEvent` variants now carry `runId`. Use it to correlate events and
update event fixtures and exhaustive switches for `widget.execute.cancelled`.
`widget.execute.completed` includes the datasource `result` alongside `status`.

## Release target registrations from the caller

Keep the function returned by `registerWidgetTargets` and call it during
teardown. Passing `target` to `executeWidget` also registers that target.
Use `registerWidgetTargets` to obtain a cleanup function for the registration.
`mountDashboard().unmount()` manages its grid entry and resize
subscription. Reuse one scope across a view's runtime calls and use a separate
scope for every concurrent view. Await pending layout writes before reusing a
physical grid with an asynchronous adapter. Use separate physical targets when
preparing a replacement concurrently.
