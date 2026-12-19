import type {
  DatasourceQueryResult,
  GridLayoutChange,
  MetricSearchResult,
} from "./adapters.js";
import type { DDashError } from "./errors.js";
import { buildWidgetExecutionRequest, executeWidgetQuery, executeWidgetRender, substituteVariableInString } from "./execution.js";
import { createWidgetScheduler } from "./widget-scheduler.js";
import type { JsonObject } from "./json.js";
import type { AdapterRegistry } from "./registry.js";
import {
  resolveDashboardTimeRange,
  type ResolvedTimeRange,
  type ResolvedVariables,
  type RuntimeContext,
} from "./runtime.js";
import type {
  MetricDefinition,
  PersistedDashboard,
  PersistedWidget,
} from "./schema.js";
import {
  toSchemaValidationError,
  validatePersistedDashboard,
  type DashboardValidationOptions,
  type ValidationResult,
} from "./validation.js";

/** Discriminated union of observable events emitted during widget execution. */
export type RuntimeEvent = { runId: string } & (
  | { type: "widget.execute.cancelled"; widgetId: string; dashboardId: string }
  | { type: "widget.execute.started"; widgetId: string; dashboardId: string }
  | {
      type: "widget.execute.completed";
      widgetId: string;
      dashboardId: string;
      durationMs: number;
      result: DatasourceQueryResult;
      status: "success" | "partial" | "error";
      /** Resolved (variable-substituted) display properties for this widget. */
      resolvedDisplay?: { title?: string; description?: string };
    }
  | {
      type: "widget.execute.failed";
      widgetId: string;
      dashboardId: string;
      durationMs: number;
      error: unknown;
    }
);

export type RuntimeEventHandler = (event: RuntimeEvent) => void;

/** Options for creating dashboard runtime orchestration. */
export type DashboardRuntimeOptions = {
  registry: AdapterRegistry;
  now?: () => number;
  /** Maximum active widget jobs per runtime, including single runs and frame collection. Defaults to 3. */
  maxConcurrentWidgets?: number;
  /** Milliseconds allowed from the time a widget starts. Time spent queued is excluded. Defaults to 60,000. */
  widgetTimeoutMs?: number;
  /** Optional observer called for each widget execution lifecycle event. */
  onEvent?: RuntimeEventHandler;
};

/** Execution session state derived from a validated dashboard. */
export type DashboardSession = {
  dashboard: PersistedDashboard;
  dashboardTimeRange: ResolvedTimeRange;
  widgets: PersistedWidget[];
  /**
   * Resolved template variable values for the session.
   * Populated by `resolveVariables()` or `updateVariables()`.
   * @experimental
   */
  resolvedVariables?: ResolvedVariables;
};

type Scoped = {
  /** Isolates target and grid registrations. Omit to use the runtime's default scope. */
  scope?: object;
};

type RunOptions = Scoped & {
  /** Caller-owned cancellation for this run. */
  signal?: AbortSignal;
  /** Correlates this run's widget events. The runtime assigns an ID when omitted. */
  runId?: string;
};

/** Inputs for executing a single widget in a session. */
export type ExecuteSessionWidgetInput<TTarget = unknown> = RunOptions & {
  session: DashboardSession;
  widgetId: string;
  target?: TTarget;
  context: RuntimeContext;
};

/** Inputs for executing all widgets in a session. */
export type ExecuteAllWidgetsInput = RunOptions & {
  session: DashboardSession;
  context: RuntimeContext;
  /** Widget IDs in preferred start order among ready jobs in this batch. */
  priority?: string[];
  /** Prerequisite widget IDs in this batch. A prerequisite need only settle. */
  dependencies?: Record<string, string[]>;
};

/**
 * Query-only execution inputs.
 * @experimental
 */
export type CollectWidgetFramesInput = Omit<ExecuteAllWidgetsInput, "scope" | "runId">;

/** Outcome of a scheduled widget. A fulfilled execution carries the datasource result, including datasource errors. */
export type ExecuteWidgetResult =
  | { widgetId: string; status: "fulfilled"; result: DatasourceQueryResult }
  | { widgetId: string; status: "rejected"; error: unknown }
  | { widgetId: string; status: "cancelled" };

/** Preflight result for adapter availability checks. */
export type DashboardPreflightResult = {
  ok: boolean;
  missingDatasources: string[];
  missingVisualizations: string[];
};

