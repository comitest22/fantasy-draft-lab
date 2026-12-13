import fs from 'fs/promises';
import path from 'path';
import { canonicalTeam, enrichmentStore } from '../data/enrichment';
import { enrichmentDir } from '../data/store';
import {
  buildContextInput,
  clampContext,
  contextAdjustment,
  type ForecastRow,
  type TeamContextRow,
  type VenueInfo,
} from './gameContext';
import {
  formatGameScore,
  isConvertedResultPct,
  isKeptProjection,
  normalizePgFutureCell,
  resultFromScores,
} from './pgFuture';
import { week1SeedWinPct } from './pgWeek1Seed';
import { dedupePoolgeniusTeams } from './poolgeniusSnapshot';
import { availabilityAdjustment } from './starterAvailability';

export type SurvivorMode = 'win' | 'lose';

export interface SurvivorFutureCell {
  week: number;
  winPct: number | null;
  losePct: number | null;
  opp: string;
  bye: boolean;
  result?: 'W' | 'L' | null;
  score?: string | null;
  locked?: boolean;
}

/** One rest/travel/injury factor for Week cards + under-row notes. */
export interface SurvivorContextItem {
  id: string;
  label: string;
  /** Signed for display in this board's mode (>0 helps the pick). */
  points: number;
  /** Which side of the matchup the note is about. */
  about: 'self' | 'opp' | 'slate';
}

export interface SurvivorTaleOfTheTapeRow {
  key: string;
  label: string;
  left: string;
  right: string;
  better: 'left' | 'right' | 'tie';
}

export type SurvivorTaleOfTheTapeWindowId = 'season' | 'last3' | 'last5';

export interface SurvivorTaleOfTheTapeWindow {
  available: boolean;
  leftRecord: string;
  rightRecord: string;
  rows: SurvivorTaleOfTheTapeRow[];
}

export interface SurvivorTaleOfTheTape {
  left: { team: string; teamName: string; record: string };
  right: { team: string; teamName: string; record: string };
  rows: SurvivorTaleOfTheTapeRow[];
  windows?: Record<SurvivorTaleOfTheTapeWindowId, SurvivorTaleOfTheTapeWindow>;
}

export interface SurvivorWeekTeam {
  team: string;
  teamName: string;
  opponent: string;
  home: boolean;
  matchupLabel: string;
  pgWinPct: number | null;
  pgLosePct: number | null;
  marketWinPct: number | null;
  moneyline: string;
  spread: number | null;
  popularityPct: number | null;
  ev: number | null;
  futureValue: number | null;
  gameNotes: string[];
  contextNotes: string[];
  contextItems: SurvivorContextItem[];
  contextAdj: number | null;
  bye: boolean;
  pickRank: number | null;
  recommended: boolean;
  /** High-odds + high-ownership chalk; prefer with caution. */
  chalk?: boolean;
  /** Best leftover low-ownership side (not in top 3). */
  contrarian?: boolean;
  reason: string;
  /** Season team-vs-team tape for List View expand (no Explosives). */
  taleOfTheTape?: SurvivorTaleOfTheTape | null;
}

export interface SurvivorSeasonCell {
  week: number;
  winPct: number | null;
  losePct: number | null;
  opp: string;
  bye: boolean;
  result?: 'W' | 'L' | null;
  score?: string | null;
  locked?: boolean;
}

export interface SurvivorSeasonRow {
  team: string;
  teamName: string;
  futureValue: number | null;
  cells: SurvivorSeasonCell[];
}

export interface SurvivorBoard {
  mode: SurvivorMode;
  season: 2026;
  currentWeek: number;
  /** Selected week still has stored Mkt/ML/Pop/EV from when it was current. */
  weekHasLines: boolean;
  lastUpdated: string | null;
  pulledAt: string | null;
  source: string;
  sourceNote: string;
  weeks: number[];
  week: SurvivorWeekTeam[];
  seasonRows: SurvivorSeasonRow[];
  picks: SurvivorWeekTeam[];
  /** Best low-ownership leftover among non-top-3 sides (same mode scoring). */
  contrarian: SurvivorWeekTeam | null;
}

/** Per-week PoolGenius board fields (Mkt / ML / Pop / EV) kept after the slate advances. */
export type PgWeekBoardSnap = {
  opponent: string;
  home: boolean;
  matchupLabel: string;
  pgWinPct: number | null;
  marketWinPct: number | null;
  moneyline: string;
  spread: number | null;
  popularityPct: number | null;
  ev: number | null;
  gameNotes: string[];
};

