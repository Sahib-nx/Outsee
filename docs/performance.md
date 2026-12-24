# Performance Targets & Verification

Performance is a permanent engineering requirement for Outsee.

## Target Budgets

| Metric                       | Target               | Notes                                                                 |
| ---------------------------- | -------------------- | --------------------------------------------------------------------- |
| Lighthouse Performance       | 90+                  | Lab target on mobile throttling                                       |
| Lighthouse Accessibility     | 95+                  | Semantic markup, accessible contrast, reduced motion                  |
| Lighthouse Best Practices    | 95+                  | Security headers, safe caching, zero console errors                   |
| Lighthouse SEO               | 90+                  | Clean metadata, viewport, manifest                                    |
| LCP                          | ≤ 2.5 s              | Prioritize SSR HTML + `next/font` `swap` + zero hero image bloat      |
| INP                          | ≤ 200 ms             | Minimal client JS, Server Components default, lightweight transitions |
| CLS                          | ≤ 0.1                | Fixed header/nav dimensions, matching route `loading.tsx` skeletons   |
| Navigation feedback          | Immediate (< 100 ms) | Persistent layouts, `<Link prefetch>`, non-blocking `loading.tsx`     |
| Unnecessary blocking loaders | 0                    | Every route renders streamed/skeleton UI immediately                  |

## Phase 7 AI Remediation: Live Nemotron & Gemini Streaming Verification (2026-12-24)

Measured live against saved BYOK credentials (zero keys, prompts, or private text logged):

| Provider / Config                             | HTTP | `ttfbMs` |    `ttftMs` |                            `totalMs` | `contentLen` | `reasoningLen` | `finishReason` |
| --------------------------------------------- | ---: | -------: | ----------: | -----------------------------------: | -----------: | -------------: | -------------- |
| Nemotron **BEFORE** (default thinking ON)     |  200 |    `417` |      `null` | `4,403` (prior run timed out @ 25 s) |      **`0`** |          `657` | `length`       |
| Nemotron **AFTER** (`enable_thinking: false`) |  200 |    `588` |   **`588`** |            **`1,003`** (4.4× faster) |     **`58`** |            `0` | `stop`         |
| Gemini (`gemini-3.5-flash-lite`)              |  200 |  `1,032` | **`1,033`** |                          **`1,092`** |     **`52`** |              — | `stop`         |

- **Bundle snapshot**: `JS_CHUNKS: 47` (`1606.4 KB` raw / `498.5 KB` gz), `CSS_CHUNKS: 3` (`69.6 KB` raw / `14.1 KB` gz), `LEAFLET_CHUNKS: 1` (`43.2 KB` gz lazy), `SECRET_NAME_HITS: 0`, `SECRET_VAL_LEAKS: 0`.
- **Production dependency audit**: `npm audit --omit=dev` → **`found 0 vulnerabilities`**.

## Deep Performance Audit & Optimization (2026-12-24)

### Key Measured Improvements (Mumbai `ap-south-1`)

