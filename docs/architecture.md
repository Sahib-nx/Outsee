# Architecture Overview

Outsee uses a feature-sliced Next.js App Router architecture designed for fast mobile navigation, strict server/client boundaries, and independent evolution of future modules.

## Directory Layout

- `src/app/` — App Router routes, persistent `(app)` authenticated shell, `manifest.ts`, error/404 boundaries, `/offline` fallback, and auth callback route handler.
- `src/components/ui/` — Lightweight, Server-Component-first shadcn-inspired UI primitives (`button`, `card`, `badge`, `input`, `select`, `textarea`, `label`, `avatar`, `skeleton`, `empty-state`, `dialog`).
- `src/components/layout/` — Persistent desktop sidebar + mobile bottom bar navigation (`AppShell`), logo mark, theme provider/toggle, and unconfigured-env setup banner.
- `src/components/pwa/` — Minimal Service Worker registration and non-intrusive install prompt banner.
- `src/features/<domain>/` — Self-contained domain modules (`auth`, `profile`, `groups`, `outings`, `dashboard`) containing Zod schemas, pure permission helpers, server queries, Server Actions, and focused UI components.
- `src/lib/` — Environment validation (`env.ts`), safe error normalization (`errors.ts`), utilities (`utils.ts`), and Supabase SSR helpers (`client.ts`, `server.ts`, `proxy.ts`).
- `src/proxy.ts` — Next.js 16 proxy entry refreshing Supabase sessions and gating protected routes without adding latency to static assets.
- `supabase/migrations/` — Ordered, idempotent-conscious SQL migrations with Row Level Security enabled on every table.

## Security & Authorization Boundaries

- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` is the only Supabase key exposed to the browser and used for all SSR/authenticated user operations.
- `SUPABASE_SECRET_KEY` is strictly server-only, never prefixed with `NEXT_PUBLIC_`, never imported in `src/` client or shared modules, and never used to bypass normal user authorization/RLS.
- All Server Actions validate inputs with Zod before calling Supabase.
- All `UPDATE` mutations chain `.select("id").maybeSingle()` so PostgREST RLS rejections return explicit errors rather than silent empty-row successes.
- Group membership mutations (`create_group_with_owner`, `invite_user_by_email`, `respond_to_group_invitation`, `leave_group`, `update_group_member_role`) execute atomically via `SECURITY DEFINER` PostgreSQL RPCs with explicit `set search_path = public` and revoked `public, anon` execute permissions.
- Membership helper functions (`is_group_member`, `get_group_role`, `is_group_admin`) are scoped strictly to `auth.uid()` with no arbitrary `p_user_id` parameter, preventing membership-oracle probing.
- Invitation emails never enumerate account existence to callers; raw invitation tokens are never persisted at rest (only SHA-256 hex digests).

## Future Module Readiness

### AI Companion (Gemini & NVIDIA Nemotron only)

Phase 1 intentionally excludes AI execution code. Phase 2+ should introduce `src/features/ai/` with:

- A single `AiProviderAdapter` interface implemented for exactly two providers: `gemini` and `nemotron`.
- Server-only execution routes so user-supplied API keys (stored encrypted server-side or in isolated user settings) are never logged or leaked to group peers.
- Provider/model config, connection test action, and strict tool-execution allowlists.
- Configurable personality prompt profiles (playful/sarcastic default with serious/respectful safety mode).

### Multi-Payer Expense Management

`public.outings` intentionally omits `payer_id` and `total_cost`. Future migrations will add:

- `outing_expenses` (multiple expenses per outing, currency code, metadata, payer notes)
- `outing_expense_payers` (supports multiple payers per expense with exact minor-unit amounts)
- `outing_expense_shares` (supports equal, unequal, percentage, and custom participant inclusion via `outing_members`)
- `outing_settlements` (computed balances and payment status)

### Additional Planned Modules

Realtime messaging, destination discovery, maps, polls/voting, checklists, equipment inventory, food planning, trip memories, notifications, weather intelligence, and public community discovery live or can live under `src/features/<module>/` referencing `groups.id` and `outings.id` without modifying Phase 1 tables.

## Phase 6: Smart Outing Intelligence & Media Architecture

### External Intelligence Providers — Commercial & Production Readiness

All external intelligence calls are proxied behind authenticated API routes (`/api/intelligence/*`) returning `Cache-Control: private` so private group destinations and outing locations are never exposed to unauthenticated callers or shared browser caches.

> **Important:** The default zero-key public endpoints below are suitable for **development and non-commercial testing only**. Replace them before commercial public launch via the documented environment variables.

| Capability | Current Dev Provider                                          | Commercial-Use Rules                                                                                 | Limits & SLA                                                                                                | Required Credentials (Prod)                                                                                                                | Expected Operating Cost / Notes                                                                                                     | Must Replace Before Commercial Launch?                                                               |
| ---------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Map tiles  | OpenStreetMap standard tile server (`tile.openstreetmap.org`) | Tile Usage Policy prohibits heavy/commercial app usage without permission                            | Best-effort, no SLA, strict rate/cache rules; clickable `© OpenStreetMap contributors` attribution required | `NEXT_PUBLIC_MAP_TILE_URL` (e.g. MapTiler, Protomaps/PMTiles, Stadia, Geoapify)                                                            | Free tiers typically up to ~100k–150k tiles/mo, then usage-based (~$0.05–$0.20/1k tiles) or self-hosted PMTiles (~storage/CDN only) | **Yes** (switch tile URL; keep Leaflet + OSM attribution)                                            |
| Geocoding  | OSM Nominatim (`nominatim.openstreetmap.org`)                 | Public instance max ~1 req/s, identifying `User-Agent` with real contact required, no autocomplete   | Best-effort, no SLA; `limit=5`, 6 s timeout, 1 hr cache                                                     | `NOMINATIM_USER_AGENT` (or `NOMINATIM_CONTACT`) + `NOMINATIM_BASE_URL` for self-hosted/managed geocoder (Photon, Pelias, Mapbox, Geoapify) | Self-hosted Photon/Nominatim (~small VM) or managed geocoding (~$0.50–$5/1k requests)                                               | **Yes** (at minimum set real `NOMINATIM_USER_AGENT`; replace public instance for scale/autocomplete) |
| Weather    | Open-Meteo (`api.open-meteo.com`)                             | Free tier is **non-commercial only**; CC BY 4.0 attribution + link required                          | Free non-commercial: ~10k/day, 5k/hr, 600/min, up to 16-day horizon; no free SLA                            | `OPEN_METEO_BASE_URL` + commercial API key/host on Open-Meteo paid plan (or alternative licensed provider)                                 | Open-Meteo commercial plans start around ~€29–€99/mo (verify current pricing before launch)                                         | **Yes** (upgrade to commercial Open-Meteo plan or licensed provider)                                 |
| Routing    | OSRM public demo (`router.project-osrm.org`)                  | **Demo/testing only** — no commercial reliance, no live traffic, road closures, or terrain elevation | ~1 req/s best-effort, zero SLA; OSRM + OSM/ODbL attribution required; always labeled as estimates           | `OSRM_BASE_URL` (self-hosted OSRM/Valhalla/GraphHopper or commercial routing API)                                                          | Self-hosted regional OSRM/Valhalla container (~$15–$60/mo) or managed routing API (~$0.50–$5/1k routes)                             | **Yes** (do not rely on public demo in production)                                                   |

### Recommended Media Architecture: Cloudinary vs Supabase Storage

Outsee keeps a strict security boundary between **public CDN media** and **private authenticated files**. No Cloudinary SDK is installed in Phase 6 and no existing files have been migrated, because no public cover/gallery upload flow exists yet.

| Media Type                                   | Storage Provider                             | Access & Delivery                                                                  | Rationale                                                             |
| -------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Public outing cover images (future)          | **Cloudinary** (recommended next)            | Signed server-authorized uploads, public CDN, `f_auto,q_auto`, responsive `srcset` | Automatic WebP/AVIF resizing and low mobile bandwidth                 |
| Public discovery / adventure photos (future) | **Cloudinary**                               | Same as above; DB stores `public_id` + ownership metadata                          | Offloads egress & image optimization from Supabase                    |
| Public community gallery images (future)     | **Cloudinary**                               | Same as above; strict moderation & upload presets                                  | Scales independently of private app data                              |
| Chat attachments & voice messages            | **Supabase Storage** (`chat-media`, private) | RLS folder policies + short-lived signed URLs (`900 s`)                            | Never expose private group media on public CDN URLs                   |
| Expense receipts                             | **Supabase Storage** (`receipts`, private)   | RLS folder policies + short-lived signed URLs                                      | Financial/private records stay strictly behind auth                   |
| Private documents / user-specific files      | **Supabase Storage** (private)               | RLS + signed URLs                                                                  | Strong DB-coupled authorization                                       |
| Profile avatars (current)                    | **Supabase Storage** (`avatars`, 2 MB cap)   | Existing per-user folder policies                                                  | Keep in Supabase for now; no measured bottleneck justifying migration |

**Cloudinary integration plan (when public images are built):**

1. Add server-only `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (never expose API secret to browser code).
2. Add an authenticated server signing route that verifies group/outing ownership before issuing short-lived signed upload parameters scoped to a dedicated public folder/preset.
3. Enforce size/MIME limits and validate returned `public_id`/URLs before saving to Postgres.
4. Keep private chat, voice, and receipt uploads strictly in Supabase Storage.
