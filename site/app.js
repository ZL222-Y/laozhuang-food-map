"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const {icon,hydrate} = window.FoodIcons;
  const geo = window.FoodAtlasMap;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const flat = s => String(s || "").toLowerCase().normalize("NFKC").replace(/[\s()（）·•、，,]/g,"");
  const byChinese = new Intl.Collator("zh-Hans-CN",{numeric:true});
  const themes = {
    "川菜":["pepper","#a44c35","#f7e4d9"],"火锅":["pot","#a94c36","#f7e1d8"],"面食":["noodles","#996c27","#f5ecd6"],
    "小吃":["dumpling","#847132","#f4eedb"],"烧烤":["skewer","#995737","#f1e5d9"],"串串":["skewer","#a25039","#f4e5d9"],
    "鱼鲜":["fish","#386f70","#dfefeb"],"海鲜":["fish","#356c79","#e0edf0"],"咖啡":["cup","#75563b","#eee4d7"],
    "茶馆":["cup","#497454","#e4efdf"],"汤锅":["pot","#557548","#e8efdd"],"日料":["fish","#6d687e","#e9e7f0"]
  };
  const defaultTheme = ["bowl","#63774c","#e8eddc"];
  const theme = p => themes[p.categories[0]] || defaultTheme;
  const sourceUrl = "https://meal-map-workbench.app.workbuddy.host/?sharecode=5FNW4XRI2R&d=1216";
  const onlineUrl = "https://zl222-y.github.io/laozhuang-food-map/";
  const mobile = matchMedia("(max-width: 700px)");
  const storageKey="laozhuang-food-atlas.v1.";
  const todayKey = () => {const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");};
  const wants=new Set();
  let plan={date:todayKey(),lunch:null,dinner:null};
  function readLocal() {
    try {
      const day=todayKey(), prefix=storageKey+"want.";
      const nextWants=[];
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);
        if(key?.startsWith(prefix))nextWants.push(key.slice(prefix.length));
      }
      const nextPlan={date:day,lunch:null,dinner:null};
      for(const slot of ["lunch","dinner"]){
        const entry=JSON.parse(localStorage.getItem(storageKey+slot)||"null");
        if(entry?.date===day)nextPlan[slot]=entry.id;
      }
      wants.clear();nextWants.forEach(id=>wants.add(id));plan=nextPlan;
    }catch{ /* Browsers with storage disabled retain the in-memory session. */ }
  }
  readLocal();
  let places=[],byId=new Map(),cats=[],areas=[],current=[],rawTotal=0,archiveNames=[],updated="";
  let syncState=null,refreshing=false,cachedView=false;
  const offlineFile=location.protocol==="file:",catalogCache="food-atlas.last-good";
  let view="explore",choice="",area="",reviewed=false,query="",sort="distance",selected=null,origin=null,limit=24;
  let map,filterDraft=null,chooseFor=null,paneBeforeDetail=null,toastTimer=0,inputTimer=0;
  const pById = id => byId.get(String(id));
  const dateDisplay = value => String(value||"").slice(0,10).replaceAll("-",".");
  const isReviewed = p => !!p.review || p.score>0;
  const viewNames = {explore:"店铺索引",saved:"想吃清单",plan:"两餐计划"};
  const mealNames={lunch:"午餐",dinner:"晚餐"};
  hydrate();
  function localStamp(iso) {
    if(!iso)return "";
    const dt=new Date(iso);
    return Number.isFinite(+dt)?new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(dt):"";
  }

  function toast(text) {
    const el=$("toast"); el.textContent=text;el.classList.add("on");
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("on"),2500);
  }
  function save(key,value) {
    try {if(value===null)localStorage.removeItem(storageKey+key);else localStorage.setItem(storageKey+key,value);return true;}
    catch {toast("当前浏览器仅在本次打开期间保留记录。");return false;}
  }
  function resetPlanDate() {if(plan.date!==todayKey())plan={date:todayKey(),lunch:null,dinner:null};}
  function km(m) {
    if(!Number.isFinite(m))return "";
    if(m<995) return Math.max(10,Math.round(m/10)*10)+" 米";
    return (m<10000?(m/1000).toFixed(1):Math.round(m/1000))+" 公里";
  }
  function categoryTile(p) {
    const [name,hue,tint]=theme(p);
    return `<span class="category-tile" style="--hue:${hue};--tint:${tint}">${icon(name)}</span>`;
  }
  function sortList(a,b) {
    if(sort==="score")return (b.score||0)-(a.score||0) || (isReviewed(b)-isReviewed(a)) || a.distance-b.distance;
    if(sort==="saved")return String(b.savedAt||"").localeCompare(String(a.savedAt||"")) || a.distance-b.distance;
    return a.distance-b.distance || byChinese.compare(a.name,b.name);
  }
  function scope() {
    resetPlanDate();
    if(view==="saved")return places.filter(p=>wants.has(p.id));
    if(view==="plan")return [...new Set([plan.lunch,plan.dinner])].map(pById).filter(Boolean);
    return places;
  }
  function filtered() {
    let list=scope();
    if(view==="explore") {
      const tokens=query.trim().split(/\s+/).map(flat).filter(Boolean);
      list=list.filter(p=>(!choice || p.categories.includes(choice)) && (!area || (p.area || p.city)===area)
        && (!reviewed || isReviewed(p)) && tokens.every(t=>p.searchText.includes(t)));
    }
    return list.slice().sort(sortList);
  }
  function scoreLabel(p) {
    return p.score>0?`<span class="mini-score" title="老庄评分 ${p.score}">${icon("star")}${p.score.toFixed(1)}</span>`:"";
  }
  function row(p) {
    const has=wants.has(p.id), label=has?"从想吃清单移除":"加入想吃清单";
    return `<div class="place-row ${selected===p.id?"is-selected":""}" data-row="${esc(p.id)}">
      <button class="row-main" type="button" data-action="open" data-id="${esc(p.id)}" aria-label="查看${esc(p.name)}">
        ${categoryTile(p)}<span class="place-text"><span class="place-title">${esc(p.name)}</span>
        <span class="place-meta"><span>${esc(p.categories[0]||"餐饮")}</span>${p.area?`<span class="sep">${esc(p.area)}</span>`:""}${scoreLabel(p)}</span></span>
      </button>
      <button class="bookmark-row ${has?"is-saved":""}" type="button" data-action="want" data-id="${esc(p.id)}" aria-label="${label}：${esc(p.name)}" title="${label}" aria-pressed="${has}">${icon("bookmark")}</button>
    </div>`;
  }
  function empty(iconName,title,description,action,label) {
    return `<div class="empty">${icon(iconName)}<h3>${esc(title)}</h3><p>${esc(description)}</p>${action?`<button type="button" class="neutral-btn" data-action="${action}">${label}</button>`:""}</div>`;
  }
  function drawRows() {
    const host=$("results");
    if(view==="plan"){host.innerHTML="";$("moreResults").hidden=true;return;}
    if(current.length)host.innerHTML=current.slice(0,limit).map(row).join("");
    else if(view==="saved")host.innerHTML=empty("bookmark","把想吃的店记在这里","点店名旁的书签，下次打开还能找到。","browse","去逛地图");
    else host.innerHTML=empty("search","没有找到合适的店","试试更短的店名、街道，或清除当前筛选。","reset","清除筛选");
    $("moreResults").hidden=limit>=current.length;
    $("moreResults").textContent="再看 "+Math.min(24,Math.max(0,current.length-limit))+" 家";
  }
  function quickFilters() {
    const quick=["","川菜","火锅","面食"].filter(c=>!c||cats.some(k=>k[0]===c));
    $("quick").innerHTML=quick.map(c=>`<button type="button" class="${choice===c?"active":""}" data-action="cat" data-cat="${esc(c)}" aria-pressed="${choice===c}">${c||"全部"}</button>`).join("");
    $("moreFilters").querySelector("i").hidden=!choice&&!area&&!reviewed;
  }
  function context() {
    const chips=[];
    if(view==="explore"){
      if(chooseFor)chips.push(["cancel-meal-search","正在选"+mealNames[chooseFor]]);
      if(choice && !["川菜","火锅","面食"].includes(choice))chips.push(["clear-cat",choice]);
      if(area)chips.push(["clear-area",area]);
      if(reviewed)chips.push(["clear-reviewed","有老庄点评"]);
    }
    $("context").innerHTML=chips.length?`<div class="context-bar">${chips.map(x=>`<button type="button" data-action="${x[0]}">${esc(x[1])} ×</button>`).join("")}</div>`:"";
  }
  function drawPlan() {
    const target=$("planContent");target.hidden=view!=="plan";if(target.hidden)return;
    const date=new Date().toLocaleDateString("zh-CN",{month:"long",day:"numeric",weekday:"long"});
    target.innerHTML=`<p class="support plan-intro">${esc(date)} · 计划保存在当前浏览器</p>`+Object.entries(mealNames).map(([slot,label])=>{
      const p=pById(plan[slot]);
      return `<section class="meal-card"><h3>${icon(slot==="lunch"?"sun":"moon")}${label}</h3>${p?`<button type="button" class="row-main" data-action="open" data-id="${esc(p.id)}">${categoryTile(p)}<span class="place-text"><span class="place-title">${esc(p.name)}</span><span class="place-meta">${esc([p.area,...p.categories].filter(Boolean).join(" · "))}</span></span></button>`:`<p class="support">还没选好${label}。</p>`}
        <div class="meal-controls"><button type="button" data-action="find-meal" data-slot="${slot}">${p?"换一家":"从收藏中选"}</button>${p?`<button type="button" data-action="clear-meal" data-slot="${slot}">移出计划</button>`:""}</div></section>`;
    }).join("");
  }
  function header() {
    document.body.dataset.view=view;
    document.querySelectorAll(".nav button").forEach(b=>{if(b.dataset.view===view)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");});
    const n=[...wants].filter(id=>byId.has(id)).length;
    $("savedCount").hidden=!n;$("savedCount").textContent=n;
    $("discovery").hidden=view!=="explore";
    $("sortControl").hidden=view==="plan";
    $("listTitle").textContent=viewNames[view];
    const planned=Number(byId.has(plan.lunch))+Number(byId.has(plan.dinner));
    $("resultCount").textContent=view==="plan"?planned+"/2":String(current.length);
    const title=document.querySelector(".editorial-cover h1");
    title.innerHTML=view==="explore"?"今天去哪吃<span>？</span>":view==="saved"?"下次去吃":"今天的两餐";
    const stamp=syncState?.observedAt ? (cachedView?"缓存 · ":"同步于 ")+localStamp(syncState.observedAt) : "收藏手记"+(updated?" · "+dateDisplay(updated):"");
    $("edition").textContent=view==="explore"?stamp:(view==="saved"?"我的想吃清单":"我的用餐计划");
    $("coverStats").textContent=view==="explore"?places.length+" 家店铺  ·  "+cats.length+" 种风味":view==="saved"?"已记下 "+n+" 家 · 本机保存":"已安排 "+planned+" 餐 · 本机保存";
    $("clearSearch").hidden=!query;$("searchKey").hidden=!!query;
    $("pickButton").disabled=!current.some(p=>p.mealPick);
    $("pickButton").hidden=view==="plan";
  }
  function render({reframe=false,forceFit=false}={}) {
    current=filtered();
    if(selected&&!current.some(p=>p.id===selected)) closeDetail();
    header();quickFilters();context();drawRows();drawPlan();map.setItems(current);
    if(reframe && current.length && (forceFit||current.length===1||!map.anyVisible(current)))map.fit(current);
  }
  function setPane(next) {
    document.body.dataset.pane=next;
    const full=next==="map";
    $("mobileSwitch").innerHTML=icon(full?"list":"expand")+"<span>"+(full?"回到店铺列表":"展开地图")+"</span>";
    requestAnimationFrame(()=>{map.resize();if(full && view!=="explore" && !selected && current.length)map.fit(current);});
  }
  function setView(next) {
    if(!(next in viewNames))return;
    closeDetail();chooseFor=null;view=next;limit=24;
    if(mobile.matches)setPane(next==="explore"?"split":"list");
    $("sideScroll").scrollTop=0;
    render({reframe:next!=="explore",forceFit:next!=="explore"});
    if(next==="explore"&&!query&&!area&&!choice)map.home();
  }
  function resetFilters() {
    closeDetail();query="";choice="";area="";reviewed=false;limit=24;$("search").value="";
    render();map.home();
  }
  function applyInput() {
    query=$("search").value;limit=24;
    render({reframe:!!query.trim()});
  }
  function selectItem(id,focusMap=true) {
    const p=pById(id);if(!p)return;
    if(mobile.matches) {
      if(!selected)paneBeforeDetail=document.body.dataset.pane;
      setPane("map");
    }
    selected=id;
    if(focusMap)map.focus(p);else map.select(id);
    document.body.classList.add("has-detail");
    detail(p);drawRows();
  }
  function closeDetail() {
    selected=null;$("detail").hidden=true;document.body.classList.remove("has-detail");map?.select(null);
    if(mobile.matches && paneBeforeDetail){setPane(paneBeforeDetail);paneBeforeDetail=null;}
    const active=document.querySelector(".place-row.is-selected");if(active)active.classList.remove("is-selected");
  }
  function toggleWant(p) {
    if(!p)return;
    const had=wants.has(p.id);if(had)wants.delete(p.id);else wants.add(p.id);
    const ok=save("want."+p.id,had?null:"1");render();
    if(selected===p.id)detail(p);
    if(ok)toast(had?"已从想吃清单移除":"已记进想吃清单");
  }
  function detail(p) {
    const el=$("detail"), has=wants.has(p.id);
    const tags=p.categories.map(c=>`<span class="tag">${esc(c)}</span>`);
    if(p.score>0)tags.push(`<span class="tag score-text">${icon("star")} 老庄 ${p.score.toFixed(1)}</span>`);
    if(p.importedScore>0)tags.push(`<span class="tag">收藏导入 ${p.importedScore.toFixed(1)}</span>`);
    if(p.amapScore>0)tags.push(`<span class="tag">高德 ${p.amapScore.toFixed(1)}</span>`);
    const info=[];
    if(p.address)info.push(["pin",p.address]);
    if(p.hours)info.push(["clock","营业时间 "+p.hours+(p.hoursSource?"（"+p.hoursSource+"）":"")]);
    if(p.cost>0)info.push(["wallet","高德参考人均 ¥"+Number(p.cost.toFixed(1))]);
    const away=km(p.distance);if(away)info.push(["locate",(origin?"距我的位置":"距温江中心")+"直线 "+away]);
    el.innerHTML=`<button type="button" class="detail-close icon-btn" data-action="close-detail" aria-label="关闭店铺详情">${icon("x")}</button>
      <div class="detail-top">${categoryTile(p)}<div><div class="detail-kicker">${esc([p.city,p.area].filter((v,i,a)=>v&&a.indexOf(v)===i).join(" · ")||"收藏店铺")}</div><h2>${esc(p.name)}</h2></div></div>
      <div class="detail-chips">${tags.join("")}</div>
      ${p.review?`<p class="review"><small>老庄点评</small>${esc(p.review)}</p>`:""}
      ${info.map(i=>`<p class="detail-line">${icon(i[0])}<span>${esc(i[1])}</span></p>`).join("")}
      <div class="detail-actions">
        <button type="button" class="solid-btn" data-action="route" data-id="${esc(p.id)}">${icon("route")}怎么走</button>
        <button type="button" class="outline-btn ${has?"is-saved":""}" data-action="want" data-id="${esc(p.id)}" aria-pressed="${has}">${icon("bookmark")}${has?"已想吃":"想吃"}</button>
        <button type="button" class="outline-btn" data-action="meal" data-id="${esc(p.id)}">${icon("calendar")}${chooseFor?"选为"+mealNames[chooseFor]:"排一餐"}</button></div>`;
    el.hidden=false;
  }
  function showModal(title,html) {
    $("modalBody").innerHTML=`<h2 id="modalTitle">${esc(title)}</h2>${html}`;
    if(!$("modal").open)$("modal").showModal();
  }
  function filtersModal() {
    filterDraft={choice,area,reviewed};
    const pills=[["",places.length],...cats];
    showModal("筛选收藏",`<fieldset class="filter-group"><legend>菜系与类型</legend><div class="filter-options">${pills.map(([c,n])=>`<button type="button" class="filter-option ${c===choice?"active":""}" aria-pressed="${c===choice}" data-action="draft-cat" data-cat="${esc(c)}">${esc(c||"全部")}<span>${n}</span></button>`).join("")}</div></fieldset>
      <fieldset class="filter-group"><label class="select-label" for="areaSelect">所在地区</label><div class="dialog-select"><select id="areaSelect"><option value="">所有地区</option>${areas.map(([a,n])=>`<option value="${esc(a)}" ${a===area?"selected":""}>${esc(a)}（${n}）</option>`).join("")}</select>${icon("down")}</div></fieldset>
      <label class="check-label"><input id="reviewedOnly" type="checkbox" ${reviewed?"checked":""}>只看有老庄评分或点评的店</label>
      <div class="dialog-foot"><button class="neutral-btn" type="button" data-action="reset-draft">重置条件</button><button class="solid-btn" type="button" data-action="apply-filters">看筛选结果</button></div>`);
  }
  function updateDraftCat(category) {
    filterDraft.choice=category;
    $("modalBody").querySelectorAll("[data-action=draft-cat]").forEach(el=>{const on=el.dataset.cat===category;el.classList.toggle("active",on);el.setAttribute("aria-pressed",String(on));});
  }
  function routeModal(p) {
    const modes=[["walk","步行"],["bus","公交"],["car","驾车"],["ride","骑行"]];
    const links=modes.map(([mode,label])=>{
      const url=new URL("https://uri.amap.com/navigation");
      url.searchParams.set("to",p.lng+","+p.lat+","+p.name);url.searchParams.set("mode",mode);url.searchParams.set("coordinate","gaode");
      return `<a href="${esc(url.href)}" target="_blank" rel="noopener">${icon("route")}${label}<small>${mode==="ride"?"手机高德地图":"高德地图"}</small></a>`;
    }).join("");
    showModal("怎么走",`<p class="dialog-sub">前往 ${esc(p.name)}。打开高德地图后可确认出发地和路线。</p><div class="choice-list">${links}</div>`);
  }
  function addMeal(slot,p) {
    if(!mealNames[slot]||!p)return;
    resetPlanDate();plan[slot]=p.id;const ok=save(slot,JSON.stringify({date:plan.date,id:p.id}));chooseFor=null;if($("modal").open)$("modal").close();
    setView("plan");if(ok)toast("已安排为今天的"+mealNames[slot]);
  }
  function mealModal(p) {
    if(chooseFor){addMeal(chooseFor,p);return;}
    resetPlanDate();
    showModal("安排一餐",`<p class="dialog-sub">把 ${esc(p.name)} 放进今天的计划。</p><div class="choice-list">${Object.entries(mealNames).map(([slot,label])=>`<button type="button" data-action="assign-meal" data-slot="${slot}" data-id="${esc(p.id)}">${icon(slot==="lunch"?"sun":"moon")}${label}<small>${pById(plan[slot])?"替换已选店铺":"待安排"}</small></button>`).join("")}</div>`);
  }
  function locate() {
    if(!navigator.geolocation){toast("这个浏览器暂时无法定位。你可以按地区筛选。");return;}
    const b=document.querySelector('[data-action="locate"]');b.disabled=true;toast("正在获取当前位置…");
    navigator.geolocation.getCurrentPosition(pos=>{
      b.disabled=false;origin=[pos.coords.latitude,pos.coords.longitude];
      places.forEach(p=>p.distance=geo.metres(origin,p.ll));sort="distance";$("sort").value=sort;
      $("sort").querySelector('[value="distance"]').textContent="离我最近";
      closeDetail();render();map.locate(origin);
      toast("已按距你的位置排序");
    },e=>{b.disabled=false;toast(e.code===1?"未获得定位权限，你仍可按地区或街道找店。":"暂时无法定位，请试试地区筛选。");},
    {enableHighAccuracy:false,timeout:10000,maximumAge:90000});
  }
  function chooseOne() {
    const possible=current.filter(p=>p.mealPick && (current.length===1||p.id!==selected));
    if(!possible.length){const only=current.find(p=>p.mealPick);if(only)selectItem(only.id);return;}
    // When no region is selected, prefer the neighbourhood the reader is exploring.
    const inView=map.visible(possible);
    const pool=inView.length?inView:possible;
    selectItem(pool[Math.floor(Math.random()*pool.length)].id);
  }
  function about() {
    const reviewN=places.filter(isReviewed).length;
    const syncText=offlineFile?"这是下载时的离线版本。":syncState?.observedAt?"最近一次成功核对原图为北京时间 "+localStamp(syncState.observedAt)+"。打开此页后会定期读取最新结果。":syncState?"已载入初始收藏，首次同步后将在这里显示核对时间。":"本次显示 "+esc(updated||"当前")+" 的收藏快照。";
    showModal("关于老庄食图",`<p class="source-info">店铺资料来自老庄分享的《想去吃啥 · 老庄的收藏美食地图》。${syncText}</p>
      <p class="source-info">原收藏共 ${rawTotal} 家。本图可按餐食和茶咖浏览 ${places.length} 家，其中 ${reviewN} 家带有老庄评分或点评。</p>
      ${archiveNames.length?`<details class="archive-list"><summary>原收藏中仅归为酒馆的 ${archiveNames.length} 条记录</summary><ul>${archiveNames.map(n=>`<li>${esc(n)}</li>`).join("")}</ul></details>`:""}
      <p class="source-info">想吃清单与今天的两餐保存在当前浏览器。图上的距离是直线距离，出发前可在高德确认实际路线和营业时间。</p>
      <p class="source-info">温江街图来自 OpenStreetMap、OpenFreeMap 与 OpenMapTiles，全国地形概览来自 Natural Earth。封面为生成的川味主题配图。</p>
      <div class="choice-list">${offlineFile?`<a href="${onlineUrl}" target="_blank" rel="noopener">${icon("map")}打开可同步的网页版</a>`:""}${syncState && !offlineFile?'<button type="button" data-action="refresh-catalog">'+icon("layers")+'读取最近同步结果</button>':""}<a href="${esc(sourceUrl)}" target="_blank" rel="noopener">${icon("map")}查看原收藏</a><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">${icon("layers")}底图数据与许可</a></div>`);
  }
  function groupModal(ids) {
    const matches=ids.map(pById).filter(Boolean);
    showModal("这里有 "+matches.length+" 家店",`<div class="choice-list">${matches.map(p=>`<button type="button" data-action="pick-group-place" data-id="${esc(p.id)}">${icon(theme(p)[0])}${esc(p.name)}</button>`).join("")}</div>`);
  }

  document.addEventListener("click",e=>{
    const b=e.target.closest("button,a");if(!b)return;
    if(b.matches(".brand")){e.preventDefault();setView("explore");return;}
    if(b.matches(".nav button")){setView(b.dataset.view);return;}
    const a=b.dataset.action, p=pById(b.dataset.id), slot=b.dataset.slot;
    if(!a)return;
    switch(a){
      case "about": about();break;
      case "refresh-catalog":$("modal").close();refreshCatalog(true);break;
      case "open": selectItem(p.id);break;
      case "want": toggleWant(p);break;
      case "cat": choice=b.dataset.cat;limit=24;render({reframe:true});break;
      case "filters": filtersModal();break;
      case "draft-cat":updateDraftCat(b.dataset.cat);break;
      case "reset-draft":updateDraftCat("");$("areaSelect").value="";$("reviewedOnly").checked=false;break;
      case "apply-filters":choice=filterDraft.choice;area=$("areaSelect").value;reviewed=$("reviewedOnly").checked;limit=24;$("modal").close();render({reframe:true,forceFit:!!area});break;
      case "reset":resetFilters();break;
      case "clear-area":area="";limit=24;render({reframe:true});break;
      case "clear-cat":choice="";limit=24;render({reframe:true});break;
      case "clear-reviewed":reviewed=false;limit=24;render({reframe:true});break;
      case "pick-group-place":$("modal").close();selectItem(p.id);break;
      case "close-detail":closeDetail();break;
      case "browse":setView("explore");break;
      case "pick":chooseOne();break;
      case "route":routeModal(p);break;
      case "meal":mealModal(p);break;
      case "assign-meal":addMeal(slot,p);break;
      case "find-meal":setView("explore");resetFilters();chooseFor=slot;context();if(mobile.matches)setPane("list");break;
      case "clear-meal":resetPlanDate();plan[slot]=null;save(slot,null);render();break;
      case "cancel-meal-search":chooseFor=null;setView("plan");break;
      case "fit":closeDetail();if(current.length)map.fit(current);else toast("当前没有可以展示的店铺。");break;
      case "home-map":closeDetail();map.home();break;
      case "zoom-in":map.zoom(1);break;
      case "zoom-out":map.zoom(-1);break;
      case "locate":locate();break;
      case "mobile-search":setView("explore");setPane("list");$("search").focus();break;
      case "switch-pane":setPane(document.body.dataset.pane==="map"?"split":"map");break;
      case "retry":location.reload();break;
    }
  });
  $("search").addEventListener("input",()=>{clearTimeout(inputTimer);inputTimer=setTimeout(applyInput,75);});
  $("clearSearch").addEventListener("click",()=>{clearTimeout(inputTimer);$("search").value="";applyInput();$("search").focus();});
  $("sort").addEventListener("change",()=>{sort=$("sort").value;limit=24;render();});
  $("moreResults").addEventListener("click",()=>{limit+=24;drawRows();});
  $("modal").addEventListener("click",e=>{if(e.target!==$("modal"))return;const r=$("modal").getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$("modal").close();});
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!$("modal").open)closeDetail();
    if(e.key==="/"&&!$("modal").open&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){
      e.preventDefault();if(view!=="explore")setView("explore");if(mobile.matches)setPane("list");$("search").focus();
    }
  });
  window.addEventListener("resize",()=>map?.resize(),{passive:true});
  window.addEventListener("storage",e=>{
    if(e.key!==null&&!e.key.startsWith(storageKey))return;
    readLocal();if(!places.length)return;render();if(selected)detail(pById(selected));
  });
  mobile.addEventListener("change",()=>{closeDetail();if(mobile.matches)setPane(view==="explore"?"split":"list");});
  function frequencies(values) {
    const n=new Map();for(const v of values.filter(Boolean))n.set(v,(n.get(v)||0)+1);
    return [...n.entries()].sort((a,b)=>b[1]-a[1]||byChinese.compare(a[0],b[0]));
  }
  function start(data) {
    if(!Array.isArray(data?.places))throw Error("收藏资料不完整");
    archiveNames=[];rawTotal=data.places.length;updated=data.updated||"";syncState=data._sync||null;
    places=data.places.map(v=>{
      const original=Array.isArray(v.categories)?v.categories:[];
      const categories=[...new Set(original.filter(c=>c!=="酒馆"))];
      const p={...v,id:String(v.id),categories,mealPick:!original.includes("酒馆"),lat:Number(v.lat),lng:Number(v.lng),
        score:Number(v.score)||0,importedScore:Number(v.importedScore)||0,amapScore:Number(v.amapScore)||0,cost:Number(v.cost)||0,review:String(v.review||"")};
      if(!categories.length && original.includes("酒馆")){archiveNames.push(p.name);return null;}
      if(!p.name || !Number.isFinite(p.lat)||!Number.isFinite(p.lng))return null;
      p.ll=geo.wgs(p.lat,p.lng);p.distance=geo.metres(origin||geo.home,p.ll);
      p.searchText=flat([p.name,p.address,p.area,p.city,p.review,p.categories.join(" ")].filter(Boolean).join(" "));
      return p;
    }).filter(Boolean);
    byId=new Map(places.map(p=>[p.id,p]));
    cats=frequencies(places.flatMap(p=>p.categories));areas=frequencies(places.map(p=>p.area||p.city));
    if(choice&&!cats.some(([c])=>c===choice))choice="";
    if(area&&!areas.some(([a])=>a===area))area="";
    map.setCatalog(places);render();if(selected)detail(pById(selected));
    if(syncState&&!cachedView){try{localStorage.setItem(catalogCache,JSON.stringify(data));}catch{}}
  }
  async function refreshCatalog(manual=false){
    if(offlineFile || refreshing || (!manual && document.hidden) || !syncState)return;
    refreshing=true;
    try{
      const response=await fetch("./sync-status.json",{cache:"no-store"});
      if(!response.ok)throw Error("status");
      const latest=await response.json();
      if(!latest.revision)throw Error("status");
      if(latest.revision!==syncState.revision){
        const next=await readAtlasData("places",latest.revision);
        if(next._sync?.revision!==latest.revision)throw Error("pending update");
        cachedView=false;start(next);toast("已载入原图最新收藏，共 "+rawTotal+" 条。");
      }else{
        cachedView=false;syncState=latest;header();
        if(manual)toast(latest.observedAt?"已是最近一次同步的结果":"已载入初始收藏");
      }
    }catch{if(manual)toast("暂时无法检查更新，已保留现有地图。");}
    finally{refreshing=false;}
  }
  map=geo.create({onSelect:id=>selectItem(id,false),onGroup:groupModal,onBlank:closeDetail,iconFor:p=>theme(p)[0]});
  if(!offlineFile){
    setInterval(()=>refreshCatalog(),120000);
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)refreshCatalog();});
  }
  readAtlasData("places").then(start).catch(async()=>{
    if(!offlineFile){
      try{const cached=JSON.parse(localStorage.getItem(catalogCache)||"null");if(cached?._sync){cachedView=true;start(cached);toast("已显示上次成功同步的收藏。");return;}}catch{}
      try{const res=await fetch("./assets/seed.json");if(res.ok){const d=await res.json();cachedView=true;start(d);toast("已显示随地图附带的收藏。");return;}}catch{}
    }
    $("coverStats").textContent="店铺资料暂未加载";
    $("results").innerHTML=empty("map","店铺资料暂未加载","请重试，或使用下载的单文件版。","retry","重新加载");
    $("pickButton").disabled=true;
  });
})();
