// Calculations use the dates on the records, independent of the viewer's time zone.
(() => {
  'use strict';

  const phoneLabels = ['玩日', '不玩日-守住', '不玩日-没守住'];
  const reviewLabels = ['是', '否'];
  const dayMs = 86400000;

  function dayStamp(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return null;
    const stamp = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(stamp)) return null;
    return new Date(stamp).toISOString().slice(0, 10) === date ? stamp : null;
  }

  function shiftDate(date, days) {
    const stamp = dayStamp(date);
    if (stamp === null || !Number.isInteger(days)) return '';
    return new Date(stamp + days * dayMs).toISOString().slice(0, 10);
  }

  function mondayOf(date) {
    const stamp = dayStamp(date);
    if (stamp === null) return '';
    const daysSinceMonday = (new Date(stamp).getUTCDay() + 6) % 7;
    return shiftDate(date, -daysSinceMonday);
  }

  function clockMinutes(value) {
    const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(value ?? '').trim());
    if (!match || Number(match[1]) > 23) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function sleepHours(bed, wake) {
    const start = clockMinutes(bed);
    const end = clockMinutes(wake);
    if (start === null || end === null) return null;
    return ((end - start + 1440) % 1440) / 60;
  }

  function formatClock(minutes) {
    if (!Number.isFinite(minutes) || minutes < 0 || minutes >= 1440) return '—';
    const rounded = Math.round(minutes) % 1440;
    return String(Math.floor(rounded / 60)).padStart(2, '0') + ':' +
      String(rounded % 60).padStart(2, '0');
  }

  function formatPace(minutesPerKm) {
    if (!Number.isFinite(minutesPerKm) || minutesPerKm <= 0) return '—';
    const seconds = Math.round(minutesPerKm * 60);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  function nonnegative(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (String(value).trim() === '') return null;
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  function moodValue(value) {
    const num = nonnegative(value);
    return Number.isInteger(num) && num >= 1 && num <= 5 ? num : null;
  }

  function rowsInWindow(rows, from, to) {
    return rows.filter(row => dayStamp(row.date) !== null &&
      (!from || row.date >= from) && (!to || row.date <= to))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  function dailyRecord(row) {
    const words = nonnegative(row.words);
    return {
      ...row,
      mood: moodValue(row.mood),
      words: Number.isInteger(words) ? words : null,
      wakeMinutes: clockMinutes(row.wake_time),
      sleepHours: sleepHours(row.sleep_time, row.wake_time),
    };
  }

  function runRecord(row) {
    const distance = nonnegative(row.distance_km);
    const total = nonnegative(row.total_min);
    const run = nonnegative(row.run_min);
    return {
      ...row,
      distance_km: distance, total_min: total, run_min: run,
      mood_before: moodValue(row.mood_before), mood_after: moodValue(row.mood_after),
      tired_km: nonnegative(row.tired_km),
      walkMinutes: total !== null && run !== null && total >= run ? total - run : null,
      paceMinutes: distance > 0 && total > 0 ? total / distance : null,
    };
  }

  function ratio(part, total) {
    return total > 0 ? part / total : null;
  }

  function sum(rows, field) {
    return rows.reduce((result, row) => result + (row[field] ?? 0), 0);
  }

  function statsFor(daily, runs, targetMinutes) {
    const moodDays = daily.filter(row => row.mood !== null).length;
    const sleepDays = daily.filter(row => row.sleepHours !== null).length;
    const wakes = daily.filter(row => row.wakeMinutes !== null);
    const wakeOnTime = wakes.filter(row => row.wakeMinutes <= targetMinutes).length;
    const counts = phoneLabels.map(label => daily.filter(row => row.phone === label).length);
    const [play, kept, missed] = counts;
    const reviewDone = daily.filter(row => row.review === '是').length;
    const reviewDays = daily.filter(row => reviewLabels.includes(row.review)).length;
    // Use the same set of runs in numerator and denominator if a run is incomplete.
    const timedRuns = runs.filter(row => row.paceMinutes !== null);
    return {
      recordedDays: daily.filter(row => clockMinutes(row.sleep_time) !== null ||
        row.wakeMinutes !== null || row.mood !== null || phoneLabels.includes(row.phone)).length,
      moodDays, avgMood: ratio(sum(daily, 'mood'), moodDays),
      sleepDays, avgSleepHours: ratio(sum(daily, 'sleepHours'), sleepDays),
      wakeDays: wakes.length, avgWakeMinutes: ratio(sum(wakes, 'wakeMinutes'), wakes.length),
      wakeOnTime, wakeRate: ratio(wakeOnTime, wakes.length),
      play, kept, missed, phoneRate: ratio(kept, kept + missed),
      reviewDone, reviewDays, reviewRate: ratio(reviewDone, reviewDays),
      wordDays: daily.filter(row => row.words !== null).length, words: sum(daily, 'words'),
      mcdonaldsDays: daily.filter(row => reviewLabels.includes(row.mcdonalds)).length,
      mcdonalds: daily.filter(row => row.mcdonalds === '是').length,
      runCount: runs.length, distanceDays: runs.filter(row => row.distance_km !== null).length,
      distanceKm: sum(runs, 'distance_km'),
      paceMinutes: ratio(sum(timedRuns, 'total_min'), sum(timedRuns, 'distance_km')),
    };
  }

  function summarize(dailyRows = [], runRows = [], {wakeTarget = '06:30', from = '', to = ''} = {}) {
    const daily = rowsInWindow(dailyRows, from, to).map(dailyRecord);
    const runs = rowsInWindow(runRows, from, to).map(runRecord);
    const target = clockMinutes(wakeTarget) ?? 390;
    const stats = statsFor(daily, runs, target);
    const weeks = new Map();
    for (const [kind, records] of [['daily', daily], ['runs', runs]]) {
      for (const record of records) {
        const week = mondayOf(record.date);
        if (!weeks.has(week)) weeks.set(week, {daily: [], runs: []});
        weeks.get(week)[kind].push(record);
      }
    }
    const weekly = [...weeks.keys()].sort().map(weekStart => {
      const grouped = weeks.get(weekStart);
      const summary = statsFor(grouped.daily, grouped.runs, target);
      return {
        ...summary, weekStart, weekEnd: shiftDate(weekStart, 6),
        sleepHours: summary.avgSleepHours, earlyWakeDays: summary.wakeOnTime,
        overPlayLimit: summary.play > 4,
      };
    });
    const distributions = {
      phone: phoneLabels.map((label, index) => ({label, value: [stats.play, stats.kept, stats.missed][index]})),
      mood: [1, 2, 3, 4, 5].map(n => ({label: n + ' 分', value: daily.filter(row => row.mood === n).length})),
      review: [{label: '完成', value: stats.reviewDone}, {label: '没完成', value: stats.reviewDays - stats.reviewDone}],
    };
    return {daily, runs, weekly, stats, distributions};
  }

  const model = {summarize, formatClock, formatPace, mondayOf, shiftDate, clockMinutes, sleepHours};
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  else globalThis.LifeModel = model;
})();
