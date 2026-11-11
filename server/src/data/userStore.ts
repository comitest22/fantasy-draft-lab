import type { Types } from 'mongoose';
import DraftModel from '../models/Draft';
import EspnAuthModel from '../models/EspnAuth';
import LeagueConfigModel from '../models/LeagueConfig';
import MyTeamModel from '../models/MyTeam';
import UserPrefsModel, {
  type CheatSheetPrefs,
  type SurvivorPickEntry,
  type TdStreakPrefs,
} from '../models/UserPrefs';
import type { DraftFile, LeagueConfig, MyTeamFile } from '../types';
import { sortBySeason } from '../utils/sort';

export type UserId = string | Types.ObjectId;

export function defaultLeagueConfig(): LeagueConfig {
  return {
    leagueSize: 10,
    scoring: 'ppr',
    draftType: 'snake',
    rounds: 14,
    roster: { qb: 1, rb: 2, wr: 2, te: 1, flex: 1, dst: 1, k: 1, bench: 5 },
    goodEraEnd: 2021,
    badEraStart: 2022,
    upcomingDraftSlot: 8,
    seasons: {},
  };
}

function toDraftFile(doc: {
  season: number;
  leagueSize: number;
  rounds: number;
  picks: DraftFile['picks'];
  fantasyTeamNames: string[];
  importedAt: string;
}): DraftFile {
  return {
    season: doc.season,
    leagueSize: doc.leagueSize,
    rounds: doc.rounds,
    picks: doc.picks ?? [],
    fantasyTeamNames: doc.fantasyTeamNames ?? [],
    importedAt: doc.importedAt,
  };
}

function toMyTeamFile(doc: {
  season: number;
  platform?: MyTeamFile['platform'];
  leagueId: number;
  teamId: number;
  teamName: string;
  importedAt: string;
  refreshedAt: string;
  players: MyTeamFile['players'];
}): MyTeamFile {
  return {
    season: doc.season,
    platform: doc.platform ?? 'espn',
    leagueId: doc.leagueId,
    teamId: doc.teamId,
    teamName: doc.teamName,
    importedAt: doc.importedAt,
    refreshedAt: doc.refreshedAt,
    players: doc.players ?? [],
  };
}

function toLeagueConfig(doc: {
  leagueSize: number;
  scoring: LeagueConfig['scoring'];
  draftType: 'snake';
  rounds: number;
  goodEraEnd: number;
  badEraStart: number;
  upcomingDraftSlot?: number;
  roster?: LeagueConfig['roster'];
  seasons?: LeagueConfig['seasons'];
}): LeagueConfig {
  return {
    leagueSize: doc.leagueSize,
    scoring: doc.scoring,
    draftType: doc.draftType,
    rounds: doc.rounds,
    goodEraEnd: doc.goodEraEnd,
    badEraStart: doc.badEraStart,
    upcomingDraftSlot: doc.upcomingDraftSlot,
    roster: doc.roster,
    seasons: doc.seasons ?? {},
  };
}

export async function listDraftSeasons(userId: UserId): Promise<number[]> {
  const rows = await DraftModel.find({ user: userId }).select('season').lean();
  return rows.map((r) => r.season).sort((a, b) => a - b);
}

export async function readDraft(userId: UserId, season: number): Promise<DraftFile | null> {
  const doc = await DraftModel.findOne({ user: userId, season }).lean();
  return doc ? toDraftFile(doc) : null;
}

