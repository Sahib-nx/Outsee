# Implementation Record — Outsee

## Comprehensive UX, Invitation Delivery, Profile, Sign-Out, Chat & Voice Remediation (2026-12-24)

### Completed & Verified

1. **Profile avatar previews, persistence, cleanup & cross-surface refresh**: Allowed `blob:` URLs in `Avatar` (`src/components/ui/avatar.tsx`); added client MIME/2 MB checks, immediate local preview, and `router.refresh()` in `ProfileForm`; updated `updateProfileAction` to verify DB upsert, clean up failed uploads, delete obsolete owned files in `avatars/<userId>/`, and revalidate `"/"` layout + `/profile`, `/dashboard`, `/groups`, `/outings`.
2. **Group invitation delivery & Alerts actions**: Added server-only Resend email abstraction (`src/lib/email/index.ts`, zero extra npm deps, HTML-escaped template, 8 s timeout, explicit `not_configured` vs `provider_error` vs `{ ok: true, id }`). Paginated `findAuthUserIdByEmail` in `server-dispatch.ts`. Existing members receive deduplicated in-app `group_invite` notifications (`entity_id: invitation.id`, `href: "/notifications"`) + independent Web Push; `/notifications` renders inviter avatar + inline **Accept / Decline** actions; `respondToInvitationAction` marks matching notification read; group page shows pending + recent invitation history (`accepted`, `declined` mapped from enum `rejected`, `revoked`, `expired`). Also removed a stray duplicate notification block inside `createGroupAction`.
3. **Sign-out immediate feedback**: Added `SignOutButton` client component (`Signing out…` spinner, duplicate-click guard, safe `NEXT_REDIRECT` handling without unhandled rejections, accessible error/retry alert).
4. **Mobile chat composer clipping & internal-only scrolling**: Updated `ChatRoom` height to `h-[calc(100dvh-13rem)] min-h-[360px] max-h-[680px] md:h-[min(72dvh,660px)]` with `shrink-0` header/bars/composer footer; removed `bottomSentinelRef.current.scrollIntoView(...)` so only the internal message container scrolls (preventing outer document yank behind `MobileBottomNav`). Changed `OutingTabsShell` focus scroll from `block: "start"` to `block: "nearest"`.
5. **Voice message deletion + deliberate hold-to-delete**: Upgraded `deleteMessageAction` to verify sender ownership, handle idempotency, delete actual Storage objects from `chat-media` BEFORE deleting `message_attachments` rows and soft-deleting `messages`. Added `HoldToDeleteButton` (~1.2 s hold, translucent red liquid fill, pointer capture guarded against synthetic `NotFoundError`, cancels on early release/pointerleave/pointercancel/blur/keyUp, keyboard Space/Enter support).
6. **Live Supabase verification (Mumbai `ap-south-1`)**: Confirmed `avatar` replace + old file removal (`persistedNewUrl`, `oldFileDeleted`, `newFileRetained`), `invite` deduped notification + accept + read mark, **migration `000008` IS live** (`groups.emoji` and `message_attachments.expires_at` both present), and `voiceDeletion` (`survivedBDeleteAttempt: true`, `storageDeletedByOwner: true`; noted cached previously-fetched signed URL still returned HTTP 200 due to `cacheControl: "3600"`). All temporary test groups and auth users cleaned up.
7. **Verification suite**: `npm run check` (`format:check`, `lint`, `typecheck`, 19 test files / **132/132** tests passed, 0 unhandled errors), `npm run build` passed, browser bundle secret scan passed (`0` name hits, `0` value leaks).

### Pending Manual Configuration

- `RESEND_API_KEY` and `EMAIL_FROM` (not set in `.env.local` — non-member invite emails honestly report `email_not_configured`).
- `CRON_SECRET` (not set in `.env.local` — needed for `/api/cron/cleanup-voice`).
- Google OAuth Console + Supabase provider settings (if not yet enabled in dashboard).
- Real-browser interactive E2E pass (Playwright is not installed in this environment).

## Phase 8 Status (2026-12-24): Implemented & Verified Locally (Migration `000008` Confirmed Live)

### Built in Phase 8

