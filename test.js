// Run: node test.js
process.env.TZ = 'Europe/Prague'; // the clock-change nights below
const assert = require('assert');
const L = require('./logic.js');

// --- day boundary 04:00 ---
assert.strictEqual(L.dayKey(new Date(2026, 10, 20, 3, 59)), '2026-11-19');
assert.strictEqual(L.dayKey(new Date(2026, 10, 20, 4, 0)), '2026-11-20');
assert.strictEqual(L.dayKey(new Date(2026, 0, 1, 1, 0)), '2025-12-31');

// --- date math ---
assert.strictEqual(L.addDays('2026-11-30', 1), '2026-12-01');
assert.strictEqual(L.addDays('2026-12-31', 1), '2027-01-01');
assert.strictEqual(L.addDays('2026-03-01', -1), '2026-02-28');
assert.strictEqual(L.weekStart('2026-11-22'), '2026-11-16'); // Sunday -> Monday
assert.strictEqual(L.weekStart('2026-11-16'), '2026-11-16'); // Monday stays

// helpers
const T = '2026-11-19'; // Thursday
const daily = (created = '2026-11-01') => ({ id: 'd', name: 'D', note: '', type: 'check', freq: { kind: 'daily' }, created, archived: false });
const weekly = (times, created = '2026-10-01') => ({ id: 'w', name: 'W', note: '', type: 'check', freq: { kind: 'weekly', times }, created, archived: false });
const data = (habits, doneDays = {}, pauses = []) => {
  const log = {};
  for (const [id, days] of Object.entries(doneDays)) for (const k of days) (log[k] = log[k] || []).push(id);
  return { version: 1, habits, log, pauses, lastExport: null };
};

// --- toggle / pause ---
{
  const d = data([daily()]);
  L.toggle(d, 'd', T);
  assert.ok(L.isDone(d, 'd', T));
  L.toggle(d, 'd', T);
  assert.ok(!L.isDone(d, 'd', T));
  assert.ok(!(T in d.log), 'empty day removed from log');
  L.togglePause(d, T);
  assert.ok(L.isPaused(d, T));
  L.togglePause(d, T);
  assert.ok(!L.isPaused(d, T));
}

// --- daily streak ---
{
  const h = daily();
  // today undone, 3 days before done -> 3
  assert.strictEqual(L.streak(data([h], { d: ['2026-11-16', '2026-11-17', '2026-11-18'] }), h, T), 3);
  // today done too -> 4
  assert.strictEqual(L.streak(data([h], { d: ['2026-11-16', '2026-11-17', '2026-11-18', T] }), h, T), 4);
  // pause in the middle doesn't break
  assert.strictEqual(L.streak(data([h], { d: ['2026-11-16', '2026-11-18'] }, ['2026-11-17']), h, T), 2);
  // yesterday undone, today undone -> 0
  assert.strictEqual(L.streak(data([h], { d: ['2026-11-16', '2026-11-17'] }), h, T), 0);
  // stops at created date
  const h2 = daily('2026-11-18');
  assert.strictEqual(L.streak(data([h2], { d: ['2026-11-17', '2026-11-18', T] }), h2, T), 2);
}

