/**
 * Pull the NFL regular-season schedule (kickoff + status) and opponent
 * strength stats for the prior year and the current through-week season.
 *
 *   npx tsx scripts/enrichment/fetch-sos-schedule.ts
 *   npm run enrichment:fetch-sos-schedule
 */
import fs from 'fs/promises';
import path from 'path';

const OUT_DIR = path.resolve(__dirname, '../../data/enrichment');
const SEASON = 2026;
const PRIOR_SEASON = 2025;
const WEEKS = 18;

const TEAM_ALIASES: Record<string, string> = {
  LAR: 'LA',
  STL: 'LA',
  JAC: 'JAX',
  WSH: 'WAS',
  GBP: 'GB',
  GNB: 'GB',
  SFO: 'SF',
  TAM: 'TB',
  NWE: 'NE',
  NOR: 'NO',
  KAN: 'KC',
  LVR: 'LV',
  OAK: 'LV',
  ARZ: 'ARI',
};

export type GameStatus = 'SCHEDULED' | 'IN_PROGRESS' | 'FINAL';

export type ScheduleRow = {
  team: string;
  week: number;
  opponent: string;
  home: 0 | 1;
  kickoff?: string;
  status?: GameStatus;
  teamScore?: number;
  oppScore?: number;
};

type DefStats = { team: string; pa: number; oppPass: number; oppRush: number };
type OffStats = { team: string; pointsFor: number };