- **Global feedback & stateful buttons**: Zero-dependency accessible `<Toaster />` (`src/components/ui/toast.tsx`: `success`, `error`, `loading`, `promise`, deduping, persistent error option, `aria-live` / `role="alert"`) mounted in `src/app/layout.tsx`, plus reusable `<StatefulButton />` (`src/components/ui/stateful-button.tsx`: `idle`, `pending`, `success`, `saved` persisted from server state, `error`, duplicate-submit protection).
- **Continue with Google OAuth (PKCE)**: Added `GoogleAuthButton` (`src/features/auth/components/google-auth-button.tsx`) on both `/auth/sign-in` and `/auth/sign-up`, preserving email/password auth and safe open-redirect handling via `sanitizeNextPath`. Updated `/auth/callback` to distinguish cancelled consent (`oauth_cancelled`) from generic callback failures.
- **Upgraded WhatsApp-style voice messages + 48h expiry**:
  - `VoiceRecorder`: progressive-enhancement live audio-level waveform (`AudioContext` + `AnalyserNode`), ordered MIME negotiation (`selectSupportedAudioMimeType`), cleanup on stop/cancel/unmount, keeps preview & file intact on upload failure for **Retry** without re-recording, and displays 48h auto-delete notice.
  - `AudioPlayer`: seekable range scrubber, playback error fallback, and `Expires in Xh` / `Expired` status.
  - Server-side orphan cleanup in `uploadChatAttachmentAction` when DB inserts fail; signed URL issuance blocked for expired audio in `src/features/chat/queries.ts`.
  - Secure, idempotent hourly cleanup endpoint `POST /api/cron/cleanup-voice` authenticated with timing-safe `CRON_SECRET`; deletes Storage objects from `chat-media` BEFORE deleting DB rows, retries partial failures via `cleanup_attempts`/`cleanup_last_error`, never logs audio content, and never touches non-audio files.
- **Lightweight Emoji Support (Zero heavy dependency)**: Lazy-loaded `EmojiPicker` (`src/components/ui/emoji-picker.tsx`) inserting at exact cursor position in chat composer; `GroupEmojiField` on `CreateGroupForm` and `EditGroupDialog` with clear/remove and display on `GroupCard` and `/groups/[groupId]`.
- **Optimistic UX & feedback polish**: Optimistic reactions with server reconciliation & rollback on failure in `ChatRoom`; optimistic checklist toggle with rollback & toasts in `ChecklistsPanel`; `StatefulButton` + toast feedback in `ProfileForm`, `EditGroupDialog`, `CreateGroupForm`, `LeaveGroupButton`, and `RevokeInviteButton`.

### Pending Manual Actions

1. Apply `supabase/migrations/20261224000008_phase8_voice_expiry_and_group_emoji.sql` to Mumbai (`xpwlzrbsmtzjkfnumaxy`) — live probe confirmed `groups.emoji` and `message_attachments.expires_at` are currently `MISSING`.
2. Configure Google Cloud OAuth Client + Supabase Google Auth provider + allowed Redirect URLs.
3. Add `CRON_SECRET` (`ENV_HAS_CRON_SECRET: false` locally) to deployment env vars and Supabase Vault, then run the commented `pg_cron` schedule from migration `000008`.

### Verification Summary (2026-12-24)

- `prettier --check .`, `eslint .`, `tsc --noEmit`: **0 errors, 0 warnings**.
- `vitest run` v5.1.2: **16/16 test files, 103/103 tests passed** (includes 10 new tests in `tests/phase8-ux-auth-voice-emoji.test.tsx`).
- `next build`: **PASS** (`8.6 s` compile); `.next/static/` secret scan = **0 identifier hits, 0 secret value leaks**.
- Live `next start` probe: `/auth/sign-in` & `/auth/sign-up` `HTTP 200` (`Continue with Google` rendered), `/auth/callback?error=access_denied` `HTTP 307`, `POST /api/cron/cleanup-voice` `HTTP 401` (both missing and invalid Bearer token).

---

## Phase 7 Final Remediation (2026-12-24): Zod v4 Upgraded (`0` Prod Vulnerabilities); Controlled Retest Shows Persistent Host CPU Contention

### Completed

