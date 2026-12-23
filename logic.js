// Pure habit logic. Browser: global HabitLogic. Node: require('./logic.js').
// Day keys are 'YYYY-MM-DD' strings; a day ends at 04:00 local time.
(function (root) {
  const DAY_START_HOUR = 4;

  const pad = n => String(n).padStart(2, '0');
  const parse = key => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const fmt = dt => dt.toISOString().slice(0, 10);

  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  // before 04:00 on the clock = still yesterday (not "4 hours ago": off by an hour on the nights the clocks change)
  const dayKey = date => ymd(new Date(date.getFullYear(), date.getMonth(), date.getDate() - (date.getHours() < DAY_START_HOUR ? 1 : 0), 12));
  function addDays(key, n) { const d = parse(key); d.setUTCDate(d.getUTCDate() + n); return fmt(d); }
  function weekStart(key) { return addDays(key, -((parse(key).getUTCDay() + 6) % 7)); }

  const isDone = (data, id, key) => (data.log[key] || []).includes(id);
  const isPaused = (data, key) => data.pauses.includes(key);

  // Late ticks (2026-12-20): a tick stamped after its day ended (next day 04:00) is late. It counts for history, %
  // and the habit's own streak, but not for the perfect-day streak. Days before LATE_FROM (the release) are never late.
  const LATE_FROM = '2026-12-20';
  function dayEnd(key) { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d + 1, DAY_START_HOUR).getTime(); }
  function onTime(data, id, key) {
    if (!isDone(data, id, key)) return false;
    const t = key >= LATE_FROM && (data.stamps || {})[`${key}|${id}`];
    return !t || t < dayEnd(key);
  }
  const isLate = (data, id, key) => isDone(data, id, key) && !onTime(data, id, key);
  const addedOf = h => h.added || h.created; // the day a habit was really added (created moves back when you fill in past days)

  // every toggle stamps its cell ('day|habitId' or 'day|pause') so two devices can merge (newer wins)
  const stamp = (data, cell, now) => { (data.stamps = data.stamps || {})[cell] = now; changed(data); };
  // change counter per data object, for the streak memo below. Logic mutators bump it; anything else that edits
  // data.log / stamps / pauses directly must call changed(data) (the app does it in save()).
  const ver = new WeakMap();
  function changed(data) { ver.set(data, (ver.get(data) || 0) + 1); }

  function toggle(data, id, key, now = Date.now()) {
    const day = data.log[key] || [];
    const on = !day.includes(id);
    data.log[key] = on ? [...day, id] : day.filter(x => x !== id);
    if (!data.log[key].length) delete data.log[key];
    stamp(data, `${key}|${id}`, now);
    // logging a day before the habit was added = it really started then
    const h = data.habits.find(x => x.id === id);
    if (on && h && key < h.created) { h.added = addedOf(h); h.created = key; h.updated = now; }
  }
  function togglePause(data, key, now = Date.now()) {
    data.pauses = isPaused(data, key) ? data.pauses.filter(k => k !== key) : [...data.pauses, key];
    stamp(data, `${key}|pause`, now);
  }

  // Permanently remove a habit and its history. A tombstone (`deleted[id] = time`) stops sync from bringing it back.
  function deleteHabit(data, id, now = Date.now()) {
    data.habits = data.habits.filter(h => h.id !== id);
    for (const [k, ids] of Object.entries(data.log)) {
      data.log[k] = ids.filter(x => x !== id);
      if (!data.log[k].length) delete data.log[k];
    }
    for (const c of Object.keys(data.stamps || {})) if (c.slice(11) === id) delete data.stamps[c];
    (data.deleted = data.deleted || {})[id] = now;
  }

  // Merge two copies of the data (phone + computer). Cells: newer stamp wins, no stamps = union.
  // Habits: newer `updated` wins per id; order from the side edited most recently. Deleted ids stay deleted.
  function merge(a, b) {
    const deleted = { ...(a.deleted || {}) };
    for (const [id, t] of Object.entries(b.deleted || {})) deleted[id] = Math.max(deleted[id] || 0, t);
    const newest = d => d.habits.reduce((m, h) => Math.max(m, h.updated || 0), 0);
    const [first, second] = newest(a) >= newest(b) ? [a, b] : [b, a];
    const byId = new Map();
    for (const h of [...first.habits, ...second.habits]) {
      if (deleted[h.id]) continue;
      const cur = byId.get(h.id);
      if (!cur || (h.updated || 0) > (cur.updated || 0)) byId.set(h.id, h);
    }
    const cells = d => {
      const s = new Set(d.pauses.map(k => `${k}|pause`));
      for (const [k, ids] of Object.entries(d.log)) for (const id of ids) s.add(`${k}|${id}`);
      return s;
    };
    const ca = cells(a), cb = cells(b), sa = a.stamps || {}, sb = b.stamps || {};
    const out = { version: 1, habits: [...byId.values()].map(h => ({ ...h })), log: {}, pauses: [], stamps: {},
      lastExport: [a.lastExport, b.lastExport].filter(Boolean).sort().pop() || null };
    if (Object.keys(deleted).length) out.deleted = deleted;
    for (const c of new Set([...ca, ...cb, ...Object.keys(sa), ...Object.keys(sb)])) {
      if (deleted[c.slice(11)]) continue;
      const ta = sa[c] || 0, tb = sb[c] || 0;
      const on = ta === tb ? ca.has(c) || cb.has(c) : ta > tb ? ca.has(c) : cb.has(c);
      if (ta || tb) out.stamps[c] = Math.max(ta, tb);
      if (!on) continue;
      const day = c.slice(0, 10), id = c.slice(11);
      if (id === 'pause') out.pauses.push(day);
      else (out.log[day] = out.log[day] || []).push(id);
    }
    out.pauses.sort();
    // save activations and cards already shown: every key stays, the earliest time wins
    for (const f of ['saves', 'seen']) if (a[f] || b[f]) {
      out[f] = { ...(a[f] || {}) };
      for (const [k, t] of Object.entries(b[f] || {})) out[f][k] = k in out[f] ? Math.min(out[f][k], t) : t;
    }
    if (a.gym || b.gym) out.gym = mergeGym(a, b, deleted, out.habits);
    if (a.health || b.health) { // daily totals only grow during a day: keep the bigger one
      out.health = {};
      for (const d of [a.health, b.health]) for (const [k, v] of Object.entries(d || {})) {
        const o = out.health[k] = { ...out.health[k] };
        for (const [f, x] of Object.entries(v)) o[f] = Math.max(o[f] || 0, x);
      }
    }
    return out;
  }

  // ---- gym (optional data.gym): exercises, templates (the split), workouts. Items carry id + updated. ----
  const GYM_LISTS = ['exercises', 'templates', 'workouts'];
  function gymOf(data) {
    const g = data.gym = data.gym || {};
    for (const k of GYM_LISTS) g[k] = g[k] || [];
    return g;
  }
  // move ticks, stamps (newest kept) and the Gym link from one habit id to another: to = { fromId: toId }
  function remap(d, to) {
    for (const [k, ids] of Object.entries(d.log)) d.log[k] = [...new Set(ids.map(id => to[id] || id))];
    if (d.stamps) {
      const st = {};
      for (const [c, t] of Object.entries(d.stamps)) {
        const n = `${c.slice(0, 10)}|${to[c.slice(11)] || c.slice(11)}`;
        st[n] = Math.max(st[n] || 0, t);
      }
      d.stamps = st;
    }
    if (d.gym && to[d.gym.habitId]) d.gym.habitId = to[d.gym.habitId];
  }
  // "Keep both" at sign-in: a live habit this device made with the same name as a live account habit joins that habit,
  // so a new device's welcome flow doesn't duplicate habits. Returns a copy.
  const norm = n => n.trim().toLowerCase();
  function foldInto(local, remote) {
    const d = JSON.parse(JSON.stringify(local)), to = {};
    for (const h of d.habits) {
      const r = !h.archived && remote.habits.find(x => !x.archived && x.id !== h.id && norm(x.name) === norm(h.name));
      if (r) to[h.id] = r.id;
    }
    if (!Object.keys(to).length) return d;
    d.habits = d.habits.filter(h => !to[h.id]);
    remap(d, to);
    return d;
  }
  // the live habit this one duplicates (same name, or both workout-named): the linked Workout first, else the oldest; or null
  function duplicateOf(data, id) {
    const h = data.habits.find(x => x.id === id), g = data.gym || {};
    if (!h || h.archived) return null;
    const same = x => norm(x.name) === norm(h.name) || WORKOUT_NAME.test(x.name.trim()) && WORKOUT_NAME.test(h.name.trim());
    const c = data.habits.filter(x => x.id !== id && !x.archived && same(x)).sort((x, y) => (x.created || '').localeCompare(y.created || ''));
    return c.find(x => x.id === g.habitId) || c[0] || null;
  }
  // fold habit `from` into `to`: its ticks move over, history starts at the older one, `from` is deleted (tombstone)
  function mergeHabit(data, from, to, now = Date.now()) {
    const f = data.habits.find(h => h.id === from), t = data.habits.find(h => h.id === to);
    if (!f || !t || f === t) return false;
    remap(data, { [from]: to });
    if (f.created && f.created < t.created) { // the days before `to` existed keep the older habit's plan
      const k = addDays(t.created, -1);
      t.past = [...(f.past || []).filter(p => p.until < t.created), { until: t.created, freq: planAt(f, k).freq, archived: away(f, k) }, ...(t.past || [])];
      t.created = f.created;
    }
    t.updated = now;
    deleteHabit(data, from, now);
    changed(data);
    return true;
  }
  // per list: union by id, newer `updated` wins, deleted ids stay deleted
  function mergeGym(a, b, deleted = {}, habits = []) {
    const ga = a.gym || {}, gb = b.gym || {}, out = {};
    for (const k of GYM_LISTS) {
      const byId = new Map();
      for (const x of [...(ga[k] || []), ...(gb[k] || [])]) {
        if (deleted[x.id]) continue;
        const cur = byId.get(x.id);
        if (!cur || (x.updated || 0) > (cur.updated || 0)) byId.set(x.id, x);
      }
      out[k] = [...byId.values()].map(x => JSON.parse(JSON.stringify(x)));
    }
    const has = id => id && habits.some(h => h.id === id);
    const habitId = has(ga.habitId) ? ga.habitId : gb.habitId || ga.habitId;
    if (habitId) out.habitId = habitId;
    return out;
  }
  // remove + tombstone; a deleted exercise leaves the templates, past workouts keep their sets
  function deleteGym(data, list, id, now = Date.now()) {
    const g = gymOf(data);
    g[list] = g[list].filter(x => x.id !== id);
    // a deleted workout takes its unfinished draft with it (finished history stays)
    if (list === 'templates') g.workouts = g.workouts.filter(w => w.done || w.tpl !== id);
    if (list === 'exercises') for (const t of g.templates) {
      if (t.items.some(i => i.ex === id)) { t.items = t.items.filter(i => i.ex !== id); t.updated = now; }
    }
    (data.deleted = data.deleted || {})[id] = now;
  }

  // ---- training style: the user's own scale from strength to hypertrophy (Balanced = where most people train) ----
  const STYLES = [
    { label: 'Strength', reps: '4–8', rest: '5 min', sets: '3', restMin: 5, setsN: 3 },
    { label: '', reps: '5–9', rest: '4 min', sets: '3', restMin: 4, setsN: 3 },
    { label: 'Balanced', reps: '6–10', rest: '3 min', sets: '2', restMin: 3, setsN: 2 },
    { label: '', reps: '7–11', rest: '2–3 min', sets: '2', restMin: 2.5, setsN: 2 },
    { label: 'Hypertrophy', reps: '8–12', rest: '2–3 min', sets: '1–2', restMin: 2.5, setsN: 2 },
  ];
  const styleOf = data => STYLES[data.gym && Number.isInteger(data.gym.style) ? data.gym.style : 2];
  // per exercise in a workout: working sets 1–8, warm-ups 0–4; older items (no or bad numbers) = 3 / 0
  const count = (x, lo, hi, d) => (Number.isInteger(x) && x >= lo && x <= hi ? x : d);
  const planOf = i => ({ sets: count(i && i.sets, 1, 8, 3), warm: count(i && i.warm, 0, 4, 0) });

  // ---- split helper: proven splits, no AI. Library keys (exercises.js has names and pictures). ----
  // Each workout is a fixed order built on the user's rules (2026-11-28): the same muscle never twice in a row, big and small
  // muscles get time to rest (chest, back, chest, back…), biceps go before a chest lift and triceps after a back lift (triceps
  // help on most chest lifts). Entry = [library key, priority, multi-joint]. A shorter session keeps the lowest priorities
  // and leaves the order as it is. Easy-to-learn lifts from the user's own list: machines, cables and dumbbells first.
  const SPLIT_KEYS = {
    upper: [['machine-chest-press', 1, true], ['lat-pulldown', 1, true], ['triceps-pushdown', 6, false], ['preacher-curl', 5, false],
      ['incline-dumbbell-press', 3, true], ['lateral-raise', 4, false], ['seated-cable-row', 2, true], ['reverse-pec-deck', 7, false]],
    lower: [['hack-squat', 1, true], ['romanian-deadlift', 1, true], ['leg-press', 2, true], ['leg-curl', 2, false],
      ['leg-extension', 3, false], ['calf-raise', 4, false], ['hip-thrust', 5, true], ['hip-adduction', 6, false]],
    push: [['machine-chest-press', 1, true], ['dumbbell-shoulder-press', 2, true], ['incline-dumbbell-press', 1, true], ['lateral-raise', 3, false],
      ['pec-deck', 4, false], ['triceps-pushdown', 3, false], ['overhead-triceps-extension', 5, false], ['dips', 6, true]],
    pull: [['lat-pulldown', 1, true], ['seated-cable-row', 1, true], ['reverse-pec-deck', 3, false], ['preacher-curl', 2, false],
      ['one-arm-dumbbell-row', 4, true], ['bayesian-curl', 5, false], ['shrug', 6, false], ['reverse-curl', 7, false]],
    legs: [['hack-squat', 1, true], ['romanian-deadlift', 1, true], ['leg-press', 2, true], ['leg-curl', 2, false],
      ['leg-extension', 3, false], ['calf-raise', 4, false], ['hip-thrust', 5, true], ['cable-crunch', 6, false]],
    full: [['leg-press', 1, true], ['machine-chest-press', 1, true], ['lat-pulldown', 1, true], ['romanian-deadlift', 2, true],
      ['dumbbell-shoulder-press', 3, true], ['seated-cable-row', 3, true], ['triceps-pushdown', 4, false], ['preacher-curl', 5, false]],
    fullb: [['hack-squat', 1, true], ['incline-dumbbell-press', 1, true], ['one-arm-dumbbell-row', 1, true], ['leg-curl', 2, false],
      ['lateral-raise', 3, false], ['wide-grip-cable-row', 3, true], ['triceps-pushdown', 4, false], ['bayesian-curl', 5, false]],
    anterior: [['hack-squat', 1, true], ['machine-chest-press', 1, true], ['leg-press', 3, true], ['dumbbell-shoulder-press', 2, true],
      ['leg-extension', 4, false], ['incline-dumbbell-press', 2, true], ['lateral-raise', 5, false], ['preacher-curl', 6, false]],
    posterior: [['romanian-deadlift', 1, true], ['lat-pulldown', 1, true], ['leg-curl', 2, false], ['seated-cable-row', 2, true],
      ['hip-thrust', 3, true], ['reverse-pec-deck', 4, false], ['triceps-pushdown', 5, false], ['calf-raise', 6, false]],
    chestback: [['machine-chest-press', 1, true], ['lat-pulldown', 1, true], ['incline-dumbbell-press', 2, true], ['seated-cable-row', 2, true],
      ['pec-deck', 3, false], ['wide-grip-cable-row', 3, true], ['dips', 5, true], ['straight-arm-pulldown', 4, false]],
    shoulderarms: [['dumbbell-shoulder-press', 1, true], ['preacher-curl', 2, false], ['triceps-pushdown', 2, false], ['lateral-raise', 1, false],
      ['bayesian-curl', 4, false], ['overhead-triceps-extension', 4, false], ['reverse-pec-deck', 3, false], ['reverse-curl', 6, false]],
  };
  // n exercises of a workout: the n lowest priorities, kept in the workout's order
  const pickExercises = (seq, n) => seq.map((e, i) => [e, i]).sort((a, b) => a[0][1] - b[0][1] || a[1] - b[1]).slice(0, n).sort((a, b) => a[1] - b[1]).map(x => x[0]);
  // split types to pick from; each lists the workout order for the times a week it supports
  const FB = ['Full body A', 'Full body B'], UL = ['Upper', 'Lower'], PPL = ['Push', 'Pull', 'Legs'], AP = ['Anterior', 'Posterior'], ARN = ['Chest & back', 'Shoulders & arms', 'Legs'];
  const SPLIT_TYPES = {
    fb: { name: 'Full body', seq: { 2: FB, 3: [...FB, FB[0]] }, spaced: true }, // spaced: a day off between every two sessions
    ul: { name: 'Upper / Lower', seq: { 2: UL, 4: [...UL, ...UL] } },
    ppl: { name: 'Push / Pull / Legs', seq: { 3: PPL, 6: [...PPL, ...PPL] } },
    ulppl: { name: 'Upper / Lower + PPL', seq: { 5: [...UL, ...PPL] } },
    ap: { name: 'Anterior / Posterior', seq: { 2: AP, 4: [...AP, ...AP] } },
    arnold: { name: 'Arnold split', seq: { 3: ARN, 6: [...ARN, ...ARN] } },
  };
  const DEFAULT_TYPE = { 2: 'fb', 3: 'ppl', 4: 'ul', 5: 'ulppl', 6: 'ppl' };
  // what the helper offers for each number of sessions a week (at most 3, the usual pick first), with a one-line "about"
  const SPLIT_OPTIONS = { 2: ['fb', 'ul', 'ap'], 3: ['fb', 'ppl', 'arnold'], 4: ['ul', 'ap'], 5: ['ulppl'], 6: ['ppl', 'arnold'] };
  // honest session times (the user: most splits take 60–90 min, full body closer to 2 h); `about` is shown under Details
  Object.assign(SPLIT_TYPES.fb, { time: '90–120 min', about: 'The whole body every session. Great for beginners: every muscle is trained twice or more a week.' });
  Object.assign(SPLIT_TYPES.ul, { time: '60–90 min', about: 'Upper: chest, back, shoulders, arms. Lower: legs, glutes, calves. Each half twice a week.' });
  Object.assign(SPLIT_TYPES.ppl, { time: '60–90 min', about: 'Push: chest, shoulders, triceps. Pull: back, biceps, rear shoulders. Legs: quads, hamstrings, glutes, calves.' });
  Object.assign(SPLIT_TYPES.ulppl, { time: '60–90 min', about: 'Upper and lower first, then push, pull and legs. Every muscle twice a week.' });
  Object.assign(SPLIT_TYPES.ap, { time: '60–90 min', about: 'Front: quads, chest, shoulders, biceps. Back: hamstrings, glutes, back, triceps, calves.' });
  Object.assign(SPLIT_TYPES.arnold, { time: '75–90 min', about: 'Chest and back together, shoulders and arms together, then legs.' });
  // "Leave it to OLYX" for the session length: the middle of the usual time for that split
  const SESSION_MIN = { fb: 105, arnold: 82 };
  const sessionMinutes = type => SESSION_MIN[type] || 75;
  const SPLIT_TYPE = { 'Full body A': 'full', 'Full body B': 'fullb', Push: 'push', Pull: 'pull', Legs: 'legs', Upper: 'upper', Lower: 'lower',
    Anterior: 'anterior', Posterior: 'posterior', 'Chest & back': 'chestback', 'Shoulders & arms': 'shoulderarms' };
  const PREF_DAYS = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 3, 4], 6: [0, 1, 2, 3, 4, 5] };
  // the helper decides sets and warm-ups (the user's rule: compound lifts get more warm-ups than isolation)
  // sets / warm may be a range [lo, hi] (the user's "2–3"): multi-joint lifts get the top, the rest the bottom
  const planFor = (style, multi, setsIn, warmIn) => {
    const pick = x => (Array.isArray(x) ? x[multi ? 1 : 0] : x), sets = pick(setsIn), warm = pick(warmIn);
    const p = helperPlan(style, multi);
    return { sets: count(sets, 1, 8, p.sets), warm: count(warm, 0, 4, sets === undefined ? p.warm : multi ? 2 : 1) };
  };
  function helperPlan(style, compound) {
    if (style <= 1) return compound ? { sets: 3, warm: 3 } : { sets: 2, warm: 1 }; // strength
    return compound ? { sets: 2, warm: 2 } : { sets: 2, warm: 1 };                // balanced / hypertrophy (1–2 working)
  }
  // training days: only free days (rest days are never used), and at least one day off between two sessions of the same
  // workout, also from Sunday to next Monday (the user's rule). allSpaced: every session needs a day off before the next
  // one (full body). Among the valid weeks the one closest to the preferred days wins. [] = no valid week.
  function pickDays(perWeek, daysOff, pref = PREF_DAYS[perWeek], seq = null, allSpaced = false) {
    const free = [0, 1, 2, 3, 4, 5, 6].filter(d => !daysOff.includes(d));
    if (!pref || free.length < perWeek) return [];
    const spaced = ds => ds.every((d, i) => (i ? d - ds[i - 1] : d + 7 - ds[ds.length - 1]) >= 2); // incl. the week wrap
    const ok = ds => (allSpaced ? spaced(ds) : !seq || [...new Set(seq)].every(n => spaced(ds.filter((_, i) => seq[i] === n))));
    let best = null, bestCost = Infinity;
    const walk = (from, ds) => {
      if (ds.length === perWeek) {
        const cost = ds.reduce((c, d, i) => c + Math.abs(d - pref[i]), 0);
        if (cost < bestCost && ok(ds)) { best = [...ds]; bestCost = cost; }
        return;
      }
      for (let i = from; i < free.length; i++) walk(i + 1, [...ds, free[i]]);
    };
    walk(0, []);
    return best || [];
  }
  // → [{ name, days, style, items: [{ lib, sets, warm }] }]; exercise count from session length and the style's sets × rest.
  // own = the user picks the exercises: empty workouts, no style (My week then asks sets / warm-ups per exercise)
  // sets / warm: the user's choice in the helper (warm 'auto' or missing = 2 on multi-joint lifts, 1 on the rest); without
  // them the training style decides (helperPlan)
  function suggestSplit({ type, perWeek, daysOff = [], minutes, style = 2, own = false, sets, warm }) {
    const T = SPLIT_TYPES[type || DEFAULT_TYPE[perWeek]], seq = T && T.seq[perWeek];
    const days = seq ? pickDays(perWeek, daysOff, (T.days && T.days[perWeek]) || PREF_DAYS[perWeek], seq, T.spaced) : [];
    if (days.length !== perWeek || !seq) return [];
    if (own) {
      const out = [];
      seq.forEach((name, i) => { let t = out.find(x => x.name === name); if (!t) out.push(t = { name, days: [], items: [] }); t.days.push(days[i]); });
      return out;
    }
    const st = STYLES[style] || STYLES[2], setsN = count(Array.isArray(sets) ? Math.round((sets[0] + sets[1]) / 2) : sets, 1, 8, st.setsN), per = 2 + setsN * (st.restMin + 1);
    const n = Math.max(3, Math.min(8, Math.floor((minutes - 5) / per))), out = [];
    seq.forEach((name, i) => {
      let t = out.find(x => x.name === name);
      if (!t) {
        t = { name, days: [], style, items: pickExercises(SPLIT_KEYS[SPLIT_TYPE[name]], n).map(([lib, , multi]) => ({ lib, ...planFor(style, multi, sets, warm) })) };
        out.push(t);
      }
      t.days.push(days[i]);
    });
    return out;
  }
  // replace the split; exercises by library key (names via nameOf), link the Workout habit, keep the chosen style
  function applySplit(data, split, today, now = Date.now(), nameOf = k => k) {
    const g = gymOf(data);
    for (const t of [...g.templates]) deleteGym(data, 'templates', t.id, now);
    for (const t of split) {
      const tpl = { id: newId(), name: t.name, days: [...t.days], updated: now,
        items: t.items.map(i => ({ ex: ensureExercise(data, nameOf(i.lib), now, i.lib), ...planOf(i) })) };
      if (Number.isInteger(t.style)) tpl.style = t.style; // helper workouts keep their style (the hint line)
      g.templates.push(tpl);
    }
    if (Number.isInteger(split.style)) g.style = split.style;
    return { habit: linkWorkoutHabit(data, today, now) };
  }
  // exercise id: library key first, then name (any case); a new name creates the exercise
  function ensureExercise(data, name, now = Date.now(), lib) {
    const g = gymOf(data), n = name.trim();
    let e = (lib && g.exercises.find(x => x.lib === lib)) || g.exercises.find(x => x.name.toLowerCase() === n.toLowerCase());
    if (!e) { e = { id: newId(), name: n, updated: now }; if (lib) e.lib = lib; g.exercises.push(e); }
    else if (lib && !e.lib) { e.lib = lib; e.updated = now; }
    return e.id;
  }
  // my week: one workout per day. '' = rest day; an existing name is assigned (shared exercises);
  // a workout used only on this day is renamed; otherwise a new one copies this day's exercises
  function setDayWorkout(data, day, name, now = Date.now()) {
    const g = gymOf(data), n = (name || '').trim();
    const cur = g.templates.find(t => t.days.includes(day));
    const off = t => { if (t.days.includes(day)) { t.days = t.days.filter(x => x !== day); t.updated = now; } };
    let tpl = null;
    if (!n) g.templates.forEach(off);
    else if ((tpl = g.templates.find(t => t.name.trim().toLowerCase() === n.toLowerCase()))) {
      g.templates.filter(t => t !== tpl).forEach(off);
      if (!tpl.days.includes(day)) { tpl.days = [...tpl.days, day].sort((x, y) => x - y); tpl.updated = now; }
    } else if (cur && cur.days.length === 1) { tpl = cur; tpl.name = n; tpl.updated = now; }
    else {
      if (cur) off(cur);
      tpl = { id: newId(), name: n, days: [day], items: cur ? cur.items.map(i => ({ ex: i.ex, ...planOf(i) })) : [], updated: now };
      g.templates.push(tpl);
    }
    linkWorkoutHabit(data, dayKey(new Date(now)), now); // a new Workout habit starts today
    return tpl;
  }
  // link the Workout habit (linked one → one named "Workout" → new) and give it the days of the whole split.
  // With no planned days it only links an existing habit and leaves its days alone; returns the habit or null.
  // the linked Workout habit if it's live, else a live one named like a workout (relinked); null = none
  const WORKOUT_NAME = /^(workout|workouts|gym|training|trénink|trenink|posilovna|cvičení|cviceni)$/i;
  function workoutHabit(data) {
    const g = gymOf(data), live = h => h && !h.archived;
    let habit = data.habits.find(h => h.id === g.habitId);
    if (!live(habit)) habit = data.habits.find(h => live(h) && WORKOUT_NAME.test(h.name.trim()));
    if (habit) g.habitId = habit.id;
    return habit || null;
  }
  function linkWorkoutHabit(data, today, now = Date.now()) {
    const g = gymOf(data);
    const days = [...new Set(g.templates.flatMap(t => t.days))].sort((x, y) => x - y);
    let habit = workoutHabit(data);
    if (!habit && !days.length) return null;
    if (!habit) {
      habit = { id: newId(), name: 'Workout', note: '', type: 'check', freq: { kind: 'daily' }, created: today, archived: false };
      data.habits.push(habit);
    }
    if (days.length) { changePlan(habit, { freq: days.length === 7 ? { kind: 'daily' } : { kind: 'days', days } }, today); habit.updated = now; }
    g.habitId = habit.id;
    return habit;
  }

  // ---- workouts: one unfinished draft at a time; sets prefilled from the last time ----
  const finishedWorkouts = (g, excludeId) => g.workouts.filter(w => w.done && w.id !== excludeId);
  const newestFirst = (x, y) => (x.day === y.day ? (y.updated || 0) - (x.updated || 0) : x.day < y.day ? 1 : -1);
  const doneKgs = sets => sets.filter(s => s.done && !s.warm && typeof s.kg === 'number').map(s => s.kg); // warm-ups never count
  function todayTemplate(data, day) {
    return gymOf(data).templates.find(t => t.days.includes(dow(day))) || null;
  }
  // the done sets of this exercise in the most recent finished workout (other than excludeId)
  function lastSets(data, exId, excludeId) {
    const w = finishedWorkouts(gymOf(data), excludeId).filter(x => x.items.some(i => i.ex === exId)).sort(newestFirst)[0];
    if (!w) return null;
    return w.items.find(i => i.ex === exId).sets.filter(s => s.done).map(s => {
      const o = typeof s.kg === 'number' ? { kg: s.kg, reps: s.reps } : { reps: s.reps };
      if (s.warm) o.warm = true;
      return o;
    });
  }
  // the n-th row (0-based) of a kind, prefilled from last time's n-th row of that kind; reps 0 = not filled in
  function prefillRow(data, exId, warm, n, excludeId) {
    const last = (lastSets(data, exId, excludeId) || []).filter(s => !!s.warm === warm)[n];
    const row = last ? { ...last, done: false } : { reps: 0, done: false };
    if (warm) row.warm = true;
    return row;
  }
  // a new warm-up row is left empty: the user fills in weight and reps (2026-12-06: no automatic warm-up numbers)
  const warmRow = () => ({ reps: 0, done: false, warm: true });
  // a workout exercise starts with one working set; its plan says how many set / warm-up chips it gets.
  // Added mid-workout (no template): 2 sets, 1 warm-up (the user's default for own exercises).
  const workoutItem = (data, exId, plan = { sets: 2, warm: 1 }) => ({ ex: exId, plan, sets: [prefillRow(data, exId, false, 0)] });
  // a chip: give exercise idx n rows of a kind (warm-ups on top, at least 1 working set). Removes only undone rows, from the end.
  // compact workout row (the user's design): one line "sets × reps × kg" stands for the main working sets; Details holds the
  // warm-ups and the sets left of the plan (plan 3, main 2 × 8 × 60 → 1 more set in Details; 3 × 8 × 60 → none).
  // it.n = how many working sets the main line stands for. Rows beyond it are kept (done ones always).
  function setMain(data, w, idx, change = {}, now = Date.now()) {
    const it = w.items[idx];
    if (!it) return;
    const plan = it.plan ? planOf(it.plan) : { sets: 3, warm: 0 };
    const warm = it.sets.filter(s => s.warm), work = it.sets.filter(s => !s.warm), first = work[0] || { reps: 0 };
    const n = count(change.n, 1, 12, it.n || plan.sets);
    const reps = 'reps' in change ? change.reps : first.reps || 0;
    const kg = 'kg' in change ? change.kg : first.kg; // null = no weight
    const done = 'done' in change ? change.done : !!(it.n && first.done);
    const main = () => { const r = { reps, done }; if (typeof kg === 'number') r.kg = kg; return r; };
    const extras = work.slice(it.n || 1), want = Math.max(0, plan.sets - n);
    while (extras.length < want) extras.push(prefillRow(data, it.ex, false, n + extras.length, w.id));
    while (extras.length > want && !extras[extras.length - 1].done) extras.pop();
    it.sets = [...warm, ...Array.from({ length: n }, main), ...extras];
    it.n = n;
    w.updated = now;
  }
  function setRowCount(data, w, idx, warm, n, now = Date.now()) {
    const it = w.items[idx];
    if (!it) return;
    const rows = it.sets.filter(s => !!s.warm === warm), other = it.sets.filter(s => !!s.warm !== warm);
    n = Math.max(warm ? 0 : 1, n);
    while (rows.length < n) rows.push(warm ? warmRow(data, it, rows.length, w.id) : prefillRow(data, it.ex, false, rows.length, w.id));
    while (rows.length > n && !rows[rows.length - 1].done) rows.pop();
    it.sets = warm ? [...rows, ...other] : [...other, ...rows];
    w.updated = now;
  }
  function startWorkout(data, day, tplId, now = Date.now()) {
    const g = gymOf(data), draft = g.workouts.find(w => !w.done);
    if (draft) return draft;
    const tpl = g.templates.find(t => t.id === tplId);
    const w = { id: newId(), day, items: tpl ? tpl.items.map(i => workoutItem(data, i.ex, planOf(i))) : [], done: false, updated: now };
    if (tpl) w.tpl = tpl.id;
    g.workouts.push(w);
    return w;
  }
  function bestKg(data, exId, excludeId) {
    let best = null;
    for (const w of finishedWorkouts(gymOf(data), excludeId)) for (const i of w.items) {
      if (i.ex === exId) for (const kg of doneKgs(i.sets)) if (best === null || kg > best) best = kg;
    }
    return best;
  }
  // records = beat a previous best (the very first time is not a record); ticks the linked habit on that day
  function finishWorkout(data, id, now = Date.now()) {
    const g = gymOf(data), w = g.workouts.find(x => x.id === id);
    if (!w) return { records: [] };
    const records = [];
    for (const i of w.items) {
      const kgs = doneKgs(i.sets), prev = bestKg(data, i.ex, id);
      if (kgs.length && prev !== null && Math.max(...kgs) > prev && !records.some(r => r.ex === i.ex)) records.push({ ex: i.ex, kg: Math.max(...kgs) });
    }
    w.done = true;
    w.updated = now;
    const wh = workoutHabit(data);
    if (wh && !isDone(data, wh.id, w.day)) toggle(data, wh.id, w.day, now);
    return { records };
  }
  // heaviest done kg per finished workout, oldest first (bodyweight-only workouts are skipped)
  function exerciseHistory(data, exId) {
    return finishedWorkouts(gymOf(data))
      .map(w => { const kgs = doneKgs(w.items.filter(i => i.ex === exId).flatMap(i => i.sets)); return kgs.length ? { day: w.day, kg: Math.max(...kgs) } : null; })
      .filter(Boolean).sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : 0));
  }

  // ---- schedule ----
  // freq: { kind: 'daily' } | { kind: 'days', days: [0..6] } (0 = Monday) | { kind: 'weekly', times: 1..7 }
  const dow = key => (parse(key).getUTCDay() + 6) % 7;
  // A new plan (other days, archived or back) counts from the day it changed; the days before keep theirs (2026-12-23).
  // h.past = [{ until, freq, archived }], oldest first: the plan of the days before `until`. Older app versions ignore it.
  const planAt = (h, key) => (h.past && h.past.find(p => key < p.until)) || h;
  const planState = x => ({ freq: x.freq, archived: !!x.archived });
  const samePlan = (x, y) => JSON.stringify(planState(x)) === JSON.stringify(planState(y));
  function changePlan(h, to, today) { // to = { freq } and / or { archived }; call it before touching h.updated
    const old = planState(h), past = [...(h.past || [])], end = () => past[past.length - 1];
    Object.assign(h, to);
    if (samePlan(h, old)) return;
    // archived before v82: the day isn't written down, the habit's last edit is
    if (old.archived && !past.length && h.updated) past.push({ until: dayKey(new Date(h.updated)), freq: old.freq, archived: false });
    if (h.created < today && !(end() && end().until >= today)) past.push({ until: today, ...old });
    else if (end() && samePlan(end(), h)) past.pop(); // changed back on the same day
    if (past.length) h.past = past; else delete h.past;
  }
  // an archived stretch counts like paused days (archived before v82 = no stretch known: judged as before)
  const away = (h, key) => { const p = planAt(h, key); return !!p.archived && (p !== h || !!h.past); };
  function isScheduled(habit, key) {
    const f = planAt(habit, key).freq;
    return f.kind === 'daily' || (f.kind === 'days' && f.days.includes(dow(key)));
  }

  // eligible = habit exists that day (not archived then) and day is not paused; counts = eligible and scheduled (daily / days habits)
  const eligible = (data, habit, key) => key >= habit.created && !isPaused(data, key) && !away(habit, key);
  const counts = (data, habit, key) => eligible(data, habit, key) && isScheduled(habit, key);

  function weekCount(data, habit, key) {
    const start = weekStart(key);
    let n = 0;
    for (let i = 0; i < 7; i++) if (isDone(data, habit.id, addDays(start, i))) n++;
    return n;
  }

  // due = belongs in that day's score. Done on an unscheduled day = bonus, not due.
  function isDue(data, habit, key) {
    const f = planAt(habit, key).freq;
    if (f.kind !== 'weekly') return isScheduled(habit, key);
    return isDone(data, habit.id, key) || weekCount(data, habit, key) < f.times;
  }

  function dayScore(data, key) {
    const hs = data.habits.filter(h => !planAt(h, key).archived && h.created <= key && isDue(data, h, key));
    return { done: hs.filter(h => isDone(data, h.id, key)).length, total: hs.length };
  }

  // perfect day = not paused, something was due, and all of it was done
  function isPerfect(data, key) {
    if (isPaused(data, key)) return false;
    const s = dayScore(data, key);
    return s.total > 0 && s.done === s.total;
  }
  // For the perfect-day streak: 0 = doesn't count that day, 1 = done on time, 2 = missed. An X× a week habit counts
  // on the days it was ticked on time, and is missed on the last day of a week that ended short of its target
  // (on-time ticks only), so the days before the target is met never look missed.
  // After a change mid-week, the days before it only count as possible if they were ticked.
  function dayStatus(data, h, key, ticked, from) {
    const p = planAt(h, key), on = k => ticked(data, h.id, k);
    if (p.freq.kind !== 'weekly') return isScheduled(h, key) ? (on(key) ? 1 : 2) : 0;
    if (dow(key) === 6) {
      const w = weekStart(key);
      let n = 0, can = 0;
      for (let i = 0; i < 7; i++) { const k = addDays(w, i), d = on(k); if (k >= from && !isPaused(data, k) && (d || planAt(h, k) === p)) can++; if (d) n++; }
      if (n < Math.min(p.freq.times, can)) return 2;
    }
    return on(key) ? 1 : 0;
  }
  const streakStatus = (data, h, key) => dayStatus(data, h, key, onTime, addedOf(h));
  // perfect for the streak: everything due was ticked on time. Habits count from the day they were really added.
  function onTimeScore(data, key) {
    let done = 0, total = 0;
    for (const h of data.habits) {
      if (planAt(h, key).archived || addedOf(h) > key) continue;
      const v = streakStatus(data, h, key);
      if (v) { total++; if (v === 1) done++; }
    }
    return { done, total };
  }
  const missedHabits = (data, key) => data.habits.filter(h => !planAt(h, key).archived && addedOf(h) <= key && streakStatus(data, h, key) === 2);
  // a pause set after its day ended counts for %, not for the perfect-day streak (like a late tick): no free save
  function pausedOnTime(data, key) {
    if (!isPaused(data, key)) return false;
    const t = key >= LATE_FROM && (data.stamps || {})[`${key}|pause`];
    return !t || t < dayEnd(key);
  }
  function perfectOnTime(data, key) {
    if (pausedOnTime(data, key)) return false;
    const s = onTimeScore(data, key);
    return s.total > 0 && s.done === s.total;
  }
  // Perfect days in a row. Paused days and days with nothing due are skipped; an unfinished today doesn't break it.
  function perfectStreak(data, today) { // saved days are skipped like pauses
    const c = memoOf(data), first = firstDay(data), saved = new Set(stateOf(c, data, today).saved);
    let n = 0;
    for (let k = today; first && k >= first; k = addDays(k, -1)) {
      const v = c.kind(k);
      if (!v || saved.has(k)) continue;
      if (v === 1) n++;
      else if (k !== today) break;
    }
    return n;
  }

  // ---- saves (2026-12-20). Derived from history: data.saves only keeps { missedDay: activation time }, so two devices
  // merge by union. You start with 1 and earn 1 every 14 perfect days in a row (max 2). A single missed day is offered
  // for 3 days after it (2 missed days in a row can't be saved); once activated, 3 perfect on-time days save it, a miss
  // loses the save.
  const SAVE = { start: 1, every: 14, max: 2, days: 3 };
  const firstDay = data => data.habits.reduce((m, h) => (!m || h.created < m ? h.created : m), null);
  // Per day for the streak: 0 = skipped (paused or nothing due), 1 = perfect on time, 2 = not. Memoised per data object
  // until it changes (change counter + the habits, which the app edits in place), because saveState replays every day
  // since LATE_FROM. Iterating all stamps for a fingerprint was too slow (~6 ms for 2 years on the PC).
  const memo = new WeakMap();
  function memoOf(data) {
    const fp = (ver.get(data) || 0) + '|' + JSON.stringify(data.saves || 0) + '|'
      + data.habits.map(h => [h.id, h.created, h.added, h.archived, JSON.stringify([h.freq, h.past])].join(':')).join();
    let c = memo.get(data);
    if (c && c.fp === fp) return c;
    const kinds = new Map(), keys = [LATE_FROM];
    c = { fp, states: new Map(), plain: null,
      keysTo: today => { while (keys[keys.length - 1] < today) keys.push(addDays(keys[keys.length - 1], 1)); return keys; },
      kind: k => {
      let v = kinds.get(k);
      if (v === undefined) { const sc = pausedOnTime(data, k) ? null : onTimeScore(data, k); v = !sc || !sc.total ? 0 : sc.done === sc.total ? 1 : 2; kinds.set(k, v); }
      return v;
    } };
    memo.set(data, c);
    return c;
  }
  function plainRun(c, data, end) { // perfect days in a row up to `end`, the streak someone brings in on LATE_FROM
    const first = firstDay(data);
    let n = 0;
    for (let k = end; first && k >= first; k = addDays(k, -1)) {
      const v = c.kind(k);
      if (v === 2) break;
      if (v === 1) n++;
    }
    return n;
  }
  const saveState = (data, today) => stateOf(memoOf(data), data, today); // read-only result, shared until data changes
  function stateOf(c, data, today) {
    if (c.states.has(today)) return c.states.get(today);
    const act = data.saves || {}, out = { have: SAVE.start, saved: [], pending: null, offer: null, events: [] };
    if (c.plain === null) c.plain = plainRun(c, data, addDays(LATE_FROM, -1));
    let run = c.plain, gap = null, open = false; // open = no perfect day since the gap
    const earn = (from, to, k) => {
      for (let n = from + 1; n <= to; n++) if (n % SAVE.every === 0 && out.have < SAVE.max) { out.have++; out.events.push({ kind: 'earned', day: k }); }
    };
    const start = () => { // all of the gap's days activated and enough saves left: the rescue starts
      if (!gap || !gap.days.every(d => act[d]) || out.have < gap.days.length) return;
      out.have -= gap.days.length;
      out.pending = { days: gap.days, progress: 0, streak: gap.streak };
      gap = null;
    };
    const keys = c.keysTo(today);
    for (let i = 0; i < keys.length && keys[i] <= today; i++) {
      const k = keys[i], v = c.kind(k);
      if (!v) continue;
      const perfect = v === 1;
      if (k === today && !perfect) break; // today is still open
      if (perfect) {
        if (open) { open = false; start(); }
        const p = out.pending;
        if (!p) { run++; earn(run - 1, run, k); }
        else if (++p.progress === SAVE.days) {
          out.saved.push(...p.days);
          out.events.push({ kind: 'saved', day: k });
          run = p.streak + p.progress;
          earn(p.streak, run, k);
          out.pending = null;
        }
      } else if (out.pending) { out.events.push({ kind: 'lost', day: k }); out.pending = null; run = 0; }
      else if (open && gap.days.every(d => act[d] && act[d] < dayEnd(k)) && out.have >= gap.days.length) { // activated before k ended: the rescue was running
        out.have -= gap.days.length; out.events.push({ kind: 'lost', day: k }); gap = null; open = false; run = 0;
      } else if (open) { gap = null; open = false; } // a second missed day in a row: the streak can't be saved
      else if (run > 0) { gap = { days: [k], streak: run }; open = true; run = 0; }
    }
    if (open) start(); // activated right after the missed day: day 0 of 3
    if (!out.pending && gap && !gap.days.every(d => act[d]) && out.have >= gap.days.length && today <= addDays(gap.days[gap.days.length - 1], SAVE.days))
      out.offer = { days: gap.days, streak: gap.streak };
    c.states.set(today, out);
    return out;
  }
  function useSave(data, day, now = Date.now()) { (data.saves = data.saves || {})[day] = now; changed(data); }

  // Met (true) / missed (false) units since creation, oldest first: scheduled days for daily/days habits,
  // weeks for weekly ones (required = min(times, non-paused days that week)). The current day/week is left
  // out while it can still be met, so an unfinished today never breaks a streak.
  function outcomes(data, habit, today) {
    const out = [];
    if (habit.freq.kind !== 'weekly') {
      for (let k = habit.created; k <= today; k = addDays(k, 1)) { // days from when it was X× a week: each tick, and weeks that ended short
        const v = eligible(data, habit, k) ? dayStatus(data, habit, k, isDone, habit.created) : 0;
        if (v === 1 || (v && k !== today)) out.push(v === 1);
      }
      return out;
    }
    const cur = weekStart(today);
    for (let w = weekStart(habit.created); w <= cur; w = addDays(w, 7)) {
      const last = w === cur ? today : addDays(w, 6), p = planAt(habit, last); // the plan the week ended with
      let possible = 0, done = 0, fixed = 0;
      for (let i = 0; i < 7; i++) {
        const k = addDays(w, i);
        if (!eligible(data, habit, k)) continue;
        const d = isDone(data, habit.id, k);
        if (d) done++;
        if (d || planAt(habit, k) === p) possible++;
        if (isScheduled(habit, k)) fixed++;
      }
      // a week from when it had fixed days: all of them, or today's target if that's less
      const required = away(habit, last) ? 0 : p.freq.kind === 'weekly' ? Math.min(p.freq.times, possible) : Math.min(habit.freq.times, fixed);
      if (!required) continue;
      if (done >= required) out.push(true);
      else if (w !== cur) out.push(false);
    }
    return out;
  }
  function streak(data, habit, today) {
    const o = outcomes(data, habit, today);
    let n = 0;
    while (n < o.length && o[o.length - 1 - n]) n++;
    return n;
  }
  function bestStreak(data, habit, today) {
    let best = 0, run = 0;
    for (const met of outcomes(data, habit, today)) { run = met ? run + 1 : 0; best = Math.max(best, run); }
    return best;
  }

  // % done between two days (inclusive). Today only counts once it's done.
  function percentBetween(data, habit, from, to, today) {
    let expected = 0, done = 0; // expected in sevenths of a tick: an X× a week habit expects X/7 a day
    for (let k = from; k <= to; k = addDays(k, 1)) {
      const f = planAt(habit, k).freq, weekly = f.kind === 'weekly';
      if (!(weekly ? eligible : counts)(data, habit, k)) continue;
      const d = isDone(data, habit.id, k);
      if (k === today && !d) continue; // today not over yet
      expected += weekly ? f.times : 7;
      if (d) done++;
    }
    return expected ? Math.min(100, Math.round(done * 700 / expected)) : null;
  }
  const percent = (data, habit, today, days) => percentBetween(data, habit, addDays(today, -(days - 1)), today, today);

  // Calendar month ('YYYY-MM') summary up to today; null for a future month.
  function monthStats(data, ym, today) {
    const first = `${ym}-01`;
    if (first > today) return null;
    const [y, m] = ym.split('-').map(Number);
    const end = fmt(new Date(Date.UTC(y, m, 0)));
    const last = end < today ? end : today;
    let days = 0, perfect = 0, run = 0, bestRun = 0, checkins = 0, planned = 0, done = 0;
    for (let k = first; k <= last; k = addDays(k, 1)) {
      days++;
      checkins += (data.log[k] || []).length;
      if (isPaused(data, k)) continue;
      const s = dayScore(data, k);
      planned += s.total; done += s.done;
      if (s.total && s.done === s.total) { perfect++; bestRun = Math.max(bestRun, ++run); }
      else if (s.total && k !== today) run = 0;
    }
    const ranked = data.habits.filter(h => !h.archived && h.created <= last)
      .map(h => ({ id: h.id, name: h.name, pct: percentBetween(data, h, h.created > first ? h.created : first, last, today) }))
      .filter(x => x.pct !== null).sort((a, b) => b.pct - a.pct);
    const worst = ranked.length > 1 && ranked[ranked.length - 1].pct < ranked[0].pct ? ranked[ranked.length - 1] : null;
    return { ym, days, perfect, bestRun, checkins, completion: planned ? Math.round(done / planned * 100) : null, best: ranked[0] || null, worst };
  }

  // What one habit looked like on one day — drives the stats grid.
  function cellStatus(data, habit, key, today) {
    if (key < habit.created || key > today) return 'none';
    if (isPaused(data, key)) return 'paused';
    const d = isDone(data, habit.id, key);
    if (planAt(habit, key).freq.kind === 'weekly' && !away(habit, key)) return d ? 'done' : 'off';
    if (away(habit, key) || !isScheduled(habit, key)) return d ? 'bonus' : 'off';
    return d ? 'done' : key === today ? 'pending' : 'missed';
  }

  // Weekday (0 = Monday) missed most often in the last `days` — only when it clearly stands out:
  // ≥ 5 samples, missed ≥ 35 % of the time and ≥ 20 points worse than the habit's overall miss rate.
  function weakDay(data, habit, today, days = 90) {
    if (habit.freq.kind === 'weekly') return null;
    const n = Array(7).fill(0), miss = Array(7).fill(0);
    for (let i = 1; i <= days; i++) { // from yesterday back: today isn't over
      const k = addDays(today, -i);
      if (!counts(data, habit, k)) continue;
      n[dow(k)]++;
      if (!isDone(data, habit.id, k)) miss[dow(k)]++;
    }
    const total = n.reduce((a, b) => a + b, 0);
    const overall = total ? miss.reduce((a, b) => a + b, 0) / total : 0;
    let worst = null;
    for (let w = 0; w < 7; w++) {
      if (n[w] < 5) continue;
      const rate = miss[w] / n[w];
      if (rate >= 0.35 && rate >= overall + 0.2 && (!worst || rate > worst.rate)) worst = { day: w, rate };
    }
    return worst;
  }

  // ---- Health Connect (Android app): daily totals data.health[day] = { steps, sleep (minutes asleep), cal (active kcal),
  // water (ml), food (kcal eaten), protein (g), mind (mindful minutes), weight (kg), run / walk / yoga / active (workout
  // minutes; active = every workout but walks) }. Garmin, Samsung Health, Fitbit, Strava, MyFitnessPal and the rest arrive
  // through Health Connect. A habit ticks itself once the day reaches its goal, read from the name or note
  // ("10,000 a day", "8k", "7+ hours", "2 litres", "30 min"). Only a cell nobody touched yet: unticking by hand sticks.
  // Screen time (Android app, usage access): screen = minutes the phone was unlocked that day; bed = minutes after 18:00
  // of the last phone use that evening or night (until 06:00), 0 = none. Both are limits: the habit ticks once the day
  // is over and stayed at or under the goal ("Screen time under 2h", "No phone after 22:00", "No phone in bed").
  const HEALTH_FIELDS = ['steps', 'sleep', 'cal', 'water', 'food', 'protein', 'mind', 'weight', 'run', 'walk', 'yoga', 'active', 'screen', 'bed'];
  const LIMITS = new Set(['screen', 'bed']);
  // [kind = the data.health field, name test, default goal]; first match wins
  const HEALTH_HABITS = [
    ['bed', /\bno (phone|screens?|mobile)\b|\bphone[- ]free\b|\b(phone|screens?)\b.*\b(bed|night)\b/i, 300],
    ['screen', /\bscreen[- ]?time\b|\bless (phone|screen)|\bphone (under|below|max|less)/i, 120],
    ['steps', /\bsteps?\b/i, 10000], ['sleep', /\bsleep/i, 420], ['water', /\b(water|hydrat)/i, 2000],
    ['run', /\b(run|runs|running|jog|jogging)\b/i, 1], ['walk', /\bwalk/i, 20], ['yoga', /\b(yoga|pilates|stretch)/i, 10],
    ['mind', /\b(meditat|mindful|breath)/i, 5], ['active', /\b(workout|gym|training|lifting|exercise|weights|sport)\b/i, 20],
  ];
  // new habits for "add what this app can tick" (2026-12-13): kind -> [label, default, step, min, max, name]; the name reads
  // back through healthGoal to the same kind and goal (test.js checks it)
  const HEALTH_NEW = {
    steps: ['Steps', 10000, 1000, 1000, 30000, v => `${v.toLocaleString('en')} steps`],
    sleep: ['Sleep', 7, 0.5, 5, 10, v => `Sleep ${v}h`],
    run: ['Run', 20, 5, 5, 120, v => `Run ${v} min`],
    walk: ['Walk', 30, 5, 5, 120, v => `Walk ${v} min`],
    yoga: ['Yoga', 15, 5, 5, 90, v => `Yoga ${v} min`],
    active: ['Workout', 30, 5, 10, 180, v => `Workout ${v} min`],
    mind: ['Meditate', 10, 5, 5, 60, v => `Meditate ${v} min`],
    water: ['Water', 2, 0.5, 0.5, 5, v => `Drink ${v} l water`],
    screen: ['Screen time', 2, 0.5, 0.5, 6, v => `Screen time under ${v}h`],
  };
  const healthKind = h => (HEALTH_HABITS.find(([, re]) => re.test(h.name)) || [null])[0];
  function healthGoal(h) {
    const row = HEALTH_HABITS.find(([, re]) => re.test(h.name));
    if (!row) return null;
    const [kind, , def] = row, text = `${h.name} ${h.note || ''}`;
    const m = text.match(/(\d+(?:[.,]\d+)*)\s*(k(?![a-z]))?/i), num = m ? parseFloat(m[1].replace(',', '.')) : 0;
    let goal = def;
    if (kind === 'steps') {
      const n = !m ? 0 : m[2] ? num * 1000 : Number(m[1].replace(/[.,]/g, ''));
      if (n >= 100 && n <= 100000) goal = Math.round(n);
    } else if (kind === 'sleep') { if (num >= 3 && num <= 14) goal = Math.round(num * 60); }
    else if (kind === 'bed') { // bedtime: "after 22:00", "after 10pm", "after 10" (= 22:00); stored as minutes after 18:00
      const t = text.match(/\b(?:after|from|past|by)\s+(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?/i);
      if (t) {
        let hr = +t[1];
        if (/pm/i.test(t[3] || '') && hr < 12) hr += 12; else if (/am/i.test(t[3] || '') && hr === 12) hr = 0; else if (!t[3] && hr >= 6 && hr < 12) hr += 12;
        if (hr < 6) hr += 24;
        const m = (hr - 18) * 60 + (+t[2] || 0);
        if (m >= 0 && m <= 720) goal = m;
      }
    } else if (kind === 'screen') { // "2h", "1.5 hours", "90 min"
      const mins = /\d\s*(h|hours?|hrs?)\b/i.test(text) ? num * 60 : num;
      if (mins >= 10 && mins <= 720) goal = Math.round(mins);
    }
    else if (kind === 'water') { // litres, millilitres or glasses
      const ml = /glass|cup/i.test(text) ? num * 250 : num >= 100 ? num : num * 1000;
      if (ml >= 250 && ml <= 10000) goal = Math.round(ml);
    } else if (num >= 1 && num <= 300 && !/km|mile/i.test(text)) goal = Math.round(num); // minutes
    return { kind, goal };
  }
  // workouts -> minutes per calendar day of their start: run, walk, yoga (yoga / pilates / stretching), active (all but walks)
  function workoutsByDay(workouts) {
    const out = {}, kind = t => (/^running/.test(t) ? 'run' : t === 'walking' || t === 'hiking' ? 'walk' : /yoga|pilates|stretch|flexib/.test(t) ? 'yoga' : null);
    for (const x of workouts || []) {
      const min = x.duration > 0 ? x.duration / 60 : (Date.parse(x.endDate) - Date.parse(x.startDate)) / 60e3;
      if (!(min > 0)) continue;
      const d = out[healthDay(new Date(x.startDate))] = out[healthDay(new Date(x.startDate))] || {}, k = kind(x.workoutType || '');
      if (k) d[k] = (d[k] || 0) + min;
      if (k !== 'walk') d.active = (d.active || 0) + min;
    }
    return out;
  }
  // the calendar day of a moment (health apps count midnight to midnight; app days end at 04:00)
  const healthDay = ymd;
  // sleep sessions -> minutes asleep per day they ended (awake stages left out when the watch reports stages)
  function sleepByDay(samples) {
    const out = {};
    for (const x of samples || []) {
      const st = x.hasStageData && Array.isArray(x.stages) ? x.stages.filter(g => g.stage !== 'awake') : null;
      const min = st ? st.reduce((t, g) => t + (Date.parse(g.endDate) - Date.parse(g.startDate)) / 60e3, 0) : x.value;
      if (!(min > 0)) continue;
      const k = healthDay(new Date(x.endDate));
      out[k] = (out[k] || 0) + min;
    }
    return out;
  }
  // phone use (unlocked intervals { s, e } in ms, from the Android app) -> per calendar day { screen, bed }.
  // from = start of the data asked for. bed only for evenings whose night (18:00 to 06:00) is over and fully covered.
  function phoneByDay(intervals, from, now = Date.now()) {
    const out = {}, list = (intervals || []).filter(x => x.e > x.s);
    const day0 = new Date(from); day0.setHours(0, 0, 0, 0);
    for (let d = new Date(day0); d <= now; d.setDate(d.getDate() + 1)) {
      const k = healthDay(new Date(d.getTime() + 12 * 3600e3)), next = new Date(d); next.setDate(d.getDate() + 1);
      const clip = (a, b) => list.reduce((t, x) => t + Math.max(0, Math.min(x.e, b) - Math.max(x.s, a)), 0);
      const v = out[k] = { screen: Math.round(clip(d.getTime(), Math.min(next.getTime(), now)) / 60e3) };
      const ev = new Date(d); ev.setHours(18, 0, 0, 0);
      const morning = new Date(next); morning.setHours(6, 0, 0, 0);
      if (morning.getTime() <= now && ev.getTime() >= from) {
        const last = list.filter(x => x.e > ev.getTime() && x.s < morning.getTime()).reduce((m, x) => Math.max(m, Math.min(x.e, morning.getTime())), ev.getTime());
        v.bed = Math.round((last - ev.getTime()) / 60e3);
      }
    }
    return out;
  }
  function applyHealth(data, day, vals, now = Date.now()) {
    const cur = { ...((data.health || {})[day] || {}) };
    for (const f of HEALTH_FIELDS) if (typeof vals[f] === 'number' && isFinite(vals[f]) && vals[f] >= 0) cur[f] = f === 'weight' ? Math.round(vals[f] * 10) / 10 : Math.round(vals[f]);
    if (Object.keys(cur).length) (data.health = data.health || {})[day] = cur;
    const ticked = [];
    for (const h of data.habits) {
      const g = !h.archived && healthGoal(h);
      const met = g && (LIMITS.has(g.kind) ? cur[g.kind] != null && cur[g.kind] <= g.goal && day < healthDay(new Date(now)) : cur[g.kind] >= g.goal);
      if (!met || !eligible(data, h, day) || isDone(data, h.id, day) || (data.stamps || {})[`${day}|${h.id}`]) continue;
      toggle(data, h.id, day, now);
      ticked.push(h.id);
    }
    return ticked;
  }

  // { key: time } with finite numbers (data.saves, data.seen)
  const times = (o, keyOk) => !!o && typeof o === 'object' && !Array.isArray(o) && Object.entries(o).every(([k, v]) => keyOk(k) && typeof v === 'number' && isFinite(v));
  function validate(o) {
    const isKey = k => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k);
    const int = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
    const freqOk = f => !!f && (f.kind === 'daily' || (f.kind === 'weekly' && int(f.times, 1, 7))
      || (f.kind === 'days' && Array.isArray(f.days) && f.days.length > 0 && f.days.every(d => int(d, 0, 6))));
    return !!o && o.version === 1 && Array.isArray(o.habits) && Array.isArray(o.pauses)
      && !!o.log && typeof o.log === 'object' && !Array.isArray(o.log)
      && o.pauses.every(isKey)
      && Object.entries(o.log).every(([k, v]) => isKey(k) && Array.isArray(v))
      && o.habits.every(h => h && typeof h.id === 'string' && typeof h.name === 'string' && isKey(h.created) && (h.added === undefined || isKey(h.added)) && freqOk(h.freq)
        && (h.past === undefined || (Array.isArray(h.past) && h.past.every(p => p && isKey(p.until) && freqOk(p.freq)))))
      && gymOk(o.gym)
      && (o.saves === undefined || times(o.saves, isKey)) && (o.seen === undefined || times(o.seen, () => true))
      && (o.health === undefined || (!!o.health && typeof o.health === 'object' && Object.entries(o.health).every(([k, v]) => isKey(k)
        && !!v && typeof v === 'object' && Object.values(v).every(x => typeof x === 'number' && isFinite(x) && x >= 0))));
    function gymOk(g) {
      if (g === undefined) return true;
      if (!g || typeof g !== 'object') return false;
      const list = k => g[k] === undefined || Array.isArray(g[k]);
      const kgOk = kg => kg === undefined || (typeof kg === 'number' && isFinite(kg) && kg >= 0);
      return GYM_LISTS.every(list)
        && (g.exercises || []).every(e => e && typeof e.id === 'string' && typeof e.name === 'string')
        && (g.templates || []).every(t => t && typeof t.id === 'string' && typeof t.name === 'string'
          && Array.isArray(t.days) && t.days.every(d => int(d, 0, 6)) && Array.isArray(t.items))
        && (g.workouts || []).every(w => w && typeof w.id === 'string' && isKey(w.day) && typeof w.done === 'boolean' && Array.isArray(w.items)
          && w.items.every(i => i && Array.isArray(i.sets) && i.sets.every(s => s && int(s.reps, 0, 10000) && kgOk(s.kg) && (s.warm === undefined || typeof s.warm === 'boolean'))))
        && (g.style === undefined || int(g.style, 0, 4));
    }
  }

  let seq = 0;
  const newId = () => Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);

  function defaultData(today) {
    const h = (name, note = '') => ({ id: newId(), name, note, type: 'check', freq: { kind: 'daily' }, created: today, archived: false });
    return {
      version: 1,
      habits: [h('Morning routine'), h('Evening routine'), h('Creatine', '5 g'), h('Diet'), h('Sleep', '7+ h'), h('Phone off before bed')],
      log: {}, pauses: [], lastExport: null,
    };
  }

  // ---- reminders (2026-12-15): 6:00 plan, 12:00 + 15:00 + 18:00 what's left, 21:00 last call. 12 and 18 come quietly
  // (no sound, no pop-up); 15 and 18 show how far connected habits are (Android reads Health Connect at that moment).
  // skip = nothing worth a reminder (no habits, paused, nothing due, day complete); the service worker still shows the text
  const REMIND_HOURS = [6, 12, 15, 18, 21], REMIND_QUIET = [12, 18], REMIND_PROGRESS = [15, 18];
  const openOn = (data, t) => data.habits.filter(h => !h.archived && h.created <= t && isDue(data, h, t) && !isDone(data, h.id, t));
  // connected = its kind got health data in the last 7 days (an app sends it), so the habit ticks itself
  function autoKinds(data, t) {
    const out = new Set();
    if (!api.CONNECT) return out; // Connect hidden: nothing ticks itself, every habit is reminded as a manual one
    for (let i = 0; i < 7; i++) for (const k of Object.keys((data.health || {})[addDays(t, -i)] || {})) if (!LIMITS.has(k)) out.add(k);
    return out;
  }
  // open connected habits of day t that the phone may tick in the background; streak = the habit's streak once ticked
  function autoHabits(data, t) {
    const kinds = autoKinds(data, t), stamps = data.stamps || {};
    return openOn(data, t).map(h => ({ h, g: healthGoal(h) })).filter(({ h, g }) => g && kinds.has(g.kind) && !stamps[`${t}|${h.id}`])
      .map(({ h, g }) => ({ id: h.id, name: h.name, kind: g.kind, goal: g.goal, streak: streak(withDone(data, t, [h.id]), h, t) }));
  }
  const withDone = (data, t, ids) => ({ ...data, log: { ...data.log, [t]: [...(data.log[t] || []), ...ids] } });
  function reminderText(data, at, streakIn) { // streakIn: the perfect-day streak, if the caller has it
    const t = dayKey(at), hour = at.getHours();
    if (!data || !data.habits.length) return { title: 'OLYX', body: 'Time for a quick check-in.', skip: true };
    const s = dayScore(data, t);
    if (isPaused(data, t) || !s.total) return { title: 'OLYX', body: 'Nothing planned today. Enjoy the rest.', skip: true };
    const ps = streakIn ?? perfectStreak(data, t);
    if (s.done === s.total) return { title: 'Day complete', body: ps > 1 ? `Perfect day locked in — ${ps} in a row.` : 'Everything done today. Nice work.', skip: true };
    // limits (Screen time, No phone in bed) are judged once the day is over: never worth a reminder
    const open = openOn(data, t).filter(h => !LIMITS.has(healthKind(h)));
    if (!open.length) return { title: 'OLYX', body: 'Only limits are left today.', skip: true };
    const names = a => a.slice(0, 3).map(h => h.name).join(', ') + (a.length > 3 ? ` +${a.length - 3}` : '');
    const and = a => (a.length < 3 ? a.map(h => h.name).join(' and ') : names(a));
    const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    if (hour < 12) {
      const g = data.gym || {}, tpl = (g.templates || []).find(x => x.days.includes(dow(t))), gh = tpl && open.find(h => h.id === g.habitId);
      if (gh) { // gym day: name the workout, then the rest
        const rest = open.filter(h => h !== gh), n = tpl.items.length;
        return { title: `Today: ${/\bday$/i.test(tpl.name) ? tpl.name : tpl.name + ' day'}${rest.length ? ` + ${pl(rest.length, 'habit')}` : ''}`,
          body: [n && `${pl(n, 'exercise')}.`, rest.length && `Also ${names(rest)}.`, ps && `${ps}-day streak.`].filter(Boolean).join(' '), skip: false };
      }
      return { title: s.done ? `${open.length} to go today` : `Today: ${pl(open.length, 'habit')}`, body: (ps ? `${ps}-day streak. ` : '') + names(open), skip: false };
    }
    const kinds = autoKinds(data, t), auto = open.filter(h => { const g = healthGoal(h); return g && kinds.has(g.kind); });
    const manual = open.filter(h => !auto.includes(h)), one = auto.length === 1;
    if (hour < 15) return manual.length ? { title: `${pl(manual.length, 'habit')} left today`, body: names(manual), skip: false } // midday: only what you tick yourself
      : { title: 'OLYX', body: 'Only connected habits are left.', skip: true };
    // head = the text without the connected habits: Android swaps their part for live progress at 15:00 and 18:00
    if (!manual.length) return { title: ps ? `Don't lose your ${ps}-day streak` : 'Almost done today',
      body: `Only ${and(auto)} ${one ? 'is' : 'are'} left. Open OLYX to check ${one ? 'it' : 'they'} came in.`, head: '', skip: false };
    const tail = auto.length ? `. ${and(auto)} ${one ? 'ticks itself' : 'tick themselves'}.` : '', head = h => auto.length && { head: h };
    if (hour < 20) return { title: `${pl(manual.length, 'habit')} left today`, body: names(manual) + tail, ...head(names(manual)), skip: false };
    return { title: ps ? `Keep your ${ps}-day streak alive` : 'Last call for today', body: `Still open: ${names(manual)}${tail}`, ...head(`Still open: ${names(manual)}`), skip: false };
  }
  // a habit's own reminder (h.remind = 'HH:MM'): only on days it's due and still open
  function habitReminder(data, h, at) {
    const t = dayKey(at);
    if (h.archived || h.created > t || isPaused(data, t) || !isDue(data, h, t) || isDone(data, h.id, t)) return null;
    const n = streak(data, h, t);
    return { title: h.name, body: [h.note, n > 1 && `${n}-day streak`].filter(Boolean).join(' · ') || 'Time for it.' };
  }
  // the Android app's schedule: every slot after `now` for `days` days. id: daily slots 1..days*5, own reminders 1000+.
  // ids = open connected habits of that day (max 3); v[mask] = [title, body] once the phone ticked those habits
  // in the background (bit b = ids[b]), null = no reminder then. v[0] is the plain text. q = quiet. At REMIND_PROGRESS
  // hours a variant with connected habits left has a 3rd item, the body without them (the app adds their progress).
  function reminderPlan(data, now, days = 7) {
    const out = [], [y, m, d] = dayKey(now).split('-').map(Number);
    // the streak from the real data, once per day: the text variants are copies (cold memo, a full replay each), and
    // ticks on an unfinished day don't change it (a complete day is skipped anyway)
    const ps = new Map(), psOf = t => { if (!ps.has(t)) ps.set(t, perfectStreak(data, t)); return ps.get(t); };
    const add = (id, at, ids, text) => {
      const v = Array.from({ length: 1 << ids.length }, (_, mask) => text(withDone(data, dayKey(at), ids.filter((_, b) => mask >> b & 1))));
      if (v[0]) out.push({ id, at, title: v[0][0], body: v[0][1], ids, v });
    };
    for (let i = 0; i < days; i++) {
      const t = addDays(dayKey(now), i), auto = autoHabits(data, t).map(x => x.id).slice(0, 3); // ponytail: 3 → 8 texts per slot
      REMIND_HOURS.forEach((hour, j) => {
        const at = new Date(y, m - 1, d + i, hour);
        const prog = REMIND_PROGRESS.includes(hour);
        if (at > now) add(i * REMIND_HOURS.length + j + 1, at, auto, dd => { const r = reminderText(dd, at, psOf(t)); return r.skip ? null : prog && r.head != null ? [r.title, r.body, r.head] : [r.title, r.body]; });
        if (REMIND_QUIET.includes(hour) && out.length && out[out.length - 1].at === at) out[out.length - 1].q = true;
      });
      data.habits.forEach((h, k) => {
        const hm = /^(\d\d):(\d\d)$/.exec(h.remind || ''), at = hm && new Date(y, m - 1, d + i, +hm[1], +hm[2]);
        if (!at || at <= now || k >= 100) return; // ponytail: ids 1000 + day*100 + index, so at most 100 habits
        const ids = autoHabits(data, dayKey(at)).some(x => x.id === h.id) ? [h.id] : [];
        add(1000 + i * 100 + k, at, ids, dd => { const r = habitReminder(dd, h, at); return r && [r.title, r.body]; });
      });
    }
    return out;
  }

  // CONNECT: Health Connect, Polar and Screen time are hidden for now (the user, 2026-12-15: "until OLYX grows").
  // Everything stays in the code; true brings Connect, the plugs in Today, health stats and "ticks itself" back.
  const api = { CONNECT: false, healthKind, healthGoal, HEALTH_NEW, healthDay, sleepByDay, workoutsByDay, phoneByDay, applyHealth, HEALTH_HABITS, gymOf, mergeGym, deleteGym, STYLES, styleOf, SPLIT_KEYS, suggestSplit, applySplit, ensureExercise, setDayWorkout, linkWorkoutHabit, todayTemplate, lastSets, planOf, setMain, helperPlan, SPLIT_TYPES, SPLIT_OPTIONS, DEFAULT_TYPE, sessionMinutes, workoutItem, setRowCount, startWorkout, bestKg, finishWorkout, exerciseHistory, reminderText, reminderPlan, habitReminder, autoHabits, REMIND_HOURS, REMIND_QUIET, dayKey, addDays, weekStart, dow, isScheduled, isDone, isPaused, toggle, togglePause, merge, deleteHabit, weekCount, isDue, dayScore, isPerfect, perfectStreak, SAVE, saveState, useSave, changed, foldInto, workoutHabit, duplicateOf, mergeHabit, onTimeScore, missedHabits, pausedOnTime, LATE_FROM, dayEnd, onTime, isLate, perfectOnTime,
    planAt, changePlan, streak, bestStreak, percent, percentBetween, monthStats, cellStatus, weakDay, validate, newId, defaultData };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HabitLogic = api;
})(this);
