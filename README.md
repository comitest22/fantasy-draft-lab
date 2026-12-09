# BLITZ

**BLITZ** (*Boards, Lineups, Insights, Tools, & Zero-suck*) — analyze your ESPN fantasy football draft history, manage in-season lineups and matchups, and build a data-driven strategy across drafts and pools.

## Features

- **Import** ESPN draft exports (`.docx` format)
- **Grade picks** against historical ADP and fantasy points
- **Compare eras** (2015–2021 vs 2022+ by default)
- **Strategy recommendations** backed by SOT research docs
- **Survivor hubs** for winner knockout, loser knockout, and anytime-TD streak
- **Research agent** to refresh strategy library via Cursor SDK

## Quick start

```bash
# Install dependencies
npm install
npm install --prefix server
npm install --prefix client

# Copy env
cp .env.example .env
# Set MONGODB_URI + JWT_SECRET (local Mongo or Atlas)

# Run dev (client :5173, server :3001)
npm run dev
```

Open http://localhost:5173 — create an account at `/login`, then optionally seed disk data with `npm run migrate:seed-user -- you@example.com`.

## Importing drafts

1. Export your ESPN draft to `.docx` (Round / NO. / Player / Team format)
2. Go to **Import** in the app
3. Select season year and upload file
4. Map your fantasy team name and optional final standing
5. Save

## Project structure

```
client/          React + Vite dashboard
server/          Express API, parser, analysis engine
data/
  drafts/        Parsed draft JSON per season
  enrichment/    Fantasy points + ADP CSVs
  league-config.json
docs/sot/        Strategy research + app-internal SOT (`kind: app` files stay off the Research tab)
scripts/
  research/      Cursor SDK research runner
  enrichment/    Enrichment data utilities
```

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start client + server |
| `npm run build` | Production build |
| `npm run type-check` | TypeScript check |
| `npm run test --prefix server` | Parser tests |
| `npm run research:sot -- --topic ppr-10-team-draft-strategy` | Run research agent |
| `npm run enrichment:refresh` | Check enrichment data status |

## Enrichment data

Add rows to `data/enrichment/fantasy-points.csv` and `data/enrichment/adp.csv` for new seasons:

```csv
playerName,season,position,nflTeam,fantasyPoints,gamesPlayed
playerName,season,position,adp,expectedPoints
```

## Accounts

Draft history, My Team, league config, ESPN cookies, and survivor/TD/cheat-sheet picks are **per account** in MongoDB. Enrichment boards and SOT research stay shared on disk.

1. Set `MONGODB_URI` + `JWT_SECRET` in `.env` (see `.env.example`)
2. Sign up at `/login`
3. Seed your existing disk data once:

```bash
npm run migrate:seed-user -- --email you@example.com
```

Details: [`docs/sot/accounts-and-deploy.md`](docs/sot/accounts-and-deploy.md)

## Deployment

Same split as Get Lost:

| Piece | Service | Config |
|-------|---------|--------|
| Frontend | Vercel | [`vercel.json`](vercel.json) — `/api/*` rewrite → Render |
| API | Render | [`render.yaml`](render.yaml) |
| User DB | MongoDB Atlas | `MONGODB_URI` on Render |

Set on Render: `MONGODB_URI`, `JWT_SECRET`, `DATA_DIR` (enrichment files), optional ESPN/PoolGenius secrets.

## League config

Per-account in Mongo after login (seeded from `data/league-config.json` via migrate). Shape:

```json
{
  "leagueSize": 10,
  "scoring": "ppr",
  "goodEraEnd": 2021,
  "badEraStart": 2022,
  "seasons": {
    "2015": {
      "userTeamName": "Your Team Name",
      "finalStanding": 3
    }
  }
}
```

## Research agent

Requires `CURSOR_API_KEY` in `.env`:

```bash
npm run research:sot -- --topic draft-slot-strategy
```

Available topics: `ppr-10-team-draft-strategy`, `positional-scarcity-and-runs`, `historical-bust-rates-by-round`, `draft-slot-strategy`, `in-season-vs-draft-value`
