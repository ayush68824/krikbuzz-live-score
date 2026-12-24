import http from "node:http";
import path from "node:path";
import express from "express";
import cors from "cors";
import { config } from "./config.js";
import { seedAccounts } from "./auth.js";
import { attachWs, initRedis } from "./hub.js";
import { bowlOne, ensureDemoMatch } from "./match.js";
import { api } from "./routes.js";

seedAccounts();
ensureDemoMatch();

const app = express();
app.disable("x-powered-by");
app.use(cors({ origin: config.corsOrigin ? config.corsOrigin.split(",").map((x) => x.trim()) : (process.env.NODE_ENV === "production" ? false : true) }));
app.use(express.json({ limit: "32kb" }));
app.use("/api", api);

const webDist = path.join(config.root, "web", "dist");
app.use(express.static(webDist));
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api") || req.path.startsWith("/ws")) return next();
  res.sendFile(path.join(webDist, "index.html"), (err) => {
    if (err) next();
  });
});

const server = http.createServer(app);
attachWs(server);

let timer = null;
function tick() {
  try {
    bowlOne("demo");
  } catch (e) {
    console.error("sim", e);
  }
  // Keep the simulator cadence deterministic: never exceed the 3-second contract.
  timer = setTimeout(tick, Math.min(Math.max(config.ballIntervalMs, 500), 2900));
}

async function main() {
  try {
    await Promise.race([
      initRedis(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("redis connect timeout")), 2500)),
    ]);
    if (config.redisUrl) console.log("redis pub/sub on");
  } catch (e) {
    console.warn("redis disabled:", e.message);
  }

  server.listen(config.port, "0.0.0.0", () => {
    console.log(`krikbuzz listening on :${config.port}`);
    if (config.simulator) tick();
  });
}

main();

function shutdown() {
  if (timer) clearTimeout(timer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