1. **Zod security upgrade (`GHSA-mrhx-c7xc-m3w5`, CVSS 7.5)**: Upgraded `zod` from `^3.25.0` → **`4.6.7`**. Audited all 14 files importing `zod`. Updated `src/lib/errors.ts` from deprecated `error.flatten()` to `z.flattenError(error)`. Added explicit collection upper bound `.max(50)` on `assigneeIds` in `src/features/planning/schemas.ts`. Added Zod v4 regression tests to `tests/phase7-quality-security.test.ts`.
2. **Dev dependency security upgrades (all 5 advisories cleared)**: Upgraded `vitest` (`^3.1.3` → **`5.1.2`**, clearing `@vitest/mocker` `GHSA-82fw-gwwq-j7x9` / `GHSA-qxg6-89mg-rqv8` and `tinypool` `GHSA-5gmw-xhrv-c9v3` / `GHSA-85c8-ppgw-ccpr`) and `jsdom` (`^26.1.0` → **`31.3.0`**, clearing `parse5` `GHSA-wp8c-jm64-5g84`). Net `-28` packages installed. Full `npm audit` (prod + dev) now reports **`found 0 vulnerabilities`**. Verified `npm run check`: Prettier, ESLint, `tsc --noEmit`, and **15/15 test files (93/93 tests)** all pass.
3. **Controlled 3-run Lighthouse retest on `/`**: Same production build, zero concurrent workloads, pre-run host CPU load **`49%`** (`benchmarkIndex 559–574`; follow-up host load measured `59%–71%` with active desktop Chrome and Antigravity processes). Mean: `Perf=78.7`, `A11y=100`, `BP=100`, `SEO=100`, `FCP/LCP=1.0 s`, `CLS=0`, `TBT=953 ms` (top long task `584–679 ms` in unmodified `react-dom` chunk `1w998bag4a2ul.js`). See [performance.md](performance.md) for honest comparison against Phase 6's uncontended `99.3 / 100 ms`.
4. **Remaining non-code items**: Idle-machine / dedicated CI Lighthouse re-run to confirm uncontended `Perf 90+ / TBT ~100 ms`, interactive authenticated browser verification (no Playwright installed), Phase 5 real-provider BYOK streaming test, and commercial endpoint replacements before public launch.

---

## Phase 7 Status (2026-12-24): Complete (Documented Follow-Ups Noted Below)

### Issues Discovered & Fixes Implemented

1. **HIGH — `Permissions-Policy` blocked voice recording (`next.config.ts`)**: Changed `microphone=()` to `microphone=(self)` so Phase 4 voice messages work while keeping `camera=()` blocked.
2. **HIGH (Dependency Advisory, Documented Only) — `zod < 4.6.6` (`GHSA-mrhx-c7xc-m3w5`)**: Reported by `npm audit --omit=dev` (fix is major upgrade `zod@4.6.7`). Kept Zod v3 to avoid an unrequested breaking migration across all schemas; documented for planned upgrade.
3. **MEDIUM — Service Worker push open-redirect guard (`public/sw.js`)**: Added `isSafeRelativePath()` blocking protocol-relative (`//evil.com`) and backslash (`/\evil.com`) paths in both `push` and `notificationclick`, bumped cache to `outsee-static-v2`.
4. **MEDIUM — AI error message secret-name leak & listener cleanup (`src/app/api/ai/stream/route.ts`, `src/features/ai/actions.ts`, `src/features/ai/components/personal-assistant.tsx`)**: Removed `AI_PROVIDER_ENCRYPTION_KEY` from client-returned error strings, cleaned up `req.signal` abort listener in `finally`, added unmount abort cleanup in `PersonalAssistant`, and removed unused `Loader2` import.
5. **MEDIUM — XSS-safe Leaflet popups (`src/features/intelligence/components/leaflet-map.tsx`)**: Switched `bindPopup()` from HTML string interpolation to DOM elements with `textContent` and added descriptive keyboard-navigation `aria-label`.
6. **MEDIUM — WCAG 2.2 AA Accessibility (`src/app/globals.css`, `src/components/layout/app-shell.tsx`, `src/app/offline/page.tsx`, `src/app/not-found.tsx`)**: Darkened light-mode `--ink-subtle` from `#6e7a72` (`4.48:1`/`4.14:1` fail) to `#5c6860` (`≥5.2:1` pass), added explicit `:focus-visible` outline styling, added skip-to-content link + `id="main-content"` in `AppShell`, and wrapped `/offline` and `not-found.tsx` in semantic `<main>` (fixing Lighthouse `landmark-one-main`).
7. **LOW — Repo-wide formatting & ESLint cleanup**: Resolved all 8 Prettier warnings and 5 ESLint errors (`personal-assistant.tsx`, `verify-phase3-live.mjs`, `verify-phase5-live.mjs`). `npm run check` now passes cleanly across the entire repo.

