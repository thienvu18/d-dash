# @d-dash/core

Headless runtime contracts and orchestration for d-dash.

## What this package provides

- Persisted dashboard schema contracts
- Runtime-resolved execution contracts
- Adapter interfaces (datasource, visualization, grid)
- Registry and validation APIs
- Dashboard runtime orchestration APIs

## Install

```bash
npm install @d-dash/core
```

Upgrading from 0.4.x? See the [0.5.0 migration guide](https://github.com/thienvu18/d-dash/blob/main/docs/MIGRATION.md).

## Usage

```ts
import { createAdapterRegistry, createDashboardRuntime } from "@d-dash/core";

const registry = createAdapterRegistry();
const runtime = createDashboardRuntime({ registry });

const session = runtime.createSession(dashboard);

// Keep independent views isolated, including views of the same dashboard.
const scope = {};
const controller = new AbortController();
const unregister = runtime.registerWidgetTargets({ w1: targetForW1, w2: targetForW2 }, { scope });

// Apply layout, execute all widgets, and bind resize in one call.
const { widgetResults, unmount } = await runtime.mountDashboard({
  session,
  scope,
  signal: controller.signal,
  gridId: "gridstack",
  gridTarget,
  context: { traceId: "my-trace" },
});

// On teardown
unmount();
unregister();
```

For fine-grained control, use the same scope for every step. Each call to
`applyDashboardLayout` replaces the grid entry and invalidates its resize
listener, even when the grid target is unchanged. Before reapplying a layout,
unbind the old listener. After the layout completes, bind a new listener.

```ts
const scope = {};
const unregister = runtime.registerWidgetTargets({ w1: targetForW1, w2: targetForW2 }, { scope });
const layout = { session, scope, gridId: "gridstack", target: gridTarget };

await runtime.applyDashboardLayout(layout);
let unbind = await runtime.bindLayoutResize(session, { scope });
await runtime.executeAllWidgets({ session, scope, context });

// Later, when reapplying the layout to the same grid target
unbind();
await runtime.applyDashboardLayout(layout);
unbind = await runtime.bindLayoutResize(session, { scope });

// On teardown
unbind();
unregister();
```

Use the same scope for registration, layout, execution and resize within a
view. Omitting it uses the shared default scope. Replacing a grid for the
same dashboard ID in that scope invalidates the previous resize listener and
cancels unfinished initial widget queries. Call `unmount()` on completed
mounts to release the grid entry and resize subscription, and call the cleanup
returned by `registerWidgetTargets` to release the targets. To stop an in-progress mount, call
`controller.abort()` from the view's teardown. A pending adapter setup may
still need to settle before cleanup finishes.

### Replacing a view in 0.5.0

`registerWidgetTargets` updates the mapping for each widget ID in its scope
immediately. A subsequent `mountDashboard` with an already aborted signal
returns cancelled outcomes. An unknown grid ID rejects the mount. Neither
case reverses earlier target registrations.

Await pending layout writes before reusing a physical target with an
asynchronous grid adapter. Use separate targets when preparing a replacement
concurrently. Core delegates layout writes to the adapter.

To keep the current view usable until its replacement is ready, prepare a
separate grid and widget elements and use a fresh scope for the replacement.

```ts
const next = await prepareView();
if (next) {
  // Switch the visible grid and keep next.unmount for teardown.
  unmount();
}

async function prepareView() {
  const nextScope = {};
  const releaseTargets = runtime.registerWidgetTargets(nextTargets, { scope: nextScope });
  try {
    const view = await runtime.mountDashboard({
      session: nextSession, scope: nextScope, gridId: "gridstack",
      gridTarget: nextGridTarget, context, signal: nextController.signal,
    });
    // This example accepts partial data, but keeps the old view on error.
    const ready = view.widgetResults.every(
      w => w.status === "fulfilled" && w.result.status !== "error",
    );
    if (ready && !nextController.signal.aborted) {
      return {
        ...view,
        unmount() {
          view.unmount();
          releaseTargets();
        },
      };
    }
    view.unmount();
    releaseTargets();
  } catch (error) {
    releaseTargets();
    throw error;
  }
}
```

## Migrating asynchronous visualization adapters

Synchronous adapters can keep drawing directly. If `render` awaits work, the
widget may time out or be cancelled while a newer run reuses its target.
Prepare the output off-target and return a synchronous function that draws it.
The runtime checks the signal after preparation and calls the function with
no arguments only if the run is still active.

```ts
import type { DataFrame, VisualizationAdapter } from "@d-dash/core";

declare function formatFrames(frames: DataFrame[], signal?: AbortSignal): Promise<string>;

const adapter: VisualizationAdapter<{ el: HTMLElement }> = {
  type: "text",
  async render({ frames, context }, { el }) {
    const text = await formatFrames(frames, context.signal);
    return () => { el.textContent = text; };
  },
};
```

If an existing adapter must write directly after an `await`, check
`if (context.signal?.aborted) return;` immediately before each write,
including writes in callbacks. Core cannot undo an unguarded DOM mutation.
For standalone execution calls, abort the previous run explicitly before replacing it.
