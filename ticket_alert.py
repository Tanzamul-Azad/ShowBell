"""Windows helper for the public Star Cineplex showtime and seat screens."""

import argparse
from dataclasses import dataclass, asdict
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import random
import re
import threading
import sys
from urllib.parse import urlsplit

from playwright.sync_api import Error, TimeoutError as BrowserTimeout, expect, sync_playwright

from seats import describe, groups, parse_seat
from checkout import Approval


SITE = "https://starcineplex.com"
LOGIN = SITE + "/login?returnTo=%2Ftickets"
TICKETS = SITE + "/tickets"
PANEL = Path(__file__).with_name("dashboard.html").resolve().as_uri()
# Append new locations so saved browser selections keep their original indices.
LOCATIONS = (
    "Bashundhara City Shopping Mall, Panthapath",
    "Shimanto Shambhar, Dhanmondi 2",
    "Bangladesh Military Museum, Bijoy Shoroni",
    "Centrepoint, Uttara",
    "SKS Tower, Mohakhali",
    "Sony Square, Mirpur",
    "Shimanto Tower, Narayanganj",
    "Bali Arcade, Chattogram",
    "Finlay Square, Chattogram",
)
BRANCHES = tuple(location.split(",")[0] for location in LOCATIONS)
DHAKA = timezone(timedelta(hours=6))
TABS = "#showtimes button[role=tab]"
SHOWS = '#showtimes [role=list][aria-label] button[role=listitem][aria-label]'
CELLS = '[role=grid] button[role=gridcell][data-seat-id]'
EMPTY = re.compile(r"Bookings open closer to release|No shows at .* on this date", re.I)
GATE = re.compile(r"verify you are human|checking your browser|just a moment|"
                  r"waiting room|you are in (?:the |a )?queue|complete the captcha|"
                  r"access denied|too many requests", re.I)


class Pause(Exception):
    """Leave the current browser page for the user."""


class Retry(Exception):
    """Temporary schedule failure, before any show is opened."""


@dataclass(frozen=True)
class Film:
    title: str
    url: str
    status: str
    poster: str
    badges: tuple = ()
    details: str = ""


def catalogue(page):
    films = {}
    for status in ("now-showing", "coming-soon"):
        visit(page, f"{SITE}/movies?status={status}")
        main = page.locator("main").first
        main.locator('a[href^="/movies/"] img[alt]').first.wait_for(timeout=20000)
        main.get_by_text(re.compile(r"Showing all \d+ films?\b", re.I)).first.wait_for(timeout=20000)
        cards = main.locator('a[href^="/movies/"] img[alt]').evaluate_all(r"""images =>
            images.map(i => {
                const link = i.closest('a');
                const labels = link.innerText.split('\n').filter(t => /^(U|A|PG|[234]D)$/.test(t));
                const text = i.closest('article')?.innerText || '';
                const info = text.split('\n').find(t => /\/\s*\d+ min$/i.test(t)) || '';
                return [i.alt, link.pathname, i.currentSrc || i.src, labels, info];
            })""")
        count = re.search(r"Showing all (\d+) films?\b", main.inner_text(), re.I)
        found = set()
        for title, path, poster, labels, info in cards:
            if not re.fullmatch(r"/movies/[\w-]+", path) or not title.strip():
                continue
            if not poster.startswith(SITE + "/"):
                poster = ""
            films[path] = Film(title.strip(), SITE + path, status, poster, tuple(labels), info)
            found.add(path)
        if not count or len(found) != int(count[1]):
            raise Pause("The catalogue appears incomplete. Refresh it or check the cinema tab.")
    return list(films.values())


@dataclass(frozen=True)
class Show:
    day: str
    hall: str
    label: str
    price: str

    @property
    def branch(self):
        return self.hall.split(", ", 1)[1]

    @property
    def clock(self):
        return " ".join(self.label.split()[:2])

    def __str__(self):
        return f"{self.day} | {self.branch.split(',')[0]} | {self.label} | {self.price}"


def log(message):
    print(f"[{datetime.now(DHAKA):%H:%M:%S}] {message}", flush=True)


def check_access(page):
    if not page.url.startswith(SITE + "/"):
        raise Pause("The site redirected you. Check the browser.")
    if GATE.search(page.title() + "\n" + page.locator("body").inner_text()[:1500]):
        raise Pause("The site needs attention. Leave any waiting room open.")


def visit(page, url):
    response = page.goto(url, wait_until="domcontentloaded", timeout=60000)
    if response and response.status in (401, 403, 404, 410, 429):
        raise Pause(f"Star Cineplex returned HTTP {response.status}. Check the browser.")
    check_access(page)
    if response and response.status >= 400:
        raise Retry(f"HTTP {response.status}")


