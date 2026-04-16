# System overview

```mermaid
flowchart LR
  renderer_service["✅ renderer-service<br/><small>Node/Express on Fly.io</small>"]
  audit_api["✅ audit-api<br/><small>PHP Laravel</small>"]
  dashboard["— dashboard<br/><small>Next.js on Vercel</small>"]

  renderer_service --> audit_api
  audit_api --> dashboard
```
