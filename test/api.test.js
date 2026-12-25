const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kharcha-'));
let server, base;

function start() {
  return new Promise((resolve, reject) => {
    server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], {
      env: { ...process.env, PORT: '0', DB_FILE: path.join(dir, 'test.db') },
    });
    server.stderr.pipe(process.stderr);
    server.on('error', reject);
    server.stdout.on('data', (d) => {
      const url = /http:\/\/localhost:\d+/.exec(d);
      if (url) { base = url[0]; resolve(); }
    });
  });
}
const stop = () => new Promise((resolve) => { server.once('exit', resolve); server.kill(); });

async function call(method, url, { body, cookie, raw } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
    body: raw ?? (body && JSON.stringify(body)),
  });
  return { status: res.status, data: await res.json(), setCookie: res.headers.get('set-cookie') };
}
const signup = async (username) => {
  const r = await call('POST', '/api/signup', { body: { username, password: 'secret-pass-1' } });
  return r.setCookie.split(';')[0];
};
const dash = async (cookie, month = '2026-12', today = '2026-12-25') =>
  (await call('GET', `/api/dashboard?month=${month}&today=${today}`, { cookie })).data;
const expense = (over) => ({ amount: '100', category: 'Food', date: '2026-12-25', note: '', ...over });

before(start);
after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('signup, login, logout', async () => {
  const body = { username: 'Asha', password: 'secret-pass-1' };
  const s = await call('POST', '/api/signup', { body });
  assert.equal(s.status, 200);
  assert.match(s.setCookie, /HttpOnly/i);
  assert.match(s.setCookie, /SameSite=Strict/i);
  assert.equal((await call('POST', '/api/signup', { body })).status, 409);
  assert.equal((await call('POST', '/api/login', { body: { ...body, password: 'wrong-password' } })).status, 401);
  assert.equal((await call('POST', '/api/login', { body: { ...body, username: 'nobody' } })).status, 401);
  const login = await call('POST', '/api/login', { body });
  const cookie = login.setCookie.split(';')[0];
  assert.equal((await call('GET', '/api/me', { cookie })).data.username, 'asha');
  await call('POST', '/api/logout', { cookie });
  assert.equal((await call('GET', '/api/me', { cookie })).data.username, null);
  assert.equal((await call('GET', '/api/dashboard?month=2026-12&today=2026-12-25', { cookie })).status, 401);
});

test('add, edit, delete and monthly totals in paise', async () => {
  const cookie = await signup('bala');
  const add = (e) => call('POST', '/api/expenses', { cookie, body: expense(e) });
  const first = await add({ amount: '0.10' });
  assert.equal(first.status, 201);
  await add({ amount: '0.20' });
  await add({ amount: '1500.5', category: 'Rent', date: '2026-12-01' });
  await add({ amount: '999', date: '2026-11-30' });
  let d = await dash(cookie);
  assert.equal(d.monthTotal, 150080);
  assert.equal(d.todayTotal, 30);
  assert.equal(d.topCategory, 'Rent');
  assert.deepEqual(d.byCategory, { Food: 30, Rent: 150050 });
  assert.deepEqual(d.months.sort(), ['2026-11', '2026-12']);
  assert.equal((await dash(cookie, '2026-11')).monthTotal, 99900);
  const url = `/api/expenses/${first.data.id}`;
  assert.equal((await call('PUT', url, { cookie, body: expense({ amount: '50', category: 'Travel' }) })).status, 200);
  assert.equal((await dash(cookie)).byCategory.Travel, 5000);
  assert.equal((await call('DELETE', url, { cookie })).status, 200);
  d = await dash(cookie);
  assert.equal(d.monthTotal, 150070);
  assert.equal((await call('DELETE', url, { cookie })).status, 404);
});

test('invalid input is rejected', async () => {
  const cookie = await signup('chitra');
  const bad = [
    { amount: '0' }, { amount: '-5' }, { amount: 'abc' }, { amount: '1.234' }, { amount: '1e5' }, { amount: ['5'] },
    { amount: '999999999' }, { category: 'Pets' }, { category: 'toString' }, { date: '2026-02-30' },
    { date: '25-12-2026' }, { note: 'x'.repeat(201) }, { note: 5 },
  ];
  for (const over of bad) {
    const r = await call('POST', '/api/expenses', { cookie, body: expense(over) });
    assert.equal(r.status, 400, JSON.stringify(over));
  }
  assert.equal((await call('POST', '/api/expenses', { cookie, raw: '{bad json' })).status, 400);
  assert.equal((await call('POST', '/api/expenses', { cookie })).status, 400);
  assert.equal((await call('GET', '/api/dashboard?month=2026-13&today=2026-12-25', { cookie })).status, 400);
  for (const body of [{ username: 'ab', password: 'long-enough' }, { username: 'valid', password: 'short' }, {}]) {
    assert.equal((await call('POST', '/api/signup', { body })).status, 400);
  }
  assert.equal((await dash(cookie)).monthTotal, 0);
});

test("user A cannot read or change user B's data", async () => {
  const a = await signup('user_a');
  const b = await signup('user_b');
  const { data } = await call('POST', '/api/expenses', { cookie: a, body: expense({ note: 'private' }) });
  const seen = await dash(b);
  assert.deepEqual([seen.expenses, seen.monthTotal, seen.todayTotal, seen.months], [[], 0, 0, []]);
  assert.equal((await call('PUT', `/api/expenses/${data.id}`, { cookie: b, body: expense({ amount: '1' }) })).status, 404);
  assert.equal((await call('DELETE', `/api/expenses/${data.id}`, { cookie: b })).status, 404);
  assert.equal((await dash(a)).expenses[0].amountPaise, 10000);
  assert.equal((await call('POST', '/api/expenses', { body: expense() })).status, 401);
});

test('data and login survive a server restart', async () => {
  const cookie = await signup('divya');
  await call('POST', '/api/expenses', { cookie, body: expense({ amount: '42' }) });
  await stop();
  await start();
  assert.equal((await dash(cookie)).monthTotal, 4200);
});