def load_movie(page, film):
    visit(page, film.url)
    page.locator(TABS).first.wait_for(timeout=20000)
    if page.locator("main h1").first.inner_text().strip() != film.title:
        raise Pause("Unexpected movie. Check the site and use its English view.")


def select_day(page, day):
    tab = page.locator(TABS).filter(has_text=re.compile(r"(?<!\d)" + re.escape(day) + r"\s*$"))
    if tab.count() != 1:
        raise Pause(f"The date {day} is no longer listed.")
    if tab.get_attribute("aria-selected") != "true":
        tab.click()
        expect(tab).to_have_attribute("aria-selected", "true")
        # The tab switches before the branch list is replaced.
        page.wait_for_timeout(1100)
    panel = page.locator("#showtimes")
    panel.locator("h3").or_(panel.get_by_text(EMPTY)).first.wait_for(timeout=15000)
    check_access(page)
    if tab.get_attribute("aria-selected") != "true":
        raise Pause("Date changed while reading the schedule.")


def read_shows(page, day, branches=BRANCHES):
    select_day(page, day)
    items = page.locator(SHOWS).evaluate_all("""buttons => buttons.map(b => ({
        hall: b.closest('[role=list][aria-label]').getAttribute('aria-label'),
        label: b.getAttribute('aria-label'), text: b.innerText,
        enabled: !!b.getClientRects().length && !b.matches(':disabled')
                 && !b.closest('[aria-disabled=true]')
    }))""")
    if not items and not page.locator("#showtimes").get_by_text(EMPTY).count():
        raise Retry("Unrecognized showtime layout")
    result = []
    for item in items:
        hall, label, text = item["hall"], item["label"], item["text"]
        if not item["enabled"] or re.search(r"sold out|unavailable|closed", label+" "+text, re.I):
            continue
        if hall.partition(", ")[2].split(",")[0] not in branches:
            continue
        if not re.match(r"^\d{1,2}:\d\d [AP]M\b", label):
            raise Pause("The showtime labels changed. Check the schedule manually.")
        price = re.search(r"৳\s*([\d,]+)", text)
        result.append(Show(day, hall, label, "from BDT " + price[1] if price else "see map"))
    return sorted(result, key=lambda show: datetime.strptime(show.clock, "%I:%M %p"))


def schedule(page, film, branches=BRANCHES, on_first=None):
    load_movie(page, film)
    days = [" ".join(t.split()[-2:]) for t in page.locator(TABS).all_inner_texts()]
    if not days or not all(re.fullmatch(r"\d{1,2} [A-Za-z]{3}", day) for day in days):
        raise Pause("Cannot read the date tabs. Use the English version of Star Cineplex.")
    shows = []
    for day in days:
        try:
            matches = read_shows(page, day, branches)
        except (Error, Retry, AssertionError):
            if not shows:
                raise
            check_access(page)
            log(f"Could not finish scanning from {day}. Showing confirmed matches.")
            break
        if matches and not shows:
            if on_first:
                on_first(matches[0])
            log(f"Showtimes found on {day}. Checking the other dates.")
        shows.extend(matches)
    log(f"{days[0]} to {days[-1]} | {len(shows)} matching shows")
    return shows


def watch(page, ui, film, branches, stop):
    def alert(first):
        threading.Thread(target=alarm, args=(stop,), daemon=True).start()
        ui.page.bring_to_front()
        ui.render("watch", film=film.title,
                  message=f"Shows found for {first.day}. Checking remaining dates…")

    delay = 40
    while True:
        try:
            shows = schedule(page, film, branches, on_first=alert)
            if shows:
                return shows
            delay = 40
        except (Error, Retry, AssertionError) as exc:
            if page.is_closed():
                raise Pause("Browser closed.") from exc
            if page.url.startswith("https://"):
                check_access(page)
            log(f"Schedule problem: {str(exc).splitlines()[0]}")
            delay = min(600, delay * 2)
        seconds = delay + random.randint(0, 10)
        message = "No matching shows yet." if delay == 40 else "Schedule unavailable. Retrying."
        log(f"{message} Next check in {seconds}s.")
        ui.render("watch", message=message, seconds=seconds)
        if ui.action(seconds):
            return []
        if page.url.startswith("https://"):
            check_access(page)
            if page.url != film.url:
                raise Pause("The cinema tab changed. Watching has paused.")
        ui.render("watch", message="Checking every listed date…")