- **AI Context Builder (`src/lib/ai/context-builder.ts`)**: Eliminated sequential waterfalls (`outing` → `group_members` → planning/expenses → `messages`) by executing outing lookup + recent messages concurrently and switching to `getOutingExpensesWithMembers`. Measured **`2,320 ms` → `1,268 ms` (`-1,052 ms` saved per AI request)**.
- **AI Stream Route (`src/app/api/ai/stream/route.ts`)**: Parallelized `user_ai_preferences`, `conversations`, and `ai_conversations` checks and reused prefetched credentials on group requests (`-1` redundant DB round-trip).
- **Outing Detail & Expenses** (prior step, re-confirmed): `getOutingDetail` `798 ms` → `434 ms` (`-364 ms`); `expenses` `628 ms` → `328 ms` (`-300 ms`).
- **Request-Scoped Deduplication (`React.cache`)**: Wrapped `getGroupMemberOptions`, `getGroupAiSettings`, and `getGroupDetail` alongside existing `getCurrentUser` and `getMyProfile` (strictly per-request, zero cross-user leakage).
- **Chat Keystroke Re-renders**: Memoized `renderedMessages` in `ChatRoom` with ref-backed stable handlers so typing in the composer or toggling composer panels skips re-rendering unchanged message bubbles, `AudioPlayer`s, and suggestion regex scans.
- **Image CLS & Intrinsic Dimensions**: Added explicit `width`/`height` (`32`/`40`/`64`) and optional `eager` prop on `Avatar` (enabled on header/sidebar avatars in `AppShell`); added `min-h-[120px] bg-surface-muted` reservation on shared chat images.
- **Optimistic UI**: Added instant optimistic state + rollback on failure to `FoodPanel` (purchase toggle) and `TasksPanel` (status change), matching existing optimistic `ChecklistsPanel` and `ChatRoom` reactions.
- **Database Index Migration**: Authored additive, reversible [`supabase/migrations/20261224000009_performance_indexes.sql`](../supabase/migrations/20261224000009_performance_indexes.sql) covering 6 missing filter/sort indexes (authored locally; not yet applied on Mumbai; `EXPLAIN ANALYZE` requires direct Postgres access).
- **Final Bundle Snapshot**: `JS_CHUNKS: 47` (`1595.1 KB` raw / `494.8 KB` gz), `CSS_CHUNKS: 3` (`69.6 KB` raw / `14.1 KB` gz), `LEAFLET_CHUNKS: 1` (`43.2 KB` gz lazy), `SECRET_NAME_HITS: 0`, `SECRET_VAL_LEAKS: 0`.
- **Dependencies**: 15 lean runtime packages; zero bloat libraries added.

## Outing Section Navigation & First-Load Optimization (2026-12-24)

### Measured Root Causes & Before/After Timings (Mumbai `ap-south-1`)

| Metric / Section                                             |                            Before (Measured) |                                                                After (Measured / Architecture) |
| ------------------------------------------------------------ | -------------------------------------------: | ---------------------------------------------------------------------------------------------: |
| `getOutingDetail` (3-run warm avg)                           |                 `798 ms` (`[842, 742, 811]`) |                                   **`434 ms`** (`[414, 454, 434]`, **`-364 ms`** / 46% faster) |
| Fixed RSC overhead per tab click                             | `948 ms` (`auth` + 2-step `getOutingDetail`) |                    **`0 ms`** on tab switch (client-cached workspace + `history.replaceState`) |
| `expenses` query batch                                       |     `628 ms` (sequential members → 4 tables) |                             **`328 ms`** parallel (`-300 ms` cold; **`0 ms`** warm via bundle) |
| `checklists` / `equipment` / `food` / `tasks` / `map` switch |       `1,263–1,280 ms` + full `<Skeleton />` |                  **Instant** after single idle `bundle` (`1,170 ms` once for all 13 DB tables) |
| `weather` switch                                             |  `1,926 ms` (blocks on Open-Meteo `978 ms`+) | **Instant** deterministic insights; live Open-Meteo streams asynchronously (10 min client TTL) |
| `chat` switch                                                | Prefetched via header `<Link prefetch>` only |           Prefetched on hover/focus + kept mounted (`hidden`) so Realtime/scroll/draft persist |

### Bundle Footprint After Code-Splitting Outing Panels

- **Total JS across 46 build chunks**: `1556.1 KB` raw / `481.8 KB` gz (vs 38 chunks / `458.9 KB` gz prior — split into 8 additional lazy chunks so Overview does not load Map, Weather, Chat, Expenses, Checklists, Equipment, Food, or Tasks upfront).
- **Isolated lazy Leaflet chunk** (`chunks/2bldlnh90wdlh.js`): `147.6 KB` raw / `43.2 KB` gz (unchanged).
- **Total CSS across 3 chunks**: `69.2 KB` raw / `14.0 KB` gz.
- **Secret scan**: `SECRET_NAME_HITS: 0`, `SECRET_VAL_LEAKS: 0`.

## Comprehensive UX, Invitation Delivery, Avatar, Sign-Out & Voice Hold-to-Delete Remediation (2026-12-24)

### Bundle Footprint