type FileTeam = {
  team: string;
  teamName: string;
  opponent: string;
  home: boolean;
  matchupLabel: string;
  pgWinPct: number | null;
  marketWinPct: number | null;
  moneyline: string;
  spread: number | null;
  popularityPct: number | null;
  ev: number | null;
  futureValue: number | null;
  gameNotes: string[];
  /** week number → board lines from when that week was current */
  weekBoards?: Record<string, PgWeekBoardSnap>;
  future: Array<{
    week: number;
    winPct: number | null;
    opp: string;
    bye: boolean;
    result?: 'W' | 'L' | null;
    score?: string | null;
    locked?: boolean;
  }>;
};

type FilePayload = {
  pulledAt?: string;
  lastUpdated?: string | null;
  week?: number;
  source?: string;
  teams: FileTeam[];
};

const FILE = 'poolgenius-survivor-2026.json';
const VENUES = 'nfl-venues.json';
const CONTEXT = 'game-context-2026.json';

export type ContextAssets = {
  venues: Record<string, VenueInfo>;
  teams: Record<string, TeamContextRow>;
  forecasts: Record<string, ForecastRow>;
};

export async function loadContextAssets(): Promise<ContextAssets> {
  const dir = enrichmentDir();
  let venues: Record<string, VenueInfo> = {};
  let teams: Record<string, TeamContextRow> = {};
  let forecasts: Record<string, ForecastRow> = {};
  try {
    venues = JSON.parse(await fs.readFile(path.join(dir, VENUES), 'utf8')) as Record<string, VenueInfo>;
  } catch {
    venues = {};
  }
  try {
    const raw = JSON.parse(await fs.readFile(path.join(dir, CONTEXT), 'utf8')) as {
      teams?: Record<string, TeamContextRow>;
      forecasts?: Record<string, ForecastRow>;
    };
    teams = raw.teams ?? {};
    forecasts = raw.forecasts ?? {};
  } catch {
    teams = {};
    forecasts = {};
  }
  return { venues, teams, forecasts };
}

function contextFor(
  team: string,
  week: number,
  assets: ContextAssets
): { adj: number; notes: string[]; items: SurvivorContextItem[] } {
  const all = enrichmentStore.getTeamSchedule(team);
  const game = all.find((g) => g.week === week);
  if (!game) return { adj: 0, notes: [], items: [] as SurvivorContextItem[] };
  const key = canonicalTeam(team) ?? team;
  const input = buildContextInput({
    game,
    games: all,
    venues: assets.venues,
    teamRow: assets.teams[key],
    forecast: assets.forecasts[`${week}:${key}`],
  });
  const travel = input ? contextAdjustment(input, 'win') : { adj: 0, notes: [] as string[], factors: [] };
  const season = enrichmentStore.getSeasonState()?.season ?? 2026;
  const availability = availabilityAdjustment({
    team: key,
    opponent: game.opponent,
    teamPlayers: enrichmentStore.listTeamSkillPlayers(key, season),
    oppPlayers: game.opponent
      ? enrichmentStore.listTeamSkillPlayers(game.opponent, season)
      : [],
    teamDefense: enrichmentStore.listTeamDefensePlayers(key),
    oppDefense: game.opponent
      ? enrichmentStore.listTeamDefensePlayers(game.opponent)
      : [],
    teamOline: enrichmentStore.listTeamOlinePlayers(key),
    oppOline: game.opponent ? enrichmentStore.listTeamOlinePlayers(game.opponent) : [],
  });
  const adj = Math.round(clampContext(travel.adj + availability.adj) * 10) / 10;
  const items = [
    ...travel.factors.map((f) => ({
      id: f.id,
      label: f.label,
      points: f.points,
      about: 'self' as const,
    })),
    ...availability.factors.map((f) => ({
      id: f.id,
      label: f.label.replace(/^Opp\s+/i, ''),
      points: f.points,
      about: f.about,
    })),
  ].filter((f) => f.points !== 0);
  return {
    adj,
    notes: items.map((i) => i.label),
    items,
  };
}

function losePct(win: number | null): number | null {
  return win == null ? null : Math.round((100 - win) * 10) / 10;
}

