// Every place on the map and what runs there live, besides Lisbon's metro. The page, the server (src/around.js) and tools/nets.mjs all read it,
// so there is nothing of the browser in here. Areas are [west, south, east, north].
(typeof window === 'undefined' ? globalThis : window).Nets = (() => {
  const CITY = [-9.25, 38.685, -9.075, 38.82]; // Lisbon and the ends of the metro
  const PLACES = {
    lisboa: { name: 'Lisboa', at: [-9.1393, 38.7223], area: [-9.55, 38.38, -8.45, 39.12] },
    porto: { name: 'Porto', at: [-8.6109, 41.1496], area: [-8.85, 40.66, -8.2, 41.46] },
    braga: { name: 'Braga', at: [-8.4229, 41.5503], area: [-8.56, 41.44, -8.26, 41.67] },
    barcelos: { name: 'Barcelos', at: [-8.6183, 41.5318], area: [-8.75, 41.42, -8.5, 41.65] },
    chaves: { name: 'Chaves', at: [-7.4709, 41.7402], area: [-8.05, 41.15, -7.0, 41.97] },
    aveiro: { name: 'Aveiro', at: [-8.6455, 40.6405], area: [-8.82, 40.38, -8.25, 41.04] },
    viseu: { name: 'Viseu', at: [-7.914, 40.6575], area: [-8.32, 40.3, -7.4, 41.02] },
    coimbra: { name: 'Coimbra', at: [-8.4292, 40.2089], area: [-8.6, 40.08, -8.19, 40.34] },
    madeira: { name: 'Madeira', at: [-16.9086, 32.6485], area: [-17.35, 32.35, -16.2, 33.2] }
  };
  // kind: 'bus', 'rail', 'boat' or 'bikes'. look: how its buses are painted, the city's own in grey ('bus') and the ones around it in white ('cm').
  // feeds: the pieces its positions are sent in, each with the area where it matters: nobody gets the buses of a place they are not looking at.
  // timed: nobody says where they are, so they go by the timetable (timed.js), and the server has nothing to ask. area: where they show, when it is more than one place;
  // also: the other places they serve. kx: see scale. cars: how many a train has
  // sides: each line has a colour of its own (--ar-<look>-<its letter or figure>) and is drawn on the map: here, how far to the side where it shares the tracks, all laid
  // from their western end, or from the southern one with `south`. One that isn't there lies under another
  // split: how many characters of a way's name say which file its line is in, for those too big for one
  const NETS = {
    carris: { place: 'lisboa', name: 'Carris', kind: 'bus', look: 'bus', feeds: { carris: CITY } },
    cm: { place: 'lisboa', name: 'Carris Metropolitana', kind: 'bus', look: 'cm', split: 2, feeds: { cm: CITY, cm1: [-9.52, 38.65, -9.12, 38.96], cm2: [-9.45, 38.74, -8.9, 39.09], cm3: [-9.28, 38.4, -8.86, 38.78], cm4: [-9.22, 38.4, -8.45, 38.83] } },
    fertagus: { place: 'lisboa', name: 'Fertagus', kind: 'rail', look: 'rail' },
    mts: { place: 'lisboa', name: 'Metro Sul do Tejo', kind: 'rail', look: 'ms', timed: true, cars: 2, sides: { 1: -1, 2: 1, 3: 0 }, south: true, feeds: {} },
    ttsl: { place: 'lisboa', name: 'Transtejo Soflusa', kind: 'boat', look: 'boat' },
    mobi: { place: 'lisboa', name: 'MobiCascais', kind: 'bus', look: 'bus', feeds: { mobi: [-9.52, 38.65, -9.28, 38.8] } },
    gira: { place: 'lisboa', name: 'Gira', kind: 'bikes', look: 'gira', feeds: { gira: CITY } },
    mdp: { place: 'porto', name: 'Metro do Porto', kind: 'rail', look: 'mp', timed: true, cars: 2, sides: { A: -2, B: -1, C: 0, D: 0, E: 1, F: 2 }, feeds: {} },
    stcp: { place: 'porto', name: 'STCP', kind: 'bus', look: 'bus', feeds: { stcp: [-8.75, 41.05, -8.45, 41.3] } },
    unir: { place: 'porto', name: 'Unir', kind: 'bus', look: 'cm', split: 2 },
    tub: { place: 'braga', name: 'TUB', kind: 'bus', look: 'bus' },
    tuba: { place: 'barcelos', name: 'TubaBike', kind: 'bikes', look: 'bike' },
    flavia: { place: 'chaves', name: 'Flaviamobil', kind: 'bus', look: 'cm' },
    aveirobus: { place: 'aveiro', name: 'Aveirobus', kind: 'bus', look: 'bus', feeds: { aveirobus: [-8.8, 40.52, -8.5, 40.75] } },
    busway: { place: 'aveiro', name: 'Busway', kind: 'bus', look: 'cm' },
    bora: { place: 'viseu', name: 'Bora', kind: 'bikes', look: 'bike' },
    smtuc: { place: 'coimbra', name: 'SMTUC', kind: 'bus', look: 'bus' },
    mm: { place: 'coimbra', name: 'Metrobus', kind: 'bus', look: 'mm', timed: true, sides: { S1: -1, S2: 1, U3: 0 }, south: true, feeds: {} },
    siga: { place: 'madeira', name: 'SIGA Madeira', kind: 'bus', look: 'bus', split: 2 },
    cp: { place: 'lisboa', also: ['porto', 'braga', 'barcelos', 'aveiro', 'coimbra'], name: 'CP', kind: 'rail', look: 'cp', timed: true, split: 1, kx: 85000, area: [-9.6, 36.9, -6.7, 42.2], feeds: {} }
  };
  const FEEDS = {}; // 'cm3' -> { net: 'cm', area }
  for (const [net, n] of Object.entries(NETS)) for (const [feed, area] of Object.entries(n.feeds ||= { [net]: PLACES[n.place].area })) FEEDS[feed] = { net, area };

  // metres in a degree of longitude. Close enough within a place, and the same in the page and in the tool that measured the lines
  const kx = place => place === 'lisboa' ? 86830 : Math.round(111320 * Math.cos(PLACES[place].at[1] * Math.PI / 180));
  const scale = net => NETS[net].kx || kx(NETS[net].place); // of a network
  const runsIn = (net, place) => NETS[net].place === place || !!NETS[net].also?.includes(place);
  const within = ([w, s, e, n], lon, lat) => lon > w && lon < e && lat > s && lat < n;
  const meets = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  // the place a point is in: where two meet, the one whose middle is nearer. null out in the country
  function placeAt(lon, lat) {
    let best = null, least = Infinity;
    for (const [id, p] of Object.entries(PLACES)) { const d = Math.hypot((lon - p.at[0]) * 0.76, lat - p.at[1]); if (within(p.area, lon, lat) && d < least) { best = id; least = d; } }
    return best;
  }
  const chunk = (net, way) => { const n = NETS[net].split; return n ? `ways-${net}-${way.slice(0, n)}` : `ways-${net}`; }; // the file a line is in
  // a station of shared bikes says whose it is: 't06' is TubaBike's, 'b379' Bora's, and Gira's are numbers alone
  const bikesOf = id => ({ t: 'tuba', b: 'bora' })[id[0]] || 'gira';
  return { CITY, PLACES, NETS, FEEDS, kx, scale, runsIn, within, meets, placeAt, chunk, bikesOf };
})();
