# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Added

- New `@d-dash/adapter-html` package for secure HTML and text widgets.
- New `@d-dash/builder` package for a fluent, type-safe dashboard construction SDK.
- Support for `gauge`, `bar`, `pie`, and `heatmap` in ECharts adapter.
- Gridstack layout change event bridge to host callbacks.
- REST and VictoriaMetrics `getMetrics()` metadata discovery.
- Root release scripts and validation utilities.
- TypeDoc configuration for API documentation generation.

### Changed

- **BREAKING (`@d-dash/core` 0.5.0)**: Dashboard runtime and bound-session methods
  return per-widget outcomes. Runtime events require `runId` and completed events
  include the datasource result. Widget execution now shares a concurrency limit
  and a per-widget timeout. See the [0.5.0 migration guide](docs/MIGRATION.md).
- **BREAKING**: Removed `stat`, `text`, and `html` kinds from `@d-dash/adapter-echarts`.
- **BREAKING**: `html` and `text` widget support moved to dedicated `@d-dash/adapter-html` package.
- **BREAKING**: Removed `sanitizeHtml` option from ECharts adapter (now handled by HTML adapter).
- Improved HTML security with a `DOMParser`-based sanitizer (browser) and linear state-machine fallback (Node).
