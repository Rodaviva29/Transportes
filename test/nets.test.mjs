import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readHub, readSTCP, readSMTUC, readBikes, wayOf } from '../src/transit.js';
import { along, fit, lay } from '../tools/nets.mjs';
const { NETS, PLACES, FEEDS, chunk, placeAt, within, meets, bikesOf, kx } = globalThis.Nets, NOW = 1798650000, iso = new Date((NOW - 20) * 1000).toISOString();

test('places: the middle of each is in it, and between two the nearer one wins', () => {
  for (const [id, p] of Object.entries(PLACES)) assert.equal(placeAt(...p.at), id);
  assert.equal(placeAt(-8.6, 40.99), 'porto'); assert.equal(placeAt(-8.6, 40.7), 'aveiro'); assert.equal(placeAt(-7.9, 38.57), null);
});
test('nets: every one has a place and a feed, and no name that breaks the ids of the layers', () => {
  for (const [k, n] of Object.entries(NETS)) { assert.ok(PLACES[n.place]); assert.match(k, /^[a-z]+$/); assert.equal(!Object.keys(n.feeds).length, !!n.timed, 'nobody is asked about what goes by the timetable'); }
  for (const f of Object.values(FEEDS)) assert.ok(meets(f.area, PLACES[NETS[f.net].place].area));
  assert.equal(within([0, 0, 1, 1], 0.5, 0.5), true); assert.ok(Math.abs(kx('madeira') - 93740) < 60);
  assert.deepEqual(['t05', 'b379', '101'].map(bikesOf), ['tuba', 'bora', 'gira']);
});
test('the hub: each operator to its own net, and two companies never share a number', () => {
  const v = o => ({ agency_id: 'KJTOU', vehicle_id: '[KJTOU]1-184', pattern_id: '[KJTOU]rt:5002:0:2', longitude: -8.604, latitude: 41.184, created_at: (NOW - 20) * 1000, stop_id: 'prg:prt:33', ...o });
  const out = readHub({ data: [v(), v({ agency_id: '1H6XC', vehicle_id: '[1H6XC]1-184' }), v({ agency_id: 'G8N1G' }), v({ longitude: -3.7, latitude: 40.4 }), v({ agency_id: '7NTB1', vehicle_id: '[7NTB1]14030', pattern_id: '[7NTB1]A_1_1', longitude: -9.1487, latitude: 38.7446, stop_id: null })] }, ['unir', 'fertagus'], NOW);
  assert.deepEqual(out.unir.map(x => x[0]), ['KJTOU-1-184', '1H6XC-1-184']);
  assert.deepEqual(out.unir[0], ['KJTOU-1-184', -8.604, 41.184, '5002:0:2', NOW - 20, 'prg:prt:33']);
  assert.deepEqual(out.fertagus, [['14030', -9.1487, 38.7446, 'A_1_1', NOW - 20, '']]);
  assert.throws(() => readHub({}, ['unir'], NOW));
});
test('STCP and SMTUC: the way is in the name of the trip', () => {
  const s = { fleetVehicleId: '1834', annotations: ['stcp:route:107', 'stcp:nr_viagem:107_0_1|355|D6|T1|N24', 'stcp:sentido:0'], location: { coordinates: [-8.5785, 41.15937] }, observationDateTime: iso };
  assert.deepEqual(readSTCP([s, { ...s, annotations: [] }, { ...s, location: null }], NOW), [['1834', -8.5785, 41.15937, '107_0_1', NOW - 20, '']]);
  const c = { vehicleId: '142', tripId: '13P_0_1|D5|1655_1715|C308|S85|V85', stopId: '2111', observedAt: iso, locations: [{ lat: 40.20726, lon: -8.45442 }] };
  assert.deepEqual(readSMTUC({ data: [c, { ...c, locations: [] }] }, NOW), [['142', -8.45442, 40.20726, '13P_0_1', NOW - 20, '2111']]);
  assert.equal(wayOf.aveirobus('L10_V02_0_24_1630_2026-12-30'), 'L10_V02_0'); assert.equal(wayOf.tub('no such trip', '24', 1), '24/');
});
test('shared bikes in the common format, with docks and without', () => {
  const info = (id, name, more) => ({ data: { stations: [{ station_id: id, name, lat: 41.5417, lon: -8.6058, ...more }] } });
  assert.deepEqual(readBikes('tuba', info('246', '06 - Alcaides Faria II'), { data: { stations: [{ station_id: '246', num_bikes_available: 3, num_docks_available: 0, is_installed: true, is_renting: true, last_reported: NOW - 60 }] } }, NOW), { t06: [3, 0, null, NOW - 60, 0, 'Alcaides Faria II', -8.6058, 41.5417, 0] });
  const b = readBikes('bora', info('379', [{ text: 'Town', language: 'en' }, { text: 'Vila', language: 'pt' }], { lat: 40.8146, lon: -7.53482, capacity: 5 }), { data: { stations: [{ station_id: '379', num_vehicles_available: 3, num_docks_available: 2, is_installed: true, is_renting: false, last_reported: iso }] } }, NOW);
  assert.deepEqual(b.b379, [3, 2, null, NOW - 20, 1, 'Vila', -7.53482, 40.8146, 5]);
  assert.throws(() => readBikes('bora', { data: { stations: [] } }, {}, NOW));
});

