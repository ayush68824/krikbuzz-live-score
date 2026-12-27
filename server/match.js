import crypto from "node:crypto";
import { db, stmts } from "./db.js";
import {
  aggregateInnings,
  legalInOver,
  overRuns,
  predictionPoints,
  publicBall,
  runsBucket,
  scoreFromInnings,
} from "./cricket.js";
import { commentaryFor, inningsSummary } from "./llm.js";
import { INDIA, AUSTRALIA } from "./squads.js";
import { MAX_OVERS, freshInnings, rebuildInnings, rollDelivery, xiFor } from "./engine.js";
import { broadcast, scoreboardPayload } from "./hub.js";

const live = new Map();

function notifyMatch(matchId, eventKey, title, body) {
  const id = crypto.randomUUID();
  const createdAt = Date.now();
  const result = stmts.insertNotification.run(id, matchId, eventKey, title, body, createdAt);
  if (result.changes) {
    broadcast(matchId, { type: "notification", notification: { id, title, body, ts: createdAt } }).catch(() => {});
  }
}

export function ensureDemoMatch() {
  let m = stmts.matchById.get("demo");
  const created = !m;
  if (!m) {
    stmts.insertMatch.run(
      "demo",
      "IND",
      "AUS",
      "Wankhede, Mumbai",
      "live",
      1,
      "IND",
      1,
      null,
      Date.now()
    );
    m = stmts.matchById.get("demo");
  }
  hydrate(m);
  if (created) notifyMatch(m.id, `match-start:${m.session_id}`, "Demo match is live", "India vs Australia has started. Follow every delivery on Krikbuzz Live.");
  return m;
}

function hydrate(match) {
  const balls = stmts.inningsBalls.all(match.id, match.session_id, match.innings);
  const batXi = xiFor(match.batting);
  const bowlTeam = match.batting === match.team_a ? match.team_b : match.team_a;
  const st = rebuildInnings(batXi, xiFor(bowlTeam), balls);
  live.set(match.id, { match, st });
}

function battingSide(match, innings) {
  if (innings === 1) return match.team_a;
  return match.team_b;
}

function bowlingSide(match, innings) {
  return battingSide(match, innings) === match.team_a ? match.team_b : match.team_a;
}

function scoreFor(match, sessionId, innings, uptoSeq) {
  let balls = stmts.inningsBalls.all(match.id, sessionId, innings);
  if (uptoSeq != null) balls = balls.filter((b) => b.seq <= uptoSeq);
  const agg = aggregateInnings(balls);
  const target = innings === 2 ? match.target : null;
  return scoreFromInnings(agg, battingSide(match, innings), bowlingSide(match, innings), target);
}

function scoreOver(match, innings, overNo) {
  const rows = stmts.overBalls.all(match.id, match.session_id, innings, overNo);
  const actual = runsBucket(overRuns(rows));
  const preds = stmts.unscoredPredictions.all(match.id, match.session_id, innings, overNo);
  for (const p of preds) {
    stmts.setPredictionPoints.run(predictionPoints(p.bucket, actual), p.id);
  }
  if (preds.length) {
    broadcast(match.id, {
      type: "leaderboard",
      matchId: match.id,
      rows: leaderboardRows(match.id),
      over: overNo,
      innings,
      actual,
    }).catch(() => {});
  }
}

export function leaderboardRows(matchId) {
  return stmts.leaderboard.all(matchId).map((r, i) => ({
    rank: i + 1,
    userId: r.id,
    name: r.name,
    points: r.points,
    picks: r.picks,
  }));
}

function overLocked(match, innings, overNo) {
  const rows = stmts.overBalls.all(match.id, match.session_id, innings, overNo);
  return rows.length > 0;
}

