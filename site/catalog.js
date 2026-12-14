"use strict";

window.FoodCatalog = (() => {
  const collator = new Intl.Collator("zh-Hans-CN", { numeric: true });
  const budgets = [
    { id: "", label: "不限人均", min: 0, max: Infinity },
    { id: "30", label: "30 元以内", min: 0, max: 30 },
    { id: "60", label: "31–60 元", min: 30, max: 60 },
    { id: "100", label: "61–100 元", min: 60, max: 100 },
    { id: "more", label: "超过 100 元", min: 100, max: Infinity }
  ];
  const defaults = { choice: "", area: "", budget: "", reviewed: false, open: false, bounds: null };

  function normalize(text) {
    return String(text || "").normalize("NFKC").toLowerCase().replace(/[\s()·•、，,。\.！!_-]/g, "");
  }

  function shortArea(name) {
    if (name === "甘孜藏族自治州") return "甘孜州";
    return name ? name.replace(/(?:自治区|自治州|市|区|县)$/u, "") : "";
  }

  function frequencies(values) {
    const counts = new Map();
    for (const value of values) {
      if (value) counts.set(value, (counts.get(value) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]));
  }

  function makePlace(record, categories, geo) {
    const p = { ...record, id: String(record.id), categories };
    p.mealPick = !record.categories.includes("酒馆");
    for (const key of ["score", "importedScore", "amapScore", "cost"]) {
      p[key] = Number(p[key]) || 0;
    }
    p.lat = Number(p.lat);
    p.lng = Number(p.lng);
    p.ll = geo.wgs(p.lat, p.lng);
    p.review = String(p.review || "").trim();
    p.reviewed = Boolean(p.review || p.score > 0);
    p.schedule = FoodHours.parse(p.hours);
    p.city = String(p.city || "");
    const area = p.district || p.area || "";
    p.neighbourhood = ["其他", "外地", p.city].includes(area) ? "" : area;
    if (p.city && p.neighbourhood.startsWith(p.city)) {
      p.neighbourhood = p.neighbourhood.slice(p.city.length);
    }
    p.region = [p.city, p.neighbourhood].filter(Boolean).join(" · ");
    p.locality = p.neighbourhood || p.city || p.area || "";
    const parts = [p.name, p.address, p.city, p.neighbourhood, p.review, ...categories];
    p.searchText = parts.map(normalize).filter(Boolean).join(" ");
    p.searchAreas = [p.city, p.neighbourhood].filter(Boolean)
      .flatMap(name => [normalize(name), normalize(shortArea(name))]).filter(Boolean);
    return p;
  }

  function prepare(data, geo) {
    if (!Array.isArray(data?.places) || (data.sourceCount != null && data.sourceCount !== data.places.length)) {
      throw new Error("收藏资料不完整");
    }
    const places = [], seen = new Set();
    let archived = 0;
    for (const record of data.places) {
      const original = Array.isArray(record.categories) ? record.categories : [];
      const categories = [...new Set(original.filter(c => c && c !== "酒馆"))];
      if (!categories.length && original.includes("酒馆")) {
        archived++;
        continue;
      }
      if (!record.name || record.id == null || seen.has(String(record.id)) ||
          record.lat == null || record.lng == null || record.lat === "" || record.lng === "" ||
          !Number.isFinite(Number(record.lat)) || !Number.isFinite(Number(record.lng)) ||
          Math.abs(Number(record.lat)) > 85 || Math.abs(Number(record.lng)) > 180) {
        throw new Error("店铺资料不完整");
      }
      seen.add(String(record.id));
      places.push(makePlace({ ...record, categories: original }, categories, geo));
    }
    return {
      places, archived,
      byId: new Map(places.map(p => [p.id, p])),
      cuisines: frequencies(places.flatMap(p => p.categories)),
      cities: frequencies(places.map(p => p.city)),
      areas: frequencies(places.map(p => p.neighbourhood))
    };
  }

  function matchesWord(p, word) {
    if (p.searchText.includes(word)) return true;
    // A common mobile query joins a city or district directly to a dish, e.g. 温江火锅.
    for (const region of p.searchAreas) {
      if (word.startsWith(region) && p.searchText.includes(word.slice(region.length))) return true;
      if (word.endsWith(region) && p.searchText.includes(word.slice(0, -region.length))) return true;
    }
    return false;
  }

  function filter(places, options, query) {
    const words = query.trim().split(/\s+/).map(normalize).filter(Boolean);
    const budget = budgets.find(b => b.id === options.budget);
    return places.filter(p =>
      (!options.choice || p.categories.includes(options.choice)) &&
      (!options.area || p.city === options.area || p.neighbourhood === options.area) &&
      (!options.open || p.availability.open) &&
      (!options.reviewed || p.reviewed) &&
      (!options.bounds || options.bounds.contains(p.ll)) &&
      (!budget?.id || (p.cost > budget.min && p.cost <= budget.max)) &&
      words.every(word => matchesWord(p, word))
    );
  }

  function compare(a, b, sort) {
    if (sort === "score") {
      const delta = b.score - a.score || Number(b.reviewed) - Number(a.reviewed);
      if (delta) return delta;
    }
    if (sort === "cost" && a.cost !== b.cost) return (a.cost || Infinity) - (b.cost || Infinity);
    if (sort === "saved") {
      const delta = String(b.savedAt || "").localeCompare(String(a.savedAt || ""));
      if (delta) return delta;
    }
    return a.distance - b.distance || collator.compare(a.name, b.name);
  }

  return { prepare, filter, compare, shortArea, defaults, budgets };
})();