def verify_show(page, film, show):
    check_access(page)
    if not re.fullmatch(r"/shows/[^/]+/seats/?", urlsplit(page.url).path):
        raise Pause("Expected the seat map. Please check the browser.")
    heading = page.get_by_test_id("tenant-seats-title")
    details = " ".join(heading.locator("xpath=following-sibling::p[1]").inner_text().split())
    date_pattern = rf"\b0?{re.escape(show.day)} \d{{4}} {re.escape(show.clock)}\b"
    if (heading.locator("span").first.inner_text().strip() != film.title
            or show.branch not in details or not re.search(date_pattern, details)):
        raise Pause("Film, branch, date or time changed. Check the seat map manually.")


def open_show(page, film, show):
    if page.url != film.url:
        load_movie(page, film)
    if show not in read_shows(page, show.day):
        raise Pause("This show changed or sold out. Check the updated schedule.")
    hall = page.get_by_role("list", name=show.hall, exact=True)
    hall.get_by_role("listitem", name=show.label, exact=True).click(timeout=6000)
    page.locator(CELLS).first.wait_for(timeout=20000)
    verify_show(page, film, show)


def seating(page):
    cells = page.locator(CELLS).evaluate_all("""buttons => buttons.map(b => ({
        code: b.dataset.seatId, label: b.getAttribute('aria-label') || '',
        column: b.getAttribute('aria-colindex'),
        selected: b.getAttribute('aria-selected') === 'true' || b.dataset.seatState === 'selected',
        available: b.dataset.seatState === 'available' && !b.matches(':disabled')
            && b.getAttribute('aria-selected') === 'false' && !b.closest('[aria-disabled=true]')
            && !!b.getClientRects().length
    }))""")
    seats = [seat for cell in cells if (seat := parse_seat(cell))]
    if not seats:
        raise Pause("Could not read seat labels or prices. Please check the map.")
    return seats, {c["code"] for c in cells if c["selected"]}


def select_group(page, film, show, block, map_url):
    chosen = set()
    for seat in block:
        if page.url != map_url:
            raise Pause("The seat map changed. Review your selection manually.")
        verify_show(page, film, show)
        current, selected = seating(page)
        if selected != chosen or any(s not in current for s in block if s.code not in chosen):
            raise Pause("Seat selection or price changed. Review any partial selection.")
        button = page.locator(f'{CELLS}[data-seat-id="{seat.code}"]')
        button.and_(page.locator('[data-seat-state=available][aria-selected=false]')).click(
            timeout=3500
        )
        expect(button).to_have_attribute("aria-selected", "true", timeout=4000)
        chosen.add(seat.code)
    if seating(page)[1] != chosen:
        raise Pause("Please verify the selected seats on screen.")
    log("Selected " + describe(block) + ". Review the final total and continue yourself.")


class Dashboard:
    def __init__(self, page):
        self.page = page
        page.goto(PANEL)

    def render(self, view, **data):
        if self.page.url != PANEL:
            raise Pause("Dashboard closed.")
        if view == "home":
            data["locations"] = LOCATIONS
        self.page.evaluate("state => render(state)", dict(view=view, **data))
        if view == "home":
            log(f"ShowBell ready. {len(data['films'])} films loaded.")
        elif view in ("welcome", "login"):
            log("Waiting for sign-in or guest selection.")

    def action(self, seconds=0):
        try:
            self.page.wait_for_function("() => !!window.choice", polling=200, timeout=seconds*1000)
        except BrowserTimeout:
            return None
        if self.page.url != PANEL:
            raise Pause("Dashboard closed.")
        return self.page.evaluate("() => {let c=window.choice;window.choice=null;return c}")


def open_in_browser(url):
    """Send only a public Cineplex link to the Windows HTTPS handler."""
    if url not in (LOGIN, TICKETS) and not re.fullmatch(
            re.escape(SITE) + r"/shows/[A-Za-z0-9-]+/seats(?:#ticket-desk=[a-f0-9]{48})?", url):
        raise Pause("Unexpected booking link. Open the film on Star Cineplex manually.")
    try:
        os.startfile(url)
    except OSError as exc:
        raise Pause("Windows could not open the default browser. Open this address manually: "
                    + url) from exc


def sign_in(ui, *, first_launch=False):
    if first_launch:
        ui.render("welcome")
        if ui.action()["type"] != "login":
            return
    # A normal browser has its own session. Never infer success from opening a URL.
    while True:
        ui.render("login")
        open_in_browser(TICKETS)
        if ui.action()["type"] != "login":
            return


