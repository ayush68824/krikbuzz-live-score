import crypto from "node:crypto";
import { Router } from "express";
import { stmts } from "./db.js";
import { adminRequired, authRequired, createUser, publicUser, signToken, verifyPassword } from "./auth.js";
import { ballsAfter, broadcast } from "./hub.js";
import { answerQuestion, moderateChat } from "./llm.js";
import { askFacts, bowlOne, leaderboardRows, matchPublic, predict } from "./match.js";

const chatHits = new Map();
const authHits = new Map();
const askHits = new Map();

function rateLimitAuth(req, res, next) {
  const key = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const recent = (authHits.get(key) || []).filter((t) => now - t < 15 * 60_000);
  if (recent.length >= 20) return res.status(429).json({ error: "Too many authentication attempts. Try again later." });
  recent.push(now);
  authHits.set(key, recent);
  if (authHits.size > 5000) {
    for (const [k, values] of authHits) if (!values.some((t) => now - t < 15 * 60_000)) authHits.delete(k);
  }
  next();
}

function rateLimitChat(userId, matchId) {
  const key = `${userId}:${matchId}`;
  const now = Date.now();
  const prev = (chatHits.get(key) || []).filter((t) => now - t < 10_000);
  if (prev.length >= 5) return false;
  prev.push(now);
  chatHits.set(key, prev);
  if (chatHits.size > 5000) {
    for (const [k, values] of chatHits) if (!values.some((t) => now - t < 10_000)) chatHits.delete(k);
  }
  return true;
}

function rateLimitAsk(userId) {
  const now = Date.now();
  const recent = (askHits.get(userId) || []).filter((t) => now - t < 60_000);
  if (recent.length >= 10) return false;
  recent.push(now);
  askHits.set(userId, recent);
  if (askHits.size > 5000) {
    for (const [k, values] of askHits) if (!values.some((t) => now - t < 60_000)) askHits.delete(k);
  }
  return true;
}

export const api = Router();

api.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

api.post("/auth/signup", rateLimitAuth, (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const name = String(req.body?.name || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8 || name.length < 2 || name.length > 80) {
    return res.status(400).json({ error: "email, password (8+), and name are required" });
  }
  if (stmts.userByEmail.get(email)) {
    return res.status(409).json({ error: "Email already registered" });
  }
  const user = createUser({ email, password, name, role: "fan" });
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

api.post("/auth/login", rateLimitAuth, (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const row = stmts.userByEmail.get(email);
  if (!row || !verifyPassword(row, password)) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  res.json({ token: signToken(row), user: publicUser(row) });
});

api.get("/auth/me", authRequired, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

api.get("/notifications", authRequired, (req, res) => {
  const rows = stmts.notificationsForUser.all(req.user.id, "demo");
  res.json({ notifications: rows.map((n) => ({ id: n.id, title: n.title, body: n.body, ts: n.created_at, read: Boolean(n.is_read) })) });
});

api.post("/notifications/:id/read", authRequired, (req, res) => {
  if (!stmts.notificationById.get(req.params.id)) return res.status(404).json({ error: "Notification not found" });
  stmts.markNotificationRead.run(req.user.id, Date.now(), req.params.id);
  res.json({ ok: true });
});

api.post("/notifications/read-all", authRequired, (req, res) => {
  stmts.markAllNotificationsRead.run(req.user.id, Date.now(), "demo");
  res.json({ ok: true });
});

api.post("/push/subscribe", authRequired, (req, res) => {
  const subscription = req.body?.subscription;
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    return res.status(400).json({ error: "Valid push subscription required" });
  }
  stmts.upsertPushSubscription.run(crypto.randomUUID(), req.user.id, subscription.endpoint, JSON.stringify(subscription), Date.now());
  res.status(201).json({ ok: true, stored: true });
});

api.delete("/push/subscribe", authRequired, (req, res) => {
  const endpoint = String(req.body?.endpoint || "");
  if (!endpoint) return res.status(400).json({ error: "endpoint is required" });
  stmts.deletePushSubscription.run(req.user.id, endpoint);
  res.json({ ok: true });
});

api.get("/matches", (_req, res) => {
  res.json({ matches: stmts.allMatches.all().map(matchPublic) });
});

api.get("/matches/:id", (req, res) => {
  const m = stmts.matchById.get(req.params.id);
  if (!m) return res.status(404).json({ error: "Match not found" });
  res.json({ match: matchPublic(m) });
});

api.get("/matches/:id/balls", (req, res) => {
  const m = stmts.matchById.get(req.params.id);
  if (!m) return res.status(404).json({ error: "Match not found" });
  const since = Number(req.query.since || 0);
  res.json({ balls: ballsAfter(req.params.id, Number.isFinite(since) ? since : 0) });
});

api.post("/matches/:id/simulate", adminRequired, (req, res) => {
  const m = stmts.matchById.get(req.params.id);
  if (!m) return res.status(404).json({ error: "Match not found" });
  res.json({ ball: bowlOne(req.params.id) });
});

api.post("/matches/:id/predictions", authRequired, (req, res) => {
  try {
    const prediction = predict({
      matchId: req.params.id,
      userId: req.user.id,
      innings: req.body?.innings,
      over: req.body?.over,
      bucket: req.body?.bucket,
    });
    res.status(201).json({ prediction });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || "Failed" });
  }
});

