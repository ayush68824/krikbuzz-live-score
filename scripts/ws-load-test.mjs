import WebSocket from 'ws';

const base = process.env.BASE_URL || 'http://127.0.0.1:8080';
const count = Number(process.env.CLIENTS || 50);
const durationMs = Number(process.env.DURATION_MS || 15000);
const http = base.replace(/^ws/, 'http');
const matchRes = await fetch(`${http}/api/matches/demo/balls?since=0`);
if (!matchRes.ok) throw new Error(`Cannot read demo match: ${matchRes.status}`);
const before = await matchRes.json();
const since = before.balls.reduce((m, b) => Math.max(m, b.seq), 0);
const wsBase = base.replace(/^http/, 'ws');
const clients = Array.from({ length: count }, () => ({ seen: new Set(), ws: null, errors: [] }));
await Promise.all(clients.map((client) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${since}`);
  client.ws = ws;
  const timeout = setTimeout(() => reject(new Error('WebSocket connection timeout')), 8000);
  ws.on('open', () => { clearTimeout(timeout); resolve(); });
  ws.on('error', (e) => { client.errors.push(e.message); });
  ws.on('message', (raw) => { try { const msg = JSON.parse(raw); if (msg.type === 'ball') client.seen.add(msg.seq); } catch {} });
})));
await new Promise((r) => setTimeout(r, durationMs));
const afterRes = await fetch(`${http}/api/matches/demo/balls?since=${since}`);
const after = await afterRes.json();
const expected = after.balls.map((b) => b.seq);
let failures = 0;
for (const [i, c] of clients.entries()) {
  const missing = expected.filter((seq) => !c.seen.has(seq));
  if (missing.length) {
    failures++;
    console.error(`client ${i + 1}: missed seq ${missing.join(', ')}`);
  }
}
for (const c of clients) c.ws?.close();
console.log(JSON.stringify({ clients: count, expectedBalls: expected.length, clientsWithMissingBalls: failures, passed: failures === 0 }, null, 2));
if (failures) process.exitCode = 1;
