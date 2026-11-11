import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { getUserPrefs, updateUserPrefs, type UserPrefs } from '../services/api';

const emptyPrefs = (): UserPrefs => ({
  survivorUsedWin: [],
  survivorUsedLose: [],
  survivorPicksWin: [],
  survivorPicksLose: [],
  tdStreak: { used: [], altUsed: [], slots: {}, locked: [] },
  cheatSheet: { picked: [], highlighted: [], mine: [], boardsCollapsed: false },
});

/** Load / patch account prefs (Mongo). No-ops while logged out. */
export function useUserPrefs() {
  const { user, token } = useAuth();
  const [prefs, setPrefs] = useState<UserPrefs>(emptyPrefs);
  const [ready, setReady] = useState(false);
  const saveTimer = useRef<number | null>(null);
  const latest = useRef(prefs);
  latest.current = prefs;

  useEffect(() => {
    let cancelled = false;
    if (!user || !token) {
      setPrefs(emptyPrefs());
      setReady(false);
      return;
    }
    setReady(false);
    getUserPrefs()
      .then(async (data) => {
        if (cancelled) return;
        const migrated = maybeMigrateLocalStorage(data);
        if (migrated) {
          const saved = await updateUserPrefs(migrated);
          if (cancelled) return;
          setPrefs(saved);
        } else {
          setPrefs(data);
        }
        setReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        setPrefs(emptyPrefs());
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [user, token]);

  const patchPrefs = useCallback(
    (partial: Partial<UserPrefs>) => {
      setPrefs((prev) => {
        const next: UserPrefs = {
          ...prev,
          ...partial,
          tdStreak: partial.tdStreak ? { ...prev.tdStreak, ...partial.tdStreak } : prev.tdStreak,
          cheatSheet: partial.cheatSheet
            ? { ...prev.cheatSheet, ...partial.cheatSheet }
            : prev.cheatSheet,
        };
        latest.current = next;
        return next;
      });
      if (!user || !token) return;
      if (saveTimer.current != null) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        void updateUserPrefs(latest.current).catch(() => {
          /* keep local state; next edit retries */
        });
      }, 400);
    },
    [user, token]
  );

  useEffect(() => {
    return () => {
      if (saveTimer.current != null) window.clearTimeout(saveTimer.current);
    };
  }, []);

  return { prefs, ready, authenticated: !!user, patchPrefs };
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function prefsAreEmpty(p: UserPrefs): boolean {
  return (
    p.survivorUsedWin.length === 0 &&
    p.survivorUsedLose.length === 0 &&
    p.survivorPicksWin.length === 0 &&
    p.survivorPicksLose.length === 0 &&
    p.tdStreak.used.length === 0 &&
    p.tdStreak.altUsed.length === 0 &&
    Object.keys(p.tdStreak.slots).length === 0 &&
    p.tdStreak.locked.length === 0 &&
    p.cheatSheet.picked.length === 0 &&
    p.cheatSheet.highlighted.length === 0 &&
    p.cheatSheet.mine.length === 0
  );
}

/** One-time lift of browser localStorage into the account when Mongo prefs are empty. */
function maybeMigrateLocalStorage(current: UserPrefs): UserPrefs | null {
  if (!prefsAreEmpty(current)) return null;
  const FLAG = 'blitz-prefs-migrated-v1';
  if (localStorage.getItem(FLAG) === '1') return null;

  const survivorUsedWin = readJson<string[]>('dsafd-survivor-win-v1', []);
  const survivorUsedLose = readJson<string[]>('dsafd-survivor-lose-v1', []);
  const survivorPicksWin = readJson('dsafd-survivor-win-picks-v1', [] as UserPrefs['survivorPicksWin']);
  const survivorPicksLose = readJson(
    'dsafd-survivor-lose-picks-v1',
    [] as UserPrefs['survivorPicksLose']
  );
  const tdRaw = readJson('dsafd-td-streak-v1', {} as Partial<UserPrefs['tdStreak']>);
  const cheatSheet = readJson('dsafd-cheatsheet-v1', emptyPrefs().cheatSheet);

  const next: UserPrefs = {
    survivorUsedWin: Array.isArray(survivorUsedWin) ? survivorUsedWin.map(String) : [],
    survivorUsedLose: Array.isArray(survivorUsedLose) ? survivorUsedLose.map(String) : [],
    survivorPicksWin: Array.isArray(survivorPicksWin) ? survivorPicksWin : [],
    survivorPicksLose: Array.isArray(survivorPicksLose) ? survivorPicksLose : [],
    tdStreak: {
      used: Array.isArray(tdRaw.used) ? tdRaw.used.map(String) : [],
      altUsed: Array.isArray(tdRaw.altUsed) ? tdRaw.altUsed.map(String) : [],
      slots:
        tdRaw.slots && typeof tdRaw.slots === 'object' && !Array.isArray(tdRaw.slots)
          ? Object.fromEntries(Object.entries(tdRaw.slots).map(([k, v]) => [k, String(v)]))
          : {},
      locked: Array.isArray(tdRaw.locked) ? tdRaw.locked.map(String) : [],
    },
    cheatSheet: {
      picked: Array.isArray(cheatSheet.picked) ? cheatSheet.picked.map(String) : [],
      highlighted: Array.isArray(cheatSheet.highlighted)
        ? cheatSheet.highlighted.map(String)
        : [],
      mine: Array.isArray(cheatSheet.mine) ? cheatSheet.mine.map(String) : [],
      boardsCollapsed: cheatSheet.boardsCollapsed === true,
    },
  };

  if (prefsAreEmpty(next)) {
    localStorage.setItem(FLAG, '1');
    return null;
  }
  localStorage.setItem(FLAG, '1');
  return next;
}