// --- weekly streak (3x/week) ---
{
  const h = weekly(3);
  // weeks starting 11-02 and 11-09 met, current week (11-16) has 1 -> 2
  const d = data([h], { w: ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-09', '2026-11-11', '2026-11-13', '2026-11-17'] });
  assert.strictEqual(L.streak(d, h, T), 2);
  // current week met -> 3
  L.toggle(d, 'w', '2026-11-18'); L.toggle(d, 'w', T);
  assert.strictEqual(L.streak(d, h, T), 3);
  // week with 5 pause days needs only 2 done
  const p = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'];
  const d2 = data([h], { w: ['2026-11-14', '2026-11-15'] }, p);
  assert.strictEqual(L.streak(d2, h, T), 1);
  assert.strictEqual(L.weekCount(d, h, T), 3);
}

// --- isDue / dayScore ---
{
  const h = weekly(1);
  const d = data([daily(), h], { w: ['2026-11-17'] });
  assert.ok(!L.isDue(d, h, T), 'weekly target already met -> not due');
  assert.deepStrictEqual(L.dayScore(d, T), { done: 0, total: 1 });
  L.toggle(d, 'd', T);
  assert.deepStrictEqual(L.dayScore(d, T), { done: 1, total: 1 });
  // habit created later than the day doesn't count
  assert.deepStrictEqual(L.dayScore(data([daily(T)]), '2026-11-18'), { done: 0, total: 0 });
  // archived habit doesn't count
  const a = daily(); a.archived = true;
  assert.deepStrictEqual(L.dayScore(data([a]), T), { done: 0, total: 0 });
}

// --- percent ---
{
  const h = daily('2026-11-17');
  // created 2 days before today, both done, today undone -> 100
  assert.strictEqual(L.percent(data([h], { d: ['2026-11-17', '2026-11-18'] }), h, T, 7), 100);
  // 1 of 2 -> 50
  assert.strictEqual(L.percent(data([h], { d: ['2026-11-17'] }), h, T, 7), 50);
  // paused day excluded
  assert.strictEqual(L.percent(data([h], { d: ['2026-11-17'] }, ['2026-11-18']), h, T, 7), 100);
  // created today, undone -> null
  const h2 = daily(T);
  assert.strictEqual(L.percent(data([h2]), h2, T, 7), null);
  // weekly 2x: 2 done in 7 days (today undone -> 6 eligible days, expected 6*2/7) -> capped 100
  const w = weekly(2);
  assert.strictEqual(L.percent(data([w], { w: ['2026-11-14', '2026-11-16'] }), w, T, 7), 100);
  // weekly 2x, 1 done in 30 days -> low
  assert.ok(L.percent(data([w], { w: ['2026-11-16'] }), w, T, 30) < 20);
}

// --- validate ---
assert.ok(!L.validate(null));
assert.ok(!L.validate({}));
assert.ok(!L.validate({ version: 1, habits: [], pauses: [] }));
assert.ok(!L.validate({ version: 1, habits: [{ id: 1 }], log: {}, pauses: [] }));
assert.ok(L.validate(L.defaultData(T)));
assert.strictEqual(L.defaultData(T).habits.length, 6);
assert.notStrictEqual(L.newId(), L.newId());

// --- toggles leave timestamps (needed for sync) ---
{
  const d = data([daily()]);
  L.toggle(d, 'd', T, 111);
  assert.strictEqual(d.stamps[`${T}|d`], 111);
  L.togglePause(d, T, 222);
  assert.strictEqual(d.stamps[`${T}|pause`], 222);
}

// --- merge (two devices) ---
{
  const base = () => data([daily()]);
  // tick on one device only -> kept
  let a = base(), b = base();
  L.toggle(a, 'd', T, 10);
  assert.ok(L.isDone(L.merge(a, b), 'd', T));
  assert.ok(L.isDone(L.merge(b, a), 'd', T));
  // newer untick beats older tick
  a = base(); b = base();
  L.toggle(b, 'd', T, 10);
  L.toggle(a, 'd', T, 5); L.toggle(a, 'd', T, 20); // ticked then unticked at 20
  assert.ok(!L.isDone(L.merge(a, b), 'd', T));
  assert.ok(!L.isDone(L.merge(b, a), 'd', T));
  // newer tick beats older untick
  L.toggle(b, 'd', T, 30); L.toggle(b, 'd', T, 31); // b: unticked at 30, ticked again at 31
  assert.ok(L.isDone(L.merge(a, b), 'd', T));
  // no stamps (old data) -> union
  a = data([daily()], { d: ['2026-11-17'] });
  b = data([daily()], { d: ['2026-11-18'] });
  const u = L.merge(a, b);
  assert.ok(L.isDone(u, 'd', '2026-11-17') && L.isDone(u, 'd', '2026-11-18'));
  // pauses merge too
  a = base(); b = base();
  L.togglePause(b, T, 50);
  assert.ok(L.isPaused(L.merge(a, b), T));
  // habits: newer edit wins, habits from both sides kept, lastExport = latest
  a = base(); b = base();
  b.habits[0] = { ...b.habits[0], name: 'Renamed', updated: 100 };
  b.habits.push({ ...weekly(2), updated: 90 });
  a.lastExport = '2026-11-18'; b.lastExport = '2026-11-10';
  const m = L.merge(a, b);
  assert.deepStrictEqual(m.habits.map(h => h.name), ['Renamed', 'W']);
  assert.strictEqual(m.lastExport, '2026-11-18');
  // merging a result with itself changes nothing
  assert.deepStrictEqual(L.merge(m, m), m);
  assert.ok(L.validate(m));
}

// --- schedule: specific weekdays (0 = Monday) ---
{
  assert.strictEqual(L.dow('2026-11-16'), 0); // Monday
  assert.strictEqual(L.dow('2026-11-22'), 6); // Sunday
  const mwf = { id: 's', name: 'Gym', note: '', type: 'check', freq: { kind: 'days', days: [0, 2, 4] }, created: '2026-11-01', archived: false };
  assert.ok(L.isScheduled(mwf, '2026-11-16') && !L.isScheduled(mwf, T)); // Mon yes, Thu no
  const d = data([mwf], { s: ['2026-11-13', '2026-11-16', '2026-11-18'] }); // Fri, Mon, Wed
  // Thu (today) is not scheduled -> doesn't break, Tue/Thu skipped, Wed 11-11 missed -> 3
  assert.strictEqual(L.streak(d, mwf, T), 3);
  assert.strictEqual(L.bestStreak(d, mwf, T), 3);
  assert.strictEqual(L.percent(d, mwf, T, 7), 100); // 11-13, 11-16, 11-18 all done
  assert.strictEqual(L.percent(data([mwf], { s: ['2026-11-13', '2026-11-18'] }), mwf, T, 7), 67);
  assert.deepStrictEqual(L.dayScore(d, '2026-11-16'), { done: 1, total: 1 });
  assert.deepStrictEqual(L.dayScore(d, T), { done: 0, total: 0 }); // not scheduled today
  // ticking on an unscheduled day = bonus: doesn't count in score or streak
  L.toggle(d, 's', T);
  assert.deepStrictEqual(L.dayScore(d, T), { done: 0, total: 0 });
  assert.strictEqual(L.cellStatus(d, mwf, T, T), 'bonus');
  assert.strictEqual(L.streak(d, mwf, T), 3);
  // cell states
  assert.strictEqual(L.cellStatus(d, mwf, '2026-11-16', T), 'done');
  assert.strictEqual(L.cellStatus(d, mwf, '2026-11-11', T), 'missed');
  assert.strictEqual(L.cellStatus(d, mwf, '2026-11-17', T), 'off');
  assert.strictEqual(L.cellStatus(d, mwf, '2026-10-30', T), 'none');      // before created
  assert.strictEqual(L.cellStatus(d, mwf, '2026-11-20', T), 'none');      // future
  const dd = daily(), pd = data([dd], {}, ['2026-11-18']);
  assert.strictEqual(L.cellStatus(pd, dd, T, T), 'pending');               // today, not done yet
  assert.strictEqual(L.cellStatus(pd, dd, '2026-11-18', T), 'paused');
  const w = weekly(2);
  assert.strictEqual(L.cellStatus(data([w], { w: [T] }), w, T, T), 'done');
  assert.strictEqual(L.cellStatus(data([w]), w, '2026-11-18', T), 'off');
}

// --- best streak ---
{
  const h = daily('2026-11-01');
  const d = data([h], { d: ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-07', '2026-11-08'] });
  assert.strictEqual(L.bestStreak(d, h, T), 5);
  assert.strictEqual(L.streak(d, h, T), 0);
  const w = weekly(1, '2026-11-02');
  const dw = data([w], { w: ['2026-11-03', '2026-11-10', T] });
  assert.strictEqual(L.bestStreak(dw, w, T), 3);
}

// --- weakest weekday ---
{
  const h = daily('2026-08-01');
  const done = [];
  for (let k = '2026-08-01'; k < T; k = L.addDays(k, 1)) if (L.dow(k) !== 5) done.push(k); // skips every Saturday
  const d = data([h], { d: done });
  assert.deepStrictEqual(L.weakDay(d, h, T), { day: 5, rate: 1 });
  const all = [];
  for (let k = '2026-08-01'; k < T; k = L.addDays(k, 1)) all.push(k);
  assert.strictEqual(L.weakDay(data([h], { d: all }), h, T), null);
  assert.strictEqual(L.weakDay(data([weekly(3)]), weekly(3), T), null);
}

// --- validate schedule ---
{
  const withFreq = freq => { const d = L.defaultData(T); d.habits[0].freq = freq; return d; };
  assert.ok(L.validate(withFreq({ kind: 'days', days: [0, 2, 4] })));
  assert.ok(!L.validate(withFreq({ kind: 'days', days: [] })));
  assert.ok(!L.validate(withFreq({ kind: 'days', days: [7] })));
  assert.ok(!L.validate(withFreq({ kind: 'weekly', times: 0 })));
}

// --- perfect days (everything scheduled done) ---
{
  const h = daily('2026-11-10');
  const gym = { id: 'g', name: 'Gym', note: '', type: 'check', freq: { kind: 'days', days: [0] }, created: '2026-11-10', archived: false }; // Mondays
  // 11-15..11-18 all done (Mon 11-16 needs gym too), 11-14 missed, 11-17 paused, today pending
  const d = data([h, gym], { d: ['2026-11-15', '2026-11-16', '2026-11-18'], g: ['2026-11-16'] }, ['2026-11-17']);
  assert.ok(L.isPerfect(d, '2026-11-16') && !L.isPerfect(d, '2026-11-14') && !L.isPerfect(d, '2026-11-17'));
  assert.strictEqual(L.perfectStreak(d, T), 3);          // 15, 16, 18 (17 paused, today not over)
  L.toggle(d, 'd', T);
  assert.strictEqual(L.perfectStreak(d, T), 4);          // today done too
  L.toggle(d, 'g', '2026-11-16');                         // un-do gym on Monday -> Monday not perfect
  assert.strictEqual(L.perfectStreak(d, T), 2);
  assert.strictEqual(L.perfectStreak(data([]), T), 0);   // no habits
}

// --- permanent delete (from archive) survives sync ---
{
  const a = data([daily(), weekly(2)], { d: ['2026-11-18', T], w: [T] });
  const b = JSON.parse(JSON.stringify(a));                 // other device still has the habit
  L.toggle(b, 'd', '2026-11-17', 50);                      // ...and even logs it later
  L.deleteHabit(a, 'd', 100);
  assert.deepStrictEqual(a.habits.map(h => h.id), ['w']);
  assert.ok(!L.isDone(a, 'd', T) && L.isDone(a, 'w', T));
  assert.ok(!Object.keys(a.stamps || {}).some(k => k.endsWith('|d')));
  const m = L.merge(a, b), m2 = L.merge(b, a);
  for (const x of [m, m2]) {
    assert.deepStrictEqual(x.habits.map(h => h.id), ['w']);     // doesn't come back
    assert.ok(!Object.values(x.log).some(ids => ids.includes('d')));
    assert.ok(x.deleted && x.deleted.d === 100);
  }
  assert.ok(L.validate(m));
}

// --- logging a day before the habit was added moves its start back (added Gym on Sat, log Friday) ---
{
  const gym = { id: 'g', name: 'Gym', note: '', type: 'check', freq: { kind: 'days', days: [0, 1, 2, 4] }, created: '2026-11-21', archived: false };
  const d = data([gym]);
  assert.deepStrictEqual(L.dayScore(d, '2026-11-20'), { done: 0, total: 0 }); // not started yet
  L.toggle(d, 'g', '2026-11-20', 500);                                         // Friday
  assert.strictEqual(gym.created, '2026-11-20');
  assert.strictEqual(gym.updated, 500);                                         // so the new start date syncs
  assert.deepStrictEqual(L.dayScore(d, '2026-11-20'), { done: 1, total: 1 });
  assert.strictEqual(L.cellStatus(d, gym, '2026-11-20', '2026-11-21'), 'done');
  L.toggle(d, 'g', '2026-11-20', 600);                                          // unticking keeps the start
  assert.strictEqual(gym.created, '2026-11-20');
}

// --- percent over any window + monthly stats ---
{
  const a = daily('2026-10-01'), b = daily('2026-10-01'); b.id = 'b'; b.name = 'B';
  const done = { d: [], b: [] };
  for (let k = '2026-10-01'; k <= '2026-10-31'; k = L.addDays(k, 1)) {
    done.d.push(k);                                  // A every day in October
    if (k <= '2026-10-15') done.b.push(k);           // B only first half
  }
  const d = data([a, b], done, ['2026-10-20']);       // one paused day
  assert.strictEqual(L.percentBetween(d, a, '2026-10-01', '2026-10-31', T), 100);
  assert.strictEqual(L.percentBetween(d, b, '2026-10-01', '2026-10-31', T), 50); // 15 of 30 (pause skipped)
  const m = L.monthStats(d, '2026-10', T);
  assert.strictEqual(m.days, 31);
  assert.strictEqual(m.perfect, 15);                  // 1–15
  assert.strictEqual(m.bestRun, 15);
  assert.strictEqual(m.checkins, 31 + 15);
  assert.strictEqual(m.completion, Math.round(45 / 60 * 100)); // done/planned without the paused day
  assert.strictEqual(m.best.name, 'D');
  assert.strictEqual(m.worst.name, 'B');
  assert.strictEqual(L.monthStats(d, '2026-12', T), null);     // future month
  assert.strictEqual(L.monthStats(d, '2026-11', T).days, 19);  // current month counts up to today
}

// --- reminders: text (service worker + app) and the app's 7-day schedule ---
{
  const h = (id, name) => ({ id, name, note: '', type: 'check', freq: { kind: 'daily' }, created: '2026-11-01', archived: false });
  const two = (doneDays = {}, pauses = []) => data([h('a', 'Read'), h('b', 'Run')], doneDays, pauses);
  const at = (key, hour, min = 0) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, hour, min); };
  const prev = n => L.addDays(T, -n);

  let r = L.reminderText(two(), at(T, 9));
  assert.deepStrictEqual(r, { title: 'Today: 2 habits', body: 'Read, Run', skip: false });
  r = L.reminderText(two({ a: [T] }), at(T, 18));
  assert.deepStrictEqual(r, { title: '1 habit left today', body: 'Run', skip: false });
  r = L.reminderText(two({ a: [prev(1), prev(2), prev(3)], b: [prev(1), prev(2), prev(3)] }), at(T, 21));
  assert.deepStrictEqual(r, { title: 'Keep your 3-day streak alive', body: 'Still open: Read, Run', skip: false });
  assert.strictEqual(L.reminderText(two({ a: [T], b: [T] }), at(T, 9)).skip, true);     // day complete
  assert.strictEqual(L.reminderText(two({}, [T]), at(T, 9)).skip, true);                // paused
  assert.strictEqual(L.reminderText(data([]), at(T, 9)).skip, true);                    // no habits
  assert.deepStrictEqual(L.REMIND_HOURS, [6, 12, 15, 18, 21]);

  // complete day: nothing more today, first reminder tomorrow 6:00
  let p = L.reminderPlan(two({ a: [T], b: [T] }), at(T, 8));
  assert.ok(p.every(x => L.dayKey(x.at) !== T));
  assert.strictEqual(+p[0].at, +at(L.addDays(T, 1), 6));
  // paused day: nothing that day
  p = L.reminderPlan(two({}, [T]), at(T, 8));
  assert.ok(p.every(x => L.dayKey(x.at) !== T));
  // weekly quota met on Monday → nothing until next Monday
  p = L.reminderPlan(data([weekly(1)], { w: ['2026-11-16'] }), at(T, 8));
  assert.strictEqual(+p[0].at, +at('2026-11-23', 6));
  // opened after 21:00: tomorrow onward, 6 days × 5
  p = L.reminderPlan(two(), at(T, 21, 30));
  assert.strictEqual(+p[0].at, +at(L.addDays(T, 1), 6));
  assert.strictEqual(p.length, 30);
  // DST weekend (Europe/Prague ends DST 2026-10-25): still the same local hours, on the hour
  p = L.reminderPlan(data([{ ...h('a', 'Read'), created: '2026-10-01' }]), new Date(2026, 9, 24, 10, 0));
  assert.ok(p.length > 0 && p.every(x => L.REMIND_HOURS.includes(x.at.getHours()) && x.at.getMinutes() === 0));
  // stable unique ids 1..35
  p = L.reminderPlan(two(), at(T, 0, 30));
  const ids = p.map(x => x.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  assert.ok(ids.every(i => i >= 1 && i <= 35));
  assert.ok(p.every(x => x.title && x.body && x.at > at(T, 0, 30)));

  // limits (Screen time, No phone in bed) never show up; only limits left = no reminder
  const scr = h('s', 'Screen time under 2h');
  r = L.reminderText(data([h('a', 'Read'), scr]), at(T, 18));
  assert.deepStrictEqual(r, { title: '1 habit left today', body: 'Read', skip: false });
  assert.strictEqual(L.reminderText(data([h('a', 'Read'), scr], { a: [T] }), at(T, 21)).skip, true);

  // connected habits (health data came in during the last 7 days) tick themselves, while Connect is on
  L.CONNECT = true;
  const withHealth = (d, kinds) => Object.assign(d, { health: { [prev(2)]: Object.fromEntries(kinds.map(k => [k, 1])) } });
  const four = done => withHealth(data([h('a', 'Read'), h('c', 'Creatine'), h('st', '10,000 steps'), h('r', 'Run 20 min')],
    { a: [prev(1), ...done], c: [prev(1), ...done], st: [prev(1)], r: [prev(1)] }), ['steps', 'run']);
  r = L.reminderText(four([]), at(T, 18));
  assert.deepStrictEqual(r, { title: '2 habits left today', body: 'Read, Creatine. 10,000 steps and Run 20 min tick themselves.', head: 'Read, Creatine', skip: false });
  r = L.reminderText(four([T]), at(T, 21));
  assert.deepStrictEqual(r, { title: "Don't lose your 1-day streak", body: 'Only 10,000 steps and Run 20 min are left. Open OLYX to check they came in.', head: '', skip: false });
  r = L.reminderText(withHealth(data([h('a', 'Read'), h('st', 'Steps')], { a: [T] }), ['steps']), at(T, 18));
  assert.deepStrictEqual(r, { title: 'Almost done today', body: 'Only Steps is left. Open OLYX to check it came in.', head: '', skip: false });
  // midday (12:00): only what you tick yourself; nothing of that left = no reminder
  assert.deepStrictEqual(L.reminderText(four([]), at(T, 12)), { title: '2 habits left today', body: 'Read, Creatine', skip: false });
  assert.strictEqual(L.reminderText(four([T]), at(T, 12)).skip, true);
  // 12 and 18 quiet; 15 and 18 carry the body without the connected habits (the app adds their progress)
  p = L.reminderPlan(four([]), at(T, 11));
  const slot = hr => p.find(x => +x.at === +at(T, hr));
  assert.deepStrictEqual([12, 15, 18, 21].map(hr => !!slot(hr).q), [true, false, true, false]);
  assert.deepStrictEqual(slot(15).v[0], ['2 habits left today', 'Read, Creatine. 10,000 steps and Run 20 min tick themselves.', 'Read, Creatine']);
  assert.strictEqual(slot(15).v[3].length, 2, 'both connected habits ticked: no progress part');
  assert.strictEqual(slot(21).v[0].length, 2, '21:00 has no progress');

  // gym day in the morning (T is a Thursday = 3, Monday = 0)
  const gym = (d, done = []) => Object.assign(d, { gym: { habitId: 'g', templates: [{ id: 't', name: 'Push', days: [3], items: [{}, {}, {}] }] }, log: { ...d.log, ...(done.length ? { [T]: done } : {}) } });
  r = L.reminderText(gym(data([h('g', 'Workout'), h('a', 'Read')])), at(T, 9));
  assert.deepStrictEqual(r, { title: 'Today: Push day + 1 habit', body: '3 exercises. Also Read.', skip: false });
  r = L.reminderText(gym(data([h('g', 'Workout')])), at(T, 9));
  assert.deepStrictEqual(r, { title: 'Today: Push day', body: '3 exercises.', skip: false });
  r = L.reminderText(gym(data([h('g', 'Workout'), h('a', 'Read')]), ['g']), at(T, 9)); // workout already done
  assert.deepStrictEqual(r, { title: '1 to go today', body: 'Read', skip: false });

  // a habit's own reminder: only when due and still open
  const cr = { ...h('c', 'Creatine'), note: '5 g', remind: '08:30' };
  assert.deepStrictEqual(L.habitReminder(data([cr], { c: [prev(1), prev(2)] }), cr, at(T, 8, 30)), { title: 'Creatine', body: '5 g · 2-day streak' });
  assert.strictEqual(L.habitReminder(data([cr], { c: [T] }), cr, at(T, 8, 30)), null);
  assert.deepStrictEqual(L.habitReminder(data([{ ...cr, note: '' }]), { ...cr, note: '' }, at(T, 8, 30)), { title: 'Creatine', body: 'Time for it.' });
  p = L.reminderPlan(data([cr], { c: [T] }), at(T, 7));
  assert.ok(!p.some(x => +x.at === +at(T, 8, 30)), 'done today: no own reminder today');
  assert.ok(p.some(x => +x.at === +at(L.addDays(T, 1), 8, 30) && x.title === 'Creatine' && x.id > 1000));
  assert.strictEqual(new Set(p.map(x => x.id)).size, p.length);

  // Android variants: v[mask] = the text when those connected habits got ticked in the background (null = no reminder)
  p = L.reminderPlan(four([T]), at(T, 20));
  assert.deepStrictEqual(p[0].ids, ['st', 'r']);
  assert.deepStrictEqual(p[0].v[0], [p[0].title, p[0].body]);
  assert.deepStrictEqual(p[0].v[1], ["Don't lose your 1-day streak", 'Only Run 20 min is left. Open OLYX to check it came in.']);
  assert.strictEqual(p[0].v[3], null);
  const a = L.autoHabits(four([]), T);
  assert.deepStrictEqual(a.map(x => [x.id, x.kind, x.goal, x.streak]), [['st', 'steps', 10000, 2], ['r', 'run', 20, 2]]);
  // Connect hidden (the default now): health data is ignored, all habits are reminded as manual ones
  L.CONNECT = false;
  assert.deepStrictEqual(L.autoHabits(four([]), T), []);
  assert.deepStrictEqual(L.reminderText(four([]), at(T, 18)), { title: '4 habits left today', body: 'Read, Creatine, 10,000 steps +1', skip: false });
}

// --- gym: data ---
{
  const gymData = (gym) => Object.assign(data([daily()]), { gym });
  const ex = (id, name, updated = 1) => ({ id, name, updated });
  const wk = (id, day, items = [], done = true) => ({ id, day, items, done, updated: 1 });
  assert.ok(L.validate(data([daily()])));
  assert.ok(L.validate(gymData({ exercises: [], templates: [], workouts: [] })));
  assert.ok(L.validate(gymData({ workouts: [wk('w1', T, [{ ex: 'e1', sets: [{ kg: 80, reps: 8, done: true }, { reps: 10, done: true }] }])] })));
  assert.ok(!L.validate(gymData({ workouts: [wk('w1', 'x')] })));
  assert.ok(!L.validate(gymData({ workouts: [wk('w1', T, [{ ex: 'e1', sets: [{ reps: -1, done: true }] }])] })));
  assert.ok(!L.validate(gymData({ workouts: [wk('w1', T, [{ ex: 'e1', sets: [{ kg: 'heavy', reps: 5, done: true }] }])] })));
  assert.ok(!L.validate(gymData({ templates: [{ id: 't1', name: 'Push', days: [7], items: [], updated: 1 }] })));

  // merge: newer wins per id, union of workouts, tombstones drop
  const A = gymData({ exercises: [ex('e1', 'Bench', 1)], templates: [], workouts: [wk('w1', T)] });
  const B = gymData({ exercises: [ex('e1', 'Bench press', 2)], templates: [], workouts: [wk('w2', T)] });
  let m = L.merge(A, B);
  assert.strictEqual(m.gym.exercises.find(e => e.id === 'e1').name, 'Bench press');
  assert.deepStrictEqual(m.gym.workouts.map(w => w.id).sort(), ['w1', 'w2']);
  m = L.merge(Object.assign(A, { deleted: { e1: 5 } }), B);
  assert.ok(!m.gym.exercises.some(e => e.id === 'e1'));
  assert.ok(!('gym' in L.merge(data([daily()]), data([daily()]))));   // old data keeps its shape

  // delete an exercise: templates drop it, past workouts keep it
  const d = gymData({ exercises: [ex('e1', 'Bench press')], templates: [{ id: 't1', name: 'Push', days: [0], items: [{ ex: 'e1', sets: 3, reps: '8-12' }], updated: 1 }],
    workouts: [wk('w1', T, [{ ex: 'e1', sets: [{ kg: 80, reps: 8, done: true }] }])] });
  L.deleteGym(d, 'exercises', 'e1', 9);
  assert.strictEqual(d.gym.exercises.length, 0);
  assert.strictEqual(d.gym.templates[0].items.length, 0);
  assert.strictEqual(d.gym.workouts[0].items[0].ex, 'e1');
  assert.strictEqual(d.deleted.e1, 9);
  assert.deepStrictEqual(L.gymOf(data([])), { exercises: [], templates: [], workouts: [] });
}

// --- gym: split helper (v2: times a week, days off, training style; library keys, no reps) ---
{
  const keys = t => t.items.map(i => i.lib);
  let s = L.suggestSplit({ perWeek: 3, daysOff: [5, 6], minutes: 60, style: 2 });
  assert.deepStrictEqual(s.map(t => t.name), ['Push', 'Pull', 'Legs']);
  assert.deepStrictEqual(s.map(t => t.days), [[0], [2], [4]]);
  assert.ok(s.every(t => t.items.length === 5 && t.items.every(i => Object.keys(i).join() === 'lib,sets,warm')));
  assert.deepStrictEqual(keys(s[0]).slice(0, 3), ['machine-chest-press', 'dumbbell-shoulder-press', 'incline-dumbbell-press']); // chest, shoulders, chest: muscles rest in between
  s = L.suggestSplit({ perWeek: 3, daysOff: [0], minutes: 60, style: 2 });
  assert.deepStrictEqual(s.flatMap(t => t.days).sort(), [1, 2, 4]);                        // Monday off → Tue/Wed/Fri
  s = L.suggestSplit({ perWeek: 3, minutes: 60, style: 0 });
  assert.ok(s.every(t => t.items.length === 3));
  assert.deepStrictEqual(keys(s[0]), ['machine-chest-press', 'dumbbell-shoulder-press', 'incline-dumbbell-press']); // 3 exercises: the top priorities, in workout order
  assert.strictEqual(L.suggestSplit({ perWeek: 3, minutes: 60, style: 4 })[0].items.length, 6);
  assert.deepStrictEqual(L.suggestSplit({ perWeek: 6, daysOff: [0, 1], minutes: 60, style: 2 }), []);
  s = L.suggestSplit({ perWeek: 4, minutes: 60, style: 2 });
  assert.deepStrictEqual(s.map(t => [t.name, t.days]), [['Upper', [0, 3]], ['Lower', [1, 4]]]);
  s = L.suggestSplit({ perWeek: 2, minutes: 45, style: 2 });
  assert.deepStrictEqual(s.map(t => [t.name, t.days]), [['Full body A', [0]], ['Full body B', [3]]]);
  assert.strictEqual(s[1].items[0].lib, 'hack-squat');                                       // B starts 3 compounds later

  // apply: names from a lookup, links the existing "workout" habit, sets its days and the style
  const names = { 'machine-chest-press': 'Machine chest press' }, nameOf = k => names[k] || k;
  const d = data([{ ...daily(), id: 'h1', name: 'workout' }]);
  let r = L.applySplit(d, Object.assign(L.suggestSplit({ perWeek: 3, minutes: 60, style: 2 }), { style: 1 }), T, 50, nameOf);
  assert.strictEqual(r.habit.id, 'h1');
  assert.deepStrictEqual(d.habits[0].freq, { kind: 'days', days: [0, 2, 4] });
  assert.strictEqual(d.gym.style, 1);
  assert.strictEqual(d.gym.templates.length, 3);
  const bench = d.gym.exercises.find(e => e.lib === 'machine-chest-press');
  assert.strictEqual(bench.name, 'Machine chest press');
  const firstTpl = d.gym.templates.map(t => t.id);
  L.applySplit(d, L.suggestSplit({ perWeek: 3, minutes: 60, style: 2 }), T, 60, nameOf);
  assert.strictEqual(d.gym.exercises.filter(e => e.lib === 'machine-chest-press').length, 1);
  assert.ok(firstTpl.every(id => d.deleted[id]));
  assert.ok(d.gym.templates.every(t => t.items.every(i => d.gym.exercises.some(e => e.id === i.ex))));
  const e = data([daily()]);
  r = L.applySplit(e, L.suggestSplit({ perWeek: 6, minutes: 45, style: 2 }), T, 70);
  assert.strictEqual(r.habit.name, 'Workout');
  assert.strictEqual(r.habit.created, T);
  assert.ok(e.habits.includes(r.habit) && L.validate(e));
}

// --- gym: workouts ---
{
  const gymFix = () => Object.assign(data([daily()]), { gym: { habitId: 'd',
    exercises: [{ id: 'e1', name: 'Bench press', updated: 1 }, { id: 'e2', name: 'Pull-up', updated: 1 }],
    templates: [{ id: 't1', name: 'Push', days: [3], items: [{ ex: 'e1', sets: 3, reps: '8-12' }], updated: 1 }], workouts: [] } });
  const d = gymFix();
  assert.strictEqual(L.todayTemplate(d, T).id, 't1');                  // T is a Thursday
  assert.strictEqual(L.todayTemplate(d, '2026-11-20'), null);
  const w1 = L.startWorkout(d, T, 't1', 10);
  assert.deepStrictEqual(w1.items[0].sets, [{ reps: 0, done: false }]);   // one empty working set to start
  assert.deepStrictEqual(w1.items[0].plan, { sets: 3, warm: 0 });         // v20 item sets:3 kept, reps ignored
  assert.strictEqual(L.startWorkout(d, T, 't1', 11).id, w1.id);          // a draft is continued, not duplicated
  w1.items[0].sets = [{ kg: 80, reps: 8, done: true }, { kg: 82.5, reps: 8, done: true }, { kg: 82.5, reps: 7, done: true }];
  assert.deepStrictEqual(L.finishWorkout(d, w1.id, 20).records, []);   // first time ever: no record
  assert.ok(L.isDone(d, 'd', T));                                       // linked habit ticked
  const w2 = L.startWorkout(d, '2026-11-26', 't1', 30);
  assert.deepStrictEqual(w2.items[0].sets.map(s => [s.kg, s.reps, s.done]), [[80, 8, false]]);
  L.setRowCount(d, w2, 0, false, 3, 31);                                // "3rd set" chip: rows 2 and 3 from last time's 2nd and 3rd
  assert.deepStrictEqual(w2.items[0].sets.map(s => [s.kg, s.reps, s.done]), [[80, 8, false], [82.5, 8, false], [82.5, 7, false]]);
  assert.deepStrictEqual(L.lastSets(d, 'e1', w2.id).map(s => s.kg), [80, 82.5, 82.5]);
  w2.items[0].sets[0] = { kg: 85, reps: 6, done: true };
  w2.items[0].sets.push({ kg: 90, reps: 1, done: false });             // not done: ignored
  assert.deepStrictEqual(L.finishWorkout(d, w2.id, 40).records, [{ ex: 'e1', kg: 85 }]);
  assert.strictEqual(L.bestKg(d, 'e1'), 85);
  assert.strictEqual(L.bestKg(d, 'e1', w2.id), 82.5);
  assert.deepStrictEqual(L.exerciseHistory(d, 'e1'), [{ day: T, kg: 82.5 }, { day: '2026-11-26', kg: 85 }]);
  // bodyweight only: never a record, no NaN, not in the chart
  const w3 = L.startWorkout(d, '2026-11-27', null, 50);
  assert.deepStrictEqual(w3.items, []);
  w3.items.push({ ex: 'e2', sets: [{ reps: 10, done: true }] });
  assert.deepStrictEqual(L.finishWorkout(d, w3.id, 60).records, []);
  assert.strictEqual(L.bestKg(d, 'e2'), null);
  assert.deepStrictEqual(L.exerciseHistory(d, 'e2'), []);
  assert.ok(L.validate(d));
  // two drafts (from two devices): start picks one, adds none
  const d2 = gymFix();
  d2.gym.workouts.push({ id: 'a', day: T, items: [], done: false, updated: 1 }, { id: 'b', day: T, items: [], done: false, updated: 2 });
  assert.ok(['a', 'b'].includes(L.startWorkout(d2, T, 't1', 70).id));
  assert.strictEqual(d2.gym.workouts.length, 2);
  // before 04:00 the workout belongs to the previous day
  const d3 = gymFix();
  assert.strictEqual(L.startWorkout(d3, L.dayKey(new Date(2026, 10, 20, 2, 0)), null, 80).day, '2026-11-19');
}

// --- gym: own split keeps the Workout habit in step ---
{
  const d = data([daily()]);
  const g = L.gymOf(d);
  const bench = L.ensureExercise(d, 'Bench press', 5);
  assert.strictEqual(L.ensureExercise(d, 'bench PRESS', 6), bench);           // reused by name
  assert.strictEqual(g.exercises.length, 1);
  g.templates.push({ id: 't1', name: 'Push', days: [1, 4], items: [{ ex: bench, sets: 3, reps: '8-12' }], updated: 5 });
  const h = L.linkWorkoutHabit(d, T, 7);
  assert.strictEqual(h.name, 'Workout');
  assert.deepStrictEqual(h.freq, { kind: 'days', days: [1, 4] });
  assert.strictEqual(g.habitId, h.id);
  g.templates[0].days = [];                                                  // no days: link only, freq untouched
  assert.strictEqual(L.linkWorkoutHabit(d, T, 8), h);
  assert.deepStrictEqual(h.freq, { kind: 'days', days: [1, 4] });
  const e = data([daily()]);
  L.gymOf(e).templates.push({ id: 't2', name: 'Any', days: [], items: [], updated: 1 });
  assert.strictEqual(L.linkWorkoutHabit(e, T, 9), null);                     // nothing planned, no habit yet: none created
  assert.strictEqual(e.habits.length, 1);
}

// --- gym v2: training style, my week, warm-ups ---
{
  assert.strictEqual(L.styleOf(data([])).label, 'Balanced');
  assert.deepStrictEqual(L.STYLES.map(s => s.reps), ['4–8', '5–9', '6–10', '7–11', '8–12']);

  // my week: one workout per day, shared by name, copy on a new name, rename when used only here
  const d = data([daily()]);
  const up = L.setDayWorkout(d, 0, 'Upper', 1);
  L.gymOf(d);
  up.items.push({ ex: L.ensureExercise(d, 'Bench press', 1, 'bench-press') });
  const low = L.setDayWorkout(d, 2, 'Lower', 2);
  assert.notStrictEqual(low.id, up.id);
  assert.strictEqual(L.setDayWorkout(d, 4, 'upper', 3).id, up.id);
  assert.deepStrictEqual(up.days, [0, 4]);
  const upB = L.setDayWorkout(d, 4, 'Upper B', 4);                       // shared → copy, Monday keeps Upper
  assert.notStrictEqual(upB.id, up.id);
  assert.deepStrictEqual(upB.items.map(i => i.ex), up.items.map(i => i.ex));
  assert.deepStrictEqual(up.days, [0]);
  assert.strictEqual(L.setDayWorkout(d, 2, '', 5), null);                // rest day
  assert.deepStrictEqual(low.days, []);
  const ren = L.setDayWorkout(d, 0, 'Push', 6);                         // Upper only on Monday → renamed
  assert.strictEqual(ren.id, up.id);
  assert.strictEqual(up.name, 'Push');
  assert.ok(d.gym.templates.every(t => t.days.filter(x => x === 0).length <= 1));
  const wh = d.habits.find(h => h.id === d.gym.habitId);                    // my week created the Workout habit
  assert.ok(wh && /^\d{4}-\d{2}-\d{2}$/.test(wh.created) && L.validate(d));
  assert.strictEqual(L.ensureExercise(d, 'BENCH press', 7), up.items[0].ex);  // name match
  assert.strictEqual(L.ensureExercise(d, 'Flat bench', 8, 'bench-press'), up.items[0].ex); // lib match wins

  // warm-ups never count; a warm-up chip prefills from last time's warm-up
  const g = Object.assign(data([daily()]), { gym: { habitId: 'd', exercises: [{ id: 'e1', name: 'Bench press', updated: 1 }],
    templates: [{ id: 't1', name: 'Push', days: [3], items: [{ ex: 'e1' }], updated: 1 }], workouts: [] } });
  const w1 = L.startWorkout(g, T, 't1', 10);
  assert.deepStrictEqual(w1.items[0].sets, [{ reps: 0, done: false }]);
  w1.items[0].sets = [{ kg: 120, reps: 5, done: true, warm: true }, { kg: 80, reps: 8, done: true }, { kg: 80, reps: 8, done: true }];
  L.finishWorkout(g, w1.id, 20);
  assert.strictEqual(L.bestKg(g, 'e1'), 80);
  assert.deepStrictEqual(L.exerciseHistory(g, 'e1'), [{ day: T, kg: 80 }]);
  const w2 = L.startWorkout(g, '2026-11-26', 't1', 30);
  assert.deepStrictEqual(w2.items[0].sets, [{ kg: 80, reps: 8, done: false }]);
  L.setRowCount(g, w2, 0, true, 1, 31);                                  // "1st warm-up" chip: on top, empty (the user fills it)
  assert.deepStrictEqual(w2.items[0].sets[0], { reps: 0, done: false, warm: true });
  assert.strictEqual(w2.items[0].sets.length, 2);
  w2.items[0].sets = [{ kg: 200, reps: 1, done: true, warm: true }, { kg: 85, reps: 6, done: true }];
  assert.deepStrictEqual(L.finishWorkout(g, w2.id, 40).records, [{ ex: 'e1', kg: 85 }]);
  assert.ok(L.validate(g));
  g.gym.style = 4; assert.ok(L.validate(g));
  g.gym.style = 9; assert.ok(!L.validate(g));
  g.gym.style = 2; g.gym.workouts[0].items[0].sets[0].warm = 'yes'; assert.ok(!L.validate(g));
}

// --- gym: deleting a workout drops its unfinished draft (a new split must not reopen the old workout) ---
{
  const d = Object.assign(data([daily()]), { gym: { exercises: [{ id: 'e1', name: 'Bench press', updated: 1 }],
    templates: [{ id: 't1', name: 'Old', days: [3], items: [{ ex: 'e1' }], updated: 1 }], workouts: [] } });
  const draft = L.startWorkout(d, T, 't1', 5);
  const done = { id: 'w0', day: '2026-11-12', tpl: 't1', items: [], done: true, updated: 1 };
  d.gym.workouts.push(done);
  L.applySplit(d, L.suggestSplit({ perWeek: 3, minutes: 60, style: 2 }), T, 9);
  assert.ok(!d.gym.workouts.some(w => w.id === draft.id));          // unfinished workout of the replaced split is gone
  assert.ok(d.gym.workouts.some(w => w.id === 'w0'));               // history stays
  const nd = L.startWorkout(d, T, d.gym.templates[0].id, 10);
  assert.notStrictEqual(nd.id, draft.id);
}

// --- gym v3: sets and warm-ups per exercise, chips, style only on helper workouts ---
{
  const s = L.suggestSplit({ perWeek: 3, minutes: 60, style: 0 });
  // the helper decides: strength compound 3 warm-ups + 3 sets, isolation 1 + 2; balanced/hypertrophy compound 2 + 2, isolation 1 + 2
  assert.deepStrictEqual(s[0].items.map(i => [i.sets, i.warm]), [[3, 3], [3, 3], [3, 3]]); // 60 min of strength = the 3 multi-joint lifts
  assert.deepStrictEqual(L.helperPlan(4, true), { sets: 2, warm: 2 });
  assert.deepStrictEqual(L.helperPlan(2, false), { sets: 2, warm: 1 });
  assert.strictEqual(s[0].style, 0);
  const d = data([daily()]);
  L.applySplit(d, s, T, 5);
  const t = d.gym.templates[0];
  assert.strictEqual(t.style, 0);
  assert.deepStrictEqual([t.items[0].sets, t.items[0].warm], [3, 3]);
  const own = L.setDayWorkout(d, 6, 'Arms', 6);
  assert.strictEqual(own.style, undefined);                               // own workouts: no style
  assert.deepStrictEqual(L.planOf({ ex: 'x' }), { sets: 3, warm: 0 });   // v2 item
  assert.deepStrictEqual(L.planOf({ sets: 9, warm: -1 }), { sets: 3, warm: 0 });
  assert.deepStrictEqual(L.planOf({ sets: 5, warm: 4 }), { sets: 5, warm: 4 });

  // chips: done rows are never removed; at least one working set; mid-workout exercise = 2 sets / 1 warm-up
  const w = L.startWorkout(d, T, t.id, 10);
  assert.deepStrictEqual(w.items[0].plan, { sets: 3, warm: 3 });
  assert.strictEqual(w.items[0].sets.length, 1);
  L.setRowCount(d, w, 0, false, 3, 11);
  L.setRowCount(d, w, 0, true, 2, 12);
  assert.deepStrictEqual(w.items[0].sets.map(x => !!x.warm), [true, true, false, false, false]);
  w.items[0].sets[3].done = true;
  L.setRowCount(d, w, 0, false, 1, 13);                                   // 3rd goes, 2nd is done: stays
  assert.deepStrictEqual(w.items[0].sets.map(x => !!x.warm), [true, true, false, false]);
  L.setRowCount(d, w, 0, false, 0, 14);
  L.setRowCount(d, w, 0, true, 0, 15);
  assert.strictEqual(w.items[0].sets.length, 2);
  assert.ok(w.items[0].sets.every(x => !x.warm));
  const mid = L.workoutItem(d, 'e9');
  assert.deepStrictEqual(mid, { ex: 'e9', plan: { sets: 2, warm: 1 }, sets: [{ reps: 0, done: false }] });
  assert.ok(L.validate(d));

  // warm-ups start empty, whatever the working weight
  const wi = { ex: 'e9', plan: { sets: 3, warm: 3 }, sets: [{ kg: 100, reps: 5, done: false }] }, ww = { id: 'ww', items: [wi] };
  L.setRowCount(d, ww, 0, true, 3, 20);
  assert.deepStrictEqual(wi.sets.filter(x => x.warm).map(x => [x.kg, x.reps]), [[undefined, 0], [undefined, 0], [undefined, 0]]);
  const wn = { ex: 'e8', sets: [{ reps: 0, done: false }] };
  L.setRowCount(d, { id: 'wn', items: [wn] }, 0, true, 1, 21);
  assert.deepStrictEqual(wn.sets[0], { reps: 0, done: false, warm: true });
}

// --- gym: the helper's "Sets" step: working sets and warm-ups chosen by the user ---
{
  const plans = sp => sp[0].items.map(i => [i.sets, i.warm]);
  const auto = L.suggestSplit({ type: 'ul', perWeek: 4, minutes: 67, sets: 2 });  // warm-ups "1–2": 2 on multi-joint, 1 else
  assert.deepStrictEqual(plans(auto).slice(0, 3), [[2, 2], [2, 2], [2, 1]]);
  assert.ok(plans(L.suggestSplit({ type: 'ul', perWeek: 4, minutes: 67, sets: 3, warm: 0 })).every(([s, w]) => s === 3 && w === 0));
  assert.ok(L.suggestSplit({ type: 'ul', perWeek: 4, minutes: 67, sets: 4 })[0].items.length < auto[0].items.length); // more sets, fewer lifts
}

// --- gym: the compact workout line "sets × reps × kg"; Details holds the rest of the plan ---
{
  const d = Object.assign(data([daily()]), { gym: { exercises: [{ id: 'e1', name: 'Bench press', updated: 1 }],
    templates: [{ id: 't1', name: 'Push', days: [3], items: [{ ex: 'e1', sets: 3, warm: 1 }], updated: 1 }], workouts: [] } });
  const w = L.startWorkout(d, T, 't1', 5), it = w.items[0], rows = () => it.sets.map(s => `${s.warm ? 'W' : ''}${s.reps}x${s.kg === undefined ? '-' : s.kg}${s.done ? '✓' : ''}`).join(' ');
  L.setMain(d, w, 0, { n: 2, reps: 8, kg: 60 }, 6);                       // 2 × 8 × 60 of a planned 3 → 1 set left for Details
  assert.strictEqual(rows(), '8x60 8x60 0x-');
  assert.strictEqual(it.n, 2);
  L.setMain(d, w, 0, { done: true }, 7);                                   // ticking the line ticks its sets, not the Details one
  assert.strictEqual(rows(), '8x60✓ 8x60✓ 0x-');
  it.sets[2] = { reps: 6, kg: 60, done: true };                            // the third set, done in Details
  L.setMain(d, w, 0, { n: 3 }, 8);                                         // 3 sets in the line: a done Details set still stays
  assert.strictEqual(rows(), '8x60✓ 8x60✓ 8x60✓ 6x60✓');
  L.setRowCount(d, w, 0, true, 1, 9);                                      // a warm-up in Details, on top
  assert.ok(it.sets[0].warm && it.sets.length === 5);
  L.setMain(d, w, 0, { n: 1, kg: 62.5 }, 10);                              // warm-ups untouched, the line rewritten, Details refilled to the plan
  assert.strictEqual(it.sets.filter(s => s.warm).length, 1);
  assert.deepStrictEqual(it.sets.filter(s => !s.warm).map(s => s.kg === undefined ? '-' : s.kg), [62.5, 60, '-']); // plan 3: the done Details set + 1 new
  assert.strictEqual(L.finishWorkout(d, w.id, 11).records.length, 0);
}

// --- gym: split types to choose from, and "I'll add my own exercises" ---
{
  const names = s => s.map(t => `${t.name}:${t.days.join('')}`);
  assert.deepStrictEqual(names(L.suggestSplit({ type: 'ap', perWeek: 4, minutes: 60 })), ['Anterior:03', 'Posterior:14']);
  assert.deepStrictEqual(names(L.suggestSplit({ type: 'arnold', perWeek: 3, minutes: 60 })), ['Chest & back:0', 'Shoulders & arms:2', 'Legs:4']);
  assert.deepStrictEqual(names(L.suggestSplit({ type: 'ulppl', perWeek: 5, minutes: 60 })), ['Upper:0', 'Lower:1', 'Push:2', 'Pull:3', 'Legs:4']);
  // the user's rules: rest days are never used, a day off between two sessions of the same workout (incl. Sunday → Monday),
  // full body needs a day off between every two sessions
  assert.deepStrictEqual(names(L.suggestSplit({ type: 'fb', perWeek: 3, daysOff: [5, 6], minutes: 60 })), ['Full body A:04', 'Full body B:2']);
  assert.deepStrictEqual(L.suggestSplit({ type: 'fb', perWeek: 3, daysOff: [0, 1, 2], minutes: 60 }), []); // Thu–Sun left: no 3 spaced days
  assert.ok(L.suggestSplit({ type: 'ppl', perWeek: 6, daysOff: [6], minutes: 60 }).every(t => t.days.every((d, i, a) => !i || d - a[i - 1] >= 2)));
  assert.deepStrictEqual(names(L.suggestSplit({ type: 'ul', perWeek: 4, daysOff: [3], minutes: 60 })), ['Upper:02', 'Lower:14']); // Thursday off: Upper Mon+Wed, Lower Tue+Fri
  assert.deepStrictEqual(names(L.suggestSplit({ type: 'fb', perWeek: 3, minutes: 60 })), ['Full body A:04', 'Full body B:2']);
  assert.deepStrictEqual(L.suggestSplit({ type: 'ppl', perWeek: 4, minutes: 60 }), []);
  // the user's order for Upper: chest, back, triceps (after back), biceps (before chest), chest, shoulders, back
  assert.deepStrictEqual(L.suggestSplit({ type: 'ul', perWeek: 4, minutes: 82, style: 2 })[0].items.map(i => i.lib),
    ['machine-chest-press', 'lat-pulldown', 'triceps-pushdown', 'preacher-curl', 'incline-dumbbell-press', 'lateral-raise', 'seated-cable-row']);              // PPL is 3 or 6 a week
  for (const [k, T] of Object.entries(L.SPLIT_TYPES)) for (const n of Object.keys(T.seq))
    assert.ok(L.suggestSplit({ type: k, perWeek: Number(n), minutes: 60 }).every(t => t.items.length >= 3), k + n);
  // the helper offers at most 3 splits per times a week, each works for that number and has an "about"
  for (const [n, keys] of Object.entries(L.SPLIT_OPTIONS)) {
    assert.ok(keys.length >= 1 && keys.length <= 3 && keys.includes(L.DEFAULT_TYPE[n]), 'options ' + n);
    for (const k of keys) assert.ok(L.SPLIT_TYPES[k].about && L.SPLIT_TYPES[k].time && L.suggestSplit({ type: k, perWeek: Number(n), minutes: 60 }).length, k + n);
  }
  const own = L.suggestSplit({ type: 'ul', perWeek: 4, minutes: 60, own: true });
  assert.deepStrictEqual(own, [{ name: 'Upper', days: [0, 3], items: [] }, { name: 'Lower', days: [1, 4], items: [] }]); // no style: My week asks sets
  const d = data([daily()]);
  L.applySplit(d, own, T, 5);
  assert.ok(d.gym.templates.every(t => !t.items.length && t.style === undefined) && L.validate(d));
}

// --- exercise library (exercises.js) ---
{
  const EX = require('./exercises.js');
  const keys = EX.LIST.map(e => e.key);
  assert.strictEqual(new Set(keys).size, keys.length);
  assert.ok(keys.length >= 35);
  for (const k of Object.values(L.SPLIT_KEYS).flatMap(t => t.map(e => e[0]))) assert.ok(EX.byKey(k), 'missing library key ' + k);
  const valid = new Set(['CHEST', 'OBLIQUES', 'ABS', 'BICEPS', 'TRICEPS', 'NECK', 'FRONT_DELTOIDS', 'ADDUCTORS', 'QUADRICEPS', 'CALVES', 'FOREARM',
    'TRAPEZIUS', 'BACK_DELTOIDS', 'UPPER_BACK', 'LOWER_BACK', 'GLUTEAL', 'HAMSTRING']);
  for (const e of EX.LIST) {
    assert.ok(['Chest', 'Back', 'Legs', 'Shoulders', 'Arms', 'Core'].includes(e.group), e.key);
    assert.ok(e.muscles.main.length && [...e.muscles.main, ...e.muscles.help].every(m => valid.has(m)), e.key);
    const st = EX.stepsOf(e);
    assert.strictEqual(st.length, 3, e.key);
    assert.ok(st.every(s => s.cap && s.cap.length <= 60 && Array.isArray(s.pose.parts) && s.pose.parts.length), e.key);
  }
  assert.strictEqual(EX.find('bench PRESS').key, 'bench-press');
  assert.strictEqual(EX.find('nope'), null);
  const map = EX.muscleMapSvg(['CHEST'], ['TRICEPS']);
  assert.ok(map.includes('#E24B4A') && map.includes('#F09595') && map.split('<svg').length === 3);
  // the user's numbers per muscle (2026-11-28), and every pose of an exercise has the same shapes (the animation morphs them)
  const WANT = { Chest: 7, Lats: 5, 'Upper back': 5, 'Lower back': 3, Shoulders: 6, Biceps: 6, Triceps: 6, Forearms: 4, Quads: 5, Hamstrings: 4, Glutes: 4, Calves: 4, Abs: 6, Obliques: 4 };
  for (const g of EX.GROUPS) for (const sub of g.subs || [g.name]) {
    const n = EX.LIST.filter(e => e.group === g.name && (!g.subs || e.sub === sub)).length;
    assert.strictEqual(n, WANT[sub], sub);
  }
  assert.ok(EX.LIST.every(e => !!e.sub === !!EX.GROUPS.find(g => g.name === e.group).subs), 'sub missing');
  const shape = p => JSON.stringify([p.parts.map(q => q.p.split(' ').length + q.c), p.gear.map(g => Object.keys(g).join() + (g.line ? g.line.split(' ').length : ''))]);
  for (const e of EX.LIST) { const ps = EX.stepsOf(e).map(s => shape(s.pose)); assert.ok(ps.every(x => x === ps[0]), 'poses differ: ' + e.key); }
  const svg = EX.animSvg(EX.byKey('squat'), 'Squat "x"');
  assert.ok(svg.includes('<animate attributeName="points"') && svg.includes('&quot;x&quot;'));
  assert.ok(svg.startsWith('<svg') && svg.includes('#E24B4A'));
  assert.ok(/MIT/.test(EX.CREDIT));
}

// --- helper ranges (the user's "2–3 sets"): multi-joint lifts get the top, the rest the bottom ---
{
  const r = L.suggestSplit({ type: 'ul', perWeek: 4, minutes: 67, sets: [2, 3], warm: [1, 2] });
  const items = r.flatMap(t => t.items), multi = new Set(Object.values(L.SPLIT_KEYS).flat().filter(e => e[2]).map(e => e[0]));
  assert.ok(items.length && items.every(i => multi.has(i.lib) ? i.sets === 3 && i.warm === 2 : i.sets === 2 && i.warm === 1));
  assert.ok(items.some(i => multi.has(i.lib)) && items.some(i => !multi.has(i.lib)));
  const none = L.suggestSplit({ type: 'ul', perWeek: 4, minutes: 67, sets: [2, 3], warm: [0, 0] }).flatMap(t => t.items); // "None"
  assert.ok(none.length && none.every(i => i.warm === 0));
}

// --- Health Connect: goals, auto-tick, sleep per day, merge, validate ---
{
  const hb = (id, name, note = '', created = '2026-11-01') => ({ id, name, note, type: 'check', freq: { kind: 'daily' }, created, archived: false });
  for (const [kind, [, def, step, min, max, name]] of Object.entries(L.HEALTH_NEW)) for (const v of [min, def, max, def + step]) {
    const goal = kind === 'steps' ? v : kind === 'sleep' || kind === 'screen' ? v * 60 : kind === 'water' ? v * 1000 : v;
    assert.deepStrictEqual(L.healthGoal(hb('a', name(v))), { kind, goal }, name(v));
  }
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Steps', '10,000 a day')), { kind: 'steps', goal: 10000 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Steps', '8k')), { kind: 'steps', goal: 8000 });
  assert.deepStrictEqual(L.healthGoal(hb('a', '12.000 steps')), { kind: 'steps', goal: 12000 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Steps')), { kind: 'steps', goal: 10000 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Sleep', '7+ hours')), { kind: 'sleep', goal: 420 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Sleep', '7,5 h')), { kind: 'sleep', goal: 450 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Sleep 8h')), { kind: 'sleep', goal: 480 });
  // screen time (2026-12-05): limits, ticked once the day is over
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Phone off before bed')), { kind: 'bed', goal: 300 }); // 23:00
  assert.deepStrictEqual(L.healthGoal(hb('a', 'No phone in bed')), { kind: 'bed', goal: 300 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'No phone after 22:00')), { kind: 'bed', goal: 240 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'No screens after 10pm')), { kind: 'bed', goal: 240 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'No phone after 10:30')), { kind: 'bed', goal: 270 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'No phone after midnight')), { kind: 'bed', goal: 300 }); // no number: default
  assert.deepStrictEqual(L.healthGoal(hb('a', 'No phone after 0:30')), { kind: 'bed', goal: 390 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Screen time', 'under 2h')), { kind: 'screen', goal: 120 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Screen time under 90 min')), { kind: 'screen', goal: 90 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Less phone')), { kind: 'screen', goal: 120 });
  {
    const at = (d, h, m = 0) => new Date(2026, 10, d, h, m).getTime();
    const from = new Date(2026, 10, 18).getTime(), now = at(20, 9);
    const ph = L.phoneByDay([{ s: at(18, 10), e: at(18, 11) }, { s: at(18, 21), e: at(18, 22, 30) }, { s: at(19, 23, 30), e: at(20, 0, 15) }, { s: at(20, 8), e: at(20, 8, 20) }], from, now);
    assert.deepStrictEqual(ph['2026-11-18'], { screen: 150, bed: 270 }); // last use 22:30
    assert.deepStrictEqual(ph['2026-11-19'], { screen: 30, bed: 375 }); // until 00:15
    assert.deepStrictEqual(ph['2026-11-20'], { screen: 35 }); // night not over yet: no bed
    const d3 = { version: 1, habits: [hb('n', 'No phone after 23:00'), hb('q', 'Screen time under 2h')], log: {}, pauses: [] };
    assert.deepStrictEqual(L.applyHealth(d3, '2026-11-18', ph['2026-11-18'], now), ['n']); // 150 min > 2h
    assert.deepStrictEqual(L.applyHealth(d3, '2026-11-19', ph['2026-11-19'], now), ['q']); // 00:15 > 23:00
    assert.deepStrictEqual(L.applyHealth(d3, '2026-11-20', { screen: 35 }, now), []); // today: not over yet
  }
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Walk outside', '20 min')), { kind: 'walk', goal: 20 });
  // more habits through Health Connect (2026-12-04): water, run, yoga, meditate, workout
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Water', '2 litres a day')), { kind: 'water', goal: 2000 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Water', '1500 ml')), { kind: 'water', goal: 1500 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Water', '8 glasses')), { kind: 'water', goal: 2000 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Run', '30 min')), { kind: 'run', goal: 30 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Run', '5 km')), { kind: 'run', goal: 1 }); // distance: any run counts
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Stretch', '10 min')), { kind: 'yoga', goal: 10 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Meditate', '5 min')), { kind: 'mind', goal: 5 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Workout')), { kind: 'active', goal: 20 });
  assert.deepStrictEqual(L.healthGoal(hb('a', 'Gym')), { kind: 'active', goal: 20 });
  assert.strictEqual(L.healthGoal(hb('a', 'Read', '10 pages')), null);
  assert.strictEqual(L.healthGoal(hb('a', 'Push-ups', '50 a day')), null);
  const wk = L.workoutsByDay([
    { workoutType: 'running', duration: 1800, startDate: new Date(2026, 10, 19, 7).toISOString() },
    { workoutType: 'walking', duration: 1200, startDate: new Date(2026, 10, 19, 12).toISOString() },
    { workoutType: 'strengthTraining', duration: 3600, startDate: new Date(2026, 10, 19, 18).toISOString() },
    { workoutType: 'yoga', startDate: new Date(2026, 10, 20, 8).toISOString(), endDate: new Date(2026, 10, 20, 8, 15).toISOString() },
  ]);
  assert.deepStrictEqual(wk, { '2026-11-19': { run: 30, active: 90, walk: 20 }, '2026-11-20': { yoga: 15, active: 15 } });
  const d2 = { version: 1, habits: [hb('w', 'Water', '2 litres a day'), hb('g', 'Workout'), hb('m', 'Meditate', '10 min')], log: {}, pauses: [] };
  assert.deepStrictEqual(L.applyHealth(d2, T, { water: 2100, active: 25, mind: 6, weight: 81.26 }, 1), ['w', 'g']);
  assert.strictEqual(d2.health[T].weight, 81.3);
  assert.ok(L.validate(d2));

  const d = { version: 1, habits: [hb('s', 'Steps', '10,000 a day'), hb('z', 'Sleep', '7+ hours'), hb('r', 'Read')], log: {}, pauses: [] };
  assert.deepStrictEqual(L.applyHealth(d, T, { steps: 9000, sleep: 300 }, 1), []);
  assert.deepStrictEqual(d.health[T], { steps: 9000, sleep: 300 });
  assert.deepStrictEqual(L.applyHealth(d, T, { steps: 10400.6 }, 2), ['s']);
  assert.deepStrictEqual(d.health[T], { steps: 10401, sleep: 300 });
  assert.ok(L.isDone(d, 's', T) && !L.isDone(d, 'z', T));
  L.toggle(d, 's', T, 3); // untick by hand: the next sync leaves it alone
  assert.deepStrictEqual(L.applyHealth(d, T, { steps: 12000 }, 4), []);
  assert.ok(!L.isDone(d, 's', T));
  L.togglePause(d, '2026-11-18', 5); // paused day, or a day before the habit existed: no tick
  assert.deepStrictEqual(L.applyHealth(d, '2026-11-18', { steps: 20000 }, 6), []);
  assert.deepStrictEqual(L.applyHealth(d, '2026-10-01', { steps: 20000 }, 6), []);
  assert.deepStrictEqual(L.applyHealth(d, T, { steps: -5, cal: NaN }, 7), []); // bad numbers ignored
  assert.strictEqual(d.health[T].steps, 12000);
  assert.ok(L.validate(d));
  assert.ok(!L.validate({ ...d, health: { [T]: { steps: -1 } } }));
  assert.ok(!L.validate({ ...d, health: { nope: { steps: 1 } } }));

  // sleep: per day it ended (calendar day, so waking at 3:00 still counts), awake stages left out
  const iso = (dd, h, m = 0) => new Date(2026, 10, dd, h, m).toISOString();
  const sl = L.sleepByDay([
    { value: 480, startDate: iso(18, 23), endDate: iso(19, 7) },
    { value: 60, startDate: iso(19, 14), endDate: iso(19, 15) },
    { value: 400, startDate: iso(19, 22), endDate: iso(20, 3), hasStageData: true, stages: [
      { stage: 'light', startDate: iso(19, 22), endDate: iso(20, 1) }, { stage: 'awake', startDate: iso(20, 1), endDate: iso(20, 2) },
      { stage: 'deep', startDate: iso(20, 2), endDate: iso(20, 3) }] },
  ]);
  assert.deepStrictEqual(sl, { '2026-11-19': 540, '2026-11-20': 240 });
  assert.strictEqual(L.healthDay(new Date(2026, 10, 20, 1)), '2026-11-20');

  const m = L.merge({ ...d, health: { [T]: { steps: 5000, sleep: 400 } } }, { ...d, health: { [T]: { steps: 7000 }, '2026-11-20': { cal: 300 } } });
  assert.deepStrictEqual(m.health, { [T]: { steps: 7000, sleep: 400 }, '2026-11-20': { cal: 300 } });
  assert.strictEqual(L.merge({ ...d, health: undefined }, { ...d, health: undefined }).health, undefined);
}

