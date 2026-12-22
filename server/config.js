import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: path.join(root, ".env") });

function parseRedisUrl(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  const embedded = text.match(/rediss?:\/\/\S+/i);
  const url = embedded ? embedded[0] : text;
  return /^rediss?:\/\//i.test(url) ? url : "";
}

function int(name, fallback) {
  const v = process.env[name];
  if (v == null || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const jwtSecret = process.env.JWT_SECRET || "dev-only-change-me";
const adminPassword = process.env.ADMIN_PASSWORD || "admin12345";
if (process.env.NODE_ENV === "production") {
  if (jwtSecret.length < 32 || jwtSecret === "dev-only-change-me") {
    throw new Error("Set JWT_SECRET to a random value of at least 32 characters in production");
  }
  if (adminPassword.length < 12 || adminPassword === "admin12345") {
    throw new Error("Set ADMIN_PASSWORD to a unique password of at least 12 characters in production");
  }
}

export const config = {
  root,
  port: int("PORT", 8080),
  jwtSecret,
  adminEmail: (process.env.ADMIN_EMAIL || "admin@krikbuzz.local").toLowerCase(),
  adminPassword,
  simulator: process.env.SIMULATOR !== "0",
  ballIntervalMs: int("BALL_INTERVAL_MS", 2500),
  groqKey: process.env.GROQ_API_KEY || "",
  geminiKey: process.env.GEMINI_API_KEY || "",
  openrouterKey: process.env.OPENROUTER_API_KEY || "",
  redisUrl: parseRedisUrl(process.env.REDIS_URL || ""),
  corsOrigin: process.env.CORS_ORIGIN || "",
  dbPath: process.env.DB_PATH || path.join(root, "data", "krikbuzz.db"),
};