export function predict({ matchId, userId, innings, over, bucket }) {
  const match = stmts.matchById.get(matchId);
  if (!match) {
    const err = new Error("Match not found");
    err.status = 404;
    throw err;
  }
  if (!["0-5", "6-10", "11+"].includes(bucket)) {
    const err = new Error("bucket must be 0-5, 6-10 or 11+");
    err.status = 400;
    throw err;
  }
  const inn = Number(innings);
  const ov = Number(over);
  if (!Number.isInteger(inn) || inn < 1 || inn > 2 || !Number.isInteger(ov) || ov < 0 || ov > 19) {
    const err = new Error("Invalid innings/over");
    err.status = 400;
    throw err;
  }
  if (inn !== match.innings) {
    const err = new Error("Predictions are only open for the current innings");
    err.status = 409;
    throw err;
  }
  const currentBalls = stmts.inningsBalls.all(match.id, match.session_id, match.innings);
  const legalSoFar = currentBalls.reduce((n, ball) => n + (ball.is_legal ? 1 : 0), 0);
  const eligibleOver = Math.floor(legalSoFar / 6);
  if (ov !== eligibleOver || overLocked(match, inn, ov)) {
    const err = new Error("Predictions are only open before the current over starts");
    err.status = 409;
    throw err;
  }
  const existing = stmts.predictionForOver.get(userId, matchId, match.session_id, inn, ov);
  if (existing) {
    const err = new Error("Already predicted this over");
    err.status = 409;
    throw err;
  }
  const id = crypto.randomUUID();
  try {
    stmts.insertPrediction.run(id, matchId, userId, match.session_id, inn, ov, bucket, Date.now());
  } catch (e) {
    const err = new Error("Already predicted this over");
    err.status = 409;
    throw err;
  }
  return { id, matchId, innings: inn, over: ov, bucket, locked: false };
}

async function attachCommentary(match, row) {
  try {
    const text = await commentaryFor(row);
    stmts.setCommentary.run(text, match.id, row.seq);
    await broadcast(match.id, { type: "commentary", matchId: match.id, seq: row.seq, commentary: text });
  } catch {
    /* feed already went out */
  }
}

async function maybeSummary(match, innings, sessionId) {
  const balls = stmts.inningsBalls.all(match.id, sessionId, innings);
  const agg = aggregateInnings(balls);
  const facts = {
    innings: {
      batting: battingSide(match, innings),
      bowling: bowlingSide(match, innings),
      runs: agg.runs,
      wickets: agg.wickets,
      overs: agg.overs,
      runRate: agg.runRate,
      topScorer: agg.topScorer,
    },
    batters: agg.batters.slice(0, 6),
  };
  try {
    const s = await inningsSummary(facts);
    stmts.insertSummary.run(
      match.id,
      sessionId,
      innings,
      s.summary,
      JSON.stringify(s.highlights),
      Date.now()
    );
    await broadcast(match.id, {
      type: "innings_summary",
      matchId: match.id,
      sessionId,
      innings,
      summary: s.summary,
      highlights: s.highlights,
    });
  } catch {
    /* optional */
  }
}

export function bowlOne(matchId) {
  const wrapped = live.get(matchId);
  if (!wrapped) {
    const m = stmts.matchById.get(matchId);
    if (!m) return null;
    hydrate(m);
  }
  const ctx = live.get(matchId);
  let { match, st } = ctx;

  if (st.finished) {
    endInnings(ctx);
    match = ctx.match;
    st = ctx.st;
  }

  const innBalls = stmts.inningsBalls.all(match.id, match.session_id, match.innings);
  const agg = aggregateInnings(innBalls);
  const pressure = match.innings === 2 && match.target
    ? Math.min(1, Math.max(0, (match.target - agg.runs) / Math.max(1, (MAX_OVERS * 6 - agg.legal))))
    : agg.legal / (MAX_OVERS * 6);

  const d = rollDelivery(st, pressure);
  d.innings = match.innings;
  const seq = stmts.nextSeq.get(match.id).seq + 1;
  const ts = Date.now();

  const persist = db.transaction(() => {
    stmts.insertBall.run(
      match.id,
      seq,
      match.session_id,
      match.innings,
      d.over_no,
      d.ball_no,
      d.batsman,
      d.non_striker,
      d.bowler,
      d.runs,
      d.runs_off_bat,
      d.extra_type,
      d.extra_runs,
      d.is_legal,
      d.wicket_kind,
      d.player_out,
      null,
      ts
    );
  });
  persist();

  const row = {
    match_id: match.id,
    seq,
    session_id: match.session_id,
    innings: match.innings,
    ...d,
    commentary: null,
    created_at: ts,
    is_legal: d.is_legal,
  };

  if (d.wicket_kind) {
    notifyMatch(match.id, `wicket:${match.session_id}:${seq}`, "Wicket! A breakthrough", `${d.player_out || d.batsman} is out. Follow the live match for the next delivery.`);
  }

  // advance in-memory state using the stored ball
  const after = stmts.inningsBalls.all(match.id, match.session_id, match.innings);
  ctx.st = rebuildInnings(st.battingXi, st.bowlingXi, after);

  const overRows = stmts.overBalls.all(match.id, match.session_id, match.innings, d.over_no);
  if (legalInOver(overRows) >= 6 || ctx.st.finished) {
    scoreOver(match, match.innings, d.over_no);
  }

  if (match.innings === 2 && match.target != null) {
    const nowAgg = aggregateInnings(after);
    if (nowAgg.runs >= match.target) ctx.st.finished = true;
  }

  if (ctx.st.finished) {
    endInnings(ctx);
  }

  match = stmts.matchById.get(match.id);
  ctx.match = match;
  const score = scoreFor(match, row.session_id, row.innings, seq);
  const payload = publicBall(row, score);
  broadcast(match.id, payload).catch(() => {});
  broadcast(match.id, scoreboardPayload(match)).catch(() => {});
  setImmediate(() => attachCommentary(match, { ...row, ...d }));
  return payload;
}

