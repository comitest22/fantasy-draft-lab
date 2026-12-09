/**
 * Guardrails for `poolgenius-survivor-*.json` so a bad HTML parse or merge
 * cannot ship duplicate teams / skipped List View ranks again.
 */

export type PoolgeniusTeamRow = {
  team: string;
  weekBoards?: Record<string, unknown>;
  [key: string]: unknown;
};

export function poolgeniusTeamCodes(teams: Array<{ team: string }>): string[] {
  return teams.map((t) => String(t.team ?? '').trim().toUpperCase()).filter(Boolean);
}

/** Throws when the grid is empty, oversized, or has duplicate team codes. */
export function assertUniquePoolgeniusTeams(
  teams: Array<{ team: string }>,
  opts?: { min?: number; max?: number },
): void {
  const min = opts?.min ?? 30;
  const max = opts?.max ?? 34;
  const codes = poolgeniusTeamCodes(teams);
  if (codes.length < min) {
    throw new Error(`Expected ~32 PoolGenius teams, got ${codes.length}`);
  }
  if (codes.length > max) {
    throw new Error(`Expected ~32 PoolGenius teams, got ${codes.length}`);
  }
  const unique = new Set(codes);
  if (unique.size !== codes.length) {
    const dupes = [...unique].filter((code) => codes.filter((c) => c === code).length > 1);
    throw new Error(
      `PoolGenius grid has duplicate teams (${codes.length} rows, ${unique.size} unique: ${dupes.join(', ')}) — refusing broken snapshot.`,
    );
  }
}

/**
 * Prefer the row with the richest weekBoards when a bad file was concatenated.
 * Merges weekBoards from the dropped duplicate into the keeper.
 */
export function dedupePoolgeniusTeams<T extends PoolgeniusTeamRow>(teams: T[]): T[] {
  const byTeam = new Map<string, T>();
  for (const team of teams) {
    const key = String(team.team ?? '').trim().toUpperCase();
    if (!key) continue;
    const prev = byTeam.get(key);
    if (!prev) {
      byTeam.set(key, { ...team, team: key });
      continue;
    }
    const prevN = Object.keys(prev.weekBoards ?? {}).length;
    const nextN = Object.keys(team.weekBoards ?? {}).length;
    const keep = nextN >= prevN ? team : prev;
    const drop = nextN >= prevN ? prev : team;
    byTeam.set(key, {
      ...keep,
      team: key,
      weekBoards: { ...(drop.weekBoards ?? {}), ...(keep.weekBoards ?? {}) },
    });
  }
  return [...byTeam.values()];
}
