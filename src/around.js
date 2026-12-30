// Everything live but the metro, in Lisbon and in the other places of public/nets.js, apart from the metro's own data so that nothing here can hold that up:
// one Durable Object that asks each operator for everyone, about every 15 s, and the shared bikes every minute, and only for what somebody has on and is looking at.
import { DurableObject } from 'cloudflare:workers';
import { readCarris, readRT, readCM, readHub, readSTCP, readSMTUC, readBikes, readArrivals, readDocks, readNotices, GIRA } from './transit.js';
import '../public/nets.js';
import STOPS from './stops.js';

const EVERY = 14500, KEEP = 60000, STOPS_EVERY = 25000, NOTICES_EVERY = 300000; // ms
const LINES = new Set(Object.values(STOPS).flat().flatMap(s => s[3]).map(way => way.split('_')[0])); // of Carris Metropolitana, near the metro
const SLOW = { gira: 59500, tuba: 59500, bora: 59500 }; // asked less often than EVERY
const PER_IP = 200, MAX = 20000; // open connections, as in worker.js
const CARRIS = 'https://gateway.carris.pt/gateway/gtfs/api/v2.8/GTFS/realtime/vehiclepositions', CM = 'https://api.carrismetropolitana.pt/v2';
const DOCKS = 'https://firestore.googleapis.com/v1/projects/vaimoorotterdam/databases/(default)/documents:runQuery';

async function ask(url, more) {
  const r = await fetch(url, { ...more, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r;
}
const secs = () => Math.floor(Date.now() / 1000);
const { FEEDS, within } = globalThis.Nets;
const HUB = 'https://go.tmlmobilidade.pt/hub/api/v1/', OPTIBUS = 'https://api.control.optibus.co/opendata/v1/gtfs-rt/vehicle-positions?uid=';
const STCP = 'https://broker.fiware.urbanplatform.portodigital.pt/v2/entities?q=vehicleType==bus&limit=1000&attrs=annotations,location,observationDateTime,fleetVehicleId&options=keyValues';
const BORA = 'https://gbfs.primelayer.pt/gbfs-smartmobility/gbfs/v3/', TUBA = 'https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_bx/pt/';
const json = async (url, more) => (await ask(url, more)).json(), bytes = async url => new Uint8Array(await (await ask(url)).arrayBuffer());
const hub = (org, ...nets) => async () => readHub(await json(`${HUB}${org}/vehicles/positions`), nets, secs());
const rt = (net, url) => async () => ({ [net]: readRT(net, await bytes(url), secs()) });
const bikes = (net, url) => async () => { const [info, status] = await Promise.all(['station_information', 'station_status'].map(f => json(`${url}${f}.json`))); return { [net]: readBikes(net, info, status, secs()) }; };
// these answer with { feed: what there is }, some of them for more than one
const MANY = {
  tml: hub('0XJC9', 'fertagus', 'ttsl', 'mobi'), unir: hub('53JAZ', 'unir'), flavia: hub('QCY2N', 'flavia'), siga: hub('WORLD', 'siga'), // Madeira has no list of its own
  stcp: async () => ({ stcp: readSTCP(await json(STCP), secs()) }),
  smtuc: async () => ({ smtuc: readSMTUC(await json('https://api.planner.agit.pt/v1/datasets/smtuc/realtime/vehicles'), secs()) }),
  tub: rt('tub', 'https://mobibus-gateway.fleetaware.pt/gtfs-rt/feed/vehicle_positions.pb'), aveirobus: rt('aveirobus', OPTIBUS + 'c-e7f9ad18'), busway: rt('busway', OPTIBUS + 'c-aec56622'),
  tuba: bikes('tuba', TUBA), bora: bikes('bora', BORA)
};
const ONE = {
  carris: async () => readCarris(new Uint8Array(await (await ask(CARRIS)).arrayBuffer()), secs()),
  cm: async () => readCM(await (await ask(CM + '/vehicles')).json(), secs()),
  // EMEL's open list of stations (public/around/gira.json) is what everyone gets. The free bikes are not open data: they are only read where
  // whoever runs the site has set GIRA_KEY. Without it nobody is asked
  gira: async key => key ? readDocks(await (await ask(DOCKS, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key }, body: JSON.stringify(GIRA) })).json(), secs()) : null
};
const SOURCES = { ...MANY, ...ONE };
const FROM = { cm1: 'cm', cm2: 'cm', cm3: 'cm', cm4: 'cm', fertagus: 'tml', ttsl: 'tml', mobi: 'tml' }, from = feed => FROM[feed] || feed; // who to ask for each feed
// Carris Metropolitana is sent in pieces: the city, and what is left of each of its four areas, which is the first figure of the line
const piece = v => within(FEEDS.cm.area, v[1], v[2]) ? 'cm' : 'cm' + v[3][0];
const sorted = (k, v) => k in MANY ? v : k !== 'cm' ? { [k]: v } : v.reduce((o, x) => { o[piece(x)]?.push(x); return o; }, { cm: [], cm1: [], cm2: [], cm3: [], cm4: [] });

export class Around extends DurableObject {
  got = {}; tried = {}; busy = {}; // got: { at, v } by feed; the others by source
  near = new Map(); // metro station: { at, answer }

  // asks a source again, unless it was asked less than EVERY ago. When it fails the last answer stays for a minute
  refresh(k) {
    if (!this.busy[k] && Date.now() - (this.tried[k] || 0) > (SLOW[k] || EVERY) - 500) {
      this.tried[k] = Date.now();
      this.busy[k] = SOURCES[k](k === 'gira' && this.env?.GIRA_KEY?.trim()).then(v => { const at = Date.now(); for (const [feed, x] of Object.entries(sorted(k, v))) this.got[feed] = { at, v: x }; }, e => console.error(`${k} failed:`, e.message)).finally(() => { this.busy[k] = null; });
    }
    return this.busy[k];
  }