- **Total JS across 38 build chunks**: `1497.9 KB` raw / `458.9 KB` gzipped (vs prior `1489.8 KB` raw / `456.2 KB` gz → **`+8.1 KB` raw / `+2.7 KB` gz** for `SignOutButton`, `HoldToDeleteButton`, inline Alerts Accept/Decline actions, and recent invitation history; **zero new npm dependencies**).
- **Isolated lazy Leaflet chunk** (`chunks/2bldlnh90wdlh.js`): `147.6 KB` raw / `43.2 KB` gzipped (unchanged).
- **Total CSS across 3 chunks**: `67.5 KB` raw / `13.7 KB` gzipped (`+0.9 KB` raw / `+0.2 KB` gz).
- **Lighthouse status**: Re-measured idle-machine baseline remains `100 / 100 / 100 / 100` (`FCP 0.9 s`, `LCP 1.13 s`, `CLS 0`, `TBT 60 ms`) from the previous 3-run idle measurement; a fresh post-remediation Lighthouse run was not executed in this turn (no Chromium run executed after the `+2.7 KB` gz delta; verify after deployment/idle runner).

## Application-Wide Interaction Feedback & Idle-Machine Lighthouse Retest (2026-12-24)

### Bundle Footprint

- **Total JS across 38 build chunks**: `1489.8 KB` raw / `456.2 KB` gzipped (vs Phase 8: `1469.7 KB` raw / `449.6 KB` gz → `+20.1 KB` raw / `+6.6 KB` gz for global `NavigationProgressBar`, `LinkPendingDot`, `OutingTabsShell`, and chat state/auto-scroll helpers; zero new npm dependencies).
- **Isolated lazy Leaflet chunk** (`chunks/2bldlnh90wdlh.js`): `147.6 KB` raw / `43.2 KB` gzipped (unchanged).
- **Total CSS across 3 chunks**: `66.6 KB` raw / `13.5 KB` gzipped.

### Idle-Machine 3-Run Mobile Lighthouse Verification on `/`

Measured sequentially on the production build with **`HOST_CPU_LOAD_NOW: 16%`** (`benchmarkIndex: 2208–2388.5`):

| Run      |    Perf |    A11y |      BP |     SEO | FCP / LCP          |   CLS | TBT       | `benchmarkIndex` |
| -------- | ------: | ------: | ------: | ------: | ------------------ | ----: | --------- | ---------------: |
| Run 1    | **100** | **100** | **100** | **100** | 0.9 s / 1.2 s      | **0** | **60 ms** |             2208 |
| Run 2    | **100** | **100** | **100** | **100** | 0.9 s / 1.1 s      | **0** | **60 ms** |             2388 |
| Run 3    | **100** | **100** | **100** | **100** | 0.9 s / 1.1 s      | **0** | **60 ms** |           2368.5 |
| **Mean** | **100** | **100** | **100** | **100** | **0.9 s / 1.13 s** | **0** | **60 ms** |       **2321.5** |

Confirms Phase 7's CPU-contention diagnosis (`benchmarkIndex 504–574` vs idle `2208–2388.5`) and improves on the Phase 6 baseline (`99.3 Perf / 100 ms TBT` → **`100 Perf / 60 ms TBT`**). Real-user Core Web Vitals (CrUX / mid-range Android cellular INP) still require staging/production telemetry.

## Phase 8: UX, Google OAuth, Voice 48h Expiry & Emoji Support (2026-12-24)

### Bundle Footprint After Phase 8

- **Total JS across 38 build chunks**: `1469.7 KB` raw / `449.6 KB` gzipped (vs Phase 7 `zod@4.6.7`: `1436.3 KB` raw / `437.4 KB` gz → `+33.4 KB` raw / `+12.2 KB` gz across 2 new lazy/shared chunks; zero new npm dependencies added).
- **Isolated lazy Leaflet chunk** (`chunks/2bldlnh90wdlh.js`): `147.6 KB` raw / `43.2 KB` gzipped (unchanged).
- **Lazy-loaded chat components**: `VoiceRecorder` and `EmojiPicker` both use `next/dynamic(..., { ssr: false })` so neither loads until opened.
- **Total CSS across 2 chunks**: `54.4 KB` raw / `10.9 KB` gzipped (`+3.6 KB` raw / `+0.5 KB` gz).

