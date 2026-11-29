/**
 * Refresh ESPN injury / roster status into player-status-{season}.csv.
 * Lighter than a full ranks pull — run mid-week or as part of enrichment:weekly
 * so survivor / cheat-sheet injury overlays stay current.
 *
 * Roster pull also stores nflTeam + position + depth-chart starter flags so
 * Survivor pros/cons can flag starter-only D / OL OUT / IR / doubtful.
 *
 *   npm run enrichment:fetch-player-status
 *   npx tsx scripts/enrichment/fetch-player-status.ts --season 2026
 */
import fs from 'fs/promises';
import path from 'path';

const OUT_DIR = path.resolve(__dirname, '../../data/enrichment');
const SEASON_DEFAULT = 2026;
const PAGE = 100;
const FANTASY_PAGES = 20;

/** Same ESPN proTeamId map as server espnLeague / espnOprk. */
const ESPN_TEAM: Record<number, string> = {
  1: 'ATL',
  2: 'BUF',
  3: 'CHI',
  4: 'CIN',
  5: 'CLE',
  6: 'DAL',
  7: 'DEN',
  8: 'DET',
  9: 'GB',
  10: 'TEN',
  11: 'IND',
  12: 'KC',
  13: 'LV',
  14: 'LA',
  15: 'MIA',
  16: 'MIN',
  17: 'NE',
  18: 'NO',
  19: 'NYG',
  20: 'NYJ',
  21: 'PHI',
  22: 'ARI',
  23: 'PIT',
  24: 'LAC',
  25: 'SF',
  26: 'SEA',
  27: 'TB',
  28: 'WAS',
  29: 'CAR',
  30: 'JAX',
  33: 'BAL',
  34: 'HOU',
};

const ESPN_TEAM_IDS = Object.keys(ESPN_TEAM).map(Number);

const DEF_POS = new Set([
  'DE',
  'DT',
  'NT',
  'DL',
  'EDGE',
  'LB',
  'ILB',
  'MLB',
  'OLB',
  'CB',
  'S',
  'FS',
  'SS',
  'DB',
  'NB',
]);

const OL_POS = new Set(['OT', 'OG', 'G', 'C', 'OL', 'T']);

/** Depth-chart slots we treat as D / OL starters for Survivor notes. */
const STARTER_SLOTS = new Set([
  'lde',
  'rde',
  'nt',
  'wlb',
  'slb',
  'lilb',
  'rilb',
  'lcb',
  'rcb',
  'nb',
  'ss',
  'fs',
  'lt',
  'lg',
  'c',
  'rg',
  'rt',
]);

type EspnPlayer = {
  id?: number;
  fullName?: string;
  injuryStatus?: string;
  player?: EspnPlayer;
};

type StatusRow = {
  playerName: string;
  status: string;
  nflTeam?: string;
  position?: string;
  /** Depth-chart #1 at a D / OL slot (Survivor injury notes only for starters). */
  starter?: boolean;
};

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function csvEscape(value: string | undefined): string {
  const s = value ?? '';
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Map ESPN roster injury wording onto the same tokens injurySeverity understands. */
export function normalizeInjuryStatus(raw: string): string {
  const s = raw.trim();
  if (!s) return s;
  const key = s.toUpperCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (key === 'INJURED RESERVE' || key === 'INJURY RESERVE' || key === 'IR') return 'INJURY_RESERVE';
  if (key === 'OUT') return 'OUT';
  if (key === 'DOUBTFUL') return 'DOUBTFUL';
  if (key === 'QUESTIONABLE') return 'QUESTIONABLE';
  if (key === 'ACTIVE') return 'ACTIVE';
  if (key.startsWith('RESERVE/')) return key.replace(/\s+/g, '');
  return s;
}

function unwrapPlayer(raw: EspnPlayer): EspnPlayer {
  return raw.player ?? raw;
}

function keepUnitMeta(position?: string, unit?: string): boolean {
  const pos = (position ?? '').toUpperCase();
  if (DEF_POS.has(pos) || OL_POS.has(pos)) return true;
  return unit === 'defense' || unit === 'offense' || unit === 'injuredReserveOrOut';
}

async function fetchFantasyPage(season: number, offset: number): Promise<EspnPlayer[]> {
  const url =
    `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/players` +
    `?scoringPeriodId=0&view=kona_player_info&X-Fantasy-Filter=` +
    encodeURIComponent(
      JSON.stringify({
        players: {
          filterStatus: { value: ['FREEAGENT', 'WAIVERS', 'ONTEAM'] },
          limit: PAGE,
          offset,
          sortPercOwned: { sortPriority: 1, sortAsc: false },
        },
      }),
    );
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'fantasy-draft-lab',
      'X-Fantasy-Source': 'kona',
    },
  });
  if (!res.ok) throw new Error(`ESPN players ${res.status}`);
  const body = (await res.json()) as EspnPlayer[] | { players?: EspnPlayer[] };
  return Array.isArray(body) ? body : (body.players ?? []);
}