function cellFor(team: FileTeam, week: number) {
  const raw = team.future.find((c) => c.week === week);
  const cell = raw ? normalizePgFutureCell(raw) : undefined;
  if (!cell || cell.bye || cell.winPct != null) return cell;
  // Season grid / List View: when align dropped a %, use the board snap from when that week was current.
  const snap = team.weekBoards?.[String(week)]?.pgWinPct;
  if (snap == null || !Number.isFinite(snap)) return cell;
  return { ...cell, winPct: snap };
}

function scheduleOppLabel(game: {
  bye?: boolean;
  opponent?: string;
  home?: boolean;
} | undefined): string | undefined {
  if (!game) return undefined;
  if (game.bye || !game.opponent) return 'BYE';
  return game.home === false ? `@${game.opponent}` : game.opponent;
}

function overlaySchedule(team: string, week: number, cell: ReturnType<typeof cellFor>) {
  const game = enrichmentStore.getScheduleGame(team, week);
  const fromGame = game?.status === 'FINAL' && !game.bye
    ? {
        result: resultFromScores(game.teamScore, game.oppScore),
        score: formatGameScore(game.teamScore, game.oppScore),
      }
    : { result: null as 'W' | 'L' | null, score: null as string | null };
  const result = fromGame.result ?? cell?.result ?? null;
  const score = fromGame.score ?? cell?.score ?? null;
  const stored = cell?.winPct ?? null;
  let winPct =
    cell?.locked && isKeptProjection(stored, result)
      ? stored
      : isKeptProjection(stored, result)
        ? stored
        : isConvertedResultPct(stored, result)
          ? null
          : stored;
  if (winPct == null && week === 1 && !cell?.bye) {
    winPct = week1SeedWinPct(team);
  }
  const schedOpp = scheduleOppLabel(game);
  const bye = Boolean(game?.bye || schedOpp === 'BYE' || cell?.bye);
  return {
    week,
    winPct: bye ? null : winPct,
    losePct: bye ? null : losePct(winPct),
    opp: bye ? 'BYE' : schedOpp || cell?.opp || '',
    bye,
    result: bye ? null : result,
    score: bye ? null : score,
    locked: Boolean((cell?.locked && winPct != null) || (week === 1 && winPct != null && result != null)),
  };
}

function oppCode(raw?: string | null): string {
  return String(raw ?? '')
    .replace(/^@/, '')
    .replace(/^(vs\.|at)\s+/i, '')
    .replace(/\s*\(.*\)$/, '')
    .trim()
    .toUpperCase();
}

function weekBoardSnap(team: FileTeam, week: number, currentWeek: number): PgWeekBoardSnap | undefined {
  const stored = team.weekBoards?.[String(week)];
  if (stored) return stored;
  if (week !== currentWeek) return undefined;
  // Top-level row is only safe when it still matches this week's slate. A bumped
  // `file.week` without a fresh weekBoards snap otherwise paints last week's
  // matchup / ML / Pop onto the new week (e.g. CIN at WAS while playing NO).
  const game = enrichmentStore.getScheduleGame(team.team, week);
  const expected = game?.bye ? '' : oppCode(game?.opponent);
  const snapOpp = oppCode(team.opponent) || oppCode(team.matchupLabel);
  if (expected && snapOpp && snapOpp !== expected) return undefined;
  return {
    opponent: team.opponent,
    home: team.home,
    matchupLabel: team.matchupLabel,
    pgWinPct: team.pgWinPct,
    marketWinPct: team.marketWinPct,
    moneyline: team.moneyline,
    spread: team.spread,
    popularityPct: team.popularityPct,
    ev: team.ev,
    gameNotes: team.gameNotes ?? [],
  };
}

function pickScore(
  mode: SurvivorMode,
  team: FileTeam,
  week: number,
  contextAdj = 0,
  currentWeek = week,
): number {
  const cell = cellFor(team, week);
  if (!cell || cell.bye || cell.winPct == null) return -Infinity;
  const signed = mode === 'lose' ? -contextAdj : contextAdj;
  const snap = weekBoardSnap(team, week, currentWeek);
  if (mode === 'win') {
    const ev = snap?.ev ?? (cell.winPct != null ? cell.winPct / 100 : 0);
    const pop = snap?.popularityPct ?? 0;
    const fv = team.futureValue ?? 0;
    return ev * 40 + cell.winPct - pop * 0.15 - fv * 2 + signed;
  }
  const lose = 100 - cell.winPct;
  const futureDogs = team.future
    .filter((c) => c.week > week && !c.bye && c.winPct != null)
    .map((c) => 100 - (c.winPct as number));
  const bestFutureDog = futureDogs.length ? Math.max(...futureDogs) : 0;
  return lose - bestFutureDog * 0.18 + signed;
}

