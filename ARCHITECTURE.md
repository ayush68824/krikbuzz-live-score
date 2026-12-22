# Krikbuzz Live — Architecture

## System overview

```mermaid
flowchart LR
  Browser[React mobile-first client] <-->|HTTPS + WebSocket| API[Express API + WS hub]
  API <--> DB[(SQLite WAL database)]
  API --> Sim[Demo ball simulator]
  Sim --> DB
  Sim --> Hub[Sequenced event publisher]
  Hub --> Browser
  Hub <--> Redis[(Optional Redis pub/sub)]
  API --> AI[LLM provider: Groq / Gemini / OpenRouter]
  AI --> API
```

## Components

- **React/Vite client:** authentication, scoreboard, ball feed, prediction controls, leaderboard, fan chat and Ask the Match. It keeps the last observed ball sequence and replays missing deliveries after reconnect.
- **Express API:** validates requests, applies JWT authentication and role checks, reads/writes persisted data and exposes the required REST contract.
- **Simulator:** a persistent process emits a demo delivery at an interval capped below three seconds. A ball is stored before its event is broadcast. Commentary generation runs asynchronously.
- **WebSocket hub:** rooms are keyed by match ID. A new connection receives all persisted balls after its `since` sequence in ascending order, then receives live match events. Optional Redis pub/sub fans events between hub instances.
- **SQLite:** durable source of truth for users, matches, balls, predictions, chat and innings summaries. WAL and indexes support concurrent readers and ordered replay.
- **AI adapter:** provider-agnostic adapter for Groq, Gemini or OpenRouter. Timeouts and deterministic fallbacks keep the live feed independent of provider availability.

## Data model

```mermaid
erDiagram
  USERS ||--o{ PREDICTIONS : submits
  USERS ||--o{ CHAT : writes
  MATCHES ||--o{ BALLS : contains
  MATCHES ||--o{ PREDICTIONS : receives
  MATCHES ||--o{ CHAT : contains
  MATCHES ||--o{ INNINGS_SUMMARIES : produces
  USERS { string id PK string email UK string password_hash string name string role }
  MATCHES { string id PK string team_a string team_b string status int session_id string batting int innings int target }
  BALLS { string match_id PK int seq PK int session_id int innings int over_no int ball_no int runs int runs_off_bat int is_legal string wicket_kind }
  PREDICTIONS { string id PK string match_id string user_id int session_id int innings int over_no string bucket int points }
  CHAT { string id PK string match_id string user_id string text int created_at }
  INNINGS_SUMMARIES { string match_id PK int session_id PK int innings PK string summary string highlights }
```

### Important constraints

- `balls` primary key `(match_id, seq)` guarantees a unique increasing delivery sequence per match.
- `predictions` has a unique key `(user_id, match_id, session_id, innings, over_no)` to prevent duplicate picks.
- Prediction buckets are constrained to `0-5`, `6-10`, `11+`.
- User roles are constrained to `fan` or `admin`.

## Reconnect protocol

1. Client stores `lastSeq` after receiving a delivery.
2. Client opens `/ws?matchId=demo&since=lastSeq`.
3. Server selects persisted deliveries where `seq > lastSeq`, ordered ascending.
4. Server registers the socket in the match room and performs a second gap query.
5. Live messages carry the same `seq`; client ignores duplicates and detects gaps.
6. If a gap is detected, client fetches `/api/matches/:id/balls?since=lastSeq` and merges by sequence.

This makes the database the replay authority rather than relying on ephemeral socket buffers.

## Score calculation

Team runs include batter runs and extras. Overs and run rate use legal deliveries only. The scorecard is derived from persisted innings deliveries. Each ball event includes a score snapshot calculated through that sequence.

## Prediction lifecycle

- A pick is accepted only for the current innings and the next over whose first delivery has not yet started.
- The first delivery locks the over because a ball row exists for that over.
- On over completion, total over runs are mapped to a bucket and all unscored picks are awarded 10 / 3 / 0 points.
- The leaderboard aggregates scored picks and is broadcast after scoring.

## AI boundaries

- Commentary input is limited to a single delivery's recorded facts. It runs after persistence and after the ball event is sent.
- Common numeric questions are answered by deterministic database-derived facts.
- Unknown questions are declined. The limited LLM summary path receives only recent stored deliveries and is checked for unsupported names/numbers.
- Chat moderation is asynchronous; clearly blocked local patterns are rejected and an optional model provider adds semantic moderation.

## Trade-offs and scaling to 100,000 fans

The current SQLite deployment is intentionally simple and durable for the challenge. SQLite supports a single writer, and Redis pub/sub only distributes events; it does not provide multi-writer database semantics. At 100,000 fans, the first pressure points are the single database writer, per-client socket fan-out, chat/prediction writes and repeated scorecard aggregation.

A production scale-out would use PostgreSQL with indexed/partitioned ball history, Redis Streams or pub/sub, a dedicated simulator/event worker, multiple stateless WebSocket gateways, shared Redis rate limits, cached scoreboard snapshots and CDN delivery for static assets. Load testing must measure p50/p95/p99 event latency, reconnect replay throughput, memory per socket and database write saturation.

## Operational considerations

- Use TLS/WSS at the edge and keep the Node service persistent.
- Store secrets in deployment environment variables, never in Git.
- Persist the SQLite file on a mounted volume for single-instance deployment.
- Monitor simulator heartbeat, WebSocket connected count, event lag, AI provider failures, rate-limit rejections and database latency.
- Back up the database and rotate admin credentials before public exposure.
