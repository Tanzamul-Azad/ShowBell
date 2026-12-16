"""Shared read-only cinema monitor. Personal selections are scoped to a browser."""
import argparse
import base64
import io
import json
import os
import re
import secrets
import socket
import sqlite3
import threading
import time
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, closing
from dataclasses import asdict
from html.parser import HTMLParser
from ipaddress import ip_address
from pathlib import Path
from urllib.parse import urlsplit

import qrcode
import httpx
import uvicorn
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from py_vapid import Vapid
from pywebpush import webpush
from qrcode.image.svg import SvgPathImage

from ticket_alert import (BRANCHES, LOCATIONS, SITE, TABS, Pause, catalogue, load_movie, log,
                          open_show, read_shows, seating, sync_playwright)
from seats import describe, groups


ROOT = Path(__file__).resolve().parent
DATA = ROOT / ".desk-data"
PERIOD = 50
PUSH_HOSTS = {"fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"}


def valid_endpoint(endpoint):
    return bool(re.fullmatch(r"https://[a-z0-9.-]+/[A-Za-z0-9_./%:+=?&-]+", endpoint)
                and urlsplit(endpoint).hostname in PUSH_HOSTS)


def relay(topic, message, movie=SITE):
    """Send only a public show description to an explicitly enabled random topic."""
    if not re.fullmatch(r"td-[a-f0-9]{40}", topic):
        return False
    try:
        response = httpx.post("https://ntfy.sh/"+topic, content=message.encode(),
            headers={"Title":"ShowBell","Priority":"high","Click":movie}, timeout=8)
        return response.is_success
    except httpx.HTTPError:
        return False


class Watch(BaseModel):
    film: str = Field(max_length=180)
    branches: list[int] = Field(min_length=1, max_length=len(BRANCHES))
    count: int = Field(ge=1, le=10)


class Subscription(BaseModel):
    endpoint: str = Field(max_length=2048)
    keys: dict[str, str]


