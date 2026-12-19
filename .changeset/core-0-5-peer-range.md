---
"@d-dash/adapter-echarts": patch
"@d-dash/adapter-gridstack": patch
"@d-dash/adapter-html": patch
"@d-dash/adapter-table": patch
"@d-dash/builder": patch
"@d-dash/datasource-grpc": patch
"@d-dash/datasource-rest": patch
"@d-dash/datasource-victoriametrics": patch
---

Support @d-dash/core 0.5.x while retaining the existing 0.4.x range.

REST and VictoriaMetrics queries forward runtime cancellation to their HTTP
transport while retaining the existing adapter timeout.
