import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertUniquePoolgeniusTeams,
  dedupePoolgeniusTeams,
} from './poolgeniusSnapshot';

describe('assertUniquePoolgeniusTeams', () => {
  it('accepts a normal 32-team grid', () => {
    const teams = Array.from({ length: 32 }, (_, i) => ({ team: `T${i}` }));
    assert.doesNotThrow(() => assertUniquePoolgeniusTeams(teams));
  });

  it('rejects duplicate team codes', () => {
    const teams = [
      ...Array.from({ length: 30 }, (_, i) => ({ team: `T${i}` })),
      { team: 'CIN' },
      { team: 'CIN' },
    ];
    assert.throws(() => assertUniquePoolgeniusTeams(teams), /duplicate teams/);
  });

  it('rejects oversized grids', () => {
    const teams = Array.from({ length: 42 }, (_, i) => ({ team: `T${i}` }));
    assert.throws(() => assertUniquePoolgeniusTeams(teams), /got 42/);
  });
});

describe('dedupePoolgeniusTeams', () => {
  it('keeps one row per team and merges weekBoards', () => {
    const teams = [
      { team: 'cin', weekBoards: { '11': { pgWinPct: 72 } }, matchupLabel: 'at WAS' },
      {
        team: 'CIN',
        weekBoards: { '12': { pgWinPct: 79 } },
        matchupLabel: 'vs. NO',
      },
    ];
    const out = dedupePoolgeniusTeams(teams);
    assert.equal(out.length, 1);
    assert.equal(out[0].team, 'CIN');
    assert.equal(out[0].matchupLabel, 'vs. NO');
    assert.deepEqual(Object.keys(out[0].weekBoards ?? {}).sort(), ['11', '12']);
  });
});