/** Inputs for applying persisted dashboard layout through a grid adapter. */
export type ApplyDashboardLayoutInput<TTarget = unknown> = Scoped & {
  session: DashboardSession;
  gridId: string;
  target: TTarget;
};

/** Inputs for the mountDashboard convenience method. */
export type MountDashboardInput<TGridTarget = unknown> = ExecuteAllWidgetsInput & {
  session: DashboardSession;
  gridId: string;
  gridTarget: TGridTarget;
  context: RuntimeContext;
};

/** Result returned by mountDashboard. */
export type MountDashboardResult = {
  /** Widget execution results, one per widget. */
  widgetResults: ExecuteWidgetResult[];
  /** Unbinds the layout-resize subscription set up during mount. */
  unmount: () => void;
};

/**
 * Session handle returned by createBoundSession.
 * All methods are pre-bound to the session — no need to re-pass session on every call.
 */
export type BoundDashboardSession = {
  readonly session: DashboardSession;
  /** Unbind resize before reapplying layout and bind it again afterwards, even on the same target. */
  applyLayout<TTarget = unknown>(
    input: Omit<ApplyDashboardLayoutInput<TTarget>, "session">,
  ): Promise<void>;
  bindLayoutResize(options?: Scoped): Promise<() => void>;
  executeWidget<TTarget = unknown>(
    input: Omit<ExecuteSessionWidgetInput<TTarget>, "session">,
  ): Promise<ExecuteWidgetResult>;
  executeAllWidgets(
    input: Omit<ExecuteAllWidgetsInput, "session">,
  ): Promise<ExecuteWidgetResult[]>;
  /**
   * Collects frames from this session through the shared scheduler without rendering.
   * @experimental
   */
  collectWidgetFrames(input: Omit<CollectWidgetFramesInput, "session">): Promise<ExecuteWidgetResult[]>;
  registerWidgetTargets<TTarget = unknown>(targets: Record<string, TTarget>, options?: Scoped): () => void;
  mount<TGridTarget = unknown>(
    input: Omit<MountDashboardInput<TGridTarget>, "session">,
  ): Promise<MountDashboardResult>;
  /**
   * Updates the resolved variable values for the session and re-executes all widgets.
   * @experimental
   */
  updateVariables(
    variableValues: Record<string, string | string[]>,
    context: RuntimeContext,
    options?: Omit<ExecuteAllWidgetsInput, "session" | "context">,
  ): Promise<ExecuteWidgetResult[]>;
};

// ---------------------------------------------------------------------------
// Snapshot / session serialization
// ---------------------------------------------------------------------------

/**
 * A read-only snapshot that captures dashboard definition, cached widget data,
 * and resolved variables at a point in time. Use `DashboardRuntime.serializeSession`
 * and `DashboardRuntime.restoreSnapshot` to persist and reload sessions.
 * @experimental
 */
export type SerializedSnapshot = {
  dashboard: PersistedDashboard;
  capturedAt: number;
  widgetData: Record<string, import("./adapters.js").DataFrame[]>;
  resolvedVariables?: ResolvedVariables;
};

/** Structured runtime error union thrown by dashboard runtime APIs. */
export type DashboardRuntimeError = DDashError & {
  code:
    | "SCHEMA_INVALID"
    | "RUNTIME_WIDGET_NOT_FOUND"
    | "RUNTIME_TARGET_MISSING"
    | "RUNTIME_WIDGET_TIMEOUT";
};

