# Weather Backend (`NestJS` + `ws` + Cloud Run)

Real-time weather backend serving current conditions and an 8-hour forecast for Benito Juarez, Mexico City via **both HTTP REST and WebSockets** backed by Open-Meteo.

## Architecture & Data Contract

Both `GET /weather` and WebSocket `weather_update` frames share the canonical `WeatherPayload` contract (`src/weather/weather.types.ts`):

```json
{
  "location": {
    "id": "benito-juarez-mx",
    "name": "Benito Juarez, MX",
    "latitude": 19.385,
    "longitude": -99.1631,
    "timezone": "America/Mexico_City"
  },
  "current": {
    "temperature": 22.4,
    "windspeed": 10.5,
    "weathercode": 1,
    "isDay": true,
    "observedAt": "2026-12-26T18:00:00.000Z"
  },
  "forecast": [
    { "time": "2026-12-26T18:00:00.000Z", "temperature": 22.4, "weathercode": 1 }
  ],
  "fetchedAt": "2026-12-26T18:00:00.000Z"
}
```

### Endpoints & Transports

- **`GET /health`**: Unthrottled liveness probe returning `{ "status": "ok" }`.
- **`GET /weather`** (optional validated `?city=<name>`): Returns `WeatherPayload` with `Cache-Control: public, max-age=30, s-maxage=60, stale-while-revalidate=300` (or HTTP `503` if upstream is unavailable and no stale cache exists).
- **WebSocket (`ws://` / `wss://`)**:
  - Pushes `{ "type": "weather_update", "data": WeatherPayload }` on connect and every 60s while clients are connected.
  - Emits `{ "type": "weather_error", "code": "UPSTREAM_UNAVAILABLE", "message": "...", "retryAfterMs": 30000 }` when upstream fails with an empty cache.

## Caching, Security & DDoS Mitigations

- **60s TTL Singleflight Cache & Stale Fallback** (`src/weather/weather.service.ts`): Concurrent HTTP/WS bursts coalesce into a single outbound Open-Meteo request; serves last-known-good cached data (`stale: true`) for up to 15 minutes during upstream outages.
- **Per-IP Rate Limiting** (`src/security/rate-limit.guard.ts`): HTTP sliding/fixed window (`60 req/min` per IP by default, `429` + `Retry-After`), respecting `trust proxy`.
- **WebSocket Hardening** (`src/security/secure-ws.adapter.ts`, `src/weather/weather.gateway.ts`): Origin allowlist via `verifyClient`, `4 KiB` `maxPayload`, per-IP concurrent cap (`5`) and global cap (`200`), 30s `ping`/`pong` zombie eviction, and inbound message flood disconnect.
- **HTTP & Container Hardening** (`src/main.ts`, `Dockerfile`, `cloudbuild.yaml`): Strict CORS (`ALLOWED_ORIGINS`), security headers, `16kb` Express body limits, 5s upstream Axios timeout, non-root `USER node`, and Cloud Run `--max-instances=3 --concurrency=80 --memory=256Mi --timeout=300`.

### Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` (`8080` in Docker) | Listen port |
| `ALLOWED_ORIGINS` | `localhost` + `https://jafcas.github.io` | Comma-separated CORS & WS allowed origins |
| `WEATHER_CACHE_TTL_MS` | `60000` | Fresh in-memory weather cache TTL (ms) |
| `WEATHER_STALE_TTL_MS` | `900000` | Max stale-on-error cache window (ms) |
| `UPSTREAM_TIMEOUT_MS` | `5000` | Outbound Open-Meteo request timeout (ms) |
| `RATE_LIMIT_MAX` | `60` | Max HTTP requests per IP per window |
| `RATE_LIMIT_WINDOW_MS` | `60000` | HTTP rate-limit window (ms) |
| `WS_MAX_CONNECTIONS_PER_IP` | `5` | Max concurrent WebSockets per client IP |
| `WS_MAX_CONNECTIONS_TOTAL` | `200` | Max concurrent WebSockets per instance |
| `WS_MAX_PAYLOAD_BYTES` | `4096` | Max inbound WebSocket frame size (bytes) |

## Scripts

```bash
npm install
npm run start:dev     # Development watch mode
npm run build         # Compile NestJS to dist/
npm run test          # Run Jest unit tests
npm run test:e2e      # Run Cloud Run e2e checks
npm run cloudly-run   # Build and deploy to Google Cloud Run (cloudbuild.yaml)
```
