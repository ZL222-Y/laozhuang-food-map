"use strict";

// All shops in the collection use China Standard Time, including overnight service.
window.FoodHours = (() => {
  const minute = 60000;
  const day = 1440;
  const weekdays = "日一二三四五六";
  const timePair = /(\d{1,2}):(\d{2})\s*[-~至]\s*(\d{1,2}):(\d{2})/g;

  function clock(hour, mins) {
    const h = Number(hour), m = Number(mins);
    if (m > 59 || h > 24 || (h === 24 && m !== 0)) return null;
    return h * 60 + m;
  }

  function display(value) {
    const minutes = value % day;
    const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
    const mm = String(minutes % 60).padStart(2, "0");
    return hh + ":" + mm;
  }

  function between(n, low, high) {
    return low <= high ? n >= low && n <= high : n >= low || n <= high;
  }

  function parseRule(line) {
    const rule = { first: 0, last: 6, intervals: [] };
    const days = line.match(/^周([一二三四五六日])(?:\s*[-至]\s*周?([一二三四五六日]))?\s*/);
    if (days) {
      rule.first = weekdays.indexOf(days[1]);
      rule.last = weekdays.indexOf(days[2] || days[1]);
      line = line.slice(days[0].length);
    }
    if (/^(休息|全天关闭|不营业|店休)$/.test(line)) return rule;
    if (/^(全天营业|24小时营业|全天|24小时)$/.test(line)) line = "00:00-24:00";
    const pairs = [...line.matchAll(timePair)];
    if (!pairs.length || line.replace(timePair, "").replace(/[,、\s]/g, "")) return null;
    for (const [, h1, m1, h2, m2] of pairs) {
      const start = clock(h1, m1);
      let end = clock(h2, m2);
      if (start === null || start === day || end === null || start === end) return null;
      if (end < start) end += day;
      rule.intervals.push([start, end]);
    }
    rule.intervals.sort((a, b) => a[0] - b[0]);
    // Unlabelled, overlapping ranges may refer to different days. Don't guess.
    if (rule.intervals.some(([start], i) => i && start < rule.intervals[i - 1][1])) return null;
    return rule;
  }

  function parse(text) {
    if (!text) return null;
    let source = text.normalize("NFKC").replace(/[–—－]/g, "-").replace(/周天/g, "周日").trim();
    const exceptions = [];
    source = source.replace(/(\d{4}-\d{2}-\d{2})至(\d{4}-\d{2}-\d{2})\s*(?:周一至周日\s*)?全天关闭/g,
      (_, first, last) => {
        exceptions.push([first, last]);
        return "";
      });
    const season = source.match(/^(\d{1,2})月至(\d{1,2})月\s*/);
    if (season) source = source.slice(season[0].length);
    let lastOrder = null;
    source = source.replace(/最晚点餐\s*(\d{1,2}):(\d{2})$/, (_, h, m) => {
      lastOrder = clock(h, m);
      return "";
    });
    const rules = source.split(";").map(s => s.trim()).filter(Boolean).map(parseRule);
    if (!rules.length || rules.includes(null)) return null;
    return {
      rules, exceptions, lastOrder,
      months: season && [Number(season[1]), Number(season[2])]
    };
  }

  function localDay(now = Date.now()) {
    const date = new Date(now + 8 * 60 * minute);
    const previous = new Date(date.getTime() - day * minute);
    return { date, previous, time: date.getUTCHours() * 60 + date.getUTCMinutes() };
  }

  function excluded(schedule, date) {
    const iso = date.toISOString().slice(0, 10);
    return (schedule.months && !between(date.getUTCMonth() + 1, ...schedule.months)) ||
      schedule.exceptions.some(([start, end]) => iso >= start && iso <= end);
  }

  function intervals(schedule, date) {
    if (excluded(schedule, date)) return [];
    return schedule.rules.filter(rule => between(date.getUTCDay(), rule.first, rule.last))
      .flatMap(rule => rule.intervals);
  }

  function status(schedule, local) {
    if (!schedule) return { open: false, label: "时间待确认", unknown: true };
    const { date, previous, time } = local;
    const closed = { open: false, label: "休息中" };
    if (excluded(schedule, date)) return closed;
    const today = intervals(schedule, date);
    const overnight = intervals(schedule, previous)
      .filter(([, end]) => end > day).map(([start, end]) => [start - day, end - day]);
    const active = [...overnight, ...today].find(([start, end]) => start <= time && time < end);
    if (active) {
      if (schedule.lastOrder !== null && time >= schedule.lastOrder) {
        return { open: false, label: "已过点餐时间" };
      }
      const end = active[1];
      if (end - active[0] === day) return { open: true, label: "全天营业" };
      const closeAt = end === day ? "24:00" : (end > day ? "次日 " : "") + display(end);
      const label = end - time <= 30 ? "即将打烊" : "营业中";
      return { open: true, label, closeAt };
    }
    const next = today.find(([start]) => start > time);
    return next ? { open: false, label: display(next[0]) + " 开始营业" } : closed;
  }

  return { parse, localDay, status };
})();
