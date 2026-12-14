"use strict";
// Share the exact versioned URL with the page preload. Offline documents can embed GeoJSON.
window.offlineAtlas = location.protocol === "file:" || Boolean(document.getElementById("embedded-places"));
window.readAtlasData = function readAtlasData(name, revision) {
  const embedded = document.getElementById("embedded-" + name);
  if (embedded) return Promise.resolve().then(() => JSON.parse(embedded.textContent));
  if (window.offlineAtlas) return Promise.reject(new Error("离线版未包含此区域"));
  const version = revision ? "?v=" + encodeURIComponent(revision) : "";
  const preload = !revision && document.getElementById("dataset-" + name);
  const url = preload?.href || "./assets/" + name + ".json" + version;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  return fetch(url, {signal:controller.signal}).then(response => {
    if (!response.ok) throw Error("地图资料读取失败 (" + response.status + ")");
    return response.json();
  }).finally(() => clearTimeout(timer));
};
