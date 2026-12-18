export type { JsonArray, JsonObject, JsonPrimitive, JsonValue } from "./json.js";

export type { DDashError, DDashErrorCode } from "./errors.js";

export type {
  DashboardMeta,
  LayoutItem,
  MetricDefinition,
  PersistedCustomVariable,
  PersistedDashboard,
  PersistedQueryVariable,
  PersistedTextboxVariable,
  PersistedTimeRange,
  PersistedVariable,
  PersistedWidget,
  SchemaVersion,
  VisualizationKind,
  WidgetDisplay,
  WidgetQuery,
  WidgetVisualization,
} from "./schema.js";

export type {
  MigrationResult,
  VersionedPersistedDashboard,
} from "./migrations.js";

export {
  LATEST_SCHEMA_VERSION,
  migratePersistedDashboard,
} from "./migrations.js";

export type {
  ResolvedStep,
  ResolvedTimeRange,
  ResolvedVariables,
  ResolvedWidgetExecutionRequest,
  RuntimeContext,
  RuntimeWidget,
  TimeRangeResolveError,
  TimeResolveOptions,
} from "./runtime.js";

export {
  resolveDashboardTimeRange,
  resolveWidgetTimeRange,
} from "./runtime.js";

export type {
  BuildWidgetExecutionRequestInput,
  ExecuteWidgetInput,
  ExecuteWidgetRenderInput,
} from "./execution.js";

export {
  buildWidgetExecutionRequest,
  executeWidget,
  executeWidgetQuery,
  executeWidgetRender,
} from "./execution.js";

export type {
  DataField,
  DataFieldType,
  DataFrame,
  DatasourceAdapter,
  DatasourceCapabilities,
  DatasourceQueryError,
  DatasourceQueryPartial,
  DatasourceQueryRequest,
  DatasourceQueryResult,
  DatasourceQuerySuccess,
  GridAdapter,
  GridCapabilities,
  GridLayoutChange,
  GridLayoutChangeHandler,
  MetricSearchResult,
  ScalarValue,
  VisualizationAdapter,
  VisualizationCapabilities,
  VisualizationRenderRequest,
} from "./adapters.js";

export type {
  AdapterRegistry,
  RegistryDuplicatePolicy,
  RegistryError,
  RegistryOptions,
} from "./registry.js";

export { createAdapterRegistry } from "./registry.js";

export type {
  DashboardValidationOptions,
  ValidationIssue,
  ValidationIssueCode,
  ValidationResult,
} from "./validation.js";
export {
  toSchemaValidationError,
  validatePersistedDashboard,
} from "./validation.js";

export type {
  ApplyDashboardLayoutInput,
  BoundDashboardSession,
  CollectWidgetFramesInput,
  DashboardPreflightResult,
  DashboardRuntimeError,
  DashboardRuntime,
  DashboardRuntimeOptions,
  DashboardSession,
  ExecuteAllWidgetsInput,
  ExecuteSessionWidgetInput,
  ExecuteWidgetResult,
  MountDashboardInput,
  MountDashboardResult,
  RuntimeEvent,
  RuntimeEventHandler,
  SerializedSnapshot,
} from "./dashboard-runtime.js";

export { createDashboardRuntime } from "./dashboard-runtime.js";