function canon(team: string): string {
  const key = team.toUpperCase().replace(/[^A-Z]/g, '');
  return TEAM_ALIASES[key] ?? key;
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

function rankDesc(rows: Array<{ team: string; value: number }>): Map<string, number> {
  const sorted = [...rows].sort((a, b) => b.value - a.value || a.team.localeCompare(b.team));
  const out = new Map<string, number>();
  sorted.forEach((row, i) => out.set(row.team, i + 1));
  return out;
}

function rankAsc(rows: Array<{ team: string; value: number }>): Map<string, number> {
  const sorted = [...rows].sort((a, b) => a.value - b.value || a.team.localeCompare(b.team));
  const out = new Map<string, number>();
  sorted.forEach((row, i) => out.set(row.team, i + 1));
  return out;
}

function gameStatus(name?: string, completed?: boolean): GameStatus {
  if (completed || /final/i.test(name ?? '')) return 'FINAL';
  if (/progress|halftime|end_period|delayed|end of/i.test(name ?? '')) return 'IN_PROGRESS';
  return 'SCHEDULED';
}

export function seasonStateFromGames(games: ScheduleRow[]): {
  completedWeeks: number;
  currentWeek: number;
} {
  let completedWeeks = 0;
  let currentWeek = 1;
  for (let week = 1; week <= WEEKS; week++) {
    const homeGames = games.filter((g) => g.week === week && g.opponent !== 'BYE' && g.home === 1);
    if (homeGames.length === 0) continue;
    const allFinal = homeGames.every((g) => g.status === 'FINAL');
    const anyStarted = homeGames.some((g) => g.status === 'FINAL' || g.status === 'IN_PROGRESS');
    if (allFinal) {
      completedWeeks = week;
      currentWeek = Math.min(WEEKS, week + 1);
    } else if (anyStarted) {
      currentWeek = week;
      break;
    } else {
      currentWeek = week;
      break;
    }
  }
  return { completedWeeks, currentWeek };
}

async function fetchSchedule(season: number): Promise<ScheduleRow[]> {
  const games: ScheduleRow[] = [];
  for (let week = 1; week <= WEEKS; week++) {
    const url = `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&week=${week}&dates=${season}`;
    const data = (await getJson(url)) as {
      events?: Array<{
        date?: string;
        status?: { type?: { name?: string; completed?: boolean } };
        competitions?: Array<{
          date?: string;
          status?: { type?: { name?: string; completed?: boolean } };
          competitors?: Array<{
            homeAway?: string;
            score?: string;
            team?: { abbreviation?: string };
          }>;
        }>;
      }>;
    };
    for (const event of data.events ?? []) {
      const comp = event.competitions?.[0];
      const comps = comp?.competitors ?? [];
      const home = comps.find((c) => c.homeAway === 'home');
      const away = comps.find((c) => c.homeAway === 'away');
      const homeAbbr = home?.team?.abbreviation;
      const awayAbbr = away?.team?.abbreviation;
      if (!homeAbbr || !awayAbbr) continue;
      const h = canon(homeAbbr);
      const a = canon(awayAbbr);
      const status = gameStatus(
        comp?.status?.type?.name ?? event.status?.type?.name,
        comp?.status?.type?.completed ?? event.status?.type?.completed
      );
      const kickoff = comp?.date ?? event.date;
      const homeScore = home?.score != null && home.score !== '' ? Number(home.score) : undefined;
      const awayScore = away?.score != null && away.score !== '' ? Number(away.score) : undefined;
      games.push({
        team: h,
        week,
        opponent: a,
        home: 1,
        kickoff,
        status,
        teamScore: Number.isFinite(homeScore) ? homeScore : undefined,
        oppScore: Number.isFinite(awayScore) ? awayScore : undefined,
      });
      games.push({
        team: a,
        week,
        opponent: h,
        home: 0,
        kickoff,
        status,
        teamScore: Number.isFinite(awayScore) ? awayScore : undefined,
        oppScore: Number.isFinite(homeScore) ? homeScore : undefined,
      });
    }
  }
  return games;
}

async function fetchSeasonStats(season: number): Promise<{ defense: DefStats[]; offense: OffStats[] }> {
  const standings = (await getJson(
    `https://site.api.espn.com/apis/v2/sports/football/nfl/standings?season=${season}`
  )) as {
    children?: Array<{
      standings?: {
        entries?: Array<{
          team?: { abbreviation?: string };
          stats?: Array<{ name?: string; value?: number }>;
        }>;
      };
    }>;
  };
  const pa = new Map<string, number>();
  const pf = new Map<string, number>();
  for (const conf of standings.children ?? []) {
    for (const entry of conf.standings?.entries ?? []) {
      const team = entry.team?.abbreviation;
      if (!team) continue;
      const key = canon(team);
      const against = entry.stats?.find((s) => s.name === 'pointsAgainst')?.value;
      const scored = entry.stats?.find((s) => s.name === 'pointsFor')?.value;
      if (against != null) pa.set(key, against);
      if (scored != null) pf.set(key, scored);
    }
  }

  const pass = new Map<string, number>();
  const rush = new Map<string, number>();
  try {
    const byteam = (await getJson(
      `https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/statistics/byteam?region=us&lang=en&contentorigin=espn&limit=32&season=${season}&seasontype=2`
    )) as {
      teams?: Array<{
        team?: { abbreviation?: string };
        categories?: Array<{ name?: string; splitId?: string; values?: number[] }>;
      }>;
    };
    for (const row of byteam.teams ?? []) {
      const team = row.team?.abbreviation;
      if (!team) continue;
      const key = canon(team);
      const oppPass = row.categories?.find((c) => c.name === 'passing' && c.splitId === '900');
      const oppRush = row.categories?.find((c) => c.name === 'rushing' && c.splitId === '900');
      // Opponent passing: values[0] is gross yards (inflated); values[7] is net
      // passing yards (matches nflverse / site “pass yds allowed”). Prefer net.
      const passYds =
        oppPass?.values?.[7] != null && Number.isFinite(oppPass.values[7])
          ? oppPass.values[7]
          : oppPass?.values?.[0];
      if (passYds != null) pass.set(key, passYds);
      if (oppRush?.values?.[0] != null) rush.set(key, oppRush.values[0]);
    }
  } catch (err) {
    console.warn(`  byteam stats ${season} unavailable: ${(err as Error).message}`);
  }

  const teams = [...new Set([...pa.keys(), ...pf.keys(), ...pass.keys(), ...rush.keys()])].sort();
  return {
    defense: teams
      .filter((team) => pa.has(team) || pass.has(team) || rush.has(team))
      .map((team) => ({
        team,
        pa: pa.get(team) ?? pass.get(team) ?? 0,
        oppPass: pass.get(team) ?? pa.get(team) ?? 0,
        oppRush: rush.get(team) ?? pa.get(team) ?? 0,
      })),
    offense: teams
      .filter((team) => pf.has(team))
      .map((team) => ({
        team,
        pointsFor: pf.get(team) ?? 0,
      })),
  };
}

function defenseRanksCsv(defense: DefStats[]): string {
  const overall = rankDesc(defense.map((d) => ({ team: d.team, value: d.pa })));
  const qb = rankDesc(defense.map((d) => ({ team: d.team, value: d.oppPass })));
  const rb = rankDesc(defense.map((d) => ({ team: d.team, value: d.oppRush })));
  const teams = [...new Set(defense.map((d) => d.team))].sort();
  return [
    'team,overall,qb,rb,wr,te',
    ...teams.map((team) => {
      const o = overall.get(team) ?? 16;
      const q = qb.get(team) ?? o;
      const r = rb.get(team) ?? o;
      return `${team},${o},${q},${r},${q},${q}`;
    }),
  ].join('\n');
}

function offenseRanksCsv(offense: OffStats[]): string {
  const scored = rankAsc(offense.map((o) => ({ team: o.team, value: o.pointsFor })));
  return [
    'team,overall',
    ...offense
      .map((o) => o.team)
      .sort()
      .map((team) => `${team},${scored.get(team) ?? 16}`),
  ].join('\n');
}

async function writeSeasonStats(season: number, stats: { defense: DefStats[]; offense: OffStats[] }): Promise<void> {
  const defStats = [
    'team,pa,oppPass,oppRush',
    ...stats.defense.map((d) => `${d.team},${d.pa},${d.oppPass},${d.oppRush}`),
  ].join('\n');
  const offStats = ['team,pointsFor', ...stats.offense.map((o) => `${o.team},${o.pointsFor}`)].join('\n');
  await fs.writeFile(path.join(OUT_DIR, `defense-stats-${season}.csv`), `${defStats}\n`, 'utf-8');
  await fs.writeFile(path.join(OUT_DIR, `offense-stats-${season}.csv`), `${offStats}\n`, 'utf-8');
  await fs.writeFile(path.join(OUT_DIR, `defense-ranks-${season}.csv`), `${defenseRanksCsv(stats.defense)}\n`, 'utf-8');
  await fs.writeFile(path.join(OUT_DIR, `offense-ranks-${season}.csv`), `${offenseRanksCsv(stats.offense)}\n`, 'utf-8');
}

type ByteamCatMeta = { name?: string; names?: string[] };
type ByteamRow = {
  team?: { abbreviation?: string; displayName?: string; location?: string; name?: string };
  categories?: Array<{ name?: string; splitId?: string; values?: number[] }>;
};

function byteamStat(
  row: ByteamRow,
  meta: ByteamCatMeta[],
  catName: string,
  splitId: string,
  statName: string
): number | undefined {
  const names = meta.find((c) => c.name === catName)?.names ?? [];
  const idx = names.indexOf(statName);
  if (idx < 0) return undefined;
  const values = row.categories?.find((c) => c.name === catName && c.splitId === splitId)?.values;
  const v = values?.[idx];
  return v != null && Number.isFinite(v) ? v : undefined;
}

export type TaleOfTheTapeWindowId = 'season' | 'last3' | 'last5';

export type TaleOfTheTapeTeam = {
  team: string;
  teamName: string;
  record: string;
  games?: number;
  totalOffenseRank: number;
  totalDefenseRank: number;
  rushOffenseRank: number;
  rushDefenseRank: number;
  passOffenseRank: number;
  passDefenseRank: number;
  pointsScored: number;
  pointsAllowed: number;
  turnoverMargin: number;
};

type TapeRaw = {
  team: string;
  teamName: string;
  record: string;
  games: number;
  totalOff: number;
  totalDef: number;
  rushOff: number;
  rushDef: number;
  passOff: number;
  passDef: number;
  pointsScored: number;
  pointsAllowed: number;
  turnoverMargin: number;
};

type GameBoxRow = {
  week: number;
  eventId: string;
  team: string;
  pointsFor: number;
  pointsAgainst: number;
  totalYards: number;
  rushYards: number;
  passYards: number;
  giveaways: number;
  takeaways: number;
  won: boolean;
  tied: boolean;
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function rankTapeTeams(raw: TapeRaw[]): Record<string, TaleOfTheTapeTeam> {
  const totalOffenseRank = rankDesc(raw.map((r) => ({ team: r.team, value: r.totalOff })));
  const totalDefenseRank = rankAsc(raw.map((r) => ({ team: r.team, value: r.totalDef })));
  const rushOffenseRank = rankDesc(raw.map((r) => ({ team: r.team, value: r.rushOff })));
  const rushDefenseRank = rankAsc(raw.map((r) => ({ team: r.team, value: r.rushDef })));
  const passOffenseRank = rankDesc(raw.map((r) => ({ team: r.team, value: r.passOff })));
  const passDefenseRank = rankAsc(raw.map((r) => ({ team: r.team, value: r.passDef })));
  const teams: Record<string, TaleOfTheTapeTeam> = {};
  for (const r of raw) {
    teams[r.team] = {
      team: r.team,
      teamName: r.teamName,
      record: r.record,
      games: r.games,
      totalOffenseRank: totalOffenseRank.get(r.team) ?? 16,
      totalDefenseRank: totalDefenseRank.get(r.team) ?? 16,
      rushOffenseRank: rushOffenseRank.get(r.team) ?? 16,
      rushDefenseRank: rushDefenseRank.get(r.team) ?? 16,
      passOffenseRank: passOffenseRank.get(r.team) ?? 16,
      passDefenseRank: passDefenseRank.get(r.team) ?? 16,
      pointsScored: r.pointsScored,
      pointsAllowed: r.pointsAllowed,
      turnoverMargin: r.turnoverMargin,
    };
  }
  return teams;
}

function boxStat(
  stats: Array<{ name?: string; value?: number | string; displayValue?: string }> | undefined,
  name: string
): number | undefined {
  const s = stats?.find((row) => row.name === name);
  if (!s) return undefined;
  if (typeof s.value === 'number' && Number.isFinite(s.value)) return s.value;
  const fromDisplay = Number.parseFloat(String(s.displayValue ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(fromDisplay) ? fromDisplay : undefined;
}

async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  const n = Math.max(1, Math.min(concurrency, items.length || 1));
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}

async function fetchFinalEventIds(season: number): Promise<Array<{ week: number; eventId: string }>> {
  const out: Array<{ week: number; eventId: string }> = [];
  for (let week = 1; week <= WEEKS; week++) {
    const data = (await getJson(
      `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&week=${week}&dates=${season}`
    )) as {
      events?: Array<{
        id?: string | number;
        competitions?: Array<{ status?: { type?: { completed?: boolean; name?: string } } }>;
        status?: { type?: { completed?: boolean; name?: string } };
      }>;
    };
    for (const event of data.events ?? []) {
      const status = gameStatus(
        event.competitions?.[0]?.status?.type?.name ?? event.status?.type?.name,
        event.competitions?.[0]?.status?.type?.completed ?? event.status?.type?.completed
      );
      if (status !== 'FINAL' || event.id == null) continue;
      out.push({ week, eventId: String(event.id) });
    }
  }
  return out;
}

async function fetchGameBoxRows(
  season: number
): Promise<{ byTeam: Map<string, GameBoxRow[]>; byEvent: Map<string, GameBoxRow[]>; errors: number }> {
  const events = await fetchFinalEventIds(season);
  let errors = 0;
  const rows = await mapPool(events, 6, async ({ week, eventId }) => {
    try {
      const summary = (await getJson(
        `https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${eventId}`
      )) as {
        boxscore?: {
          teams?: Array<{
            team?: { abbreviation?: string };
            statistics?: Array<{ name?: string; value?: number | string; displayValue?: string }>;
          }>;
        };
        header?: {
          competitions?: Array<{
            competitors?: Array<{
              team?: { abbreviation?: string };
              score?: string;
              winner?: boolean;
              homeAway?: string;
            }>;
          }>;
        };
      };
      const comps = summary.header?.competitions?.[0]?.competitors ?? [];
      if (comps.length < 2) return [] as GameBoxRow[];
      const boxTeams = summary.boxscore?.teams ?? [];
      const out: GameBoxRow[] = [];
      for (const me of comps) {
        const abbr = me.team?.abbreviation;
        if (!abbr) continue;
        const team = canon(abbr);
        const opp = comps.find((c) => c.team?.abbreviation && canon(c.team.abbreviation) !== team);
        if (!opp?.team?.abbreviation) continue;
        const myBox = boxTeams.find((t) => t.team?.abbreviation && canon(t.team.abbreviation) === team);
        const oppBox = boxTeams.find(
          (t) => t.team?.abbreviation && canon(t.team.abbreviation) === canon(opp.team!.abbreviation!)
        );
        const pf = Number(me.score);
        const pa = Number(opp.score);
        if (!Number.isFinite(pf) || !Number.isFinite(pa)) continue;
        const totalYards = boxStat(myBox?.statistics, 'totalYards');
        const rushYards = boxStat(myBox?.statistics, 'rushingYards');
        const passYards = boxStat(myBox?.statistics, 'netPassingYards');
        const giveaways = boxStat(myBox?.statistics, 'turnovers');
        const takeaways = boxStat(oppBox?.statistics, 'turnovers');
        if (
          totalYards == null ||
          rushYards == null ||
          passYards == null ||
          giveaways == null ||
          takeaways == null
        ) {
          continue;
        }
        out.push({
          week,
          eventId,
          team,
          pointsFor: pf,
          pointsAgainst: pa,
          totalYards,
          rushYards,
          passYards,
          giveaways,
          takeaways,
          won: Boolean(me.winner) || pf > pa,
          tied: pf === pa,
        });
      }
      return out;
    } catch {
      errors += 1;
      return [] as GameBoxRow[];
    }
  });

  const byTeam = new Map<string, GameBoxRow[]>();
  const byEvent = new Map<string, GameBoxRow[]>();
  for (const batch of rows) {
    for (const row of batch) {
      const list = byTeam.get(row.team) ?? [];
      list.push(row);
      byTeam.set(row.team, list);
      const eventList = byEvent.get(row.eventId) ?? [];
      eventList.push(row);
      byEvent.set(row.eventId, eventList);
    }
  }
  for (const list of byTeam.values()) {
    list.sort((a, b) => a.week - b.week || a.eventId.localeCompare(b.eventId));
  }
  return { byTeam, byEvent, errors };
}

function windowFromGames(
  byTeam: Map<string, GameBoxRow[]>,
  byEvent: Map<string, GameBoxRow[]>,
  nameByTeam: Map<string, string>,
  lastN: number
): Record<string, TaleOfTheTapeTeam> {
  const raw: TapeRaw[] = [];
  for (const [team, games] of byTeam) {
    if (games.length === 0) continue;
    const slice = games.slice(-lastN);
    const n = slice.length;
    if (n === 0) continue;
    let wins = 0;
    let losses = 0;
    let ties = 0;
    let totalOff = 0;
    let totalDef = 0;
    let rushOff = 0;
    let rushDef = 0;
    let passOff = 0;
    let passDef = 0;
    let pointsScored = 0;
    let pointsAllowed = 0;
    let turnoverMargin = 0;
    let defOk = 0;
    for (const g of slice) {
      const opp = (byEvent.get(g.eventId) ?? []).find((o) => o.team !== team);
      if (!opp) continue;
      totalOff += g.totalYards;
      rushOff += g.rushYards;
      passOff += g.passYards;
      totalDef += opp.totalYards;
      rushDef += opp.rushYards;
      passDef += opp.passYards;
      pointsScored += g.pointsFor;
      pointsAllowed += g.pointsAgainst;
      turnoverMargin += g.takeaways - g.giveaways;
      defOk += 1;
      if (g.tied) ties += 1;
      else if (g.won) wins += 1;
      else losses += 1;
    }
    if (defOk !== n) continue;
    raw.push({
      team,
      teamName: nameByTeam.get(team) || team,
      record: ties > 0 ? `${wins}-${losses}-${ties}` : `${wins}-${losses}`,
      games: n,
      totalOff: totalOff / n,
      totalDef: totalDef / n,
      rushOff: rushOff / n,
      rushDef: rushDef / n,
      passOff: passOff / n,
      passDef: passDef / n,
      pointsScored: round1(pointsScored / n),
      pointsAllowed: round1(pointsAllowed / n),
      turnoverMargin: Math.round(turnoverMargin),
    });
  }
  return raw.length >= 16 ? rankTapeTeams(raw) : {};
}

/** Broadcast-style team comparison stats (no Explosives) from ESPN byteam + recent boxscores. */
async function writeTaleOfTheTape(season: number): Promise<number> {
  const standings = (await getJson(
    `https://site.api.espn.com/apis/v2/sports/football/nfl/standings?season=${season}`
  )) as {
    children?: Array<{
      standings?: {
        entries?: Array<{
          team?: { abbreviation?: string; displayName?: string };
          stats?: Array<{ name?: string; value?: number; displayValue?: string }>;
        }>;
      };
    }>;
  };
  const recordByTeam = new Map<string, string>();
  const nameByTeam = new Map<string, string>();
  for (const conf of standings.children ?? []) {
    for (const entry of conf.standings?.entries ?? []) {
      const abbr = entry.team?.abbreviation;
      if (!abbr) continue;
      const key = canon(abbr);
      if (entry.team?.displayName) nameByTeam.set(key, entry.team.displayName);
      const wins = entry.stats?.find((s) => s.name === 'wins')?.value;
      const losses = entry.stats?.find((s) => s.name === 'losses')?.value;
      const ties = entry.stats?.find((s) => s.name === 'ties')?.value ?? 0;
      if (wins != null && losses != null) {
        recordByTeam.set(key, ties > 0 ? `${wins}-${losses}-${ties}` : `${wins}-${losses}`);
      }
    }
  }

  const byteam = (await getJson(
    `https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/statistics/byteam?region=us&lang=en&contentorigin=espn&limit=32&season=${season}&seasontype=2`
  )) as { categories?: ByteamCatMeta[]; teams?: ByteamRow[] };
  const meta = byteam.categories ?? [];
  const seasonRaw: TapeRaw[] = [];

  for (const row of byteam.teams ?? []) {
    const abbr = row.team?.abbreviation;
    if (!abbr) continue;
    const team = canon(abbr);
    const totalOff = byteamStat(row, meta, 'passing', '0', 'totalYards');
    const totalDef = byteamStat(row, meta, 'passing', '900', 'totalYards');
    const rushOff =
      byteamStat(row, meta, 'rushing', '0', 'rushingYardsPerGame') ??
      byteamStat(row, meta, 'rushing', '0', 'rushingYards');
    const rushDef =
      byteamStat(row, meta, 'rushing', '900', 'rushingYardsPerGame') ??
      byteamStat(row, meta, 'rushing', '900', 'rushingYards');
    const passOff =
      byteamStat(row, meta, 'passing', '0', 'netPassingYardsPerGame') ??
      byteamStat(row, meta, 'passing', '0', 'netPassingYards');
    // Prefer net pass yards allowed (index of netPassingYards) over inflated gross.
    const passDef =
      byteamStat(row, meta, 'passing', '900', 'netPassingYards') ??
      byteamStat(row, meta, 'passing', '900', 'netPassingYardsPerGame');
    const pointsScored = byteamStat(row, meta, 'passing', '0', 'totalPointsPerGame');
    const pointsAllowed = byteamStat(row, meta, 'passing', '900', 'totalPointsPerGame');
    const turnoverMargin = byteamStat(row, meta, 'miscellaneous', '0', 'turnOverDifferential');
    if (
      totalOff == null ||
      totalDef == null ||
      rushOff == null ||
      rushDef == null ||
      passOff == null ||
      passDef == null ||
      pointsScored == null ||
      pointsAllowed == null ||
      turnoverMargin == null
    ) {
      continue;
    }
    const teamName =
      nameByTeam.get(team) ||
      row.team?.displayName ||
      [row.team?.location, row.team?.name].filter(Boolean).join(' ') ||
      team;
    seasonRaw.push({
      team,
      teamName,
      record: recordByTeam.get(team) || '—',
      games: 0,
      totalOff,
      totalDef,
      rushOff,
      rushDef,
      passOff,
      passDef,
      pointsScored: round1(pointsScored),
      pointsAllowed: round1(pointsAllowed),
      turnoverMargin: Math.round(turnoverMargin),
    });
  }

  if (seasonRaw.length < 16) {
    console.warn(`  tale-of-the-tape ${season}: only ${seasonRaw.length} teams — skipped`);
    return 0;
  }

  const teams = rankTapeTeams(seasonRaw);
  for (const [team, row] of Object.entries(teams)) {
    if (!nameByTeam.has(team) && row.teamName) nameByTeam.set(team, row.teamName);
  }

  let last3: Record<string, TaleOfTheTapeTeam> = {};
  let last5: Record<string, TaleOfTheTapeTeam> = {};
  try {
    const { byTeam, byEvent, errors } = await fetchGameBoxRows(season);
    last3 = windowFromGames(byTeam, byEvent, nameByTeam, 3);
    last5 = windowFromGames(byTeam, byEvent, nameByTeam, 5);
    if (errors) console.warn(`  tale-of-the-tape boxscore misses: ${errors}`);
    console.log(
      `  tale-of-the-tape windows: season=${Object.keys(teams).length} last3=${Object.keys(last3).length} last5=${Object.keys(last5).length}`
    );
  } catch (err) {
    console.warn(`  tale-of-the-tape recent windows unavailable: ${(err as Error).message}`);
  }

  const payload = {
    season,
    asOf: new Date().toISOString(),
    source: 'espn-byteam+standings+boxscores',
    teams,
    windows: {
      season: teams,
      last3,
      last5,
    } satisfies Record<TaleOfTheTapeWindowId, Record<string, TaleOfTheTapeTeam>>,
  };
  await fs.writeFile(
    path.join(OUT_DIR, `tale-of-the-tape-${season}.json`),
    `${JSON.stringify(payload, null, 2)}\n`,
    'utf-8'
  );
  return Object.keys(teams).length;
}

export async function run(season = SEASON): Promise<{ completedWeeks: number; currentWeek: number }> {
  const priorSeason = season - 1;
  const [games, priorStats, currentStats] = await Promise.all([
    fetchSchedule(season),
    fetchSeasonStats(priorSeason),
    fetchSeasonStats(season).catch((err) => {
      console.warn(`  ${season} through-week stats unavailable: ${(err as Error).message}`);
      return { defense: [] as DefStats[], offense: [] as OffStats[] };
    }),
  ]);

  const teams = [...new Set(games.map((g) => g.team))].sort();
  const played = new Set(games.map((g) => `${g.team}:${g.week}`));
  const rows = [...games];
  for (const team of teams) {
    for (let week = 1; week <= WEEKS; week++) {
      if (!played.has(`${team}:${week}`)) {
        rows.push({ team, week, opponent: 'BYE', home: 0, status: 'FINAL' });
      }
    }
  }
  rows.sort((a, b) => a.team.localeCompare(b.team) || a.week - b.week);

  const schedCsv = [
    'team,week,opponent,home,kickoff,status,teamScore,oppScore',
    ...rows.map((r) =>
      [
        r.team,
        r.week,
        r.opponent,
        r.opponent === 'BYE' ? '' : r.home,
        r.kickoff ?? '',
        r.opponent === 'BYE' ? '' : (r.status ?? ''),
        r.teamScore ?? '',
        r.oppScore ?? '',
      ].join(',')
    ),
  ].join('\n');
  await fs.writeFile(path.join(OUT_DIR, `nfl-schedule-${season}.csv`), `${schedCsv}\n`, 'utf-8');

  await writeSeasonStats(priorSeason, priorStats);
  if (currentStats.defense.length >= 16) {
    await writeSeasonStats(season, currentStats);
  }

  let tapeCount = 0;
  try {
    tapeCount = await writeTaleOfTheTape(season);
  } catch (err) {
    console.warn(`  tale-of-the-tape ${season} unavailable: ${(err as Error).message}`);
  }

  const { completedWeeks, currentWeek } = seasonStateFromGames(rows);
  const state = {
    season,
    completedWeeks,
    currentWeek,
    asOf: new Date().toISOString(),
  };
  await fs.writeFile(path.join(OUT_DIR, 'season-state.json'), `${JSON.stringify(state, null, 2)}\n`, 'utf-8');
  console.log(
    `Wrote ${rows.length} schedule rows, prior ${priorSeason} D/O stats (${priorStats.defense.length}), ` +
      `${season} through-week D/O stats (${currentStats.defense.length}), ` +
      `tale-of-the-tape ${tapeCount} teams. ` +
      `completedWeeks=${completedWeeks} currentWeek=${currentWeek}`
  );
  return { completedWeeks, currentWeek };
}

const invokedDirectly = /fetch-sos-schedule/.test((process.argv[1] ?? '').replace(/\\/g, '/'));
if (invokedDirectly) {
  run(SEASON).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
