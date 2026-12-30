// The networks that only have a timetable (CP and Metro do Porto): where each train should be by now, and what leaves from a station. Nothing here is live, and the
// page never says it is. Reads the files tools/timed.mjs makes: { from, ends, days, runs, ways: { way: [stations, [[start, run, days, number], ...]] } }.
window.Timed = (() => {
  const DAY = 86400, PULL = 40; // seconds a train takes to get to its speed, and to stop
  const number = d => Date.parse(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T00:00Z`) / 864e5;
  // does something run on a day? `set`: a letter for each four days from the first
  const runs = (set, n) => n >= 0 && !!(parseInt(set[n >> 2] || 0, 16) & (8 >> (n & 3)));
  // the trains out there at a time: [[id, way, seconds since it left, its times, number], ...]. After midnight yesterday's are still going
  function running(table, day, sec) {
    const first = table.first ??= number(table.from), out = [];
    for (const way in table.ways) for (const [start, run, set, no] of table.ways[way][1]) for (const back of [0, 1]) {
      const s = sec + back * DAY - start, times = table.runs[run];
      if (s >= 0 && s <= times.at(-1) && runs(table.days[set], day - back - first)) out.push([`${no || way + '.' + start}${back ? '.y' : ''}`, way, s, times, no]);
    }
    return out;
  }
  // how much of the way between two stations is behind, from 0 to 1: it pulls away, keeps its speed and slows down
  function eased(t, all) {
    if (all <= 0) return 1; const pull = Math.min(PULL, all / 2), top = 1 / (all - pull);
    return t < pull ? top * t * t / (2 * pull) : t > all - pull ? 1 - top * (all - t) ** 2 / (2 * pull) : top * (t - pull / 2);
  }
  // between which stations it is: [the one behind, how much of the way to the next is done]. times: [arrives, leaves, arrives, leaves, ...]
  function leg(times, s) {
    const n = times.length / 2;
    for (let i = 1; i < n; i++) if (s < times[2 * i]) return s <= times[2 * i - 1] ? [i - 1, 0] : [i - 1, eased(s - times[2 * i - 1], times[2 * i] - times[2 * i - 1])];
    return [n - 1, 0];
  }
  // what leaves a station from now on, in order: [{ way, wait, no, first }]
  function board(table, id, day, sec, reach) {
    const first = table.first ??= number(table.from), out = [];
    for (const way in table.ways) {
      const [ids, trips] = table.ways[way], i = ids.lastIndexOf(id, ids.length - 2); if (i < 0) continue; // where it ends nobody gets in
      for (const [start, run, set, no] of trips) for (const back of [-1, 0, 1]) {
        const wait = start + table.runs[run][2 * i + 1] - back * DAY - sec;
        if (wait > -20 && wait < reach && runs(table.days[set], day - back - first)) out.push({ way, wait, no });
      }
    }
    return out.sort((a, b) => a.wait - b.wait);
  }
  return { running, eased, leg, board, runs, number };
})();
