# Krikbuzz Live

A mobile-first live cricket match centre with a persistent demo T20 match, sequenced ball feed, WebSocket delivery fan-out, replay on reconnect, over predictions, leaderboard, fan chat and match-data-grounded AI assistance.

> The built-in India vs Australia match is a simulator for demonstration and evaluation. It is not an official live cricket data feed.

## Stack

- React 18 + Vite
- Node.js 20+ + Express
- WebSockets (`ws`)
- SQLite (`better-sqlite3`, WAL mode)
- JWT + bcrypt password hashing
- Optional Redis pub/sub for WebSocket fan-out between API instances
- Optional Groq, Gemini or OpenRouter provider for AI commentary, moderation and innings summaries

## Local setup

```bash
npm install
cp .env.example .env
```

Set a unique `JWT_SECRET` (at least 32 characters) and a unique `ADMIN_PASSWORD` (at least 12 characters) before exposing a production deployment. Production startup refuses the insecure defaults. Change the demo fan password or disable that seeded account if your evaluation environment does not require it. Add one AI provider key to enable hosted model calls. Without a key, ball commentary uses deterministic templates and unsupported Ask the Match questions are declined.

```bash
npm run dev
```

- Frontend: http://localhost:5173
- API: http://localhost:8080/api/health
- WebSocket: ws://localhost:8080/ws?matchId=demo&since=0

Production build and run:

```bash
npm run build
npm start
```

The server serves `web/dist` and the API from the same origin, so a single persistent Node service supports the UI and WebSocket upgrade path.

## Demo accounts

| Role | Email | Password |
|---|---|---|
| Fan | `demo@krikbuzz.local` | `demo12345` |
| Admin | Value of `ADMIN_EMAIL` | Value of `ADMIN_PASSWORD` |

Change both passwords in `.env` before public deployment. Admin simulation uses `POST /api/matches/:id/simulate` and requires an admin bearer token.

## Environment

See `.env.example`. Important variables:

