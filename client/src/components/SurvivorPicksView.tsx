import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useUserPrefs } from '../hooks/useUserPrefs';
import type { SurvivorBoard, SurvivorMode } from '../types';
import { pctHeat } from '../utils/heatScale';
import {
  buildEntryPaths,
  cellPct,
  eliminatedAtWeek,
  formatSurviveProduct,
  bpaLocks,
  lockedWeekSet,
  SKIP_WEEK_LOCK,
} from '../utils/survivorPath';

/** `startWeek` = first editable week (mid-season entries skip earlier weeks). */
type Entry = { id: string; lockedWeeks: number[]; chosen: string[]; startWeek: number };
type WeekOpt = {
  team: string;
  teamName: string;
  /** Survival-path weight (finished W → 100, else projection). */
  pct: number;
  /** Pre-game projection for heat / rating (null when unknown). */
  projPct: number | null;
  opp: string;
  result: 'W' | 'L' | null;
  score: string | null;
};

function formatOpp(opp: string): string {
  const raw = opp.trim();
  if (!raw || /^bye$/i.test(raw)) return '';
  const away = /^(@|at\b)/i.test(raw);
  const team = raw.replace(/^(@|at\b|vs\.?)\s*/i, '').trim();
  if (!team) return '';
  return away ? `@ ${team}` : `vs ${team}`;
}

function storeKey(mode: SurvivorMode): string {
  return mode === 'win' ? 'dsafd-survivor-win-picks-v1' : 'dsafd-survivor-lose-picks-v1';
}

function parseLockedWeeks(raw: Record<string, unknown>): number[] {
  if (Array.isArray(raw.lockedWeeks)) {
    return [...lockedWeekSet(raw.lockedWeeks as number[])].sort((a, b) => a - b);
  }
  // Legacy contiguous prefix: lockedCount = N → weeks 1…N.
  return [...lockedWeekSet(Math.max(0, Number(raw.lockedCount) || 0))].sort((a, b) => a - b);
}

function parseEntry(row: unknown, i: number): Entry {
  const raw = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
  const id = String(raw.id ?? i + 1);
  const startWeek = Math.max(1, Number(raw.startWeek) || 1);
  if (Array.isArray(raw.chosen)) {
    return {
      id,
      lockedWeeks: parseLockedWeeks(raw).filter((w) => w >= startWeek),
      chosen: raw.chosen.map((team) => (typeof team === 'string' ? team : '')),
      startWeek,
    };
  }
  const week1 = typeof raw.week1 === 'string' && raw.week1 ? raw.week1 : '';
  return { id, lockedWeeks: [], chosen: week1 ? [week1] : [], startWeek };
}

function blankEntry(startWeek = 1): Entry {
  return { id: String(Date.now()), lockedWeeks: [], chosen: [], startWeek: Math.max(1, startWeek) };
}

function loadEntries(mode: SurvivorMode): Entry[] {
  try {
    const raw = localStorage.getItem(storeKey(mode));
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [{ id: '1', lockedWeeks: [], chosen: [], startWeek: 1 }];
    }
    return parsed.map(parseEntry);
  } catch {
    return [{ id: '1', lockedWeeks: [], chosen: [], startWeek: 1 }];
  }
}

function saveEntries(mode: SurvivorMode, entries: Entry[]) {
  localStorage.setItem(storeKey(mode), JSON.stringify(entries));
}

function isWeekLocked(entry: Entry, week: number): boolean {
  return lockedWeekSet(entry.lockedWeeks).has(week);
}

/** BPA locks for every entry (keeps sparse locks + finished weeks; skips pre-start). */
function entryBpaLocks(
  entries: Entry[],
  board: SurvivorBoard,
  invert: boolean,
  preserveUnlockedChosen = false,
): Array<Array<string | null>> {
  return entries.map((entry) =>
    bpaLocks(
      entry.chosen,
      entry.lockedWeeks,
      board.seasonRows,
      board.currentWeek,
      entry.startWeek ?? 1,
      preserveUnlockedChosen,
      invert,
    ),
  );
}

/**
 * Refill leftover weeks into `chosen`.
 * `preserveUnlockedChosen` (auto-BPA) keeps manual picks when locks change / unlock;
 * toolbar Best Path Available passes false so unlocked leftovers rebuild around locks.
 * Eliminated entries clear weeks after the killing result so they do not steal BPA sides.
 */
