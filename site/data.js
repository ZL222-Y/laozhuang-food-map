"use strict";
// The downloadable edition embeds the same three data files inside the document.
window.readAtlasData = function readAtlasData(name, revision) {
  const embedded = document.getElementById("embedded-" + name);
  if (embedded) return Promise.resolve().then(() => JSON.parse(embedded.textContent));
  const version = revision ? "?v=" + encodeURIComponent(revision) : "";
  return fetch("./assets/" + name + ".json" + version).then(response => {
    if (!response.ok) throw Error("地图资料读取失败 (" + response.status + ")");
    return response.json();
  });
};