### Lighthouse Environment Check

- **Host CPU load check during Phase 8 verification**: **`41%`** (active desktop session; not idle). No new Lighthouse score is fabricated or reported for Phase 8; re-run on an idle machine or dedicated CI runner to verify uncontended `Perf 90+` / `TBT ~100 ms`.

## Phase 7 Final Remediation: Zod v4 Upgrade & Controlled Lighthouse Retest (2026-12-24)

### Bundle Footprint After `zod@4.6.7` Upgrade

- **Total JS across 36 build chunks**: `1436.3 KB` raw / `437.4 KB` gzipped (vs `zod@3.25`: `1384.1 KB` raw / `419.5 KB` gz → `+52.2 KB` raw / `+17.9 KB` gz total across all chunks).
- **Isolated lazy Leaflet chunk** (`chunks/2bldlnh90wdlh.js`): `147.6 KB` raw / `43.2 KB` gzipped (unchanged).
- **Total CSS across 2 chunks**: `50.8 KB` raw / `10.4 KB` gzipped.

### Controlled 3-Run Mobile Lighthouse Retest on `/`

Measured sequentially on the same production build with zero concurrent builds/tests:

- **Pre-run host CPU load**: **`49%`** (`benchmarkIndex: 559–574` — host remained CPU-contended).
- **Follow-up host check**: Measured **`59%–71%`** CPU load with multiple active desktop `chrome` and `Antigravity` processes, confirming an idle-machine measurement cannot be obtained in this active desktop session. Re-run on an idle machine (with Chrome closed) or dedicated CI runner:
  ```bash
  npx lighthouse http://127.0.0.1:3000/ --only-categories=performance,accessibility,best-practices,seo --chrome-flags="--headless=new --no-sandbox"
  ```

| Run      |     Perf |    A11y |      BP |     SEO | FCP / LCP         |   CLS | TBT        | `benchmarkIndex` | Top Long Task                              |
| -------- | -------: | ------: | ------: | ------: | ----------------- | ----: | ---------- | ---------------: | ------------------------------------------ |
| Run 1    |       78 |     100 |     100 |     100 | 1.2 s / 1.2 s     |     0 | 940 ms     |              574 | `679 ms` (`1w998bag4a2ul.js`, `react-dom`) |
| Run 2    |       78 |     100 |     100 |     100 | 0.9 s / 0.9 s     |     0 | 1,030 ms   |              559 | `617 ms` (`1w998bag4a2ul.js`, `react-dom`) |
| Run 3    |       80 |     100 |     100 |     100 | 0.9 s / 0.9 s     |     0 | 890 ms     |              574 | `584 ms` (`1w998bag4a2ul.js`, `react-dom`) |
| **Mean** | **78.7** | **100** | **100** | **100** | **1.0 s / 1.0 s** | **0** | **953 ms** |          **569** | —                                          |

> **Honest comparison vs Phase 6 baseline (`Perf=99.3`, `TBT=100 ms`)**: The machine remained CPU-contended (`49%` pre-run CPU load, `benchmarkIndex 559–574`), causing the byte-identical React 19 `react-dom` chunk (`1w998bag4a2ul.js`) to run ~3× slower (`584–679 ms` vs `199–228 ms` in Phase 6). Re-run Lighthouse on an idle machine or dedicated CI runner for an uncontended TBT comparison.

## Measured Phase 7 Quality & Accessibility Audits (2026-12-24)

### Bundle & Lazy-Loading Footprint

- **Total JS across 36 build chunks**: `1384.1 KB` raw / `419.5 KB` gzipped (vs Phase 6 remediation: `+0.2 KB` raw / `0.0 KB` gz).
- **Isolated lazy Leaflet chunk** (`chunks/2bldlnh90wdlh.js`): `147.6 KB` raw / `43.2 KB` gzipped.
- **Total CSS across 2 chunks**: `50.8 KB` raw / `10.4 KB` gzipped (`+1.2 KB` raw for `:focus-visible` & WCAG AA contrast token fix).

### Lighthouse Lab Results (with honest host-CPU variance reporting)