// --- late ticks (2026-12-20): a late tick counts for history, % and the habit's own streak, not for perfect days ---
{
  const at = (dd, h, m = 0) => new Date(2027, 0, dd, h, m).getTime(); // local time, January 2027 (after LATE_FROM)
  const K = dd => `2027-01-${String(dd).padStart(2, '0')}`;
  const H = (id, created = K(1)) => ({ id, name: id, note: '', type: 'check', freq: { kind: 'daily' }, created, archived: false });
  const mk = habits => ({ version: 1, habits, log: {}, pauses: [], stamps: {}, lastExport: null });
  assert.strictEqual(L.dayEnd(K(4)), at(5, 4));

  const d = mk([H('a')]);
  L.toggle(d, 'a', K(4), at(5, 3, 59));
  assert.ok(L.onTime(d, 'a', K(4)) && !L.isLate(d, 'a', K(4)), 'ticked before 04:00 next day');
  d.stamps[`${K(4)}|a`] = at(5, 4);
  assert.ok(!L.onTime(d, 'a', K(4)) && L.isLate(d, 'a', K(4)), 'ticked at 04:00 next day = late');
  delete d.stamps[`${K(4)}|a`];
  assert.ok(L.onTime(d, 'a', K(4)), 'no stamp = on time');
  assert.ok(!L.isLate(d, 'a', K(5)), 'not done = not late');
  const old = mk([H('a', '2026-11-01')]);
  L.toggle(old, 'a', '2026-11-19', Date.UTC(2026, 11, 1));
  assert.ok(L.onTime(old, 'a', '2026-11-19'), 'days before LATE_FROM are always on time');
  assert.ok(L.LATE_FROM > '2026-11-19' && L.LATE_FROM < K(1));

  const p = mk(['a', 'b', 'c'].map(id => H(id)));
  for (let i = 1; i <= 5; i++) for (const id of ['a', 'b', 'c']) L.toggle(p, id, K(i), at(i, 20));
  assert.strictEqual(L.perfectStreak(p, K(5)), 5);
  p.stamps[`${K(3)}|b`] = at(4, 9); // day 3's b ticked the next morning
  L.changed(p); // edited by hand, not through toggle
  assert.strictEqual(L.perfectStreak(p, K(5)), 2, 'a late day breaks the perfect streak');
  assert.strictEqual(L.streak(p, p.habits[1], K(5)), 5, 'late counts for the habit streak');
  assert.ok(!L.perfectOnTime(p, K(3)) && L.perfectOnTime(p, K(4)));
  L.toggle(p, 'a', K(5), at(5, 21)); L.toggle(p, 'a', K(5), at(5, 22));
  assert.ok(L.onTime(p, 'a', K(5)), 're-ticking today before it ends stays on time');

  const q = mk([H('a')]);
  for (let i = 1; i <= 5; i++) L.toggle(q, 'a', K(i), at(i, 20));
  q.habits.push(H('n', K(5)));
  L.toggle(q, 'n', K(5), at(5, 20));
  L.toggle(q, 'n', K(2), at(5, 20)); // filled in later: moves created back
  assert.strictEqual(q.habits[1].created, K(2));
  assert.strictEqual(q.habits[1].added, K(5));
  assert.strictEqual(L.perfectStreak(q, K(5)), 5, 'a habit added later does not break the perfect streak');
  assert.ok(L.validate(q));
  assert.ok(!L.validate({ ...q, habits: [{ ...q.habits[1], added: 5 }] }));
}

