"""Read the public WorkBuddy food map as an anonymous visitor and write an atomic snapshot."""
import argparse
import asyncio
from collections import defaultdict
from datetime import datetime, timezone, timedelta
import hashlib
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import urlopen

from playwright.async_api import async_playwright, Error as BrowserError, TimeoutError as BrowserTimeout

SOURCE = "https://meal-map-workbench.app.workbuddy.host/?sharecode=5FNW4XRI2R&d=1216"
TABLES = {"shop_notes", "cat_labels"}
BASE_FIELDS = ("id", "name", "address", "area", "cityCode", "lat", "lng", "cuisine", "cats",
               "rating", "note", "openTime", "openTimeWeek", "openTimeSrc", "amapRating",
               "amapCost", "savedAt", "moved", "movedFrom")
NOTE_FIELDS = ("shop_key", "name", "cuisine", "area", "address", "lat", "lng", "rating",
               "note", "hours", "is_new")
CITY_NAMES = {
    "1100":"北京市", "1200":"天津市", "3100":"上海市", "5001":"重庆市", "5101":"成都市",
    "5115":"宜宾市", "4201":"武汉市", "4601":"海口市", "5106":"德阳市", "1401":"太原市",
    "3702":"青岛市", "3703":"淄博市", "2106":"丹东市", "5110":"内江市", "5401":"拉萨市",
    "5133":"甘孜藏族自治州", "5111":"乐山市", "4602":"三亚市", "5108":"广元市",
    "469005":"文昌市", "469006":"万宁市", "469002":"琼海市"
}
ALIASES = {"兔头卤味":"兔子、卤味等", "其他餐饮":"家常小馆"}
UI_FIELDS = ("name", "address", "area", "categories", "score", "importedScore", "review",
             "hours", "amapScore", "cost", "savedAt", "lat", "lng")


class Incomplete(Exception):
    pass


def positive(value):
    if value is None or value == "":
        return None
    n = float(value)
    if not math.isfinite(n):
        raise Incomplete("Invalid numeric value in the public collection")
    return n if n > 0 else None


def coordinate(lng, lat):
    x, y = float(lng), float(lat)
    if not (math.isfinite(x) and math.isfinite(y) and -180 <= x <= 180 and -85.05 <= y <= 85.05):
        raise Incomplete("A published marker has invalid coordinates")
    return x, y


def effective_hours(base, note):
    if note.get("hours"):
        return str(note["hours"]), "我填的" if base else ""
    regular, weekly = base.get("openTime") or "", base.get("openTimeWeek") or ""
    if regular and weekly and not re.search(r"\d{4}", weekly) and len(weekly) <= 46:
        daily = re.fullmatch(r"周一至周日\s*(.+)", weekly)
        if not daily or "".join(daily[1].split()) != "".join(regular.split()):
            regular = weekly.replace(",", "，")
    return regular, (base.get("openTimeSrc") or "") if regular else ""


def tag_names(base, note, labels):
    cuisine = base.get("cuisine") or "其他餐饮"
    overridden = note.get("cuisine") and note["cuisine"] != "其他餐饮" and note["cuisine"] != cuisine
    tags = [note["cuisine"]] if overridden else (base.get("cats") or [cuisine])
    if not base:
        tags = [note.get("cuisine") or "其他餐饮"]
    output = []
    for raw in tags:
        key = raw
        for _ in range(3):
            target = labels.get(key, {}).get("merge_to")
            if not target or target == key:
                break
            key = target
        label = labels.get(key, {}).get("label") or ALIASES.get(key, key)
        if label and label not in output:
            output.append(label)
    return output