async function fetchTeamRosterStatuses(
  teamId: number,
): Promise<Array<{ playerName: string; status: string; position?: string; unit?: string }>> {
  const url = `https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/teams/${teamId}/roster`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'fantasy-draft-lab' },
  });
  if (!res.ok) throw new Error(`ESPN roster ${teamId}: ${res.status}`);
  const body = (await res.json()) as {
    athletes?: Array<{
      position?: string;
      items?: Array<{
        displayName?: string;
        fullName?: string;
        position?: { abbreviation?: string; displayName?: string };
        injuries?: Array<{ status?: string }>;
        status?: { type?: string; name?: string };
      }>;
    }>;
  };
  const out: Array<{ playerName: string; status: string; position?: string; unit?: string }> = [];
  for (const group of body.athletes ?? []) {
    const unit = String(group.position ?? '').trim();
    for (const p of group.items ?? []) {
      const playerName = (p.displayName ?? p.fullName ?? '').trim();
      if (!playerName) continue;
      const injury = normalizeInjuryStatus(p.injuries?.[0]?.status ?? '');
      const statusType = normalizeInjuryStatus(p.status?.type ?? p.status?.name ?? '');
      const status = injury || statusType || 'ACTIVE';
      const position = (p.position?.abbreviation ?? p.position?.displayName ?? '').trim() || undefined;
      out.push({ playerName, status, position, unit });
    }
  }
  return out;
}

async function fetchTeamStarterNames(teamId: number): Promise<Set<string>> {
  const url = `https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/teams/${teamId}/depthcharts`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'fantasy-draft-lab' },
  });
  if (!res.ok) throw new Error(`ESPN depthcharts ${teamId}: ${res.status}`);
  const body = (await res.json()) as {
    depthchart?: Array<{
      positions?: Record<string, { athletes?: Array<{ displayName?: string; fullName?: string }> }>;
    }>;
  };
  const starters = new Set<string>();
  for (const chart of body.depthchart ?? []) {
    for (const [slot, data] of Object.entries(chart.positions ?? {})) {
      if (!STARTER_SLOTS.has(slot.toLowerCase())) continue;
      const top = data.athletes?.[0];
      const name = (top?.displayName ?? top?.fullName ?? '').trim();
      if (name) starters.add(name);
    }
  }
  return starters;
}

