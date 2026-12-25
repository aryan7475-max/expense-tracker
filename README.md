# Kharcha – personal expense tracker

Sign up, record daily expenses, and see where your money goes. Node.js, Express, SQLite, Chart.js. All free and served locally.

## Run it
Needs Node.js 22.13 or newer (SQLite is built into Node).

```bash
npm install
npm start
```
Open http://localhost:3000 and create an account.

## Test it
```bash
npm test                          # API: auth, CRUD, totals, validation, user isolation, restart
npx playwright install chromium   # once, downloads a test browser
npm run test:ui                   # full browser flow at 375px; screenshots in test-results/
```

## Settings
| Variable | Default | Use |
|---|---|---|
| `PORT` | 3000 | Server port |
| `DB_FILE` | `./data.db` | Database file (your data; back it up with the server stopped) |
| `NODE_ENV=production` | off | Marks the login cookie HTTPS-only |

On your home Wi-Fi a phone can open `http://<computer-ip>:3000`. That connection is not encrypted.
Before putting it on the internet, add HTTPS and a limit on login attempts.

## Files
- `server.js` – routes, login, validation
- `db.js` – all SQL; every expense query is limited to the logged-in user
- `public/` – the web page (`categories.js` holds colours and icons)
- `test/` – API and browser tests
