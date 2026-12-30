// Makes what the map needs that isn't live for every place of public/nets.js but the middle of Lisbon, which is tools/around.mjs's: the name of each line and
// where it ends, the way it goes and its stops. Writes public/nets/. Run it again when a timetable changes: node tools/nets.mjs
// `node tools/nets.mjs <folder>` keeps the downloads there and uses them again; `node tools/nets.mjs <folder> stcp,tub` makes only those.
// What can't be made now stays as it was, so one operator that is down doesn't stop the others.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AGENCY, bare, hubWay, wayOf } from '../src/transit.js';
import { KY, calm, clock, entries, metres, round, rows, thin } from './around.mjs';
import { netex } from './netex.mjs';
import { trains } from './timed.mjs';

const { CITY, NETS, chunk, scale, within } = globalThis.Nets;
const PLANS = 'https://go.tmlmobilidade.pt/hub/api/v1/WORLD/plans', DIR = 'public/nets';
const ZIPS = {
  cm: 'https://api.carrismetropolitana.pt/v2/gtfs',
  tub: 'https://www.tub.pt/developer/gtfs/feed/tub.zip',
  aveirobus: 'https://api.control.optibus.co/opendata/v1/gtfs?uid=c-e7f9ad18',
  busway: 'https://gtfs.itbusway.eu/GTFS_CIRA.zip',
  smtuc: 'https://files.mobilitydatabase.org/mdb-2851/latest.zip', // an old one, but the only one that says which streets the buses take
  'smtuc-now': 'https://api.planner.agit.pt/v1/datasets/smtuc/distributions/netex/download',
  cp: 'https://publico.cp.pt/gtfs/gtfs.zip',
  mdp: 'https://www.metrodoporto.pt/metrodoporto/uploads/document/file/794/google_transit.zip',
  mts: 'https://mts.pt/imt/MTS-20240129.zip', // the name is old, what is inside isn't: it brings the tracks too
  mm: 'https://api.planner.agit.pt/v1/datasets/metro-mondego/distributions/netex/download', // its axis is in tracks.json
  'cp-tracks': 'https://bquelhas.github.io/brutemaps-data/gtfs/cp/cp.zip', 'mdp-tracks': 'https://bquelhas.github.io/brutemaps-data/gtfs/metro-porto/metro-porto.zip' // the same timetables with the tracks of OpenStreetMap
};
const PORTO = 'https://opendata.porto.digital/api/3/action/package_search?q=stcp+gtfs'; // each timetable of STCP has an address of its own

