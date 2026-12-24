# Outsee

A fast, mobile-first social adventure and outing management Progressive Web App built with Next.js App Router, React, TypeScript (strict), Tailwind CSS v4, and Supabase.

## Phase 1 Scope

- Next.js App Router modular architecture (`src/features/*`, Server Components by default)
- Design system with light ("Morning Ridge") and dark ("Campfire Dusk") themes
- Supabase SSR authentication, protected routes (`src/proxy.ts`), and profile management (display name, bio, avatar URL or Supabase Storage upload)
- Groups foundation (`private` and future-ready `public` visibility, roles: `owner`, `admin`, `member`, anti-enumeration invitations, atomic RPCs, safe leave checks)
- Outings foundation (trekking, picnic, camping, road trip, cycling, other; dates, optional destination, edit permissions, status lifecycle, RSVP participation)
- Dashboard populated exclusively from live Supabase queries (no mock stats or placeholder activity)
- Installable PWA foundation (Web App Manifest, generated PNG/SVG icons, security-first Service Worker, `/offline` fallback)

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables (Mumbai `ap-south-1` dev project):
   ```bash
   cp .env.example .env.local
   ```
   Fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and server-only `SUPABASE_SECRET_KEY`. Optionally set `NEXT_PUBLIC_APP_URL`. Never commit `.env.local`.
3. Verify connectivity and schema state safely:
   ```bash
   node scripts/verify-supabase.mjs
   ```
4. Apply SQL migrations to your Supabase **development** project via Supabase CLI (`supabase db push`) or the Supabase SQL Editor (in exact order):
   - `supabase/migrations/20261223000001_initial_schema.sql`
   - `supabase/migrations/20261223000002_rls_and_functions.sql`
   - `supabase/migrations/20261223000003_storage_avatars.sql`
5. Run locally:
   ```bash
   npm run dev
   ```

## Quality Checks

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test
npm run build
```

## Phase 6: Smart Outing Intelligence

Adds two URL-driven tabs inside `/outings/[outingId]`:

- **Map & Travel (`?tab=map`)** — Compact location preview, strictly lazy-loaded Leaflet interactive map (`© OpenStreetMap contributors`), OSM Nominatim place search, device geolocation fallback, multi-stop management (`meeting_point`, `trailhead`, `campsite`, etc.), and OSRM estimated routing (`driving`, `walking`, `cycling`).
- **Weather & Prep (`?tab=weather`)** — Live Open-Meteo current conditions and up to 16-day outing-day forecast (with explicit uncertainty notes and threshold-rule warnings), plus deterministic Preparation Insights that users can edit, dismiss, or explicitly approve into Phase 3 checklists/equipment.

Optional environment overrides in `.env.example` (no API keys required for dev):

- `NEXT_PUBLIC_MAP_TILE_URL`
- `OPEN_METEO_BASE_URL`
- `NOMINATIM_BASE_URL`
- `OSRM_BASE_URL`

> **Provider licensing note:** Open-Meteo's free tier and OSRM's public demo server are for non-commercial development/testing only. Commercial production deployments should switch to paid/self-hosted endpoints via the env vars above.

## Documentation

- [Architecture & Future Module Readiness](docs/architecture.md)
- [Database Schema, Indexes & RLS](docs/database.md)
- [Performance Budgets & Measurement Strategy](docs/performance.md)
- [Implementation Record](docs/implementation-record.md)
