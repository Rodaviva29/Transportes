// What has no live positions, only a timetable: CP, Metro do Porto, Metro Sul do Tejo and the Metrobus of Coimbra. For tools/nets.mjs, which writes it: besides the lines, stops and ways of every other
// network, a file with each trip, so the page can say where it should be by now (public/timed.js). The timetables of the first two don't say where the
// tracks are: those come from OpenStreetMap, already joined to them by brutemaps-data. The Metrobus has its axis apart (tracks.json).
import { readFileSync } from 'node:fs';
import { clock, rows } from './around.mjs';
import { netex } from './netex.mjs';

const TRACKS = JSON.parse(readFileSync(new URL('tracks.json', import.meta.url), 'utf8')); // the lines those don't have: { net: { line: [steps, ...] } }
const walk = l => { let x = 0, y = 0; const out = []; for (let i = 0; i < l.length; i += 2) out.push([(x += l[i]) / 1e5, (y += l[i + 1]) / 1e5]); return out; };

export const LONG = 180, AGAIN = 60; // days of timetable to keep; days it goes on being used after its end, when there is no newer one
const DAY = 864e5, WEEK = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const date = d => Date.parse(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T00:00Z`) / DAY, ymd = n => new Date(n * DAY).toISOString().slice(0, 10).replaceAll('-', '');

// CP writes its stations without accents
const ACCENTS = Object.fromEntries('Águas Águeda Alcáçovas Alcântara Algés Algueirão Alvarães Âncora Baraçal Belém Benespera Benquerenças Bifurcação João Braço Cabanões Cabeda Cacém Caíde Caniços Carapeços Carreço Chança Chão Maçãs Coimbrões Conceição Cortegaça Cucujães Covilhã Durrães Escapães Évora Famalicão Nazaré Pó Ferrão Santo Varão Numão Mós Fundão Gondarém Grândola Guimarães São Leça Livração Loulé Louriçal Buçaco Maçainhas Martingança Massamá Mazagão Mercês Midões Mirão Abraão Mortágua Óbidos Óis Oiã Olhão Azeméis Paço Paços Brandão Papízios Paraimo Pegões Pinhão Poceirão Poço Portimão Campanhã Póvoa Praça Régua Golegã Meão Ruílhe Sacavém Sabóia Dão Eulália Santarém Romão Seiça Sodré Setúbal Simões Suzão Travassô Alcobaça Válega Valença Vesúvio Meã António Ródão Fátima Cête Anços'.split(' ').map(w => [bare(w), w]));
Object.assign(ACCENTS, { Apolonia: 'Apolónia', Alvaro: 'Álvaro' });
function bare(w) { return w.normalize('NFD').replace(/\p{M}/gu, ''); }
export const accents = name => name.replace(/\s+/g, ' ').replace(/ ?- ?(?=\p{Lu}\p{Ll})/gu, m => m === '-' ? m : ' - ').replace(/\p{L}+/gu, w => ACCENTS[w] || w).trim();

// the line of a suburban train, from where it stops; the others go by the name of the service. A name is one word, because a station lists its lines with spaces between
const LINES = [['Sintra', /Sintra|Rossio/], ['Cascais', /^Cascais|Caxias|Estoril/], ['Sado', /Barreiro|Praias do Sado/], ['Azambuja', /Azambuja|Castanheira|Alcântara - Terra|Alverca/], ['Braga', /^Braga|^Famalicão$/], ['Guimarães', /Guimarães/], ['Marco', /Marco|Penafiel|Valongo|^Caíde/], ['Leixões', /Leça/], ['Figueira', /Figueira da Foz|Alfarelos/], ['Aveiro', /Aveiro|Ovar/]];
export const lineOf = (service, from, to) => service !== 'U' ? service : LINES.find(([, r]) => r.test(from) || r.test(to))?.[0] || 'Urbano';
const NEAR = new Set(['Sintra', 'Cascais', 'Sado', 'Azambuja']), NORTH = new Set(['Braga', 'Guimarães', 'Marco', 'Leixões', 'Aveiro']); // which file each is in: around Lisbon, around Porto, and the rest of the country

// the days each service runs, from the day before `today`: { service: [true, false, ...] }. After the end of the timetable the last week without holidays goes on, for AGAIN days
export function daysOf(calendar, changes, today, holidays = []) {
  const from = date(today) - 1, end = Math.max(...calendar.map(c => date(c.end)), ...changes.map(c => date(c.date)).filter(Number.isFinite), 0), last = Math.min(from + LONG, end + AGAIN), out = {};
  const free = new Set(holidays.map(date)), by = {}; for (const c of changes) (by[c.id] ||= {})[date(c.date)] = c.type === '1';
  const weekday = n => (n + 3) % 7; // 1 January 1970 was a Thursday
  const like = n => { if (n <= end) return n; const w = free.has(n) ? 6 : weekday(n); let d = end - (weekday(end) - w + 7) % 7; while (free.has(d)) d -= 7; return d; };
  for (const id of new Set([...calendar.map(c => c.id), ...Object.keys(by)])) {
    const c = calendar.find(c => c.id === id), runs = n => by[id]?.[n] ?? !!(c && n >= date(c.start) && n <= date(c.end) && c.week[weekday(n)] === '1');
    out[id] = Array.from({ length: last - from }, (_, i) => runs(like(from + i)));
  }
  return { from: ymd(from), end: ymd(Math.min(end, from + LONG)), days: out };
}
// one letter for each four days: 'f' is all of them, '8' only the first
export const packed = list => { let s = ''; for (let i = 0; i < list.length; i += 4) s += [0, 1, 2, 3].reduce((n, k) => n + (list[i + k] ? 8 >> k : 0), 0).toString(16); return s; };

// ---------- reading ----------
// each: { stops: { id: { name, at, lines } }, trips: { id: { line, service, head, no, run: [[order, stop, arrives, leaves], ...] } }, calendar, changes, shapes, tracks: { trip: shape } }
const TIDY = {
  cp: accents,
  mdp: s => s.replace(/\s*\|\s*| I /g, ' / ').replace('Indústrial', 'Industrial').trim(),
  mts: s => s.replace(/^S\. /, 'São ').trim(),
  mm: s => s.replace(/ \((asc|desc)\)$/, '').replace('Coimbra B', 'Coimbra-B').trim() // a platform for each way
};
async function gtfs(net, zip, drawn, tidy) {
  const cp = net === 'cp', stops = {}, routes = {}, trips = new Map(), calendar = [], changes = [], shapes = {}, tracks = {}, same = id => id.replace('DS_inveno', 'DS_inverno'); // Metro Sul do Tejo misspells it in some of the holidays
  await rows(zip, 'stops.txt', ['stop_id', 'stop_name', 'stop_lon', 'stop_lat'], (id, name, lon, lat) => { stops[id] = { name: tidy(name), at: [+lon, +lat], lines: new Set() }; });
  await rows(zip, 'routes.txt', ['route_id', 'route_short_name'], (id, name) => { routes[id] = name; });
  await rows(zip, 'calendar.txt', ['service_id', ...WEEK, 'start_date', 'end_date'], (id, ...r) => { calendar.push({ id, week: r.slice(0, 7), start: r[7], end: r[8] }); });
  await rows(zip, 'calendar_dates.txt', ['service_id', 'date', 'exception_type'], (id, day, type) => { changes.push({ id: same(id), date: day, type }); });
  await rows(zip, 'trips.txt', ['trip_id', 'route_id', 'service_id', 'trip_headsign', '?trip_short_name'], (id, route, service, head, no) => { trips.set(id, { line: routes[route], service, head: tidy(head), no: cp ? no : '', run: [] }); });
  await rows(zip, 'stop_times.txt', ['trip_id', 'stop_sequence', 'stop_id', 'arrival_time', 'departure_time'], (trip, n, stop, a, d) => { trips.get(trip)?.run.push([+n, stop, clock(a), clock(d)]); });
  await rows(drawn, 'shapes.txt', ['shape_id', 'shape_pt_lon', 'shape_pt_lat', 'shape_pt_sequence'], (id, lon, lat, n) => { (shapes[id] ||= []).push([+lon, +lat, +n]); });
  await rows(drawn, 'trips.txt', ['trip_id', 'shape_id'], (id, shape) => { tracks[id] = shape; });
  for (const id in shapes) shapes[id] = shapes[id].sort((a, b) => a[2] - b[2]).map(p => [p[0], p[1]]);
  return { stops, trips, calendar, changes, shapes, tracks };
}
// The Metrobus: its days come one by one, and forget the public holidays, which it runs like a Sunday
export function sundays(days, holidays) {
  const free = new Set(holidays), before = d => { let n = date(d); do n--; while ((n + 3) % 7 !== 6); return ymd(n); }, last = Object.values(days).flat().reduce((a, b) => a > b ? a : b, '');
  return Object.entries(days).flatMap(([id, list]) => { const on = new Set(list); return [...list.filter(d => !free.has(d)), ...holidays.filter(d => d <= last && on.has((date(d) + 3) % 7 === 6 ? d : before(d)))].map(date => ({ id, date, type: '1' })); });
}
async function mondego(zip, tidy, holidays) {
  const t = await netex(zip), stops = {}, trips = new Map();
  for (const s of Object.values(t.stops)) stops[s.id] = { name: tidy(s.name), at: s.at, lines: new Set() };
  for (const x of t.trips) { const p = t.patterns[x.pattern]; trips.set(x.id, { line: t.lines[p.line].name, service: x.service, head: '', no: '', run: p.stops.map((id, i) => [i, t.stops[id].id, x.arrives[i], x.leaves[i]]) }); }
  return { stops, trips, calendar: [], changes: sundays(t.days, holidays), shapes: {}, tracks: {} };
}

// what tools/nets.mjs writes. zip: the official timetable; drawn: the one with the tracks, when that one has none
export async function trains(net, zip, drawn, kx, { lay, fit, today, holidays }) {
  const cp = net === 'cp', { stops, trips, calendar, changes, shapes, tracks } = net === 'mm' ? await mondego(zip, TIDY.mm, holidays) : await gtfs(net, zip, drawn || zip, TIDY[net]);
  const { from, end, days } = daysOf(calendar, changes, today, holidays);
  const ways = {}, roads = {}, same = {}, lost = [], runs = [], known = new Map(), sets = [], names = new Map(), times = { from, ends: end, days: sets, runs, ways: {} };
  const index = (list, key, value) => { if (!known.has(key)) { known.set(key, list.length); list.push(value); } return known.get(key); };
  for (const [id, t] of trips) {
    if (t.run.length < 2 || !days[t.service]?.some(Boolean)) continue; t.run.sort((a, b) => a[0] - b[0]);
    const ids = t.run.map(r => r[1]), first = stops[ids[0]].name, to = stops[ids.at(-1)].name, line = cp ? lineOf(t.line, first, to) : t.line, key = [line, t.head, ...ids].join();
    let way = names.get(key);
    if (!way) {
      const part = !cp ? line : NEAR.has(line) ? 's' : NORTH.has(line) ? 'n' : line === 'R' || line === 'Figueira' ? 'r' : 'l', short = i => i.replace(/^94_/, ''), base = `${part}-${short(ids[0])}-${short(ids.at(-1))}`;
      way = base; for (let i = 2; ways[way]; i++) way = `${base}-${i}`;
      names.set(key, way); ways[way] = [line, cp ? to : t.head || to]; times.ways[way] = [ids, []];
      const at = ids.map(i => stops[i].at), better = (TRACKS[net]?.[line] || TRACKS[net]?.[line.at(-1)])?.map(walk), own = better ? null : shapes[tracks[id]], inside = Object.values(shapes).filter(s => { const x = s.map(p => p[0]), y = s.map(p => p[1]), low = [Math.min(...x) - 0.003, Math.min(...y) - 0.003], high = [Math.max(...x) + 0.003, Math.max(...y) + 0.003]; return at.every(p => p[0] > low[0] && p[1] > low[1] && p[0] < high[0] && p[1] < high[1]); });
      const line2 = own?.map(p => [...p, 0]) || fit(better || inside, at, kx), start = t.run[0][3];
      const calls = t.run.map(([, i, , d]) => [i, 0, d - start, stops[i].at]), put = l => lay(l, calls, kx, cp ? 4 : 2.5), r = line2 && (put(line2) || put([...line2].reverse())); if (r) roads[way] = r; else lost.push(way); // Metro Sul do Tejo draws two of its six from the wrong end
      if (r) { const line = part + r[0].join(); if (same[line]) r[0] = same[line]; else same[line] = way; } // many share one: then its name is enough
    }
    for (const i of ids) stops[i].lines.add(line);
    // [when it leaves, its times between stations, the days it runs, its number]. The times: when it arrives and leaves each one, in seconds from the start
    const start = t.run[0][3], run = t.run.flatMap(([, , a, d]) => [a - start, d - start]); run[0] = 0;
    times.ways[way][1].push([start, index(runs, 'r' + run, run), index(sets, 'd' + packed(days[t.service]), packed(days[t.service])), ...(t.no ? [t.no] : [])]);
  }
  for (const w of Object.values(times.ways)) w[1].sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  if (!Object.keys(ways).length) throw new Error(`the timetable of ${net} has nothing for these days`);
  // the lines themselves, to draw: the longest way of each
  // the page of a line is named after its first two ways: the longest, and the longest that comes back from there
  const size = w => times.ways[w][0].length, from1 = w => stops[times.ways[w][0][0]].name, to1 = w => stops[times.ways[w][0].at(-1)].name, longest = Object.keys(ways).sort((a, b) => size(b) - size(a) || (a < b ? -1 : 1)), long = {};
  for (const line of new Set(longest.map(w => ways[w][0]))) {
    const own = longest.filter(w => ways[w][0] === line), back = own.find(w => from1(w) === to1(own[0]) && ways[w][1] !== ways[own[0]][1]);
    for (const w of [own[0], back, ...own]) if (w) long[w] = ways[w];
  }
  const lines = cp ? undefined : [...new Set(Object.values(ways).map(w => w[0]))].sort().map(line => { const w = Object.keys(roads).filter(w => ways[w][0] === line).sort((a, b) => roads[b][1].at(-2) - roads[a][1].at(-2) || (a < b ? -1 : 1))[0]; return [line, typeof roads[w][0] === 'string' ? roads[roads[w][0]][0] : roads[w][0]]; });
  return { ways: long, roads, stops, until: end, lost, more: { [`${net}-times`]: times }, lines };
}