// ---------- working out ----------
// Where each stop is along a line, in metres: near the stop, and never before the one before it. A line may pass twice by the same stop, so all
// the places it could be are weighed together. hopes: where the timetable says each one is, from 0 to 1, if it does.
// miss: how many of the stops, from 0 to 1, may be nowhere near the line, as some drawn by hand leave them: those go between their neighbours. null with more than that
export function along(line, stops, kx, hopes = null, reach = 90, miss = 0) {
  const far = [0]; for (let i = 1; i < line.length; i++) far.push(far[i - 1] + metres(line[i - 1], line[i], kx));
  const len = far.at(-1); let before = null, lost = 0; const which = [];
  for (const [n, at] of stops.entries()) {
    const list = []; let last = null;
    for (let i = 1; i < line.length; i++) {
      const p = line[i - 1], x = (line[i][0] - p[0]) * kx, y = (line[i][1] - p[1]) * KY, u = (at[0] - p[0]) * kx, v = (at[1] - p[1]) * KY, f = Math.max(0, Math.min(1, (u * x + v * y) / (x * x + y * y || 1)));
      const c = { m: far[i - 1] + (far[i] - far[i - 1]) * f, off: Math.hypot(u - f * x, v - f * y) };
      if (c.off > reach) { last = null; continue; }
      if (last && c.m - last.m < 60) { if (c.off < last.off) { last.m = c.m; last.off = c.off; } } else list.push(last = c); // one for each time the line comes by
    }
    if (!list.length) { if (++lost > miss * stops.length) return null; continue; }
    for (const c of list) {
      c.cost = c.off + (hopes ? Math.abs(c.m - hopes[n] * len) / 15 : 0); if (!before) continue;
      let best = null; for (const b of before) if (b.m <= c.m + 25 && (!best || b.cost < best.cost)) best = b;
      c.from = best; c.cost += best ? best.cost + (c.m - best.m) / 500 : Infinity;
    }
    const can = list.filter(c => c.cost < Infinity); if (!can.length) { if (++lost > miss * stops.length) return null; continue; }
    before = can; which.push(n);
  }
  if (which.length < 2) return null;
  const out = []; for (let c = before.reduce((a, b) => b.cost < a.cost ? b : a); c; c = c.from) out.unshift(c);
  for (let i = 1; i < out.length; i++) out[i].m = Math.max(out[i].m, out[i - 1].m);
  const at = stops.map((_, n) => {
    const i = which.indexOf(n); if (i >= 0) return out[i].m;
    const b = which.findIndex(k => k > n); if (b < 0) return len; const from = b ? out[b - 1].m : 0, k = b ? which[b - 1] : -1;
    return from + (out[b].m - from) * (n - k) / (which[b] - k);
  });
  return { at, off: out.reduce((n, c) => n + c.off, 0) / out.length, len };
}
// Where a bus goes, for the map: [line, stops, 0], as in tools/around.mjs. shape: [[lon, lat, distance], ...]; run: [[id, distance, seconds, [lon, lat]], ...]
export function lay(shape, run, kx, off = 2.5) {
  if (shape.length < 2 || run.length < 2) return null;
  const grid = thin(shape, off, kx).map(p => [Math.round(p[0] * 1e5), Math.round(p[1] * 1e5)]).filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]); if (grid.length < 2) return null;
  const line = grid.map(p => p.map(x => x / 1e5)), whole = shape.at(-1)[2] - shape[0][2], says = whole > 0 && run.every((r, i) => !i || r[1] >= run[i - 1][1]) && run.at(-1)[1] > 0;
  const hopes = says ? run.map(r => Math.max(0, Math.min(1, (r[1] - shape[0][2]) / whole))) : null, stops = run.map(r => r[3]);
  const on = along(line, stops, kx, hopes) || along(line, stops, kx, null, 250) || along(line, stops, kx, null, 120, 0.4); if (!on) return null;
  return [grid.flatMap((c, k) => k ? [c[0] - grid[k - 1][0], c[1] - grid[k - 1][1]] : c), run.flatMap(([id, , s], i) => [id, Math.round(on.at[i]), s]), 0];
}
// the line that passes by all these stops in this order, cut to what lies between the first and the last. lines: [[[lon, lat], ...], ...]
export function fit(lines, stops, kx) {
  let best = null, least = 40; // metres from the stops, on average
  for (const l of lines) {
    const on = along(l, stops, kx, null, 80, 0.15); if (!on) continue;
    const span = on.at.at(-1) - on.at[0], score = on.off + (on.len - span) / 1000; if (score >= least || span < 100) continue;
    least = score; let m = 0; const cut = [];
    const a = Math.max(0, on.at[0] - 30), b = Math.min(on.len, on.at.at(-1) + 30); // cut right there, between two of its points if need be
    for (let i = 1; i < l.length; i++) {
      const d = metres(l[i - 1], l[i], kx), from = Math.max(a, m), to = Math.min(b, m + d), p = x => [...[0, 1].map(k => l[i - 1][k] + (l[i][k] - l[i - 1][k]) * (x - m) / d), 0];
      if (d && to > from) { if (!cut.length) cut.push(p(from)); cut.push(p(to)); }
      m += d;
    }
    best = cut;
  }
  return best;
}