// --- saves (2026-12-20): start with 1, +1 every 14 perfect days (max 2); a save rescues missed days after 3 perfect days ---
{
  const D = i => L.addDays('2027-01-01', i - 1); // 2027-01-01 is a Friday
  const at = (k, h = 20) => { const [y, m, dd] = k.split('-').map(Number); return new Date(y, m - 1, dd, h).getTime(); };
  const H = (freq = { kind: 'daily' }) => ({ id: 'a', name: 'A', note: '', type: 'check', freq, created: D(1), archived: false });
  const hist = (n, miss = [], habit = H()) => { // days 1..n ticked on time, except `miss`
    const d = { version: 1, habits: [habit], log: {}, pauses: [], stamps: {}, lastExport: null };
    for (let i = 1; i <= n; i++) if (!miss.includes(i) && L.isScheduled(habit, D(i))) L.toggle(d, 'a', D(i), at(D(i)));
    return d;
  };
  const tick = (d, i) => L.toggle(d, 'a', D(i), at(D(i)));
  const st = (d, i) => L.saveState(d, D(i));
  assert.deepStrictEqual(L.SAVE, { start: 1, every: 14, max: 2, days: 3 });

  assert.deepStrictEqual(st(hist(0), 1), { have: 1, saved: [], pending: null, offer: null, events: [] }, 'fresh: one save');
  const e14 = st(hist(14), 14);
  assert.strictEqual(e14.have, 2);
  assert.deepStrictEqual(e14.events, [{ kind: 'earned', day: D(14) }]);
  const e28 = st(hist(28), 28);
  assert.strictEqual(e28.have, 2, 'max 2');
  assert.strictEqual(e28.events.length, 1);

  // streak 20, day 21 missed: offered for 3 days after it
  assert.deepStrictEqual(st(hist(21, [21]), 22).offer, { days: [D(21)], streak: 20 });
  assert.deepStrictEqual(st(hist(23, [21]), 24).offer, { days: [D(21)], streak: 20 });
  assert.strictEqual(st(hist(24, [21]), 25).offer, null, 'too late');
  assert.strictEqual(st(hist(22, [21, 22]), 23).offer, null, '2 missed days in a row cannot be saved');
  assert.strictEqual(st(hist(12, [11, 12]), 13).offer, null, 'not enough saves');

  // rescue: activate, 3 perfect days, the missed day counts as saved
  const r = hist(21, [21]);
  L.useSave(r, D(21), at(D(22), 9));
  assert.deepStrictEqual(st(r, 22).pending, { days: [D(21)], progress: 0, streak: 20 });
  assert.strictEqual(st(r, 22).have, 1);
  assert.strictEqual(st(r, 22).offer, null);
  tick(r, 22); tick(r, 23);
  assert.strictEqual(st(r, 24).pending.progress, 2);
  tick(r, 24);
  const rs = st(r, 24);
  assert.strictEqual(rs.pending, null);
  assert.deepStrictEqual(rs.saved, [D(21)]);
  assert.deepStrictEqual(rs.events.slice(-1), [{ kind: 'saved', day: D(24) }]);
  assert.strictEqual(L.perfectStreak(r, D(24)), 23, 'the streak goes on');

  // missing a day during the rescue loses the save
  const f = hist(21, [21]);
  L.useSave(f, D(21), at(D(22), 9));
  tick(f, 22);
  const fs = st(f, 24);
  assert.deepStrictEqual(fs.events.slice(-1), [{ kind: 'lost', day: D(23) }]);
  assert.strictEqual(fs.have, 1);
  assert.strictEqual(fs.pending, null);
  assert.strictEqual(fs.offer, null);
  tick(f, 24);
  assert.strictEqual(L.perfectStreak(f, D(25)), 1);

  // two missed days in a row: the streak is gone, activations are ignored and no save is spent
  const two = hist(22, [21, 22]);
  L.useSave(two, D(21), at(D(23), 9)); L.useSave(two, D(22), at(D(23), 9));
  tick(two, 23); tick(two, 24); tick(two, 25);
  assert.deepStrictEqual(st(two, 25).saved, []);
  assert.strictEqual(st(two, 25).have, 2);
  assert.strictEqual(L.perfectStreak(two, D(25)), 3);

  // a paused day inside the rescue is skipped
  const p = hist(21, [21]);
  L.useSave(p, D(21), at(D(22), 9));
  tick(p, 22); L.togglePause(p, D(23), at(D(23))); tick(p, 24);
  assert.strictEqual(st(p, 25).pending.progress, 2);
  tick(p, 25);
  assert.deepStrictEqual(st(p, 25).saved, [D(21)]);

  // a day with nothing due (Sunday for a Mon–Sat habit) is skipped too
  const ms = hist(21, [21], H({ kind: 'days', days: [0, 1, 2, 3, 4, 5] }));
  L.useSave(ms, D(21), at(D(22), 9));
  tick(ms, 22); tick(ms, 23); // Fri, Sat; 24 is Sunday
  assert.strictEqual(st(ms, 25).pending.progress, 2);
  tick(ms, 25);
  assert.deepStrictEqual(st(ms, 25).saved, [D(21)]);

  // no save left: the activation is ignored
  const z = hist(6, [6]);
  L.useSave(z, D(6), at(D(7), 9));
  for (const i of [7, 8, 9, 10, 11, 12]) tick(z, i);
  L.useSave(z, D(13), at(D(14), 9));
  const zs = st(z, 14);
  assert.strictEqual(zs.have, 0);
  assert.strictEqual(zs.pending, null);
  assert.strictEqual(zs.offer, null);
  assert.deepStrictEqual(zs.saved, [D(6)]);

  // sync keeps every activation (earliest time), and validate accepts it
  const a = hist(1), b = hist(1);
  a.saves = { [D(5)]: 200 }; b.saves = { [D(5)]: 100, [D(9)]: 300 };
  assert.deepStrictEqual(L.merge(a, b).saves, { [D(5)]: 100, [D(9)]: 300 });
  assert.strictEqual(L.merge(hist(1), hist(1)).saves, undefined);
  assert.ok(L.validate(a));
  assert.ok(!L.validate({ ...a, saves: { nope: 1 } }));
  assert.ok(!L.validate({ ...a, saves: { [D(5)]: 'x' } }));

  // cards already shown (data.seen) sync too, so the phone and the PC don't both show the same card
  a.seen = { 'earned|2027-01-14': 50 }; b.seen = { 'earned|2027-01-14': 70, 'lost|2027-01-20': 90 };
  assert.deepStrictEqual(L.merge(a, b).seen, { 'earned|2027-01-14': 50, 'lost|2027-01-20': 90 });
  assert.strictEqual(L.merge(hist(1), hist(1)).seen, undefined);
  assert.ok(L.validate(b));
  assert.ok(!L.validate({ ...b, seen: { x: 'y' } }));
  assert.ok(!L.validate({ ...b, seen: [] }));
}

