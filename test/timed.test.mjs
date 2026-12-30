import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { accents, daysOf, lineOf, packed, sundays } from '../tools/timed.mjs';
globalThis.window ??= globalThis; await import('../public/timed.js');
const { running, eased, leg, board, runs, number } = globalThis.Timed ?? window.Timed, read = f => JSON.parse(readFileSync(`public/nets/${f}.json`, 'utf8'));

test('days: weekdays, exceptions, and the last week goes on after the end', () => {
  const week = '1111100', cal = [{ id: 'U', week: [...week], start: '20260907', end: '20261231' }, { id: 'S', week: [...'0000001'], start: '20260907', end: '20261231' }];
  const { from, end, days } = daysOf(cal, [{ id: 'U', date: '20261230', type: '2' }, { id: 'S', date: '20261230', type: '1' }], '20261230', ['20261225', '20270101']);
  assert.equal(from, '20261229'); assert.equal(end, '20261231'); const on = (id, d) => days[id][number(d) - number(from)];
  assert.deepEqual([on('U', '20261229'), on('U', '20261230'), on('S', '20261230'), on('U', '20261231')], [true, false, true, true]);
  assert.deepEqual([on('U', '20270101'), on('S', '20270101')], [false, true]); // a holiday runs like a Sunday
  assert.deepEqual([on('U', '20270102'), on('S', '20270103'), on('U', '20270104')], [false, true, true]);
  assert.equal(days.U.length, number('20270301') - number(from)); // 60 days, and then nothing
  assert.equal(packed([true, false, false, false, true, true]), '8c'); assert.ok(runs('8c', 0) && !runs('8c', 1) && runs('8c', 5) && !runs('8c', 6) && !runs('8c', 99) && !runs('8c', -1));
});
const table = { from: '20261229', ends: '20261231', days: ['f', '4'], runs: [[0, 0, 100, 130, 300, 300]], ways: { w: [['a', 'b', 'c'], [[86300, 0, 1, '7'], [600, 0, 0]]] } }, D = number('20261229');
test('trains out there: also yesterday’s after midnight, and only on their days', () => {
  assert.deepEqual(running(table, D, 650).map(x => x.slice(0, 3)), [['w.600', 'w', 50]]);
  assert.deepEqual(running(table, D + 2, 50).map(x => [x[0], x[2]]), [['7.y', 150]]); assert.deepEqual(running(table, D + 1, 50), []);
  assert.deepEqual(running(table, D, 901), []);
});
test('between two stations: it stands, pulls away and slows down, and never goes back', () => {
  const t = table.runs[0]; assert.deepEqual([leg(t, 0), leg(t, 100), leg(t, 120), leg(t, 300)], [[0, 0], [1, 0], [1, 0], [2, 0]]);
  assert.ok(Math.abs(eased(50, 100) - 0.5) < 1e-9); assert.equal(eased(0, 100), 0); assert.ok(Math.abs(eased(100, 100) - 1) < 1e-9);
  let last = 0; for (let s = 0; s <= 170; s++) { const f = eased(s, 170); assert.ok(f >= last); last = f; }
});
test('what leaves a station: not from where it ends, and tomorrow’s first ones late at night', () => {
  assert.deepEqual(board(table, 'b', D, 700, 3600), [{ way: 'w', wait: 30, no: undefined }]); assert.deepEqual(board(table, 'c', D, 700, 3600), []);
  assert.deepEqual(board(table, 'a', D, 86000, 3600).map(x => x.wait), [1000]);
});
test('the Metrobus: a public holiday runs like the Sunday before it', () => {
  const days = { sun: ['20261129', '20261206', '20261213'], week: ['20261130', '20261201', '20261202', '20261207', '20261208', '20261209'] }, on = id => sundays(days, ['20261201', '20261208', '20261225']).filter(c => c.id === id).map(c => c.date).sort();
  assert.deepEqual(on('sun'), ['20261129', '20261201', '20261206', '20261208', '20261213']); assert.deepEqual(on('week'), ['20261130', '20261202', '20261207', '20261209']); // nothing after its end
});
test('CP: names with their accents, and suburban trains by their line', () => {
  assert.equal(accents('Porto Sao Bento'), 'Porto São Bento'); assert.equal(accents('Alcantara -  Mar'), 'Alcântara - Mar'); assert.equal(accents('Coimbra-B'), 'Coimbra-B');
  assert.deepEqual([['Lisboa Rossio', 'Sintra'], ['Leça do Balio', 'Ovar'], ['Porto São Bento', 'Marco de Canaveses'], ['Alverca', 'Sintra']].map(x => lineOf('U', ...x)), ['Sintra', 'Leixões', 'Marco', 'Sintra']); assert.equal(lineOf('IC', 'Faro', 'Lisboa Oriente'), 'IC');
});
test('the files: every train has its times, its days and its tracks, at a speed a train can have', () => {
  for (const [k, most] of [['cp', 220], ['mdp', 90], ['mts', 75], ['mm', 90]]) {
    const t = read(k + '-times'), { ways, stops, lines } = read(k), roads = Object.assign({}, ...readdirSync('public/nets').filter(f => f.startsWith(`ways-${k}`)).map(f => read(f.slice(0, -5)))), names = new Set(stops.map(s => s[0]));
    assert.deepEqual(Object.keys(t.ways).sort(), Object.keys(ways).sort()); if (k !== 'cp') assert.equal(lines.length, { mdp: 7, mts: 3, mm: 5 }[k]);
    const { sides } = globalThis.Nets.NETS[k]; if (sides) assert.ok(Object.keys(sides).every(l => lines.some(x => x[0] === l)), k); // each one that is drawn is there
    for (const [w, [ids, trips]] of Object.entries(t.ways)) {
      const [line, at] = roads[w]; assert.ok(typeof line === 'string' ? Array.isArray(roads[line][0]) : line.length > 3, w); assert.equal(at.length, ids.length * 3); assert.ok(ids.every((id, i) => names.has(id) && at[3 * i] === id), w); assert.ok(!/\s/.test(ways[w][0]));
      for (const [start, run, set] of trips) {
        const r = t.runs[run]; assert.ok(start >= 0 && r.length === ids.length * 2 && t.days[set], w);
        for (let i = 1; i < ids.length; i++) { const m = at[3 * i + 1] - at[3 * i - 2], s = r[2 * i] - r[2 * i - 1]; assert.ok(s > 0 && m / s * 3.6 < most, `${w} ${ids[i]}: ${m} m in ${s} s`); }
      }
    }
  }
});