// ---------- reading ----------
// a timetable: { ways: { way: [line, where it goes] }, roads: { way: [line, stops, 0] }, stops, until }. nameOf(trip, route, direction, pattern, shape): what its way is called
export async function timetable(zip, nameOf, kx, { one = false, keep = () => true } = {}) {
  const has = entries(zip), stops = {}, routes = {}, trips = new Map(), first = {}, runs = new Map(), shapes = new Map(); let until = '';
  await rows(zip, 'stops.txt', ['stop_id', 'stop_name', 'stop_lon', 'stop_lat'], (id, name, lon, lat) => { stops[bare(id)] = { name: calm(name.trim().replace(/\s+/g, ' ')), at: [+lon, +lat], lines: new Set() }; });
  await rows(zip, 'routes.txt', ['route_id', 'route_short_name'], (id, name) => { routes[id] = name || bare(id); });
  for (const [f, col] of [['calendar.txt', 'end_date'], ['calendar_dates.txt', 'date']]) if (has[f]) await rows(zip, f, [col], d => { if (d > until) until = d; });
  await rows(zip, 'trips.txt', ['trip_id', 'route_id', '?trip_headsign', '?direction_id', 'shape_id', '?pattern_id'], (id, route, head, dir, shape, pattern) => {
    const way = nameOf(id, route, dir === '1' ? 1 : 0, pattern, shape); if (!way || !keep(way) || (one && first[way])) return; // one: every trip of a way is the same, so the first is enough
    first[way] = true; trips.set(id, { way, line: routes[route], head: head.trim(), shape }); runs.set(id, []);
  });
  await rows(zip, 'stop_times.txt', ['trip_id', 'stop_sequence', 'stop_id', 'departure_time', '?shape_dist_traveled'], (trip, n, stop, t, d) => { runs.get(trip)?.push([+n, bare(stop), t, +d || 0]); });
  const by = {}, ways = {}, roads = {}; // by way: the trips with the same stops
  for (const [id, run] of runs) {
    if (run.length < 2) continue; const t = trips.get(id); run.sort((a, b) => a[0] - b[0]);
    ((by[t.way] ||= {})[run.map(r => r[1]).join()] ||= []).push([clock(run.at(-1)[2]) - clock(run[0][2]), run, t]);
    if (t.shape) shapes.set(t.shape, []);
  }
  await rows(zip, 'shapes.txt', ['shape_id', 'shape_pt_lon', 'shape_pt_lat', 'shape_pt_sequence', '?shape_dist_traveled'], (id, lon, lat, n, d) => { shapes.get(id)?.push([+lon, +lat, +d || 0, +n]); });
  const lost = [];
  for (const [way, sorts] of Object.entries(by)) {
    // the usual stops, at the speed of a trip neither fast nor slow
    const same = Object.values(sorts).sort((a, b) => b.length - a.length)[0].sort((a, b) => a[0] - b[0]), drawn = same.filter(x => shapes.get(x[2].shape)?.length), [, run, t] = (drawn.length ? drawn : same)[(drawn.length || same.length) >> 1], start = clock(run[0][2]);
    ways[way] = [t.line, t.head ? calm(t.head) : stops[run.at(-1)[1]]?.name || ''];
    for (const r of run) stops[r[1]]?.lines.add(t.line);
    const r = lay((shapes.get(t.shape) || []).sort((a, b) => a[3] - b[3]), run.filter(r => stops[r[1]]).map(([, id, at, d]) => [id, d, clock(at) - start, stops[id].at]), kx);
    if (r) roads[way] = r; else lost.push(way);
  }
  if (!Object.keys(ways).length) throw new Error(`${zip} has no trips`);
  return { ways, roads, stops, until, lost };
}

// SMTUC: the timetable of today says which stops, and the old one which streets
async function coimbra(now, old, kx) {
  const { stops: points, lines: named, patterns, trips, until } = await netex(now), ways = {}, roads = {}, lost = [];
  const lines = Object.fromEntries(Object.values(named).map(l => [l.id, l.short || l.id])), stops = Object.fromEntries(Object.entries(points).map(([id, s]) => [id, { ...s, name: calm(s.name.replace(/\*+$/, '').trim()) }]));
  const shapes = {}; await rows(old, 'shapes.txt', ['shape_id', 'shape_pt_lon', 'shape_pt_lat', 'shape_pt_sequence'], (id, lon, lat, n) => { (shapes[id] ||= []).push([+lon, +lat, +n]); });
  const all = Object.values(shapes).map(s => s.sort((a, b) => a[2] - b[2]).map(p => [p[0], p[1]])), by = {}, out = {};
  for (const t of trips) if (patterns[t.pattern]?.stops.length > 1 && t.id) ((by[wayOf.smtuc(t.id)] ||= {})[patterns[t.pattern].stops.join()] ||= []).push(t);
  for (const [way, sorts] of Object.entries(by)) {
    const same = Object.values(sorts).sort((a, b) => b.length - a.length)[0].sort((a, b) => a.leaves.at(-1) - a.leaves[0] - b.leaves.at(-1) + b.leaves[0]), t = same[same.length >> 1], list = patterns[t.pattern].stops.map(id => stops[id]), no = way.split('_')[0], line = lines[no] || no;
    ways[way] = [line, calm((t.name || list.at(-1).name).replace(/\*+$/, '').trim())];
    for (const s of list) (out[s.id] ||= { ...s, lines: new Set() }).lines.add(line);
    const shape = fit(all, list.map(s => s.at), kx), r = shape && lay(shape, list.map((s, i) => [s.id, 0, t.leaves[i] - t.leaves[0], s.at]), kx);
    if (r) roads[way] = r; else lost.push(way);
  }
  if (!Object.keys(ways).length) throw new Error('nothing in the timetable of SMTUC');
  return { ways, roads, stops: out, until, lost };
}