export async function writeDraft(userId: UserId, draft: DraftFile): Promise<void> {
  await DraftModel.findOneAndUpdate(
    { user: userId, season: draft.season },
    {
      user: userId,
      season: draft.season,
      leagueSize: draft.leagueSize,
      rounds: draft.rounds,
      picks: draft.picks,
      fantasyTeamNames: draft.fantasyTeamNames,
      importedAt: draft.importedAt,
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
}

export async function deleteDraft(userId: UserId, season: number): Promise<boolean> {
  const result = await DraftModel.deleteOne({ user: userId, season });
  if (result.deletedCount === 0) return false;
  const config = await readLeagueConfig(userId);
  delete config.seasons[String(season)];
  await writeLeagueConfig(userId, config);
  return true;
}

export async function readAllDrafts(userId: UserId): Promise<DraftFile[]> {
  const rows = await DraftModel.find({ user: userId }).lean();
  return sortBySeason(rows.map(toDraftFile), 'asc');
}

export async function readLeagueConfig(userId: UserId): Promise<LeagueConfig> {
  const doc = await LeagueConfigModel.findOne({ user: userId }).lean();
  if (!doc) return defaultLeagueConfig();
  return toLeagueConfig(doc);
}

export async function writeLeagueConfig(userId: UserId, config: LeagueConfig): Promise<void> {
  await LeagueConfigModel.findOneAndUpdate(
    { user: userId },
    {
      user: userId,
      leagueSize: config.leagueSize,
      scoring: config.scoring,
      draftType: config.draftType,
      rounds: config.rounds,
      goodEraEnd: config.goodEraEnd,
      badEraStart: config.badEraStart,
      upcomingDraftSlot: config.upcomingDraftSlot,
      roster: config.roster,
      seasons: config.seasons ?? {},
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
}

export async function readMyTeam(userId: UserId, season: number): Promise<MyTeamFile | null> {
  const doc = await MyTeamModel.findOne({ user: userId, season }).lean();
  return doc ? toMyTeamFile(doc) : null;
}

export async function writeMyTeam(userId: UserId, team: MyTeamFile): Promise<void> {
  await MyTeamModel.findOneAndUpdate(
    { user: userId, season: team.season },
    {
      user: userId,
      season: team.season,
      platform: team.platform ?? 'espn',
      leagueId: team.leagueId,
      teamId: team.teamId,
      teamName: team.teamName,
      importedAt: team.importedAt,
      refreshedAt: team.refreshedAt,
      players: team.players,
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
}

export async function listMyTeamSeasons(userId: UserId): Promise<number[]> {
  const rows = await MyTeamModel.find({ user: userId }).select('season').lean();
  return rows.map((r) => r.season).sort((a, b) => b - a);
}

export interface EspnAuthSecrets {
  espnS2: string;
  swid: string;
}

export async function readEspnAuth(userId: UserId): Promise<EspnAuthSecrets | null> {
  const doc = await EspnAuthModel.findOne({ user: userId }).lean();
  if (!doc?.espnS2 || !doc?.swid) return null;
  return { espnS2: doc.espnS2, swid: doc.swid };
}

export async function writeEspnAuth(userId: UserId, auth: EspnAuthSecrets): Promise<void> {
  await EspnAuthModel.findOneAndUpdate(
    { user: userId },
    { user: userId, espnS2: auth.espnS2, swid: auth.swid },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
}

export interface UserPrefsPayload {
  survivorUsedWin: string[];
  survivorUsedLose: string[];
  survivorPicksWin: SurvivorPickEntry[];
  survivorPicksLose: SurvivorPickEntry[];
  tdStreak: TdStreakPrefs;
  cheatSheet: CheatSheetPrefs;
}

function defaultPrefs(): UserPrefsPayload {
  return {
    survivorUsedWin: [],
    survivorUsedLose: [],
    survivorPicksWin: [],
    survivorPicksLose: [],
    tdStreak: { used: [], altUsed: [], slots: {}, locked: [] },
    cheatSheet: { picked: [], highlighted: [], mine: [], boardsCollapsed: false },
  };
}

export async function readUserPrefs(userId: UserId): Promise<UserPrefsPayload> {
  const doc = await UserPrefsModel.findOne({ user: userId }).lean();
  if (!doc) return defaultPrefs();
  return {
    survivorUsedWin: doc.survivorUsedWin ?? [],
    survivorUsedLose: doc.survivorUsedLose ?? [],
    survivorPicksWin: (doc.survivorPicksWin as SurvivorPickEntry[]) ?? [],
    survivorPicksLose: (doc.survivorPicksLose as SurvivorPickEntry[]) ?? [],
    tdStreak: (doc.tdStreak as TdStreakPrefs) ?? defaultPrefs().tdStreak,
    cheatSheet: (doc.cheatSheet as CheatSheetPrefs) ?? defaultPrefs().cheatSheet,
  };
}

export async function writeUserPrefs(
  userId: UserId,
  prefs: Partial<UserPrefsPayload>
): Promise<UserPrefsPayload> {
  const current = await readUserPrefs(userId);
  const next: UserPrefsPayload = {
    ...current,
    ...prefs,
    tdStreak: prefs.tdStreak ? { ...current.tdStreak, ...prefs.tdStreak } : current.tdStreak,
    cheatSheet: prefs.cheatSheet
      ? { ...current.cheatSheet, ...prefs.cheatSheet }
      : current.cheatSheet,
  };
  await UserPrefsModel.findOneAndUpdate(
    { user: userId },
    { user: userId, ...next },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  return next;
}

export async function countUserDrafts(userId: UserId): Promise<number> {
  return DraftModel.countDocuments({ user: userId });
}
