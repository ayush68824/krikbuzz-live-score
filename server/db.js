import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config.js";

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

export const db = new Database(config.dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  team_a TEXT NOT NULL,
  team_b TEXT NOT NULL,
  venue TEXT NOT NULL,
  status TEXT NOT NULL,
  session_id INTEGER NOT NULL DEFAULT 1,
  batting TEXT NOT NULL,
  innings INTEGER NOT NULL DEFAULT 1,
  target INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS balls (
  match_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  session_id INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  over_no INTEGER NOT NULL,
  ball_no INTEGER NOT NULL,
  batsman TEXT NOT NULL,
  non_striker TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs INTEGER NOT NULL,
  runs_off_bat INTEGER NOT NULL,
  extra_type TEXT,
  extra_runs INTEGER NOT NULL DEFAULT 0,
  is_legal INTEGER NOT NULL,
  wicket_kind TEXT,
  player_out TEXT,
  commentary TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_balls_session ON balls (match_id, session_id, seq);
CREATE INDEX IF NOT EXISTS idx_balls_over ON balls (match_id, session_id, innings, over_no);

CREATE TABLE IF NOT EXISTS predictions (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  session_id INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  over_no INTEGER NOT NULL,
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, match_id, session_id, innings, over_no)
);

CREATE TABLE IF NOT EXISTS chat (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_match ON chat (match_id, created_at);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL,
  event_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  subscription_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id TEXT NOT NULL,
  session_id INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  summary TEXT NOT NULL,
  highlights TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, session_id, innings)
);
`);

export const stmts = {
  userByEmail: db.prepare("SELECT * FROM users WHERE email = ?"),
  userById: db.prepare("SELECT id, email, name, role, created_at FROM users WHERE id = ?"),
  insertUser: db.prepare(
    "INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ),
  setPassword: db.prepare("UPDATE users SET password_hash = ? WHERE id = ?"),
  matchById: db.prepare("SELECT * FROM matches WHERE id = ?"),
  allMatches: db.prepare("SELECT * FROM matches ORDER BY created_at"),
  insertMatch: db.prepare(
    `INSERT INTO matches (id, team_a, team_b, venue, status, session_id, batting, innings, target, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  updateMatch: db.prepare(
    "UPDATE matches SET status = ?, session_id = ?, batting = ?, innings = ?, target = ? WHERE id = ?"
  ),
  nextSeq: db.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM balls WHERE match_id = ?"),
  insertBall: db.prepare(
    `INSERT INTO balls (
      match_id, seq, session_id, innings, over_no, ball_no, batsman, non_striker, bowler,
      runs, runs_off_bat, extra_type, extra_runs, is_legal, wicket_kind, player_out, commentary, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  ballsSince: db.prepare(
    "SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC"
  ),
  sessionBalls: db.prepare(
    "SELECT * FROM balls WHERE match_id = ? AND session_id = ? ORDER BY seq ASC"
  ),
  inningsBalls: db.prepare(
    "SELECT * FROM balls WHERE match_id = ? AND session_id = ? AND innings = ? ORDER BY seq ASC"
  ),
  overBalls: db.prepare(
    "SELECT * FROM balls WHERE match_id = ? AND session_id = ? AND innings = ? AND over_no = ? ORDER BY seq ASC"
  ),
  setCommentary: db.prepare(
    "UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?"
  ),
  insertPrediction: db.prepare(
    `INSERT INTO predictions (id, match_id, user_id, session_id, innings, over_no, bucket, points, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
  ),
  predictionForOver: db.prepare(
    "SELECT * FROM predictions WHERE user_id = ? AND match_id = ? AND session_id = ? AND innings = ? AND over_no = ?"
  ),
  unscoredPredictions: db.prepare(
    "SELECT * FROM predictions WHERE match_id = ? AND session_id = ? AND innings = ? AND over_no = ? AND points IS NULL"
  ),
  setPredictionPoints: db.prepare("UPDATE predictions SET points = ? WHERE id = ?"),
  leaderboard: db.prepare(
    `SELECT u.id, u.name, COALESCE(SUM(p.points), 0) AS points, COUNT(p.id) AS picks
     FROM users u
     LEFT JOIN predictions p ON p.user_id = u.id AND p.match_id = ? AND p.points IS NOT NULL
     WHERE u.role = 'fan'
     GROUP BY u.id
     HAVING picks > 0
     ORDER BY points DESC, u.name ASC`
  ),
  insertChat: db.prepare(
    "INSERT INTO chat (id, match_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)"
  ),
  recentChat: db.prepare(
    `SELECT c.id, c.text, c.created_at, u.name, u.id AS user_id
     FROM chat c JOIN users u ON u.id = c.user_id
     WHERE c.match_id = ? ORDER BY c.created_at DESC LIMIT ?`
  ),
  chatSince: db.prepare(
    `SELECT COUNT(*) AS n FROM chat
     WHERE user_id = ? AND match_id = ? AND created_at > ?`
  ),
  insertSummary: db.prepare(
    `INSERT OR REPLACE INTO innings_summaries
     (match_id, session_id, innings, summary, highlights, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ),
  insertNotification: db.prepare("INSERT OR IGNORE INTO notifications (id, match_id, event_key, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?)"),
  notificationsForUser: db.prepare(`SELECT n.*, CASE WHEN r.notification_id IS NULL THEN 0 ELSE 1 END AS is_read FROM notifications n LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ? WHERE n.match_id = ? ORDER BY n.created_at DESC LIMIT 40`),
  markNotificationRead: db.prepare("INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) SELECT id, ?, ? FROM notifications WHERE id = ?"),
  markAllNotificationsRead: db.prepare("INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) SELECT id, ?, ? FROM notifications WHERE match_id = ?"),
  notificationById: db.prepare("SELECT id FROM notifications WHERE id = ?"),
  upsertPushSubscription: db.prepare("INSERT INTO push_subscriptions (id, user_id, endpoint, subscription_json, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, subscription_json=excluded.subscription_json"),
  deletePushSubscription: db.prepare("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?"),
  pushSubscriptions: db.prepare("SELECT * FROM push_subscriptions WHERE user_id = ?"),
  summaries: db.prepare(
    "SELECT * FROM innings_summaries WHERE match_id = ? AND session_id = ? ORDER BY innings"
  ),
};
