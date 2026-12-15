---
"@d-dash/core": minor
---

Add experimental widget queries that average two or more metrics on datasources that declare support. Custom datasource implementations should narrow `DatasourceQueryRequest` to the single-metric branch before reading `metric`.

Existing dashboards can be loaded as schema version 1 without migration. Roll back to core 0.4.2 only if no dashboards with aggregate widgets have been saved, since older versions reject those dashboards during validation.
