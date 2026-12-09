import fs from 'fs';
const src = fs.readFileSync('scripts/enrichment/fetch-player-status.ts', 'utf8');
const all = [...src.matchAll(/isUnitMetaRow/g)].map((m) => m.index);
console.log('all idxs', all);
const fnLine = src.split(/\n/).find((l) => l.includes('function isUnit'));
console.log('fnLine', JSON.stringify(fnLine));
console.log('has function keyword nearby', /function\s+isUnitMetaRow/.test(src));

// Simulate: import the module via tsx child is hard; instead eval the function from source
const DEF_POS = new Set(['DE']);
const OL_POS = new Set(['OT']);
function isUnitMetaRow(position, unit) {
  const pos = (position ?? '').toUpperCase();
  if (DEF_POS.has(pos) || OL_POS.has(pos)) return true;
  return unit === 'defense' || unit === 'offense' || unit === 'injuredReserveOrOut';
}
console.log('local call', isUnitMetaRow('DE', 'defense'));