// --- final review fixes (2026-12-20) ---
{
  const D = i => L.addDays('2027-01-01', i - 1); // Friday; D(4) = Monday, D(10) = Sunday
  const at = (k, h = 20) => { const [y, mo, dd] = k.split('-').map(Number); return new Date(y, mo - 1, dd, h).getTime(); };
  const mk = habits => ({ version: 1, habits, log: {}, pauses: [], stamps: {}, lastExport: null });
  const H = (id, freq = { kind: 'daily' }, created = D(1)) => ({ id, name: id, note: '', type: 'check', freq, created, archived: false });
  const tick = (d, id, i, h) => L.toggle(d, id, D(i), at(D(i), h));

  // X× a week: judged on its on-time ticks and once at the end of its week, so the days before the target don't look missed
  const w = mk([H('a'), H('w', { kind: 'weekly', times: 3 }, D(4))]);
  for (let i = 1; i <= 20; i++) tick(w, 'a', i);
  for (const i of [4, 6, 8, 11, 13, 15, 18, 20]) tick(w, 'w', i); // Mon, Wed, Fri
  assert.strictEqual(L.saveState(w, D(20)).offer, null, 'no offer for the Tuesday without the weekly habit');
  assert.strictEqual(L.perfectStreak(w, D(20)), 20);
  for (let i = 21; i <= 31; i++) tick(w, 'a', i);
  for (const i of [22, 25, 27]) tick(w, 'w', i); // the week of D(25)..D(31) gets only 2
  assert.strictEqual(L.perfectStreak(w, D(30)), 30, 'mid-week: not missed yet');
  assert.deepStrictEqual(L.saveState(w, D(32)).offer, { days: [D(31)], streak: 30 }, 'target missed: the Sunday is not perfect');
  assert.deepStrictEqual(L.missedHabits(w, D(31)).map(h => h.id), ['w']);
  assert.deepStrictEqual(L.missedHabits(w, D(26)), []);

  // a save activated during the next day, then that day missed: the rescue was running, the save is lost
  const r = mk([H('a')]);
  for (let i = 1; i <= 20; i++) tick(r, 'a', i);
  L.useSave(r, D(21), at(D(22), 9));
  const rs = L.saveState(r, D(23));
  assert.deepStrictEqual(rs.events.slice(-1), [{ kind: 'lost', day: D(22) }]);
  assert.strictEqual(rs.have, 1);
  assert.strictEqual(rs.offer, null, 'no new 2-save offer');
  assert.strictEqual(rs.pending, null);

  // pausing a day after it ended counts for %, not for perfect days (like a late tick)
  const p = mk([H('a')]);
  for (let i = 1; i <= 20; i++) tick(p, 'a', i);
  L.togglePause(p, D(21), at(D(22), 9));
  assert.ok(L.isPaused(p, D(21)) && !L.pausedOnTime(p, D(21)));
  assert.deepStrictEqual(L.saveState(p, D(22)).offer, { days: [D(21)], streak: 20 }, 'a late pause is no free save');
  const q = mk([H('a')]);
  for (let i = 1; i <= 20; i++) tick(q, 'a', i);
  L.togglePause(q, D(21), at(D(21), 10));
  assert.ok(L.pausedOnTime(q, D(21)));
  assert.strictEqual(L.saveState(q, D(22)).offer, null);
  assert.strictEqual(L.perfectStreak(q, D(22)), 20, 'an on-time pause still skips the day');

  // the reminder plan passes the streak in, so its many data copies don't each replay the history
  const t = mk([H('a')]);
  for (let i = 1; i <= 3; i++) tick(t, 'a', i);
  assert.strictEqual(L.reminderText(t, new Date(at(D(3), 18)), 9).body, 'Perfect day locked in — 9 in a row.');
  assert.strictEqual(L.reminderText(t, new Date(at(D(3), 18))).body, 'Perfect day locked in — 3 in a row.');
}