def compose(key, base, note, labels):
    own_score = positive(note.get("rating"))
    displayed = own_score if note.get("rating") not in (None, "") else positive(base.get("rating"))
    address = base.get("address") or ""
    if note.get("address") and not (base.get("moved") and base.get("movedFrom") == note["address"]):
        address = note["address"]
    coords = base or note
    lng, lat = coordinate(coords.get("lng"), coords.get("lat"))
    hours, hours_source = effective_hours(base, note)
    place = dict(id=key, name=note.get("name") or base.get("name") or "没名字的店",
                 address=address, area=note.get("area") or base.get("area") or "",
                 lat=lat, lng=lng, categories=tag_names(base,note,labels), score=own_score,
                 review=note.get("note") or base.get("note") or "", amapScore=positive(base.get("amapRating")),
                 cost=positive(base.get("amapCost")), hours=hours, savedAt=base.get("savedAt") or "")
    if displayed and not own_score:
        place["importedScore"] = displayed
    if hours_source:
        place["hoursSource"] = hours_source
    return place


def canonical(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",",":"))


async def source_on(page, source):
    # Only observe the two public presentation responses initiated by the share page.
    # Do not read request headers, visitor reviews, SDK configuration or other traffic.
    loop = asyncio.get_running_loop()
    pending = {key:loop.create_future() for key in TABLES}
    def receive(response):
        path = urlsplit(response.url).path.rsplit("/",2)
        if len(path)==3 and path[-2]=="rest" and path[-1] in pending and response.request.method=="GET":
            event=pending[path[-1]]
            if not event.done():
                event.set_result(response)
    page.on("response", receive)
    try:
        doc = await page.goto(source, wait_until="domcontentloaded", timeout=35000)
        if doc is None or not doc.ok:
            raise Incomplete("Public map document unavailable")
        body = await doc.text()
        start = re.search(r"window\.__WTE_DATA__\s*=\s*", body)
        if not start:
            raise Incomplete("The share page no longer provides its published map catalogue")
        data, _ = json.JSONDecoder().raw_decode(body, start.end())
        del body
        replies = await asyncio.wait_for(asyncio.gather(*(pending[k] for k in sorted(TABLES))), 25)
        tables = {}
        for key, response in zip(sorted(TABLES),replies):
            if response.status != 200:
                raise Incomplete("The public map overlay could not be loaded")
            rows = await response.json()
            if not isinstance(rows,list):
                raise Incomplete("Unexpected public map overlay format")
            tables[key] = rows
    finally:
        page.remove_listener("response",receive)
    hidden, notes = set(), {}
    for row in tables.pop("shop_notes"):
        key = str(row["shop_key"])
        if row.get("hidden"):
            hidden.add(key)
            continue
        if key in notes:
            raise Incomplete("Conflicting rows for a published marker")
        notes[key] = {k:row.get(k) for k in NOTE_FIELDS}
    labels = {r["cat_key"]:{k:r.get(k) for k in ("label","merge_to")} for r in tables.pop("cat_labels")}
    base = {}
    for original in data["places"]:
        key = str(original["id"])
        if key in hidden:
            continue
        if key in base:
            raise Incomplete("Duplicate ID in the published base")
        base[key] = {k:original.get(k) for k in BASE_FIELDS}
    keys = set(base) | {k for k,r in notes.items() if r.get("is_new")}
    if keys & hidden:
        raise Incomplete("The public map contains conflicting marker identities")
    if len(keys) > 12000:
        raise Incomplete("Unexpected public catalogue size")
    places = {k:compose(k,base.get(k,{}),notes.get(k,{}),labels) for k in sorted(keys)}
    rated = sum(k in notes and bool(p.get("score") or p.get("importedScore")) for k,p in places.items())
    await page.wait_for_function(r"""([total, rated])=>{
      const el=document.getElementById('stat');
      const numbers=(el?.innerText||'').match(/\d+/g)?.map(Number)||[];
      return numbers.length>=3 && numbers[0]===total && numbers[2]===rated
    }""", arg=[len(keys),rated], timeout=18000)
    live = [int(n) for n in re.findall(r"\d+",await page.locator("#stat").inner_text())]
    stamp = datetime.fromisoformat(data["meta"]["updatedAt"].replace("Z","+00:00"))
    updated = stamp.astimezone(timezone(timedelta(hours=8))).date().isoformat()
    # Only active business fields take part in this in-memory race check.
    inputs = [(k,base.get(k),notes.get(k)) for k in sorted(keys)]
    fingerprint = hashlib.sha256(canonical([updated,inputs,labels]).encode()).digest()
    check_coords = {key for key in set(base) & set(notes) if notes[key].get("is_new")}
    for key in set(base) & set(notes):
        note = notes[key]
        if note.get("lat") not in (None,"") and note.get("lng") not in (None,""):
            x,y = coordinate(note["lng"],note["lat"])
            if abs(x-places[key]["lng"])>0.000001 or abs(y-places[key]["lat"])>0.000001:
                check_coords.add(key)
    return places, check_coords, nonempty_city_codes(base), live, updated, fingerprint