/** Public dashboard runtime API surface. */
export type DashboardRuntime = {
  /**
   * Registers widget render targets in bulk so the runtime can resolve them
   * during layout-resize orchestration without requiring a separate execute call.
   * @experimental
   */
  registerWidgetTargets<TTarget = unknown>(targets: Record<string, TTarget>, options?: Scoped): () => void;
  /**
   * Returns a session handle with all methods pre-bound to the given session,
   * eliminating the need to re-pass `session` on every subsequent call.
   * @experimental
   */
  createBoundSession(session: DashboardSession): BoundDashboardSession;
  /**
   * Applies the dashboard layout, executes all widgets, and binds layout-resize
   * orchestration in a single call. Returns widget execution results and an
   * `unmount` function that tears down the resize subscription.
   * @experimental
   */
  mountDashboard<TGridTarget = unknown>(
    input: MountDashboardInput<TGridTarget>,
  ): Promise<MountDashboardResult>;
  validateDashboard(
    dashboard: PersistedDashboard,
    options?: Omit<
      DashboardValidationOptions,
      "knownDatasources" | "knownVisualizations"
    >
  ): ValidationResult;
  validateDashboardWithRegistryMetrics(
    dashboard: PersistedDashboard,
    options?: Omit<
      DashboardValidationOptions,
      "knownDatasources" | "knownVisualizations" | "knownMetrics"
    >
  ): Promise<ValidationResult>;
  preflightDashboard(dashboard: PersistedDashboard): DashboardPreflightResult;
  /**
   * Each application replaces the grid entry, even for the same target.
   * Unbind the previous resize listener first, then call bindLayoutResize
   * after this promise resolves using the same scope.
   */
  applyDashboardLayout<TTarget = unknown>(
    input: ApplyDashboardLayoutInput<TTarget>
  ): Promise<void>;
  bindLayoutResize(session: DashboardSession, options?: Scoped): Promise<() => void>;
  createSession(dashboard: PersistedDashboard): DashboardSession;
  createSessionWithRegistryMetrics(
    dashboard: PersistedDashboard,
    options?: Omit<
      DashboardValidationOptions,
      "knownDatasources" | "knownVisualizations" | "knownMetrics"
    >
  ): Promise<DashboardSession>;
  executeWidget<TTarget = unknown>(
    input: ExecuteSessionWidgetInput<TTarget>
  ): Promise<ExecuteWidgetResult>;
  executeAllWidgets(
    input: ExecuteAllWidgetsInput
  ): Promise<ExecuteWidgetResult[]>;
  /**
   * Collects frames through the shared scheduler without resolving a render target.
   * @experimental
   */
  collectWidgetFrames(input: CollectWidgetFramesInput): Promise<ExecuteWidgetResult[]>;
  discoverMetrics(datasourceId?: string): Promise<MetricDefinition[]>;
  /**
   * Searches for metrics across datasources with pagination support.
   * When datasourceId is provided, searches only that datasource.
   * Otherwise, aggregates results from all datasources that support metric search.
   * @param datasourceId - Optional specific datasource to search. If omitted, searches all.
   * @param query - Search query string to filter metric names.
   * @param limit - Maximum number of results to return.
   * @param offset - Number of results to skip (default: 0).
   * @returns Paginated list of matching metrics with total count and hasMore flag.
   */
  searchMetrics(
    datasourceId?: string,
    query?: string,
    limit?: number,
    offset?: number,
  ): Promise<MetricSearchResult>;
  /**
   * Resolves query-type template variables via their datasource adapter and
   * returns the full `ResolvedVariables` map merged with any supplied overrides.
   * Custom and textbox variables use their `default` value (or the override).
   *
   * @experimental
   */
  resolveVariables(
    session: DashboardSession,
    overrides?: Record<string, string | string[]>,
    signal?: AbortSignal,
  ): Promise<ResolvedVariables>;
  /**
   * Serializes a session and its cached widget data into a portable snapshot object.
   * The snapshot can be persisted as JSON and later restored with `restoreSnapshot`.
   * @experimental
   */
  serializeSession(
    session: DashboardSession,
    widgetData: Record<string, import("./adapters.js").DataFrame[]>,
  ): SerializedSnapshot;
  /**
   * Reconstructs a `DashboardSession` from a previously serialized snapshot.
   * Widget execution is NOT re-run — use the snapshot `widgetData` to hydrate
   * your visualization adapters directly.
   * @experimental
   */
  restoreSnapshot(snapshot: SerializedSnapshot): DashboardSession;
};