function computeBpaEntries(
  entries: Entry[],
  board: SurvivorBoard,
  invert: boolean,
  preserveUnlockedChosen = false,
): Entry[] {
  const locks = entryBpaLocks(entries, board, invert, preserveUnlockedChosen);
  const { paths: nextPaths } = buildEntryPaths(board.seasonRows, invert, locks);
  return entries.map((entry, i) => {
    const start = entry.startWeek ?? 1;
    const elimWeek = eliminatedAtWeek(entry.chosen, board.seasonRows, invert, start);
    const slots = nextPaths[i]?.slots ?? [];
    const lock = locks[i] ?? [];
    const chosen = slots.map((slot, week) => {
      if (week + 1 < start) return '';
      if (elimWeek != null && week + 1 > elimWeek) return '';
      const locked = lock[week];
      if (locked === SKIP_WEEK_LOCK) return '';
      return locked ?? slot?.team ?? '';
    });
    const lockedWeeks =
      elimWeek == null
        ? entry.lockedWeeks
        : [...lockedWeekSet(entry.lockedWeeks)]
            .filter((w) => w <= elimWeek)
            .sort((a, b) => a - b);
    return { ...entry, chosen, lockedWeeks };
  });
}

function chosenChanged(prev: Entry[], next: Entry[]): boolean {
  if (prev.length !== next.length) return true;
  return prev.some((entry, i) => {
    const other = next[i];
    if (!other) return true;
    if (entry.chosen.length !== other.chosen.length) return true;
    if (entry.chosen.some((team, w) => (team || '') !== (other.chosen[w] || ''))) return true;
    const aLock = [...lockedWeekSet(entry.lockedWeeks)].sort((a, b) => a - b).join(',');
    const bLock = [...lockedWeekSet(other.lockedWeeks)].sort((a, b) => a - b).join(',');
    return aLock !== bLock;
  });
}

type BpaTriggerParts = {
  boardKey: string;
  lockKey: string;
  elimKey: string;
};

/** Split identity so lock-only changes can preserve picks while elim/board advances reoptimize. */
function bpaTriggerParts(
  mode: SurvivorMode,
  board: SurvivorBoard,
  entries: Entry[],
  invert: boolean,
): BpaTriggerParts {
  return {
    boardKey: `${mode}|${board.currentWeek}|${board.pulledAt ?? board.lastUpdated ?? ''}`,
    lockKey: entries
      .map(
        (e) =>
          `${e.id}:${e.startWeek ?? 1}:${[...lockedWeekSet(e.lockedWeeks)].sort((a, b) => a - b).join(',')}`,
      )
      .join(';'),
    elimKey: entries
      .map((e) => {
        const elim = eliminatedAtWeek(e.chosen, board.seasonRows, invert, e.startWeek ?? 1);
        return `${e.id}:${elim ?? ''}`;
      })
      .join(';'),
  };
}

function bpaTriggerKey(
  mode: SurvivorMode,
  board: SurvivorBoard,
  entries: Entry[],
  invert: boolean,
): string {
  const parts = bpaTriggerParts(mode, board, entries, invert);
  return `${parts.boardKey}|${parts.lockKey}|${parts.elimKey}`;
}

/** Preserve manual picks only when the trigger is a lock/unlock; reoptimize on elim / board / first load with a dead ticket. */
function shouldPreserveUnlockedChosen(
  prev: BpaTriggerParts | null,
  next: BpaTriggerParts,
  entries: Entry[],
  board: SurvivorBoard,
  invert: boolean,
): boolean {
  const anyElim = entries.some(
    (e) => eliminatedAtWeek(e.chosen, board.seasonRows, invert, e.startWeek ?? 1) != null,
  );
  if (!prev) return !anyElim;
  if (prev.boardKey !== next.boardKey || prev.elimKey !== next.elimKey) return false;
  return true;
}