def nonempty_city_codes(base):
    return {key:str(row.get("cityCode") or "") for key,row in base.items()}


def baseline_records(path):
    if not path or not path.exists():
        return {}
    snapshot = json.loads(path.read_text("utf-8-sig"))
    records = snapshot["places"]
    old = {r["id"]:r for r in records}
    if len(old)!=len(records):
        raise Incomplete("The supplied baseline has duplicate IDs")
    return old


CARD_READER = r"""els=>els.filter(e=>e.getClientRects().length).map(e=>{
    const sub=e.querySelector('.pick-sub')?.innerText||'', note=e.querySelector('.pick-note-txt')?.textContent||'';
    return {id:e.getAttribute('data-place'),name:e.querySelector('.pick-name')?.textContent||'',
      area:sub.split('·')[0].trim(), score:Number((sub.match(/★\s*([\d.]+)/)||[])[1])||null,
      tags:[...e.querySelectorAll('.pick-tag')].map(t=>t.textContent),
      review:note.startsWith('「')&&note.endsWith('」')?note.slice(1,-1):note}
})"""

DETAIL_READER = r"""p=>{
    const plain=e=>e?[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join(' ').trim():'';
    const h=p.querySelector('.poi-hours'), m=p.querySelector('.poi-meta');
    return {name:p.querySelector('.poi-name')?.textContent.trim()||'',
      meta:m?.firstChild?.textContent?.trim()||'',
      metaLines:m?[...m.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).filter(Boolean):[],
      score:Number(p.querySelector('.rate-num')?.textContent.split('/')[0])||null,
      review:plain(p.querySelector('.poi-note')), hours:plain(h), hoursSource:h?.querySelector('.hrs-src')?.textContent.trim()||''}
}"""


async def query(page, term):
    input_ = page.get_by_role("textbox",name=re.compile("想吃点什么"))
    await input_.fill(term)
    await input_.press("Enter")
    try:
        await page.get_by_text("搜「"+term+"」", exact=True).wait_for(timeout=1200)
    except BrowserTimeout:
        # Some words open a cuisine or recommendation view instead.
        pass
    return await page.locator(".pick[data-place]").evaluate_all(CARD_READER)


async def card_index(page, places):
    # Choose name, cuisine and street substrings from this run's active listings.
    # The UI caps searches at 40; favor terms that cover many shops but stay below it.
    candidates = defaultdict(set)
    for key,p in places.items():
        corpus = p["name"]+" "+p["area"]+" "+p["address"]+" "+" ".join(p["categories"])
        terms = set(re.findall(r"[\u3400-\u9fff]|[A-Za-z0-9]{2,8}",corpus))
        terms.update(part[i:i+2] for part in re.findall(r"[\u3400-\u9fff]+",p["name"])
                     for i in range(len(part)-1))
        for term in terms:
            candidates[term].add(key)
    candidates = {t:ids for t,ids in candidates.items() if len(ids)<=35}
    remaining = set(places)
    cards = {}
    for _ in range(min(90,len(candidates))):
        if not remaining:
            break
        term = min(candidates,key=lambda t:(-len(candidates[t]&remaining),len(t),t))
        if not (candidates.pop(term)&remaining):
            break
        for card in await query(page,term):
            key=card["id"]
            if key not in places:
                raise Incomplete("A visible search result is missing from the public marker index")
            cards[key]=(card,term)
            remaining.discard(key)
    return cards


