import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import PageLoading from '../components/PageLoading';
import PageTabs from '../components/PageTabs';
import PageTitle from '../components/PageTitle';
import SurvivorPicksView from '../components/SurvivorPicksView';
import { useUserPrefs } from '../hooks/useUserPrefs';
import { survivorLoseBadgeIcon, survivorWinBadgeIcon } from '../nav/homeFlyoutIcons';
import { getSurvivorBoard } from '../services/api';
import type {
  SurvivorBoard,
  SurvivorContextItem,
  SurvivorMode,
  SurvivorSeasonCell,
  SurvivorTaleOfTheTape,
  SurvivorTaleOfTheTapeWindowId,
  SurvivorWeekTeam,
} from '../types';
import { pctHeat } from '../utils/heatScale';

const TAPE_WINDOW_OPTIONS: Array<{ id: SurvivorTaleOfTheTapeWindowId; label: string }> = [
  { id: 'season', label: 'Season' },
  { id: 'last3', label: 'Last 3 games' },
  { id: 'last5', label: 'Last 5 games' },
];

const CHALK_TIP =
  'Chalk is driven by heavy favorites and high pool ownership — not always the smartest survivor play. A big favorite with a shaky or injured offense, or facing a must-win opponent that plays up, can still lose and take a huge cut of the pool with it.';

const views = [
  { id: 'week', label: 'List View' },
  { id: 'season', label: 'Season Grid' },
  { id: 'picks', label: 'Pick Assistant' },
];

function usedKey(mode: SurvivorMode): string {
  return mode === 'win' ? 'dsafd-survivor-win-v1' : 'dsafd-survivor-lose-v1';
}