function LockIcon({ locked }: { locked: boolean }) {
  return locked ? (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M5 7.2V5a3 3 0 0 1 6 0v2.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="3.2" y="7" width="9.6" height="7.2" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  ) : (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M5 7.2V5a3 3 0 1 1 6 0" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="3.2" y="7" width="9.6" height="7.2" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function LockControl({
  locked,
  disabled,
  onClick,
  title,
  label,
}: {
  locked: boolean;
  disabled?: boolean;
  onClick?: () => void;
  title?: string;
  label?: string;
}) {
  if (!onClick) {
    return (
      <span className={`surv-lock${locked ? ' is-locked' : ''}`} aria-hidden="true">
        <span className="surv-lock-now">
          <LockIcon locked={locked} />
        </span>
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`surv-lock${locked ? ' is-locked' : ''}`}
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={label}
    >
      <span className="surv-lock-now">
        <LockIcon locked={locked} />
      </span>
      <span className="surv-lock-hint">
        <LockIcon locked={!locked} />
      </span>
    </button>
  );
}

function pickLabel(pct: number, result?: 'W' | 'L' | null): string {
  return result ?? String(pct);
}

function PickSquare({
  team,
  opp,
  pct,
  result,
  empty,
  locked,
}: {
  team?: string;
  opp?: string;
  pct?: number;
  projPct?: number | null;
  result?: 'W' | 'L' | null;
  score?: string | null;
  empty?: string;
  locked?: boolean;
}) {
  const vs = formatOpp(opp ?? '');
  if (empty || !team) {
    return (
      <div className="sos-match surv-pick-empty">
        <span>{empty ?? '—'}</span>
      </div>
    );
  }
  const final = result === 'W' || result === 'L';
  const lockedPending = Boolean(locked) && !final;
  return (
    <div
      className={`sos-match${final ? ` surv-pick-final is-${result === 'W' ? 'win' : 'loss'}` : ''}${
        lockedPending ? ' surv-pick-locked' : ''
      }`}
      style={final || lockedPending ? undefined : pctHeat(pct ?? 0)}
      title={`${team} ${vs}`.trim()}
    >
      <span className="sos-match-opp">{team}</span>
      {vs ? <span className="surv-pick-opp">{vs}</span> : null}
      <span>{pickLabel(pct ?? 0, result)}</span>
    </div>
  );
}

function optionLabel(opt: WeekOpt): string {
  const vs = formatOpp(opt.opp);
  const mark = opt.result ? opt.result : `${opt.pct}%`;
  return `${opt.team} ${mark}${vs ? ` ${vs}` : ''}`;
}