### Outstanding / Honestly Unverified Checks

- **Phase 5 real-provider AI streaming** (Gemini & NVIDIA Nemotron): requires user-supplied live BYOK credentials.
- **Phase 6 & 7 interactive authenticated browser verification** (map touch zoom/pan, popups, stop edit UI, voice recording, responsive 320px–1440px visual sweep): Playwright is not installed in `package.json`; manual or Playwright E2E check recommended.
- **Major dependency upgrade**: `zod` v3 → v4 (`GHSA-mrhx-c7xc-m3w5`).
- **Uncontended Lighthouse re-run**: Phase 7 host runs executed at `benchmarkIndex=504–528.5` (see [performance.md](performance.md)).
- **Commercial production endpoints**: replace public dev OSM tiles, Nominatim (add real `NOMINATIM_USER_AGENT`), Open-Meteo free tier, and OSRM demo server before public commercial launch.

---

## Phase 6 Final Remediation (2026-12-24): Complete (Commercial Provider Replacement & Interactive Browser E2E Still Noted)

### Fixes Completed

1. **Stop Editing (`updateOutingStopAction`)**: Added `updateOutingStopSchema` (`src/features/intelligence/schemas.ts`), `updateOutingStopAction` (`src/features/intelligence/actions.ts`, explicit ownership + `is_outing_admin` check + `.select(...).maybeSingle()`), and inline stop editing UI (`src/features/intelligence/components/map-travel-panel.tsx`) covering label, stop type, sort order, coordinates (manual, map-pick, geolocation, or place search), address, and notes. Edits update markers optimistically and auto-refresh any active route preview while preventing duplicate submissions.
2. **Genuine HTTP 404 for Unauthorized / Missing Outings**: Removed `src/app/(app)/outings/[outingId]/loading.tsx` and added a fast RLS-scoped existence check in `src/lib/supabase/proxy.ts` (before parent `outings/loading.tsx` streams HTTP `200`), rewriting inaccessible/nonexistent/malformed `/outings/<id>` paths to `/__outsee_not_found__` with genuine **HTTP `404`** while preserving cookies and `/outings/new` + `/outings`.
3. **Provider Attributions & Configurable Nominatim Identity**:
   - Open-Meteo source link + CC BY 4.0 license link in `weather-insights-panel.tsx`.
   - Clickable OpenStreetMap attribution (`© OpenStreetMap contributors`) on map preview & open map, plus Nominatim + ODbL links and OSRM + ODbL links in `map-travel-panel.tsx`.
   - Replaced hardcoded contact email with configurable `NOMINATIM_USER_AGENT` / `NOMINATIM_CONTACT` in `src/features/intelligence/geocoding.ts` (`buildNominatimUserAgent` returns `"OutseeApp/1.0"` when unset — never invents an operator email).
   - Documented commercial/production readiness table (limits, SLAs, credentials, costs, replacement requirements) in [architecture.md](architecture.md).
4. **Lighthouse TBT Regression Root Cause & Fix**: Identified React 19 `react-dom` hydration (`1w998bag4a2ul.js`, `224 KB` raw) as the primary long task; deferred `ServiceWorkerRegister` (`src/components/pwa/sw-register.tsx`) via `requestIdleCallback` (+ `2000 ms` fallback). Post-fix 3-run mobile Lighthouse average on `/`: **`Perf=99.3`, `TBT=100 ms`** (down from `Perf=97.0`, `TBT=183 ms` baseline).

### Verification Summary