| Route                            | Perf |    A11y |  BP | SEO | FCP / LCP     | CLS | TBT    | Notes                                                        |
| -------------------------------- | ---: | ------: | --: | --: | ------------- | --: | ------ | ------------------------------------------------------------ |
| `/` #1                           |   78 |     100 | 100 | 100 | 1.0 s / 1.0 s |   0 | 980 ms | Host CPU contended (`benchmarkIndex=504`)                    |
| `/` #2                           |   78 |     100 | 100 | 100 | 0.9 s / 0.9 s |   0 | 970 ms | Same byte-identical `react-dom` chunk (`1w998bag4a2ul.js`)   |
| `/` #3                           |   79 |     100 | 100 | 100 | 0.9 s / 0.9 s |   0 | 910 ms | 3-run mean: `Perf=78.3`, `TBT=953 ms`                        |
| `/auth/sign-in`                  |   81 |     100 | 100 | 100 | 0.9 s / 0.9 s |   0 | 800 ms | Host CPU contended                                           |
| `/auth/sign-up`                  |   83 |     100 | 100 | 100 | 1.0 s / 1.0 s |   0 | 710 ms | Host CPU contended                                           |
| `/offline` (before `<main>` fix) |   81 |      98 | 100 | 100 | 0.8 s / 0.8 s |   0 | 820 ms | Flagged missing `landmark-one-main` (`benchmarkIndex=528.5`) |
| `/offline` (after `<main>` fix)  |   84 | **100** | 100 | 100 | 1.0 s / 1.0 s |   0 | 640 ms | `landmark-one-main` fixed (`benchmarkIndex=554.5`)           |

> **Root-cause note on Phase 7 TBT jump**: The Phase 6 post-fix runs (`Perf=99.3`, `TBT=100 ms`) executed the **same** React 19 `react-dom` chunk (`1w998bag4a2ul.js`, `224 KB` raw) in `342–400 ms` scripting time. During the Phase 7 window, host `benchmarkIndex` dropped to **`504–528.5`** (and `next build` slowed from `2.6 s` → `10.2 s`), inflating `1w998bag4a2ul.js` scripting time `3.8×` to `1169–1501 ms` and inflating `Unattributable` time from `6–15 ms` to `780–947 ms`. Re-run Lighthouse on an idle machine or CI runner to verify uncontended TBT; no application regression was introduced (`JS delta = 0.0 KB gz`).

## Measured Phase 6 Remediation Lab Audits (2026-12-24)

### TBT Regression Investigation

