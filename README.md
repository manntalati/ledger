# Ledger

A personal expense tracker that installs on your phone's home screen. It works offline and keeps your data on the device.

- **Log spending in seconds.** Type “Chipotle” and it files the expense under Dining. Type a merchant you've used before and it picks the category you used last time.
- **See where money goes.** A monthly breakdown by category, needs vs wants, a month-by-month trend, top places and biggest purchases.
- **Know what to cut.** Budgets per category, a month-end projection, and a “What to rein in” list. That list flags categories that are over budget, on pace to go over, or well above your own 3-month average, and estimates what you'd save.
- **Build credit.** Track each card's limit, statement day and due day. You get overall and per-card utilization, due-date warnings, the exact amount to pay before the statement closes to report under 10% or 30%, and a score log with a chart.
- **The basics.** Custom categories with emoji, colors, budgets and keywords. Multiple accounts (checking, cash, savings, cards). Recurring bills and paychecks that post themselves. Search and filters. Bank CSV import with de-duplication. JSON backup/restore and CSV export. Light and dark mode.

## Use it on your phone

This is a **Progressive Web App (PWA)**: no App Store needed.

1. Host it (below) and open the URL on your phone.
2. **iPhone:** open the URL in **Safari**, tap **Share**, then **Add to Home Screen**.
   **Android:** open it in **Chrome**, tap ⋮, then **Install app**.
3. Launch it from the home-screen icon from then on. It opens full-screen, works with no signal, and updates itself when you push new code.

> Your data lives in the storage of the browser that installed the app, not on a server. Use the home-screen icon every time, and save a backup every couple of weeks (**Settings → Backup & data → Save backup**). On iPhone that opens the share sheet, so you can save it to Files / iCloud Drive. The app asks the OS for persistent storage. Home-screen apps on iOS are exempt from Safari's 7-day storage cleanup.

## Hosting

The app is static files, so any static host works. Pick one:

### GitHub Pages (workflow included)

1. Merge to `main`.
2. Repo **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Every push to `main` runs the tests, builds, and deploys to `https://<your-user>.github.io/ledger/`.

Notes: Pages on a **private** repo needs GitHub Pro, which is free with the GitHub Student Developer Pack. The Pages *site* is publicly reachable even when the repo is private. That's fine here: the site is just the app's code, and none of your financial data is on it, since that stays on your phone.

### Vercel / Netlify / Cloudflare Pages (free, works with private repos)

Import the repo. Build command `npm run build`, output directory `dist`. Leave `BASE_PATH` unset (it defaults to `/`).

## Development

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (analytics, credit math, classifier, CSV, database)
npm run build      # production build in dist/
npm run preview    # serve the production build (service worker included)
```

Open the dev server on your phone (same Wi-Fi) with `npm run dev -- --host`.

## How it's built

| Piece | Where |
|---|---|
| React + TypeScript + Vite, `vite-plugin-pwa` (Workbox) for offline/install | `vite.config.ts`, `src/main.tsx` |
| IndexedDB via Dexie: transactions, categories, accounts, recurring, scores, settings | `src/db/db.ts`, `src/db/seed.ts` |
| Pure analytics: budgets, month-end projection, trends, “what to cut” | `src/lib/insights.ts` |
| Credit: balances, utilization, statement/due cycles, action plan | `src/lib/credit.ts` |
| Auto-categorization | `src/lib/classifier.ts`, `src/lib/merchants.ts` |
| CSV import/export | `src/lib/csv.ts` |
| Screens and sheets | `src/screens/*`, `src/sheets/*` |
| Charts (hand-rolled SVG) | `src/components/Charts.tsx` |

Money is stored as integer cents, and dates as local `YYYY-MM-DD` strings.

**Month-end projection.** Recurring items (rent, subscriptions) count exactly, including the ones still due this month. Variable spending is extrapolated from your daily pace and blended toward your 3-month average early in the month, so a big day-2 purchase doesn't predict a $10k month.

**Card balances.** Balance owed = the starting balance you entered + charges on the card − payments to it. Log payments with **Pay card** (a transfer from checking to the card). Payments aren't counted as spending.

## Auto-categorization

Today: a heuristic classifier (`HeuristicClassifier`) that combines, strongest first:

1. **Your history.** Bank descriptors are normalized (`SQ *BLUE BOTTLE #123 OAKLAND CA` becomes `blue bottle oakland ca`) and matched exactly, then on their first one or two words.
2. **Your keywords** on each category (Settings → Categories → *Auto-categorize keywords*).
3. **A built-in merchant dictionary** of about 550 common US merchants and words (`merchants.ts`).

It pre-selects a category at 60% confidence and always shows why (“You filed ‘Kung Fu Tea’ under Dining & Coffee 6×”). Every correction you make becomes history, so it improves as you use it.

**Next: embeddings.** Everything goes through the `Classifier` interface, so a smarter model can be swapped in without UI changes. The plan:

- Run a small sentence-embedding model on-device (e.g. `all-MiniLM-L6-v2` through `@huggingface/transformers`, about 25 MB, cached after first load).
- Embed each past transaction's description once and cache the vectors in IndexedDB.
- Classify by k-nearest-neighbours over your own labeled history, plus one embedded “prototype” sentence per category for cold start. Fall back to the heuristic while the model loads.
- Keep the heuristic for exact history matches, which are already near-perfect. Use embeddings for unseen merchants.

## Data format

Backups are JSON: `{ app: "ledger", version: 1, exportedAt, data: { transactions, categories, accounts, recurring, scores, settings } }`. CSV export columns: `Date, Type, Description, Category, Account, To Account, Amount, Note`.