- `prettier`, `eslint`, `tsc --noEmit`: 0 errors on all modified files.
- `vitest run`: **14/14 files, 83/83 tests passed** (includes 10 new tests in `tests/phase6-remediation.test.ts`).
- `next build`: Passed (`2.2 s` / `2.6 s` compile); `.next/static/` secret scan = **0 hits, 0 env value leaks**.
- Live Mumbai DB/RLS/stop-editing check (temp owner/member/outsider cleaned up): creator edit `PASS`, admin edit `PASS`, non-admin editing other's stop **blocked**, outsider read/edit **blocked**, invalid coord constraint `PASS (23514)`, `is_outing_admin` RPC `owner=true member=false outsider=false`.
- Live HTTP status checks (`next start`): unauth `307`, owner `200`, member `200`, **outsider `404` (no leaks)**, **nonexistent `404`**, **malformed `404`**, `/outings/new` `200`, `/outings` `200`, `/api/intelligence/weather` unauth `401`.
- Remaining items: Playwright/interactive authenticated browser verification of map pan/zoom/touch & stop edit UI is not automated in this repo (no Playwright package installed); commercial launch requires replacing the public OSM tile, Nominatim, Open-Meteo non-commercial, and OSRM demo endpoints and supplying a real `NOMINATIM_USER_AGENT` contact.

---

## Phase 6 Status (2026-12-23): Implemented & Verified Locally (Migration `000007` Pending Manual/CLI Push)

### Built in Phase 6

- **Interactive Maps (`?tab=map`)**: Compact location preview card on `/outings/[outingId]`, strictly lazy-loaded Leaflet map (`next/dynamic` with `ssr: false`, isolated `43.1 KB` gz chunk) using OpenStreetMap tiles (`© OpenStreetMap contributors`), click-to-pick coordinates, labeled custom SVG markers, zoom/pan, OSM Nominatim location search, device geolocation with graceful permission-denied fallback, and multi-stop CRUD (`meeting_point`, `trailhead`, `campsite`, `viewpoint`, `fuel`, `food`, `destination`, `other`).
- **Weather Intelligence (`?tab=weather`)**: Server-side Open-Meteo adapter (`src/features/intelligence/weather.ts`) fetching current conditions + up to 16-day outing-day forecast, rounded coordinates (`~110 m`) with 15 min cache, 8 s timeout with `finally` cleanup, uncertainty notes, explicit `out_of_range` / `past_date` / `error` states, refresh/retry UI, last-updated timestamp, and threshold-rule warnings clearly distinguished from official meteorological advisories.
- **Travel Planning & Routing**: Server-side OSRM adapter (`src/features/intelligence/routing.ts`) supporting `driving`, `walking`, and `cycling` modes across 2–10 stops, GeoJSON polyline overlay on Leaflet, step-by-step directions, and explicit estimated-values disclaimers (no live traffic/closures/elevation).
- **Deterministic Preparation Insights**: Pure rule engine (`src/features/intelligence/insights.ts`) combining weather, activity type, route distance, and existing Phase 3 checklists/equipment. Suggestions are editable, dismissible per user (with restore), duplicate-aware, clearly tagged as general suggestions, and require explicit user approval before writing to Phase 3 tables.
- **Pre-migration resilience & validation fixes**: Tightened `coordinateSchema`, `createOutingStopSchema`, and `saveDestinationCoordsSchema` to reject `null`/`undefined`/empty strings (preventing silent coercion to `0, 0`). Added a targeted `42703` fallback in `getOutingDetail` so existing Phase 1–5 outing detail pages continue working before migration `000007` is applied. Tightened `outing_stops_update_creator_or_admin` RLS `with check` clause in `20261224000007_phase6_intelligence.sql`.
- **Media Architecture Audit**: Documented recommended Cloudinary (future public covers/discovery/galleries via signed server uploads) vs Supabase Storage (private chat/voice/receipts/docs, existing avatars) boundary in [architecture.md](architecture.md). Zero Cloudinary dependency added and zero existing files migrated.

### Phase 6 Verification

- `tsc --noEmit`: 0 errors.
- ESLint (Phase 6 files + `outings/queries.ts` + outing detail page): 0 errors, 0 warnings (fixed `react-hooks/refs` in `leaflet-map.tsx`).
- `vitest run`: **13/13 files, 73/73 tests passed** (including 15 new tests in `tests/phase6-intelligence.test.ts`).
- `next build`: Passed (`1.68 s` compile); all `/api/intelligence/*` routes registered and return `HTTP 401` unauthenticated.
- Secret scan: **0 leaks** (variable names + `.env.local` secret values checked boolean-only across `.next/static/`).
- Live provider smoke tests: Open-Meteo `HTTP 200` (`1071 ms`), Nominatim `HTTP 200` (`708 ms`), OSRM `HTTP 200` (`680 ms`).
- Lighthouse mobile on `/`: `Perf=100 A11y=100 BP=100 SEO=100 FCP=0.8 s LCP=0.8 s CLS=0 TBT=50 ms`.