function reason(
  mode: SurvivorMode,
  team: FileTeam,
  week: number,
  rank: number,
  contextNotes: string[] = [],
  currentWeek = week,
): string {
  const cell = cellFor(team, week);
  if (!cell || cell.bye) return 'Bye';
  const snap = weekBoardSnap(team, week, currentWeek);
  if (mode === 'win') {
    const bits = [
      cell.winPct != null ? `PG ${cell.winPct}%` : undefined,
      snap?.ev != null ? `EV ${snap.ev.toFixed(2)}` : undefined,
      snap?.popularityPct != null ? `${snap.popularityPct}% owned` : undefined,
      team.futureValue != null ? `FV ${team.futureValue}` : undefined,
      ...contextNotes,
    ].filter(Boolean);
    return rank <= 3 ? `Top pick · ${bits.join(' · ')}` : bits.join(' · ');
  }
  const lose = losePct(cell.winPct);
  const bits = [
    lose != null ? `${lose}% to lose` : undefined,
    cell.winPct != null ? `PG win ${cell.winPct}%` : undefined,
    ...contextNotes,
  ].filter(Boolean);
  return rank <= 3 ? `Top dog · ${bits.join(' · ')}` : bits.join(' · ');
}

export async function buildSurvivorBoard(mode: SurvivorMode, week?: number): Promise<SurvivorBoard> {
  await enrichmentStore.load();
  const raw = await fs.readFile(path.join(enrichmentDir(), FILE), 'utf8');
  let file: FilePayload;
  try {
    file = JSON.parse(raw) as FilePayload;
  } catch (err) {
    throw new Error(
      `Survivor data file ${FILE} is invalid JSON (${(err as Error).message}). Re-run enrichment:fetch-poolgenius or restore the last good snapshot.`
    );
  }
  const assets = await loadContextAssets();
  const teams = dedupePoolgeniusTeams(file.teams);
  // NFL calendar from season-state; do not stick on a stale PoolGenius `file.week`
  // when the Tuesday job soft-skips (gated trial / unpublished grid).
  const storeWeek = enrichmentStore.currentWeek();
  const currentWeek = storeWeek || file.week || 1;
  const w = Math.min(18, Math.max(1, week ?? currentWeek));
  const ctxByTeam = new Map<string, ReturnType<typeof contextFor>>();
  for (const team of teams) {
    ctxByTeam.set(team.team, contextFor(team.team, w, assets));
  }
  const scored = teams
    .map((team) => ({
      team,
      score: pickScore(mode, team, w, ctxByTeam.get(team.team)?.adj ?? 0, currentWeek),
    }))
    .sort((a, b) => b.score - a.score);
  const rankOf = new Map<string, number>();
  let rank = 0;
  for (const row of scored) {
    const cell = cellFor(row.team, w);
    if (!cell || cell.bye || row.score === -Infinity) continue;
    rank += 1;
    rankOf.set(row.team.team, rank);
  }

  const weekTeams: SurvivorWeekTeam[] = teams.map((team) => {
    const cell = overlaySchedule(team.team, w, cellFor(team, w));
    const bye = Boolean(cell.bye);
    const pickRank = bye ? null : (rankOf.get(team.team) ?? null);
    const snap = weekBoardSnap(team, w, currentWeek);
    const ctx = ctxByTeam.get(team.team) ?? {
      adj: 0,
      notes: [] as string[],
      items: [] as SurvivorContextItem[],
    };
    const signedAdj = mode === 'lose' ? -ctx.adj : ctx.adj;
    const sign = mode === 'lose' ? -1 : 1;
    const contextItems: SurvivorContextItem[] = [
      ...(snap?.gameNotes ?? []).map((label, i) => ({
        id: `gameNote${i}`,
        label,
        points: 0,
        about: 'slate' as const,
      })),
      ...ctx.items.map((item) => ({
        ...item,
        points: Math.round(item.points * sign * 10) / 10,
      })),
    ];
    const matchupLabel =
      snap?.matchupLabel ||
      (cell.opp
        ? cell.opp.startsWith('@')
          ? `at ${cell.opp.slice(1)}`
          : `vs. ${cell.opp}`
        : '');
    const opponent = snap?.opponent || cell.opp || team.opponent;
    const oppCode = canonicalTeam(
      String(opponent || '')
        .replace(/^@/, '')
        .replace(/^(vs\.?|at)\s+/i, '')
        .trim(),
    );
    const taleOfTheTape =
      bye || !oppCode
        ? null
        : enrichmentStore.compareTaleOfTheTape(team.team, oppCode, 2026) ?? null;
    return {
      team: team.team,
      teamName: team.teamName,
      opponent,
      home: snap?.home ?? !String(cell.opp ?? '').startsWith('@'),
      matchupLabel,
      pgWinPct: cell.winPct ?? snap?.pgWinPct ?? null,
      pgLosePct: cell.losePct,
      marketWinPct: snap?.marketWinPct ?? null,
      moneyline: snap?.moneyline ?? '',
      spread: snap?.spread ?? null,
      popularityPct: snap?.popularityPct ?? null,
      ev: snap?.ev ?? null,
      futureValue: team.futureValue,
      gameNotes: snap?.gameNotes ?? [],
      contextNotes: contextItems.filter((i) => i.points !== 0 || i.about === 'slate').map((i) => i.label),
      contextItems,
      contextAdj: bye ? null : Math.round(signedAdj * 10) / 10,
      bye,
      pickRank,
      recommended: pickRank != null && pickRank <= 3,
      reason: reason(mode, team, w, pickRank ?? 99, ctx.notes, currentWeek),
      taleOfTheTape,
    };
  });

  weekTeams.sort((a, b) => {
    if (a.bye !== b.bye) return a.bye ? 1 : -1;
    return (a.pickRank ?? 99) - (b.pickRank ?? 99);
  });

  const chalkThreshold = 20;
  const topPop = Math.max(0, ...weekTeams.map((t) => t.popularityPct ?? 0));
  for (const row of weekTeams) {
    if (row.pickRank !== 1) continue;
    row.chalk =
      (row.popularityPct != null && row.popularityPct >= chalkThreshold) ||
      (row.popularityPct != null && topPop > 0 && row.popularityPct >= topPop - 0.5);
  }

  const contrarian =
    weekTeams
      .filter(
        (t) =>
          !t.bye &&
          t.pickRank != null &&
          t.pickRank > 3 &&
          t.popularityPct != null &&
          t.popularityPct <= 12,
      )
      .sort((a, b) => (a.pickRank ?? 99) - (b.pickRank ?? 99))[0] ??
    weekTeams
      .filter((t) => !t.bye && t.pickRank != null && t.pickRank > 3)
      .sort(
        (a, b) =>
          (a.popularityPct ?? 99) - (b.popularityPct ?? 99) ||
          (a.pickRank ?? 99) - (b.pickRank ?? 99),
      )[0] ??
    null;
  if (contrarian) contrarian.contrarian = true;

  const seasonRows: SurvivorSeasonRow[] = teams.map((team) => ({
    team: team.team,
    teamName: team.teamName,
    futureValue: team.futureValue,
    cells: Array.from({ length: 18 }, (_, i) => overlaySchedule(team.team, i + 1, cellFor(team, i + 1))),
  }));

  seasonRows.sort((a, b) => (b.futureValue ?? 0) - (a.futureValue ?? 0) || a.team.localeCompare(b.team));

  const weekHasLines = weekTeams.some(
    (t) =>
      !t.bye &&
      (t.marketWinPct != null || t.ev != null || Boolean(t.moneyline) || t.popularityPct != null),
  );

  return {
    mode,
    season: 2026,
    currentWeek,
    weekHasLines,
    lastUpdated: file.lastUpdated ?? null,
    pulledAt: file.pulledAt ?? null,
    source: file.source ?? 'https://poolgenius.teamrankings.com/nfl-survivor-pool-picks/data-grid/',
    sourceNote:
      mode === 'win'
        ? 'Recommended picks follow PoolGenius Data Grid (win odds, popularity, EV, future value) with a small rest/travel/weather/injury overlay.'
        : 'PoolGenius does not publish loser-pool ranks. This board inverts their win odds, then applies a small rest/travel/weather/injury overlay: pick the team most likely to lose, and save sides with even worse future weeks.',
    weeks: Array.from({ length: 18 }, (_, i) => i + 1),
    week: weekTeams,
    seasonRows,
    picks: weekTeams.filter((t) => t.recommended),
    contrarian,
  };
}