api.get("/matches/:id/leaderboard", (req, res) => {
  const m = stmts.matchById.get(req.params.id);
  if (!m) return res.status(404).json({ error: "Match not found" });
  res.json({ leaderboard: leaderboardRows(req.params.id) });
});

api.get("/matches/:id/chat", (req, res) => {
  const m = stmts.matchById.get(req.params.id);
  if (!m) return res.status(404).json({ error: "Match not found" });
  const rows = stmts.recentChat.all(req.params.id, 80).reverse();
  res.json({
    messages: rows.map((c) => ({
      id: c.id,
      userId: c.user_id,
      name: c.name,
      text: c.text,
      ts: c.created_at,
    })),
  });
});

api.post("/matches/:id/chat", authRequired, async (req, res) => {
  try {
    const m = stmts.matchById.get(req.params.id);
    if (!m) return res.status(404).json({ error: "Match not found" });
    const text = String(req.body?.text || "").trim();
    if (!text || text.length > 280) {
      return res.status(400).json({ error: "text is required (max 280)" });
    }
    if (!rateLimitChat(req.user.id, req.params.id)) {
      return res.status(429).json({ error: "Rate limit: 5 messages per 10 seconds" });
    }
    const mod = await moderateChat(text);
    if (!mod.allow) {
      return res.status(422).json({ error: "Message blocked by moderation" });
    }
    const id = crypto.randomUUID();
    const ts = Date.now();
    stmts.insertChat.run(id, req.params.id, req.user.id, text, ts);
    const message = {
      type: "chat",
      id,
      matchId: req.params.id,
      userId: req.user.id,
      name: req.user.name,
      text,
      ts,
    };
    broadcast(req.params.id, message).catch(() => {});
    res.status(201).json({ message });
  } catch (e) {
    res.status(500).json({ error: e.message || "Chat failed" });
  }
});

api.post("/matches/:id/ask", authRequired, async (req, res) => {
  try {
    const m = stmts.matchById.get(req.params.id);
    if (!m) return res.status(404).json({ error: "Match not found" });
    const question = String(req.body?.question || "").trim();
    if (!question || question.length > 500) return res.status(400).json({ error: "question is required (max 500 characters)" });
    if (!rateLimitAsk(req.user.id)) return res.status(429).json({ error: "Rate limit: 10 questions per minute" });
    const facts = askFacts(req.params.id);
    if (!facts) return res.status(404).json({ error: "Match not found" });
    const answer = await answerQuestion(question, facts);
    res.json({ answer });
  } catch (e) {
    res.status(500).json({ error: e.message || "Ask failed" });
  }
});

api.get("/matches/:id/summaries", (req, res) => {
  const m = stmts.matchById.get(req.params.id);
  if (!m) return res.status(404).json({ error: "Match not found" });
  res.json({
    summaries: stmts.summaries.all(req.params.id, m.session_id).map((r) => ({
      innings: r.innings,
      summary: r.summary,
      highlights: JSON.parse(r.highlights),
    })),
  });
});