### Remaining Manual Step

- Apply `supabase/migrations/20261224000006_phase5_audit_remediation.sql` (if still pending) and `supabase/migrations/20261224000007_phase6_intelligence.sql` to Mumbai (`xpwlzrbsmtzjkfnumaxy`) via the Supabase SQL Editor or authenticated CLI, then run live two-user RLS verification for `outing_stops` and `outing_insight_dismissals`.

---

## Phase 4 Status (2026-12-23): Implemented Locally (Migrations Pending Manual/CLI Push)

### Built in Phase 4

- **Real-time group & outing chat**: Dedicated `/groups/[groupId]/chat` route and `?tab=chat` tab inside `/outings/[outingId]`. Single Supabase Realtime channel per active conversation (Postgres changes for messages, ephemeral broadcast typing indicators, online presence count), clean unmount teardown, reconnect banner, paginated message history (`30/page`), optimistic sending/sent/failed/retry states, replies, inline edit & soft delete, and emoji reactions.
- **Voice messages**: Dynamically imported (`next/dynamic`) `MediaRecorder` UI (`VoiceRecorder`) with live timer, cancel, preview before send, max 3 min / 5 MB validation, permission-denied & unsupported-browser fallbacks, and compact `AudioPlayer` with play/pause and playback progress bar.
- **Private media & file sharing**: Server-validated images, short MP4/WebM videos, voice audio, PDF, TXT, and CSV uploaded to private `chat-media` bucket served solely via short-lived signed URLs (`900 s`).
- **In-app notifications & Web Push foundation**: `/notifications` inbox with unread count, mark read / mark all read, per-category preferences, HTTPS-only push subscription storage, privacy-preserving `push` & `notificationclick` handlers in `public/sw.js`, and graceful fallback when VAPID/browser Push API is unavailable.
- **Message-to-Action conversion**: Deterministic heuristic suggestions (`src/features/chat/action-suggestions.ts`) + explicit confirmation dialog reusing Phase 3 checklists, equipment, food, tasks, and expense drafts (never auto-creating financial transactions!). Origin links stored in `message_action_links` (`unique(message_id, action_type)` prevents duplicates).
- **Zero AI code**: Phase 5 (AI Companion) has not been started.

### Phase 4 Migrations Created

- `supabase/migrations/20261224000003_phase4_social_and_realtime.sql`
- `supabase/migrations/20261224000004_storage_chat_media.sql`

---

## Phase 3 Status (2026-12-23): Implemented Locally (Migrations Pending Manual/CLI Push)

### Built in Phase 3

- **Smart Preparation Checklists**: Outing-scoped checklists with activity-specific templates (`trekking`, `camping`, `picnic`, `road_trip`, `cycling`, `other`), categories, duplicate prevention (`unique(checklist_id, lower(trim(label)))` + `client_request_id`), completion progress bars, and who-completed-what attribution.
- **Equipment & Packing Management**: Shared/personal gear, quantities, units, essential flags, missing/unassigned essential banner, assignee & status controls (`needed` / `assigned` / `packed`).
- **Food & Supplies Planning**: Categorized meals/snacks/drinks/supplies, quantities, dietary notes, assignee tracking, duplicate-purchase protection, and purchased status with attribution.
- **Task Assignments**: Multi-assignee tasks, priorities, due dates, status progression (`pending` / `in_progress` / `completed`), and RLS + UI authorization restricting updates/deletes to assignees, creators, or outing admins.
- **Deterministic Expense Management & Splitting**: Exact integer minor-unit (`bigint` paise/cents) calculation engine (`src/features/expenses/calculations.ts`), single & multiple payers, equal/custom/percentage (Hamilton largest-remainder) splits, participant exclusions, private `receipts` bucket with signed URLs, greedy min-cash-flow settlement suggestions, deterministic idempotency keys preventing duplicate settlements, and settlement voiding/history.
- **Unified Outing Planning Hub**: Integrated into `/outings/[outingId]` via URL-driven Server Component tabs (`overview`, `checklists`, `equipment`, `food`, `tasks`, `expenses`) so only the active tab's data and client component bundle load.

