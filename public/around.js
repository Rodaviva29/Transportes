// Everything that runs besides the metro: in Lisbon the buses and trams of Carris, the buses of Carris Metropolitana, trains, boats and the
// stations of Gira, with the city's cycle lanes, and what there is in the other places of nets.js. Only what runs where the map is gets loaded and asked for. Each is off until someone turns it on in Map and settings, and then only shows up close: the metro stays the map.
// Live positions come from /api/around (src/around.js), and the rest from the files tools/around.mjs makes in around/, for the middle of Lisbon, and tools/nets.mjs in nets/. Up close buses.js draws the vehicles.
window.Around = (() => {
  const { NETS, PLACES, FEEDS, scale, runsIn, within, meets, placeAt, chunk, bikesOf } = window.Nets;
  const ALL = Object.keys(NETS), isBikes = k => NETS[k]?.kind === 'bikes', BUS = ALL.filter(k => !isBikes(k)), RACK = ALL.filter(isBikes); // BUS: all that moves, trains and boats too
  const DOTS = 12.6, LANES = 12.6, BIKES = 13.4, NUMBERS = 14.7, STOPS = 15.4, SOLID = 15.6, BRIDGE = 13.4, RACKS = 16.3; // the zoom each thing starts at; SOLID and RACKS: buses and Gira's stations in 3D, and BRIDGE: buses on a bridge over the river
  // what can be taken off the map by itself, in Map and settings
  const PARTS = Object.fromEntries(ALL.map(k => [k, k === 'carris' ? ['bus', 'tram', 'numbers', 'stops'] : k === 'gira' ? ['docks', 'idle', 'lanes', 'quiet'] : isBikes(k) ? ['docks', 'idle'] : ['bus', 'numbers', ...(NETS[k].sides ? ['lines'] : []), 'stops']]));
  const OLD = 180, REACH = 5400, FIRST = 5; // seconds a position is worth showing; seconds ahead at a station; rows before "more"

  // Carris calls all of them buses: the number says which are trams, and which go up a hill on a cable or in a lift
  const timed = k => !!NETS[k].timed; // goes by the timetable: nobody says where these are
  const markOf = line => (/\d/.exec(line) || line)[0].toLowerCase(); // what tells the colour of a line: 'Bx' is the B, and S1 and U1 are both the blue one
  const kindOf = (k, line) => NETS[k].sides && line ? NETS[k].look + '-' + markOf(line) : k !== 'carris' ? NETS[k].look : /^(12|15|18|24|25|28)E$/.test(line) ? 'tram' : /^(53|54|55)E$/.test(line) ? 'lift' : 'bus';
  // the timetable of Carris near a station (around/<station>.json): the next one each way. days: [[date, seconds to add], ...]
  function departures(table, days, sec) {
    return table.list.flatMap(([line, head, stop, m, times]) => {
      let next = Infinity;
      for (const [day, off] of days) for (const kind of table.days[day] || []) {
        let at = off;
        for (const step of times[kind] || []) { at += step * 60; if (at > sec - 30) { next = Math.min(next, at); break; } }
      }
      return next < sec + REACH ? [{ k: 'carris', line, head, stop, m, at: next, wait: next - sec, live: false }] : [];
    });
  }

  // ---------- the way a bus goes ----------
  const KX = 86830, KY = 110540; // metres in a degree, as in tools/around.mjs: the distances along a line only match with the same ones. Each place has its own KX
  // from the ways-*.json: the points of the line, how far along each is, and the stops as [id, metres, seconds]
  function road([line, list, more], kx = KX) {
    let x = 0, y = 0; const pts = [], along = [0], stops = [];
    for (let i = 0; i < line.length; i += 2) pts.push([(x += line[i]) / 1e5, (y += line[i + 1]) / 1e5]);
    for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot((pts[i][0] - pts[i - 1][0]) * kx, (pts[i][1] - pts[i - 1][1]) * KY));
    for (let i = 0; i < list.length; i += 3) stops.push([list[i], list[i + 1], list[i + 2]]);
    return { pts, along, stops, more, len: along.at(-1), kx, wide: 45 };
  }
  // the point so many metres along
  function pointAt(r, m) {
    let a = 1, b = r.pts.length - 1;
    while (a < b) { const c = (a + b) >> 1; if (r.along[c] < m) a = c + 1; else b = c; }
    const p = r.pts[a - 1], q = r.pts[a], f = Math.max(0, Math.min(1, (m - r.along[a - 1]) / (r.along[a] - r.along[a - 1] || 1)));
    return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
  }
  // the same stop is called 360363 in the timetable and 060363 live
  const sameStop = (a, b) => a === b || (a.length === 6 && b.length === 6 && a.slice(1) === b.slice(1));
  // how far along its line a bus is, or null when it is somewhere else. A line may pass twice in the same street: what decides is
  // the stop it says it is going to, and where it was before
  function place(r, [lon, lat], stop, was = null) {
    const ahead = stop ? r.stops.map((s, i) => sameStop(s[0], stop) ? [i ? r.stops[i - 1][1] : 0, s[1]] : null).filter(Boolean) : [];
    let best = null, least = Infinity; const { kx } = r;
    for (let i = 1; i < r.pts.length; i++) {
      const p = r.pts[i - 1], x = (r.pts[i][0] - p[0]) * kx, y = (r.pts[i][1] - p[1]) * KY, u = (lon - p[0]) * kx, v = (lat - p[1]) * KY, f = Math.max(0, Math.min(1, (u * x + v * y) / (x * x + y * y || 1)));
      const off = Math.hypot(u - f * x, v - f * y); if (off > r.wide) continue; // a boat is free to keep away from its line
      const m = r.along[i - 1] + (r.along[i] - r.along[i - 1]) * f, away = ahead.length ? Math.min(...ahead.map(([a, b]) => Math.max(0, a - 80 - m, m - b - 80))) : 0;
      const score = off + Math.min(60, away / 10) + (was === null ? 0 : Math.min(60, m < was - 60 ? (was - m) / 5 : Math.abs(m - was) / 60));
      if (score < least) { least = score; best = m; }
    }
    return best;
  }
  // ---------- how a bus moves ----------
  // Never a jump: from where it is drawn to where it was last seen, in about the time that passed between the two reports, so it is always
  // a little behind and never ahead of what is known. When it has fallen behind it goes faster, up to FASTEST, and what is left
  // is made up after the next report. b: { to, stop, ms, m: how far along it was last seen, go }, r: its line, T: the time things are drawn at
  const FASTEST = 0.035, LOST = 1500, WAIT = 150; // metres in a millisecond (126 km/h); metres from which it fades in at the new place; metres it may have gone too far
  const kxAt = lat => 111320 * Math.cos(lat * Math.PI / 180);
  const gap = (a, b, kx) => Math.hypot((b[0] - a[0]) * (kx || kxAt(a[1])), (b[1] - a[1]) * KY);
  function aim(b, r, T, still) {
    const was = b.go && !still ? spot(b, T) : null, m = r ? place(r, b.to, b.stop, b.m ?? null) : null, far = !was || gap(was.at, b.to, r?.kx) > LOST;
    const go = { r: m === null ? null : r, t0: T, born: far && b.go && !still ? T : b.go?.born };
    b.m = m;
    if (m === null) { go.from = far ? b.to : was.at; go.to = b.to; go.ms = Math.max(b.ms || 15500, gap(go.from, go.to, r?.kx) / FASTEST); }
    else {
      go.a = go.z = m;
      if (!far) {
        const here = was.r === r ? was.m : place(r, was.at, b.stop, m) ?? Math.max(0, m - gap(was.at, b.to, r?.kx));
        if (here > m && here - m <= WAIT) go.a = go.z = here; // a position a little behind the last one: it waits there
        else if (here <= m && m - here <= LOST) go.a = here;
        // what is left between where it is drawn and that point of the line melts away on the go
        const p = pointAt(r, go.a), d = gap(p, was.at, r.kx);
        if (d > 0.5) { go.off = [was.at[0] - p[0], was.at[1] - p[1]]; go.melt = Math.max(1500, d / 0.02); }
      }
      go.ms = Math.max(b.ms || 15500, (go.z - go.a) / FASTEST);
    }
    b.go = go;
  }
  // where it is at a time: { at: [lon, lat], m: metres along its line r, or null, dir: [east, north] }
  function spot(b, T) {
    const g = b.go, f = Math.min(1, Math.max(0, (T - g.t0) / g.ms)); let at, m = null, dx, dy;
    if (g.r) {
      m = g.a + (g.z - g.a) * f; at = pointAt(g.r, m);
      const p = pointAt(g.r, Math.max(0, m - 7)), q = pointAt(g.r, Math.min(g.r.len, m + 7)); dx = (q[0] - p[0]) * g.r.kx; dy = (q[1] - p[1]) * KY;
      const left = g.off ? Math.max(0, 1 - (T - g.t0) / g.melt) : 0; if (left) at = [at[0] + g.off[0] * left, at[1] + g.off[1] * left];
    } else { at = [g.from[0] + (g.to[0] - g.from[0]) * f, g.from[1] + (g.to[1] - g.from[1]) * f]; dx = (g.to[0] - g.from[0]) * kxAt(g.to[1]); dy = (g.to[1] - g.from[1]) * KY; }
    const n = Math.hypot(dx, dy);
    if (n > (g.r ? 0.5 : 12)) {
      // it turns, and never flips round at once
      const to = Math.atan2(dx, dy), by = b.head === undefined ? 0 : Math.atan2(Math.sin(to - b.head), Math.cos(to - b.head)), dt = T - (b.turned ?? -1e9);
      if (b.head === undefined || dt > 2000) b.head = to; else if (dt > 0) b.head += by * (1 - Math.exp(-dt / 250));
      b.turned = T;
    }
    const h = b.head ?? 0;
    return { at, m, r: g.r, dir: [Math.sin(h), Math.cos(h)] };
  }
  // the timetable's seconds from the first stop to a point of the line
  function secondsAt(r, m) {
    const s = r.stops; if (!s.length) return 0;
    const i = s.findIndex(x => x[1] > m); if (i < 0) return s.at(-1)[2]; if (!i) return s[0][2];
    return s[i - 1][2] + (s[i][2] - s[i - 1][2]) * (m - s[i - 1][1]) / (s[i][1] - s[i - 1][1] || 1);
  }
  // the stops still to come: [stop, seconds]. An estimate: from where it was `age` seconds ago, at the speed of the timetable
  const ahead = (r, seen, age, m) => { const from = secondsAt(r, seen); return r.stops.filter(s => s[1] > m + 4).map(s => [s, Math.max(0, s[2] - from - age)]); };

  function create({ map, el, body, t, esc, icons, now, ymd, hhmm, mins, metres, narrow, calm, panel, render, lit, ground, minutes, stations, badge, rails, lift, openRide, openDock, openNet, openRoute, goTo, fit, drop, texts, giraLive }) {
    // giraLive: does the server know the free bikes? Without them Gira is EMEL's open list of stations, and nobody is asked for more
    const counted = k => k !== 'gira' || giraLive; // the other bikes are open data
    const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };
    const on = new Set(ALL); // all of them, until the visitor chooses
    try { const own = JSON.parse(store('around')); if (Array.isArray(own)) { const seen = JSON.parse(store('around-seen')) || ['carris', 'cm', 'gira']; for (const k of ALL) if (seen.includes(k) && !own.includes(k)) on.delete(k); } } catch {} // one that is new since then is on
    const cut = new Set(); // 'carris.tram': what was taken off
    try { for (const k of JSON.parse(store('around-off')) || []) { const [a, b] = String(k).split('.'); if (PARTS[a]?.includes(b)) cut.add(k); } } catch {}
    const shows = (k, part) => on.has(k) && !cut.has(k + '.' + part);
    // ---------- where the map is ----------
    // town: the place in its middle, or null out in the country. What runs there is up, and so is what reaches the middle of the map from a place next to it
    let town = null, upNow = new Set(), feeds = [];
    const up = k => upNow.has(k);
    const moving = k => !isBikes(k) && (shows(k, 'bus') || (k === 'carris' && shows(k, 'tram'))); // does it have any vehicle to show?
    let route = null; // the route whose page is open: { key, k, line, head: where it goes, due: the map still has to go there }
    const other = (k, b) => route && mine?.b !== b && (k !== route.k || wayOf(k, b)[0] !== route.line); // while it is, only its own buses are on the map
    const kindShows = (k, kind) => shows(k, kind === 'tram' || kind === 'lift' ? 'tram' : 'bus');

    // what somebody looks for and opens shows, for this visit, even when it was taken off the map
    function wake(k, part) {
      if (shows(k, part)) return;
      on.add(k); cut.delete(k + '.' + part); delete heard[k]; tries = 0;
      survey(); if (has(k)) { draw(k); fade(k); }
    }

    // ---------- files, each asked for once and again later if it fails ----------
    const files = {};
    function file(name) {
      const f = files[name] ||= { data: null, tried: 0 };
      if (!f.data && Date.now() - f.tried > 20000) {
        f.tried = Date.now();
        fetch(`/${name.includes('/') ? '' : 'around/'}${name}.json`).then(r => r.ok ? r.json() : Promise.reject(), () => Promise.reject()).then(d => { f.data = d; f.bad = false; }, () => { f.bad = true; }).finally(() => { const ways = name.includes('ways-'); if (ways || name === 'map') settle(); if (!ways && (name.includes('/') || /^(map|gira|lanes)$/.test(name))) paint(); render(); });
      }
      return f;
    }

    // the files with the names of a net's lines and stops: in Lisbon the middle comes first, and what is around it when it is looked at
    const mapsOf = k => (k === 'carris' || k === 'cm' ? [files.map?.data?.[k], ...(k === 'cm' ? Object.keys(NETS.cm.feeds).slice(1).map(f => files['nets/' + f]?.data) : [])] : [files['nets/' + k]?.data]).filter(Boolean);
    const stopsOf = k => mapsOf(k).flatMap(m => m.stops);

    // ---------- notices ----------
    // only Carris Metropolitana gives them to everyone: [title, lines, what it does, from, to, text]. Those of Carris are on its site alone, and Gira has none
    const NOTES = 5, told = { list: null, tried: 0, bad: false }, CARRIS_SITE = 'https://www.carris.pt/viaje/alteracoes-de-servico/';
    function notes() {
      if (up('cm') && !document.hidden && Date.now() - told.tried > (told.bad ? 30000 : 300000)) {
        told.tried = Date.now();
        fetch('/api/around/notices').then(r => r.ok ? r.json() : Promise.reject()).then(d => { told.list = d.list; told.bad = false; }, () => { told.bad = true; told.list = null; }).finally(render);
      }
      return up('cm') ? told.list : null;
    }
    // the end of a long list, folded away until its button is pressed. It is always on the page, so that it can slide
    const nextOf = (k, b) => { const n = calls(k, b).next[0]; return n ? t().nextStop(esc(n[0]), inMin(n[1])) : t().byTable; };
    const tail = (key, rows, n) => { const open = more === key; return n > 0 ? `<div class="ar-rest${open ? ' on' : ''}"><div>${rows}</div></div><button class="ar-more" data-ar-more="${key}" aria-expanded="${open}">${open ? t().fewer : t().more(n)}${icons.chev}</button>` : ''; };
    const noteKey = n => 'cm:' + n[3] + n[0], day = T => new Intl.DateTimeFormat(t().locale, { day: 'numeric', month: 'short', timeZone: 'UTC', ...(Math.abs(T - secs()) > 15552000 && { year: 'numeric' }) }).format(T * 1000);
    const when = n => n[3] > secs() ? t().fromDay(day(n[3])) : n[4] ? t().until(day(n[4] - 1)) : '';
    // what the page of notices says about each one that is on; `open`: the one that is unfolded
    function notices(open) {
      const w = t(), fold = (key, mark, title, small, inside) => `<div class="notice${key === open ? ' open' : ''}"><button data-notice="${esc(key)}" aria-expanded="${key === open}"><span class="mark">${mark}</span><span class="grow">${title}<small>${small}</small></span>${icons.chev}</button><div class="fold"><div>${inside}</div></div></div>`;
      let html = '';
      if (up('cm')) {
        const all = notes(), row = n => fold(noteKey(n), sign('cm', n[1][0]), `<b lang="pt">${esc(n[0])}</b>`, [when(n), n[1].length > 1 ? n[1].join(', ') : ''].filter(Boolean).join(' · '), `${w.effects[n[2]] ? `<p class="why">${w.effects[n[2]]}</p>` : ''}<p class="ar-text" lang="pt">${esc(n[5])}</p>`);
        html += `<h3>${w.names.cm}</h3>` + (!all ? `<p class="ar-quiet">${told.bad ? w.none : w.wait}</p>` : !all.length ? `<p class="ar-quiet">${w.noNotices}</p>`
          : all.slice(0, NOTES).map(row).join('') + tail('notices', all.slice(NOTES).map(row).join(''), all.length - NOTES));
      }
      if (up('carris')) html += `<h3>${w.names.carris}</h3>${site()}`;
      if (giraLive && up('gira') && shows('gira', 'docks')) {
        const idle = racks().filter(s => bikes[s[0]]?.[4]);
        html += `<h3>${w.names.gira}</h3>` + (!heard.gira ? `<p class="ar-quiet">${heard.gira === false ? w.noBikes : w.counting}</p>` : idle.length ? fold('gira', bikeOf(true), `<b>${w.idleDocks(idle.length)}</b>`, esc(idle.slice(0, 3).map(s => s[1]).join(', ')), `<p>${esc(idle.map(s => s[1]).join(' · '))}</p>`) : `<p class="ar-quiet">${w.allDocks}</p>`);
      }
      return html && `<div class="ar-notices">${html}</div>`;
    }
    const site = () => `<a class="calm" href="${CARRIS_SITE}" target="_blank" rel="noopener noreferrer"><span class="grow">${t().carrisSite}</span>${icons.out}</a>`;
    const tellOf = (k, line) => { const n = k === 'cm' && notes()?.find(n => n[1].includes(line) && n[3] <= secs()); return n ? `<button class="tell" data-go="alerts" data-open="${esc(noteKey(n))}"><span class="grow" lang="pt">${esc(n[0])}</span>${icons.chev}</button>` : ''; };

    // ---------- live positions ----------
    const fleet = Object.fromEntries(BUS.map(k => [k, new Map()])); // id: { way, t, to: where it was last seen, go: how it gets there }
    const heard = {}; // when each last had something to say; false once it has been quiet for too long
    // what each station of shared bikes has, Gira's and the others': [bikes, free docks, electric ones or null, when (unix seconds), out of use, name, lon, lat, docks]
    let bikes = {};
    // EMEL's list, with its hours, and the stations only the live one knows: [id, name, lon, lat, from, to, docks]
    const seen = id => !bikes[id]?.[4] || !cut.has(bikesOf(id) + '.idle'); // out of service, and taken off?
    const racks = (k = 'gira') => { const list = k === 'gira' && files.gira?.data?.stations || []; return [...list, ...Object.entries(bikes).filter(([id, b]) => b[5] && bikesOf(id) === k && !list.some(s => s[0] === id)).map(([id, b]) => [id, b[5], b[6], b[7], null, null, b[8]])]; };
    let skew = 0, ws = null, tries = 0, again = 0, last = 0, onNow = '';
    const secs = () => (Date.now() + skew) / 1000;
    function receive({ now: T, of, v }) {
      skew = T - Date.now(); last = Date.now();
      const k = FEEDS[of]?.net; if (!up(k)) return;
      if (isBikes(k)) { forget(k); Object.assign(bikes, v); heard[k] = v ? Date.now() : false; draw(k); render(); return; }
      if (!v) { if (!(Date.now() - heard[k] < 45000)) { heard[k] = false; render(); } return; }
      const was = heard[k]; heard[k] = Date.now();
      const all = fleet[k], here = new Set();
      for (const [id, lon, lat, way, at, stop] of v) {
        const b = all.get(id) || {}, news = b.t !== at || b.way !== way; here.add(id); all.set(id, b);
        if (b.way !== way) b.m = null;
        if (news && b.t) b.ms = Math.min(32, Math.max(15.5, at - b.t)) * 1000;
        Object.assign(b, { way, t: at, stop, to: [lon, lat], of });
        if (news || !b.go) head(k, b);
      }
      // one that left this piece may be about to come in another
      const drop = () => { for (const [id, b] of all) if (b.of === of && !here.has(id)) all.delete(id); };
      if (Object.keys(NETS[k].feeds).length > 1 && was) setTimeout(() => { drop(); draw(k); }, 1500); else drop();
      draw(k);
      if (!was) render();
    }
    const forget = k => { for (const id in bikes) if (bikesOf(id) === k) delete bikes[id]; };
    // what the map is looking at, whenever it has moved: which nets are up, and which pieces of them are needed
    function survey(first) {
      const c = map.getCenter(), z = map.getZoom(), [w, s, e, n] = map.getBounds().toArray().flat(), dx = (e - w) * 0.2, dy = (n - s) * 0.2, view = [w - dx, s - dy, e + dx, n + dy], C = Nets.CITY;
      const rim = [[view[0], view[1], C[0], view[3]], [C[2], view[1], view[2], view[3]], [view[0], view[1], view[2], C[1]], [view[0], C[3], view[2], view[3]]].filter(r => r[0] < r[2] && r[1] < r[3]); // what is seen around the middle of Lisbon, if anything
      const own = mine || route, at = own && !NETS[own.k].area ? NETS[own.k].place : placeAt(c.lng, c.lat), reaches = k => [NETS[k].area, ...Object.values(NETS[k].feeds)].some(a => a && within(a, c.lng, c.lat)); // a followed bus keeps its own place until it is let go
      const now = new Set(ALL.filter(k => on.has(k) && ((at && runsIn(k, at)) || ((at || NETS[k].area) && reaches(k)) || own?.k === k)));
      const want = [...now].filter(k => isBikes(k) ? counted(k) && shows(k, 'docks') : moving(k)).flatMap(k => Object.entries(NETS[k].feeds).filter(([f, area], i) => !i || mine?.b.of === f || (z > 11.5 && rim.some(r => meets(r, view) && meets(r, area)))).map(x => x[0]));
      if (z > NUMBERS - 1) for (const f of want) if (FEEDS[f].net === 'cm' && f !== 'cm') file('nets/' + f); // the names of the lines
      const moved = at !== town, nets = [...now].join() !== [...upNow].join(); if (!moved && !nets && want.join() === feeds.join()) return;
      town = at; upNow = now; feeds = want;
      
      if (nets) { for (const k of ALL) if (!up(k)) { fleet[k]?.clear(); if (isBikes(k)) forget(k); delete heard[k]; } order = null; if (card && !up(card.k)) shut(); paint(); }
      connect(); byTable(); if (first !== true && (moved || nets)) render();
    }
    function connect() {
      const want = feeds.join();
      if (document.hidden || !want) return hangUp();
      if (ws && onNow === want) return;
      hangUp(); onNow = want; last = Date.now();
      const s = ws = new WebSocket(`${location.origin.replace('http', 'ws')}/api/around?on=${want}`);
      s.onmessage = e => { if (ws === s) { tries = 0; receive(JSON.parse(e.data)); } };
      s.onclose = () => { if (ws === s) lost(); };
    }
    function hangUp() { const s = ws; ws = null; clearTimeout(again); s?.close(); }
    function lost() {
      hangUp(); tries++;
      let news = false;
      for (const k of BUS) if (up(k) && !timed(k) && moving(k) && !(Date.now() - heard[k] < 45000) && heard[k] !== false) { heard[k] = false; news = true; }
      if (news) render();
      if (!document.hidden) again = setTimeout(connect, Math.min(60, 2 ** tries) * 1000 * (0.75 + Math.random() / 2));
    }
    document.addEventListener('visibilitychange', connect);
    setInterval(() => {
      if (ws && Date.now() - last > (onNow.split(',').every(f => isBikes(FEEDS[f]?.net)) ? 140000 : 50000)) lost(); // bikes speak once a minute
      for (const k of RACK) if (heard[k] && Date.now() - heard[k] > 180000) { forget(k); heard[k] = false; draw(k); }
      for (const k of BUS) { let gone = false; for (const [id, b] of fleet[k]) if (!b.run && secs() - b.t > OLD) { fleet[k].delete(id); gone = true; } if (gone) draw(k); }
    }, 5000);

    // ---------- by the timetable ----------
    // which trains are out there, every second, from the timetable. They are in the fleet like the ones that say where they are, with `run`: their times
    const tableOf = k => files['nets/' + k + '-times'];
    const spots = new Map(); // where each station is, for a train whose tracks haven't arrived: 'cp 94_1008' -> [lon, lat]
    function byTable() {
      for (const k of BUS) {
        if (!timed(k) || !up(k) || document.hidden) continue;
        const f = file('nets/' + k + '-times'); if (!f.data || !mapsOf(k).length) { heard[k] = f.bad || files['nets/' + k]?.bad ? false : undefined; continue; }
        const { day, sec } = now(), all = fleet[k], here = new Set(), was = heard[k]; let news = false;
        for (const s of stopsOf(k)) if (!spots.has(k + ' ' + s[0])) spots.set(k + ' ' + s[0], [s[2], s[3]]); else break;
        for (const [id, way, s, run, no] of moving(k) ? Timed.running(f.data, day, sec) : []) {
          let b = all.get(id); here.add(id); if (!b) { all.set(id, b = { way, run, no, of: k }); news = true; }
          b.t = secs(); b.left = day * 86400 + sec - s; b.to = spotOf(k, b).at;
        }
        for (const id of all.keys()) if (!here.has(id)) { all.delete(id); news = true; }
        heard[k] = Date.now(); if (news) draw(k); if (!was) render();
      }
    }
    setInterval(byTable, 1000);
    // where one is, as spot() says it: on its line, or straight between two stations until that has arrived
    function tabled(k, b) {
      const { day, sec } = now(), s = day * 86400 + sec - b.left + (clock - performance.now()) / 1000, [i, f] = Timed.leg(b.run, s), r = roadOf(k, b.way); let at, m = null, dx, dy;
      b.go ||= {}; b.go.r = r;
      if (r) { const a = r.stops[i][1], z = r.stops[i + 1]?.[1] ?? a; m = b.m = a + (z - a) * f; at = pointAt(r, m); const p = pointAt(r, Math.max(0, m - 7)), q = pointAt(r, Math.min(r.len, m + 7)); dx = (q[0] - p[0]) * kxAt(at[1]); dy = (q[1] - p[1]) * KY; }
      else { const ids = tableOf(k).data.ways[b.way][0], p = spots.get(k + ' ' + ids[i]), q = spots.get(k + ' ' + ids[Math.min(i + 1, ids.length - 1)]); at = [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]; dx = (q[0] - p[0]) * kxAt(at[1]); dy = (q[1] - p[1]) * KY; }
      const n = Math.hypot(dx, dy); return { at, m, r, dir: b.dir = n > 0.5 ? [dx / n, dy / n] : b.dir || [0, 1] };
    }
    const sinceLeft = b => { const { day, sec } = now(); return day * 86400 + sec - b.left; };
    // the stations still to come: [[name, seconds], ...], and the one behind
    function calls(k, b) {
      const s = sinceLeft(b), ids = tableOf(k).data.ways[b.way][0], all = stopsOf(k), name = i => all.find(x => x[0] === ids[i])?.[1] || '', from = ids.findIndex((_, i) => b.run[2 * i] > s), i = from < 0 ? ids.length : from;
      return { next: ids.slice(i).map((_, n) => [name(i + n), b.run[2 * (i + n)] - s]), from: i && i < ids.length ? name(i - 1) : '', part: Timed.leg(b.run, s)[1] };
    }

    // ---------- where each one is, second by second ----------
    const roads = new Map();
    let clock = performance.now(); // the time things are drawn at, the same for the camera
    const wayFile = (k, way) => k === 'carris' ? 'ways-carris' : 'nets/' + chunk(k, way);
    // want: worth asking for its file, because it is seen up close or open
    function roadOf(k, way, want) {
      const id = k + ' ' + way; if (roads.has(id)) return roads.get(id);
      const name = wayFile(k, way), all = (want ? file(name) : files[name])?.data; if (!all) return null;
      const own = all[way], r = own ? road(typeof own[0] === 'string' ? [all[own[0]][0], own[1], own[2]] : own, scale(k)) : null; // the line may be the same as another's, which has it
      roads.set(id, r); if (r && NETS[k].kind === 'boat') r.wide = 400;
      return r;
    }
    const head = (k, b) => b.run ? null : aim(b, roadOf(k, b.way), clock, calm());
    const spotOf = (k, b) => { if (b.run) return tabled(k, b); if (!b.go) head(k, b); return spot(b, clock); };
    // the lines have just arrived: each bus goes over to its own from where it is
    function settle() { for (const k of BUS) for (const b of fleet[k].values()) if (!b.go?.r) head(k, b); }
    const TL = window.TrainLayer?.frame;

    // ---------- on the map ----------
    const lookOf = k => NETS[k].look;
    const look = k => getComputedStyle(document.documentElement).getPropertyValue(`--ar-${k}`).trim();
    // Gira's own bicycle, a G and a b, in a box of 484 by 309. It belongs to EMEL
    const BIKE = 'M101 115A88 88 0 1 0 189 203M101 203H239M286 13H189L383 207M331 137A88 88 0 1 1 321 270';
    const CYCLE = 'M122 118A88 88 0 1 0 122 294A88 88 0 1 0 122 118M362 118A88 88 0 1 0 362 294A88 88 0 1 0 362 118M122 206L190 66H318L362 206M190 66L242 206H122M242 206L330 90M160 66H214M318 66V30H362'; // any other bike
    const gira = (tag = '') => `<svg${tag} viewBox="0 0 484 309" fill="none" stroke="currentColor" stroke-width="26" aria-hidden="true"><path d="${BIKE}"/></svg>`;
    // the number of a line on a small plate, or the sign of a Gira station
    const plates = new Set();
    function plate(name) {
      const [, kind, line] = name.split(':'), c = document.createElement('canvas'), g = c.getContext('2d'), font = '600 10.500px Inter, system-ui, sans-serif', h = 17, rack = kind === 'gira' || kind === 'bike', r = kind === 'bus' || kind === 'cm' ? 4.5 : 8.5, f = rack ? 2 : 1.7; // a bus's is smaller, and there are many
      g.font = font;
      const idle = line === '-', count = rack && line && !idle, w = rack ? (count ? Math.ceil(g.measureText(line).width + 31) : 28) : Math.ceil(Math.max(20, g.measureText(line).width + 10));
      c.width = Math.ceil((w + 2) * f); c.height = Math.ceil((h + 2) * f); g.scale(f, f);
      g.beginPath(); g.roundRect(1, 1, w, h, r); g.fillStyle = look(idle ? 'idle' : kind); g.fill();
      g.lineWidth = 1; g.strokeStyle = look(kind === 'cm' ? 'cm-edge' : 'rim'); g.stroke();
      const ink = look(kind + '-ink');
      if (count) { g.font = font; g.fillStyle = ink; g.textBaseline = 'middle'; g.fillText(line, 27, 1 + h / 2 + 0.6); }
      if (rack) { g.translate(6, 3.6); g.scale(18 / 484, 18 / 484); g.lineWidth = 28; g.lineJoin = 'round'; g.strokeStyle = look(idle ? 'idle-logo' : kind + '-logo'); g.stroke(new Path2D(kind === 'gira' ? BIKE : CYCLE)); }
      else { g.font = font; g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(line, 1 + w / 2, 1 + h / 2 + 0.6); }
      return g.getImageData(0, 0, c.width, c.height);
    }
    const plateFor = name => { if (!plates.has(name)) { plates.add(name); map.addImage(name, plate(name), { pixelRatio: 2 }); } return name; };

    const ramp = (z, v, up) => s => ['interpolate', ['linear'], ['zoom'], z, 0, z + up, v * s];
    const size = (...s) => ['interpolate', ['linear'], ['zoom'], ...s];
    const wayOf = (k, b) => { for (const m of mapsOf(k)) if (m.ways[b.way]) return m.ways[b.way]; return [k === 'cm' ? b.way.split('_')[0] : '', '']; };
    const dotsFrom = k => timed(k) ? 8.5 : DOTS, stopsFrom = k => timed(k) ? 10.5 : STOPS; // trains and their stations matter from farther away than buses and theirs
    // the numbers of the route that is open show from much farther away, over its line
    const signsFrom = k => isBikes(k) ? STOPS - 0.6 : route?.k === k ? 7 : timed(k) ? 12 : NUMBERS, overlap = k => route?.k === k ? true : ['step', ['zoom'], false, isBikes(k) ? 16 : 15, true];
    // [id, source, layer, how much it is seen]
    const LAYERS = {
      lanes: () => ({ type: 'line', source: 'ar-lanes', minzoom: LANES, filter: ['==', ['get', 'shared'], false], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': size(LANES, 1, 15, 2, 17, 4, 20, 12) }, seen: ['line', ramp(LANES, 0.9, 0.8)] }),
      quiet: () => ({ type: 'line', source: 'ar-lanes', minzoom: BIKES, filter: ['==', ['get', 'shared'], true], layout: { 'line-join': 'round' }, paint: { 'line-width': size(BIKES, 0.8, 15, 1.4, 17, 2.6, 20, 7), 'line-dasharray': [2, 1.6] }, seen: ['line', ramp(BIKES, 0.75, 0.8)] }),
      stops: k => ({ type: 'circle', source: 'ar-stops-' + k, minzoom: stopsFrom(k), paint: { 'circle-radius': timed(k) ? size(10.5, 1.2, 14, 3.2, 18, 5.5) : size(STOPS, 1.8, 18, 3.6), 'circle-stroke-width': timed(k) ? size(10.5, 0.8, 14, 1.6) : 1.2 }, seen: ['circle', ramp(stopsFrom(k), timed(k) ? 1 : 0.9, 0.5)] }),
      lines: k => ({ type: 'line', source: 'ar-lines-' + k, minzoom: 8, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': size(9, 1.2, 13, 2.6, 16, 4, 19, 9), 'line-offset': ['interpolate', ['linear'], ['zoom'], 9, ['*', ['get', 'n'], 1.2], 13, ['*', ['get', 'n'], 2.6], 16, ['*', ['get', 'n'], 4], 17.5, 0] }, seen: ['line', ramp(8, 0.9, 1)] }),
      names: k => ({ type: 'symbol', source: 'ar-stops-' + k, minzoom: 12, layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': size(12, 10.5, 16, 13), 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.7, 'text-justify': 'auto', 'text-max-width': 9, 'text-padding': 4 }, paint: { 'text-halo-width': 1.4 }, seen: ['text', ramp(12, 1, 0.5)] }),
      dots: k => ({ type: 'circle', source: 'ar-' + k, minzoom: dotsFrom(k), paint: { 'circle-radius': timed(k) ? size(8.5, 2, 12, 3.6, 18, 4.5) : size(DOTS, 1.6, NUMBERS, 3, 18, 3.6), 'circle-stroke-width': 1 }, seen: ['circle', ramp(dotsFrom(k), timed(k) ? 1 : 0.8, 0.8)] }),
      signs: k => ({ type: 'symbol', source: 'ar-' + k, minzoom: signsFrom(k), layout: { 'icon-image': ['get', 'img'], 'icon-size': ['case', ['==', ['get', 'open'], true], 1.4, 1], 'icon-allow-overlap': overlap(k), 'icon-padding': 1, 'symbol-sort-key': ['get', 'sort'] }, paint: {}, seen: ['icon', ramp(signsFrom(k), 1, 0.4)] })
    };
    const PART = { stops: 'stops', names: 'stops', lines: 'lines', signs: 'numbers', lanes: 'lanes', quiet: 'quiet' }, partOf = (part, k) => isBikes(k) && (part === 'dots' || part === 'signs') ? 'docks' : PART[part]; // the switch of each layer
    const partsOf = k => k === 'gira' ? ['lanes', 'quiet', 'dots', 'signs'] : isBikes(k) ? ['dots', 'signs'] : timed(k) ? [...(NETS[k].sides ? ['lines'] : []), 'stops', 'names', 'dots', 'signs'] : ['stops', 'dots', 'signs'], idOf = (part, k) => `ar-${part}-${k}`;
    const has = k => !!map.getLayer(idOf('dots', k));
    let ready = false, hushed = false, dimmed = false;
    const much = (k, part) => !up(k) || hushed || (part && !shows(k, part)) ? 0 : dimmed ? 0.3 : 1;
    const points = list => ({ type: 'FeatureCollection', features: list.map(([at, properties]) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: at } })) });

    // on a bridge over the river a dot would lie on the water, far below: there the bus itself is drawn from much farther away
    const aloft = (at, dir) => map.getZoom() > BRIDGE && solid.works && lift(TL.toXY(at), dir) > 1;
    const signOf = (k, id) => `ar:${lookOf(k)}` + (bikes[id] ? ':' + (bikes[id][4] ? '-' : bikes[id][0]) : ''); // the sign of a station of bikes
    // everything the map shows of one of them, from what is known now
    function draw(k) {
      const src = map.getSource('ar-' + k); if (!src) return;
      if (isBikes(k)) return k === 'gira' && file('gira'), standing[k] = racks(k).filter(([id]) => seen(id) || id === dock), src.setData(points(standing[k].map(([id, , lon, lat]) => [[lon, lat], { id, kind: bikes[id]?.[4] ? 'idle' : lookOf(k), img: plateFor(signOf(k, id)), open: id === dock, sort: 0 }])));
      const [w, so, e, n] = map.getBounds().toArray().flat(), dx = (e - w) * 0.3, dy = (n - so) * 0.3; // only what is in sight, and a little more
      const close = map.getZoom() > STOPS;
      src.setData(points([...fleet[k]].flatMap(([id, b]) => { if (other(k, b)) return []; const { at, dir } = spotOf(k, b); if (at[0] < w - dx || at[0] > e + dx || at[1] < so - dy || at[1] > n + dy) return []; if (close || timed(k)) roadOf(k, b.way, true); if (aloft(at, dir)) return []; const [line] = wayOf(k, b), kind = kindOf(k, line); return kindShows(k, kind) || mine?.b === b ? [[at, { id, kind, open: mine?.b === b, sort: mine?.b === b ? -1 : kind === 'tram' ? 0 : 1, ...(line ? { img: plateFor(`ar:${kind}:${line}`) } : {}) }]] : []; })));
    }
    // from afar they are dots and numbers: moved often enough for each step to be about a pixel, and less often where that is hard work,
    // one source at a time so no picture waits for both
    let moved = 0, whose = 0, pace = 16, beat = 0; // pace: how long the screen takes from one picture to the next
    function creep() {
      const z = map.getZoom(), out = BUS.filter(k => up(k) && fleet[k].size && z >= (route ? 7 : dotsFrom(k)));
      if (!out.length || hushed || document.hidden || calm() || (solid.works && z > SOLID + 0.6)) return;
      if (clock - moved < Math.min(1000, Math.max(z < 13.7 ? 330 : z < NUMBERS ? 170 : 100, pace * 12)) / out.length) return;
      moved = clock; draw(out[whose++ % out.length]);
    }
    // from where the thing itself is drawn, instead of its dot and its sign
    const solidAt = (k, part) => !solid.works || part === 'stops' || part === 'names' || part === 'lines' || part === 'lanes' || part === 'quiet' ? 0 : isBikes(k) ? RACKS : SOLID;
    const css = (part, k) => part === 'names' ? { 'text-color': look('name'), 'text-halo-color': look('name-edge') } : part === 'lines' ? { 'line-color': byLine(k) } : part === 'stops' ? { 'circle-color': look('stop'), 'circle-stroke-color': look('stop-edge') } : part === 'lanes' || part === 'quiet' ? { 'line-color': look('lane') } : part === 'dots' ? { 'circle-color': look('bus'), 'circle-stroke-color': look('rim') } : {};
    const byLine = k => ['match', ['get', 'kind'], ...[...new Set(Object.keys(NETS[k].sides).map(l => kindOf(k, l)))].flatMap(c => [c, look(c)]), look(lookOf(k))]; // a colour for each line
    function colours(k) {
      for (const part of partsOf(k)) { const p = css(part, k); for (const c in p) map.setPaintProperty(idOf(part, k), c, p[c]); }
      map.setPaintProperty(idOf('dots', k), 'circle-color', k === 'carris' ? ['match', ['get', 'kind'], ['tram', 'lift'], look('tram'), look('bus')] : isBikes(k) ? ['match', ['get', 'kind'], 'idle', look('idle'), look(lookOf(k))] : NETS[k].sides ? byLine(k) : look(lookOf(k)));
      if (lookOf(k) === 'cm') map.setPaintProperty(idOf('dots', k), 'circle-stroke-color', look('cm-edge'));
    }
    function fade(k) {
      for (const part of partsOf(k)) {
        const id = idOf(part, k); if (!map.getLayer(id)) continue;
        const [kind, f] = LAYERS[part](k).seen, v = f(much(k, part === 'signs' && route?.k === k ? null : partOf(part, k)));
        const at = solidAt(k, part); if (at) v.push(at - 0.2, v.at(-1), at + (part === 'signs' ? -0.199 : 0.15), 0); // there the vehicles themselves take over, and at once their signs, or there would be two of each (see rise)
        map.setPaintProperty(id, kind + '-opacity', v); if (kind === 'circle') map.setPaintProperty(id, 'circle-stroke-opacity', v);
      }
    }
    let drawn = false; // the lanes never change: once is enough
    const walk = l => { let x = 0, y = 0; const out = []; for (let i = 0; i < l.length; i += 2) out.push([(x += l[i]) / 1e5, (y += l[i + 1]) / 1e5]); return out; };
    // what is on gets its layers, and what is off loses them once it has faded: nobody pays for what they don't use
    function paint() {
      if (ready !== true) return; // needs the font for the numbers, and the tracks to go under
      const ground = map.getStyle().layers.find(l => l.id === 'b3d' || l.type === 'symbol').id; // on the street: under the houses, the names and the tracks
      const above = kind => kind === 'line' ? BUS.flatMap(k => ['stops', 'dots'].map(p => idOf(p, k))).find(id => map.getLayer(id)) || ground : ground;
      if (upNow.size && !map.getLayer('ar-solid')) map.addLayer(solid.layer, 'trains-gl');
      for (const k of ALL) {
        if (up(k)) {
          if (k === 'gira') { file('gira'); file('lanes'); } else if (!isBikes(k)) file(k === 'carris' || k === 'cm' ? 'map' : 'nets/' + k);
          for (const part of partsOf(k)) {
            const { source, seen, ...layer } = LAYERS[part](k), id = idOf(part, k), kind = seen[0];
            if (!map.getSource(source)) map.addSource(source, { type: 'geojson', data: points([]) });
            if (map.getLayer(id)) continue;
            const soft = { duration: calm() ? 0 : 300, delay: 0 };
            layer.paint = { ...layer.paint, [kind + '-opacity']: seen[1](0), [kind + '-opacity-transition']: soft, ...(kind === 'circle' ? { 'circle-stroke-opacity': seen[1](0), 'circle-stroke-opacity-transition': soft } : {}) };
            if (solidAt(k, part)) layer.maxzoom = solidAt(k, part) + (part === 'signs' ? 1 : 0.15); // the signs are in their place before they are seen again
            map.addLayer({ id, source, ...layer }, part === 'signs' ? 'trains-gl' : timed(k) ? (map.getLayer('ar-way-line') ? 'ar-way-line' : 'ar-solid') : above(kind)); // the numbers go over the tracks: many buses run right above the metro
          }
          const l = k === 'gira' && files.lanes?.data;
          if (l && !drawn) { drawn = true; map.getSource('ar-lanes').setData({ type: 'FeatureCollection', features: ['own', 'shared'].flatMap(of => l[of].map(line => ({ type: 'Feature', properties: { shared: of === 'shared' }, geometry: { type: 'LineString', coordinates: walk(line) } }))) }); }
          const s = isBikes(k) ? [] : stopsOf(k);
          if (s.length) map.getSource('ar-stops-' + k).setData(points(s.map(([id, name, lon, lat]) => [[lon, lat], timed(k) ? { id, name } : { id }])));
          const { sides, south } = NETS[k], lines = sides && mapsOf(k)[0]?.lines; // side by side where they share the tracks
          if (lines) { const own = lines.filter(x => x[0] in sides), end = south ? 1 : 0; map.getSource('ar-lines-' + k).setData({ type: 'FeatureCollection', features: own.map(([line, l]) => { const at = walk(l); if (at[0][end] > at.at(-1)[end]) at.reverse(); return { type: 'Feature', properties: { kind: kindOf(k, line), n: sides[line] }, geometry: { type: 'LineString', coordinates: at } }; }) }); }
          colours(k); draw(k); requestAnimationFrame(() => fade(k));
        } else if (has(k)) {
          fade(k);
          setTimeout(() => {
            if (up(k) || !has(k)) return;
            for (const part of partsOf(k)) map.removeLayer(idOf(part, k));
            for (const s of new Set(partsOf(k).map(p => LAYERS[p](k).source))) map.removeSource(s);
            fleet[k]?.clear(); if (k === 'gira') drawn = false;
            if (!upNow.size && map.getLayer('ar-solid')) map.removeLayer('ar-solid');
          }, calm() ? 0 : 400);
        }
      }
    }
    function toggle(k) {
      if (!on.delete(k)) on.add(k);
      store('around', JSON.stringify([...on])); store('around-seen', JSON.stringify(ALL));
      delete heard[k]; tries = 0; if (isBikes(k)) forget(k);
      if (card && card.k === k) shut();
      if (!on.has(k) && (mine?.k === k || (dock && bikesOf(dock) === k))) drop();
      survey(); render();
    }
    // everything of each that is on shows again
    function whole() { cut.clear(); store('around-off', '[]'); for (const k of ALL) { draw(k); if (has(k)) fade(k); } survey(); }
    function togglePart(id) {
      const [k] = id.split('.');
      if (!cut.delete(id)) cut.add(id);
      store('around-off', JSON.stringify([...cut]));
      if (card && !shows(card.k, 'stops')) shut();
      draw(k); fade(k); survey(); render();
    }

    // ---------- in 3D, up close ----------
    const rgb = c => { const n = c.length === 4 ? [...c.slice(1)].map(x => x + x) : c.slice(1).match(/../g); return n.map(x => parseInt(x, 16) / 255); };
    let paints = {}; // the colours of the bodies
    const DARK = [0.05, 0.06, 0.08], BEAM = [1, 0.96, 0.82], MPP = 40075016.686 * Math.cos(38.745 * Math.PI / 180) / 512;
    // ---------- Gira's stations: a row of docks along the street, the bikes pointing at it, as they stand in the city ----------
    // Nobody says which way each one faces, so it is asked of the streets on the map, once: { at: [x, y] in metres, dir, T: when it was known }
    const faces = new Map(); let looking = 0; const standing = {}; // standing: by net, the stations on the map
    const ROADS = { primary: 0, secondary: 0, tertiary: 0, trunk: 0, minor: 0, service: 8, track: 15, path: 14 }; // metres a kind of street counts as farther
    function face(s) {
      const p = TL.toXY([s[2], s[3]]), q = map.project([s[2], s[3]]), r = Math.min(400, 60 * 2 ** map.getZoom() / MPP), layers = ['highway_minor', 'highway_path', 'highway_major_inner', 'highway_major_casing'].filter(l => map.getLayer(l));
      let best = null, least = 60;
      for (const f of map.queryRenderedFeatures([[q.x - r, q.y - r], [q.x + r, q.y + r]], { layers })) {
        const more = ROADS[f.properties.class] ?? 20;
        for (const line of f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : []) {
          for (let i = 1, a = TL.toXY(line[0]); i < line.length; i++) {
            const b = TL.toXY(line[i]), x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (l * l))), dx = a[0] + x * t - p[0], dy = a[1] + y * t - p[1], d = Math.hypot(dx, dy);
            if (d + more < least && l > 1) { least = d + more; const side = dx * -y + dy * x < 0 ? -1 : 1; best = { dir: [-y / l * side, x / l * side], d }; }
            a = b;
          }
        }
      }
      if (!best && !map.areTilesLoaded()) return;
      const { dir, d } = best || { dir: [0, 1], d: 99 }, back = Math.max(0, 5 - d); // off the middle of the street
      faces.set(s[0], { at: [p[0] - dir[0] * back, p[1] - dir[1] * back], dir, T: clock });
    }
    // Where a station stands over the metro it moves to the nearest place beside the tracks, along the street if it can. Tracks and stations are drawn
    // bigger from afar, so it is worked out for a few zooms, always the same way, and what is between them follows
    const scaleOf = z => Math.max(1, Math.min(2.4, 46 * MPP / 2 ** z / 12)), STEPS = [16, 16.3, 16.6, 17, 17.4, 17.9];
    function offTrack(f, count, z) {
      if (f.count !== count) {
        const far = STEPS.map(z => { const s = scaleOf(z); return Docks.aside(f.at, f.dir, count * Docks.PITCH * s / 2, s, rails.lines, rails.half(z) + 1.5 * MPP / 2 ** z + 0.6); });
        const cost = [1, 1, 1.6, 1.6].map((w, i) => w * (far.at(-1)[i] + far[1][i] / 2)), way = cost.indexOf(Math.min(...cost)), [dx, dy] = f.dir;
        f.count = count; f.to = [[dy, -dx], [-dy, dx], [dx, dy], [-dx, -dy]][way]; f.far = far.map(d => d[way]);
      }
      const i = Math.max(1, STEPS.findIndex(x => z < x)), k = z >= STEPS.at(-1) ? STEPS.length - 1 : i, t = Math.max(0, Math.min(1, (z - STEPS[k - 1]) / (STEPS[k] - STEPS[k - 1]))), m = f.far[k - 1] + (f.far[k] - f.far[k - 1]) * t;
      return [f.at[0] + f.to[0] * m, f.at[1] + f.to[1] * m];
    }
    const bare = id => bikesOf(id) !== 'gira' && !bikes[id]?.[8]; // only bikes, standing on the street
    const docksOf = s => Math.min(60, bikes[s[0]]?.[8] || s[6] || (bare(s[0]) ? Math.max(1, bikes[s[0]]?.[0] || 0) : 12));
    // opens a station and brings the camera to it, until the ring around it fills the view. `spot` says where it is drawn and which way its row runs (degrees), which isn't known from afar
    function comeTo(s) {
      const count = docksOf(s), spot = () => { const f = faces.get(s[0]); return f && { at: TL.toLL(offTrack(f, count, STEPS.at(-1))), row: Math.atan2(f.dir[1], -f.dir[0]) * 180 / Math.PI }; };
      openDock(s[0], { lon: s[2], lat: s[3], wide: count * Docks.PITCH + 4.8, spot });
    }
    // the bikes of each: one that comes or goes fades
    const rows = new Map();
    function stallsOf(s) {
      const b = bikes[s[0]], docks = docksOf(s), key = b && !b[4] ? `${docks}/${b[0]}/${b[1]}` : `${docks}`, r = rows.get(s[0]);
      if (r?.key === key) return r;
      const now = { key, says: b && !b[4] ? bare(s[0]) ? new Array(docks).fill(b[0] ? 1 : 0) : Docks.stalls(s[0], docks, b[0], b[1]) : new Array(docks).fill(0), was: r ? r.says : null, T: clock };
      rows.set(s[0], now); return now;
    }
    let green = {}, idleGrey = null; // green: the colour of each net's bikes
    function drawRacks(k, z, box, night) {
      const a0 = hushed || !shows(k, 'docks') ? 0 : Math.min(1, (z - RACKS + 0.2) / 0.35), up = rise(z, RACKS); if (a0 <= 0) return;
      const px = MPP / 2 ** z, s = scaleOf(z), [w, e, so, n] = box, lost = [];
      const hue = green[k] ||= rgb(look(lookOf(k))); idleGrey ||= rgb(look('idle'));
      solid.docks(s, px / s);
      for (const st of standing[k] || []) {
        const [id, , lon, lat] = st; if (lon < w || lon > e || lat < so || lat > n) continue;
        const open = id === dock, off = !!bikes[id]?.[4], sign = signOf(k, id), own = TL.toXY([lon, lat]), low = [...own, ground(own)], clear = dimmed && !open ? 0.35 : 1;
        const f = faces.get(id); if (!f) { lost.push(st); signAt(sign, low, low, 0, clear, open, 25); continue; } // its sign is there from the start
        const alpha = a0 * (dimmed && !open ? 0.35 : 1) * Math.min(1, (clock - f.T) / 400), row = stallsOf(st), count = row.says.length, step = Docks.PITCH * s, [dx, dy] = f.dir, rx = dy, ry = -dx, half = count * step / 2;
        const [cx, cy] = offTrack(f, count, z), put = i => { const u = (i + 0.5) * step - half; return [cx + rx * u, cy + ry * u]; }, ends = [ground([cx + rx * half, cy + ry * half]), ground([cx - rx * half, cy - ry * half])], colour = off ? idleGrey : hue, turn = Math.min(1, (clock - row.T) / 600);
        const mid = (ends[0] + ends[1]) / 2;
        if (open) solid.flat(3, cx, cy, dx, dy, half + 2.4 * s, half + 2.4 * s, hue, 0.5 * alpha, mid);
        solid.flat(0, cx, cy, dx, dy, 1.7 * s, half + 1.1 * s, DARK, 0.4 * alpha, mid);
        if (night && !off) solid.flat(2, cx, cy, dx, dy, 3 * s, half + 1.5 * s, BEAM, 0.22 * alpha, mid);
        for (let i = 0; i < count; i++) {
          const [x, y] = put(i), zg = ends[1] + (ends[0] - ends[1]) * (i + 0.5) / count, is = row.says[i], had = row.was ? row.was[i] : is;
          if (!bare(id)) solid.part('dock', x, y, dx, dy, colour, alpha, zg, [is, off ? 0 : 1, i]);
          const seen = (is === 1 ? 1 : 0) * turn + (had === 1 ? 1 : 0) * (1 - turn);
          if (seen > 0.01) solid.part('bike', x, y, dx, dy, colour, alpha * seen, zg, [is, 1, i]);
        }
        if (!bare(id)) solid.part('column', cx + rx * (half + 0.8 * s), cy + ry * (half + 0.8 * s), dx, dy, colour, alpha, ends[0], [0, off ? 0 : 1, 0]);
        const box = signAt(sign, low, [cx, cy, mid + 1.75 * s], up * Math.min(1, (clock - f.T) / 400), clear, open, 25), p = solid.screen(cx, cy, mid + 0.6 * s), o = solid.screen(cx + rx * half, cy + ry * half, mid + 0.6 * s), o2 = solid.screen(cx - rx * half, cy - ry * half, mid + 0.6 * s);
        if (p) drawnNow.push({ k, id, x: p[0], y: p[1], r: 12, ends: o && o2 && [o, o2], box });
        if (turn < 1 || clock - f.T < 400) map.triggerRepaint();
      }
      if (lost.length && clock - looking > 350) { looking = clock; setTimeout(() => { for (const x of lost) face(x); map.triggerRepaint(); }); } // never while the map is being drawn
    }
    // There is one sign for each thing at any time. Where 3D begins the one on the map goes and the one drawn here takes its place, at the same
    // point and of the same size; from there it climbs to the top of what it names, and comes down again on the way out.
    // z: the zoom, from: where that kind of 3D begins. 0 on the ground, 1 at the top
    const rise = (z, from) => { const f = Math.max(0, Math.min(1, (z - from + 0.2) / 0.5)); return f * f * (3 - 2 * f); };
    // low, high: [x, y, z] of the two ends. Returns where the sign can be clicked
    function signAt(name, low, high, up, alpha, open, half) {
      const [x, y, z] = low.map((a, i) => a + (high[i] - a) * up), big = open ? 1.4 - 0.15 * up : 1, q = solid.screen(x, y, z);
      solid.plate(name, plate, x, y, z, alpha, big, up);
      return q && [q[0] - half * big, q[1] - (11 + 12 * up) * big, q[0] + half * big, q[1] + 11 * big - (2 + 11 * big) * up];
    }
    let drawnNow = []; // what is on screen: { k, id, x, y: the middle of the body, r, box: of its number }
    const solid = window.BusLayer.create({ id: 'ar-solid', fill() {
      drawnNow = [];
      const z = map.getZoom(), a0 = Math.min(1, (z - SOLID + 0.2) / 0.35), far = a0 <= 0; if (hushed || z <= BRIDGE) return null; // far: only the ones on a bridge
      const S = Math.max(1, (16 + 11 * Math.min(1, Math.max(0, (z - 14) / 1.4))) * MPP / 2 ** z / 12), bounds = map.getBounds(), w = bounds.getWest() - 0.002, e = bounds.getEast() + 0.002, so = bounds.getSouth() - 0.0015, n = bounds.getNorth() + 0.0015, night = lit() ? 1 : 0;
      solid.begin(S);
      for (const k of BUS) {
        if (!up(k)) continue;
        for (const [id, b] of fleet[k]) {
          const open = mine?.b === b; if (other(k, b)) continue;
          if (!open && (b.to[0] < w - 0.02 || b.to[0] > e + 0.02 || b.to[1] < so - 0.016 || b.to[1] > n + 0.016)) continue;
          const { at, dir } = spotOf(k, b); if (at[0] < w || at[0] > e || at[1] < so || at[1] > n) continue;
          const [line] = wayOf(k, b), kind = kindOf(k, line); if (!open && !kindShows(k, kind)) continue;
          roadOf(k, b.way, open || timed(k) || z > STOPS);
          const high = aloft(at, dir), seen = high ? 1 : a0; if (far && !high) continue;
          const shape = kind === 'tram' || kind === 'lift' ? 'tram' : NETS[k].kind === 'rail' || kind === 'boat' ? NETS[k].kind : 'bus', [len, wide, tall] = solid.SIZE[shape], s = solid.scaleOf(shape, S), alpha = seen * (dimmed && !open ? 0.35 : 1) * (b.go.born ? Math.min(1, Math.max(0, clock - b.go.born) / 500) : 1), [cars, gap] = shape === 'rail' ? [NETS[k].cars || 4, 0.7] : [1, 0];
          // right on its line, both ways: two that meet go through each other for a moment
          const [x, y] = TL.toXY(at), h = len / 2 * s, top = q => ground(q) + (high ? lift(q, dir) : 0), zf = top([x + dir[0] * h, y + dir[1] * h]), zb = top([x - dir[0] * h, y - dir[1] * h]), zm = (zf + zb) / 2;
          paints[kind] ||= [rgb(look(kind === 'cm' ? 'cm-body' : kind === 'bus' ? 'bus-body' : kind)), rgb(look('top')), rgb(look(kind === 'cm' ? 'cm-edge' : kind))];
          if (open) solid.flat(3, x, y, ...dir, h * 1.25, h * 1.25, paints[kind][2], 0.5 * alpha, zm);
          if (night && shape !== 'boat') solid.flat(2, x, y, ...dir, h + 4 * s, 5.5 * s, BEAM, 0.3 * alpha, zm);
          solid.flat(0, x, y, ...dir, h + 0.6 * s, (wide + 0.75) * s, DARK, 0.45 * alpha, zm);
          if (z > 16.4 && shape !== 'boat') solid.flat(1, x + dir[0] * (h + 9 * s), y + dir[1] * (h + 9 * s), ...dir, 9 * s, 2.6 * s, BEAM, (night ? 0.7 : 0.4) * alpha, zf);
          solid.body(shape, x, y, ...dir, paints[kind][0], alpha, zf, zb, paints[kind][1]);
          // a train is four cars, each where the track is behind the first
          for (let i = 1, { m, r } = spotOf(k, b), p = [x, y]; i < cars; i++) {
            const back = i * (len + gap) * s, ll = r && m !== null && m > back + h ? pointAt(r, m - back) : null, q = ll ? TL.toXY(ll) : [x - dir[0] * back, y - dir[1] * back], ux = p[0] - q[0], uy = p[1] - q[1], n = Math.hypot(ux, uy) || 1, d = [ux / n, uy / n], z0 = ground(q) + (high ? lift(q, d) : 0);
            solid.flat(0, ...q, ...d, h + 0.6 * s, (wide + 0.75) * s, DARK, 0.45 * alpha, z0); solid.body(shape, ...q, ...d, paints[kind][0], alpha, z0, z0, paints[kind][1]); p = q;
          }
          const p = solid.screen(x, y, zm + tall / 2 * s), o = solid.screen(x + dir[0] * h, y + dir[1] * h, zm + tall / 2 * s);
          const says = line && (open || shows(k, 'numbers')) && (!far || z > NUMBERS);
          const box = says ? signAt(`ar:${kind}:${line}`, [x, y, zm], [x, y, zm + (tall + 1.3) * s], high ? 1 : rise(z, SOLID), alpha / seen, open, kind === 'rail' ? 30 : 17) : null;
          if (p) drawnNow.push({ k, id, x: p[0], y: p[1], r: Math.max(12, o ? Math.hypot(o[0] - p[0], o[1] - p[1]) : 0), box });
        }
      }
      if (far && !drawnNow.length) return null;
      for (const k of RACK) if (up(k)) drawRacks(k, z, [w, e, so, n], night);
      return night;
    } });

    // ---------- the bus whose page is open ----------
    let mine = null, past = null, dock = null; // mine: { key, k, id, b }, and b stays after the bus is gone; past: the one before
    const keyOf = (k, id) => `B:${k}:${id}`;
    // what the app opens: 'B:carris:2766' or nothing. Says it on every redraw
    function pick(key, station, line) {
      if ((mine?.key || null) !== key || dock !== station || (route?.key || null) !== line) shut(); // the card of a stop belongs to what was there before
      if ((route?.key || null) !== line) {
        const [k, no] = (line || '').split(/:(.*)/s), had = route;
        route = line && fleet[k] ? { key: line, k, line: no, head: null, due: true } : null;
        for (const b of BUS) if (has(b)) { map.setLayerZoomRange(idOf('signs', b), signsFrom(b), solidAt(b, 'signs') ? solidAt(b, 'signs') + 1 : 24); map.setLayoutProperty(idOf('signs', b), 'icon-allow-overlap', overlap(b)); fade(b); draw(b); }
        if (had && !route) setTimeout(survey); // it kept the map in its own place
        way(true);
      }
      if (route?.due && laidOut()) { const r = roadOf(route.k, laidOut(), true); if (r) { route.due = false; way(true); fit(r.pts); } }
      if (dock !== station) { const was = dock; dock = station; for (const id of [was, dock]) if (id) draw(bikesOf(id)); }
      if ((mine?.key || null) === key) return;
      const had = mine?.k; past = mine || past; mine = null;
      if (key) { const [, k, id] = key.split(':'), b = fleet[k]?.get(id); if (b) { mine = { key, k, id, b }; roadOf(k, b.way, true); if (!b.go?.r) head(k, b); } }
      if (had) draw(had); if (mine) draw(mine.k); else if (had) setTimeout(survey); // it kept the map in its own place
      way(true);
    }
    const gone = () => !mine || fleet[mine.k].get(mine.id) !== mine.b;
    // for the camera, like a train
    function ride(key) {
      const one = [mine, past].find(x => x?.key === key); if (!one) return null; // the camera still leaves from one that has just been let go
      const { k, b } = one;
      return { key, p: {}, bus: true, pose() { const { at, dir } = spotOf(k, b); return { center: at, bearing: Math.atan2(dir[0], dir[1]) * 180 / Math.PI, high: lift(TL.toXY(at), dir) }; } };
    }
    // its line on the street: strong ahead, and it fades away under the bus. The line itself is laid once; what moves is its gradient, on
    // every frame, because cutting the line again as the bus goes took it away in pieces
    let laid = null, passed = 0, wayAt = null, wayDue = 0; // the line on the map, how many stops are behind, the metres and the time of the last gradient
    const north = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 180 / Math.PI; // the map measures a line in its own projection
    function way(fresh) {
      if (ready !== true || !map.getLayer('ar-solid')) return;
      const it = mine ? { k: mine.k, way: mine.b.way } : route && { k: route.k, way: laidOut() }, r = it?.way && roadOf(it.k, it.way, true);
      if (!r) { if (laid) { laid = null; for (const id of ['ar-way', 'ar-way-stops']) map.getSource(id)?.setData(points([])); } return; }
      const m = mine?.b.go?.r ? spotOf(mine.k, mine.b).m : null;
      if (!fresh && laid === r && Math.abs((m ?? -1) - wayAt) < 0.05) return;
      if (!fresh && map.terrain && performance.now() < wayDue) return; // there each change draws the ground again
      wayDue = performance.now() + 250; wayAt = m ?? -1;
      if (!map.getSource('ar-way')) {
        laid = null; map.addSource('ar-way', { type: 'geojson', lineMetrics: true, data: points([]) }); map.addSource('ar-way-stops', { type: 'geojson', data: points([]) });
        map.addLayer({ id: 'ar-way-line', source: 'ar-way', type: 'line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': size(11, 2.5, 15, 5, 17, 9, 19, 22) } }, 'ar-solid');
        map.addLayer({ id: 'ar-way-stops', source: 'ar-way-stops', type: 'circle', minzoom: 13, paint: { 'circle-radius': size(13, 1.5, 16, 3.5, 19, 7), 'circle-stroke-width': size(13, 1, 17, 2.2), 'circle-opacity': ['case', ['get', 'past'], 0.4, 1], 'circle-stroke-opacity': ['case', ['get', 'past'], 0.3, 1] } }, 'ar-solid');
      }
      const kind = kindOf(it.k, wayOf(it.k, { way: it.way })[0]), c = look(kind === 'cm' ? 'cm-edge' : kind), n = m === null ? 0 : r.stops.filter(s => s[1] < m).length;
      if (laid !== r) {
        if (!r.far) { r.far = [0]; r.pts.forEach((p, i) => { if (i) r.far.push(r.far[i - 1] + Math.hypot(p[0] - r.pts[i - 1][0], north(p[1]) - north(r.pts[i - 1][1]))); }); }
        map.getSource('ar-way').setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r.pts } });
      }
      if (fresh || laid !== r || n !== passed) {
        map.setPaintProperty('ar-way-stops', 'circle-stroke-color', c); map.setPaintProperty('ar-way-stops', 'circle-color', look('stop'));
        map.getSource('ar-way-stops').setData(points(r.stops.map((s, i) => [pointAt(r, s[1]), { past: i < n }])));
      }
      laid = r; passed = n;
      const tone = a => `rgba(${rgb(c).map(x => Math.round(x * 255))},${a})`;
      let from = -2, to = -1; // away from its line: all of it is still to come
      if (m !== null) {
        const i = Math.min(r.pts.length - 1, Math.max(1, r.along.findIndex(x => x > m))), f = (m - r.along[i - 1]) / (r.along[i] - r.along[i - 1] || 1), all = r.far.at(-1), here = (r.far[i - 1] + (r.far[i] - r.far[i - 1]) * f) / all;
        const half = Math.max(6, 13.5 * MPP / 2 ** map.getZoom()) / r.len; // half a bus, as it is drawn
        from = here - half * 4; to = here + half;
      }
      map.setPaintProperty('ar-way-line', 'line-gradient', ['interpolate', ['linear'], ['line-progress'], from, tone(0.22), to, tone(0.85)], { validate: false });
    }

    // all the page and the card say about it
    function trip() {
      const { k, b } = mine, r = roadOf(k, b.way), [line, head] = wayOf(k, b), kind = kindOf(k, line);
      if (b.run) return { k, kind, line, head, age: 0, lost: gone(), more: 0, loading: false, lineless: false, ...(gone() ? { next: [], from: '', part: 0 } : calls(k, b)) };
      const age = Math.max(0, secs() - b.t), lost = gone(), at = r ? spotOf(k, b) : null;
      const next = lost || !at || at.m === null ? [] : ahead(r, Math.max(b.m ?? 0, at.m), age, at.m), all = stopsOf(k), name = id => all.find(s => sameStop(s[0], id))?.[1] || '', road = files[wayFile(k, b.way)];
      const last = next.length ? r.stops[r.stops.indexOf(next[0][0]) - 1] : null;
      return { k, kind, line, head, age, lost, more: r?.more || 0, loading: !r && !lost && !road?.data && !road?.bad, lineless: !r && !!road?.data, next: next.map(([s, sec]) => [name(s[0]), sec]), from: last ? name(last[0]) : '', part: last ? Math.max(0, Math.min(1, (at.m - last[1]) / (next[0][0][1] - last[1] || 1))) : 0 };
    }
    const wordOf = (k, kind) => NETS[k].sides ? NETS[k].kind === 'rail' ? 'metro' : 'bus' : k === 'cp' ? 'rail' : kind === 'cm' ? 'bus' : kind; // what it is, in words
    const tint = kind => `--c:var(--ar-${kind === 'cm' ? 'cm-edge' : kind === 'lift' ? 'tram' : kind})`;
    const inMin = s => minutes(s).replace(' ', '\u00a0');
    const bar = (x, time) => x.from && x.next.length ? `<div class="prog" style="${tint(x.kind)}"><div><i style="width:${(x.part * 100).toFixed(1)}%"></i></div><p><span>${esc(x.from)}</span><span>${esc(x.next[0][0])}</span>${time ? `<b>${inMin(x.next[0][1])}</b>` : ''}</p></div>` : '';
    const status = x => { const w = t(); return x.lost ? timed(x.k) ? w.arrived : w.lost : x.next.length ? w.nextStop(esc(x.next[0][0]), inMin(x.next[0][1])) : timed(x.k) ? w.atEnd : x.loading ? w.loading : x.lineless ? w.noWay : w.offWay; };
    // its page in the panel: the same parts as a train's
    function view({ all, follow, back, icon, when }) {
      const w = t(), tr = texts(), x = mine && trip();
      if (!x) return `<div class="vh" data-grip>${back}<h2 class="grow">${w.lostHead}</h2></div><p class="fine" data-peek>${w.lost}</p>`;
      const long = x.next.length > 6, few = long ? x.next.slice(0, 5) : x.next, row = ([name, s]) => `<li><div><span class="grow">${esc(name)}</span>${mins(s)}</div></li>`;
      return `<div class="vh ar-vh" data-grip>${back}${x.line ? sign(x.k, x.line) : ''}<h2 class="grow">${esc(x.head ? tr.to(x.head) : w.names[x.k])}</h2></div>
        <p class="state" style="${tint(x.kind)}"><span class="dot${x.lost ? ' ring' : ''}"></span><span>${status(x)}</span></p>
        ${bar(x)}
        ${tellOf(x.k, x.line)}<p class="ar-seen">${w.kinds[wordOf(x.k, x.kind)]}${mine.b.no ? ' ' + esc(mine.b.no) : ''} · ${w.names[x.k]} · ${timed(x.k) ? w.byTable : w.seen(x.age)}</p>
        <div class="acts" data-peek>${x.lost && !follow ? '' : `<button class="btn${follow ? '' : ' main'}" data-follow>${icon}${follow ? tr.stopFollow : tr.follow}</button>`}</div>
        ${x.next.length ? `<div class="cap ar-cap"><h3>${w.nextStops}</h3><span>${timed(x.k) ? w.timetable : w.estimate}</span>${when}</div>
        <ol class="next ar-next${long ? ' long' + (all ? ' open' : '') : x.more ? ' cut' : ''}" style="${tint(x.kind)}">${few.map(row).join('')}</ol>
        ${long ? `<div class="ar-rest${all ? ' on' : ''}"><div><ol class="next ar-next on${x.more ? ' cut' : ''}" style="${tint(x.kind)}">${x.next.slice(5).map(row).join('')}</ol>${x.more ? `<p class="fine">${w.beyond(x.more)}</p>` : ''}</div></div>` : ''}
        ${long ? `<button class="rest" data-all aria-expanded="${all}"><span class="grow">${esc(all ? tr.fewerStops : w.moreStops(x.next.length - few.length, x.more, x.head))}</span>${icons.chev}</button>` : ''}
        ${x.more && !long ? `<p class="fine">${w.beyond(x.more)}</p>` : ''}` : ''}
        <p class="foot">${timed(x.k) ? w.tableFoot(w.by[x.k]) : w.foot(w.by[x.k], x.next.length)}</p>`;
    }
    // the card of a ride, on computers
    function rideCard() {
      const w = t(), tr = texts(), x = mine && trip(); if (!x) return '';
      return `<div class="top"><button class="who" data-ride aria-label="${tr.openRide}">${x.line ? sign(x.k, x.line) : ''}<span><span class="to"><b>${esc(x.head ? tr.to(x.head) : t().names[x.k])}</b></span><span>${x.from && x.next.length ? timed(x.k) ? w.byTable : w.seen(x.age) : status(x)}</span></span></button><button class="btn" data-stop aria-label="${tr.stopFollow}">${tr.stop}</button></div>${bar(x, true)}`;
    }

    // ---------- what the search finds, and the page of a route ----------
    // Only where the map is: what runs in the other places isn't loaded. Around Lisbon there are more lines and stops than in its middle, each with a file
    const nearby = () => ALL.filter(k => up(k) || (town && runsIn(k, town))), outer = Object.keys(NETS.cm.feeds).slice(1).map(f => 'nets/' + f);
    const filesOf = k => k === 'gira' ? ['gira'] : isBikes(k) ? [] : k === 'carris' ? ['map'] : k === 'cm' ? ['map', ...outer] : ['nets/' + k];
    const lists = new Map(); // by network: { of: the lists it was made from, routes, places }
    function listOf(k) {
      const all = mapsOf(k); if (!all.length) return null;
      if (lists.get(k)?.of !== all.length) lists.set(k, { of: all.length, routes: Find.routes(Object.assign({}, ...all.map(d => d.ways))), places: Find.places([...new Map(all.flatMap(d => d.stops).map(s => [s[0], s])).values()]) });
      return lists.get(k);
    }
    const FEW = 5, MOST = 40; // rows of each kind before "more", and at all
    // everything but the metro that answers to what was typed, a group for each kind; '' when there is nothing. `metro`: did the metro have something?
    function search(typed, metro) {
      const w = t(), here = nearby(), moves = here.filter(k => !isBikes(k)), asked = typed ? here.flatMap(filesOf).map(file) : [], group = (key, title, rows) => rows.length ? `<div class="way"><h3>${title}</h3>${rows.slice(0, FEW).join('')}${tail('find:' + key, rows.slice(FEW, MOST).join(''), Math.min(rows.length, MOST) - FEW)}</div>` : '';
      const nets = (typed ? Find.findNets(Object.fromEntries(here.map(k => [k, [w.names[k], w.tiles[k], ...w.called[NETS[k].kind], ...(w.called[k] || [])]])), typed) : TILES.filter(up)).map(k => `<button class="go" data-ar-net="${k}">${glyph(k)}<span class="grow">${w.names[k]}<small>${w.what[k]}</small></span></button>`);
      if (!typed) return nets.length ? `<div class="ar found"><div class="way"><h3>${w.others}</h3>${nets.join('')}</div></div>` : '';
      const routes = moves.flatMap(k => Find.findRoutes(listOf(k)?.routes || [], typed).map(r => [k, r])).sort((a, b) => a[1].line.length - b[1].line.length)
        .map(([k, { line, heads }]) => `<button class="go" data-ar-route="${esc(k + ':' + line)}">${sign(k, line)}<span class="grow">${esc(endsOf(heads))}<small>${w.names[k]}</small></span></button>`);
      const stops = Find.findPlaces(moves.flatMap(k => (listOf(k)?.places || []).map(p => ({ ...p, k }))), typed).slice(0, MOST)
        .map(p => `<button class="go" data-ar-stop="${esc(p.k + ':' + p.stop[0])}">${glyph(p.k)}<span class="grow">${esc(p.name)}<small>${esc(p.lines.join(', '))}</small></span></button>`);
      const racked = Find.findDocks(here.filter(isBikes).flatMap(k => racks(k)), typed).map(s => `<button class="go" data-ar-dock="${esc(s[0])}">${bikeOf(bikes[s[0]]?.[4], bikesOf(s[0]))}<span class="grow">${esc(s[1])}<small>${free(s[0]) || (bikesOf(s[0]) === 'gira' ? w.giraNo(esc(s[0])) : w.names[bikesOf(s[0])])}</small></span></button>`);
      const html = group('nets', w.others, nets) + group('routes', w.routes, routes) + group('stops', w.stopsHead, stops) + group('docks', w.docksHead, racked);
      const late = asked.some(f => !f.data && !f.bad), bad = asked.some(f => !f.data && f.bad);
      return html || late || bad ? `<div class="ar found">${html}${late ? `<p class="note">${w.seeking}</p>` : bad ? `<p class="note">${w.notAll}</p>` : ''}</div>` : '';
    }
    const endsOf = heads => heads.slice(0, 2).map(h => h[0]).join(' – ');
    const routeNow = () => route && listOf(route.k)?.routes.find(r => r.line === route.line);
    // the way that is drawn: of the ones that go there, the one with the most stops
    function laidOut() {
      const r = routeNow(), ways = r && (r.heads.find(h => h[0] === route.head) || r.heads[0])[1]; if (!ways) return null;
      const many = id => roadOf(route.k, id, true)?.stops.length || 0;
      return ways.reduce((a, b) => many(b) > many(a) ? b : a);
    }
    function viewRoute(key, { back, whole }) {
      const w = t(), [k, line] = key.split(':'), kind = kindOf(k, line), r = (up(k) && filesOf(k).forEach(file), routeNow());
      if (!r) return `<div class="vh ar-vh" data-grip>${back}<h2 class="grow">${esc(line)}</h2></div><p class="note" data-peek>${filesOf(k).every(f => files[f]?.data) ? w.noRoute : filesOf(k).some(f => files[f]?.bad) ? w.none : w.seeking}</p>`;
      const id = laidOut(), road = id && roadOf(k, id), head = (r.heads.find(h => h[0] === route.head) || r.heads[0])[0], all = stopsOf(k), name = id => all.find(s => sameStop(s[0], id)), lines = id && files[wayFile(k, id)];
      const out = [...fleet[k]].filter(([, b]) => wayOf(k, b)[0] === line).map(([id, b]) => {
        const rd = roadOf(k, b.way, true), at = rd && spotOf(k, b), next = at && at.m !== null ? ahead(rd, Math.max(b.m ?? 0, at.m), Math.max(0, secs() - b.t), at.m)[0] : null;
        return { id, to: wayOf(k, b)[1], says: next ? texts().nextIs(esc(name(next[0][0])?.[1] || '')) : w.seen(Math.max(0, secs() - b.t)), wait: next ? `<span class="in">${mins(next[1])}</span>` : '' };
      }).sort((a, b) => (b.to === head) - (a.to === head) || (a.id < b.id ? -1 : 1));
      const rows = out.map(x => `<button class="go" data-ar-ride="${esc(keyOf(k, x.id))}"><span class="grow">${esc(texts().to(x.to))}<small>${x.says}</small></span>${x.wait}</button>`);
      const stops = road ? road.stops.map(s => [s[0], name(s[0])]).filter(s => s[1]) : [];
      return `<div class="vh ar-vh" data-grip>${back}${sign(k, line)}<div class="grow"><h2>${w.names[k]}</h2><p>${esc(endsOf(r.heads))}</p></div>${whole}</div>
        <div class="sec" data-peek><span>${heard[k] === false ? w.none : heard[k] ? `<b>${out.length}</b> ${w.onRoute(out.length)}` : w.wait}</span><span>${stops.length ? w.stopCount(stops.length + (road.more || 0)) : ''}</span></div>
        <div class="ar">${rows.length ? `<div class="way"><h3>${timed(k) ? w.byTable : w.live}</h3>${rows.slice(0, 3).join('')}${tail('route:' + key, rows.slice(3).join(''), rows.length - 3)}</div>` : ''}
        <div class="way"><h3>${w.stopsHead}</h3>${r.heads.length > 1 ? `<div class="ar-heads" role="group" aria-label="${w.heads}">${r.heads.map(h => `<button data-ar-head="${esc(h[0])}" aria-pressed="${h[0] === head}">${esc(texts().to(h[0]))}</button>`).join('')}</div>` : ''}
        ${stops.length ? `<ol class="next ar-stops${road.more ? ' cut' : ''}" style="${tint(kind)}">${stops.map(([id, s]) => `<li><button data-ar-stop="${esc(k + ':' + s[0])}"><span class="grow">${esc(s[1])}</span></button></li>`).join('')}</ol>${road.more ? `<p class="fine">${w.beyond(road.more)}</p>` : ''}` : `<p class="note">${lines?.data ? w.noStops : lines?.bad ? w.none : w.loading}</p>`}</div></div>`;
    }

    // ---------- the page of a Gira station ----------
    function viewDock(id, { back, way: arrow, bell }) {
      const w = t(), tr = texts(), k = bikesOf(id), own = k === 'gira', s = racks(k).find(x => x[0] === id), n = bikes[id];
      if (!s) return `<div class="vh" data-grip>${back}<h2 class="grow">${w.names[k]}</h2></div><p class="fine" data-peek>${files.gira?.bad ? w.none : w.wait}</p>`;
      const [, name, lon, lat, from, to, docks] = s, { sec } = now(), at = x => x.split(':').reduce((h, m) => h * 60 + +m, 0) * 60;
      const isOpen = from && (at(from) < at(to) ? sec >= at(from) && sec < at(to) : sec >= at(from) || sec < at(to));
      const metro = stations.map(m => [metres([lon, lat], [m.lon, m.lat]), m]).sort((a, b) => a[0] - b[0])[0], far = d => d < 995 ? Math.max(10, Math.round(d / 10) * 10) + ' m' : (d / 1000).toFixed(1).replace('.', w.dec) + ' km';
      const row = (what, says) => `<div class="go none"><span class="grow">${what}</span><span class="in"><b>${says}</b></span></div>`;
      let state = !counted(k) ? '' : !shows(k, 'docks') ? `<p class="ar-quiet">${w.giraOff}</p>` : `<p class="ar-quiet">${heard[k] === undefined ? w.counting : w.noBikes}</p>`;
      if (n?.[4]) state = `<p class="state" style="--c:var(--old)"><span class="dot ring"></span><span>${w.outOfUse}</span></p>`;
      else if (n) {
        const [all, free, electric, seen] = n, cells = electric === null ? { any: all } : { electric, any: all - electric }, idle = Math.max(0, (n[8] || 0) - all - free); // idle: docks, or bikes in them, that can't be used
        state = `<p class="state" style="--c:var(--good)"><span class="dot"></span><span>${w.reported(Math.max(0, secs() - seen))}</span></p>
          <div class="ar-count"><div><b>${all}</b><span>${w.bikeWord(all)}</span>${electric === null ? '' : `<small>${w.split(electric, all - electric)}</small>`}</div>${n[8] || own ? `<div><b>${free}</b><span>${w.dockWord(free)}</span></div>` : ''}</div>
          ${n[8] || own ? `<div class="ar-docks" aria-hidden="true">${Object.entries({ ...cells, free, idle }).map(([c, k]) => `<i class="${c}"></i>`.repeat(k)).join('')}</div>
          <p class="ar-keys" aria-hidden="true">${electric === null ? '' : `<span><i class="electric"></i>${w.electric}</span>`}<span><i class="any"></i>${electric === null ? w.bikesKey : w.classic}</span><span><i class="free"></i>${w.freeKey}</span>${idle ? `<span><i class="idle"></i>${w.idleKey(idle)}</span>` : ''}</p>` : ''}`;
      }
      return `<div class="vh ar-vh" data-grip>${back}${n?.[4] ? glyph(k).replace(/class="([^"]+)"/, 'class="$1 idle"') : glyph(k)}<h2 class="grow">${esc(name)}</h2></div>
        <div class="under"${own ? '' : ' style="--hue:var(--ar-bike)"'}><p>${own ? w.giraNo(id) : w.bikesFrom(w.names[k])}</p>${state}
        <div class="acts" data-peek><a class="btn main" href="https://www.google.com/maps/dir/?api=1&amp;travelmode=walking&amp;destination=${lat.toFixed(6)},${lon.toFixed(6)}" target="_blank" rel="noopener noreferrer">${arrow}${tr.directions}</a>${own ? bell(id) : ''}</div></div>
        ${!own ? '' : `<div class="ar"><div class="way">${docks || n?.[8] ? row(w.docks, docks || n[8]) : ''}${from ? row(`${w.hours}<small>${isOpen ? w.isOpen : w.isShut}</small>`, `${from} – ${to}`) : ''}</div>
        <div class="way"><h3>${w.nearMetro}</h3><button class="go" data-station="${metro[1].id}">${metro[1].lines.map(badge).join('')}<span class="grow">${esc(metro[1].name)}</span><span class="in"><b>${far(metro[0])}</b></span></button></div></div>`}`;
    }

    // ---------- its button at home, and the page behind it ----------
    // the signs of each one, in their own colours: they belong to EMEL, Carris and Carris Metropolitana
    const RINGS = ['M640 116A384 384 0 1 0 640 784A384 384 0 0 1 529 687A240 252 0 1 1 529 213A384 384 0 0 1 640 116zM751 213A384 384 0 0 1 751 687A240 252 0 0 1 640 604A240 252 0 0 0 640 296A240 252 0 0 1 751 213z',
      'M640 116A384 384 0 1 1 640 784A384 384 0 0 0 751 687A240 252 0 1 0 751 213A384 384 0 0 0 640 116zM529 213A384 384 0 0 0 529 687A240 252 0 0 0 640 604A240 252 0 0 1 640 296A240 252 0 0 0 529 213z'], WAVE = 'M136.5 336.9A84.5 84.5 0 0 1 27.5 256A84.5 84.5 0 0 1 112 171.5A84.5 84.5 0 0 1 196 237A72.3 72.3 0 0 1 268 171.5A72.3 72.3 0 0 1 340 237A72.3 72.3 0 0 1 412 171.5A72 72 0 0 1 483.5 253';
    const GLYPHS = {
      gira: () => gira(' class="ar-glyph gira"'),
      carris: () => `<svg class="ar-glyph carris" viewBox="64 64 1152 772" aria-hidden="true"><path d="${RINGS[0]}"/><path class="b" d="${RINGS[1]}"/></svg>`,
      cm: () => `<svg class="ar-glyph cm" viewBox="2 146 508 217" aria-hidden="true"><path d="${WAVE}" fill="none" stroke-width="51" stroke-linecap="round" stroke-linejoin="round"/><circle cx="136.5" cy="336.5" r="25.5"/><circle cx="483.5" cy="253.5" r="25.5"/></svg>`
    };
    // the others get a plain drawing of what they are
    const PLAIN = {
      bus: '<rect x="4" y="3.500" width="16" height="14" rx="3"/><path d="M4 11.500h16M8 14.600h.01M16 14.600h.01M7 17.500v2.500M17 17.500v2.500"/>',
      rail: '<rect x="5.500" y="3" width="13" height="14.500" rx="4"/><path d="M5.500 10.500h13M9 14h.01M15 14h.01M9 17.500 6.500 21M15 17.500l2.500 3.500"/>',
      boat: '<path d="M3 14.500h18l-2.500 5h-13zM6 14.500V9h12v5.500M9.500 9V5h5v4"/>',
      bikes: '<circle cx="6" cy="15.500" r="3.700"/><circle cx="18" cy="15.500" r="3.700"/><path d="M6 15.500 9 8h6.500L18 15.500M9 8l3 7.500H6M12 15.500 15.500 8.500M7.500 8h3M15.500 8V5.500h2.500"/>'
    };
    const glyph = k => GLYPHS[k]?.() || `<svg class="ar-glyph plain ${lookOf(k)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PLAIN[NETS[k].kind]}</svg>`;
    const TILES = ['gira', 'carris', 'cm', 'mdp', 'stcp', 'unir', 'fertagus', 'mts', 'ttsl', 'mobi', ...ALL.filter(k => !['lisboa', 'porto'].includes(NETS[k].place)), 'cp'];
    const tiles = () => { const l = TILES.filter(up), w = t(); return l.length ? `<div class="ar-tiles${l.length > 3 ? ' many' : ''}" data-peek>${l.map(k => `<button data-net="${k}" aria-label="${w.names[k]}">${glyph(k)}<span>${w.tiles[k]}</span></button>`).join('')}</div>` : ''; };
    // how many of each are out there, for the top of home: only of what is on, and once it is known. Trams aren't buses, and what goes by the timetable isn't counted with what is live
    const home = (k, b) => timed(k) || b.of === Object.keys(NETS[k].feeds)[0]; // counted wherever the map is, so that the number stays the same while it moves
    function counts() {
      const out = [], buses = BUS.filter(k => up(k) && NETS[k].kind === 'bus' && !timed(k) && shows(k, 'bus')).reduce((n, k) => n + [...fleet[k].values()].filter(b => home(k, b) && !['tram', 'lift'].includes(kindOf(k, wayOf(k, b)[0]))).length, 0);
      if (buses) out.push(['buses', buses]);
      if (up('mdp') && fleet.mdp.size) out.push(['trains', fleet.mdp.size]);
      const sharing = RACK.filter(up); if (!sharing.length) return out;
      if (up('gira')) file('gira');
      const known = Object.values(bikes), docks = sharing.flatMap(k => racks(k)).filter(s => seen(s[0])).length;
      if (known.length) out.push(['bikes', known.reduce((n, b) => n + b[0], 0)]);
      if (docks) out.push(['docks', docks]);
      return out;
    }
    // the nearest ones keep their order until the map has moved a little, so nothing runs away from the finger
    let order = null; // { k, at, ids }
    const RIGHT = 12;
    // some bring out the next timetable late: until then the last one goes on, and we say so
    const endOf = k => { const d = tableOf(k)?.data?.ends; return d && d < ymd(now().day) ? ' ' + t().oldTable(day(Timed.number(d) * 86400)) : ''; };
    function viewNet(k, back) {
      const w = t(), c = map.getCenter(), at = [c.lng, c.lat], far = d => d < 995 ? [Math.max(10, Math.round(d / 10) * 10), 'm'] : [(d / 1000).toFixed(1).replace('.', w.dec), 'km'];
      const own = k === 'gira', two = isBikes(k), all = two ? new Map(racks(k).filter(s => seen(s[0])).map(s => [s[0], s])) : new Map([...fleet[k]].filter(([, b]) => kindShows(k, kindOf(k, wayOf(k, b)[0])))), where = x => two ? [x[2], x[3]] : spotOf(k, x).at;
      if (order?.k !== k || metres(order.at, at) > 150 || !order.ids.length) order = { k, at, ids: [...all].map(([id, x]) => [metres(at, where(x)), id]).sort((a, b) => a[0] - b[0]).slice(0, 40).map(x => x[1]) };
      const list = order.ids.filter(id => all.has(id)), none = own ? files.gira?.bad : heard[k] === false;
      const rows = list.map(id => {
        const x = all.get(id), [n, unit] = far(metres(at, where(x))), away = `<span class="in"><b>${n}</b><small>${unit}</small></span>`;
        if (two) return `<button class="go" data-ar-dock="${id}">${bikeOf(bikes[id]?.[4], k)}<span class="grow">${esc(x[1])}${bikes[id] ? `<small>${bikes[id][4] ? w.outOfUse : `${w.bikes(bikes[id][0])}${bare(id) ? '' : ` · ${bikes[id][1]} ${w.dockWord(bikes[id][1])}`}`}</small>` : ''}</span>${away}</button>`;
        const [line, head] = wayOf(k, x);
        return `<button class="go" data-ar-ride="${keyOf(k, id)}">${line ? sign(k, line) : ''}<span class="grow">${esc(head || w.names[k])}<small>${timed(k) ? nextOf(k, x) : w.seen(Math.max(0, secs() - x.t))}</small></span>${away}</button>`;
      });
      const total = two ? counted(k) ? Object.values(bikes).reduce((n, b) => n + b[0], 0) : all.size : [...all.values()].filter(b => home(k, b)).length;
      // side by side: how many are out there, and what there is to know about them
      const big = (n, word) => `<span><b>${n}</b>${word}</span>`, idle = own && Object.values(bikes).filter(b => b[4]).length;
      const tellAll = (n, word) => `<button data-go="alerts"${k === 'gira' ? ' data-open="gira"' : ''}>${big(n, word)}${icons.chev}</button>`;
      const told = k === 'carris' ? `<a href="${CARRIS_SITE}" target="_blank" rel="noopener noreferrer"><span><b class="word">${w.noticesHead}</b>${w.onSite}</span>${icons.out}</a>` : k === 'cm' && notes()?.length ? tellAll(notes().length, w.noticeWord(notes().length)) : idle ? tellAll(idle, w.idleWord(idle)) : '';
      return `<div class="vh ar-vh" data-grip>${back}${glyph(k)}<h2 class="grow">${w.names[k]}</h2></div>
        <div class="ar-total" data-peek><div>${total ? big(total, two ? counted(k) ? w.running.gira(total) : w.stationWord(total) : w.running.cm(total)) : `<span>${none ? w.none : two ? !counted(k) ? '…' : heard[k] === false ? w.noBikes : w.counting : heard[k] ? w.noneNow : w.wait}</span>`}</div>${told}</div>
        ${timed(k) ? `<p class="note">${w.tableNote}${endOf(k)}</p>` : ''}
        ${rows.length ? `<div class="ar"><div class="way"><h3>${w.nearHead}</h3>${rows.slice(0, RIGHT).join('')}${tail('net:' + k, rows.slice(RIGHT).join(''), rows.length - RIGHT)}</div></div>` : ''}`;
    }

    // ---------- the card of what was tapped ----------
    // a stop has a card on the map; a bus and a Gira station have a page in the panel
    let card = null; // { k, kind: 'stop', id, el }
    const top = document.createElement('div'); top.className = 'ar-cards'; el.append(top);
    const sign = (k, line) => `<span class="ar-no ${kindOf(k, line)}">${esc(line)}</span>`;
    const cycle = `<svg viewBox="0 0 484 309" fill="none" stroke="currentColor" stroke-width="26" stroke-linejoin="round" aria-hidden="true"><path d="${CYCLE}"/></svg>`;
    const bikeOf = (idle, k = 'gira') => `<span class="ar-no gira ${lookOf(k)}${idle ? ' idle' : ''}">${k === 'gira' ? gira() : cycle}</span>`;
    const free = id => bikes[id] ? bikes[id][4] ? t().outOfUse : t().bikes(bikes[id][0]) : '';
    const find = ({ k, kind, id }) => kind === 'vehicle' ? fleet[k].get(id) : (kind === 'gira' ? racks(k) : stopsOf(k)).find(s => s[0] === id);
    const placeOf = (c, x) => c.kind === 'vehicle' ? spotOf(c.k, x).at : [x[2], x[3]];
    function says(c, x) {
      const w = t();
      const lines = x[4].split(' ');
      let next = '';
      if (timed(c.k)) { // what leaves from here
        const f = file('nets/' + c.k + '-times').data, { day, sec } = now(); if (f) next = Timed.board(f, c.id, day, sec, 10800).slice(0, 5).map(d => { const [line, head] = wayOf(c.k, d); return `<li>${sign(c.k, line)}<span>${esc(head)}</span>${mins(d.wait)}</li>`; }).join('');
        return `<b><span>${esc(x[1])}</span></b><small>${w.names[c.k]} · ${w.byTable}</small>${next ? `<ol class="ar-board">${next}</ol>` : `<em>${lines.map(l => sign(c.k, l)).join('')}</em>${f ? `<small>${w.noneSoon}</small>` : ''}`}`;
      }
      return `<b><span>${esc(x[1])}</span></b><small>${w.names[c.k]}</small><em>${lines.slice(0, 12).map(l => sign(c.k, l)).join('')}${lines.length > 12 ? `<small>+${lines.length - 12}</small>` : ''}</em>`;
    }
    function tell() {
      if (!card) return;
      const x = find(card);
      if (!x || !up(card.k)) return shut();
      const html = says(card, x);
      if (html !== card.html) { card.box.innerHTML = card.html = html; card.w = card.box.offsetWidth; card.h = card.box.offsetHeight; }
      follow();
    }
    function follow() {
      const x = card && find(card); if (!x) return;
      const p = map.project(placeOf(card, x)), r = panel.getBoundingClientRect(), half = card.w / 2, under = p.y < card.h + (narrow() ? document.getElementById('bar').offsetTop + 66 : 24);
      const min = !narrow() && p.y - card.h - 20 < r.bottom ? r.right + 8 : 8;
      card.el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`;
      card.box.style.setProperty('--dx', Math.round(Math.max(min + half - p.x, Math.min(0, innerWidth - 8 - half - p.x))) + 'px');
      card.el.classList.toggle('below', under);
    }
    function shut() {
      if (!card) return;
      const { el: old } = card; card = null;
      old.classList.remove('on'); setTimeout(() => old.remove(), 200);
    }
    function open(what) {
      shut();
      const c = document.createElement('div'), box = document.createElement('div');
      c.className = 'ar-card'; box.setAttribute('role', 'status'); c.append(box); top.append(c);
      card = { ...what, el: c, box, html: '' };
      tell(); c.offsetWidth; c.classList.add('on');
    }
    // what is under the mouse or the finger; vehicles first, then Gira, then stops
    const beside = (x, y, [ax, ay], [bx, by]) => { const u = bx - ax, v = by - ay, f = Math.max(0, Math.min(1, ((x - ax) * u + (y - ay) * v) / (u * u + v * v || 1))); return Math.hypot(ax + u * f - x, ay + v * f - y); }; // from a point to a stretch
    function at({ x, y }, r) {
      if (hushed) return null;
      let best = null, least = Infinity;
      for (const v of drawnNow) { const b = v.box, d = b && x > b[0] - r && x < b[2] + r && y > b[1] - r && y < b[3] + r ? 0 : v.ends ? beside(x, y, ...v.ends) : Math.hypot(v.x - x, v.y - y); if (d < v.r + r && d < least) { least = d; best = { k: v.k, kind: isBikes(v.k) ? 'gira' : 'vehicle', id: v.id }; } }
      if (best) return best;
      const close = solid.works && map.getZoom() > SOLID, layers = ALL.filter(up).flatMap(k => partsOf(k).filter(p => (p === 'dots' || (partOf(p, k) !== 'lanes' && partOf(p, k) !== 'quiet' && shows(k, partOf(p, k)))) && (!isBikes(k) || shows(k, 'docks')) && !(close && !isBikes(k) && p !== 'stops' && p !== 'names') && p !== 'lines').map(p => idOf(p, k))).filter(id => map.getLayer(id));
      if (!layers.length) return null;
      for (const f of map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers })) {
        const [, part, k] = f.layer.id.split('-'), kind = part === 'stops' || part === 'names' ? 'stop' : isBikes(k) ? 'gira' : 'vehicle', c = { k, kind, id: String(f.properties.id) }, s = find(c); if (!s) continue;
        const p = map.project(placeOf(c, s)), d = Math.hypot(p.x - x, p.y - y) + (kind === 'stop' ? 200 : kind === 'gira' ? 100 : 0);
        if (d < least) { least = d; best = c; }
      }
      return best;
    }
    map.on('render', () => { if (card) follow(); });
    setInterval(tell, 1000);
    map.on('zoomend', () => { for (const k of BUS) if (up(k)) draw(k); });
    map.on('moveend', survey);
    addEventListener('keydown', e => { if (e.key === 'Escape' && card && !hushed) { e.stopImmediatePropagation(); shut(); } }, true);

    // ---------- at a metro station ----------
    const asked = {}; // by station: { at, busy, data } from /api/around/stops
    function theirs(id) {
      const a = asked[id] ||= { at: 0, data: null };
      if (!a.busy && !document.hidden && Date.now() - a.at > 30000) {
        a.busy = true; a.at = Date.now();
        fetch('/api/around/stops?at=' + id, { signal: AbortSignal.timeout?.(12000) }).then(r => r.ok ? r.json() : null).catch(() => null).then(d => {
          a.busy = false;
          if (d) { a.data = d; a.skew = d.now - Date.now(); a.got = Date.now(); } else if (!(Date.now() - a.got < 90000)) a.data = false;
          render();
        });
      }
      return a;
    }
    let more = null; // the station whose list is open to the end
    function near(s) {
      const w = t(), rows = [], notes = [], { day, sec } = now();
      let wait = false;
      if (on.has('carris')) {
        const f = file(s.id);
        if (f.data) { if (f.data.days[ymd(day)]) rows.push(...departures(f.data, [[ymd(day - 1), -86400], [ymd(day), 0], [ymd(day + 1), 86400]], sec)); else notes.push(w.over); }
        else if (f.bad) notes.push(w.noneOf(w.names.carris)); else wait = true;
      }
      if (on.has('cm')) {
        const a = theirs(s.id), seen = new Set();
        if (a.data) for (const [line, head, at, live, i] of a.data.list) {
          const left = at - (Date.now() + a.skew) / 1000, key = line + head; if (left < -20 || seen.has(key)) continue;
          seen.add(key); rows.push({ k: 'cm', line, head, stop: a.data.stops[i][0], m: a.data.stops[i][1], wait: left, at: sec + left, live });
        }
        else if (a.data === false) notes.push(w.noneOf(w.names.cm)); else wait = true;
      }
      rows.sort((a, b) => a.wait - b.wait);
      const list = rows.map(r => `<div class="go none">${sign(r.k, r.line)}<span class="grow">${esc(r.head)}<small>${r.m} m · ${esc(r.stop)}</small></span>${r.live ? `<span class="in live"><span class="dot"></span><span class="sr">${w.live}</span>${mins(r.wait)}</span>` : `<span class="in at">${mins(r.wait)}<small>${w.timetable}</small></span>`}</div>`);
      const g = (file('gira'), racks()).filter(x => seen(x[0])).map(x => [metres([s.lon, s.lat], [x[2], x[3]]), x]).sort((a, b) => a[0] - b[0])[0];
      return `<div class="ar">${on.has('carris') || on.has('cm') ? `<div class="way"><h3>${w.near}</h3>${list.slice(0, FIRST).join('') || (notes.length ? '' : `<p class="note">${wait ? w.wait : w.noBuses}</p>`)}${tail(s.id, list.slice(FIRST).join(''), list.length - FIRST)}${notes.map(n => `<p class="note">${n}</p>`).join('')}</div>` : ''}
        ${g ? `<div class="way"><h3>${w.nearGira}</h3><button class="go" data-ar-dock="${g[1][0]}">${bikeOf(bikes[g[1][0]]?.[4])}<span class="grow">${esc(g[1][1])}${free(g[1][0]) ? `<small>${free(g[1][0])}</small>` : ''}</span><span class="in"><b>${g[0] < 995 ? Math.max(10, Math.round(g[0] / 10) * 10) : (g[0] / 1000).toFixed(1).replace('.', w.dec)}</b><small>${g[0] < 995 ? 'm' : 'km'}</small></span></button></div>` : ''}</div>`;
    }

    body.addEventListener('click', e => {
      const b = e.target.closest('[data-around],[data-ar-part],[data-ar-dock],[data-ar-ride],[data-ar-more],[data-ar-net],[data-ar-route],[data-ar-stop],[data-ar-head],[data-ar-fit]'); if (!b) return;
      if (b.dataset.around) toggle(b.dataset.around); else if (b.dataset.arPart) togglePart(b.dataset.arPart);
      else if (b.dataset.arRide) openRide(b.dataset.arRide, true);
      else if (b.dataset.arDock) { const k = bikesOf(b.dataset.arDock), s = racks(k).find(x => x[0] === b.dataset.arDock); if (s) { wake(k, 'docks'); comeTo(s); } }
      else if (b.dataset.arNet) { wake(b.dataset.arNet, isBikes(b.dataset.arNet) ? 'docks' : 'bus'); openNet(b.dataset.arNet); }
      else if (b.dataset.arRoute) openRoute(b.dataset.arRoute);
      else if (b.dataset.arHead) { route.head = b.dataset.arHead; route.due = true; render(); }
      else if ('arFit' in b.dataset) { route.due = true; render(); }
      else if (b.dataset.arStop) {
        const [k, id] = b.dataset.arStop.split(/:(.*)/s), s = stopsOf(k).find(s => s[0] === id); if (!s) return;
        wake(k, 'stops'); goTo({ lon: s[2], lat: s[3] }); open({ k, kind: 'stop', id });
      }
      else { more = more === b.dataset.arMore ? null : b.dataset.arMore; render(); }
    });
    document.fonts?.load('600 10.5px Inter').catch(() => {}).then(() => { ready = 'fonts'; if (map.getLayer('track')) { ready = true; paint(); } });
    survey(true);

    return {
      near, search, viewRoute,
      // before the page of a route opens: false when there is no such network. A link may be to another place than the one on the map
      wakeFor(key) {
        const [k, line] = key.split(/:(.*)/s); if (!fleet[k] || !line) return false;
        if (!up(k) && !runsIn(k, town) && !(NETS[k].area && within(NETS[k].area, ...map.getCenter().toArray()))) map.jumpTo({ center: PLACES[NETS[k].place].at, zoom: 13 });
        wake(k, kindOf(k, line) === 'tram' || kindOf(k, line) === 'lift' ? 'tram' : 'bus'); return true;
      },
      // the switches, for Map and settings
      switches: () => `${ALL.filter(k => runsIn(k, town) || up(k)).map(k => `<button class="sw mode" role="switch" data-around="${k}" aria-checked="${on.has(k)}"><span class="ar-key ${lookOf(k)}" aria-hidden="true"></span><span class="grow">${t().names[k]}<small>${on.has(k) && (k === 'gira' ? files.gira?.bad && !files.gira.data : heard[k] === false) ? t().none : t().what[k]}</small></span><i></i></button>${on.has(k) ? PARTS[k].filter(p => p !== 'idle' || counted(k)).map(p => `<button class="sw sub part" role="switch" data-ar-part="${k}.${p}" aria-checked="${shows(k, p) && !(p === 'idle' && !shows(k, 'docks'))}"${p === 'idle' && !shows(k, 'docks') ? ' disabled' : ''}><span class="grow">${p === 'bus' && NETS[k].kind !== 'bus' ? t().fleets[NETS[k].kind] : t().parts[p]}</span><i></i></button>`).join('') : ''}`).join('')}`,
      credits: () => { const d = file('gira').data?.date; return t().credits(d ? new Intl.DateTimeFormat(t().locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(d)) : '', giraLive); },
      // the theme changed, or the map has just been put together
      dress() {
        if (!ready) return;
        ready = true;
        for (const p of plates) map.updateImage(p, plate(p));
        solid.forget(); paints = {}; green = {}; idleGrey = null;
        paint(); way(true);
        for (const k of BUS) if (timed(k) && has(k)) for (const p of partsOf(k)) if (p !== 'signs') map.moveLayer(idOf(p, k), 'trains-gl'); // over the houses, like the metro of Lisbon, and under what runs on them
      for (const id of ['ar-way-line', 'ar-way-stops', 'ar-solid']) if (map.getLayer(id)) map.moveLayer(id, 'trains-gl');
        for (const k of ALL) if (has(k)) map.moveLayer(idOf('signs', k), 'trains-gl'); // the tracks have just been put there
      },
      dim(d) { if (dimmed !== d) { dimmed = d; for (const k of ALL) if (has(k)) fade(k); } },
      hush(h) { hushed = h; if (h) shut(); for (const k of ALL) if (has(k)) fade(k); },
      over: p => !!at(p, 5),
      tap(p) {
        const c = at(p, matchMedia('(pointer:coarse)').matches ? 16 : 7);
        if (c?.kind === 'stop') open(c); else shut();
        if (c?.kind === 'vehicle') openRide(keyOf(c.k, c.id), true); else if (c?.kind === 'gira') this.goDock(c.id); // comes closer, as for a metro station or a bus
        return !!c;
      },
      // for notifications: the lines of Carris Metropolitana at each metro station, or null until they are here; a line with where it goes; Gira's stations
      linesNear: () => file('near').data,
      busName(line) { const ways = file('map').data?.cm.ways || {}, to = [...new Set(Object.values(ways).filter(w => w[0] === line).map(w => w[1]))]; return to.length ? `${line} · ${to.slice(0, 2).join(' / ')}` : line; },
      sign: line => sign('cm', line),
      dockList: () => (file('gira'), racks()).map(s => [s[0], s[1]]).sort((a, b) => a[1].localeCompare(b[1], 'pt') || a[0] - b[0]),
      dockName: id => esc((file('gira'), racks()).find(s => s[0] === id)?.[1] || t().giraNo(id)),
      // for What's new: opens the nearest bus or Gira station. False when it is switched off
      show(what) {
        const c = map.getCenter(), at = [c.lng, c.lat], nets = what === 'gira' ? ['gira'] : ['carris', 'cm'], k = nets.find(k => on.has(k)); if (!k) return false;
        const near = what === 'gira' ? racks().filter(s => !bikes[s[0]]?.[4]).map(s => [metres(at, [s[2], s[3]]), s[0]]) : nets.filter(k => on.has(k)).flatMap(k => [...fleet[k]].map(([id, b]) => [metres(at, spotOf(k, b).at), keyOf(k, id)]));
        const best = near.reduce((a, b) => a && a[0] <= b[0] ? a : b, null);
        if (!best) openNet(k); else if (what === 'gira') this.goDock(best[1]); else openRide(best[1], true);
        return true;
      },
      goDock(id, tries = 25) { const k = bikesOf(id), p = PLACES[NETS[k].place]; if (tries === 25 && k !== 'gira' && !up(k)) map.jumpTo({ center: p.at, zoom: 13 }); const s = (k === 'gira' && file('gira'), racks(k)).find(s => s[0] === id); if (s) comeTo(s); else if (tries) setTimeout(() => this.goDock(id, tries - 1), 300); },
      shut, pick, ride, view, rideCard, viewDock, viewNet, whole, tiles, counts, notices,
      unfold(key) { if (key && notes()?.findIndex(n => noteKey(n) === key) >= NOTES) more = 'notices'; },
      has: up, any: () => upNow.size > 0,
      // the place the map is in, or null, and what runs in each: [[id, name, [net, ...]], ...]
      town: () => town, places: () => Object.entries(PLACES).map(([id, p]) => [id, p.name, ALL.filter(k => runsIn(k, id))]),
      placeIs: id => PLACES[id],
      partial: () => [...cut].some(id => up(id.split('.')[0])),
      step(T) { clock = T; creep(); if (mine || route) way(); },
      // on every picture of the screen, also those where nothing is drawn again
      beat(T) { pace += (Math.min(T - beat, 200) - pace) * 0.05; beat = T; }
    };
  }
  return { create, departures, kindOf, road, pointAt, place, ahead, aim, spot };
})();