function endInnings(ctx) {
  const match = stmts.matchById.get(ctx.match.id);
  const inn = match.innings;
  const sessionId = match.session_id;
  const agg = aggregateInnings(stmts.inningsBalls.all(match.id, sessionId, inn));

  if (inn === 1) {
    const target = agg.runs + 1;
    stmts.updateMatch.run("live", sessionId, match.team_b, 2, target, match.id);
    const updated = stmts.matchById.get(match.id);
    ctx.match = updated;
    ctx.st = freshInnings(xiFor(updated.batting), xiFor(bowlingSide(updated, 2)));
    setImmediate(() => maybeSummary(updated, 1, sessionId));
    notifyMatch(match.id, `innings-break:${sessionId}:1`, "Innings break", `${match.team_a} set a target of ${target} for ${match.team_b}.`);
    broadcast(match.id, { type: "innings_break", matchId: match.id, innings: 1, target }).catch(() => {});
    return;
  }

  stmts.updateMatch.run("live", sessionId + 1, match.team_a, 1, null, match.id);
  const next = stmts.matchById.get(match.id);
  ctx.match = next;
  ctx.st = freshInnings(INDIA, AUSTRALIA);
  setImmediate(() => maybeSummary(match, 2, sessionId));
  notifyMatch(match.id, `match-cycle:${sessionId}`, "Demo match cycle completed", "The simulated match is restarting for another live demo.");
  broadcast(match.id, { type: "match_reset", matchId: match.id, sessionId: next.session_id }).catch(() => {});
}

export function askFacts(matchId) {
  const match = stmts.matchById.get(matchId);
  if (!match) return null;
  const balls = stmts.inningsBalls.all(match.id, match.session_id, match.innings);
  const agg = aggregateInnings(balls);
  const last = balls.slice(-8).map((b) => ({
    seq: b.seq,
    over: `${b.over_no}.${b.ball_no}`,
    batsman: b.batsman,
    bowler: b.bowler,
    runs: b.runs,
    extra: b.extra_type,
    wicket: b.wicket_kind,
  }));
  const allSession = stmts.sessionBalls.all(match.id, match.session_id);
  const inn1 = aggregateInnings(allSession.filter((b) => b.innings === 1));
  return {
    matchId: match.id,
    teams: { a: match.team_a, b: match.team_b },
    venue: match.venue,
    status: match.status,
    innings: {
      number: match.innings,
      batting: match.batting,
      runs: agg.runs,
      wickets: agg.wickets,
      overs: agg.overs,
      legalBalls: agg.legal,
      runRate: agg.runRate,
      topScorer: agg.topScorer,
    },
    innings1: match.innings === 2 ? { runs: inn1.runs, wickets: inn1.wickets, overs: inn1.overs, topScorer: inn1.topScorer } : null,
    target: match.target,
    striker: ctxStriker(match.id),
    nonStriker: live.get(match.id)?.st.nonStriker || null,
    bowler: live.get(match.id)?.st.bowler || null,
    batters: agg.batters,
    lastBalls: last,
    note: "Use only these fields. Do not invent players or numbers.",
  };
}

function ctxStriker(matchId) {
  return live.get(matchId)?.st.striker || null;
}

export function matchPublic(m) {
  const balls = stmts.inningsBalls.all(m.id, m.session_id, m.innings);
  const agg = aggregateInnings(balls);
  return {
    id: m.id,
    teamA: m.team_a,
    teamB: m.team_b,
    venue: m.venue,
    status: m.status,
    sessionId: m.session_id,
    innings: m.innings,
    batting: m.batting,
    target: m.target,
    score: scoreFromInnings(agg, m.batting, bowlingSide(m, m.innings), m.target),
  };
}

