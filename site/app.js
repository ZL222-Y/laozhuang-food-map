"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const { icon, hydrate } = window.FoodIcons;
  const geo = window.FoodAtlasMap;
  const { prepare, filter, compare, defaults, budgets } = window.FoodCatalog;
  const sourceUrl = "https://meal-map-workbench.app.workbuddy.host/?sharecode=5FNW4XRI2R&d=1216";
  const onlineUrl = "https://zl222-y.github.io/laozhuang-food-map/";
  const mobile = matchMedia("(max-width: 760px)");
  const offlineFile = window.offlineAtlas;
  const storageKey = "laozhuang-food-atlas.v1.";
  const catalogCache = "food-atlas.last-good";
  const mealNames = { lunch: "午餐", dinner: "晚餐" };
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dishes = {
    "鱼鲜": [0, "fish"], "咖啡": [1, "cup"], "火锅": [3, "pot"], "兔子、卤味等": [4, "bowl"],
    "面食": [5, "noodles"], "川菜": [6, "pepper"], "烧烤": [7, "skewer"], "小吃": [8, "dumpling"],
    "汤锅": [9, "pot"], "小龙虾": [10, "fish"], "茶馆": [11, "cup"], "日料": [12, "cutlery"],
    "串串": [13, "skewer"], "海鲜": [14, "fish"], "粤菜": [15, "bowl"], "家常小馆": [16, "bowl"],
    "甜品": [17, "cup"], "东南亚": [18, "bowl"], "农家乐": [19, "bowl"], "西餐": [16, "cutlery"]
  };
  const dishOf = p => Object.hasOwn(dishes, p.categories[0]) ? dishes[p.categories[0]] : [16, "bowl"];
  // Centres and square crops in the 900 x 720 illustration, in source pixels.
  const positions = [
    [95,109,185], [275,108,173], [449,108,174], [626,106,179], [807,108,180],
    [93,271,178], [272,275,176], [450,275,179], [623,271,172], [804,273,180],
    [92,450,184], [266,449,154], [437,450,184], [621,450,181], [805,450,185],
    [92,628,184], [268,628,167], [440,626,174], [615,628,176], [802,627,186]
  ].map(([x,y,size]) => {
    const pos = (mid, length) => ((mid-size/2)*100/(length-size)).toFixed(3) + "%";
    return `background-position:${pos(x,900)} ${pos(y,720)};background-size:${90000/size}% ${72000/size}%`;
  });
  const wants = new Set();
  const today = () => FoodHours.localDay().date.toISOString().slice(0, 10);
  const emptyPlan = () => ({ date: today(), lunch: null, dinner: null });
  let plan = emptyPlan();
  let catalog = { places: [], byId: new Map(), cities: [], areas: [], cuisines: [], archived: 0 };
  let view = "explore", sort = "distance", query = "", selected = null, origin = null;
  let filters = { ...defaults }, draft = null, current = [], limit = 24;
  let paneBeforeDetail = null, chooseFor = null, beforeFocus = null;
  let syncState = null, refreshing = false, cachedView = false, ready = false;
  let inputTimer = 0, toastTimer = 0, minuteKey = -1;
  const pById = id => id == null ? null : catalog.byId.get(String(id));
  const isMobilePane = pane => mobile.matches && document.body.dataset.pane === pane;
  const activeFilters = () => Object.values(filters).filter(Boolean).length;
  const isFiltered = () => query.trim() || activeFilters();

  function readLocal() {
    try {
      const prefix = storageKey + "want.";
      const nextWants = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) nextWants.push(key.slice(prefix.length));
      }
      const nextPlan = emptyPlan();
      for (const slot of Object.keys(mealNames)) {
        try {
          const entry = JSON.parse(localStorage.getItem(storageKey + slot) || "null");
          if (entry?.date === nextPlan.date && entry.id != null) nextPlan[slot] = String(entry.id);
        } catch { /* A damaged meal entry must not hide saved restaurants. */ }
      }
      wants.clear();
      nextWants.forEach(id => wants.add(id));
      plan = nextPlan;
    } catch { /* The in-memory list still works when browser storage is disabled. */ }
  }

  function save(key, value) {
    try {
      if (value === null) localStorage.removeItem(storageKey + key);
      else localStorage.setItem(storageKey + key, value);
      return true;
    } catch {
      toast("当前浏览器仅在本次打开期间保留记录");
      return false;
    }
  }

  function localStamp(iso) {
    const date = new Date(iso);
    return Number.isFinite(+date) ? new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit",
      minute: "2-digit", hourCycle: "h23"
    }).format(date) : "";
  }

  function toast(message) {
    $("toast").textContent = message;
    $("toast").classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").classList.remove("on"), 2500);
  }

  function distanceText(m) {
    if (!Number.isFinite(m)) return "";
    if (m < 995) return Math.max(10, Math.round(m / 10) * 10) + " 米";
    return (m < 10000 ? (m / 1000).toFixed(1) : Math.round(m / 1000)) + " 公里";
  }

  let distanceLabel = "温江中心";

  function updateDistances() {
    let center = filters.bounds && view === "explore" && filters.bounds.getCenter();
    if (!origin && !center && view === "explore" && filters.area) {
      const points = catalog.places.filter(p => p.city === filters.area || p.neighbourhood === filters.area);
      if (points.length > 1) center = L.latLngBounds(points.map(p => p.ll)).getCenter();
    }
    const reference = origin || (center ? [center.lat, center.lng] : geo.home);
    for (const p of catalog.places) p.distance = geo.metres(reference, p.ll);
    distanceLabel = origin ? "我的位置" : center ? "区域中心" : "温江中心";
    $("sort").querySelector('[value="distance"]').textContent = origin ? "离我最近" : "离" + distanceLabel + "最近";
  }

  function updateHours() {
    const local = FoodHours.localDay();
    let changed = false;
    for (const p of catalog.places) {
      const next = FoodHours.status(p.schedule, local);
      if (p.availability?.label !== next.label || p.availability?.closeAt !== next.closeAt) changed = true;
      p.availability = next;
    }
    minuteKey = Math.floor(Date.now() / 60000);
    return changed;
  }

  function tick() {
    if (!ready || document.hidden || minuteKey === Math.floor(Date.now() / 60000)) return;
    const newDay = plan.date !== today();
    if (newDay) plan = emptyPlan();
    const changed = updateHours();
    if (changed || newDay) {
      if (filters.open || newDay || view === "plan") render();
      else drawRows();
      if (selected) detail(pById(selected));
      if (draft && $("modal").open) updateDraftCount();
    }
  }

  function categoryTile(p) {
    const index = /抄手|馄饨|水饺|钟饺/.test(p.name) ? 2 : dishOf(p)[0];
    return `<span class="category-tile" aria-hidden="true" style="${positions[index]}"></span>`;
  }

  function scope() {
    if (view === "saved") return catalog.places.filter(p => wants.has(p.id));
    if (view === "plan") return [...new Set([plan.lunch, plan.dinner])].map(pById).filter(Boolean);
    return filter(catalog.places, filters, query);
  }

  function statusLine(p, verbose = false) {
    const { open, label, closeAt } = p.availability;
    const until = open && closeAt ? `<span class="end-time">${esc(closeAt)} 打烊</span>` : "";
    const state = `<span class="hours-label ${open ? "open" : ""}">${esc(label)}</span>`;
    return verbose ? state + until : state;
  }

  function priceText(p) {
    return "¥" + Number(p.cost.toFixed(1));
  }

  function row(p) {
    const has = wants.has(p.id);
    const label = has ? "从想吃清单移除" : "加入想吃清单";
    const score = p.score > 0 ? `<span class="mini-score" title="老庄评分 ${p.score}">${icon("star")}${p.score.toFixed(1)}</span>` : "";
    const meta = [p.categories[0] || "餐饮", p.locality, p.cost ? "人均 " + priceText(p) : ""];
    const showDistance = origin || (sort === "distance" && p.distance < 50000 && p.distance >= 5);
    const distance = showDistance ? `<span class="row-distance" title="距${distanceLabel}直线距离">${distanceText(p.distance)}</span>` : "";
    const quote = p.review && (filters.reviewed || sort === "score" || query.trim()) ?
      `<span class="row-quote">「${esc(p.review)}」</span>` : "";
    return `<div class="place-row ${selected === p.id ? "is-selected" : ""}" data-row="${esc(p.id)}">
      <button class="row-main" type="button" data-action="open" data-id="${esc(p.id)}">
        ${categoryTile(p)}
        <span class="place-text">
          <span class="place-title" title="${esc(p.name)}">${esc(p.name)}</span>
          <span class="place-meta">${score}${meta.filter(Boolean).map(v => `<span>${esc(v)}</span>`).join("")}</span>
          <span class="place-status">${statusLine(p, true)}${distance}</span>
          ${quote}
        </span>
      </button>
      <button class="bookmark-row ${has ? "is-saved" : ""}" type="button" data-action="want" data-id="${esc(p.id)}" aria-label="${label}：${esc(p.name)}" title="${label}" aria-pressed="${has}">${icon("bookmark")}</button>
    </div>`;
  }

  function empty(name, title, description, action, label) {
    return `<div class="empty">${icon(name)}<h3>${esc(title)}</h3><p>${esc(description)}</p>
      <button type="button" class="neutral-btn" data-action="${action}">${label}</button></div>`;
  }

  function drawRows() {
    const host = $("results");
    const focused = host.contains(document.activeElement) ? document.activeElement.dataset : null;
    if (view === "plan") host.innerHTML = "";
    else if (current.length) host.innerHTML = current.slice(0, limit).map(row).join("");
    else if (view === "saved") host.innerHTML = empty("bookmark", "想吃的店，先收起来", "点店名旁的书签，下次打开就能在这里找到。", "browse", "去逛地图");
    else host.innerHTML = empty("search", "没有找到合适的店", "试试更短的店名，或者放宽筛选条件。", "reset", "清除筛选");
    $("moreResults").hidden = view === "plan" || limit >= current.length;
    $("moreResults").textContent = "再看 " + Math.min(24, Math.max(0, current.length - limit)) + " 家";
    if (focused?.id) {
      const match = [...host.querySelectorAll("button")].find(el =>
        el.dataset.id === focused.id && el.dataset.action === focused.action);
      match?.focus({ preventScroll: true });
    }
  }

  function quickFilters() {
    const quick = $("quick");
    const active = document.activeElement?.dataset?.action;
    const budget = budgets.find(b => b.id === filters.budget);
    const buttons = [
      ["regions", filters.bounds ? "这片区域" : filters.area || "地区", Boolean(filters.bounds || filters.area), "down"],
      ["cuisines", filters.choice || "菜系", Boolean(filters.choice), "down"],
      ["budgets", filters.budget ? budget.label.replaceAll(" ", "") : "人均", Boolean(filters.budget), "down"],
      ["open-now", "营业中", filters.open, ""],
      ["reviewed", "老庄评过", filters.reviewed, ""]
    ];
    quick.innerHTML = buttons.map(([action, label, on, arrow]) =>
      `<button type="button" class="${on ? "active" : ""}" data-action="${action}" aria-pressed="${on}"><span>${esc(label)}</span>${arrow ? icon(arrow) : ""}</button>`).join("");
    if (active && buttons.some(([name]) => name === active)) {
      quick.querySelector(`[data-action="${active}"]`)?.focus({ preventScroll: true });
    }
    $("moreFilters").querySelector("i").hidden = !activeFilters();
  }

  function context() {
    const chips = [];
    if (view === "explore") {
      if (chooseFor) chips.push(["cancel-meal-search", "正在选" + mealNames[chooseFor]]);
      if (filters.bounds) chips.push(["clear-region", "仅看这片区域"]);
      if (activeFilters() && !filters.bounds) chips.push(["clear-filters", "清除筛选"]);
    }
    if (origin) chips.push(["clear-origin", "按我的位置"]);
    $("context").innerHTML = chips.length ? `<div class="context-bar">${chips.map(([action, label]) =>
      `<button type="button" data-action="${action}">${label}${icon("x")}</button>`).join("")}</div>` : "";
  }

  function drawPlan() {
    const host = $("planContent");
    host.hidden = view !== "plan";
    if (host.hidden) return;
    const date = new Date().toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai", month: "long", day: "numeric", weekday: "long" });
    const lunch = pById(plan.lunch), dinner = pById(plan.dinner);
    const connection = lunch && dinner && lunch.id !== dinner.id ?
      `<div class="meal-connection">${icon("route")}<span>两店直线相距 ${distanceText(geo.metres(lunch.ll, dinner.ll))}</span>
      <button type="button" class="text-action" data-action="meal-route">两店路线${icon("arrow")}</button></div>` : "";
    host.innerHTML = `<p class="support plan-intro">${esc(date)} · 保存在当前浏览器</p>` + Object.entries(mealNames).map(([slot, label]) => {
      const p = pById(plan[slot]);
      const body = p ? `<button type="button" class="row-main" data-action="open" data-id="${esc(p.id)}">
          ${categoryTile(p)}<span class="place-text"><span class="place-title">${esc(p.name)}</span>
          <span class="place-meta">${esc([p.locality, ...p.categories].filter(Boolean).join(" · "))}</span>
          <span class="place-status">${statusLine(p, true)}</span></span></button>` :
        `<p class="support">还没选好${label}</p>`;
      return `<section class="meal-card"><h3>${icon(slot === "lunch" ? "sun" : "moon")}${label}</h3>${body}
        <div class="meal-controls"><button type="button" data-action="find-meal" data-slot="${slot}">${p ? "换一家" : "从收藏中选"}${icon("arrow")}</button>
        ${p ? `<button type="button" data-action="clear-meal" data-slot="${slot}">移出计划</button>` : ""}</div></section>`;
    }).join(connection);
  }

  function header() {
    document.body.dataset.view = view;
    document.querySelectorAll(".nav button").forEach(b => {
      if (b.dataset.view === view) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    const count = [...wants].filter(pById).length;
    $("savedCount").hidden = !count;
    $("savedCount").textContent = count;
    $("discovery").hidden = view !== "explore";
    $("sortControl").hidden = view === "plan";
    $("listTitle").textContent = view === "plan" ? "今天的两餐" : view === "saved" ? "想吃清单" : isFiltered() ? "找到的店" : "全部店铺";
    const planned = Number(Boolean(pById(plan.lunch))) + Number(Boolean(pById(plan.dinner)));
    $("resultCount").textContent = view === "plan" ? planned + "/2" : String(current.length);
    $("coverStats").textContent = catalog.places.length + " 家店铺 · " + catalog.cities.length + " 座城市";
    const stamp = syncState?.observedAt && localStamp(syncState.observedAt);
    $("edition").textContent = stamp ? (offlineFile ? "离线版 " : cachedView ? "缓存 " : "同步于 ") + stamp : "地图资料";
    if (offlineFile) $("coverStats").textContent += " · 离线版";
    $("clearSearch").hidden = !$("search").value;
    $("searchKey").hidden = !!$("search").value;
    $("pickButton").disabled = !current.some(p => p.mealPick);
    $("pickButton").hidden = view === "plan";
    $("pickText").textContent = selected ? "换一家" : "帮我挑一家";
  }


  function render({ reframe = false, forceFit = false, resetScroll = false } = {}) {
    updateDistances();
    current = scope().sort((a, b) => compare(a, b, sort));
    if (selected && !current.some(p => p.id === selected)) closeDetail();
    header();
    quickFilters();
    context();
    drawRows();
    drawPlan();
    if (resetScroll) $("sideScroll").scrollTop = 0;
    map.setItems(current);
    if (reframe && current.length && (forceFit || current.length === 1 || !map.anyVisible(current))) {
      map.fit(current);
    }
  }

  function setPane(next) {
    document.body.dataset.pane = next;
    const full = next === "map";
    $("mobileSwitch").innerHTML = icon(full ? "list" : "expand") + "<span>" + (full ? "店铺列表" : "展开地图") + "</span>";
    $("sheetGrip").setAttribute("aria-label", next === "list" ? "收起店铺列表" : "展开店铺列表");
    requestAnimationFrame(() => {
      map.resize();
      if (full && view !== "explore" && !selected && current.length) map.fit(current);
    });
  }

  function setView(next) {
    if (!["explore", "saved", "plan"].includes(next)) return;
    closeDetail();
    chooseFor = null;
    view = next;
    limit = 24;
    if (plan.date !== today()) plan = emptyPlan();
    if (mobile.matches) setPane(view === "explore" ? "split" : "list");
    render({ reframe: true, forceFit: view !== "explore" || !!filters.area, resetScroll: true });
    if (view === "explore" && !isFiltered()) {
      if (origin) map.locate(origin);
      else map.home();
    }
    $("searchHere").hidden = true;
  }

  function applyFilters(next) {
    const moved = next.area !== filters.area || next.bounds !== filters.bounds;
    filters = next;
    limit = 24;
    if (moved) $("searchHere").hidden = true;
    render({ reframe: !filters.bounds, forceFit: !!filters.area && moved, resetScroll: true });
    if (moved && !filters.area && !filters.bounds && !query && !origin) map.home();
    if (isMobilePane("map") && !current.length) setPane("split");
  }

  function resetFilters() {
    clearTimeout(inputTimer);
    closeDetail();
    query = $("search").value = "";
    filters = { ...defaults };
    limit = 24;
    render({ resetScroll: true });
    if (origin) map.locate(origin);
    else map.home();
    $("searchHere").hidden = true;
  }

  function applyInput() {
    clearTimeout(inputTimer);
    query = $("search").value;
    limit = 24;
    render({ reframe: !!query.trim() && !filters.bounds, resetScroll: true });
  }

  function placeURL(id) {
    const url = new URL(offlineFile ? onlineUrl : location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("shop", id);
    return url.href;
  }

  function writeSelection(id) {
    if (offlineFile) return;
    const url = new URL(location.href);
    const hadShop = url.searchParams.has("shop");
    if (id) url.searchParams.set("shop", id);
    else url.searchParams.delete("shop");
    if (url.href === location.href) return;
    try {
      const method = id && !hadShop ? "pushState" : "replaceState";
      history[method]({ atlasDetail: Boolean(id && (!hadShop || history.state?.atlasDetail)) }, "", url);
    } catch { /* Private web views may restrict history changes. */ }
  }

  function selectItem(id, updateURL = true) {
    const p = pById(id);
    if (!p) return;
    if (!selected) {
      beforeFocus = document.activeElement;
      if (mobile.matches) paneBeforeDetail = document.body.dataset.pane;
    }
    if (mobile.matches) {
      $("search").blur();
      setPane("map");
    }
    selected = p.id;
    if (updateURL) writeSelection(selected);
    document.body.classList.add("has-detail");
    $("searchHere").hidden = true;
    $("pickText").textContent = "换一家";
    detail(p);
    $("detail").scrollTop = 0;
    markSelected();
    map.focus(p, $("detail").getBoundingClientRect());
    if (beforeFocus?.matches(":focus-visible")) $("detail").querySelector(".detail-close").focus({ preventScroll: true });
  }

  function markSelected() {
    document.querySelectorAll(".place-row").forEach(row =>
      row.classList.toggle("is-selected", row.dataset.row === selected));
  }

  function closeDetail(updateURL = true) {
    if (!selected) return;
    selected = null;
    $("detail").hidden = true;
    $("pickText").textContent = "帮我挑一家";
    document.body.classList.remove("has-detail");
    if (updateURL) writeSelection(null);
    if (mobile.matches && paneBeforeDetail) setPane(paneBeforeDetail);
    paneBeforeDetail = null;
    map.clearSelection();
    markSelected();
    if (beforeFocus?.isConnected && !beforeFocus.matches("input")) beforeFocus.focus({ preventScroll: true });
    beforeFocus = null;
  }

  function readSelection() {
    const id = new URL(location.href).searchParams.get("shop");
    if (!id) {
      closeDetail(false);
      return;
    }
    const p = pById(id);
    if (!p) {
      closeDetail(false);
      writeSelection(null);
      toast("这家店已不在当前收藏中，看看其他店吧");
      return;
    }
    if (!current.some(item => item.id === p.id)) {
      if (view !== "explore") setView("explore");
      resetFilters();
    }
    selectItem(p.id, false);
  }

  function toggleWant(p) {
    if (!p) return;
    const had = wants.has(p.id);
    if (had) wants.delete(p.id);
    else wants.add(p.id);
    const ok = save("want." + p.id, had ? null : "1");
    if (view === "saved") render();
    else {
      header();
      drawRows();
    }
    if (selected === p.id) detail(p);
    if (ok) toast(had ? "已从想吃清单移除" : "已记进想吃清单");
  }

  function detail(p) {
    if (!p) return;
    const el = $("detail");
    const oldFocus = el.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    const has = wants.has(p.id);
    const tags = p.categories.map(c => `<span class="tag">${esc(c)}</span>`);
    if (p.cost) tags.push(`<span class="tag">人均 ${priceText(p)}</span>`);
    if (p.score > 0) tags.push(`<span class="tag score-text">${icon("star")}老庄 ${p.score.toFixed(1)}</span>`);
    if (p.importedScore > 0) tags.push(`<span class="tag">收藏导入 ${p.importedScore.toFixed(1)}</span>`);
    if (p.amapScore > 0) tags.push(`<span class="tag">高德 ${p.amapScore.toFixed(1)}</span>`);
    const hoursSource = p.hoursSource === "我填的" ? "老庄填写" : p.hoursSource;
    const address = p.address ? `<span>${esc(p.address)}</span>
      <button class="text-action" type="button" data-action="copy-address" data-id="${esc(p.id)}" aria-label="复制地址">${icon("copy")}复制</button>` :
      "<span>暂缺门牌地址，可用地图坐标导航</span>";
    el.innerHTML = `<div class="detail-top">
        ${categoryTile(p)}
        <div class="detail-title"><div class="detail-kicker">${esc(p.region || p.locality)}</div><h2>${esc(p.name)}</h2></div>
        <button type="button" class="detail-close icon-btn" data-action="close-detail" aria-label="关闭店铺详情">${icon("x")}</button>
      </div>
      <div class="detail-content">
        <div class="detail-chips">${tags.join("")}</div>
        ${p.review ? `<p class="review"><small>老庄点评</small>${esc(p.review)}</p>` : ""}
        <div class="detail-line address-line">${icon("pin")}${address}</div>
        <div class="detail-line hours-line">${icon("clock")}<div>
          <div class="place-status">${statusLine(p, true)}</div>
          ${p.hours ? `<div class="schedule-text">${esc(p.hours)}${hoursSource ? "（" + esc(hoursSource) + "）" : ""}</div>` : ""}
        </div></div>
        <p class="detail-line distance-line">${icon("locate")}<span>距${distanceLabel}直线 ${distanceText(p.distance)}</span></p>
      </div>
      <div class="detail-actions">
        <button type="button" class="solid-btn" data-action="route" data-id="${esc(p.id)}">${icon("route")}怎么走</button>
        <button type="button" class="detail-tool ${has ? "is-saved" : ""}" data-action="want" data-id="${esc(p.id)}" aria-pressed="${has}">${icon("bookmark")}${has ? "已想吃" : "想吃"}</button>
        <button type="button" class="detail-tool" data-action="meal" data-id="${esc(p.id)}">${icon("calendar")}${chooseFor ? "选为" + mealNames[chooseFor] : "排一餐"}</button>
        <button type="button" class="detail-tool" data-action="share" data-id="${esc(p.id)}">${icon("share")}分享</button>
      </div>`;
    el.hidden = false;
    if (oldFocus) el.querySelector(`[data-action="${oldFocus}"]`)?.focus({ preventScroll: true });
  }

  function showModal(title, html, footer = "") {
    $("modalTitle").textContent = title;
    $("modalBody").innerHTML = html;
    $("modalBody").scrollTop = 0;
    $("modalFooter").innerHTML = footer;
    $("modalFooter").hidden = !footer;
    if (!$("modal").open) $("modal").showModal();
  }

  function shareModal(p) {
    const url = placeURL(p.id);
    showModal("分享店铺", `<div class="share-place">${categoryTile(p)}<div><h3>${esc(p.name)}</h3>
        <p>${esc(p.region)}${p.address ? " · " + esc(p.address) : ""}</p></div></div>
      <div class="choice-list">
        <button type="button" data-action="copy-link" data-id="${esc(p.id)}">${icon("link")}复制店铺链接<small>打开直达这家店</small></button>
        <button type="button" data-action="copy-place" data-id="${esc(p.id)}">${icon("copy")}复制店名和${p.address ? "地址" : "坐标"}</button>
        ${navigator.share && !offlineFile ? `<button type="button" data-action="native-share" data-id="${esc(p.id)}">${icon("share")}系统分享</button>` : ""}
      </div><a class="share-url" href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>`);
  }

  async function copyText(text, success) {
    try {
      await navigator.clipboard.writeText(text);
      if ($("modal").open) $("modal").close();
      toast(success);
    } catch {
      showModal("手动复制", `<p class="dialog-sub">长按或选中下方内容即可复制。</p>
        <textarea id="copyFallback" class="copy-fallback" readonly aria-label="待复制内容">${esc(text)}</textarea>`);
      $("copyFallback").focus();
      $("copyFallback").select();
    }
  }

  function addressOf(p) {
    if (!p.address) return [p.region, "高德坐标（经度，纬度）" + p.lng + ", " + p.lat].filter(Boolean).join("\n");
    const address = p.address || "";
    const city = p.city && !address.startsWith(p.city) ? p.city : "";
    const district = p.neighbourhood && !address.includes(p.neighbourhood) ? p.neighbourhood : "";
    return city + district + address;
  }

  function shareNative(p) {
    navigator.share({ title: p.name + " · 老庄食图", text: p.name, url: placeURL(p.id) })
      .then(() => $("modal").close())
      .catch(error => { if (error.name !== "AbortError") shareModal(p); });
  }


  function regionOptions(value) {
    const groups = [["城市", catalog.cities], ["区县", catalog.areas]];
    return `<option value="">不限地区</option>${groups.map(([label, entries]) =>
      `<optgroup label="${label}">${entries.map(([name, n]) =>
        `<option value="${esc(name)}" ${name === value ? "selected" : ""}>${esc(name)}（${n}）</option>`
      ).join("")}</optgroup>`).join("")}`;
  }

  function optionsList(key, entries, value, quick = false) {
    return `<div class="filter-options">${entries.map(([id, label, n]) =>
      `<button type="button" class="filter-option ${value === id ? "active" : ""}"
        aria-pressed="${value === id}" data-action="${quick ? "single-filter" : "draft-filter"}" data-key="${key}" data-value="${esc(id)}">
        ${esc(label)}${n == null ? "" : `<span>${n}</span>`}</button>`).join("")}</div>`;
  }

  function cuisineOptions(value, quick) {
    return optionsList("choice", [["", "全部", catalog.places.length], ...catalog.cuisines.map(([c, n]) => [c, c, n])], value, quick);
  }

  function budgetOptions(value, quick) {
    return optionsList("budget", budgets.map(b => [b.id, b.label]), value, quick);
  }

  function regionModal() {
    const group = (title, entries) => `<fieldset class="filter-group"><legend>${title}</legend>
      ${optionsList("area", entries.map(([a, n]) => [a, a, n]), filters.area, true)}</fieldset>`;
    showModal("选择地区", `<div class="region-all">
      ${optionsList("area", [["", "全部地区", catalog.places.length]], filters.bounds ? null : filters.area, true)}
      <button class="text-action" data-action="locate" type="button">${icon("locate")}用我的位置</button></div>
      ${group("区县", catalog.areas)}${group("城市", catalog.cities)}`);
  }

  function filtersModal(reset = false) {
    draft = { ...(reset ? defaults : filters) };
    const areaOptions = `<div class="dialog-select"><select id="areaSelect">${regionOptions(draft.area)}</select>${icon("down")}</div>`;
    showModal("筛选店铺", `<fieldset class="filter-group">
        <label class="select-label" for="areaSelect">所在地区</label>${areaOptions}
        ${draft.bounds ? '<label class="check-label"><input id="keepBounds" type="checkbox" checked>仅看选中的地图区域</label>' : ""}
      </fieldset>
      <fieldset class="filter-group"><legend>人均参考价</legend>${budgetOptions(draft.budget, false)}</fieldset>
      <fieldset class="filter-group"><legend>菜系与类型</legend>${cuisineOptions(draft.choice, false)}</fieldset>
      <div class="checks">
        <label class="check-label"><input id="openOnly" type="checkbox" ${draft.open ? "checked" : ""}>只看营业时段内的店</label>
        <label class="check-label"><input id="reviewedOnly" type="checkbox" ${draft.reviewed ? "checked" : ""}>只看有老庄评分或点评的店</label>
      </div>`,
      `<button class="neutral-btn" type="button" data-action="reset-draft">重置条件</button>
       <button class="solid-btn" type="button" data-action="apply-filters" id="applyFilters"></button>`);
    updateDraftCount();
  }

  function updateDraftCount() {
    if (!draft || !$("applyFilters")) return;
    draft.area = $("areaSelect").value;
    draft.open = $("openOnly").checked;
    draft.reviewed = $("reviewedOnly").checked;
    draft.bounds = $("keepBounds")?.checked && !draft.area ? filters.bounds : null;
    const count = filter(catalog.places, draft, query).length;
    $("applyFilters").textContent = "查看 " + count + " 家店";
  }

  function chooseFilter(button) {
    const { key, value, action } = button.dataset;
    if (action === "single-filter") {
      $("modal").close();
      if (key === "area") closeDetail();
      if (view !== "explore") setView("explore");
      const next = { ...filters, [key]: value };
      if (key === "area") next.bounds = null;
      applyFilters(next);
      return;
    }
    draft[key] = value;
    button.parentElement.querySelectorAll("button").forEach(option => {
      option.classList.toggle("active", option === button);
      option.setAttribute("aria-pressed", String(option === button));
    });
    updateDraftCount();
  }

  function routeModal(p, from) {
    if (!p) return;
    const modes = [["walk", "步行"], ["bus", "公交"], ["car", "驾车"], ["ride", "骑行"]];
    const links = modes.map(([mode, label]) => {
      const url = new URL("https://uri.amap.com/navigation");
      if (from) url.searchParams.set("from", [from.lng, from.lat, from.name].join(","));
      url.searchParams.set("to", [p.lng, p.lat, p.name].join(","));
      url.searchParams.set("mode", mode);
      url.searchParams.set("coordinate", "gaode");
      return `<a href="${esc(url.href)}" target="_blank" rel="noopener">${icon("route")}${label}
        <small>${mode === "ride" ? "手机高德地图" : "高德地图"}${icon("arrow")}</small></a>`;
    }).join("");
    const destination = from ? `午餐 · ${esc(from.name)}<br>晚餐 · ${esc(p.name)}` : "前往 " + esc(p.name);
    showModal(from ? "两店路线" : "怎么走", `<p class="dialog-sub">${destination}</p><div class="choice-list">${links}</div>`);
  }

  function addMeal(slot, p) {
    if (!mealNames[slot] || !p) return;
    if (plan.date !== today()) plan = emptyPlan();
    plan[slot] = p.id;
    const ok = save(slot, JSON.stringify({ date: plan.date, id: p.id }));
    if ($("modal").open) $("modal").close();
    setView("plan");
    if (ok) toast("已安排为今天的" + mealNames[slot]);
  }

  function mealModal(p) {
    if (chooseFor) return addMeal(chooseFor, p);
    if (plan.date !== today()) plan = emptyPlan();
    showModal("安排一餐", `<p class="dialog-sub">把 ${esc(p.name)} 放进今天的计划。</p>
      <div class="choice-list">${Object.entries(mealNames).map(([slot, label]) =>
        `<button type="button" data-action="assign-meal" data-slot="${slot}" data-id="${esc(p.id)}">
          ${icon(slot === "lunch" ? "sun" : "moon")}${label}<small>${pById(plan[slot]) ? "替换已选店铺" : "待安排"}</small></button>`
      ).join("")}</div>`);
  }

  function locate() {
    if ($("modal").open) $("modal").close();
    if (!navigator.geolocation) {
      toast("这个浏览器暂时无法定位，可按地区找店");
      return;
    }
    const button = document.querySelector('.map-tools [data-action="locate"]');
    if (button.disabled) return;
    button.disabled = true;
    toast("正在获取当前位置…");
    navigator.geolocation.getCurrentPosition(pos => {
      button.disabled = false;
      origin = [pos.coords.latitude, pos.coords.longitude];
      sort = $("sort").value = "distance";
      closeDetail();
      filters.area = "";
      filters.bounds = null;
      limit = 24;
      render({ resetScroll: true });
      map.locate(origin);
      $("searchHere").hidden = true;
      toast("已按离你最近排序");
    }, error => {
      button.disabled = false;
      toast(error.code === 1 ? "未获得定位权限，可按地区找店" : "暂时无法定位，请试试地区筛选");
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 90000 });
  }

  function chooseOne() {
    const possible = current.filter(p => p.mealPick && p.id !== selected);
    if (!possible.length) {
      if (selected) toast("这些条件下只有这一家可选");
      return;
    }
    const nearby = map.visible(possible);
    const pool = nearby.length ? nearby : possible;
    const open = pool.filter(p => p.availability.open);
    const choices = open.length ? open : pool;
    selectItem(choices[Math.floor(Math.random() * choices.length)].id);
  }

  function searchHere() {
    if (view !== "explore" || selected) return;
    const bounds = map.bounds();
    $("searchHere").hidden = true;
    applyFilters({ ...filters, area: "", bounds });
    if (mobile.matches) setPane("split");
    toast(current.length ? "这片区域找到 " + current.length + " 家店" : "这片区域没有符合条件的店");
  }

  function about() {
    const stamp = syncState?.observedAt && localStamp(syncState.observedAt);
    const when = offlineFile ? "离线版保存了北京时间 " + (stamp || "最近一次核对") + " 的收藏。导航和获取新收藏需要联网。" : stamp ?
      "最近核对原收藏的时间为北京时间 " + stamp + "。同步可能有延迟，完成后会自动显示新结果。" : "正在显示随地图附带的收藏。";
    const count = catalog.places.filter(p => p.reviewed).length;
    showModal("关于老庄食图", `<p class="source-info">店铺资料来自老庄分享的《想去吃啥 · 老庄的收藏美食地图》。${when}</p>
      <p class="source-info">原收藏共 ${catalog.places.length + catalog.archived} 条。这里展示 ${catalog.places.length} 家餐食和茶咖，${count} 家带有老庄评分或点评。</p>
      <p class="source-info">营业状态按记录时段和北京时间估算，节假日可能有变化。人均为高德参考价。距离按直线计算，地区中心取该地区收藏点的范围中心。</p>
      <p class="source-info">菜系插画由 AI 绘制。部分区县按店铺坐标和公开区划边界补充。</p>
      <p class="source-info">想吃清单和两餐计划保存在当前浏览器。分享链接只包含店铺编号。</p>
      <div class="choice-list">
        ${offlineFile ? `<a href="${onlineUrl}" target="_blank" rel="noopener">${icon("map")}打开网页版</a>` : ""}
        ${!offlineFile ? `<button type="button" data-action="refresh-catalog">${icon("layers")}读取最近同步结果</button>` : ""}
        ${!offlineFile ? `<a href="./food-map-offline.html" download="老庄食图-离线版.html">${icon("download")}下载离线地图<small>浏览器打开</small></a>` : ""}
        <a href="${esc(sourceUrl)}" target="_blank" rel="noopener">${icon("map")}查看原收藏</a>
      </div>
      <p class="credits">街区地图来自 <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>、OpenFreeMap 和 OpenMapTiles，采用 <a href="${onlineUrl}assets/basemap-license.txt" target="_blank" rel="noopener">ODbL 许可</a>。全国概览来自 Natural Earth。</p>`);
  }

  function groupModal(ids) {
    const matches = ids.map(pById).filter(Boolean);
    showModal("这里有 " + matches.length + " 家店", `<div class="choice-list group-list">${matches.map(p =>
      `<button type="button" data-action="pick-group-place" data-id="${esc(p.id)}">${categoryTile(p)}<span>${esc(p.name)}
        <small>${esc(p.address || p.locality)}</small></span></button>`).join("")}</div>`);
  }


  function mobileSearch() {
    if (view !== "explore") setView("explore");
    if (selected) closeDetail();
    setPane("list");
    $("search").focus({ preventScroll: true });
  }

  function toggleList() {
    if (view !== "explore") return;
    $("search").blur();
    setPane(isMobilePane("list") ? "split" : "list");
  }

  function switchPane() {
    if (isMobilePane("map")) setPane(view === "explore" ? "split" : "list");
    else setPane("map");
  }

  const actions = {
    "about": about,
    "refresh-catalog": () => { $("modal").close(); refreshCatalog(true); },
    "open": (b, p) => selectItem(p.id),
    "want": (b, p) => toggleWant(p),
    "regions": regionModal,
    "cuisines": () => showModal("选择菜系", cuisineOptions(filters.choice, true)),
    "budgets": () => showModal("人均参考价", budgetOptions(filters.budget, true)),
    "open-now": () => applyFilters({ ...filters, open: !filters.open }),
    "reviewed": () => applyFilters({ ...filters, reviewed: !filters.reviewed }),
    "filters": () => filtersModal(),
    "single-filter": chooseFilter,
    "draft-filter": chooseFilter,
    "reset-draft": () => filtersModal(true),
    "apply-filters": () => {
      updateDraftCount();
      const next = draft;
      $("modal").close();
      applyFilters(next);
    },
    "clear-filters": () => applyFilters({ ...defaults }),
    "clear-region": () => applyFilters({ ...filters, bounds: null, area: "" }),
    "clear-origin": () => {
      origin = null;
      map.removeLocation();
      render({ resetScroll: true });
      if (selected) detail(pById(selected));
      else if (!filters.area && !filters.bounds && !query) map.home();
    },
    "reset": resetFilters,
    "pick-group-place": (b, p) => { $("modal").close(); selectItem(p.id); },
    "close-detail": () => {
      if (history.state?.atlasDetail && selected) history.back();
      else closeDetail();
    },
    "browse": () => setView("explore"),
    "pick": chooseOne,
    "route": (b, p) => routeModal(p),
    "meal-route": () => routeModal(pById(plan.dinner), pById(plan.lunch)),
    "share": (b, p) => shareModal(p),
    "copy-address": (b, p) => copyText(addressOf(p), "已复制地址"),
    "copy-link": (b, p) => copyText(placeURL(p.id), "已复制店铺链接，可直接发给朋友"),
    "copy-place": (b, p) => copyText(p.name + "\n" + addressOf(p), "已复制店名和地址"),
    "native-share": (b, p) => shareNative(p),
    "meal": (b, p) => mealModal(p),
    "assign-meal": (b, p) => addMeal(b.dataset.slot, p),
    "find-meal": b => {
      setView("explore");
      resetFilters();
      chooseFor = b.dataset.slot;
      context();
      if (mobile.matches) setPane("list");
    },
    "clear-meal": b => {
      const slot = b.dataset.slot;
      plan[slot] = null;
      save(slot, null);
      render();
    },
    "cancel-meal-search": () => setView("plan"),
    "fit": () => {
      closeDetail();
      $("searchHere").hidden = true;
      if (current.length) map.fit(current);
      else toast("当前没有可以展示的店铺");
    },
    "home-map": () => {
      closeDetail();
      if (view === "explore") applyFilters({ ...filters, area: "", bounds: null });
      map.home();
      $("searchHere").hidden = true;
    },
    "zoom-in": () => map.zoom(1),
    "zoom-out": () => map.zoom(-1),
    "locate": locate,
    "search-here": searchHere,
    "mobile-search": mobileSearch,
    "list-map": () => {
      $("search").blur();
      setPane(view === "explore" ? "split" : "map");
      if (current.length && !map.anyVisible(current)) map.fit(current);
    },
    "switch-pane": switchPane,
    "toggle-list": toggleList,
    "retry": () => location.reload()
  };

  function setupEvents() {
    for (const type of ["pointerover", "pointerout", "focusin", "focusout"]) {
      $("results").addEventListener(type, event => {
        const row = event.target.closest(".place-row");
        if (!row || row.contains(event.relatedTarget)) return;
        map.highlight(row.dataset.row, type === "pointerover" || type === "focusin");
      });
    }
    document.addEventListener("click", event => {
      const b = event.target.closest("button,a");
      if (!b) return;
      if (b.matches(".brand")) {
        event.preventDefault();
        setView("explore");
        resetFilters();
        return;
      }
      if (b.matches(".nav button")) {
        if (b.dataset.view === view && mobile.matches && view !== "explore" && !selected) switchPane();
        else setView(b.dataset.view);
        return;
      }
      const action = b.dataset.action;
      if (!action || !Object.hasOwn(actions, action)) return;
      const p = pById(b.dataset.id);
      if (b.dataset.id && !p) {
        if ($("modal").open) $("modal").close();
        toast("这家店已不在当前收藏中");
        return;
      }
      actions[action](b, p);
    });
    $("search").addEventListener("input", event => {
      clearTimeout(inputTimer);
      $("clearSearch").hidden = !event.target.value;
      $("searchKey").hidden = !!event.target.value;
      if (!event.isComposing) inputTimer = setTimeout(applyInput, 80);
    });
    $("search").addEventListener("compositionend", applyInput);
    $("search").addEventListener("focus", () => {
      if (isMobilePane("split")) setPane("list");
    });
    $("search").addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.isComposing) {
        applyInput();
        $("search").blur();
      }
    });
    $("clearSearch").addEventListener("click", () => {
      $("search").value = "";
      applyInput();
      $("search").focus({ preventScroll: true });
    });
    $("sort").addEventListener("change", () => {
      sort = $("sort").value;
      limit = 24;
      render({ resetScroll: true });
    });
    $("moreResults").addEventListener("click", () => { limit += 24; drawRows(); });
    $("modal").addEventListener("change", event => {
      if (!draft) return;
      if (event.target.id === "areaSelect" && $("keepBounds")) $("keepBounds").checked = false;
      if (event.target.id === "keepBounds" && event.target.checked) $("areaSelect").value = "";
      updateDraftCount();
    });
    $("modal").addEventListener("close", () => { draft = null; });
    $("modal").addEventListener("click", event => {
      if (event.target !== $("modal")) return;
      const r = $("modal").getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) $("modal").close();
    });
    document.addEventListener("keydown", event => {
      if ($("modal").open || event.isComposing) return;
      if (event.key === "Escape") {
        if (selected) actions["close-detail"]();
        else if (isMobilePane("list") && view === "explore") setPane("split");
      }
      if (event.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        event.preventDefault();
        if (view !== "explore") setView("explore");
        if (mobile.matches) mobileSearch();
        else $("search").focus();
      }
    });
    window.addEventListener("popstate", () => {
      if ($("modal").open) $("modal").close();
      if (ready) readSelection();
    });
    window.addEventListener("resize", () => map.resize(), { passive: true });
    window.addEventListener("storage", event => {
      if (event.key !== null && !event.key.startsWith(storageKey)) return;
      readLocal();
      if (!ready) return;
      render();
      if (selected) detail(pById(selected));
    });
    mobile.addEventListener("change", () => {
      closeDetail();
      setPane(mobile.matches && view !== "explore" ? "list" : "split");
    });
    const grip = $("sheetGrip");
    let startY = null;
    grip.addEventListener("pointerdown", event => {
      startY = event.clientY;
      grip.setPointerCapture(event.pointerId);
    });
    grip.addEventListener("pointerup", event => {
      if (startY === null) return;
      const delta = event.clientY - startY;
      startY = null;
      if (Math.abs(delta) < 12) return;
      $("search").blur();
      setPane(delta < 0 ? "list" : isMobilePane("list") ? "split" : "map");
      const suppressTap = event => event.stopPropagation();
      grip.addEventListener("click", suppressTap, { once: true });
      setTimeout(() => grip.removeEventListener("click", suppressTap), 350);
    });
    grip.addEventListener("pointercancel", () => { startY = null; });
    if (window.ResizeObserver) {
      const resize = new ResizeObserver(entries => {
        if (!$("detail").hidden) {
          const height = entries[0].target.getBoundingClientRect().height;
          $("mapPane").style.setProperty("--detail-height", height + "px");
        }
      });
      resize.observe($("detail"));
    }
  }

  function start(data, cached = false) {
    const next = prepare(data, geo);
    const firstLoad = !ready;
    catalog = next;
    syncState = data._sync || null;
    cachedView = cached;
    ready = true;
    if (filters.choice && !catalog.cuisines.some(([name]) => name === filters.choice)) filters.choice = "";
    if (filters.area && ![...catalog.areas, ...catalog.cities].some(([name]) => name === filters.area)) filters.area = "";
    updateHours();
    map.setCatalog(catalog.places);
    render();
    if (firstLoad) readSelection();
    else if (selected) {
      const p = pById(selected);
      detail(p);
      map.focus(p, $("detail").getBoundingClientRect());
    }
    if (syncState && !cachedView) {
      try { localStorage.setItem(catalogCache, JSON.stringify(data)); } catch { /* Optional cache. */ }
    }
  }

  async function refreshCatalog(manual = false) {
    if (offlineFile || refreshing || (!manual && document.hidden)) return;
    refreshing = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch("./sync-status.json", { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("status");
      const latest = await response.json();
      if (!latest.revision || !Number.isFinite(Date.parse(latest.observedAt)) ||
          Date.parse(latest.observedAt) < Date.parse(syncState?.observedAt)) throw new Error("status");
      if (latest.revision !== syncState?.revision) {
        const next = await readAtlasData("places", latest.revision);
        if (next._sync?.revision !== latest.revision || next.sourceCount !== latest.sourceCount) throw new Error("pending update");
        start({ ...next, _sync: latest });
        toast("已载入新收藏，共 " + catalog.places.length + " 家店");
      } else {
        cachedView = false;
        syncState = latest;
        header();
        if (manual) toast("最近核对时间 " + localStamp(latest.observedAt));
      }
    } catch {
      if (manual) toast("暂时无法检查更新，已保留现有地图");
    } finally {
      clearTimeout(timeout);
      refreshing = false;
    }
  }

  async function openCatalog() {
    let cached;
    if (!offlineFile) {
      try { cached = JSON.parse(localStorage.getItem(catalogCache) || "null"); } catch { /* Optional. */ }
    }
    try {
      const snapshot = await readAtlasData("places");
      if (Date.parse(cached?._sync?.observedAt) > Date.parse(snapshot?._sync?.observedAt)) {
        try {
          start(cached, true);
          refreshCatalog();
          return;
        } catch { /* Use the downloaded copy if the stored copy is damaged. */ }
      }
      start(snapshot);
      return;
    } catch { /* Prefer the last successful import on this device. */ }
    if (!offlineFile) {
      try {
        if (cached?._sync) {
          start(cached, true);
          toast("已显示上次成功同步的收藏");
          return;
        }
      } catch { /* Try the public fallback. */ }
      try {
        start(await readAtlasData("seed"), true);
        toast("已显示随地图附带的收藏");
        return;
      } catch { /* Show a retry button below. */ }
    }
    $("coverStats").textContent = "店铺资料暂未加载";
    $("results").innerHTML = empty("map", "店铺资料暂未加载", "检查网络连接后再试一次。", "retry", "重新加载");
    $("pickButton").disabled = true;
  }

  hydrate();
  readLocal();
  const map = geo.create({
    onSelect: id => selectItem(id), onGroup: groupModal, onBlank: () => closeDetail(),
    onExplore: () => { if (view === "explore" && !selected && ready) $("searchHere").hidden = false; },
    iconFor: p => dishOf(p)[1]
  });
  setupEvents();
  openCatalog();
  setInterval(tick, 30000);
  if (!offlineFile) {
    setInterval(() => refreshCatalog(), 120000);
    window.addEventListener("online", () => refreshCatalog());
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) { tick(); refreshCatalog(); }
    });
  }
})();
