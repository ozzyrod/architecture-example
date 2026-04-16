# audit-api

**Runtime:** PHP Laravel  
**Repo:** your-org/audit-api  
**Status:** ✅ conforming

API that orchestrates page audits and enriches results. Accepts a URL, enqueues a background job that calls the renderer service, and returns enriched analysis. Asynchronous: returns 202 with an id, then clients poll until completion.

## `POST /api/audit`

Submit a URL for asynchronous page auditing. Returns a pending audit ID immediately. Poll `GET /api/audit/{id}` for the result.

### Request fields

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `url` | `url` | yes | Must be a valid http or https URL. Max 2048 characters. Private IP ranges are blocked. |

### Actions

| Action | Method | URL |
| --- | --- | --- |
| `audit` | `POST` | `/api/audit` |
| `show` | `GET` | `/api/audit/⟨id⟩` _(templated)_ |

### Sequence

```mermaid
sequenceDiagram
  autonumber
  participant Client
  participant Service
  Client->>Service: POST /api/audit
  Service-->>Client: 202 accepted + id
  Client->>Service: GET /api/audit/⟨id⟩
  Service-->>Client: pending | completed | failed
  note over Service: errors — 404, 422, 503
```

### Status machine

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> completed
  completed --> [*]
  pending --> failed
  failed --> [*]
```

### Response variants

- **accepted** (`202`) — Audit accepted and queued for processing.
- **pending** — Poll result while the background job is still running.
- **completed** — Job finished successfully. Contains enriched analysis.
- **failed** — Job failed. Contains the error message.
- **error-404** (`404`) — Audit result not found.
- **error-422** (`422`) — Invalid URL or validation failure.
- **error-503** (`503`) — Service temporarily unavailable.