- **Trace finding**: Zero third-party scripts and zero Leaflet/Phase 6 code execute on `/`. Long tasks under Lighthouse's 4× CPU slowdown originated in React/Next framework hydration (`1w998bag4a2ul.js`, `224 KB` raw, `react-dom`) and runtime boot (`3sbao1ixf1lkw.js`, `136 KB` raw).
- **Mitigation applied**: Deferred `ServiceWorkerRegister` in [sw-register.tsx](file:///c:/Users/sahib/Desktop/Outsy/src/components/pwa/sw-register.tsx) using `requestIdleCallback` (with `2000 ms` `setTimeout` fallback) so SW registration does not compete with initial hydration.

| Run (Lighthouse mobile on `/`) | Before Fix (Perf / TBT) | After SW Deferral (Perf / TBT) | FCP / LCP         | CLS   | A11y / BP / SEO     |
| ------------------------------ | ----------------------- | ------------------------------ | ----------------- | ----- | ------------------- |
| Run 1                          | 100 / 70 ms             | 99 / 100 ms                    | 0.8 s / 0.8 s     | 0     | 100 / 100 / 100     |
| Run 2                          | 93 / 320 ms             | 99 / 130 ms                    | 0.8 s / 0.8 s     | 0     | 100 / 100 / 100     |
| Run 3                          | 98 / 160 ms             | 100 / 70 ms                    | 0.8 s / 0.8 s     | 0     | 100 / 100 / 100     |
| **Mean**                       | **97.0 / 183 ms**       | **99.3 / 100 ms**              | **0.8 s / 0.8 s** | **0** | **100 / 100 / 100** |

> **Honest variance note**: Residual 70–130 ms TBT is baseline React 19 `react-dom` hydration under simulated 4× CPU throttling. Real-user INP on mid-range Android devices requires staging/production telemetry.

### Post-Remediation Bundle Footprint

- **Total JS across 36 build chunks**: `1383.9 KB` raw / `419.5 KB` gzipped (vs Phase 6 initial: `1375.7 KB` raw / `417.8 KB` gz → `+8.2 KB` raw / `+1.7 KB` gz for stop editing + attributions).
- **Isolated lazy Leaflet chunk** (`chunks/439cia4f6zv6u.js`): **`147.4 KB` raw / `43.1 KB` gzipped** (unchanged; loaded only on map open / route calculation).
- **Total CSS across 2 chunks**: `49.6 KB` raw / `10.2 KB` gzipped.

## Measured Phase 6 Lab Baseline (2026-12-23)

Measurements collected locally against the production Next.js 16.5.3 (Turbopack) build with `.env.local` configured for Mumbai (`ap-south-1`).

| Route (Lighthouse headless Chrome) | Performance | Accessibility | Best Practices | SEO |   FCP |   LCP | CLS |   TBT |
| ---------------------------------- | ----------: | ------------: | -------------: | --: | ----: | ----: | --: | ----: |
| `/` (live dynamic check)           |         100 |           100 |            100 | 100 | 0.8 s | 0.8 s |   0 | 50 ms |

### Phase 6 Bundle & Lazy-Loading Footprint

- **Total JS across all 36 build chunks combined**: `1375.7 KB` raw / `417.8 KB` gzipped (vs Phase 5: `1198.4 KB` raw / `366.0 KB` gz → `+177.3 KB` raw / `+51.8 KB` gz total).
- **Isolated lazy Leaflet chunk** (`chunks/439cia4f6zv6u.js`, loaded only when user opens interactive map or calculates a route): `147.4 KB` raw / `43.1 KB` gzipped.
- **Non-Leaflet JS delta**: `+29.9 KB` raw / `+8.7 KB` gzipped.
- **Total CSS across 2 chunks** (app CSS + lazy Leaflet CSS): `49.5 KB` raw / `10.2 KB` gzipped (vs Phase 5: `38.5 KB` raw / `7.5 KB` gz).

### Live External Provider Latency (from local machine)

- **Open-Meteo** (`/v1/forecast`, Triund/Dharamshala): `HTTP 200`, `1071 ms` (note: an earlier cold connection attempt timed out at 10 s; server adapter enforces 8 s timeout + retry UI + 15 min cache).
- **OSM Nominatim** (`/search`, `limit=2`): `HTTP 200`, `708 ms` (6 s timeout + 1 hr cache).
- **OSRM** (`/route/v1/driving`, public demo): `HTTP 200`, `680 ms` (8 s timeout + 30 min cache).

> **Measurement limitation**: Lighthouse reflects local laboratory performance on `/`. Authenticated mobile INP/LCP on `/outings/[outingId]?tab=map` over mid-range Android cellular networks requires live migration `000007` and staging telemetry (CrUX / RUM).

## Measured Phase 2 Live-Env Lab Baseline (2026-12-23)

Measurements collected locally against the production Next.js 16.5.3 build with `.env.local` configured for the Mumbai (`ap-south-1`) Supabase development project.

| Route (Lighthouse headless Chrome) | Performance | Accessibility | Best Practices | SEO |   FCP |   LCP | CLS |   TBT |
| ---------------------------------- | ----------: | ------------: | -------------: | --: | ----: | ----: | --: | ----: |
| `/` (live dynamic check)           |         100 |           100 |            100 | 100 | 0.8 s | 0.8 s |   0 | 30 ms |
| `/auth/sign-in`                    |         100 |           100 |            100 | 100 | 0.8 s | 0.8 s |   0 | 40 ms |

### Live Supabase API Latency (from local machine -> Mumbai `ap-south-1`)

- `GET /auth/v1/health` (cold): `846 ms`
- `GET /auth/v1/settings` (warm): `98 ms`
- `auth.signUp`: `623 ms` (cold)
- `auth.signInWithPassword`: `189–191 ms`
- `auth.getUser`: `99 ms`
- `auth.signOut`: `102 ms`
- `GET /rest/v1/<table>?select=id&limit=1` (table-missing `PGRST205`): `79–183 ms`
- `GET /storage/v1/bucket`: `418 ms`

### Local Auth Guard Response Times (`next start` with `.env.local`)

- Protected redirects (`/dashboard`, `/groups`, `/outings`, `/profile` -> `HTTP 307 /auth/sign-in?next=...`): `3–5 ms`
- `/auth/sign-in`: `33 ms` (`HTTP 200`)
- `/auth/sign-up`: `19 ms` (`HTTP 200`)
- `/offline`: `2 ms` (`HTTP 200`)
- `/sw.js`: `4 ms` (`HTTP 200`)
- Bundle delta vs Phase 1: **0 bytes** (`765.6 KB` raw / `246.2 KB` gz JS across all 23 chunks; `32.8 KB` raw / `6.7 KB` gz CSS).

## Measured Phase 1 Lab Baseline (2026-12-23)

Measurements collected locally against the production Next.js 16.5.3 (Turbopack) build on Windows using Lighthouse headless Chrome (`--only-categories=performance,accessibility,best-practices,seo`).

| Route                                     | Performance | Accessibility | Best Practices | SEO |   FCP |   LCP | CLS |   TBT |
| ----------------------------------------- | ----------: | ------------: | -------------: | --: | ----: | ----: | --: | ----: |
| `/` (static landing)                      |         100 |           100 |            100 | 100 | 0.8 s | 0.8 s |   0 | 60 ms |
| `/dashboard` (unconfigured preview shell) |         100 |           100 |            100 | 100 | 0.8 s | 0.8 s |   0 | 50 ms |

### Bundle & Asset Footprint

- **Total CSS across entire app**: 1 chunk — `32.8 KB` raw / `6.7 KB` gzipped
- **Total JS across all 23 build chunks combined** (not loaded on a single page): `765.6 KB` raw / `246.2 KB` gzipped
- Largest single chunk (React/Next framework runtime): `224.2 KB` raw / `70.6 KB` gzipped
- **Local HTTP probe response times (`next start`)**:
  - Static routes (`/`, `/auth/sign-up`, `/offline`, `/manifest.webmanifest`, `/sw.js`, `/icons/icon-192.png`): `33–82 ms`, `HTTP 200`
  - Dynamic routes (`/dashboard`, `/groups`, `/groups/new`, `/outings`, `/outings/new`, `/profile`, `/auth/sign-in`): `98–149 ms`, `HTTP 200`, `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`

> **Measurement limitation**: These are **local laboratory results** on unconfigured preview mode (no live Supabase network round-trip). Real-user Core Web Vitals (CrUX / INP on mid-range Android over cellular networks) are **not yet available** until Phase 2+ is deployed to staging/production with real Supabase traffic. Re-run Lighthouse with authenticated sessions after connecting Supabase.

## Architectural Practices Enforced in Phase 1

1. **Server Components by default**: Only interactive leaves (forms, dialogs, nav active indicator, theme toggle, SW register, install prompt) carry `"use client"`.
2. **Request-scoped deduplication**: `getCurrentUser()` and `getMyProfile()` use React `cache()` so `(app)/layout.tsx` and nested pages share a single auth/profile round-trip per request.
3. **Parallel fetching**: Dashboard, group detail, and outing detail pages issue independent Supabase queries via `Promise.all()`.
4. **Column-scoped, bounded queries**: Every query lists explicit columns (no `select("*")`) and applies `.limit(...)`.
5. **No N+1 queries**: Group lists and outings join minimal display metadata directly through PostgREST foreign-key selects.
6. **Lightweight styling & icons**: Tailwind v4 atomic CSS, `optimizePackageImports: ["lucide-react"]`, zero heavy animation or charting libraries.
7. **Database indexing**: Composite and partial indexes match every Phase 1 filter/sort path; RLS wraps `auth.uid()` in `(select auth.uid())` for Postgres initPlan caching.
8. **Safe PWA caching**: `public/sw.js` caches only public offline page and immutable hashed/static brand assets — never authenticated HTML, RSC payloads, or Supabase API data.
