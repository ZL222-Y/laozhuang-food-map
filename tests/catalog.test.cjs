"use strict";
// Run with node --test tests/catalog.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
global.window = global;
require("../site/hours.js");
require("../site/catalog.js");
require("../site/atlas-map.js");

function state(hours, when) {
  const now = FoodHours.localDay(Date.parse(when + "+08:00"));
  return FoodHours.status(FoodHours.parse(hours), now);
}

test("Lunch break, closing time and last order in Beijing time", () => {
  const hours = "周一至周六 11:00-14:30,16:30-21:30；周日 11:00-14:30,16:30-21:00";
  assert.equal(state(hours, "2026-12-14T14:29").label, "即将打烊");
  assert.equal(state(hours, "2026-12-14T14:30").label, "16:30 开始营业");
  assert.equal(state(hours, "2026-12-14T16:30").closeAt, "21:30");
  assert.equal(state(hours, "2026-12-13T21:00").open, false);
  assert.equal(state("09:00-21:30 最晚点餐21:00", "2026-12-14T21:10").open, false);
});

test("Overnight service belongs to the day it started", () => {
  const hours = "周二至周六 17:00-02:00；周日 17:00-22:00";
  assert.equal(state(hours, "2026-12-12T21:00").closeAt, "次日 02:00");
  assert.equal(state(hours, "2026-12-13T01:59").closeAt, "02:00");
  assert.equal(state(hours, "2026-12-13T02:00").open, false);
  assert.equal(state(hours, "2026-12-14T01:00").open, false);
  assert.equal(state("00:00-24:00", "2026-12-14T00:00").label, "全天营业");
});

test("Seasonal hours and closures override the weekly schedule", () => {
  const hours = "周一至周日 16:00-23:00 2026-02-12至2026-02-23 周一至周日 全天关闭";
  assert.equal(state(hours, "2026-02-23T20:15").open, false);
  assert.equal(state(hours, "2026-02-24T20:15").open, true);
  assert.equal(state("3月至12月 周一至周日 09:00-22:00", "2026-01-16T20:15").open, false);
});

test("Incomplete or conflicting hours never imply open", () => {
  for (const raw of ["", null, "待确认", "10:00-21:30 09:30-14:00 16:30-22:30", "09:00-24:15"]) {
    assert.equal(state(raw, "2026-12-14T12:00").unknown, true);
  }
});

const fixture = [
  { id: "a", name: "小馆（南店）", city: "成都市", district: "温江区", area: "其他", cost: 30, hours: "11:00-14:30", score: 4.2 },
  { id: "b", name: "小馆（北店）", city: "成都市", area: "武侯区", cost: 60, review: "适合聚餐" },
  { id: "c", name: "小馆", city: "宜宾市", area: "宜宾市叙州区", cost: 100, amapScore: 4.7 },
  { id: "d", name: "食堂", city: "成都市", cost: null },
  { id: "e", name: "后街", city: "成都市", cost: 101 }
].map(p => ({lat: 30.68, lng: 103.83, categories: ["火锅"], ...p}));
const {places} = FoodCatalog.prepare({places:fixture}, FoodAtlasMap);
places.forEach(p => { p.availability = state(p.hours, "2026-12-14T12:00"); });
const find = (options, query="") =>
  FoodCatalog.filter(places, {...FoodCatalog.defaults, ...options}, query).map(p => p.id);

test("District, city, cuisine and owner reviews work in combination", () => {
  assert.deepEqual(find({}, "温江火锅"), ["a"]);
  assert.deepEqual(find({}, "温江 火锅"), ["a"]);
  assert.deepEqual(find({area:"成都市"}, "小馆(北店)"), ["b"]);
  assert.deepEqual(find({area:"叙州区"}), ["c"]);
  assert.deepEqual(find({reviewed:true}), ["a","b"]);
  assert.deepEqual(find({reviewed:true, open:true}), ["a"]);
  assert.deepEqual(find({}, "聚餐"), ["b"]);
});

test("Each budget boundary belongs to one tier and unknown prices stay out", () => {
  assert.deepEqual(["30","60","100","more"].map(budget => find({budget})), [["a"],["b"],["c"],["e"]]);
});

test("Do not replace a usable catalogue with a partial or ambiguous update", () => {
  assert.throws(() => FoodCatalog.prepare({places:fixture, sourceCount:99}, FoodAtlasMap));
  assert.throws(() => FoodCatalog.prepare({places:[...fixture, fixture[0]]}, FoodAtlasMap));
  assert.throws(() => FoodCatalog.prepare({places:[{...fixture[0], lat:150}]}, FoodAtlasMap));
  assert.throws(() => FoodCatalog.prepare({places:[{...fixture[0], lng:null}]}, FoodAtlasMap));
});