// a street of 1 km out and back, 1 m to a hundred-thousandth of a degree or so
const M = 1e-5, line = [[0, 0], [1000 * M, 0], [1000 * M, 20 * M], [0, 20 * M]], KX = 100000;
test('stops along a line that comes back by the same street', () => {
  const r = along(line, [[100 * M, -5 * M], [900 * M, -5 * M], [900 * M, 25 * M], [100 * M, 25 * M]], KX);
  assert.deepEqual(r.at.map(x => Math.round(x / 50) * 50), [100, 900, 1100, 1900]);
  assert.equal(along(line, [[100 * M, 0], [500 * M, 900 * M]], KX), null);
  const lax = along(line, [[100 * M, 0], [300 * M, 900 * M], [500 * M, 0]], KX, null, 90, 0.4); assert.ok(Math.abs(lax.at[1] - 300) < 5); // one far away goes between its neighbours
});
test('the way of a bus: stops in order, and nothing when it can’t be told', () => {
  const part = fit([[[0, 0], [1000 * M, 0]]], [[100 * M, 0], [600 * M, 0]], KX); assert.deepEqual(part.map(p => Math.round(p[0] / M)), [70, 630]); // cut between its points, not at the last one before
  const [steps, stops] = lay(line.map(p => [...p, 0]), [['a', 0, 0, [100 * M, 0]], ['b', 0, 60, [900 * M, 0]], ['c', 0, 200, [100 * M, 20 * M]]], KX);
  assert.deepEqual(steps.slice(0, 4), [0, 0, 1000, 0]); assert.deepEqual([stops[0], stops[3], stops[6]], ['a', 'b', 'c']); assert.ok(stops[1] < stops[4] && stops[4] < stops[7]);
  assert.equal(lay([], [['a', 0, 0, [0, 0]], ['b', 0, 9, [M, 0]]], KX), null);
  assert.equal(fit([[[0, 500 * M], [1000 * M, 500 * M]], line], [[100 * M, 0], [600 * M, 0]], KX).length >= 0, true); assert.equal(fit([[[0, 500 * M], [1000 * M, 500 * M]]], [[100 * M, 0], [600 * M, 0]], KX), null);
});
test('the files of each net are there, and say where each line goes', () => {
  for (const [k, n] of Object.entries(NETS)) if (n.kind !== 'bikes' && k !== 'carris') for (const f of k === 'cm' ? ['cm1', 'cm2', 'cm3', 'cm4'] : [k]) {
    const { ways, stops } = JSON.parse(readFileSync(`public/nets/${f}.json`, 'utf8')); assert.ok(stops.length > 5);
    for (const [w, [name, head]] of Object.entries(ways)) assert.ok(name && typeof head === 'string', `${f} ${w}`);
    const roads = {}, all = Object.keys(ways), have = all.filter(w => { const c = chunk(k, w); if (!(c in roads)) roads[c] = existsSync(`public/nets/${c}.json`) ? JSON.parse(readFileSync(`public/nets/${c}.json`, 'utf8')) : {}; return roads[c][w]; });
    assert.ok(have.length > all.length * (k === 'smtuc' || k === 'flavia' ? 0.75 : 0.9), `${f}: ${have.length} of ${all.length}`);
    for (const w of have) { const [line, at, more] = roads[chunk(k, w)][w]; assert.ok(line.length > 3 && more >= 0, w); for (let i = 3; i < at.length; i += 3) assert.ok(at[i + 1] >= at[i - 2] && at[i + 2] >= at[i - 1], `${f} ${w}`); }
  }
});
