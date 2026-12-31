# @d-dash/adapter-echarts

ECharts-backed visualization adapters for d-dash.

## Install

This package expects:

- `@d-dash/core`
- `echarts` (peer dependency)

## Usage

```ts
import * as echarts from "echarts";
import { createEChartsAdapters } from "@d-dash/adapter-echarts";

for (const adapter of createEChartsAdapters({ echarts })) {
  registry.registerVisualization(adapter);
}
```

Created adapters:

- `timeseries`
- `gauge`
- `bar`
- `pie`
- `heatmap`

### Bar time labels

Pass `formatBarTimeLabels(timestamps, pattern)` to `createEChartsAdapters` to
format the labels of a bar chart whose category field contains epoch
milliseconds. Return one label per timestamp. The second argument comes from
the widget's `options.timeFormat` string. An absent pattern lets the host
choose a default. The formatter runs once per render and changes only the
axis labels. Category values and default tooltip titles retain their existing
representations.

An explicit category axis data override or `axisLabel.formatter` takes
precedence. Without a host formatter, existing bar chart options and behavior
are preserved.

## Target shape

```ts
type EChartsTarget = {
  el: HTMLElement;
  theme?: string;
};
```