def score_of(p):
    return p.get("score") or p.get("importedScore")


def card_agrees(p, card):
    if not card:
        return False
    tags = p["categories"]
    labels = tags if len(tags)<=2 else tags[:2]+["+"+str(len(tags)-2)]
    note = card["review"]
    note_ok = p["review"].startswith(note[:-1]) if note.endswith("…") else note==p["review"]
    return (p["name"]==card["name"] and p["area"]==card["area"] and labels==card["tags"]
            and score_of(p)==card["score"] and note_ok)


def same_for_reuse(p, old):
    for k in UI_FIELDS:
        default=None if k in ("score","importedScore","amapScore","cost") else ""
        if p.get(k,default)!=old.get(k,default):
            return False
    return True


async def plan_button(page, source, key, expected):
    # The source's normal shareable lunch/dinner links target stable active IDs.
    # This covers unfamiliar scripts, duplicate names and terms that open a special UI.
    link=source+"&"+urlencode({"lunch":key})
    await page.goto(link,wait_until="domcontentloaded",timeout=30000)
    await wait_counts(page,expected)
    await page.get_by_role("button",name=re.compile("排两餐")).click()
    detail=page.locator("aside button[data-place="+json.dumps(key,ensure_ascii=False)+"]")
    await detail.wait_for(state="visible",timeout=3500)
    return detail


async def plan_detail(page, source, key, expected):
    detail=await plan_button(page,source,key,expected)
    await detail.click(timeout=3500)


def destination(href):
    url=urlsplit(href or "")
    if url.scheme!="https" or url.hostname!="uri.amap.com":
        raise Incomplete("Unexpected public navigation destination")
    params=parse_qs(url.query)
    point=params.get("position",[""])[0].split(",")
    if len(point)!=2:
        raise Incomplete("The public navigation link has no destination coordinates")
    return (*coordinate(*point),params.get("name",[""])[0])


async def wait_counts(page, expected):
    await page.wait_for_function(r"""nums=>{
      const got=(document.querySelector('#stat')?.innerText||'').match(/\d+/g)?.map(Number)||[];
      return nums.length===got.length && nums.every((n,i)=>n===got[i])
    }""",arg=expected,timeout=18000)


async def full_detail(page, source, p, term, stats):
    key = p["id"]
    if term:
        await query(page,term)
        pick=page.locator(".pick[data-place="+json.dumps(key,ensure_ascii=False)+"] .pick-name")
        if await pick.count():
            await pick.click(timeout=3500)
        else:
            await plan_detail(page,source,key,stats)
    else:
        await plan_detail(page,source,key,stats)
    panel=page.locator(".poi:visible")
    await panel.wait_for(timeout=5000)
    detail=await panel.evaluate(DETAIL_READER)
    if detail["name"]!=p["name"] or detail["score"]!=score_of(p):
        raise Incomplete("The public detail and current marker index disagree")
    if p["address"] and p["address"] not in detail["metaLines"]:
        raise Incomplete("The restaurant address changed during the read")
    suffix=" · "+p["area"]
    text=detail["meta"]
    if p["area"]:
        if not text.endswith(suffix):
            raise Incomplete("Unexpected public area label in a restaurant detail")
        text=text[:-len(suffix)]
    p["categories"]=[t.strip() for t in text.split(" · ") if t.strip()]
    if not p["categories"]:
        raise Incomplete("The public detail has no food category")
    p["review"]=detail["review"]
    p["hours"]=detail["hours"]
    p.pop("hoursSource",None)
    if detail["hoursSource"]:
        p["hoursSource"]=detail["hoursSource"]
    # The route-search text can select another branch. The meal card's own marker
    # link is generated for its stable ID. Use it for any identity or position change.
    try:
        await panel.get_by_role("button",name="从这怎么走").click()
        link=page.get_by_role("link",name="高德导航过去")
        await link.wait_for(timeout=3500)
        lng,lat,target_name=destination(await link.get_attribute("href"))
        check_id=(target_name!=p["name"] or abs(lng-p["lng"])>0.000001 or abs(lat-p["lat"])>0.000001)
    except (BrowserTimeout, Incomplete):
        check_id=True
    if check_id:
        button=await plan_button(page,source,key,stats)
        link=button.locator("..").get_by_role("link",name="导航",exact=True)
        lng,lat,target_name=destination(await link.get_attribute("href",timeout=3500))
        if target_name!=p["name"]:
            raise Incomplete("The ID-linked public destination and selected restaurant disagree")
    if abs(lng-p["lng"])>0.000001 or abs(lat-p["lat"])>0.000001:
        p["lng"],p["lat"]=lng,lat


