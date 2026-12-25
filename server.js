const path = require('path');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcrypt');
const openDb = require('./db');
const CATEGORIES = require('./public/categories');

const WEEK = 7 * 24 * 60 * 60 * 1000;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const fail = (res, code, error) => res.status(code).json({ error });

function isDate(s) {
  if (typeof s !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// Returns { expense } or { error }. Money is converted to integer paise without float maths.
function parseExpense(body = {}) {
  const { amount, category, date, note = '' } = body;
  const text = typeof amount === 'string' || typeof amount === 'number' ? String(amount).trim() : '';
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(text);
  const amountPaise = match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : 0;
  if (!amountPaise) return { error: 'Enter an amount above 0, with at most 2 decimals' };
  if (typeof category !== 'string' || !Object.hasOwn(CATEGORIES, category)) return { error: 'Pick a category' };
  if (!isDate(date)) return { error: 'Enter a valid date' };
  if (typeof note !== 'string' || note.trim().length > 200) return { error: 'Note must be 200 characters or fewer' };
  return { expense: { amountPaise, category, date, note: note.trim() } };
}

function createApp(db) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'");
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(path.join(__dirname, 'public')));
  app.use('/vendor/chart', express.static(path.join(__dirname, 'node_modules/chart.js/dist')));
  app.use('/vendor/font', express.static(path.join(__dirname, 'node_modules/@fontsource/bricolage-grotesque')));

  const token = (req) => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
  const currentUser = (req) => (token(req) ? db.sessionUser(sha(token(req))) : undefined);
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/' };

  function startSession(res, userId, username) {
    const sid = crypto.randomBytes(32).toString('hex');
    db.createSession(sha(sid), userId, Date.now() + WEEK);
    res.cookie('sid', sid, { ...cookieOptions, maxAge: WEEK });
    res.json({ username });
  }

  function credentials(body = {}) {
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const valid = /^[a-z0-9_.-]{3,30}$/.test(username) && password.length >= 8 && Buffer.byteLength(password) <= 72;
    return { username, password, valid };
  }

  app.post('/api/signup', async (req, res) => {
    const { username, password, valid } = credentials(req.body);
    if (!valid) return fail(res, 400, 'Username: 3–30 letters, numbers, . _ -  Password: 8–72 characters');
    const hash = await bcrypt.hash(password, 12);
    try {
      startSession(res, db.createUser(username, hash), username);
    } catch (err) {
      if (err.code !== 'SQLITE_CONSTRAINT_UNIQUE') throw err;
      fail(res, 409, 'That username is taken');
    }
  });

  app.post('/api/login', async (req, res) => {
    const { username, password, valid } = credentials(req.body);
    const user = valid ? db.findUser(username) : undefined;
    const ok = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
    if (!user || !ok) return fail(res, 401, 'Wrong username or password');
    startSession(res, user.id, user.username);
  });

  app.post('/api/logout', (req, res) => {
    if (token(req)) db.deleteSession(sha(token(req)));
    res.clearCookie('sid', cookieOptions).json({ ok: true });
  });

  // 200 with null when logged out, so a first visit logs no console error.
  app.get('/api/me', (req, res) => res.json({ username: currentUser(req)?.username ?? null }));

  app.use('/api', (req, res, next) => {
    req.user = currentUser(req);
    if (!req.user) return fail(res, 401, 'Please log in');
    next();
  });

  app.get('/api/dashboard', (req, res) => {
    const { month, today } = req.query;
    if (typeof month !== 'string' || !isDate(`${month}-01`) || !isDate(today)) return fail(res, 400, 'Invalid month or date');
    const expenses = db.monthExpenses(req.user.id, month);
    const byCategory = {};
    for (const e of expenses) byCategory[e.category] = (byCategory[e.category] || 0) + e.amountPaise;
    res.json({
      expenses,
      byCategory,
      monthTotal: expenses.reduce((sum, e) => sum + e.amountPaise, 0),
      todayTotal: db.dayTotal(req.user.id, today),
      topCategory: Object.keys(byCategory).sort((a, b) => byCategory[b] - byCategory[a])[0] ?? null,
      months: db.months(req.user.id),
    });
  });

  app.post('/api/expenses', (req, res) => {
    const { expense, error } = parseExpense(req.body);
    if (error) return fail(res, 400, error);
    res.status(201).json({ id: db.addExpense(req.user.id, expense), ...expense });
  });

  app.put('/api/expenses/:id', (req, res) => {
    const { expense, error } = parseExpense(req.body);
    if (error) return fail(res, 400, error);
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || !db.updateExpense(req.user.id, id, expense)) return fail(res, 404, 'Expense not found');
    res.json({ id, ...expense });
  });

  app.delete('/api/expenses/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || !db.deleteExpense(req.user.id, id)) return fail(res, 404, 'Expense not found');
    res.json({ ok: true });
  });

  app.use('/api', (req, res) => fail(res, 404, 'Not found'));
  app.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    fail(res, status, status === 500 ? 'Something went wrong on the server' : 'Bad request');
  });
  return app;
}

if (require.main === module) {
  const db = openDb(process.env.DB_FILE || path.join(__dirname, 'data.db'));
  const server = createApp(db).listen(process.env.PORT ?? 3000, (err) => {
    if (err) throw err;
    console.log(`Kharcha is running at http://localhost:${server.address().port}`);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { db.close(); process.exit(0); });
}

module.exports = createApp;