- `PORT`: HTTP port (default 8080)
- `JWT_SECRET`: signing secret; use a long random value
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`: seeded admin account
- `SIMULATOR`: set to `0` to disable automatic ball generation
- `BALL_INTERVAL_MS`: simulator interval; values are capped below 3 seconds
- `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`: optional AI provider credentials
- `REDIS_URL`: optional Redis pub/sub URL
- `DB_PATH`: optional SQLite database path; use a persistent volume in production
- `CORS_ORIGIN`: comma-separated allowed browser origins; same-origin production deployments can leave it empty

## API contract

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` with `{email,password,name}`
- `POST /api/auth/login` with `{email,password}`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }`
- `GET /ws?matchId=<id>&since=<seq>` → sequenced `type: "ball"` messages plus scoreboard/commentary/chat events
- `POST /api/matches/:id/predictions` with `{innings,over,bucket}`; bucket is `0-5`, `6-10` or `11+`
- `GET /api/matches/:id/leaderboard`
- `GET /api/matches/:id/chat`
- `POST /api/matches/:id/chat` with `{text}`
- `POST /api/matches/:id/ask` with `{question}` → `{ "answer": "..." }`
- `POST /api/matches/:id/simulate` (admin only)

Protected endpoints require `Authorization: Bearer <token>`.

## Realtime and reconnect

Each persisted delivery receives a monotonically increasing `seq` within the match. The client stores its latest sequence and reconnects using `/ws?matchId=demo&since=<lastSeq>`. The server queries all rows with `seq > since` ordered ascending, registers the socket for live events, then checks for a replay gap. The client deduplicates by sequence and can request `GET /api/matches/demo/balls?since=<lastSeq>` if it detects a gap. Commentary is generated asynchronously after the ball is stored and broadcast, so the LLM never blocks the delivery event.

## Predictions

Predictions are accepted only for the current innings and the next not-yet-started over. A unique database constraint enforces one pick per user, match session, innings and over. When the over completes, picks are scored: 10 for the exact bucket, 3 for an adjacent bucket, otherwise 0.

## AI safety and grounding

- Commentary receives delivery facts only and is emitted asynchronously; a deterministic fallback is used if the provider is unavailable.
- Numeric scorecard questions (score, wickets, run rate, top scorer, batting pair and target) are answered from persisted match facts by deterministic code.
- Unsupported questions are declined instead of allowing the model to invent data. A limited LLM path is used for summaries of stored recent deliveries and validated against the names/numbers in those facts.
- Chat uses provider moderation when configured plus a local abuse-pattern fallback. For stronger production moderation, configure a provider and add a dedicated moderation service and review queue.
- AI provider calls have an 8-second timeout and do not block the live ball broadcast.

## Tests

```bash
npm test
npm run build
```

Tests cover API authentication and role enforcement, scoring arithmetic, legal-ball accounting, prediction buckets/points, simulator delivery shape and the realtime ball payload contract. Before evaluation, additionally run a deployment-level 50-client WebSocket test and manual reconnect/network interruption tests against the public URL.

## Deployment

Deploy as a persistent Node service (Docker, Railway, Render or a VPS) with WebSocket support. Mount a persistent volume at the SQLite database directory. Set `PORT`, `JWT_SECRET`, admin credentials and AI credentials in the platform's secret manager. Do not commit `.env` or any provider key. Keep the process alive continuously; do not use a serverless function platform that suspends the simulator or drops WebSocket connections.

## Current limitations

- SQLite is suitable for a single application instance and a demo workload. Redis distributes WebSocket events but does not turn SQLite into a multi-writer database. For 100,000 concurrent fans, migrate match/ball/prediction/chat persistence to PostgreSQL, use Redis streams/pub-sub, horizontally scaled stateless API/WebSocket nodes, a dedicated simulator worker and CDN/cache for read-heavy scorecard data.
- Chat's in-process fallback rate limiter is per instance; use Redis-backed atomic rate limiting for multi-instance deployments.
- Push notifications and voice Ask the Match are not included in this build.

## Feature status

| Feature | Status |
|---|---|
| Signup/login and server-enforced fan/admin roles | Implemented |
| Persistent sequenced ball feed and score snapshots | Implemented |
| Demo simulator (sub-3-second cadence) | Implemented |
| WebSocket live fan-out and reconnect replay | Implemented; run the 50-client load test against deployment |
| Over prediction lock, uniqueness and scoring | Implemented |
| Leaderboard and realtime update | Implemented |
| Fan chat, 5-per-10-second limit and moderation adapter | Implemented; semantic AI moderation requires a configured provider key |
| Ball commentary | Implemented; AI-generated with provider key, deterministic fallback without one |
| Ask the match | Implemented; deterministic scorecard answers and grounded recent-ball summary |
| Offline cached scorecard/PWA shell | Basic service-worker caching implemented |
| Push notifications / voice Ask the Match | Not implemented |
| Redis event pub/sub | Implemented; requires `REDIS_URL` and shared production-grade persistence for multi-node operation |

## AI usage log

- **Ball commentary:** sends only the current delivery fields (innings, over/ball, batter, bowler, runs, extras and wicket) to the configured provider. Runs asynchronously after the ball is persisted and broadcast.
- **Chat moderation:** sends the proposed message to the configured provider for semantic moderation; local abuse-pattern checks run as a fallback. The API returns HTTP 422 when a message is blocked.
- **Ask the match:** deterministic code answers numerical/statistical questions from the stored scorecard. The optional model is restricted to summarizing stored recent deliveries; unsupported questions are refused.
- **Innings recap:** an optional model creates a short recap and three highlights from stored innings facts; deterministic fallback is used if the provider is unavailable.
- No provider API key is included in the repository. Configure one through the deployment secret manager.

## Verification log

- Run `npm test` after installing dependencies; the suite includes API auth/role checks and cricket contract/unit tests.
- Run `npm run build` to verify the production frontend bundle.
- Start the service and run `npm run smoke` and `npm run loadtest` against the local or deployed API.
- Record only results actually observed in your own environment; do not treat this checklist as a completed test report.

## Premium live-centre interface

The web client includes a responsive dark-cinematic match centre with a live score hero, simulated pitch visual, momentum trend, delivery feed, next-over prediction controls, leaderboard, fan arena and AI match analyst. The match centre uses the existing `/api` contract and `/ws` stream; match score, ball feed, predictions, leaderboard, chat and Ask the Match remain connected to the backend. The momentum graphic is a visual trend treatment, while the displayed run rate and 20-over projection are calculated from the current match score data. The demo match and its data are simulated, not official live cricket data.

Run the UI locally with `npm run dev` (starts both API and Vite together). If the API is already running separately on port 8080, start only the frontend with `npx vite --config web/vite.config.js` to avoid `EADDRINUSE`.

## Recent UX improvements

- Team badges use dedicated India and Australia SVG flag assets rather than emoji approximations.
- Match events (wickets, innings breaks and demo-cycle resets) are persisted as in-app notifications and delivered to connected clients over the match WebSocket.
- Users can mark notifications individually or mark all as read. Browser notification permission can be enabled for foreground alerts while the app is open.
- Ask the Match includes speech input where the browser supports the Web Speech API and spoken answers through SpeechSynthesis.
- The service worker includes push-event display and notification-click handling. **Background Web Push delivery is not fully wired to a VAPID sender in this release**; it requires VAPID key configuration and a push delivery provider before it should be described as complete.

## Notification behaviour and limitations

In-app notifications are stored in SQLite and are shared match events. Read state is per user. Foreground browser alerts require notification permission and an active app session. Voice input depends on browser support and microphone permission; Chrome/Edge generally provide the most compatible Web Speech API implementation. Voice answers use the browser's local speech synthesis engine.
