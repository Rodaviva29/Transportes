// Reads a timetable in NeTEx as AGIT publishes it: one long file, read by the line. For tools/nets.mjs (SMTUC) and tools/timed.mjs (the Metrobus of Coimbra)
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createInflateRaw } from 'node:zlib';
import { clock, entries } from './around.mjs';

const KINDS = 'Line|Route|ServiceJourneyPattern|ServiceJourney|ScheduledStopPoint|UicOperatingPeriod|DayTypeAssignment';
// { stops: { id: { id, name, at } }, lines: { id: { id, name, short } }, patterns: { id: { stops, line } }, trips: [{ id, name, pattern, arrives, leaves, service }], days: { service: ['20261230', ...] }, until }
export async function netex(zip) {
  const e = entries(zip)['netex.xml'], stops = {}, lines = {}, routes = {}, patterns = {}, trips = [], periods = {}, days = {};
  let is = null, o = null, key = '', until = ''; const start = new RegExp(`<(${KINDS}) id="([^"]+)"`), text = /<(\w+)[^>]*>([^<]*)<\/\1>/, ref = /<(\w+)Ref ref="([^"]+)"/, day = s => s.slice(0, 10).replaceAll('-', '');
  for await (const l of createInterface({ input: createReadStream(zip, { start: e.at, end: e.at + e.size - 1 }).pipe(createInflateRaw()), crlfDelay: Infinity })) {
    const open = start.exec(l), t = text.exec(l);
    if (open) { is = open[1]; o = { id: open[2], own: {}, refs: {}, stops: [], arrives: [], leaves: [] }; continue; }
    if (t?.[1] === 'ToDate' && day(t[2]) > until) until = day(t[2]);
    if (!is) continue;
    if (l.includes(`</${is}>`)) {
      const { own, refs } = o;
      if (is === 'Line') lines[o.id] = { id: o.gtfs, name: own.Name, short: own.ShortName };
      else if (is === 'Route') routes[o.id] = refs.Line;
      else if (is === 'ScheduledStopPoint') stops[o.id] = { id: o.gtfs, name: own.Name || '', at: [+own.Longitude, +own.Latitude] };
      else if (is === 'ServiceJourneyPattern') patterns[o.id] = { stops: o.stops, route: refs.Route };
      else if (is === 'ServiceJourney') trips.push({ id: o.gtfs, name: own.Name, pattern: refs.ServiceJourneyPattern, service: refs.DayType, arrives: o.arrives, leaves: o.leaves });
      else if (is === 'UicOperatingPeriod') periods[o.id] = [...own.ValidDayBits].flatMap((b, i) => b === '1' ? [day(new Date(Date.parse(own.FromDate) + i * 864e5).toISOString())] : []); // a figure for each day from the first
      else (days[refs.DayType] ||= []).push(...periods[refs.OperatingPeriod] || []);
      is = null; continue;
    }
    if (t?.[1] === 'Key') key = t[2]; else if (t?.[1] === 'Value') { if (/^gtfs:(route|trip|stop)_id$/.test(key)) o.gtfs = t[2]; }
    else if (t && /^(Arrival|Departure)(Time|DayOffset)$/.test(t[1])) { const list = t[1][0] === 'A' ? o.arrives : o.leaves; if (t[1].endsWith('Time')) list.push(clock(t[2])); else list[list.length - 1] += 86400 * t[2]; }
    else if (t) o.own[t[1]] ??= t[2];
    const r = ref.exec(l); if (r?.[1] === 'ScheduledStopPoint') o.stops.push(r[2]); else if (r) o.refs[r[1]] ??= r[2];
  }
  for (const p of Object.values(patterns)) p.line = routes[p.route];
  return { stops, lines, patterns, trips, days, until };
}