def open_booking(page, film, show, block, map_url):
    if page.url != map_url:
        raise Pause("The show changed. Please review it again.")
    verify_show(page, film, show)
    seats, selected = seating(page)
    if selected or any(seat not in seats for seat in block):
        raise Pause("These seats or prices changed. Check availability again.")
    # Discard all query parameters and fragments from the guest map.
    link = SITE + urlsplit(map_url).path.rstrip("/")
    open_in_browser(link)
    return link


def alarm(stop):
    import winsound
    while not stop.is_set():
        try:
            winsound.Beep(1300, 320)
            winsound.Beep(1650, 320)
        except RuntimeError:
            winsound.MessageBeep()
        stop.wait(3)


def booking_help(ui, page, film, show, block, link, status=""):
    """Keep the public handoff available without touching a pending checkout."""
    details = dict(show=str(show), group=describe(block), link=link)
    while True:
        ui.render("booking", **details, status=status)
        command = ui.action()["type"]
        if command in ("home", "back"):
            return command
        if command in ("tickets", "reopen"):
            open_in_browser(TICKETS if command == "tickets" else link)
        if command != "monitor":
            continue
        delay = 60
        while True:
            ui.render("booking", **details, status="Checking the public seat map…", checking=True)
            try:
                visit(page, link)
                page.locator(CELLS).first.wait_for(timeout=15000)
                verify_show(page, film, show)
                if page.url.rstrip("/") != link:
                    raise Pause("The map link changed. Check the cinema tab.")
                current, _ = seating(page)
            except Pause as exc:
                status = str(exc)
                break
            except (Retry, Error):
                if page.is_closed():
                    raise Pause("Cinema tab closed.")
                if page.url.startswith("https://"):
                    try:
                        check_access(page)
                    except Pause as exc:
                        status = str(exc)
                        break
                seconds = delay + random.randint(0, 10)
                ui.render("booking", **details, monitoring=True,
                          status=f"Map unavailable. Checking again in {seconds} seconds.")
                if ui.action(seconds):
                    status = "Map checks stopped."
                    break
                delay = min(delay * 2, 300)
                continue
            status = "The public map loaded. "
            status += ("The suggested seats are listed at the same price."
                       if all(seat in current for seat in block)
                       else "Some seats or prices changed. Check your original booking tab.")
            ui.page.bring_to_front()
            try:
                import winsound
                winsound.MessageBeep()
            except (RuntimeError, ImportError):
                pass
            break


def auto_checkout(ui, page, film, show, block, link):
    """One explicit approval, one signed-in tab, and no automatic resubmissions."""
    ui.render("busy", message="Opening your approved seats in Chrome…")
    try:
        with Approval(link, film, show, block) as plan:
            open_in_browser(plan.url)
            received = plan.wait_for_extension()
    except OSError as exc:
        raise Pause("Another checkout may be active. Check Chrome before trying again.") from exc
    status = ("Your approved group was sent to Chrome. Check that tab for checkout or any site prompt."
              if received else "No response from the ShowBell extension. Check the Chrome tab before "
              "retrying. Install the extension in your signed-in profile for automatic checkout.")
    return booking_help(ui, page, film, show, block, link, status)


def seat_options(page, film, show, count):
    open_show(page, film, show)
    seats, selected = seating(page)
    if selected:
        raise Pause("The map already has selected seats.")
    link = SITE + urlsplit(page.url).path.rstrip("/")
    return link, groups(seats, count)


def scan_options(ui, page, film, count, shows, offers, summaries, stop):
    """Publish each result as soon as it is available. The user can choose mid-scan."""
    for index, show in enumerate(shows):
        if summaries[index]:
            continue
        try:
            link, options = seat_options(page, film, show, count)
            offers[index] = (link, options[0]) if options else None
            summaries[index] = describe(options[0]) if options else "No suitable group"
        except (Error, Retry):
            if page.is_closed():
                raise Pause("Cinema tab closed.")
            if page.url.startswith("https://"):
                check_access(page)
            summaries[index] = "Map unavailable. Scan paused."
            ui.page.evaluate("args => updateOffer(...args)", [index, summaries[index], False])
            break
        ui.page.evaluate("args => updateOffer(...args)", [index, summaries[index], bool(options)])
        command = ui.action(2 if index + 1 < len(shows) else 0.25)
        if command:
            stop.set()
            if command["type"] != "silence":
                return command
            ui.page.evaluate("() => silenceAlarm()")
    ui.page.evaluate("() => finishScan()")
    return ui.action()