// --- no duplicate habits (2026-12-20: the user had 2× Workout + Gym) ---
{
  const H = (id, name, extra = {}) => ({ id, name, note: '', type: 'check', freq: { kind: 'daily' }, created: '2026-12-01', archived: false, ...extra });
  const mk = (habits, log = {}) => ({ version: 1, habits, log, pauses: [], stamps: {}, lastExport: null });

  // "Keep both" on sign-in: a habit this device made with the same name as one on the account joins the account's habit
  const dev = mk([H('d1', 'workout '), H('d2', 'Read'), H('d3', 'Sleep', { archived: true })], { '2026-12-05': ['d1', 'd2'], '2026-12-06': ['d1'] });
  dev.stamps = { '2026-12-05|d1': 5, '2026-12-06|d1': 6 };
  dev.gym = { habitId: 'd1', templates: [], exercises: [], workouts: [] };
  const acct = mk([H('a1', 'Workout'), H('a3', 'Sleep')], { '2026-12-05': ['a1'] });
  const f = L.foldInto(dev, acct);
  assert.deepStrictEqual(f.habits.map(h => h.id), ['d2', 'd3'], 'same name joins the account habit; archived ones stay');
  assert.deepStrictEqual(f.log, { '2026-12-05': ['a1', 'd2'], '2026-12-06': ['a1'] });
  assert.deepStrictEqual(f.stamps, { '2026-12-05|a1': 5, '2026-12-06|a1': 6 });
  assert.strictEqual(f.gym.habitId, 'a1');
  assert.deepStrictEqual(L.merge(f, acct).habits.map(h => h.name).sort(), ['Read', 'Sleep', 'Sleep', 'Workout']);
  assert.ok(L.validate(f));

  // the Workout habit: the linked one, else a live habit named like a workout (Gym too), relinked
  const g = mk([H('g1', 'Gym'), H('w1', 'Workout', { archived: true })]);
  g.gym = { habitId: 'w1', templates: [{ id: 't', name: 'Push', days: [0, 3], items: [] }], exercises: [], workouts: [] };
  assert.strictEqual(L.linkWorkoutHabit(g, '2026-12-10', 1).id, 'g1', 'an existing Gym habit is used, no new Workout');
  assert.strictEqual(g.habits.length, 2);
  assert.strictEqual(g.gym.habitId, 'g1');
  const w = L.startWorkout(g, '2026-12-14', 't', 2);
  g.gym.habitId = 'w1'; // linked habit archived meanwhile
  L.finishWorkout(g, w.id, 3);
  assert.ok(L.isDone(g, 'g1', '2026-12-14') && !L.isDone(g, 'w1', '2026-12-14'), 'finishing ticks the live one, not the archived link');
}