DISTRICT_MAPS = {"成都市": "510100", "宜宾市": "511500", "武汉市": "420100", "海口市": "460100"}


def geographic_features(adcode, cache):
    # Download the public boundary once per city. All point tests happen locally.
    if adcode not in cache:
        uri = "https://geo.datav.aliyun.com/areas_v3/bound/" + adcode + ".json"
        try:
            with urlopen(uri, timeout=5) as response:
                data = json.load(response)
            cache[adcode] = data.get("features", []) if isinstance(data, dict) else []
        except (OSError, ValueError):
            cache[adcode] = []
    return cache[adcode]


def district_for(point, features):
    x, y = point["lng"], point["lat"]

    def inside(ring):
        crossings = sum((a[1] > y) != (b[1] > y) and
                        x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]
                        for a, b in zip(ring, ring[1:] + ring[:1]))
        return crossings % 2 == 1

    for feature in features:
        geometry = feature.get("geometry") or {}
        if geometry.get("type") not in ("Polygon", "MultiPolygon"):
            continue
        coords = geometry.get("coordinates", [])
        polygons = coords if geometry["type"] == "MultiPolygon" else [coords]
        if any(poly and inside(poly[0]) and not any(inside(hole) for hole in poly[1:])
               for poly in polygons):
            return feature["properties"].get("name", "")
    return ""


def city_info(p, code, old, cache):
    same_point = (old and abs(old.get("lng", -999) - p["lng"]) < 0.00001
                  and abs(old.get("lat", -999) - p["lat"]) < 0.00001)
    city = CITY_NAMES.get(code, CITY_NAMES.get(code[:4], ""))
    if not city and same_point:
        city = old.get("city", "")
    if not city and not code and p["area"].endswith("市"):
        city = p["area"]
    if not city and re.fullmatch(r"\d{6}", code):
        prefix = code[:4] + "00" if code[2:4] != "90" else code
        features = geographic_features(prefix, cache)
        if features:
            city = features[0]["properties"].get("name", "")

    if city and p["area"] not in ("", "外地", "其他", city):
        return city, ""
    if same_point and city == old.get("city") and old.get("district"):
        return city, old["district"]
    if city in DISTRICT_MAPS:
        boundary = geographic_features(DISTRICT_MAPS[city] + "_full", cache)
        return city, district_for(p, boundary)
    if not city and 103.45 <= p["lng"] <= 104.7 and 30.05 <= p["lat"] <= 31.45:
        district = district_for(p, geographic_features("510100_full", cache))
        if district:
            return "成都市", district
    return city, ""


async def launch(pw):
    for channel in (None,"msedge","chrome"):
        try:
            kwargs={"channel":channel} if channel else {}
            return await pw.chromium.launch(headless=True,chromium_sandbox=True,timeout=18000,**kwargs)
        except BrowserError:
            pass
    raise Incomplete("Install a sandbox-capable Chromium or Edge browser and run as a normal OS user")


