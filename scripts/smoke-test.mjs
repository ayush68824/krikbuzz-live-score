const base = process.env.BASE_URL || "http://127.0.0.1:8080";

const check = async (path, options) => {
  const res = await fetch(`${base}${path}`, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${options?.method || "GET"} ${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
};

const expectStatus = async (path, options, status) => {
  const res = await fetch(`${base}${path}`, options);
  const data = await res.json().catch(() => ({}));
  if (res.status !== status) {
    throw new Error(`${options?.method || "GET"} ${path}: expected ${status} got ${res.status} ${JSON.stringify(data)}`);
  }
  return data;
};

const health = await check("/api/health");
if (health.status !== "ok") throw new Error("Health contract failed");

const matchData = await check("/api/matches");
if (!matchData.matches?.some((m) => m.id === "demo")) throw new Error("Demo match missing");
await check("/api/matches/demo");
await check("/api/matches/demo/summaries");

const login = await check("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    email: process.env.TEST_EMAIL || "demo@krikbuzz.local",
    password: process.env.TEST_PASSWORD || "demo12345",
  }),
});
const auth = { authorization: `Bearer ${login.token}`, "content-type": "application/json" };
const me = await check("/api/auth/me", { headers: auth });
if (!me.user?.id) throw new Error("auth/me missing user");

const balls = await check("/api/matches/demo/balls?since=0");
const board = await check("/api/matches/demo/leaderboard");
const chat = await check("/api/matches/demo/chat");
const ask = await check("/api/matches/demo/ask", {
  method: "POST",
  headers: auth,
  body: JSON.stringify({ question: "What is the current score?" }),
});
if (!ask.answer) throw new Error("Ask returned no answer");

await expectStatus("/api/matches/demo/ask", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ question: "What is the run rate?" }),
}, 401);

await expectStatus("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: "demo@krikbuzz.local", password: "wrong-password" }),
}, 401);

console.log(
  JSON.stringify(
    {
      health: health.status,
      demoMatch: true,
      persistedBalls: balls.balls.length,
      leaderboardRows: board.leaderboard.length,
      chatMessages: chat.messages.length,
      askAnswer: ask.answer,
      me: me.user.email,
    },
    null,
    2
  )
);
