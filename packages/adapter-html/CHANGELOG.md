# @d-dash/adapter-html

## 0.1.3

### Patch Changes

- b7dcec9: Support @d-dash/core 0.5.x while retaining the existing 0.4.x range.

  REST and VictoriaMetrics queries forward runtime cancellation to their HTTP
  transport while retaining the existing adapter timeout.

## 0.1.2

### Patch Changes

- Updated dependencies
  - @d-dash/core@0.4.1

## 0.1.1

### Patch Changes

- adjust style

## 0.1.0

### Minor Changes

- Initial release
- Migration of `html` and `text` widget kinds from ECharts adapter
- Implementation of secure, DOM-parser-based HTML sanitizer with linear state-machine fallback (fixes XSS vulnerabilities ReDoS, multi-char bypass, and 404 URL schemes)
