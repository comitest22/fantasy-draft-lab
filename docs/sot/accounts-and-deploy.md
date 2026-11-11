---
title: Accounts and Deploy
source: BLITZ app internals
date: 2026-11-07
confidence: high
kind: app
tags: [app, auth, mongo, vercel, render, deploy]
---

# Accounts and Deploy

App-internal source of truth for BLITZ user accounts (JWT + MongoDB) and the GitHub → Vercel + Render hosting layout (same fashion as Get Lost). Enrichment/SOT files stay on disk; user-owned data lives in Mongo per account.

## Architecture

| Layer | Host | Notes |
|-------|------|--------|
| Frontend | Vercel | `vercel.json` builds `client/`, rewrites `/api/*` to Render |
| API | Render | `render.yaml` → `dontsuckatfantasydrafts-backend` |
| User data | MongoDB Atlas (or local Mongo) | Mongoose models under `server/src/models/` |
| Shared boards | `DATA_DIR` / repo `data/enrichment` + `docs/sot` | Not per-user |

## Auth

- Routes: `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`
- JWT Bearer (`Authorization` header), 30d TTL, `JWT_SECRET`
- Client: `AuthContext`, `/login`, token in `localStorage` (`blitz-auth-token`)
- Gated (RequireAuth): Import, Seasons, season detail, My Team, Draft Strategy, Draft Trends
- Public (enrichment boards): Home search, SOS, Survivor/TD boards, Cheat Sheet board, Insights research pages

## Per-user Mongo collections

| Model | Scope | Replaces |
|-------|--------|----------|
| `User` | account | — |
| `LeagueConfig` | one per user | `data/league-config.json` |
| `Draft` | `{ user, season }` | `data/drafts/{season}.json` |
| `MyTeam` | `{ user, season }` | `data/my-team/{season}.json` |
| `EspnAuth` | one per user | `data/secrets/espn-auth.json` |
| `UserPrefs` | survivor used/picks, TD streak, cheat-sheet checks | browser `localStorage` keys `dsafd-*` |

All draft/team/config/prefs/API routes that mutate personal data use `protect` and filter by `req.user._id`.

## Prefs sync

- Authenticated: `GET/PUT /api/prefs`
- Logged-out: pages may still use `localStorage` for temporary picks
- On first login with empty Mongo prefs, client one-time-migrates existing `dsafd-*` localStorage into the account

## Seed existing disk data

After signup:

```bash
npm run migrate:seed-user -- --email you@example.com
# or: npm run migrate:seed-user -- --username yourname
# --force to re-seed when drafts already exist
# --prefs path/to/prefs.json for optional JSON prefs dump
```

Implementation: `server/src/scripts/seedUserData.ts`.

Does **not** auto-run on every signup.

## Env

See `.env.example`. Required for the API: `MONGODB_URI`, `JWT_SECRET`. Render also needs `DATA_DIR` for enrichment files. Optional ESPN/PoolGenius secrets remain for enrichment jobs and as auth fallbacks.

## Deploy checklist

1. Create Atlas cluster + DB (e.g. `blitz`); allow Render IP / `0.0.0.0/0` on free tier; copy URI → Render `MONGODB_URI`
2. Set Render `JWT_SECRET`, `DATA_DIR`, optional ESPN/PoolGenius keys (`render.yaml` marks secrets `sync: false`)
3. Confirm `GET https://<render-host>/api/health`
4. Vercel project linked to GitHub; keep `vercel.json` rewrite destination equal to the live Render URL
5. CORS allowlist in `server/src/index.ts` includes prod + Vercel preview regex
6. Sign up → `npm run migrate:seed-user` → verify Seasons / My Team / prefs

## Related SOT

- My Team import/API: `docs/sot/my-team.md`
- Surfaces catalog: `docs/sot/enrichment-and-surfaces.md`
- Cheat sheet personal state: `docs/sot/cheat-sheets.md`