export async function run(season = SEASON_DEFAULT): Promise<void> {
  const statuses = new Map<string, StatusRow>();

  console.log(`Fetching ESPN fantasy injuryStatus (${season})…`);
  for (let offset = 0; offset < FANTASY_PAGES * PAGE; offset += PAGE) {
    const page = await fetchFantasyPage(season, offset);
    if (page.length === 0) break;
    for (const raw of page) {
      const player = unwrapPlayer(raw);
      const playerName = (player.fullName ?? '').trim();
      const status = normalizeInjuryStatus(player.injuryStatus ?? '');
      if (playerName && status) statuses.set(playerName, { playerName, status });
    }
    if (page.length < PAGE) break;
  }
  console.log(`  fantasy statuses: ${statuses.size}`);

  console.log('Overlaying live NFL team roster injuries (+ D/OL team/pos + depth starters)…');
  let rosterHits = 0;
  const starterNames = new Set<string>();
  for (const teamId of ESPN_TEAM_IDS) {
    const nflTeam = ESPN_TEAM[teamId];
    try {
      const [roster, starters] = await Promise.all([
        fetchTeamRosterStatuses(teamId),
        fetchTeamStarterNames(teamId).catch((err) => {
          console.warn(`  depthcharts ${teamId} skipped: ${(err as Error).message}`);
          return new Set<string>();
        }),
      ]);
      for (const name of starters) starterNames.add(name);
      for (const row of roster) {
        const prev = statuses.get(row.playerName);
        const isStarter = starters.has(row.playerName);
        const next: StatusRow = {
          playerName: row.playerName,
          status: row.status,
          nflTeam,
          position: row.position,
          starter: isStarter || undefined,
        };
        if (!prev) {
          statuses.set(row.playerName, next);
          if (!/^active$/i.test(row.status)) rosterHits += 1;
          continue;
        }
        const preferRoster = !/^active$/i.test(row.status) && row.status !== prev.status;
        const merged: StatusRow = {
          playerName: row.playerName,
          status: preferRoster ? row.status : prev.status,
          nflTeam: prev.nflTeam ?? nflTeam,
          position: prev.position ?? row.position,
          starter: isStarter || prev.starter,
        };
        if (keepUnitMeta(row.position, row.unit)) {
          merged.nflTeam = nflTeam;
          merged.position = row.position ?? merged.position;
        }
        statuses.set(row.playerName, merged);
        if (preferRoster) rosterHits += 1;
      }
    } catch (err) {
      console.warn(`  roster ${teamId} skipped: ${(err as Error).message}`);
    }
  }
  console.log(`  roster non-active overlays: ${rosterHits}; depth starters: ${starterNames.size}`);

  const byKey = new Map<string, StatusRow>();
  for (const row of statuses.values()) {
    const key = normalizeName(row.playerName);
    if (!key) continue;
    const prev = byKey.get(key);
    if (
      !prev ||
      (!/^active$/i.test(row.status) && /^active$/i.test(prev.status)) ||
      ((row.nflTeam || row.position) && !prev.nflTeam && !prev.position)
    ) {
      byKey.set(key, {
        ...prev,
        ...row,
        playerName: prev?.playerName || row.playerName,
        status: !prev
          ? row.status
          : !/^active$/i.test(row.status) && /^active$/i.test(prev.status)
            ? row.status
            : prev.status,
        nflTeam: row.nflTeam ?? prev?.nflTeam,
        position: row.position ?? prev?.position,
        starter: row.starter || prev?.starter || starterNames.has(row.playerName) || undefined,
      });
    } else if (prev && (row.starter || starterNames.has(row.playerName))) {
      prev.starter = true;
    }
  }

  const starterKeys = new Set([...starterNames].map(normalizeName));
  for (const row of byKey.values()) {
    if (starterKeys.has(normalizeName(row.playerName))) row.starter = true;
  }

  const rows = [...byKey.values()].sort((a, b) => a.playerName.localeCompare(b.playerName));
  const outPath = path.join(OUT_DIR, `player-status-${season}.csv`);
  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.writeFile(
    outPath,
    `playerName,status,nflTeam,position,starter\n${rows
      .map(
        (r) =>
          `${csvEscape(r.playerName)},${csvEscape(r.status)},${csvEscape(r.nflTeam)},${csvEscape(r.position)},${r.starter ? '1' : ''}`,
      )
      .join('\n')}\n`,
    'utf-8',
  );
  const flagged = rows.filter((r) => !/^active$/i.test(r.status));
  const defStarterOut = rows.filter(
    (r) =>
      r.starter &&
      r.position &&
      DEF_POS.has(r.position.toUpperCase()) &&
      !/^active$/i.test(r.status),
  );
  const olStarterOut = rows.filter(
    (r) =>
      r.starter &&
      r.position &&
      OL_POS.has(r.position.toUpperCase()) &&
      !/^active$/i.test(r.status),
  );
  console.log(
    `Player status: ${flagged.length} non-active of ${rows.length} (starter holes: ${defStarterOut.length} D, ${olStarterOut.length} OL) → ${outPath}`,
  );
}

const invokedDirectly = /fetch-player-status/.test((process.argv[1] ?? '').replace(/\\/g, '/'));
if (invokedDirectly) {
  const arg = process.argv.find((a) => a.startsWith('--season='));
  const seasonArg = arg
    ? parseInt(arg.split('=')[1], 10)
    : process.argv.includes('--season')
      ? parseInt(process.argv[process.argv.indexOf('--season') + 1], 10)
      : SEASON_DEFAULT;
  run(Number.isFinite(seasonArg) ? seasonArg : SEASON_DEFAULT).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