// ---------- all of it ----------
const get = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(300000) }); if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`); return r; };
async function make(folder, only) {
  const zip = async (name, url) => { const f = join(folder, name + '.zip'); if (!existsSync(f)) { writeFileSync(f + '.part', Buffer.from(await (await get(url)).arrayBuffer())); renameSync(f + '.part', f); } return f; };
  mkdirSync(DIR, { recursive: true });
  let plans; const today = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  // the plan of each operator in force today, or the last one there was
  const planOf = async agency => { plans ||= get(PLANS).then(r => r.json()); const l = (await plans).data.filter(p => p.agency_id === agency && p.operation_gtfs_normalized_url && String(p.active_from) <= today).sort((a, b) => b.active_from - a.active_from); if (!l.length) throw new Error(`no plan of ${agency}`); return l[0].operation_gtfs_normalized_url; };
  const makers = {
    cm: async kx => timetable(await zip('cm', ZIPS.cm), (t, r, d, p) => bare(p), kx, { one: true }),
    stcp: async kx => timetable(await zip('stcp', existsSync(join(folder, 'stcp.zip')) ? '' : (await (await get(PORTO)).json()).result.results.flatMap(p => p.resources).filter(r => /gtfs/i.test(r.url + r.name) && /\.zip$/i.test(r.url)).sort((a, b) => (b.last_modified || b.created).localeCompare(a.last_modified || a.created))[0].url), wayOf.stcp, kx),
    smtuc: async kx => coimbra(await zip('smtuc-now', ZIPS['smtuc-now']), await zip('smtuc', ZIPS.smtuc), kx)
  };
  makers.aveirobus = async kx => timetable(await zip('aveirobus', ZIPS.aveirobus), wayOf.aveirobus, kx);
  // these are told apart by the trip, so the server needs to know the way of each one
  const known = { ...(await import('../src/trips.js')).default };
  for (const net of ['tub', 'busway']) makers[net] = async kx => {
    const trips = {}, t = await timetable(await zip(net, ZIPS[net]), (id, route, dir, p, shape) => trips[id] = `${route}/${shape || dir}`, kx);
    known[net] = trips; return t;
  };
  const holidays = JSON.parse(/"holidays":(\[[^\]]*\])/.exec(readFileSync('public/data.js', 'utf8'))[1]);
  for (const net of Object.keys(NETS).filter(n => NETS[n].timed)) makers[net] = async kx => trains(net, await zip(net, ZIPS[net]), ZIPS[`${net}-tracks`] && await zip(`${net}-tracks`, ZIPS[`${net}-tracks`]), kx, { lay, fit, today, holidays });
  for (const net of new Set(Object.values(AGENCY))) makers[net] = async kx => {
    const all = { ways: {}, roads: {}, stops: {}, until: '9', lost: [] };
    for (const agency of Object.keys(AGENCY).filter(a => AGENCY[a] === net)) {
      const t = await timetable(await zip(`${net}-${agency}`, await planOf(agency)), (id, r, d, p) => hubWay(p), kx, { one: true });
      for (const w in t.ways) if (all.ways[w]) throw new Error(`two companies of ${net} have a way called ${w}`);
      Object.assign(all.ways, t.ways); Object.assign(all.roads, t.roads); all.lost.push(...t.lost); if (t.until < all.until) all.until = t.until;
      for (const [id, s] of Object.entries(t.stops)) { const o = all.stops[id]; if (!o) all.stops[id] = s; else if (!s.lines.size) continue; else if (!o.lines.size) all.stops[id] = s; else { if (metres(o.at, s.at, kx) > 150) console.log(`${net}: two stops ${id}, ${Math.round(metres(o.at, s.at, kx))} m apart`); for (const l of s.lines) o.lines.add(l); } }
    }
    return all;
  };
  const failed = {}, day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10).replaceAll('-', ''), ends = existsSync(`${DIR}/until.json`) ? JSON.parse(readFileSync(`${DIR}/until.json`, 'utf8')) : {};
  await Promise.all(Object.keys(makers).filter(n => !only || only.includes(n)).map(async net => {
    try {
      const { ways, roads, stops, until, lost, more, lines } = await makers[net](scale(net)), files = { ...more };
      const list = Object.entries(stops).filter(([, s]) => s.lines.size).map(([id, s]) => [id, s.name, ...s.at.map(round), [...s.lines].sort((a, b) => a.localeCompare(b, 'pt', { numeric: true })).join(' ')]);
      if (net !== 'cm') files[net] = { ways, stops: list, ...(lines && { lines }) };
      // the city itself is in around/map.json; here, what is around it, by the first figure of the lines
      else for (const n of '1234') files['cm' + n] = { ways: Object.fromEntries(Object.entries(ways).filter(([w]) => w[0] === n)), stops: list.filter(s => !within(CITY, s[2], s[3]) && s[4][0] === n) };
      for (const [way, road] of Object.entries(roads)) (files[chunk(net, way)] ||= {})[way] = road;
      // far fewer than there were: something is missing at the source. If the network really did shrink, delete its file and run this again
      const own = readdirSync(DIR).filter(f => f === `${net}.json` || net === 'cm' && /^cm\d\.json$/.test(f)), had = own.reduce((n, f) => n + Object.keys(JSON.parse(readFileSync(join(DIR, f), 'utf8')).ways).length, 0);
      if (Object.keys(ways).length < had * 0.6) throw new Error(`only ${Object.keys(ways).length} ways, and there were ${had}`);
      for (const f of readdirSync(DIR)) if (f === `${net}.json` || f === `${net}-times.json` || f.startsWith(`ways-${net}.`) || f.startsWith(`ways-${net}-`)) rmSync(join(DIR, f)); // lines that are gone
      let size = 0, big = 0; for (const [name, x] of Object.entries(files)) { const s = JSON.stringify(x); writeFileSync(`${DIR}/${name}.json`, s); size += s.length; big = Math.max(big, s.length); }
      ends[net] = until;
      console.log(`${net}: ${Object.keys(ways).length} ways, ${list.length} stops, ${Object.keys(files).length} files, ${Math.round(size / 1024)} KB in all, the biggest ${Math.round(big / 1024)} KB, until ${until}${lost.length ? `; ${lost.length} without a line on the map: ${lost.slice(0, 6).join(', ')}` : ''}`);
    } catch (e) { failed[net] = e.message; console.error(`${net}: left as it was. ${e.message}`); }
  }));
  writeFileSync(`${DIR}/until.json`, JSON.stringify(Object.fromEntries(Object.entries(ends).sort()), null, 1) + '\n');
  writeFileSync('src/trips.js', `// Made by tools/nets.mjs: the way each trip goes, for the operators whose live data doesn't say it\nexport default ${JSON.stringify(Object.fromEntries(Object.entries(known).sort()))};\n`);
  // what needs somebody: REPORT=<file> writes it there, for the weekly task, which publishes the rest
  const bad = [...Object.entries(failed).map(([net, why]) => `- **${NETS[net].name}** could not be made again, so it stayed as it was: ${why}`), ...Object.entries(ends).filter(([, end]) => end < day(10)).map(([net, end]) => `- The timetable of **${NETS[net].name}** ends on ${end.replace(/(....)(..)(..)/, '$1-$2-$3')}, and there is no newer one yet`)];
  if (bad.length && process.env.REPORT) writeFileSync(process.env.REPORT, bad.join('\n') + '\n\nThe map still shows where the buses are. New lines and stops may be missing.\n');
  else if (Object.keys(failed).length) process.exitCode = 1;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const own = process.argv[2], folder = own || mkdtempSync(join(tmpdir(), 'nets-'));
  if (own) mkdirSync(own, { recursive: true });
  try { await make(folder, process.argv[3]?.split(',')); } finally { if (!own) rmSync(folder, { recursive: true, force: true }); }
}
