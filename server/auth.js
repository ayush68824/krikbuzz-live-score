import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { config } from "./config.js";
import { db, stmts } from "./db.js";

const TOKEN_TTL = "7d";

export function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, { expiresIn: TOKEN_TTL });
}

export function publicUser(row) {
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

export function createUser({ email, password, name, role = "fan" }) {
  const id = crypto.randomUUID();
  const password_hash = bcrypt.hashSync(password, 10);
  const created_at = Date.now();
  stmts.insertUser.run(id, email, password_hash, name, role, created_at);
  return stmts.userById.get(id);
}

export function verifyPassword(user, password) {
  return bcrypt.compareSync(password, user.password_hash);
}

export function readBearer(req) {
  const h = req.headers.authorization || "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1] : null;
}

export function authRequired(req, res, next) {
  const token = readBearer(req);
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    const user = stmts.userById.get(payload.sub);
    if (!user) return res.status(401).json({ error: "Unauthorized" });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
}

export function adminRequired(req, res, next) {
  authRequired(req, res, () => {
    if (req.user.role !== "admin") return res.status(403).json({ error: "Admin only" });
    next();
  });
}

export function optionalAuth(req, _res, next) {
  const token = readBearer(req);
  if (!token) return next();
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    req.user = stmts.userById.get(payload.sub) || null;
  } catch {
    req.user = null;
  }
  next();
}

export function seedAccounts() {
  db.transaction(() => {
    const admin = stmts.userByEmail.get(config.adminEmail);
    if (!admin) {
      createUser({
        email: config.adminEmail,
        password: config.adminPassword,
        name: "Admin",
        role: "admin",
      });
    } else if (!verifyPassword(admin, config.adminPassword)) {
      stmts.setPassword.run(bcrypt.hashSync(config.adminPassword, 10), admin.id);
    }
    const demoEmail = "demo@krikbuzz.local";
    const demo = stmts.userByEmail.get(demoEmail);
    if (!demo) {
      createUser({
        email: demoEmail,
        password: "demo12345",
        name: "Demo Fan",
        role: "fan",
      });
    }
  })();
}
