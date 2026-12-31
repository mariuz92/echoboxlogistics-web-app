# Development

## Setup

```bash
npm install
npm run db:start                    # local Supabase (needs Docker); applies migrations + seed
cp .env.example .env.local          # fill VITE_SUPABASE_ANON_KEY from `npx supabase status -o env`
npm run dev                         # http://localhost:5173
```

Demo accounts and the public booking URL are listed in the [README](../README.md#quick-start-local).
Local emails (invitations, password reset, signup confirmation) land in the mail catcher at
<http://127.0.0.1:55324>. Supabase Studio is at <http://127.0.0.1:55323>.

## Everyday commands

| Task | Command |
|---|---|
| Start / stop the back end | `npm run db:start` / `npm run db:stop` |
| Reset DB to migrations + seed | `npm run db:reset` |
| New migration | `npx supabase migration new <name>` |
| Regenerate DB types | `npm run db:types` |
| Unit tests | `npm test` (or `npm run test:watch`) |
| Database tests | `supabase test db` |
| Browser tests | `npm run e2e` (`npm run e2e:ui` to watch / debug) |
| Docker image check | `npm run docker:build && npm run docker:smoke` |
| Type-check | `npm run typecheck` |
| Production build | `npm run build` |
| Dependency audit (shipped code) | `npm run audit:prod` |

Before opening a PR: `npm run typecheck && npm test && npm run build && supabase test db && npm run e2e`.
The same checks run in CI (`.github/workflows/ci.yml`).

## Where things live

| I want to … | Look at |
|---|---|
| change what a user may see or do | `supabase/migrations/*_rls.sql` (+ a pgTAP test) |
| change an order rule (statuses, assignment, channels) | `supabase/migrations/*_rpcs.sql`, mirror it in `src/types/domain.ts` / `orderActions.ts` |
| add a column | new migration → `npm run db:types` → update the feature's `api.ts` and form |
| change colours / typography | `src/config/theme.ts` |
| add a screen | `src/features/<name>/`, register the route in `src/App.tsx` (and the nav in `layout/AppLayout.tsx`) |
| add a text, or an error message | write it in Italian inside `t("…")` (error messages: `src/lib/errors.ts`), then add the English in `src/i18n/en.ts` |

## Conventions

- **Business rules go in the database**, and the UI mirrors them for good UX (hiding impossible actions).
  The UI is never the only line of defence.
- Server state with TanStack Query; per-feature `api.ts` (typed supabase-js calls) + `hooks.ts`.
  Components do not call `supabase.from(...)` directly.
- Use `App.useApp()` for `message` / `modal` / `notification` (not the static antd functions).
- Dates: store `timestamptz`; display with `fmtDateTime(value, tenant.timezone)`; convert picker values with
  `wallClockToIso` / `isoToWallClock`.
- Language: every visible text is written in Italian and wrapped in `t("…")` (`tn(n, "{n} ordine", "{n} ordini")`
  for counts, `{name}` placeholders for values, never string concatenation). English lives in `src/i18n/en.ts`,
  keyed by the Italian text; `src/i18n/i18n.test.ts` fails when a text has no English version, so a missing
  translation cannot reach production. The language is Italian unless `?lang=en` or the language switch (header,
  sign-in and booking pages) chose English; the choice is kept in the browser and changing it reloads the page. The
  browser's own language is deliberately not used, so existing Italian companies never see their app change.
  Code, comments and docs are in English.
- Don't use `localStorage` for application data. The only things stored there are the Supabase session
  (by supabase-js), the theme preference and the language.

## Testing

- **Unit tests** (`*.test.ts` next to the code): pure rules such as assignment legs, channel windows and conflicts,
  status actions, period boundaries around daylight-saving changes, percentage changes, error mapping.
- **Database tests** (`supabase/tests/*.test.sql`, pgTAP): tenant isolation, column privileges, the order
  state machine, channel conflicts on time windows, onboarding (`bootstrap_profile`), member rules, public booking and throttling.
  Each file runs in a transaction that is rolled back.
- Edge Function: exercised end to end by the browser tests (invitation emails) and with `curl` (see [API.md](API.md#edge-function-invite-member)).
- **Browser tests** (`e2e/*.spec.ts`, Playwright): see below.

### Browser tests (Playwright)

They drive a real browser against the real stack (Vite dev server + local Supabase), so they cover the parts unit
tests cannot: Auth, RLS in practice, Realtime, the Edge Function and the emails.

```bash
npm run db:start          # once; applies migrations + seed
npm run e2e               # runs everything (about 3 minutes); starts the dev server itself
npx playwright test e2e/orders.spec.ts            # one file
npm run e2e:ui            # step through tests, time-travel debugging
npm run e2e:report        # open the last HTML report
```

| Spec | Covers |
|---|---|
| `auth` | login errors, redirects, rider vs admin access, legacy URLs, 404 |
| `orders` | create / validate / edit / assign / cancel / delete, radio-channel conflicts (free / occupied), filters, periods, PDF, channel settings |
| `rider` | one order from creation to pickup across **two browsers** (admin + rider on a phone-sized screen), live updates, isolation between riders |
| `booking` | the anonymous form: validation, success, time zone, honeypot, switching bookings off |
| `team` | invitation by email → join → password change → deactivation; revoke; duplicate email; last-admin protection |
| `register` | signup, email confirmation, isolated empty workspace, duplicate company name |
| `pages` | guides CRUD, address-book prefill, calendar + CSV, dashboard, settings, profile, dark mode, phone navigation |

Conventions:

- Import `test` and `expect` from `./helpers`, **not** from `@playwright/test`. Our `test` adds a gate: any
  browser console error or uncaught exception fails the test (this has already caught deprecated antd props, a duplicate
  DOM id, a render loop and a race in first-login). `newUserContext()` gives a second browser covered by the same gate.
- Test data is always named `E2E …` / `e2e-…@example.test`; `cleanupE2eData` (in `afterAll`) removes the orders and
  contacts, and — using the local service-role key from `supabase status` — the users and companies they created.
  A long-lived local database therefore stays clean; `npm run db:reset` always gives a pristine one.
- Tests are independent and run serially (one worker): they share a database and the demo logins from the seed.
- Emails are read from the local mail catcher (`waitForMail` / `authLink` in `helpers.ts`).
- Prefer roles, labels and the stable form-field ids (`#guide_name`, `#delivery_at`, …) over CSS classes.
- On failure Playwright keeps a screenshot and a trace in `test-results/`.

`e2e/` has its own `tsconfig.json`; `npm run typecheck` checks it too.

## Landing page

The marketing site (`src/features/landing/`, entry in `landing/`) is a separate static build: `npm run dev:landing`
(port 5174) and `npm run build:landing` (output `dist-landing/`). It has no login and reads no environment variables, so
it builds and runs with nothing configured. Its texts live in `src/features/landing/i18n.ts` in Italian, English, German and French; Italian is the
reference and TypeScript makes the other languages keep the same shape. The language comes from `?lang=`, then the
visitor's last choice, then the browser.

The contact form posts to the `contact` Edge Function, which stores messages in `public.contact_messages` and e-mails
them (see [DEPLOYMENT.md](DEPLOYMENT.md)).

### Product screenshots

`public/images/screens/` holds screenshots of the real app with invented demo data (a Rome tour company, its riders,
guides and ~3 months of orders). To regenerate them after a UI change:

```bash
node scripts/screenshots/capture.mjs            # all of them
node scripts/screenshots/capture.mjs dashboard  # only names containing "dashboard"
node scripts/screenshots/capture.mjs "" en      # only the English set
```

Every shot is taken twice, from the real app in each language: `<name>.webp` (Italian) and `<name>-en.webp` (English). The
landing page shows the Italian ones to Italian visitors and the English ones to everyone else. The landing adds a
fingerprint of each file to its address (`?v=…`), so a replaced picture is never served from an old cache.

The script starts Vite and answers the app's Supabase calls from `scripts/screenshots/demo-data.mjs` inside the
browser, so no database is needed and no real data can end up in a picture. The clock is frozen at 10:25 Rome time
of the current day (`DEMO_NOW=2026-05-14T08:25:00Z` to pick another moment). WebP copies need ImageMagick (`convert`).

### Google Play pictures

`node scripts/screenshots/play-store.mjs` makes the store graphics from the same demo data (Italian and English): phone
pictures (1080 x 1920), the 1024 x 500 feature graphic and an `alt-text.md` per language, into `dist-play/` (ignored by git;
the committed copy is in `store/google-play/`).

Google Play only accepts pictures of what the Android app really does. Its rules (Play Console Help: "Add preview assets",
"Metadata policy", "Deceptive behavior", "Best practices for your store listing") say screenshots must "reflect your app's
actual experience", that false or misleading screenshots are not allowed, that real phone numbers, addresses or personal data
of people who did not consent must not be shown, that tablet screenshots should not carry extra text, and that "device
imagery" and references to other products should be avoided. So:

- The captures are the web app in a phone-size window with invented demo data (phone numbers `+39 000 000 00NN`,
  `.example` e-mail addresses, landmark addresses only). By default only what the mobile app also has is used: rider
  deliveries, orders and the occupied-channel warning. Browser pages for guides (tracking, booking) and web-only admin
  screens are never used.
- **Before publishing, replace the captures with real screenshots of the mobile app**: put them in a folder, named like the
  pictures (`rider.png`, `ordersPhone.png`, `channels.png`, `myShifts.png`), optionally one folder per language (`it/`,
  `en/`), and run `MOBILE_DIR=path/to/folder node scripts/screenshots/play-store.mjs`. Take them with a clean status bar
  (full battery and signal, no carrier name, no notifications; Android's demo mode does that). If the mobile app has fewer
  than 4 screens worth showing, upload fewer (Play needs 2; 4 or more helps being recommended).
- Other phone pictures are opt-in with `PLAY_PHONE=rider,ordersPhone,myShifts` once the mobile app has them. Tablet
  pictures are off by default (they are optional and say the app supports tablets); `PLAY_TABLET=orders,week` makes plain
  16:9 app screens with no text, only if the Android app really looks like that on a tablet.
- Paste the lines of `alt-text.md` into the Play Console (alt text, 140 characters at most). Keep the headlines and the
  listing text in line with what the store version of the app can do.

### Test logins for the mobile app

`scripts/review-accounts.sql` creates (or resets) a demo company with an admin, a rider and sample orders, for Google
Play's review and your own testing. The addresses need no mailbox. Run it on the server as described at the top of the
file, again before each review so the orders start from today. Then enter both logins in the Play Console under
App content, "Sign-in details".

## Dependency audit

`npm run audit:prod` (runtime dependencies) reports **0 vulnerabilities**. A plain `npm audit` currently also
reports a ReDoS advisory in `picomatch` (a glob library used by Vite and Vitest during development and builds).
It affects every published version (`<=4.0.7`, the latest), so there is nothing to upgrade to yet, and it is not part
of the shipped bundle. `npm audit fix --force` would *downgrade* Vite and should not be used; re-check when a
patched `picomatch` is released.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `port is already allocated` on `db:start` | Another Supabase project uses the same ports. This repo uses 553xx (see `supabase/config.toml`); change them if those are taken too |
| "Configurazione mancante" screen | `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` not set (restart `npm run dev` after editing `.env.local`) |
| Logged out after `npm run db:reset` | Expected: the reset wipes auth sessions |
| Login works but the app says the account is not linked to a company | The user signed up without `company_name` and has no invitation: register a company or invite them |
| `curl http://localhost:8080` hangs on Windows | curl resolves `localhost` to IPv6 first; use `127.0.0.1` |
| Invitation link opens `/login` instead of `/join` | The redirect URL is not in Supabase *Auth → URL Configuration* |

## Superadmin console

Run `npm run dev:console` from the web checkout. The console runs on port 5175 and reads the same local Supabase URL and public key as the customer web app. Use a dedicated confirmed local Auth account and provision it with the SQL in the [deployment instructions](DEPLOYMENT.md#5-deploy-the-superadmin-console). Complete authenticator enrollment on first sign-in. `npm run build:console` writes the static bundle to `dist-console/`.