/** Creates dashboard runtime orchestrator bound to adapter registry and clock/event hooks. */
export function createDashboardRuntime(
  options: DashboardRuntimeOptions
): DashboardRuntime {
  const getNow = options.now ?? Date.now;
  const schedule = createWidgetScheduler(options.maxConcurrentWidgets ?? 3, options.widgetTimeoutMs ?? 60000);
  const defaultScope = {};
  const scopes = new WeakMap<object, {
    targets: Map<string, { target: unknown }>;
    grids: Map<string, { gridId: string; target: unknown; mounting?: AbortController }>;
  }>();
  function scoped(scope = defaultScope) {
    let state = scopes.get(scope);
    if (!state) {
      state = { targets: new Map(), grids: new Map() };
      scopes.set(scope, state);
    }
    return state;
  }

  let nextRun = 0;
  // Observers must never change a widget outcome or interrupt scheduler cleanup.
  async function notifyObserver(event: RuntimeEvent) {
    try {
      await options.onEvent?.(event);
    } catch (error) {
      console.error("[d-dash] widget event observer failed", error);
    }
  }

  function run(input: ExecuteAllWidgetsInput, collect = false, explicitTarget?: unknown) {
    const { session, context } = input;
    const dashboardId = session.dashboard.dashboardId;
    const runId = input.runId ?? `run-${++nextRun}`;
    const emit = collect || !options.onEvent ? undefined : notifyObserver;
    const widgets = new Map(session.widgets.map(widget => [widget.id, widget]));

    return schedule(input, async (widget, signal) => {
      const widgetId = widget.id;
      emit?.({ type: "widget.execute.started", dashboardId, widgetId, runId });
      signal.throwIfAborted();
      const target = collect || explicitTarget !== undefined
        ? explicitTarget
        : scoped(input.scope).targets.get(widgetId)?.target;
      if (!collect && target === undefined) {
        throw new DashboardRuntimeException(
          "RUNTIME_TARGET_MISSING",
          `Missing render target for widget '${widgetId}'.`,
          { widgetId },
        );
      }
      const request = buildWidgetExecutionRequest({
        dashboardId, widget,
        dashboardTimeRange: session.dashboardTimeRange,
        dashboardStepSeconds: session.dashboard.stepSeconds,
        context: { ...context, signal },
      });
      const result = await executeWidgetQuery(options.registry, request);
      signal.throwIfAborted();
      if (!collect && result.status !== "error") {
        await executeWidgetRender(options.registry, { request, frames: result.frames, target });
        signal.throwIfAborted();
      }
      return { widgetId, status: "fulfilled", result };
    }, (outcome, durationMs) => {
      if (!emit) return;
      const { widgetId } = outcome;
      const base = { dashboardId, widgetId, runId, durationMs };
      if (outcome.status === "cancelled") {
        emit({ ...base, type: "widget.execute.cancelled" });
      } else if (outcome.status === "rejected") {
        emit({ ...base, type: "widget.execute.failed", error: outcome.error });
      } else {
        const display = widgets.get(widgetId)?.display;
        const vars = context.resolvedVariables;
        const resolve = (value?: string) =>
          vars && typeof value === "string" ? substituteVariableInString(value, vars) : value;
        emit({
          ...base, type: "widget.execute.completed",
          status: outcome.result.status, result: outcome.result,
          resolvedDisplay: display ? {
            title: resolve(display.title), description: resolve(display.description),
          } : undefined,
        });
      }
    }, widgetId => new DashboardRuntimeException(
      "RUNTIME_WIDGET_TIMEOUT", `Widget '${widgetId}' timed out.`, { widgetId },
    ));
  }

  return {
    validateDashboard(
      dashboard: PersistedDashboard,
      userOptions: Omit<
        DashboardValidationOptions,
        "knownDatasources" | "knownVisualizations"
      > = {}
    ): ValidationResult {
      return validatePersistedDashboard(dashboard, {
        ...userOptions,
        knownDatasources: options.registry.listDatasourceIds(),
        knownVisualizations: options.registry.listVisualizationKinds(),
      });
    },

    async validateDashboardWithRegistryMetrics(
      dashboard: PersistedDashboard,
      userOptions: Omit<
        DashboardValidationOptions,
        "knownDatasources" | "knownVisualizations" | "knownMetrics"
      > = {}
    ): Promise<ValidationResult> {
      const knownMetrics = await this.discoverMetrics();

      return validatePersistedDashboard(dashboard, {
        ...userOptions,
        knownDatasources: options.registry.listDatasourceIds(),
        knownVisualizations: options.registry.listVisualizationKinds(),
        knownMetrics,
      });
    },

    preflightDashboard(
      dashboard: PersistedDashboard
    ): DashboardPreflightResult {
      const registeredDatasources = new Set(
        options.registry.listDatasourceIds()
      );
      const registeredVisualizations = new Set(
        options.registry.listVisualizationKinds()
      );

      const missingDatasourceSet = new Set<string>();
      const missingVisualizationSet = new Set<string>();

      for (const widget of dashboard.widgets) {
        if (!registeredDatasources.has(widget.datasource)) {
          missingDatasourceSet.add(widget.datasource);
        }

        if (!registeredVisualizations.has(widget.visualization.type)) {
          missingVisualizationSet.add(widget.visualization.type);
        }
      }

      const missingDatasources = Array.from(missingDatasourceSet);
      const missingVisualizations = Array.from(missingVisualizationSet);

      return {
        ok:
          missingDatasources.length === 0 && missingVisualizations.length === 0,
        missingDatasources,
        missingVisualizations,
      };
    },

    async applyDashboardLayout<TTarget = unknown>(
      input: ApplyDashboardLayoutInput<TTarget>
    ): Promise<void> {
      const adapter = options.registry.requireGrid(input.gridId);
      // Store gridId and target keyed by dashboardId — one dashboard maps to one grid.
      const { grids } = scoped(input.scope);
      const id = input.session.dashboard.dashboardId;
      const previous = grids.get(id);
      grids.set(id, {
        gridId: input.gridId,
        target: input.target,
      });
      previous?.mounting?.abort();

      // Build a widgetId lookup keyed by layoutId so layout items map to widget identifiers.
      const widgetByLayoutId = new Map<string, string>();
      for (const widget of input.session.widgets) {
        widgetByLayoutId.set(widget.layoutId, widget.id);
      }

      const changes: GridLayoutChange[] = [];
      for (const item of input.session.dashboard.layout) {
        const widgetId = widgetByLayoutId.get(item.id);
        if (!widgetId) {
          continue;
        }

        changes.push({
          widgetId,
          x: item.x,
          y: item.y,
          w: item.w,
          h: item.h,
        });
      }

      await adapter.applyLayout(changes, input.target);
    },

    async bindLayoutResize(
      session: DashboardSession, { scope }: Scoped = {},
    ): Promise<() => void> {
      const { targets: widgetTargets, grids: gridEntries } = scoped(scope);
      const dashboardId = session.dashboard.dashboardId;
      const gridEntry = gridEntries.get(dashboardId);
      if (gridEntry === undefined) {
        throw new DashboardRuntimeException(
          "RUNTIME_TARGET_MISSING",
          `No grid registered for dashboard '${dashboardId}'. Call applyDashboardLayout before bindLayoutResize.`,
          { dashboardId },
        );
      }

      const grid = options.registry.requireGrid(gridEntry.gridId);
      if (!grid.subscribeLayoutChanges) {
        return () => {};
      }

      const widgetById = new Map<string, PersistedWidget>();
      for (const widget of session.widgets) {
        widgetById.set(widget.id, widget);
      }

      let active = true;
      const unsubscribe = await grid.subscribeLayoutChanges(
        gridEntry.target,
        (changes) => {
          if (!active || gridEntries.get(dashboardId) !== gridEntry) return;
          // Resize each affected widget once per grid event batch.
          const touchedWidgetIds = new Set(
            changes.map((change) => change.widgetId)
          );

          for (const widgetId of touchedWidgetIds) {
            const widget = widgetById.get(widgetId);
            if (!widget) {
              continue;
            }

            const target = widgetTargets.get(widget.id)?.target;
            if (target === undefined) {
              continue;
            }

            const adapter = options.registry.requireVisualization(
              widget.visualization.type
            );
            const reportResizeError = (error: unknown) => {
              console.error("[d-dash] widget resize failed", widgetId, error);
            };
            try {
              adapter.resize?.(target)?.catch(reportResizeError);
            } catch (error) {
              reportResizeError(error);
            }
          }
        }
      );

      return () => {
        if (!active) return;
        active = false;
        unsubscribe();
      };
    },

    registerWidgetTargets(targets, { scope } = {}) {
      const entries = scoped(scope).targets;
      const registrations = Object.entries(targets).map(([id, target]) => {
        const entry = { target };
        entries.set(id, entry);
        return { id, entry };
      });
      return () => {
        for (const { id, entry } of registrations) {
          if (entries.get(id) === entry) entries.delete(id);
        }
      };
    },

    createBoundSession(session: DashboardSession): BoundDashboardSession {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      const runtime = this;
      return {
        session,
        applyLayout<TTarget = unknown>(
          input: Omit<ApplyDashboardLayoutInput<TTarget>, "session">,
        ): Promise<void> {
          return runtime.applyDashboardLayout({ ...input, session });
        },
        bindLayoutResize(options?: Scoped): Promise<() => void> {
          return runtime.bindLayoutResize(session, options);
        },
        executeWidget<TTarget = unknown>(
          input: Omit<ExecuteSessionWidgetInput<TTarget>, "session">,
        ): Promise<ExecuteWidgetResult> {
          return runtime.executeWidget({ ...input, session });
        },
        executeAllWidgets(
          input: Omit<ExecuteAllWidgetsInput, "session">,
        ): Promise<ExecuteWidgetResult[]> {
          return runtime.executeAllWidgets({ ...input, session });
        },
        collectWidgetFrames(input) {
          return runtime.collectWidgetFrames({ ...input, session });
        },
        registerWidgetTargets(targets, options) {
          return runtime.registerWidgetTargets(targets, options);
        },
        mount<TGridTarget = unknown>(
          input: Omit<
            MountDashboardInput<TGridTarget>,
            "session"
          >,
        ): Promise<MountDashboardResult> {
          return runtime.mountDashboard({ ...input, session });
        },
        async updateVariables(
          variableValues: Record<string, string | string[]>,
          context: RuntimeContext,
          options: Omit<ExecuteAllWidgetsInput, "session" | "context"> = {},
        ): Promise<ExecuteWidgetResult[]> {
          const { signal } = options;
          try {
            const updated = await runtime.resolveVariables(session, variableValues, signal);
            if (!signal?.aborted) session.resolvedVariables = updated;
          } catch (error) {
            if (!signal?.aborted) throw error;
          }
          // An aborted batch still produces one cancelled outcome and event per widget.
          return runtime.executeAllWidgets({
            ...options,
            session,
            context: { ...context, resolvedVariables: session.resolvedVariables },
          });
        },
      };
    },

    async mountDashboard<TGridTarget = unknown>(
      input: MountDashboardInput<TGridTarget>,
    ): Promise<MountDashboardResult> {
      const { scope, session, signal } = input;
      // A skipped mount must not replace the current grid registration.
      if (signal?.aborted) {
        return { widgetResults: await this.executeAllWidgets(input), unmount() {} };
      }
      options.registry.requireGrid(input.gridId);
      const state = scoped(scope);
      const id = session.dashboard.dashboardId;
      const layout = this.applyDashboardLayout({
        session, scope, gridId: input.gridId, target: input.gridTarget,
      });
      const grid = state.grids.get(id);
      const controller = new AbortController();
      const cancel = () => controller.abort();
      const ownsLayout = () => state.grids.get(id) === grid;
      let unsubscribe: (() => void) | undefined;
      function unmount() {
        const cleanup = unsubscribe;
        unsubscribe = undefined;
        try {
          cleanup?.();
        } catch (error) {
          console.error("[d-dash] grid unsubscribe failed", error);
        } finally {
          if (state.grids.get(id) === grid) state.grids.delete(id);
        }
      }
      try {
        await layout;
        if (!signal?.aborted && ownsLayout()) {
          unsubscribe = await this.bindLayoutResize(session, { scope });
        }
        // Layout and subscription can both yield while a newer mount takes over.
        if (signal?.aborted || !grid || !ownsLayout()) cancel();
        else {
          grid.mounting = controller;
          signal?.addEventListener("abort", cancel, { once: true });
        }
        const widgetResults = await this.executeAllWidgets({ ...input, signal: controller.signal });
        if (controller.signal.aborted) unmount();
        return { widgetResults, unmount };
      } catch (error) {
        unmount();
        throw error;
      } finally {
        signal?.removeEventListener("abort", cancel);
        if (grid?.mounting === controller) delete grid.mounting;
      }
    },

    createSession(dashboard: PersistedDashboard): DashboardSession {
      const validation = this.validateDashboard(dashboard);
      return buildSessionFromValidatedDashboard(validation, dashboard, getNow);
    },

    async createSessionWithRegistryMetrics(
      dashboard: PersistedDashboard,
      userOptions: Omit<
        DashboardValidationOptions,
        "knownDatasources" | "knownVisualizations" | "knownMetrics"
      > = {}
    ): Promise<DashboardSession> {
      const validation = await this.validateDashboardWithRegistryMetrics(
        dashboard,
        userOptions
      );
      return buildSessionFromValidatedDashboard(validation, dashboard, getNow);
    },

    async executeWidget(input) {
      const widget = input.session.widgets.find(candidate => candidate.id === input.widgetId);
      if (!widget) {
        throw new DashboardRuntimeException(
          "RUNTIME_WIDGET_NOT_FOUND",
          `Widget '${input.widgetId}' not found in session.`,
          { widgetId: input.widgetId },
        );
      }
      // Register before queueing so a delayed job cannot overwrite a newer target.
      if (input.target !== undefined && !input.signal?.aborted) {
        const targets = scoped(input.scope).targets;
        if (targets.get(widget.id)?.target !== input.target) {
          targets.set(widget.id, { target: input.target });
        }
      }
      const [result] = await run(
        { ...input, session: { ...input.session, widgets: [widget] } },
        false,
        input.target,
      );
      return result;
    },

    executeAllWidgets(input) {
      return run(input);
    },

    collectWidgetFrames(input) {
      return run(input, true);
    },

    async discoverMetrics(datasourceId?: string): Promise<MetricDefinition[]> {
      if (datasourceId) {
        const adapter = options.registry.requireDatasource(datasourceId);
        if (!adapter.getMetrics) {
          return [];
        }

        const metrics = await adapter.getMetrics();
        return dedupeMetrics(metrics);
      }

      const allMetrics: MetricDefinition[] = [];
      const datasourceIds = options.registry.listDatasourceIds();

      for (const id of datasourceIds) {
        const adapter = options.registry.requireDatasource(id);
        if (!adapter.getMetrics) {
          continue;
        }

        const metrics = await adapter.getMetrics();
        for (const metric of metrics) {
          allMetrics.push(metric);
        }
      }

      return dedupeMetrics(allMetrics);
    },

    async searchMetrics(
      datasourceId?: string,
      query?: string,
      limit: number = 100,
      offset: number = 0,
    ): Promise<MetricSearchResult> {
      // Normalize empty query to undefined for consistent behavior
      const searchQuery = query?.trim() || undefined;

      if (datasourceId) {
        // Search a specific datasource
        const adapter = options.registry.requireDatasource(datasourceId);
        if (!adapter.searchMetrics) {
          // Fallback to getMetrics with client-side filtering and pagination
          if (!adapter.getMetrics) {
            return { metrics: [], total: 0, hasMore: false };
          }
          const allMetrics = await adapter.getMetrics();
          const filtered = filterMetricsByQuery(allMetrics, searchQuery);
          const paginated = filtered.slice(offset, offset + limit);
          return {
            metrics: paginated,
            total: filtered.length,
            hasMore: offset + limit < filtered.length,
          };
        }
        return adapter.searchMetrics(searchQuery ?? "", limit, offset);
      }

      // Search all datasources that support metric search
      const datasourceIds = options.registry.listDatasourceIds();
      const supportingSearch: Array<{
        id: string;
        promise: Promise<MetricSearchResult>;
      }> = [];
      const supportingGetMetrics: Array<{
        id: string;
        promise: Promise<MetricDefinition[]>;
      }> = [];

      for (const id of datasourceIds) {
        const adapter = options.registry.requireDatasource(id);
        if (adapter.searchMetrics) {
          supportingSearch.push({
            id,
            promise: adapter.searchMetrics(searchQuery ?? "", limit, 0),
          });
        } else if (adapter.getMetrics) {
          supportingGetMetrics.push({
            id,
            promise: adapter.getMetrics(),
          });
        }
      }

      // Fetch from datasources that support searchMetrics
      const searchResults = await Promise.all(
        supportingSearch.map((s) => s.promise)
      );

      // Fetch and filter from datasources that only support getMetrics
      const getMetricsResults = await Promise.all(
        supportingGetMetrics.map((s) => s.promise)
      );

      const filteredGetMetrics: MetricDefinition[] = [];
      for (const metrics of getMetricsResults) {
        const filtered = filterMetricsByQuery(metrics, searchQuery);
        filteredGetMetrics.push(...filtered);
      }

      // Aggregate all results
      const allMetrics: MetricDefinition[] = [];
      for (const result of searchResults) {
        allMetrics.push(...result.metrics);
      }
      allMetrics.push(...filteredGetMetrics);

      // Dedupe and paginate
      const deduped = dedupeMetrics(allMetrics);
      const total = deduped.length;
      const paginated = deduped.slice(offset, offset + limit);

      return {
        metrics: paginated,
        total,
        hasMore: offset + limit < total,
      };
    },

    async resolveVariables(
      session: DashboardSession,
      overrides: Record<string, string | string[]> = {},
      signal?: AbortSignal,
    ): Promise<ResolvedVariables> {
      signal?.throwIfAborted();
      const resolved: ResolvedVariables = {};

      for (const variable of session.dashboard.variables ?? []) {
        const override = overrides[variable.name];

        if (variable.type === "custom") {
          // Use override if provided, otherwise fall back to default or first option.
          if (override !== undefined) {
            resolved[variable.name] = override;
          } else if (variable.default !== undefined) {
            resolved[variable.name] = variable.default;
          } else if (variable.options.length > 0) {
            resolved[variable.name] = variable.options[0];
          }
        } else if (variable.type === "textbox") {
          resolved[variable.name] =
            override ?? variable.default ?? "";
        } else if (variable.type === "query") {
          if (override !== undefined) {
            resolved[variable.name] = override;
          } else {
            // Execute a lightweight datasource query to resolve variable options.
            const adapter = options.registry.requireDatasource(variable.datasource);
            try {
              const queryMetric = substituteVariableInString(variable.query, resolved);
              const result = await adapter.query(
                {
                  metric: queryMetric,
                  timeRange: session.dashboardTimeRange,
                },
                { traceId: `var-resolve-${variable.name}`, resolvedVariables: resolved, signal },
              );
              // Collect the first string/number field values as the resolved options.
              const values: string[] = [];
              for (const frame of result.frames) {
                for (const field of frame.fields) {
                  if (field.type === "string" || field.type === "number") {
                    for (const v of field.values) {
                      if (v !== null && v !== undefined) {
                        values.push(String(v));
                      }
                    }
                    break; // Use only the first eligible field.
                  }
                }
              }
              resolved[variable.name] = variable.multi ? values : (values[0] ?? "");
            } catch {
              // Gracefully fall back to empty string on resolution failure.
              resolved[variable.name] = variable.multi ? [] : "";
            }
            signal?.throwIfAborted();
          }
        }
      }

      return { ...resolved, ...overrides };
    },

    serializeSession(
      session: DashboardSession,
      widgetData: Record<string, import("./adapters.js").DataFrame[]>,
    ): SerializedSnapshot {
      return {
        dashboard: session.dashboard,
        capturedAt: getNow(),
        widgetData,
        resolvedVariables: session.resolvedVariables,
      };
    },

    restoreSnapshot(snapshot: SerializedSnapshot): DashboardSession {
      const validation = this.validateDashboard(snapshot.dashboard);
      const restoredSession = buildSessionFromValidatedDashboard(
        validation,
        snapshot.dashboard,
        getNow,
      );
      return {
        ...restoredSession,
        resolvedVariables: snapshot.resolvedVariables,
      };
    },
  };
}