// --- merge a duplicate habit into another (keeps its ticks) ---
{
  const H = (id, name, created, extra = {}) => ({ id, name, note: '', type: 'check', freq: { kind: 'daily' }, created, archived: false, ...extra });
  const mk = () => ({ version: 1, habits: [H('g1', 'Gym', '2026-11-20'), H('w1', 'Workout', '2026-11-26'), H('w2', ' workout', '2026-11-28'), H('r', 'Read', '2026-11-01')],
    log: { '2026-11-21': ['g1'], '2026-11-27': ['g1', 'w1', 'r'], '2026-11-28': ['w2'] }, pauses: [],
    stamps: { '2026-11-27|g1': 5, '2026-11-27|w1': 9, '2026-11-28|w2': 4 }, gym: { habitId: 'w1', templates: [], exercises: [], workouts: [] }, lastExport: null });

  const d = mk();
  assert.strictEqual(L.duplicateOf(d, 'g1').id, 'w1', 'a workout-named habit points at the linked Workout');
  assert.strictEqual(L.duplicateOf(d, 'w2').id, 'w1', 'same name points at the linked one');
  assert.strictEqual(L.duplicateOf(d, 'w1').id, 'g1', 'the linked one points at the oldest other');
  assert.strictEqual(L.duplicateOf(d, 'r'), null);
  const before = JSON.parse(JSON.stringify(d));

  assert.ok(L.mergeHabit(d, 'g1', 'w1', 100));
  assert.ok(L.mergeHabit(d, 'w2', 'w1', 101));
  assert.deepStrictEqual(d.habits.map(h => h.id), ['w1', 'r']);
  const w = d.habits[0];
  assert.strictEqual(w.created, '2026-11-20', 'history now starts at the older habit');
  assert.strictEqual(w.updated, 101);
  assert.deepStrictEqual(d.log, { '2026-11-21': ['w1'], '2026-11-27': ['w1', 'r'], '2026-11-28': ['w1'] });
  assert.deepStrictEqual(d.stamps, { '2026-11-27|w1': 9, '2026-11-28|w1': 4 });
  assert.deepStrictEqual(d.deleted, { g1: 100, w2: 101 });
  assert.strictEqual(L.duplicateOf(d, 'w1'), null);
  assert.ok(L.validate(d));
  // the other device (old copy) syncs: the merged habits vanish, the ticks stay on Workout
  const synced = L.merge(before, d);
  assert.deepStrictEqual(synced.habits.map(h => h.id).sort(), ['r', 'w1']);
  assert.deepStrictEqual(synced.log, d.log);

  const e = mk();
  assert.ok(L.mergeHabit(e, 'w1', 'g1', 7));
  assert.strictEqual(e.gym.habitId, 'g1', 'merging the linked habit moves the Gym link');
  assert.strictEqual(L.mergeHabit(e, 'g1', 'g1', 8), false);
  assert.strictEqual(L.mergeHabit(e, 'nope', 'g1', 8), false);
}