### Phase 3 Migrations Created

- `supabase/migrations/20261224000001_phase3_planning_and_expenses.sql` (created; pending execution on Mumbai project — no DB password/CLI token available locally)
- `supabase/migrations/20261224000002_storage_receipts.sql` (created; pending execution)

---

## Phase 2 Status (2026-12-23): COMPLETE (Migrations Verified Live)

### Completed in Phase 2

1. **Standardized environment variables**: Replaced all references to `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` with `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and server-only `SUPABASE_SECRET_KEY` across `.env.example`, `src/lib/env.ts`, `src/lib/supabase/{client,server,proxy}.ts`, `src/components/layout/setup-banner.tsx`, docs, and tests.
2. **SQL migration security hardening** (discovered during Phase 2 pre-flight audit):
   - Fixed critical `NULL <> 'owner'` PL/pgSQL comparison in `update_group_member_role` using `is distinct from 'owner'`.
   - Removed `p_user_id` parameters from `is_group_member`, `get_group_role`, and `is_group_admin` to prevent cross-user membership probing.
   - Added `set search_path = public` to `public.set_updated_at()`.
   - Explicitly revoked function execution from both `public` and `anon`.
3. **Live Mumbai (`ap-south-1`) connectivity & Auth verification**:
   - Verified Auth health (`HTTP 200`), Auth settings (`mailer_autoconfirm: true`, signup enabled), full Auth smoke test (`signUp`, invalid credentials rejected, `signInWithPassword`, `getUser`, `signOut`, and clean temp-user deletion via server-only secret key).
   - Verified live Next.js 16 `proxy.ts` protection (`HTTP 307` redirects on `/dashboard`, `/groups`, `/outings`, `/profile` in `3–5 ms`).
   - Verified zero secret/legacy-key leakage in `.next/static/` browser bundles.
4. **Verification suite**: `npm run check` (`format:check`, `lint`, `typecheck`, 7 test files / **35/35** tests) passed; production build with `.env.local` passed; Lighthouse mobile scored `100 / 100 / 100 / 100` on `/` and `/auth/sign-in`.

### Outstanding (Blocked on DB Migration Access)

- Migrations `20261223000001`–`20261223000003` have **not yet been applied** to `xpwlzrbsmtzjkfnumaxy` (`0/6` tables and `0` storage buckets exist) because no `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, or `DATABASE_URL` is configured locally and no global `supabase`/`psql` CLI is installed.
- Once applied, live two-user RLS/RPC/storage/outings/dashboard E2E testing (and Playwright coverage) must run to complete Phase 2.

---

## Phase 1 Record (2026-12-23)

1. **Next.js 16.5 App Router + `src/proxy.ts`**: Adopted the Next.js 16 `proxy.ts` convention instead of deprecated `middleware.ts`, excluding static files, icons, manifest, offline page, and `sw.js` from session refresh.
2. **Force-dynamic authenticated shell**: `src/app/(app)/layout.tsx` sets `export const dynamic = "force-dynamic"` so authenticated pages are never statically cached across users even if built before env vars are injected.
3. **Custom Security-First Service Worker (`public/sw.js`)**: Chosen over webpack-coupled plugins for clean Turbopack builds, zero extra runtime bloat, and explicit exclusion of authenticated routes, RSC payloads, and API traffic from shared Cache Storage.
4. **Zero-Dependency Brand Icon Generator (`scripts/generate-icons.mjs`)**: Generates `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, and `apple-touch-icon.png` via Node `zlib`.
5. **Non-PII `profiles` Table + Anti-Enumeration Invite RPC**: Auth emails remain exclusively inside `auth.users`; raw invitation tokens are never persisted at rest (SHA-256 hex digest only).
6. **Multi-Payer-Ready Outings**: `outings` deliberately omits single-payer columns; `outing_members` provides the join foundation for future RSVPs, checklists, equipment assignments, and custom expense inclusion.