function buildSessionFromValidatedDashboard(
  validation: ValidationResult,
  dashboard: PersistedDashboard,
  getNow: () => number
): DashboardSession {
  const schemaError = toSchemaValidationError(validation);
  if (schemaError) {
    throw new DashboardRuntimeException("SCHEMA_INVALID", schemaError.message, {
      issues: validation.issues.map((issue) => ({
        code: issue.code,
        path: issue.path,
        message: issue.message,
      })),
    });
  }

  if (dashboard.timeRange.type === "inherit") {
    throw new DashboardRuntimeException(
      "SCHEMA_INVALID",
      "Dashboard timeRange cannot use inherit.",
      {
        path: "timeRange",
        type: "inherit",
      }
    );
  }

  return {
    dashboard,
    dashboardTimeRange: resolveDashboardTimeRange(dashboard.timeRange, {
      now: getNow(),
    }),
    widgets: dashboard.widgets,
  };
}

class DashboardRuntimeException extends Error implements DashboardRuntimeError {
  readonly code: DashboardRuntimeError["code"];
  readonly details?: JsonObject;
  readonly retriable = false;

  constructor(
    code: DashboardRuntimeError["code"],
    message: string,
    details?: JsonObject
  ) {
    super(message);
    this.name = "DashboardRuntimeException";
    this.code = code;
    this.details = details;
  }
}

function dedupeMetrics(metrics: MetricDefinition[]): MetricDefinition[] {
  const seen = new Set<string>();
  const deduped: MetricDefinition[] = [];

  for (const metric of metrics) {
    const key = `${metric.datasource}::${metric.id}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(metric);
  }

  return deduped;
}

function filterMetricsByQuery(
  metrics: MetricDefinition[],
  query?: string,
): MetricDefinition[] {
  if (!query) {
    return metrics;
  }

  const lowerQuery = query.toLowerCase();
  return metrics.filter((metric) =>
    metric.id.toLowerCase().includes(lowerQuery),
  );
}