function loadUsedLocal(mode: SurvivorMode): string[] {
  try {
    const raw = localStorage.getItem(usedKey(mode));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export default function SurvivorPage({ mode }: { mode: SurvivorMode }) {
  const { prefs, ready, authenticated, patchPrefs } = useUserPrefs();
  const [board, setBoard] = useState<SurvivorBoard | null>(null);
  const [week, setWeek] = useState<number | undefined>(undefined);
  const [view, setView] = useState('week');
  const [seasonSortWeek, setSeasonSortWeek] = useState<number | null>(null);
  const [seasonSortDir, setSeasonSortDir] = useState<'asc' | 'desc'>('desc');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [localUsed, setLocalUsed] = useState<string[]>(() => loadUsedLocal(mode));

  const used =
    authenticated && ready
      ? mode === 'win'
        ? prefs.survivorUsedWin
        : prefs.survivorUsedLose
      : localUsed;

  useEffect(() => {
    setLocalUsed(loadUsedLocal(mode));
    setWeek(undefined);
  }, [mode]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getSurvivorBoard(mode, week)
      .then((data) => {
        if (cancelled) return;
        setBoard(data);
        setError(null);
        if (week == null) setWeek(data.currentWeek);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, week]);

  function toggleUsed(team: string) {
    const prev = used;
    const next = prev.includes(team) ? prev.filter((t) => t !== team) : [...prev, team];
    if (authenticated) {
      patchPrefs(mode === 'win' ? { survivorUsedWin: next } : { survivorUsedLose: next });
    } else {
      localStorage.setItem(usedKey(mode), JSON.stringify(next));
      setLocalUsed(next);
    }
  }

  const invert = mode === 'lose';
  const title = mode === 'win' ? 'NFL Survivor' : 'NFL Survivor Loser';

  const weekRows = useMemo(() => {
    if (!board) return [];
    return [...board.week].sort((a, b) => {
      const au = used.includes(a.team) ? 1 : 0;
      const bu = used.includes(b.team) ? 1 : 0;
      if (au !== bu) return au - bu;
      if (a.bye !== b.bye) return a.bye ? 1 : -1;
      return (a.pickRank ?? 99) - (b.pickRank ?? 99);
    });
  }, [board, used]);

  const seasonRows = useMemo(() => {
    if (!board) return [];
    const rows = [...board.seasonRows];
    if (seasonSortWeek == null) return rows;
    const dir = seasonSortDir === 'asc' ? 1 : -1;
    return rows.sort((a, b) => {
      const av = seasonPct(a, seasonSortWeek, invert);
      const bv = seasonPct(b, seasonSortWeek, invert);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return (av - bv) * dir;
    });
  }, [board, seasonSortWeek, seasonSortDir, invert]);

  function onSeasonWeek(w: number) {
    setWeek(w);
    if (seasonSortWeek === w) {
      setSeasonSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSeasonSortWeek(w);
    setSeasonSortDir('desc');
  }

  if (loading && !board) return <PageLoading label="Scouting the board…" />;
  if (error && !board) return <p className="error">{error}</p>;
  if (!board) return null;

  const selectedWeek = week ?? board.currentWeek;
  const live = board.currentWeek === selectedWeek;
  const showLines = Boolean(board.weekHasLines) || live;

  return (
    <section className="panel">
      <div className="page-intro">
        <p className="crumb">
          <Link to="/strategy">Strategy</Link>
          <span aria-hidden="true"> › </span>
          {title}
        </p>
        <PageTitle
          badge={(mode === 'win' ? survivorWinBadgeIcon : survivorLoseBadgeIcon)(20)}
        >
          {title}
        </PageTitle>
        <p className="subtitle">
          {board.sourceNote} {board.lastUpdated ? board.lastUpdated.replace(/^Last updated:\s*/i, 'Updated ') : ''}
          Click a team code to mark it used.
        </p>
      </div>
      <PageTabs tabs={views} active={view} onChange={setView} label="Survivor view" />
      {view !== 'picks' && (
      <>
      <div className="surv-weeks-wrap">
        <div className="surv-weeks-label">NFL Weeks:</div>
        <div className="surv-weeks" role="tablist" aria-label="NFL Weeks">
          {board.weeks.map((w) => (
            <button
              key={w}
              type="button"
              className={`surv-week-box${selectedWeek === w ? ' active' : ''}`}
              onClick={() => setWeek(w)}
            >
              {w}
            </button>
          ))}
        </div>
      </div>
      <div className="surv-picks-board">
        <div className="surv-picks-group surv-picks-top">
          <h3 className="surv-picks-label">Top Picks</h3>
          <div className="surv-picks">
            {board.picks
              .filter((p) => !used.includes(p.team))
              .slice(0, 3)
              .map((p) => (
                <PickCard
                  key={p.team}
                  row={p}
                  invert={invert}
                  showLines={showLines}
                  onToggle={() => toggleUsed(p.team)}
                />
              ))}
          </div>
        </div>
        {board.contrarian && !used.includes(board.contrarian.team) ? (
          <div className="surv-picks-group surv-picks-contra">
            <h3 className="surv-picks-label">Contrarian Pick</h3>
            <div className="surv-picks">
              <PickCard
                row={board.contrarian}
                invert={invert}
                showLines={showLines}
                onToggle={() => toggleUsed(board.contrarian!.team)}
                variant="contrarian"
              />
            </div>
          </div>
        ) : null}
      </div>
      </>
      )}

      {view === 'week' && (
        <>
          <div className="sos-table-wrap">
            <table className="data-table surv-table">
              <thead>
                <tr>
                  <th>Rk</th>
                  <th>Team</th>
                  <th>Matchup</th>
                  <th title="Tale of the Tape">Cmp</th>
                  <th>{invert ? 'Lose' : 'PG win'}</th>
                  <th title="Rest / travel / weather / injury overlay (±4 cap)">Ctx</th>
                  {showLines && <th>Mkt</th>}
                  {showLines && <th>ML</th>}
                  {showLines && <th>Spread</th>}
                  {showLines && <th>Pop</th>}
                  {showLines && <th>EV</th>}
                  <th>FV</th>
                </tr>
              </thead>
              <tbody>
                {weekRows.map((row) => {
                  const colSpan = showLines ? 12 : 8;
                  return (
                    <WeekRow
                      key={row.team}
                      row={row}
                      invert={invert}
                      showLines={showLines}
                      colSpan={colSpan}
                      used={used.includes(row.team)}
                      onToggle={() => toggleUsed(row.team)}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
          {!showLines && (
            <p className="subtitle">
              Lines, popularity, and EV are stored when a week is current. Week {selectedWeek} only has
              projected win odds — open a week that was pulled while live for the full board.
            </p>
          )}
          {showLines && !live && (
            <p className="subtitle">
              Showing the Mkt / ML / Pop / EV board saved when week {selectedWeek} was current.
            </p>
          )}
        </>
      )}

      {view === 'picks' && <SurvivorPicksView board={board} invert={invert} mode={mode} />}

      {view === 'season' && (
        <div className="sos-chart-wrap">
          <table className="sos-chart surv-season">
            <thead>
              <tr>
                <th className="sos-chart-team">Team</th>
                {board.weeks.map((w) => {
                  const isCurrent = w === board.currentWeek;
                  const sortActive = (seasonSortWeek ?? week) === w;
                  return (
                    <th key={w} className={isCurrent ? 'is-current' : undefined}>
                      <span className="surv-week-head">
                        <span className={`surv-current-label${isCurrent ? '' : ' is-ghost'}`}>
                          Current
                          <br />
                          Week
                        </span>
                        <button
                          type="button"
                          className={`sos-sort${sortActive ? ' active' : ''}`}
                          onClick={() => onSeasonWeek(w)}
                        >
                          {w}
                          {seasonSortWeek === w
                            ? seasonSortDir === 'desc'
                              ? ' ↓'
                              : ' ↑'
                            : ''}
                        </button>
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {seasonRows.map((row) => (
                <tr key={row.team} className={used.includes(row.team) ? 'is-used' : undefined}>
                  <td className="sos-chart-team">
                    <button type="button" className="surv-team" onClick={() => toggleUsed(row.team)}>
                      <span className="sos-team-code">{row.team}</span>
                      <span className="sos-team-name">{row.teamName}</span>
                    </button>
                  </td>
                  {row.cells.map((cell) => (
                    <td key={cell.week}>
                      <SeasonCell cell={cell} invert={invert} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function pctFor(row: SurvivorWeekTeam, invert: boolean): number | null {
  return invert ? row.pgLosePct : row.pgWinPct;
}

function itemsFor(row: SurvivorWeekTeam): SurvivorContextItem[] {
  if (row.contextItems?.length) return row.contextItems;
  return [
    ...row.gameNotes.map((label, i) => ({
      id: `game${i}`,
      label,
      points: 0,
      about: 'slate' as const,
    })),
    ...(row.contextNotes ?? []).map((label, i) => ({
      id: `legacy${i}`,
      label,
      points: 0,
      about: 'self' as const,
    })),
  ];
}

function PickCard({
  row,
  invert,
  showLines,
  onToggle,
  variant = 'top',
}: {
  row: SurvivorWeekTeam;
  invert: boolean;
  showLines: boolean;
  onToggle: () => void;
  variant?: 'top' | 'contrarian';
}) {
  const pct = pctFor(row, invert);
  const items = itemsFor(row).filter((i) => i.about !== 'slate' || i.points !== 0);
  const pros = items.filter((i) => i.points > 0);
  const cons = items.filter((i) => i.points < 0);
  const slate = itemsFor(row).filter((i) => i.about === 'slate');
  const isChalk = Boolean(row.chalk) && variant === 'top';

  return (
    <button
      type="button"
      className={`surv-pick${variant === 'contrarian' ? ' is-contrarian' : ''}${isChalk ? ' is-chalk' : ''}`}
      onClick={onToggle}
    >
      <div className="surv-pick-head">
        <div className="surv-pick-title">
          <strong>
            {variant === 'contrarian' ? row.teamName : `#${row.pickRank} ${row.teamName}`}
          </strong>
          <span className="surv-pick-match">{row.matchupLabel || row.opponent}</span>
        </div>
        <div className="surv-pick-pct-row">
          <span className="surv-chip surv-pick-pct" style={pctHeat(pct)}>
            {pct != null ? `${pct}%` : '—'}
          </span>
          {isChalk ? (
            <span className="surv-pill is-warn surv-chalk" title={CHALK_TIP}>
              Chalk
              <span className="surv-info" aria-label={CHALK_TIP}>
                i
              </span>
            </span>
          ) : null}
        </div>
      </div>
      <div className="surv-pick-meta">
        {showLines && row.ev != null ? <span className="surv-pill">EV {row.ev.toFixed(2)}</span> : null}
        {showLines && row.popularityPct != null ? (
          <span className={`surv-pill${isChalk ? ' is-warn' : ''}`}>{row.popularityPct}% owned</span>
        ) : null}
        {row.futureValue != null ? <span className="surv-pill">FV {row.futureValue}</span> : null}
        {variant === 'contrarian' ? <span className="surv-pill is-alt">Low ownership</span> : null}
      </div>
      {(pros.length > 0 || cons.length > 0 || slate.length > 0) && (
        <ul className="surv-pick-bullets">
          {pros.map((i) => (
            <li key={i.id} className="is-pro">
              {i.label}
            </li>
          ))}
          {cons.map((i) => (
            <li key={i.id} className="is-con">
              {i.label}
            </li>
          ))}
          {slate.map((i) => (
            <li key={i.id} className="is-slate">
              {i.label}
            </li>
          ))}
        </ul>
      )}
    </button>
  );
}

function noteLabel(item: SurvivorContextItem, oppCode: string): string {
  if (item.about !== 'opp') return item.label;
  return item.label.startsWith(`${oppCode}:`) || item.label.startsWith('Opp ')
    ? item.label
    : `${oppCode}: ${item.label}`;
}

function CompareIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M3.5 2.5h3v11h-3zm6 0h3v11h-3zM2 4.5h1.2v7H2zm9.8 0H13v7h-1.2z"
      />
      <path
        fill="currentColor"
        d="M6.2 7.2h3.6v1.6H6.2z"
        opacity="0.85"
      />
    </svg>
  );
}

function TaleOfTheTapePanel({ tape }: { tape: SurvivorTaleOfTheTape }) {
  const [windowId, setWindowId] = useState<SurvivorTaleOfTheTapeWindowId>('season');
  const windows = tape.windows;
  const active =
    windows?.[windowId]?.available && windows[windowId].rows.length
      ? windows[windowId]
      : windows?.season?.available
        ? windows.season
        : {
            available: true,
            leftRecord: tape.left.record,
            rightRecord: tape.right.record,
            rows: tape.rows,
          };
  const leftRecord = active.leftRecord || tape.left.record;
  const rightRecord = active.rightRecord || tape.right.record;

  return (
    <div className="surv-tape">
      <div className="surv-tape-toolbar">
        <label className="surv-tape-window">
          <span className="surv-tape-window-label">Window</span>
          <select
            value={windows?.[windowId]?.available ? windowId : 'season'}
            onChange={(e) => setWindowId(e.target.value as SurvivorTaleOfTheTapeWindowId)}
            aria-label="Tale of the Tape window"
          >
            {TAPE_WINDOW_OPTIONS.map((opt) => (
              <option
                key={opt.id}
                value={opt.id}
                disabled={opt.id !== 'season' && !windows?.[opt.id]?.available}
              >
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="surv-tape-head">
        <div className="surv-tape-side is-left">
          <strong>{tape.left.teamName}</strong>
          <span>({leftRecord})</span>
        </div>
        <div className="surv-tape-title">Tale of the Tape</div>
        <div className="surv-tape-side is-right">
          <strong>{tape.right.teamName}</strong>
          <span>({rightRecord})</span>
        </div>
      </div>
      <div className="surv-tape-rows">
        {active.rows.map((r) => (
          <div key={r.key} className="surv-tape-row">
            <span className={`surv-tape-val is-left${r.better === 'left' ? ' is-best' : ''}`}>
              {r.left}
            </span>
            <span className="surv-tape-label">{r.label}</span>
            <span className={`surv-tape-val is-right${r.better === 'right' ? ' is-best' : ''}`}>
              {r.right}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function WeekRow({
  row,
  invert,
  showLines,
  colSpan,
  used,
  onToggle,
}: {
  row: SurvivorWeekTeam;
  invert: boolean;
  showLines: boolean;
  colSpan: number;
  used: boolean;
  onToggle: () => void;
}) {
  const [tapeOpen, setTapeOpen] = useState(false);
  const oppCode = row.opponent?.replace(/^@/, '') || 'Opp';
  const items = itemsFor(row).map((i) => ({ ...i, label: noteLabel(i, oppCode) }));
  const pros = items.filter((i) => i.points > 0);
  const cons = items.filter((i) => i.points < 0);
  const slate = items.filter((i) => i.points === 0);
  const hasNotes = pros.length > 0 || cons.length > 0 || slate.length > 0;
  const adj = row.bye ? null : row.contextAdj;
  const tape = row.taleOfTheTape;
  const canCompare = Boolean(tape && !row.bye);

  return (
    <>
      <tr className={used ? 'is-used' : row.recommended || row.contrarian ? 'is-rec' : undefined}>
        <td>{row.bye ? '—' : row.pickRank}</td>
        <td>
          <button type="button" className="surv-team" onClick={onToggle}>
            <span className="sos-team-code">{row.team}</span>
            <span className="sos-team-name">{row.teamName}</span>
            {used ? ' · used' : ''}
            {row.contrarian && !used ? ' · contrarian' : ''}
          </button>
        </td>
        <td>
          <span className="surv-matchup-cell">
            {row.bye ? 'BYE' : row.matchupLabel || row.opponent}
          </span>
        </td>
        <td className="surv-cmp-cell">
          {canCompare ? (
            <button
              type="button"
              className={`surv-cmp-btn${tapeOpen ? ' is-open' : ''}`}
              aria-expanded={tapeOpen}
              aria-label={`Tale of the Tape: ${row.team} vs ${oppCode}`}
              title="Tale of the Tape"
              onClick={() => setTapeOpen((v) => !v)}
            >
              <CompareIcon />
            </button>
          ) : (
            '—'
          )}
        </td>
        <td>
          <span className="surv-chip" style={pctHeat(pctFor(row, invert))}>
            {row.bye ? '—' : `${pctFor(row, invert)}%`}
          </span>
        </td>
        <td>
          {adj == null ? (
            '—'
          ) : (
            <span className={`surv-adj${adj > 0 ? ' is-pro' : adj < 0 ? ' is-con' : ' is-slate'}`}>
              {adj > 0 ? '+' : ''}
              {adj}
            </span>
          )}
        </td>
        {showLines && <td>{row.marketWinPct != null ? `${row.marketWinPct}%` : '—'}</td>}
        {showLines && <td>{row.moneyline || '—'}</td>}
        {showLines && <td>{row.spread != null ? row.spread : '—'}</td>}
        {showLines && <td>{row.popularityPct != null ? `${row.popularityPct}%` : '—'}</td>}
        {showLines && <td>{row.ev != null ? row.ev.toFixed(2) : '—'}</td>}
        <td>{row.futureValue != null ? row.futureValue : '—'}</td>
      </tr>
      {hasNotes && !row.bye ? (
        <tr className={`surv-notes-row${used ? ' is-used' : ''}`}>
          <td colSpan={colSpan}>
            <div className="surv-notes-grid">
              <NoteCol title="Pros" items={[...pros, ...slate]} empty="—" />
              <NoteCol title="Cons" items={cons} empty="—" />
            </div>
          </td>
        </tr>
      ) : null}
      {tapeOpen && tape && !row.bye ? (
        <tr className={`surv-tape-row-wrap${used ? ' is-used' : ''}`}>
          <td colSpan={colSpan}>
            <TaleOfTheTapePanel tape={tape} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function NoteCol({
  title,
  items,
  empty = '—',
}: {
  title: string;
  items: SurvivorContextItem[];
  empty?: string;
}) {
  return (
    <div className="surv-notes-col">
      <div className="surv-notes-head">{title}</div>
      {items.length === 0 ? (
        <p className="surv-notes-empty">{empty}</p>
      ) : (
        <ul className="surv-notes-list">
          {items.map((i) => (
            <li
              key={i.id}
              className={i.points > 0 ? 'is-pro' : i.points < 0 ? 'is-con' : 'is-slate'}
            >
              {i.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function seasonPct(row: { cells: SurvivorSeasonCell[] }, week: number, invert: boolean): number | null {
  const cell = row.cells.find((c) => c.week === week);
  if (!cell || cell.bye) return null;
  const pct = invert ? cell.losePct : cell.winPct;
  return pct ?? null;
}

function seasonHeat(cell: SurvivorSeasonCell, invert: boolean): number | null {
  const pct = invert ? cell.losePct : cell.winPct;
  return pct ?? null;
}

function SeasonCell({ cell, invert }: { cell: SurvivorSeasonCell; invert: boolean }) {
  if (cell.bye) {
    return <div className="sos-match bye">BYE</div>;
  }
  const pct = invert ? cell.losePct : cell.winPct;
  const resultBit = cell.result ? [cell.result, cell.score].filter(Boolean).join(' ') : '';
  return (
    <div
      className={`sos-match${cell.result ? ` surv-season-final is-${cell.result === 'W' ? 'win' : 'loss'}` : ''}`}
      style={pctHeat(seasonHeat(cell, invert))}
      title={[cell.opp, pct != null ? `${pct}%` : null, resultBit].filter(Boolean).join(' · ')}
    >
      <span className="sos-match-opp">{cell.opp}</span>
      {pct != null ? <span>{pct}</span> : null}
      {resultBit ? <span className="surv-score">{resultBit}</span> : null}
      {pct == null && !resultBit ? <span>—</span> : null}
    </div>
  );
}