def choose_show(ui, page, film, count, shows, stop):
    offers = [None] * len(shows)
    summaries = [""] * len(shows)
    scan = True
    while True:
        ui.render("shows", shows=[str(s) for s in shows], summaries=summaries,
                  ready=[bool(o) for o in offers], scanning=scan, ringing=not stop.is_set())
        cmd = (scan_options(ui, page, film, count, shows, offers, summaries, stop)
               if scan else ui.action())
        scan = False
        stop.set()
        if cmd["type"] in ("home", "watch"):
            return cmd["type"]
        if cmd["type"] == "compare":
            offers = [None] * len(shows)
            summaries = [""] * len(shows)
            scan = True
            continue
        if cmd["type"] not in ("show", "quick"):
            continue
        index = cmd["index"]
        show = shows[index]
        if cmd["type"] == "quick":
            if not offers[index]:
                continue
            link, block = offers[index]
            if auto_checkout(ui, page, film, show, block, link) == "home":
                return "home"
            offers[index] = None
            summaries[index] = "Recheck seats before a new attempt"
            continue
        ui.render("busy", message="Reading available seats…")
        link, options = seat_options(page, film, show, count)
        map_url = page.url
        offers[index] = (link, options[0]) if options else None
        summaries[index] = describe(options[0]) if options else "No suitable group"
        ui.render("seats", show=str(show), groups=[describe(g) for g in options])
        answer = ui.action()
        if answer["type"] == "auto":
            block = options[answer["index"]]
            if auto_checkout(ui, page, film, show, block, link) == "home":
                return "home"
            offers[index] = None
            summaries[index] = "Recheck seats before a new attempt"
        elif answer["type"] == "browser":
            block = options[answer["index"]]
            ui.render("busy", message="Rechecking your seats and prices…")
            link = open_booking(page, film, show, block, map_url)
            if booking_help(ui, page, film, show, block, link) == "home":
                return "home"
        elif answer["type"] == "accept":
            block = options[answer["index"]]
            ui.render("busy", message="Rechecking your seats and prices…")
            select_group(page, film, show, block, map_url)
            ui.render("done", message=f"{show} · {describe(block)}")
            page.bring_to_front()
            return "done"


def run(context):
    dashboard = context.pages[0] if context.pages else context.new_page()
    ui = Dashboard(dashboard)
    page = context.new_page()
    page.set_default_timeout(10000)
    dashboard.bring_to_front()
    films = []
    first_launch = True
    while True:
        try:
            if first_launch:
                first_launch = False
                sign_in(ui, first_launch=True)
            if not films:
                ui.render("busy", message="Loading the Star Cineplex programme…")
                films = catalogue(page)
            ui.render("home", films=[asdict(f) for f in films])
            command = ui.action()
            if command["type"] == "refresh":
                films = []
                continue
            if command["type"] == "login":
                sign_in(ui)
                continue
            if command["type"] != "start":
                continue
            film = films[command["index"]]
            branches = [BRANCHES[i] for i in command["branches"]]
            count = int(command["count"])
            if not branches or not 1 <= count <= 10:
                continue
            while True:
                ui.render("watch", film=film.title, message="Checking every listed date…")
                stop = threading.Event()
                try:
                    shows = watch(page, ui, film, branches, stop)
                    if not shows:
                        break
                    result = choose_show(ui, page, film, count, shows, stop)
                finally:
                    stop.set()
                if result == "home":
                    break
                if result == "done":
                    while not page.is_closed():
                        page.wait_for_timeout(1000)
                    return
        except (Pause, Error, Retry, AssertionError) as exc:
            if dashboard.is_closed() or page.is_closed() or dashboard.url != PANEL:
                return
            log(str(exc).splitlines()[0])
            message = str(exc) if isinstance(exc, (Pause, Retry)) else (
                "The site did not respond as expected. Check the cinema tab for a queue, "
                "sign-in prompt or partial seat selection before restarting.")
            ui.render("pause", message=message)
            dashboard.bring_to_front()
            ui.action()
            films = []


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true",
                        help="Read the catalogue and Doomsday schedule once, without signing in")
    args = parser.parse_args()
    with sync_playwright() as p:
        if args.check:
            browser = p.chromium.launch(channel="msedge")
            page = browser.new_page()
            films = catalogue(page)
            for film in films:
                print(film.status, film.title)
            target = next((f for f in films if "doomsday" in f.title.lower()), None)
            if target:
                for show in schedule(page, target):
                    print(show)
            browser.close()
            return
        with p.chromium.launch(channel="msedge", headless=False) as browser:
            with browser.new_context(no_viewport=True, locale="en-US",
                                     timezone_id="Asia/Dhaka", color_scheme="light") as context:
                run(context)


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")
    try:
        main()
    except KeyboardInterrupt:
        print("Stopped.")
    except Error as exc:
        if "closed" not in str(exc).lower():
            raise