// the rescue bar fills with today's on-time ticks (UI uses L.onTimeScore)
{
  const H = (id) => ({ id, name: id, note: '', type: 'check', freq: { kind: 'daily' }, created: '2026-12-01', archived: false });
  const d = { version: 1, habits: [H('a'), H('b'), H('c')], log: { '2026-12-10': ['a'] }, pauses: [], lastExport: null };
  assert.deepStrictEqual(L.onTimeScore(d, '2026-12-10'), { done: 1, total: 3 });
}

// --- the day changes at 04:00 also on the nights the clocks change (v82) ---
{
  const at = (y, m, d, h, mi = 0) => L.dayKey(new Date(y, m - 1, d, h, mi));
  assert.deepStrictEqual([at(2027, 3, 28, 1, 30), at(2027, 3, 28, 3, 30), at(2027, 3, 28, 4), at(2027, 3, 28, 4, 30)], ['2027-03-27', '2027-03-27', '2027-03-28', '2027-03-28']); // forward
  assert.deepStrictEqual([at(2027, 10, 31, 1, 30), at(2027, 10, 31, 3, 30), at(2027, 10, 31, 4), at(2027, 11, 1, 3, 59)], ['2027-10-30', '2027-10-30', '2027-10-31', '2027-10-31']); // back
  assert.strictEqual(L.healthDay(new Date(2027, 2, 27, 23, 30)), '2027-03-27'); // calendar day, not the app's day
  assert.strictEqual(L.healthDay(new Date(2027, 9, 31, 0, 30)), '2027-10-31');
}

// --- changing a habit's days or archiving it leaves the days before alone (v82) ---
{
  const D0 = '2027-01-04', T = L.addDays(D0, 39), on = (d, n) => L.addDays(d, n); // Monday; T = Friday 12 Feb
  // Read every day + Yoga with `freq`, everything ticked on time for 40 days
  const make = freq => {
    const d = { version: 1, habits: [{ id: 'r', name: 'Read', freq: { kind: 'daily' }, created: D0 }, { id: 'y', name: 'Yoga', freq, created: D0 }], log: {}, pauses: [], stamps: {}, lastExport: null };
    for (let i = 0; i < 40; i++) {
      const k = on(D0, i), ids = ['r'];
      if (freq.kind !== 'days' || freq.days.includes(L.dow(k))) ids.push('y');
      for (const id of ids) L.toggle(d, id, k, L.dayEnd(k) - 36e5);
    }
    return d;
  };
  const T0 = L.dayEnd(T), MWF = { kind: 'days', days: [0, 2, 4] }, y = d => d.habits[1];
  const nums = (d, t = T) => [L.perfectStreak(d, t), L.streak(d, y(d), t), L.bestStreak(d, y(d), t), L.percent(d, y(d), t, 30)];
  let d = make(MWF);
  assert.deepStrictEqual(nums(d), [40, 18, 18, 100]);
  L.changePlan(y(d), { freq: { kind: 'days', days: [0, 1, 2, 4] } }, T); // + Tuesday
  assert.deepStrictEqual(nums(d), [40, 18, 18, 100]);
  assert.strictEqual(L.cellStatus(d, y(d), on(T, -3), T), 'off'); // last Tuesday was a day off
  assert.strictEqual(L.isScheduled(y(d), on(T, -3)), false);
  assert.strictEqual(L.isScheduled(y(d), on(T, 4)), true); // next Tuesday isn't
  assert.deepStrictEqual(L.dayScore(d, on(T, -3)), { done: 1, total: 1 });
  // Read done on Saturday, Sunday, Monday, Tuesday; Yoga on Monday only → Tuesday is missed now
  for (const n of [1, 2, 3, 4]) L.toggle(d, 'r', on(T, n), L.dayEnd(on(T, n)) - 36e5);
  L.toggle(d, 'y', on(T, 3), L.dayEnd(on(T, 3)) - 36e5);
  assert.strictEqual(L.perfectStreak(d, on(T, 3)), 43);
  assert.deepStrictEqual(L.missedHabits(d, on(T, 4)).map(h => h.name), ['Yoga']);
  assert.strictEqual(L.cellStatus(d, y(d), on(T, 4), on(T, 5)), 'missed');
  // back to the old days on the same day: no trace; a second change on one day keeps the first plan
  d = make(MWF);
  L.changePlan(y(d), { freq: { kind: 'daily' } }, T);
  assert.deepStrictEqual(nums(d), [40, 18, 18, 100]);
  L.changePlan(y(d), { freq: { kind: 'days', days: [1] } }, T);
  assert.deepStrictEqual(y(d).past, [{ until: T, freq: MWF, archived: false }]);
  L.changePlan(y(d), { freq: MWF }, T);
  assert.strictEqual(y(d).past, undefined);
  L.changePlan(y(d), { freq: { ...MWF } }, on(T, 1)); // nothing changed
  assert.strictEqual(y(d).past, undefined);
  // a habit added today has no days before
  const fresh = { id: 'n', name: 'New', freq: { kind: 'daily' }, created: T };
  L.changePlan(fresh, { freq: MWF }, T);
  assert.deepStrictEqual([fresh.freq, fresh.past], [MWF, undefined]);

  // archived for 9 days, then back: those days don't count, the streak goes on; the days before still count
  d = make({ kind: 'daily' });
  const A = on(T, 1), B = on(A, 9);
  L.toggle(d, 'y', on(T, -5), T0); // one day unticked: missed
  assert.deepStrictEqual(nums(d), [5, 5, 34, 97]);
  L.changePlan(y(d), { archived: true }, A);
  assert.strictEqual(L.perfectStreak(d, T), 5); // archiving doesn't erase the miss
  assert.deepStrictEqual(L.dayScore(d, on(T, -5)), { done: 1, total: 2 });
  for (let i = 0; i < 9; i++) L.toggle(d, 'r', on(A, i), L.dayEnd(on(A, i)) - 36e5);
  assert.strictEqual(L.perfectStreak(d, on(B, -1)), 14);
  L.changePlan(y(d), { archived: false }, B);
  assert.deepStrictEqual(nums(d, B), [14, 5, 34, 95]);
  assert.strictEqual(L.cellStatus(d, y(d), on(A, 2), B), 'off');
  assert.deepStrictEqual([y(d).past.map(p => [p.until, p.archived]), L.validate(d)], [[[A, false], [B, true]], true]);
  // archived before v82 (nothing written down): out of every past day as before; restored, its last edit is the archive day
  d = make({ kind: 'daily' });
  Object.assign(y(d), { archived: true, updated: L.dayEnd(on(D0, 29)) + 36e5 }); // on day 30
  for (let i = 30; i < 40; i++) L.toggle(d, 'y', on(D0, i), 1);
  assert.deepStrictEqual([L.perfectStreak(d, T), L.streak(d, y(d), T)], [40, 0]);
  L.changePlan(y(d), { archived: false }, T);
  assert.deepStrictEqual([L.perfectStreak(d, T), L.streak(d, y(d), T)], [39, 30]); // today is open again

  // X× a week: past weeks keep their target; a change in the middle of a week can't make that week impossible
  d = make({ kind: 'weekly', times: 7 });
  L.toggle(d, 'y', on(T, -10), T0); // Tuesday 2 Feb: that week has 6
  assert.strictEqual(L.streak(d, y(d), T), 0);
  d = make({ kind: 'daily' });
  y(d).freq = { kind: 'weekly', times: 3 };
  for (let i = 0; i < 40; i++) if (![0, 2, 4].includes(L.dow(on(D0, i)))) L.toggle(d, 'y', on(D0, i), T0); // Mon Wed Fri
  assert.deepStrictEqual(nums(d), [40, 6, 6, 100]);
  L.changePlan(y(d), { freq: { kind: 'weekly', times: 5 } }, T);
  assert.deepStrictEqual(nums(d).slice(0, 2), [40, 5]); // 5 full weeks; this one is open again (3 of 5, Sat + Sun left)
  for (const n of [1, 2]) L.toggle(d, 'r', on(T, n), L.dayEnd(on(T, n)) - 36e5);
  assert.deepStrictEqual(L.missedHabits(d, on(T, 2)).map(h => h.name), ['Yoga']); // Sunday: 3 of 5
  L.changePlan(y(d), { freq: { kind: 'daily' } }, T); // weekly → every day: ticks in a row, no missed days made up
  assert.deepStrictEqual(nums(d).slice(0, 2), [40, 18]);
  d = make(MWF);
  L.changePlan(y(d), { freq: { kind: 'weekly', times: 5 } }, T); // 3 fixed days → 5× a week: the weeks before were full
  assert.deepStrictEqual([L.perfectStreak(d, T), L.streak(d, y(d), T)], [40, 5]);
  // changed to 5× a week on a Sunday: only Sunday is left, so that's all it asks
  d = make(MWF);
  for (const n of [1, 2]) L.toggle(d, 'r', on(T, n), L.dayEnd(on(T, n)) - 36e5);
  L.changePlan(y(d), { freq: { kind: 'weekly', times: 5 } }, on(T, 2));
  assert.strictEqual(L.missedHabits(d, on(T, 2)).length, 1);
  L.toggle(d, 'y', on(T, 2), L.dayEnd(on(T, 2)) - 36e5);
  assert.deepStrictEqual([L.missedHabits(d, on(T, 2)).length, L.perfectStreak(d, on(T, 2))], [0, 42]);

  // a new split changes the Workout days from today on
  const g = make(MWF); y(g).name = 'Workout'; g.gym = { exercises: [], templates: [], workouts: [], habitId: 'y' };
  const noon = new Date(2027, 1, 12, 12).getTime();
  for (const x of [0, 1, 2, 3, 4]) L.setDayWorkout(g, x, 'Day ' + x, noon);
  assert.deepStrictEqual([y(g).freq.days, nums(g)], [[0, 1, 2, 3, 4], [40, 18, 18, 100]]);
  // sync keeps the past plans; a broken one is refused
  assert.deepStrictEqual(L.merge(g, make(MWF)).habits.find(h => h.id === 'y').past, y(g).past);
  assert.strictEqual(L.validate(g), true);
  assert.strictEqual(L.validate({ ...g, habits: [{ ...y(g), past: [{ until: 'x', freq: MWF }] }] }), false);
  assert.strictEqual(L.validate({ ...g, habits: [{ ...y(g), past: [{ until: T, freq: { kind: 'days' } }] }] }), false);
}

// --- "Merge into": the days before the newer habit existed keep the older one's days (v82) ---
{
  const D0 = '2027-01-04', N0 = L.addDays(D0, 21), T = L.addDays(D0, 39), MWF = { kind: 'days', days: [0, 2, 4] }, TT = { kind: 'days', days: [1, 3] };
  const d = { version: 1, habits: [{ id: 'r', name: 'Read', freq: { kind: 'daily' }, created: D0 }, { id: 'old', name: 'Gym', freq: MWF, created: D0 }, { id: 'new', name: 'Workout', freq: TT, created: N0 }],
    log: {}, pauses: [], stamps: {}, lastExport: null };
  const tick = (id, k) => L.toggle(d, id, k, L.dayEnd(k) - 36e5);
  for (let i = 0; i < 40; i++) {
    const k = L.addDays(D0, i), w = L.dow(k);
    tick('r', k);
    if (MWF.days.includes(w)) tick('old', k);
    if (k >= N0 && TT.days.includes(w)) tick('new', k);
  }
  assert.strictEqual(L.perfectStreak(d, T), 40);
  const e = JSON.parse(JSON.stringify(d));
  e.habits[1].archived = true; // archived before v82: no day known
  L.mergeHabit(d, 'old', 'new', L.dayEnd(T) - 36e5);
  const w = d.habits.find(h => h.id === 'new');
  assert.deepStrictEqual([w.created, L.perfectStreak(d, T), L.streak(d, w, T), L.isScheduled(w, D0), L.isScheduled(w, N0)], [D0, 40, 9 + 6, true, false]);
  assert.strictEqual(L.validate(d), true);
  L.mergeHabit(e, 'old', 'new', L.dayEnd(T) - 36e5);
  assert.deepStrictEqual([L.perfectStreak(e, T), L.streak(e, e.habits.find(h => h.id === 'new'), T)], [40, 15]);
}

console.log('all tests passed');