  // v: null means there is nothing to show, which is not the same as no buses
  say(k, sockets) {
    const g = this.got[k], text = JSON.stringify({ now: Date.now(), of: k, v: g && Date.now() - g.at < KEEP + (SLOW[from(k)] || 0) ? g.v : null });
    for (const ws of sockets) try { ws.send(text); } catch {} // already closing
  }

  // a WebSocket for each visitor with buses on: /api/around?on=carris,cm. What is asked for are feeds, as in public/nets.js
  async fetch(req) {
    const ip = 'ip:' + (req.headers.get('CF-Connecting-IP') ?? ''), on = wanted(new URL(req.url).searchParams);
    if (this.ctx.getWebSockets(ip).length >= PER_IP || this.ctx.getWebSockets().length >= MAX) return new Response('Too many connections', { status: 429 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [ip]); server.serializeAttachment(on); // not as tags: Cloudflare allows 10, and Lisbon has more
    this.ctx.waitUntil(this.welcome(server, on));
    return new Response(null, { status: 101, webSocket: client });
  }
  async welcome(ws, on) {
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + EVERY + 500);
    await Promise.all(on.map(async k => { if (Date.now() - (this.got[k]?.at || 0) > (SLOW[from(k)] || EVERY)) await this.refresh(from(k)); this.say(k, [ws]); }));
  }

  async alarm() {
    const on = {}, seen = this.watching(); // by source: the feeds somebody is looking at
    for (const f of seen.keys()) (on[from(f)] ||= []).push(f);
    if (!Object.keys(on).length) return;
    await this.ctx.storage.setAlarm(Date.now() + EVERY + 500);
    await Promise.all(Object.entries(on).map(async ([k, feeds]) => { if (Date.now() - (this.tried[k] || 0) < (SLOW[k] || 0) - 500) return; await this.refresh(k); const now = this.watching(); for (const f of feeds) this.say(f, now.get(f) || []); }));
  }
  // who is looking at each feed: feed -> connections
  watching() {
    const by = new Map();
    for (const ws of this.ctx.getWebSockets()) for (const f of ws.deserializeAttachment() || []) by.has(f) ? by.get(f).push(ws) : by.set(f, [ws]);
    return by;
  }

  webSocketMessage(ws) { ws.close(1008, 'Read only'); }
  webSocketClose(ws) { ws.close(); }

  // the next buses of Carris Metropolitana near a metro station: { stops: [[name, metres]], list: [[line, to, when, live, stop]] }, or null
  stops(id) {
    const old = this.near.get(id);
    if (old && Date.now() - old.at < STOPS_EVERY) return old.answer;
    const all = STOPS[id], answer = Promise.allSettled(all.map(async ([stop, , , ways], i) => readArrivals(await (await ask(`${CM}/arrivals/by_stop/${stop}`)).json(), ways, secs()).map(a => [...a, i]))).then(r => {
      const bad = r.find(x => x.status === 'rejected');
      if (bad) console.error('stops failed:', bad.reason.message);
      if (bad && r.every(x => x.status === 'rejected')) return null;
      return { stops: all.map(([, name, m]) => [name, m]), list: r.flatMap(x => x.value ?? []).sort((a, b) => a[2] - b[2]).slice(0, 80) };
    });
    this.near.set(id, { at: Date.now(), answer });
    return answer;
  }

  // the stations of Gira for notifications, not older than `old` ms, or null
  async docks(old) {
    if (Date.now() - (this.got.gira?.at || 0) > old) await this.refresh('gira');
    const g = this.got.gira;
    return g && Date.now() - g.at < old + KEEP ? g.v : null;
  }

  // the notices of Carris Metropolitana, or null. A failure is remembered for half a minute only
  notices() {
    if (this.told && Date.now() - this.told.at < (this.told.bad ? 30000 : NOTICES_EVERY)) return this.told.answer;
    const told = this.told = { at: Date.now() };
    return told.answer = ask(CM + '/alerts').then(r => r.json()).then(list => readNotices(list, LINES, secs())).catch(e => { console.error('notices failed:', e.message); told.bad = true; return null; });
  }
}

export const wanted = params => (params.get('on') ?? '').split(',').filter((k, i, a) => Object.hasOwn(FEEDS, k) && a.indexOf(k) === i);

export async function around(req, env, headers) {
  const url = new URL(req.url), it = () => env.AROUND.get(env.AROUND.idFromName('lisbon'), { locationHint: 'weur' }), no = (status, more) => new Response(null, { status, headers: { ...headers, ...more } });
  if (req.method !== 'GET') return no(405, { Allow: 'GET' });
  if (url.pathname === '/api/around/stops') {
    const id = url.searchParams.get('at');
    if (!Object.hasOwn(STOPS, id ?? '')) return no(404);
    let answer = null;
    try { answer = await it().stops(id); } catch (e) { console.error(e.message); }
    return Response.json({ now: Date.now(), ...answer }, { status: answer ? 200 : 503, headers });
  }
  if (url.pathname === '/api/around/notices') {
    let list = null;
    try { list = await it().notices(); } catch (e) { console.error(e.message); }
    return Response.json({ now: Date.now(), list }, { status: list ? 200 : 503, headers });
  }
  if (url.pathname !== '/api/around') return no(404);
  if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket' || !wanted(url.searchParams).length) return no(400);
  if (req.headers.get('Origin') !== url.origin) return no(403); // our own pages only
  return it().fetch(req);
}