async def collect(source, previous):
    observed=datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")
    async with async_playwright() as playwright:
        browser=await launch(playwright)
        try:
            context=await browser.new_context(locale="zh-CN",viewport={"width":1200,"height":850})
            page=await context.new_page()
            places,coord_checks,codes,stats,updated,fingerprint=await source_on(page,source)
            cards=await card_index(page,places)
            verify=[]
            for key,p in places.items():
                card,term=cards.get(key,(None,None))
                if key in coord_checks or not (card_agrees(p,card) and same_for_reuse(p,previous.get(key,{}))):
                    verify.append((key,term))
            if places and not verify:
                key=next(iter(places))
                verify.append((key,cards.get(key,(None,None))[1]))
            async def check_chunk(chunk,worker):
                if not chunk:
                    return
                if worker is not page:
                    await worker.goto(source,wait_until="domcontentloaded",timeout=30000)
                    await wait_counts(worker,stats)
                for key,term in chunk:
                    await full_detail(worker,source,places[key],term,stats)
            count=min(3,len(verify))
            workers=[page]+[await context.new_page() for _ in range(max(0,count-1))]
            if count:
                await asyncio.gather(*(check_chunk(verify[i::count],workers[i]) for i in range(count)))
            current,_,_,end_stats,_,end_fingerprint=await source_on(page,source)
            if fingerprint!=end_fingerprint or stats!=end_stats or set(current)!=set(places):
                raise Incomplete("The public catalogue changed during collection; retry")
        finally:
            await browser.close()
    if len(places)!=stats[0] or sum(p["area"]=="温江区" for p in places.values())!=stats[1]:
        raise Incomplete("The visible total or Wenjiang total did not reconcile")
    cache={}
    for key,p in places.items():
        city,district=city_info(p,codes.get(key,""),previous.get(key,{}),cache)
        p["city"]=city
        if district:
            p["district"]=district
        if "酒馆" in p["categories"]:
            if len(p["categories"])>1:
                p["venueType"]="restaurant"
            else:
                p["venueType"]="restaurant-bar" if re.search("餐|食|烤|菜",p["name"]) else "bar"
    return {"updated":updated,"sourceCount":stats[0],"observedAt":observed,"places":list(places.values())}


def atomic_write(path, snapshot):
    path.parent.mkdir(parents=True,exist_ok=True)
    lockname="food-map-"+hashlib.sha256(str(path.resolve()).encode()).hexdigest()[:24]+".lock"
    with open(Path(tempfile.gettempdir())/lockname,"a+b") as lock:
        if os.name=="nt":
            import msvcrt
            if lock.tell()==0:
                lock.write(b"0")
                lock.flush()
            lock.seek(0)
            msvcrt.locking(lock.fileno(),msvcrt.LK_LOCK,1)
        else:
            import fcntl
            fcntl.flock(lock,fcntl.LOCK_EX)
        if path.is_file():
            prior=json.loads(path.read_text("utf-8-sig")).get("observedAt")
            if prior and datetime.fromisoformat(prior.replace("Z","+00:00"))>=datetime.fromisoformat(snapshot["observedAt"].replace("Z","+00:00")):
                raise Incomplete("A newer snapshot already exists")
        fd,raw=tempfile.mkstemp(dir=path.parent,prefix=path.name+".",suffix=".tmp")
        temp=Path(raw)
        try:
            with os.fdopen(fd,"w",encoding="utf-8") as f:
                json.dump(snapshot,f,ensure_ascii=False,separators=(",",":"),allow_nan=False)
                f.flush()
                os.fsync(f.fileno())
            os.replace(temp,path)
        finally:
            temp.unlink(missing_ok=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output",type=Path,required=True)
    parser.add_argument("--baseline",type=Path,help="Previous verified public snapshot for efficient detail checks")
    args=parser.parse_args()
    previous=baseline_records(args.baseline if args.baseline else args.output)
    snapshot=asyncio.run(asyncio.wait_for(collect(SOURCE,previous),timeout=1200))
    atomic_write(args.output,snapshot)
    print(json.dumps({k:snapshot[k] for k in ("sourceCount","updated","observedAt")},ensure_ascii=False))


if __name__=="__main__":
    try:
        main()
    except (Incomplete,BrowserError,TimeoutError,OSError,ValueError,KeyError,TypeError) as err:
        message=str(err) if isinstance(err,Incomplete) else type(err).__name__
        print("Collection incomplete. Existing snapshot retained. "+message,file=sys.stderr)
        sys.exit(1)
