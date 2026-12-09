"use strict";
window.FoodAtlasMap = (() => {
  const pi = Math.PI;
  const homeGcj = [30.6901, 103.8391];
  const localBox = [103.51, 30.39, 104.31, 30.90];
  const tileSize = 256;
  const localKinds = ["urban", "green", "water", "stream", "street", "rail", "secondary", "primary", "highway"];
  const overviewKinds = ["land", "green", "lake", "water", "stream", "primary"];
  const colors = { land: "#eceee2", urban: "#e8e7da", green: "#c6d9b9", water: "#a7cec6", lake: "#a7cec6", stream: "#98c3ba" };
  const esc = s => String(s ?? "").replace(/[<>&"']/g, c => ({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&#39;"}[c]));

  // AMap uses GCJ-02. Leaflet and the basemap use WGS84.
  function gcjOffset(lat, lng) {
    const x = lng - 105, y = lat - 35;
    const wave = (n, v) => Math.sin(n * v * pi);
    const common = (20 * wave(6, x) + 20 * wave(2, x)) * 2 / 3;
    let dy = -100 + 2*x + 3*y + .2*y*y + .1*x*y + .2*Math.sqrt(Math.abs(x)) + common;
    dy += (20*wave(1,y) + 40*wave(1/3,y) + 160*wave(1/12,y) + 320*wave(1/30,y))*2/3;
    let dx = 300 + x + 2*y + .1*x*x + .1*x*y + .1*Math.sqrt(Math.abs(x)) + common;
    dx += (20*wave(1,x) + 40*wave(1/3,x) + 150*wave(1/12,x) + 300*wave(1/30,x))*2/3;
    const rad = lat*pi/180, e2 = .00669342162296594323;
    const k = 1 - e2*Math.sin(rad)**2;
    return [dy*180 / (6378245*(1-e2)/(k*Math.sqrt(k))*pi), dx*180 / (6378245/Math.sqrt(k)*Math.cos(rad)*pi)];
  }
  function wgs(lat, lng) {
    if (lng < 72.004 || lng > 137.835 || lat < .8293 || lat > 55.8271) return [lat, lng];
    let a = lat, b = lng;
    for (let i=0;i<3;i++) { const delta=gcjOffset(a,b); a=lat-delta[0]; b=lng-delta[1]; }
    return [a,b];
  }
  const home = wgs(...homeGcj);
  function metres(a, b) {
    const r = pi/180, dLat=(b[0]-a[0])*r, dLng=(b[1]-a[1])*r;
    const h = Math.sin(dLat/2)**2 + Math.cos(a[0]*r)*Math.cos(b[0]*r)*Math.sin(dLng/2)**2;
    return 12742000 * Math.asin(Math.min(1,Math.sqrt(h)));
  }
  function project(lng, lat) {
    const sin = Math.sin(Math.max(-85.0511,Math.min(85.0511,lat))*pi/180);
    return [(lng+180)/360, .5-Math.log((1+sin)/(1-sin))/(4*pi)];
  }
  function overlaps(a,b) { return a[0]<=b[2] && a[2]>=b[0] && a[1]<=b[3] && a[3]>=b[1]; }
  class ShapeIndex {
    constructor(collection, cellZoom) {
      this.cells = new Map(); this.wide=[]; this.shapes=[]; this.labels=[]; this.scale=2**cellZoom;
      for (const f of collection.features) {
        const {type,coordinates:c} = f.geometry, props=f.properties;
        if (type==="Point") { this.labels.push({...props, ll:[c[1],c[0]]}); continue; }
        const polygons=type.includes("Polygon");
        const groups=type==="MultiPolygon" ? c : type==="Polygon" ? [c] : type==="MultiLineString" ? c.map(line=>[line]) : [[c]];
        for (const paths of groups) {
          const bounds=[Infinity,Infinity,-Infinity,-Infinity];
          const projected=paths.map(path => {
            const xy=new Float64Array(path.length*2);
            path.forEach((p,i) => {
              const [x,y]=project(p[0],p[1]);
              xy[i*2]=x; xy[i*2+1]=y;
              bounds[0]=Math.min(bounds[0],x); bounds[1]=Math.min(bounds[1],y);
              bounds[2]=Math.max(bounds[2],x); bounds[3]=Math.max(bounds[3],y);
            });
            return xy;
          });
          const shape={kind:props.k, paths:projected, bounds, polygons};
          this.shapes.push(shape);
          const [x1,y1,x2,y2]=bounds.map(v=>Math.floor(v*this.scale));
          if ((x2-x1+1)*(y2-y1+1)>90) { this.wide.push(shape); continue; }
          for(let x=x1;x<=x2;x++) for(let y=y1;y<=y2;y++) {
            const key=x+","+y; if(!this.cells.has(key)) this.cells.set(key,[]);
            this.cells.get(key).push(shape);
          }
        }
      }
    }
    within(bounds) {
      const [x1,y1,x2,y2]=bounds.map(v=>Math.floor(v*this.scale));
      if ((x2-x1+1)*(y2-y1+1)>110) return this.shapes.filter(s=>overlaps(bounds,s.bounds));
      const set=new Set(this.wide);
      for(let x=x1;x<=x2;x++) for(let y=y1;y<=y2;y++) {
        for (const s of this.cells.get(x+","+y) || []) set.add(s);
      }
      return Array.from(set).filter(s=>overlaps(bounds,s.bounds));
    }
  }
  function pathShape(ctx, shape, scale, ox, oy) {
    for(const points of shape.paths) {
      ctx.moveTo(points[0]*scale-ox, points[1]*scale-oy);
      for(let i=2;i<points.length;i+=2) ctx.lineTo(points[i]*scale-ox, points[i+1]*scale-oy);
      if(shape.polygons) ctx.closePath();
    }
  }
  const roadStyles = {
    street:["#caced0","#fbfbf1",2.7,1.8], secondary:["#d2cbbb","#fffaf0",4.4,3.0],
    primary:["#c8b78b","#f9e7b9",6.0,4.2], highway:["#c8ad81","#f2d49e",7,4.9],
    rail:["#aaa99e","#e9e7dd",2.2,1.2]
  };
  function paint(ctx, index, bounds, coords, kinds) {
    if(!index) return;
    const size=tileSize*2**coords.z, ox=coords.x*tileSize, oy=coords.y*tileSize;
    const groups=new Map();
    for(const shape of index.within(bounds)) {
      if(!groups.has(shape.kind)) groups.set(shape.kind,[]);
      groups.get(shape.kind).push(shape);
    }
    const factor=Math.max(.42,Math.min(2.9,2**((coords.z-14)*.46)));
    ctx.lineCap="round"; ctx.lineJoin="round";
    for(const kind of kinds) {
      const shapes=groups.get(kind);
      if(!shapes || (kind==="street" && coords.z<11)) continue;
      if(shapes[0].polygons) {
        ctx.fillStyle=colors[kind] || colors.land;
        for(const shape of shapes) {ctx.beginPath();pathShape(ctx,shape,size,ox,oy);ctx.fill("evenodd");}
      } else {
        ctx.beginPath();
        for(const shape of shapes) pathShape(ctx,shape,size,ox,oy);
        if(kind==="stream") {ctx.strokeStyle=colors.stream;ctx.lineWidth=Math.max(.7,2.2*factor);ctx.stroke();continue;}
        const spec=roadStyles[kind]; if(!spec) continue;
        ctx.strokeStyle=spec[0];ctx.lineWidth=Math.max(.7,spec[2]*factor);ctx.stroke();
        ctx.strokeStyle=spec[1];ctx.lineWidth=Math.max(.45,spec[3]*factor);
        if(kind==="rail") ctx.setLineDash([3,4]);
        ctx.stroke();ctx.setLineDash([]);
      }
    }
  }

  function create({onSelect,onGroup,onBlank,iconFor}) {
    const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
    const map=L.map("map",{zoomControl:false,attributionControl:false,minZoom:3,maxZoom:19,preferCanvas:true,
      zoomAnimation:!reduced,fadeAnimation:!reduced,markerZoomAnimation:!reduced,worldCopyJump:false,maxBounds:[[-80,-179],[82,179]],maxBoundsViscosity:.85});
    map.setView(home,14,{animate:false});
    L.control.scale({imperial:false,maxWidth:80}).addTo(map);
    const pane=map.createPane("geoLabels"); pane.style.zIndex=430; pane.style.pointerEvents="none";
    const labelLayer=L.layerGroup().addTo(map), pins=L.layerGroup().addTo(map);
    const mapPlace=document.getElementById("mapPlace"), notice=document.getElementById("mapNotice");
    let items=[],catalog=[],selected=null,local=null,overview=null,userMarker=null,overviewLoad=null,localFailed=false,streetVisible=false;
    const streets=L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{noWrap:true,maxZoom:19,updateWhenIdle:true,keepBuffer:1});
    streets.setZIndex(2);
    let tileErrors=0;
    streets.on("tileerror",()=>{if(streetVisible && ++tileErrors>=2){notice.textContent="在线街图暂未加载，仍可查看收藏点。";notice.hidden=false;}});
    streets.on("tileload",()=>{if(streetVisible){tileErrors=0;notice.hidden=true;}});
    const sw=project(localBox[0],localBox[3]), ne=project(localBox[2],localBox[1]);
    const localBounds=[sw[0],sw[1],ne[0],ne[1]];
    const AtlasGrid=L.GridLayer.extend({
      createTile(coords) {
        const canvas=document.createElement("canvas");
        const ratio=Math.min(2,window.devicePixelRatio||1);
        canvas.width=Math.round(tileSize*ratio);canvas.height=Math.round(tileSize*ratio);
        const ctx=canvas.getContext("2d",{alpha:false}); ctx.scale(ratio,ratio);
        const tiles=2**coords.z, pad=.04;
        const bounds=[(coords.x-pad)/tiles,(coords.y-pad)/tiles,(coords.x+1+pad)/tiles,(coords.y+1+pad)/tiles];
        const inside=coords.z>=9 && local && overlaps(bounds,localBounds);
        ctx.fillStyle=overview && !inside?"#c2d9d4":colors.land;ctx.fillRect(0,0,tileSize,tileSize);
        if(overview && !inside) paint(ctx,overview,bounds,coords,overviewKinds);
        if(inside) paint(ctx,local,bounds,coords,localKinds);
        return canvas;
      }
    });
    const atlas=new AtlasGrid({keepBuffer:1,updateWhenIdle:true,noWrap:true}).addTo(map);
    function loadOverview() {
      if(!overviewLoad) overviewLoad=readAtlasData("overview").then(data=>{
        overview=new ShapeIndex(data,4);atlas.redraw();drawLabels();
      }).catch(()=>{overviewLoad=null;});
    }
    function outdoorMode() {
      const c=map.getCenter(), z=map.getZoom(), fromHome=metres(home,[c.lat,c.lng]);
      const inside=c.lng>=localBox[0] && c.lng<=localBox[2] && c.lat>=localBox[1] && c.lat<=localBox[3];
      const useStreets=z>=9 && (localFailed || !inside || (z>=15 && fromHome>12000));
      if(!inside || z<9 || localFailed) loadOverview();
      if(useStreets!==streetVisible) {
        notice.hidden=true; tileErrors=0; streetVisible=useStreets;
        if(useStreets) streets.addTo(map); else streets.remove();
      }
      document.getElementById("vectorCredit").hidden=streetVisible || z<9 || !inside;
    }
    function drawLabels() {
      labelLayer.clearLayers();
      const z=map.getZoom(),bounds=map.getBounds().pad(.06);
      const candidates=z>=9 && local ? local.labels : [];
      const labels=[...candidates,...(overview && (z<9 || !candidates.some(p=>bounds.contains(p.ll))) ? overview.labels : [])];
      const taken=[];
      for(const p of labels.slice().sort((a,b)=>(a.rank||2)-(b.rank||2))) {
        if(!p.n || !bounds.contains(p.ll) || (p.rank>=3 && z<14) || (p.rank===2 && z<11 && candidates.includes(p))) continue;
        const xy=map.latLngToContainerPoint(p.ll), width=Math.max(28,p.n.length*(p.rank===1?17:12));
        const rect=[xy.x-width/2-3,xy.y-10,xy.x+width/2+3,xy.y+10];
        if(taken.some(box=>overlaps(box,rect))) continue;
        taken.push(rect);
        const safeAngle=p.c==="road"?Math.max(-60,Math.min(60,Number(p.angle)||0)):0;
        const label=`<span class="place-label ${p.rank===1?"major":""}" style="transform:rotate(${safeAngle}deg)">${esc(p.n)}</span>`;
        L.marker(p.ll,{pane:"geoLabels",keyboard:false,interactive:false,icon:L.divIcon({className:"label-wrap",html:label,iconSize:[width+12,22],iconAnchor:[(width+12)/2,11]})}).addTo(labelLayer);
      }
    }
    function marker(ll,html,size,title,click,offset=0) {
      const mark=L.marker(ll,{title,alt:title,keyboard:true,zIndexOffset:offset,icon:L.divIcon({className:"marker-wrap",html,iconSize:[size,size],iconAnchor:[size/2,size/2]})}).addTo(pins);
      mark.on("click",click);
      const el=mark.getElement(); if(el)el.setAttribute("aria-label",title);
      return mark;
    }
    function drawPins() {
      pins.clearLayers();
      const z=map.getZoom(),bounds=map.getBounds().pad(.12);
      const radius=z>=17?28:z>=15?37:47, groups=[];
      for(const p of items) {
        if(!bounds.contains(p.ll)) continue;
        const xy=map.project(p.ll,z);
        let closest=null,best=radius*radius;
        if(p.id!==selected)for(const g of groups){
          if(g.selected)continue;
          const distance=(xy.x-g.x)**2+(xy.y-g.y)**2;
          if(distance<best){closest=g;best=distance;}
        }
        if(closest){
          closest.list.push(p);
          closest.x+=(xy.x-closest.x)/closest.list.length;
          closest.y+=(xy.y-closest.y)/closest.list.length;
        }else groups.push({list:[p],x:xy.x,y:xy.y,selected:p.id===selected});
      }
      const taken=[],candidates=[];
      for(const g of groups) {
        const group=g.list,ll=map.unproject([g.x,g.y],z),pt=map.latLngToContainerPoint(ll);
        taken.push([pt.x-19,pt.y-18,pt.x+19,pt.y+18]);
        if(group.length===1) {
          const p=group[0],active=p.id===selected;
          const mark=marker(p.ll,`<span class="map-pin ${active?"selected":""}">${window.FoodIcons.icon(iconFor(p))}</span>`,active?34:27,p.name,()=>onSelect(p.id),active?1000:0);
          mark.bindTooltip(esc(p.name),{direction:"top",offset:[0,-12],opacity:.95});
          if(!active && z>=14)candidates.push({p,pt});
        } else {
          const limits=L.latLngBounds(group.map(p=>p.ll)), title=`附近 ${group.length} 家收藏店铺`;
          const size=Math.min(47,31+Math.round(Math.log2(group.length)*2.4));
          marker(ll,`<span class="map-cluster">${group.length}</span>`,size,title,()=>{
            if(z>=18 || metres([limits.getSouth(),limits.getWest()],[limits.getNorth(),limits.getEast()])<16) onGroup(group.map(p=>p.id));
            else map.setView(limits.getCenter(),Math.min(18,z+2),{animate:false});
          },100).bindTooltip(title,{direction:"top",offset:[0,-12]});
        }
      }
      const viewSize=map.getSize(),small=viewSize.x<520;
      let room=small?1:3;
      candidates.sort((a,b)=>(b.p.score||0)-(a.p.score||0));
      for(const {p,pt} of candidates){
        if(!room)break;
        const name=p.name.split(/[（(]/)[0],text=name.length>10?name.slice(0,9)+"…":name;
        const width=Math.min(145,18+text.length*13),top=pt.y-13;
        if(top<62 || top>viewSize.y-76)continue;
        for(const right of [true,false]){
          const left=right?pt.x+23:pt.x-23-width,box=[left,top,left+width,top+26];
          if(left<9 || box[2]>viewSize.x-53 || taken.some(rect=>overlaps(box,rect)))continue;
          L.marker(p.ll,{pane:"geoLabels",interactive:false,keyboard:false,icon:L.divIcon({className:"label-wrap",html:`<span class="pin-caption">${esc(text)}</span>`,iconSize:[width,26],iconAnchor:[pt.x-left,13]})}).addTo(pins);
          taken.push(box);room--;break;
        }
      }
    }
    function regionLabel() {
      const c=map.getCenter(),z=map.getZoom();
      if(z<=7){mapPlace.textContent="全国收藏";return;}
      if(metres(home,[c.lat,c.lng])<9000){mapPlace.textContent="成都 · 温江";return;}
      let near=null,min=Infinity;
      for(const p of catalog) {const d=metres(p.ll,[c.lat,c.lng]);if(d<min){min=d;near=p;}}
      mapPlace.textContent=near && min<60000 ? [...new Set([near.city,near.area].filter(Boolean))].join(" · ") || "收藏地图" : "收藏地图";
    }
    let frame=0;
    function redraw() { if(frame) return;frame=requestAnimationFrame(()=>{frame=0;outdoorMode();drawLabels();drawPins();regionLabel();}); }
    function fit(list) {
      if(!list.length) return;
      map.invalidateSize({pan:false});
      if(list.length===1){map.setView(list[0].ll,16,{animate:false});return;}
      map.fitBounds(L.latLngBounds(list.map(p=>p.ll)),{padding:[45,42],maxZoom:16,animate:false});
      redraw();
    }
    map.on("moveend zoomend resize",redraw);
    map.on("click",onBlank);
    readAtlasData("basemap").then(data=>{
      local=new ShapeIndex(data,12);atlas.redraw();redraw();
    }).catch(()=>{localFailed=true;outdoorMode();notice.textContent="本地街区图暂未加载，已切换在线街图。";notice.hidden=false;});
    return {
      setCatalog(all){catalog=all;},
      setItems(list){items=list;redraw();},
      anyVisible(list){const b=map.getBounds();return list.some(p=>b.contains(p.ll));},
      visible(list){const b=map.getBounds();return list.filter(p=>b.contains(p.ll));},
      select(id){selected=id;redraw();},
      focus(p){selected=p.id;map.invalidateSize({pan:false});map.setView(p.ll,Math.max(16,map.getZoom()),{animate:false});redraw();},
      fit, home(){map.setView(home,14,{animate:false});redraw();},
      zoom(delta){map.setZoom(map.getZoom()+delta,{animate:!reduced});},
      resize(){map.invalidateSize({pan:false});redraw();},
      locate(ll){if(userMarker)userMarker.remove();userMarker=L.circleMarker(ll,{radius:7,color:"#fff",weight:3,fillColor:"#3978ad",fillOpacity:1}).addTo(map);map.setView(ll,14,{animate:false});},
      zoomLevel(){return map.getZoom();}
    };
  }
  return {create,wgs,home,metres};
})();
