import {
  createAdapterRegistry,
  createDashboardRuntime,
  type CollectWidgetFramesInput,
  type ExecuteWidgetResult,
} from "@d-dash/core";

const runtime = createDashboardRuntime({ registry: createAdapterRegistry() });

export function capture(input: CollectWidgetFramesInput): Promise<ExecuteWidgetResult[]> {
  return runtime.collectWidgetFrames(input);
}
