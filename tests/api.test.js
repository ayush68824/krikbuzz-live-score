import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-api-test-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.JWT_SECRET = 'test-only-secret-with-more-than-32-characters';
process.env.ADMIN_EMAIL = 'admin-test@krikbuzz.local';
process.env.ADMIN_PASSWORD = 'test-admin-password-123';
process.env.NODE_ENV = 'test';

const [{ api }, auth, match, database] = await Promise.all([
  import('../server/routes.js'),
  import('../server/auth.js'),
  import('../server/match.js'),
  import('../server/db.js'),
]);

auth.seedAccounts();
match.ensureDemoMatch();
const app = express();
app.use(express.json());
app.use('/api', api);

let fanToken = '';
let adminToken = '';

test('health endpoint returns the required status', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'ok' });
});

test('signup creates a fan account and returns a token', async () => {
  const res = await request(app).post('/api/auth/signup').send({
    email: 'fan-test@krikbuzz.local', password: 'fan-password-123', name: 'Test Fan',
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.role, 'fan');
  assert.ok(res.body.token);
  fanToken = res.body.token;
});

test('login rejects invalid credentials and accepts valid credentials', async () => {
  const bad = await request(app).post('/api/auth/login').send({
    email: 'fan-test@krikbuzz.local', password: 'incorrect-password',
  });
  assert.equal(bad.status, 401);
  const good = await request(app).post('/api/auth/login').send({
    email: 'fan-test@krikbuzz.local', password: 'fan-password-123',
  });
  assert.equal(good.status, 200);
  assert.equal(good.body.user.role, 'fan');
});

test('protected profile endpoint rejects missing tokens and accepts valid tokens', async () => {
  const denied = await request(app).get('/api/auth/me');
  assert.equal(denied.status, 401);
  const allowed = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${fanToken}`);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.user.email, 'fan-test@krikbuzz.local');
});

test('admin-only simulator endpoint rejects fans and accepts admins', async () => {
  const fanDenied = await request(app).post('/api/matches/demo/simulate')
    .set('Authorization', `Bearer ${fanToken}`);
  assert.equal(fanDenied.status, 403);

  const login = await request(app).post('/api/auth/login').send({
    email: 'admin-test@krikbuzz.local', password: 'test-admin-password-123',
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.role, 'admin');
  adminToken = login.body.token;

  const adminAllowed = await request(app).post('/api/matches/demo/simulate')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(adminAllowed.status, 200);
  assert.equal(adminAllowed.body.ball.type, 'ball');
});

after(() => {
  database.db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});
