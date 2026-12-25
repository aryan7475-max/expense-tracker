// All database code lives here. Every expense query is scoped by user_id.
const { DatabaseSync } = require('node:sqlite'); // built into Node, nothing to compile

module.exports = function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(
      id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS expenses(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
      amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
      category TEXT NOT NULL, date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS expenses_user_date ON expenses(user_id, date);
  `);
  const sql = (s) => db.prepare(s);
  const cols = 'id, amount_paise AS amountPaise, category, date, note';

  return {
    // Returns the new id, or null if the username is taken.
    createUser(name, hash) {
      try {
        return sql('INSERT INTO users(username, password_hash) VALUES(?, ?)').run(name, hash).lastInsertRowid;
      } catch (err) {
        if (err.errcode === 2067) return null; // SQLITE_CONSTRAINT_UNIQUE
        throw err;
      }
    },
    findUser: (name) => sql('SELECT * FROM users WHERE username = ?').get(name),
    createSession(tokenHash, userId, expires) {
      sql('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
      sql('INSERT INTO sessions VALUES(?, ?, ?)').run(tokenHash, userId, expires);
    },
    sessionUser: (tokenHash) => sql(`SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`).get(tokenHash, Date.now()),
    deleteSession: (tokenHash) => sql('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash),

    monthExpenses: (userId, month) => sql(`SELECT ${cols} FROM expenses
      WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC`).all(userId, `${month}-01`, `${month}-31`),
    dayTotal: (userId, date) => sql('SELECT COALESCE(SUM(amount_paise), 0) AS t FROM expenses WHERE user_id = ? AND date = ?').get(userId, date).t,
    months: (userId) => sql('SELECT DISTINCT substr(date, 1, 7) AS m FROM expenses WHERE user_id = ?').all(userId).map((r) => r.m),
    addExpense: (userId, e) => sql('INSERT INTO expenses(user_id, amount_paise, category, date, note) VALUES(?, ?, ?, ?, ?)')
      .run(userId, e.amountPaise, e.category, e.date, e.note).lastInsertRowid,
    updateExpense: (userId, id, e) => sql('UPDATE expenses SET amount_paise = ?, category = ?, date = ?, note = ? WHERE id = ? AND user_id = ?')
      .run(e.amountPaise, e.category, e.date, e.note, id, userId).changes,
    deleteExpense: (userId, id) => sql('DELETE FROM expenses WHERE id = ? AND user_id = ?').run(id, userId).changes,
    close: () => db.close(),
  };
};