class Monitor:
    def __init__(self, directory):
        directory.mkdir(exist_ok=True)
        self.db = directory / "watches.db"
        self.key = Vapid.from_file(str(directory / "push.pem"))
        raw = self.key.public_key.public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
        self.public_key = base64.urlsafe_b64encode(raw).decode().rstrip("=")
        self.write("""CREATE TABLE IF NOT EXISTS device(
            id TEXT PRIMARY KEY, film TEXT, branches TEXT, count INTEGER, started INTEGER,
            alerted INTEGER, subscription TEXT)""")
        self.write("""CREATE TABLE IF NOT EXISTS phone(
            device TEXT PRIMARY KEY, topic TEXT UNIQUE, enabled INTEGER DEFAULT 0,
            tested INTEGER DEFAULT 0, attempt INTEGER DEFAULT 0, result TEXT DEFAULT '')""")
        self.write("""CREATE TABLE IF NOT EXISTS pending_alert(
            device TEXT PRIMARY KEY, started INTEGER, topic TEXT, message TEXT, url TEXT,
            due INTEGER, expires INTEGER, attempts INTEGER DEFAULT 0)""")
        self.films = {}
        self.states = {}
        self.maps = {}
        self.last_catalogue = 0
        self.failed = False
        self.stop = threading.Event()
        self.wake = threading.Event()
        self.delivery_wake = threading.Event()
        self.push_pool = ThreadPoolExecutor(2)

    def write(self, sql, args=()):
        with closing(sqlite3.connect(self.db)) as conn, conn:
            return conn.execute(sql, args).rowcount

    def query(self, sql, args=()):
        with closing(sqlite3.connect(self.db)) as conn:
            conn.row_factory = sqlite3.Row
            return conn.execute(sql, args).fetchall()

    def start(self, device, choice):
        if choice.film not in self.films or not set(choice.branches) <= set(range(len(BRANCHES))):
            raise HTTPException(400, "Choose a listed movie and branch.")
        self.write("""INSERT INTO device(id, film, branches, count, started)
            VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET film=excluded.film,
            branches=excluded.branches,count=excluded.count,started=excluded.started,alerted=NULL""",
            (device, choice.film, json.dumps(sorted(set(choice.branches))), choice.count, time.time_ns()//1000000))
        self.write("UPDATE phone SET result='' WHERE device=?", (device,))
        self.wake.set()

    def phone(self, device):
        rows = self.query("SELECT * FROM phone WHERE device=?", (device,))
        return dict(rows[0]) if rows else {}

    def deliver_pending(self):
        # One delivery worker, independent of the browser and any slow schedule scans.
        now = int(time.time())
        for row in self.query("SELECT * FROM pending_alert WHERE due<=?", (now,)):
            key = (row["device"], row["started"], row["topic"])
            if not self.query("""SELECT 1 FROM device d JOIN phone p ON d.id=p.device
                    WHERE d.id=? AND d.started=? AND p.topic=? AND p.enabled=1
                    AND d.film IS NOT NULL AND d.alerted IS NOT NULL""", key):
                self.write("DELETE FROM pending_alert WHERE device=? AND started=? AND topic=?", key)
                continue
            expired = now >= row["expires"]
            ok = not expired and relay(row["topic"], row["message"], row["url"])
            with closing(sqlite3.connect(self.db)) as conn, conn:
                if expired or ok:
                    conn.execute("DELETE FROM pending_alert WHERE device=? AND started=? AND topic=?", key)
                    result = "Sent to ntfy" if ok else "Phone delivery failed. Retry window ended."
                else:
                    wait = (10, 30, 60, 120)[min(row["attempts"], 3)]
                    conn.execute("""UPDATE pending_alert SET attempts=attempts+1, due=?
                                 WHERE device=? AND started=? AND topic=?""",
                                 (min(int(time.time())+wait, row["expires"]), *key))
                    result = "Phone delivery failed. Retrying automatically."
                conn.execute("""UPDATE phone SET result=? WHERE device=? AND EXISTS
                    (SELECT 1 FROM device WHERE id=phone.device AND started=? AND film IS NOT NULL)
                    AND topic=?""", (result, *key))

    def delivery_loop(self):
        while not self.stop.is_set():
            self.delivery_wake.clear()
            try:
                self.deliver_pending()
            except (sqlite3.Error, OSError):
                log("Delivery temporarily unavailable. Retrying.")
            self.delivery_wake.wait(2)

    def notify(self, device, sub, title, body):
        try:
            webpush(subscription_info=json.loads(sub), data=json.dumps({"title":title,"body":body}),
                    vapid_private_key=self.key, vapid_claims={"sub":os.environ["DESK_PUSH_CONTACT"]},
                    ttl=900, timeout=8)
            return True
        except Exception as ex:
            if getattr(getattr(ex, "response", None), "status_code", None) in (404, 410):
                self.write("UPDATE device SET subscription=NULL WHERE id=? AND subscription=?",
                           (device, sub))
            log("Push delivery failed. In-app alert retained.")
            return False

    def signal(self, slug, shows):
        for user in self.query("SELECT * FROM device WHERE film=? AND alerted IS NULL", (slug,)):
            names = [BRANCHES[i] for i in json.loads(user["branches"])]
            hit = next((s for s in shows if s.branch.split(",")[0] in names), None)
            if not hit:
                continue
            film = self.films[slug]
            now = int(time.time())
            # Commit the alert and its delivery together so a restart cannot lose it.
            with closing(sqlite3.connect(self.db)) as conn, conn:
                changed = conn.execute("""UPDATE device SET alerted=? WHERE id=? AND film=?
                              AND started=? AND alerted IS NULL""",
                              (now, user["id"], slug, user["started"])).rowcount
                if changed:
                    conn.execute("""INSERT OR REPLACE INTO pending_alert
                        (device,started,topic,message,url,due,expires)
                        SELECT device,?,topic,?,?,?,? FROM phone WHERE device=? AND enabled=1""",
                        (user["started"], f"{film.title} — {hit.branch}, {hit.day}, {hit.clock}. Tap to see shows.",
                         film.url, now, now+900, user["id"]))
            if changed:
                self.delivery_wake.set()
            if changed and user["subscription"] and os.getenv("DESK_PUSH_CONTACT"):
                self.push_pool.submit(self.notify, user["id"], user["subscription"],
                                      self.films[slug].title + " — shows available",
                                      f"{hit.branch} • {hit.day}, {hit.clock}. Tap to compare seats.")

    def snapshot(self, device):
        rows = self.query("SELECT * FROM device WHERE id=?", (device,))
        if not rows or not rows[0]["film"]:
            return {"active":False}
        user = rows[0]
        slug = user["film"]
        state = self.states.get(slug, {}) if slug in self.films else {}
        phone = self.phone(device)
        branches = json.loads(user["branches"])
        names = [BRANCHES[i] for i in branches]
        shows = []
        for show in state.get("shows", []):
            if show.branch.split(",")[0] not in names:
                continue
            item = {"branch":show.branch.split(",")[0], "day":show.day, "label":show.label,
                    "price":show.price, "link":self.films[slug].url, "groups":[], "checked":False}
            saved = self.maps.get((slug, show))
            if saved and time.time()-saved[0] < 180:
                _, link, seats = saved
                options = groups(seats, user["count"])
                item.update(link=link, groups=[describe(g) for g in options[:6]], checked=True)
            shows.append(item)
        stale = bool(user["alerted"] and time.time()-user["alerted"]>900)
        return dict(active=True, film=slug, count=user["count"], branches=branches, stale=stale,
                    started=user["started"], alerted=user["alerted"], shows=shows,
                    status=state.get("status", "Checking the schedule…"),
                    updated=state.get("updated"), subscribed=bool(user["subscription"]),
                    phone=bool(phone.get("enabled")),delivery=phone.get("result",""))

    def check_film(self, page, slug):
        film = self.films[slug]
        load_movie(page, film)
        days = [" ".join(t.split()[-2:]) for t in page.locator(TABS).all_inner_texts()]
        if not days:
            raise Pause("Date tabs unavailable.")
        matches = []
        for day in days:
            daily = read_shows(page, day)
            if daily:
                matches.extend(daily)
                self.states[slug] = dict(shows=matches[:], updated=int(time.time()),
                                         status="Checking remaining dates…")
                self.signal(slug, daily)
            if self.stop.is_set():
                return
        self.states[slug] = dict(shows=matches, updated=int(time.time()),
                                 status="Watching for matching shows.")

    def check_map(self, page, slug, show):
        open_show(page, self.films[slug], show)
        seats, selected = seating(page)
        path = urlsplit(page.url).path.rstrip("/")
        if not selected and re.fullmatch(r"/shows/[\w-]+/seats", path):
            self.maps[slug, show] = (time.time(), SITE + path, seats)
        else:
            raise Pause("Could not confirm a public seat map.")

    def loop(self, page):
        next_check = {}
        retry = {}
        while not self.stop.is_set():
            now = time.time()
            if now-self.last_catalogue > 900:
                self.last_catalogue = now
                try:
                    fresh = {f.url.split("/")[-1]: f for f in catalogue(page)}
                    if fresh:
                        self.films = fresh
                        self.failed = False
                        log(f"Phone site ready with {len(fresh)} titles.")
                except Exception:
                    self.failed = True
                    self.last_catalogue = now-780
                    log("Catalogue unavailable. Retrying in two minutes.")
            users = self.query("SELECT * FROM device WHERE film IS NOT NULL")
            tasks = {}
            for user in users:
                slug = user["film"]
                if slug not in self.films:
                    continue
                if user["alerted"] and now-user["alerted"] > 900:
                    continue
                tasks.setdefault(slug, set()).update(json.loads(user["branches"]))
            due = [s for s in tasks if next_check.get(s, 0)<=now]
            if due:
                slug = min(due, key=lambda s:next_check.get(s, 0))
                try:
                    self.check_film(page, slug)
                    retry[slug] = PERIOD
                except Exception as exc:
                    retry[slug] = 300 if isinstance(exc, Pause) else min(600,retry.get(slug, PERIOD)*2)
                    self.states[slug] = dict(status="Schedule unavailable. Retrying automatically.")
                    log(f"Schedule paused for {slug}. Retry in {retry[slug]} seconds.")
                next_check[slug] = time.time()+retry[slug]
                continue
            queue = []
            for slug, branches in tasks.items():
                state = self.states.get(slug, {})
                shows = state.get("shows", [])
                if shows and now-state["updated"] < PERIOD:
                    self.signal(slug, shows)
                if state.get("pause_maps"):
                    continue
                for show in shows:
                    if show.branch.split(",")[0] in [BRANCHES[i] for i in branches]:
                        age = now-self.maps.get((slug,show),(0,))[0]
                        if age>150:
                            queue.append((slug,show))
            if queue:
                # Check new shows before revisiting early maps on a large programme.
                slug, show = min(queue, key=lambda key: self.maps.get(key, (0,))[0])
                try:
                    self.check_map(page, slug, show)
                except Exception as ex:
                    self.states[slug]["status"] = "Seat check paused. Open the show on Star Cineplex."
                    if isinstance(ex, Pause):
                        next_check[slug] = time.time()+300
                    self.states[slug]["pause_maps"] = True
                self.stop.wait(2)
            else:
                self.wake.wait(2)
                self.wake.clear()

    def run(self):
        while not self.stop.is_set():
            try:
                with sync_playwright() as p:
                    channel = os.getenv("DESK_BROWSER", "msedge" if os.name=="nt" else "chromium")
                    with p.chromium.launch(channel=channel, headless=True) as browser:
                        page = browser.new_page(timezone_id="Asia/Dhaka",locale="en-US")
                        page.set_default_timeout(10000)
                        self.loop(page)
            except Exception as ex:
                self.failed = True
                log(f"Cinema reader stopped ({type(ex).__name__}). Check browser installation.")
                self.stop.wait(60)


class WebsiteNotices(HTMLParser):
    label = re.compile(r"(?:^|[\s_-])(?:notices?|announcements?|বিজ্ঞপ্তি|নোটিশ)(?:$|[\s_:-])", re.I)
    void = set("area base br col embed hr img input link meta param source track wbr".split())
    elements = set("article aside section div dialog header li p span marquee blockquote".split())

    def __init__(self):
        super().__init__()
        self.stack, self.items, self.parts = [], [], []
        self.active = self.hidden = 0
        self.has_main = False

    def handle_starttag(self, tag, attrs):
        if tag == "main":
            self.has_main = True
        if tag == "br":
            self.handle_data(" ")
        if tag in self.void:
            return
        self.stack.append(tag)
        data = dict(attrs)
        if self.hidden:
            return
        if tag in ("script","style","template","noscript") or "hidden" in data or data.get("aria-hidden") == "true":
            self.hidden = len(self.stack)
            return
        if tag in ("h1","h2","h3","h4","p","li"):
            self.handle_data(" ")
        if self.active or tag not in self.elements or len(self.items) >= 10:
            return
        label = " ".join(data.get(k) or "" for k in ("aria-label","class","id","data-testid"))
        if (self.label.search(label) or data.get("role") == "alert" or
                "data-notice" in data or "data-announcement" in data):
            self.active = len(self.stack)

    def handle_data(self, text):
        if self.active and not self.hidden:
            self.parts.append(text)

    def handle_endtag(self, tag):
        if tag not in self.stack:
            return
        while self.stack:
            if self.hidden == len(self.stack):
                self.hidden = 0
            if self.active == len(self.stack):
                text = " ".join("".join(self.parts).split())
                if len(text) >= 8 and not re.fullmatch(r"(notices?|announcements?)\s*:?",text,re.I):
                    self.items.append(text[:1600])
                self.parts.clear()
                self.active = 0
            if self.stack.pop() == tag:
                break


def make_app(monitor, start_worker=True, hosted=False):
    @asynccontextmanager
    async def lifespan(_):
        if start_worker:
            threading.Thread(target=monitor.delivery_loop, daemon=True).start()
            threading.Thread(target=monitor.run, daemon=True).start()
        yield
        monitor.stop.set()
        monitor.wake.set()
        monitor.delivery_wake.set()
        monitor.push_pool.shutdown(wait=False)

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.mount("/assets", StaticFiles(directory=ROOT/"assets"), name="assets")

    @app.middleware("http")
    async def protect(req, call_next):
        origin = req.headers.get("origin")
        # The hosted service has a single HTTPS origin. The proxy terminates TLS.
        expected_origin = "https://" + req.url.netloc if hosted else str(req.base_url).rstrip("/")
        if req.method == "POST" and (req.headers.get("x-ticket-desk")!="1" or
                (origin and origin != expected_origin)):
            return Response(status_code=403)
        ident = req.cookies.get("desk")
        new = not ident or not re.fullmatch(r"[0-9a-f]{48}", ident)
        req.state.device = secrets.token_hex(24) if new else ident
        response = await call_next(req)
        response.headers["X-Content-Type-Options"]="nosniff"
        response.headers["X-Frame-Options"]="DENY"
        response.headers["Referrer-Policy"]="no-referrer"
        response.headers["Cache-Control"]="no-store"
        if new and req.url.path in ("/","/api/films"):
            response.set_cookie("desk", req.state.device, httponly=True, samesite="lax",
                                secure=hosted or req.url.scheme=="https",max_age=60*60*24*90)
        return response

    @app.get("/")
    def index():
        return FileResponse(ROOT/"dashboard.html")

    @app.get("/sw.js")
    def worker():
        return FileResponse(ROOT/"assets"/"sw.js", media_type="application/javascript")

    @app.get("/api/films")
    def films(req:Request):
        return {"films":[dict(asdict(f),slug=slug) for slug,f in monitor.films.items()],
                "locations":LOCATIONS, "hosted":hosted,
                "failed":monitor.failed,
                "phone":bool(monitor.phone(req.state.device).get("enabled")),
                "pushKey":monitor.public_key if os.getenv("DESK_PUSH_CONTACT") else None}

    @app.get("/api/notices")
    def notices(req:Request):
        paths = ["/", "/showtimes"]
        slug = monitor.snapshot(req.state.device).get("film")
        if slug and re.fullmatch(r"[\w-]+", slug):
            paths.append("/movies/" + slug)
        items, incomplete = {}, False
        with httpx.Client(timeout=5) as client:
            for path in paths:
                try:
                    page = client.get(SITE + path)
                    if not page.is_success or "text/html" not in page.headers.get("content-type",""):
                        incomplete = True
                        continue
                    parser = WebsiteNotices()
                    parser.feed(page.text)
                    parser.close()
                    if not parser.has_main and not parser.items:
                        incomplete = True
                    for text in parser.items:
                        items[text] = {"text":text, "path":path}
                except httpx.HTTPError:
                    incomplete = True
        return {"items":list(items.values()), "incomplete":incomplete}

    @app.post("/api/phone")
    def phone(req:Request):
        device=req.state.device
        monitor.write("INSERT OR IGNORE INTO phone(device,topic) VALUES(?,?)",
                      (device,"td-"+secrets.token_hex(20)))
        row=monitor.phone(device)
        return {"topic":row["topic"],"enabled":bool(row["enabled"]),"tested":bool(row["tested"])}

    @app.get("/api/qr")
    def qr(req:Request):
        topic=monitor.phone(req.state.device).get("topic")
        if not topic:
            raise HTTPException(404)
        image=io.BytesIO()
        qrcode.make("https://ntfy.sh/"+topic,image_factory=SvgPathImage).save(image)
        return Response(image.getvalue(),media_type="image/svg+xml")

    @app.post("/api/phone/test")
    def phone_test(req:Request):
        device=req.state.device
        now=int(time.time())
        topic=monitor.phone(device).get("topic")
        if not topic:
            raise HTTPException(400,"Connect a phone first.")
        if not monitor.write("UPDATE phone SET attempt=? WHERE device=? AND topic=? AND attempt<?",
                             (now,device,topic,now-30)):
            raise HTTPException(429,"Wait 30 seconds before testing again.")
        if not relay(topic,"Test alert from ShowBell. Return to ShowBell to confirm delivery."):
            raise HTTPException(503,"Could not reach ntfy. Check the server connection.")
        monitor.write("UPDATE phone SET tested=? WHERE device=? AND topic=?",(now,device,topic))
        return {"ok":True}

    @app.post("/api/phone/enable")
    def phone_enable(req:Request):
        if not monitor.write("UPDATE phone SET enabled=1 WHERE device=? AND tested>0",
                             (req.state.device,)):
            raise HTTPException(400,"Send a test alert first.")
        return {"ok":True}

    @app.post("/api/phone/off")
    def phone_off(req:Request):
        monitor.write("DELETE FROM phone WHERE device=?",(req.state.device,))
        monitor.write("DELETE FROM pending_alert WHERE device=?",(req.state.device,))
        return {"ok":True}

    @app.get("/api/status")
    def status(req:Request):
        return monitor.snapshot(req.state.device)

    @app.post("/api/watch")
    def watch(req:Request, choice:Watch):
        monitor.start(req.state.device, choice)
        return monitor.snapshot(req.state.device)

    @app.post("/api/stop")
    def stop(req:Request):
        monitor.write("UPDATE device SET film=NULL, alerted=NULL WHERE id=?", (req.state.device,))
        return {"active":False}

    @app.post("/api/subscribe")
    def subscribe(req:Request, sub:Subscription):
        if not os.getenv("DESK_PUSH_CONTACT") or not valid_endpoint(sub.endpoint):
            raise HTTPException(400,"Unsupported notification service")
        if set(sub.keys)!={"auth","p256dh"} or any(not re.fullmatch(r"[\w-]{16,140}",v) for v in sub.keys.values()):
            raise HTTPException(400,"Invalid subscription")
        monitor.write("""INSERT INTO device(id,subscription) VALUES(?,?)
                         ON CONFLICT(id) DO UPDATE SET subscription=excluded.subscription""",
                      (req.state.device,sub.model_dump_json()))
        return {"ok":True}

    @app.post("/api/unsubscribe")
    def unsubscribe(req:Request):
        monitor.write("UPDATE device SET subscription=NULL WHERE id=?",(req.state.device,))
        return {"ok":True}

    return app


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--lan",action="store_true")
    parser.add_argument("--open",action="store_true")
    parser.add_argument("--port",type=int,default=8765)
    args=parser.parse_args()
    hosts=["127.0.0.1"]
    if args.lan:
        try:
            with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as sock:
                sock.connect(("192.0.2.1",80))
                addr=sock.getsockname()[0]
            if ip_address(addr).is_private and addr not in hosts:
                hosts.append(addr)
        except OSError:
            print("No LAN address found. Open ShowBell on this PC.")
    sockets=[socket.create_server((host,args.port)) for host in hosts]
    url=f"http://{hosts[-1]}:{args.port}/"
    DATA.mkdir(exist_ok=True)
    qrcode.make(url,image_factory=SvgPathImage).save(str(DATA/"phone.svg"))
    print("ShowBell",url,flush=True)
    if args.open:
        threading.Timer(1,webbrowser.open,args=(f"http://127.0.0.1:{args.port}/",)).start()
    server=uvicorn.Server(uvicorn.Config(make_app(Monitor(DATA)), access_log=False,
                           log_level="warning",proxy_headers=False))
    server.run(sockets=sockets)


if __name__=="__main__":
    main()