function PickDrop({
  week,
  label,
  selected,
  selectedOpt,
  opts,
  open,
  onOpen,
  onClose,
  onPick,
}: {
  week: number;
  label: string;
  selected: string;
  selectedOpt?: WeekOpt;
  opts: WeekOpt[];
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onPick: (team: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0, width: 200, maxHeight: 280, ready: false });

  function place() {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 8;
    const gap = 6;
    const width = 200;
    const maxHeight = Math.min(360, Math.max(160, window.innerHeight - pad * 2));
    const spaceRight = window.innerWidth - r.right - gap - pad;
    const openRight = spaceRight >= width || spaceRight >= r.left - gap - pad;
    let left = openRight ? r.right + gap : r.left - width - gap;
    left = Math.min(Math.max(pad, left), window.innerWidth - width - pad);
    const menuH = Math.min(menuRef.current?.offsetHeight || maxHeight, maxHeight);
    let top = r.top;
    if (top + menuH > window.innerHeight - pad) {
      top = Math.max(pad, window.innerHeight - menuH - pad);
    }
    setPos({ top, left, width, maxHeight, ready: true });
  }

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const id = requestAnimationFrame(place);
    const onScroll = () => place();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  return (
    <div
      className={`surv-pick-drop${open ? ' is-focused' : ''}${selected ? '' : ' is-empty'}`}
      ref={wrapRef}
    >
      <PickSquare
        team={selectedOpt?.team}
        opp={selectedOpt?.opp}
        pct={selectedOpt?.pct}
        result={selectedOpt?.result}
        empty={selected ? undefined : `Week ${week}`}
      />
      <button
        type="button"
        className="surv-pick-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => (open ? onClose() : onOpen())}
      />
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="surv-pick-menu"
              role="listbox"
              aria-label={label}
              style={{
                top: pos.top,
                left: pos.left,
                minWidth: pos.width,
                maxHeight: pos.maxHeight,
                visibility: pos.ready ? 'visible' : 'hidden',
              }}
            >
              <button
                type="button"
                role="option"
                aria-selected={!selected}
                className={!selected ? 'is-active' : undefined}
                onClick={() => {
                  onPick('');
                  onClose();
                }}
              >
                Week {week}
              </button>
              {opts.map((opt) => (
                <button
                  key={opt.team}
                  type="button"
                  role="option"
                  aria-selected={opt.team === selected}
                  className={opt.team === selected ? 'is-active' : undefined}
                  onClick={() => {
                    onPick(opt.team);
                    onClose();
                  }}
                >
                  {optionLabel(opt)}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export default function SurvivorPicksView({ board, invert, mode }: { board: SurvivorBoard; invert: boolean; mode: SurvivorMode }) {
  const { prefs, ready, authenticated, patchPrefs } = useUserPrefs();
  const [localEntries, setLocalEntries] = useState<Entry[]>(() => loadEntries(mode));
  const [openKey, setOpenKey] = useState<string | null>(null);

  const accountEntries =
    authenticated && ready
      ? mode === 'win'
        ? prefs.survivorPicksWin
        : prefs.survivorPicksLose
      : null;

  const entries: Entry[] =
    accountEntries && accountEntries.length > 0
      ? accountEntries.map(parseEntry)
      : accountEntries
        ? [{ id: '1', lockedWeeks: [], chosen: [], startWeek: 1 }]
        : localEntries;

  useEffect(() => {
    setLocalEntries(loadEntries(mode));
  }, [mode]);

  const optionsByWeek = useMemo(() => {
    const map = new Map<number, WeekOpt[]>();
    for (const week of board.weeks) {
      const opts = board.seasonRows
        .map((row) => {
          const cell = row.cells.find((c) => c.week === week);
          const projPct = invert ? (cell?.losePct ?? null) : (cell?.winPct ?? null);
          const pct = cellPct(cell, invert);
          if (pct == null && projPct == null) return null;
          return {
            team: row.team,
            teamName: row.teamName,
            pct: pct ?? projPct ?? 0,
            projPct,
            opp: cell?.opp ?? '',
            result: cell?.result ?? null,
            score: cell?.score ?? null,
          } satisfies WeekOpt;
        })
        .filter((row): row is WeekOpt => row != null)
        .sort((a, b) => (b.projPct ?? b.pct) - (a.projPct ?? a.pct) || a.team.localeCompare(b.team));
      map.set(week, opts);
    }
    return map;
  }, [board.seasonRows, board.weeks, invert]);

  // Soft-lock unlocked chosen so survival % / path slots match the squares (not a silent BPA override).
  const bpaLocksByEntry = useMemo(
    () => entryBpaLocks(entries, board, invert, true),
    [entries, board, invert],
  );
  const { paths } = useMemo(
    () => buildEntryPaths(board.seasonRows, invert, bpaLocksByEntry),
    [board.seasonRows, invert, bpaLocksByEntry],
  );

  /** Hide week columns before the earliest entry start (mid-season tickets). */
  const firstVisibleWeek = Math.min(...entries.map((e) => e.startWeek ?? 1));
  const visibleWeeks = useMemo(
    () => board.weeks.filter((w) => w >= firstVisibleWeek),
    [board.weeks, firstVisibleWeek],
  );

  function write(next: Entry[]) {
    if (authenticated) {
      patchPrefs(mode === 'win' ? { survivorPicksWin: next } : { survivorPicksLose: next });
    } else {
      setLocalEntries(next);
      saveEntries(mode, next);
    }
  }

  const appliedBpaKey = useRef<string | null>(null);
  const appliedBpaParts = useRef<BpaTriggerParts | null>(null);
  useEffect(() => {
    if (authenticated && !ready) return;
    const parts = bpaTriggerParts(mode, board, entries, invert);
    const key = `${parts.boardKey}|${parts.lockKey}|${parts.elimKey}`;
    if (appliedBpaKey.current === key) return;
    const preserve = shouldPreserveUnlockedChosen(
      appliedBpaParts.current,
      parts,
      entries,
      board,
      invert,
    );
    appliedBpaKey.current = key;
    appliedBpaParts.current = parts;
    // Lock/unlock: keep unlocked picks. Elim / board advance / first load with a dead ticket:
    // rebuild leftovers so alive entries get a real Best Path (not a stale CLE soft-lock).
    const next = computeBpaEntries(entries, board, invert, preserve);
    if (chosenChanged(entries, next)) write(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- write/entries intentional on key only
  }, [authenticated, ready, mode, board, invert, entries]);

  function setPick(id: string, week: number, team: string) {
    write(
      entries.map((entry) => {
        if (entry.id !== id) return entry;
        if (isWeekLocked(entry, week)) return entry;
        const chosen = entry.chosen.slice();
        chosen[week - 1] = team;
        if (team) {
          const locked = lockedWeekSet(entry.lockedWeeks);
          for (let w = 1; w <= Math.max(chosen.length, board.weeks.length); w++) {
            if (w === week || locked.has(w)) continue;
            if (chosen[w - 1] === team) chosen[w - 1] = '';
          }
        }
        return { ...entry, chosen };
      }),
    );
  }

  function lockWeek(id: string, week: number) {
    write(
      entries.map((entry, i) => {
        if (entry.id !== id) return entry;
        const start = entry.startWeek ?? 1;
        if (week < start || isWeekLocked(entry, week)) return entry;
        const team =
          entry.chosen[week - 1] || paths[i]?.slots[week - 1]?.team || '';
        if (!team) return entry;
        const chosen = entry.chosen.slice();
        chosen[week - 1] = team;
        const nextLocked = lockedWeekSet(entry.lockedWeeks);
        nextLocked.add(week);
        for (let w = 1; w <= Math.max(chosen.length, board.weeks.length); w++) {
          if (w === week || nextLocked.has(w)) continue;
          if (chosen[w - 1] === team) chosen[w - 1] = '';
        }
        const lockedWeeks = [...nextLocked].sort((a, b) => a - b);
        return { ...entry, lockedWeeks, chosen };
      }),
    );
  }

  function unlockWeek(id: string, week: number) {
    write(
      entries.map((entry) => {
        if (entry.id !== id) return entry;
        const start = entry.startWeek ?? 1;
        if (week < start) return entry;
        const lockedWeeks = [...lockedWeekSet(entry.lockedWeeks)]
          .filter((w) => w !== week)
          .sort((a, b) => a - b);
        return { ...entry, lockedWeeks };
      }),
    );
  }

  function addEntry() {
    write([...entries, blankEntry(board.currentWeek)]);
  }

  function removeEntry(id: string) {
    if (entries.length <= 1) {
      write([{ id: entries[0]?.id ?? '1', lockedWeeks: [], chosen: [], startWeek: 1 }]);
      return;
    }
    write(entries.filter((entry) => entry.id !== id));
  }

  function applyBpa() {
    const next = computeBpaEntries(entries, board, invert, false);
    const parts = bpaTriggerParts(mode, board, next, invert);
    appliedBpaKey.current = `${parts.boardKey}|${parts.lockKey}|${parts.elimKey}`;
    appliedBpaParts.current = parts;
    write(next);
  }

  return (
    <div>
      <p className="subtitle">
        Click any unlocked week to pick a team, then lock it to freeze that week. You can lock future weeks first and
        run Best Path Available to refill around them (empty leftovers also refresh automatically when you open this tab,
        the board week advances, or locks change — your unlocked picks stay put; unlock keeps the team you chose).
        Unlock a week to edit it again. Leftover weeks are dealt across tickets so no row hoards every top side. Weeks
        before an entry’s start week are hidden. The number is that ticket’s chance of surviving the full slate (product
        of weekly odds; finished W/L count as 100%/0%). Independent weeks make long paths look small — we also show 1 in
        X.
      </p>
      <div className="surv-picks-toolbar">
        <button
          type="button"
          className="td-refresh"
          onClick={applyBpa}
          title="Recalculate leftover weeks across all tickets into an even split of the best remaining path"
        >
          Best Path Available
        </button>
      </div>
      <div className="sos-chart-wrap">
        <table className="sos-chart surv-season surv-picks-table">
          <thead>
            <tr>
              <th className="sos-chart-team">Entry</th>
              {visibleWeeks.map((w) => (
                <th key={w} className={w === board.currentWeek ? 'is-current' : undefined}>
                  <span className="surv-week-head">
                    <span className={`surv-current-label${w === board.currentWeek ? '' : ' is-ghost'}`}>
                      Current
                      <br />
                      Week
                    </span>
                    <span className="surv-week-num">{w}</span>
                  </span>
                </th>
              ))}
              <th className="surv-picks-end" aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {entries.map((entry, i) => {
              const path = paths[i];
              const startWeek = entry.startWeek ?? 1;
              const elimWeek = eliminatedAtWeek(
                entry.chosen,
                board.seasonRows,
                invert,
                startWeek,
              );
              const lockedSet = lockedWeekSet(entry.lockedWeeks);
              const used = new Set(
                entry.chosen
                  .map((team, idx) => {
                    const week = idx + 1;
                    if (elimWeek != null && week > elimWeek) return '';
                    return lockedSet.has(week) ? team : '';
                  })
                  .filter(Boolean),
              );
              return (
                <tr key={entry.id}>
                  <td className="sos-chart-team">
                    <div className="surv-entry-meta">
                      <strong>Entry {i + 1}</strong>
                      <span
                        className="subtitle"
                        title="Product of weekly win (or lose) odds. Finished weeks are 100% or 0%. Independent weeks → long products look small."
                      >
                        {formatSurviveProduct(path?.survive ?? null)} chance of survival
                      </span>
                      <button type="button" className="td-refresh" onClick={() => removeEntry(entry.id)}>
                        {entries.length <= 1 ? 'Clear' : 'Remove'}
                      </button>
                    </div>
                  </td>
                  {visibleWeeks.map((w) => {
                    if (w < startWeek || (elimWeek != null && w > elimWeek)) {
                      return (
                        <td key={w}>
                          <div className="surv-pick-cell">
                            <PickSquare empty="—" />
                            <LockControl locked={false} />
                          </div>
                        </td>
                      );
                    }
                    const slot = path?.slots[w - 1] ?? null;
                    const locked = lockedSet.has(w);
                    const chosenTeam = entry.chosen[w - 1] ?? '';
                    const weekOpts = optionsByWeek.get(w) ?? [];
                    const selected = chosenTeam || slot?.team || '';
                    const selectedOpt =
                      weekOpts.find((opt) => opt.team === selected) ??
                      (selected
                        ? {
                            team: selected,
                            teamName: selected,
                            pct: slot?.pct ?? 0,
                            projPct: null,
                            opp: slot?.opp ?? '',
                            result: slot?.result ?? null,
                            score: null,
                          }
                        : undefined);
                    if (locked) {
                      return (
                        <td key={w}>
                          <div className="surv-pick-cell">
                            {selectedOpt || selected ? (
                              <PickSquare
                                team={selectedOpt?.team ?? selected}
                                opp={selectedOpt?.opp}
                                pct={selectedOpt?.pct ?? slot?.pct}
                                result={selectedOpt?.result ?? slot?.result}
                                locked
                              />
                            ) : (
                              <PickSquare empty="—" />
                            )}
                            <LockControl
                              locked
                              onClick={() => unlockWeek(entry.id, w)}
                              title={`Unlock week ${w}`}
                              label={`Unlock week ${w}`}
                            />
                          </div>
                        </td>
                      );
                    }
                    const opts = weekOpts.filter((opt) => !used.has(opt.team) || opt.team === selected);
                    if (selected && !opts.some((opt) => opt.team === selected)) {
                      opts.unshift({
                        team: selected,
                        teamName: selected,
                        pct: selectedOpt?.pct ?? 0,
                        projPct: null,
                        opp: selectedOpt?.opp ?? '',
                        result: selectedOpt?.result ?? null,
                        score: null,
                      });
                    }
                    const dropKey = `${entry.id}-${w}`;
                    return (
                      <td key={w}>
                        <div className="surv-pick-cell">
                          <PickDrop
                            week={w}
                            label={`Entry ${i + 1} week ${w} team`}
                            selected={selected}
                            selectedOpt={opts.find((opt) => opt.team === selected) ?? selectedOpt}
                            opts={opts}
                            open={openKey === dropKey}
                            onOpen={() => setOpenKey(dropKey)}
                            onClose={() => setOpenKey((key) => (key === dropKey ? null : key))}
                            onPick={(team) => setPick(entry.id, w, team)}
                          />
                          <LockControl
                            locked={false}
                            disabled={!selected}
                            onClick={() => lockWeek(entry.id, w)}
                            title={selected ? `Lock week ${w}` : 'Pick a team first'}
                            label={selected ? `Lock week ${w}` : `Week ${w} unlocked`}
                          />
                        </div>
                      </td>
                    );
                  })}
                  <td className="surv-picks-end" aria-hidden="true" />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button type="button" className="surv-add" onClick={addEntry}>
        + Add entry
      </button>
    </div>
  );
}
