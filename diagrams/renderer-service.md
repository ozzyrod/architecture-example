# renderer-service

**Runtime:** Node/Express on Fly.io  
**Repo:** your-org/renderer-service  
**Status:** ✅ conforming

Headless browser renderer for page analysis. Accepts a public URL, loads it in a headless browser, and returns structured data about the page's scripts, console output, and security violations.

## `POST /render`

Synchronously render a public URL in a headless browser and return structured analysis.

### Request fields

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `url` | `url` | yes | Must be a valid http or https URL. Private and reserved IP ranges are blocked for SSRF protection. |
| `timeout` | `integer` | no | Maximum seconds to wait for page load. Defaults to 30. |

### Actions

| Action | Method | URL |
| --- | --- | --- |
| `render` | `POST` | `/render` |

### Sequence

```mermaid
sequenceDiagram
  autonumber
  participant Client
  participant Service
  Client->>Service: POST /render
  Service-->>Client: 200 success
  note over Service: errors — 401, 422, 429, 502, 503, 500
```

### Response variants

- **success** (`200`) — Render completed. All findings returned in one synchronous response.
- **error-401** (`401`) `code: UNAUTHORIZED` — Missing or invalid bearer token.
- **error-422** (`422`) `code: INVALID_REQUEST` — Validation failure.
- **error-429** (`429`) `code: RATE_LIMITED` — Rate limit exceeded.
- **error-502** (`502`) `code: UPSTREAM_FAILED` — Target URL could not be fetched.
- **error-503** (`503`) `code: MISCONFIGURED` — Service misconfigured.
- **error-500** (`500`) `code: RENDER_FAILED` — Internal failure while rendering.

## `GET /health`

Liveness probe. Returns 200 with `{ status: "ok" }`.

### Actions

| Action | Method | URL |
| --- | --- | --- |
| `check` | `GET` | `/health` |

### Sequence

```mermaid
sequenceDiagram
  autonumber
  participant Client
  participant Service
  Client->>Service: GET /health
  Service-->>Client: 200 success
```

### Response variants

- **success** (`200`) — Service is up and reachable.
