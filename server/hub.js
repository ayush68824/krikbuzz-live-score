import { WebSocketServer } from "ws";
import crypto from "node:crypto";
import Redis from "ioredis";
import { config } from "./config.js";
import { stmts } from "./db.js";
import { aggregateInnings, oversString, publicBall, runRate, scoreFromInnings } from "./cricket.js";

const instanceId = crypto.randomUUID();
/** @type {Map<string, Set<import('ws').WebSocket>>} */
const rooms = new Map();

let pub = null;
let sub = null;

export function roomSize(matchId) {
  return rooms.get(matchId)?.size || 0;
}

function localSend(matchId, payload) {
  const set = rooms.get(matchId);
  if (!set) return;
  const raw = JSON.stringify(payload);
  for (const ws of set) {
    if (ws.readyState === 1) ws.send(raw);
  }
}

export async function broadcast(matchId, payload) {
  localSend(matchId, payload);
  if (pub) {
    try {
      await pub.publish(
        "krikbuzz:events",
        JSON.stringify({ origin: instanceId, matchId, payload })
      );
    } catch {
      /* stay local */
    }
  }
}

export function scoreboardPayload(match) {
  const balls = stmts.inningsBalls.all(match.id, match.session_id, match.innings);
  const agg = aggregateInnings(balls);
  const batting = match.batting;
  const bowling = batting === match.team_a ? match.team_b : match.team_a;
  return {
    type: "scoreboard",
    matchId: match.id,
    sessionId: match.session_id,
    innings: match.innings,
    status: match.status,
    teamA: match.team_a,
    teamB: match.team_b,
    venue: match.venue,
    score: scoreFromInnings(agg, batting, bowling, match.target),
    topScorer: agg.topScorer,
  };
}

export function ballsAfter(matchId, since) {
  const match = stmts.matchById.get(matchId);
  if (!match) return [];
  const rows = stmts.ballsSince.all(matchId, since);
  const states = new Map();
  const scoreForRow = (row) => {
    const key = `${row.session_id}:${row.innings}`;
    let state = states.get(key);
    if (!state) {
      const prior = stmts.inningsBalls.all(matchId, row.session_id, row.innings).filter((b) => b.seq <= since);
      const agg = aggregateInnings(prior);
      state = { runs: agg.runs, wickets: agg.wickets, legal: agg.legal };
      states.set(key, state);
    }
    state.runs += row.runs;
    if (row.wicket_kind) state.wickets += 1;
    if (row.is_legal) state.legal += 1;
    const batting = row.innings === 1 ? match.team_a : match.team_b;
    const bowling = batting === match.team_a ? match.team_b : match.team_a;
    return {
      batting,
      bowling,
      runs: state.runs,
      wickets: state.wickets,
      overs: oversString(state.legal),
      legalBalls: state.legal,
      runRate: runRate(state.runs, state.legal),
      target: row.innings === 2 ? match.target : null,
    };
  };
  return rows.map((row) => publicBall(row, scoreForRow(row)));
}

export function attachWs(server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    const host = req.headers.host || "localhost";
    const url = new URL(req.url || "/", `http://${host}`);
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req, url);
    });
  });

  wss.on("connection", (ws, _req, url) => {
    const matchId = url.searchParams.get("matchId") || "demo";
    const since = Number(url.searchParams.get("since") || 0);
    const match = stmts.matchById.get(matchId);
    if (!match) {
      ws.close(4004, "unknown match");
      return;
    }

    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    const room = rooms.get(matchId);

    const replay = ballsAfter(matchId, Number.isFinite(since) ? since : 0);
    let last = since;
    for (const ball of replay) {
      ws.send(JSON.stringify(ball));
      last = ball.seq;
    }

    room.add(ws);
    const gap = ballsAfter(matchId, last);
    for (const ball of gap) {
      if (ball.seq > last) {
        ws.send(JSON.stringify(ball));
        last = ball.seq;
      }
    }

    ws.send(JSON.stringify(scoreboardPayload(match)));

    const chats = stmts.recentChat.all(matchId, 40).reverse();
    for (const c of chats) {
      ws.send(
        JSON.stringify({
          type: "chat",
          id: c.id,
          matchId,
          userId: c.user_id,
          name: c.name,
          text: c.text,
          ts: c.created_at,
        })
      );
    }

    ws.on("close", () => {
      room.delete(ws);
    });
    ws.on("error", () => {
      room.delete(ws);
    });
  });

  return wss;
}

export async function initRedis() {
  if (!config.redisUrl) return;
  pub = new Redis(config.redisUrl, { maxRetriesPerRequest: 2, lazyConnect: true, connectTimeout: 2000 });
  sub = new Redis(config.redisUrl, { maxRetriesPerRequest: 2, lazyConnect: true, connectTimeout: 2000 });
  await pub.connect();
  await sub.connect();
  await sub.subscribe("krikbuzz:events");
  sub.on("message", (_ch, raw) => {
    try {
      const msg = JSON.parse(raw);
      if (!msg || msg.origin === instanceId) return;
      localSend(msg.matchId, msg.payload);
    } catch {
      /* drop */
    }
  });
}
