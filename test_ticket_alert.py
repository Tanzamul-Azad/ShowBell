"""Offline tests. Edge requests are intercepted before any network access."""

from dataclasses import asdict
import unittest
from unittest.mock import Mock, patch

from playwright.sync_api import sync_playwright

from seats import groups, Seat, together
from ticket_alert import (
    BRANCHES, Dashboard, Film, Pause, SITE, Show, open_show, read_shows,
    seating, select_group, sign_in, open_in_browser, open_booking, booking_help, TICKETS, schedule,
)


def row(letter, columns, price=400):
    return [Seat(f"{letter}{i:02}", letter, x, "Premium", price, True)
            for i, x in enumerate(columns, 1)]


class RankingTests(unittest.TestCase):
    def test_excludes_front_even_when_only_front_is_available(self):
        seats = row("A", [1, 2]) + row("B", [1]) + row("C", [6])
        self.assertEqual(groups(seats, 2), [])

    def test_center_back_first(self):
        seats = [s for r in "ABCDEF" for s in row(r, range(1, 7))]
        self.assertEqual([s.code for s in groups(seats, 2)[0]], ["D03", "D04"])
        self.assertTrue(all(s.row not in "AB" for g in groups(seats, 2) for s in g))

    def test_aisle_is_not_adjacency(self):
        seats = row("A", [2, 3]) + row("B", [3, 6]) + row("C", [8, 9])
        self.assertEqual(len(groups(seats, 2)), 1)
        self.assertEqual(groups(seats, 2)[0][0].row, "C")

    def test_nearby_only_when_needed(self):
        seats = row("A", [3]) + row("B", [4, 5]) + row("C", [4, 5])
        self.assertTrue(all(together(g) for g in groups(seats, 2)))
        self.assertFalse(together(groups(seats, 4)[0]))
        self.assertEqual(groups(seats, 5), [])


FILM = Film("Sample", SITE + "/movies/sample", "coming-soon", "")
SHOW = Show("17 Dec", "Hall 1, Bashundhara City Shopping Mall, Panthapath",
            "1:15 PM 2D - Hall 1", "from BDT 400")
URL = SITE + "/shows/example/seats"
SCHEDULE = f"""
<main><h1>Sample</h1>
<section id="showtimes"><button role="tab" aria-selected="true">Thu<br>17 Dec</button>
<h3>Bashundhara</h3><div role="list" aria-label="{SHOW.hall}">
<button role="listitem" aria-label="{SHOW.label}" onclick="location.href='{URL}'">from ৳400</button>
<button role="listitem" disabled aria-label="3:15 PM">from ৳400</button>
<button role="listitem" aria-label="6:15 PM">Sold out</button></div>
<div role="list" aria-label="Hall 1, Shimanto Tower, Narayanganj">
<button role="listitem" aria-label="1:15 PM">from ৳400</button></div></section></main>
"""
MAP = """
<h1 data-testid="tenant-seats-title"><span>Sample</span></h1>
<p>Bashundhara City Shopping Mall, Panthapath Thu, 17 Dec 2026 1:15 PM</p>
<div role="grid">
""" + "".join(f"""
<button role="gridcell" aria-colindex="{i}" data-seat-id="D0{i}" aria-selected="false"
 data-seat-state="available" aria-label="Row D seat D0{i}, available, Premium, ৳400"
 onclick="this.setAttribute('aria-selected','true');this.dataset.seatState='selected'">D0{i}</button>
""" for i in (1, 2)) + """
</div><button onclick="document.title='checkout'">Continue</button>
"""


class BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.p = sync_playwright().start()
        cls.b = cls.p.chromium.launch(channel="msedge")

    @classmethod
    def tearDownClass(cls):
        cls.b.close()
        cls.p.stop()

    def setUp(self):
        self.page = self.b.new_context().new_page()
        self.addCleanup(self.page.context.close)
        self.page.route("https://**/*", lambda r: r.fulfill(
            content_type="text/html; charset=utf-8", body=MAP if r.request.url == URL else SCHEDULE))
        self.page.goto(FILM.url)

    def test_branch_sold_out_and_disabled(self):
        self.assertEqual(read_shows(self.page, SHOW.day, BRANCHES[:2]), [SHOW])
        self.assertEqual(read_shows(self.page, SHOW.day, ["Shimanto Shambhar"]), [])
        all_shows = read_shows(self.page, SHOW.day)
        self.assertEqual(len(all_shows), 2)
        self.assertEqual(all_shows[1].branch, "Shimanto Tower, Narayanganj")

    def test_alert_before_finishing_date_scan(self):
        self.page.route(FILM.url, lambda r: r.fulfill(content_type="text/html; charset=utf-8",
            body=SCHEDULE.replace("</section>", '<button role="tab">Fri 18 Dec</button></section>')))
        events = []
        def read(page, day, branches):
            events.append(day)
            return [SHOW]
        with patch("ticket_alert.read_shows", side_effect=read):
            schedule(self.page, FILM, on_first=lambda show: events.append("alarm"))
        self.assertEqual(events, ["17 Dec", "alarm", "18 Dec"])

    @patch("ticket_alert.os.startfile", create=True)
    def test_login_uses_default_browser(self, launch):
        ui = Mock()
        ui.action.side_effect = [{"type":"login"}, {"type":"continue"}]
        sign_in(ui, first_launch=True)
        launch.assert_called_once_with("https://starcineplex.com/tickets")
        self.assertEqual(self.page.url, FILM.url)

    @patch("ticket_alert.os.startfile", create=True)
    def test_guest_does_not_launch_browser(self, launch):
        ui = Mock()
        ui.action.return_value = {"type":"guest"}
        sign_in(ui, first_launch=True)
        launch.assert_not_called()

    @patch("ticket_alert.os.startfile", create=True)
    def test_handoff_opens_public_link_without_selecting(self, launch):
        self.page.goto(URL)
        self.page.evaluate("history.replaceState(null, '', '?resume=1#details')")
        block = groups(seating(self.page)[0], 2)[0]
        result = open_booking(self.page, FILM, SHOW, block, self.page.url)
        self.assertEqual(result, URL)
        launch.assert_called_once_with(URL)
        self.assertFalse(seating(self.page)[1])

    @patch("ticket_alert.os.startfile", create=True)
    def test_unexpected_urls_are_never_launched(self, launch):
        for url in ("https://example.com/shows/123/seats", "file:///C:/", SITE+"/account",
                    URL+"?secret=x", SITE+"/shows/../seats"):
            with self.assertRaises(Pause):
                open_in_browser(url)
        launch.assert_not_called()

    @patch("ticket_alert.os.startfile", create=True)
    @patch("winsound.MessageBeep")
    def test_public_map_recovery_leaves_checkout_alone(self, beep, launch):
        self.page.goto(URL)
        block = groups(seating(self.page)[0], 2)[0]
        statuses = iter((503, 200))
        self.page.route(URL, lambda r: r.fulfill(status=next(statuses),
                        content_type="text/html; charset=utf-8", body=MAP))
        ui = Mock()
        ui.action.side_effect = [{"type":"monitor"}, None, {"type":"tickets"}, {"type":"back"}]
        self.assertEqual(booking_help(ui, self.page, FILM, SHOW, block, URL), "back")
        self.assertGreaterEqual(ui.action.call_args_list[1].args[0], 60)
        beep.assert_called_once()
        launch.assert_called_once_with(TICKETS)
        self.assertFalse(seating(self.page)[1])
        self.assertNotEqual(self.page.title(), "checkout")

    def test_map_monitor_pauses_on_rate_limit(self):
        self.page.route(URL, lambda r: r.fulfill(status=429, body="Too many requests"))
        ui = Mock()
        ui.action.side_effect = [{"type":"monitor"}, {"type":"home"}]
        self.assertEqual(booking_help(ui, self.page, FILM, SHOW, row("C", [2]), URL), "home")
        self.assertIn("429", ui.render.call_args.kwargs["status"])

    def test_only_click_accepted_group(self):
        open_show(self.page, FILM, SHOW)
        seats, selected = seating(self.page)
        self.assertFalse(selected)
        block = groups(seats, 2)[0]
        select_group(self.page, FILM, SHOW, block, URL)
        self.assertEqual(seating(self.page)[1], {"D01", "D02"})
        self.assertNotEqual(self.page.title(), "checkout")

    def test_changed_price_stops_before_any_click(self):
        self.page.goto(URL)
        block = groups(seating(self.page)[0], 2)[0]
        self.page.locator('[data-seat-id="D02"]').evaluate(
            "e=>e.setAttribute('aria-label','Row D seat D02, available, Premium, ৳600')")
        with self.assertRaises(Pause):
            select_group(self.page, FILM, SHOW, block, URL)
        self.assertFalse(seating(self.page)[1])

    def test_dashboard_choices(self):
        ui = Dashboard(self.page)
        ui.render("home", films=[asdict(FILM)])
        self.page.locator("select").select_option("3")
        self.page.get_by_text("Watch for shows").click()
        self.assertEqual(ui.action(2), {"type":"start","index":0,"count":3,"branches":[0,1]})
        ui.render("watch", film=FILM.title, seconds=30)
        self.page.get_by_text("Stop watching").click()
        self.assertEqual(ui.action(2)["type"], "home")
        ui.render("shows", shows=[str(SHOW)], summaries=[""], ringing=True)
        self.page.get_by_text("See seats").click()
        self.assertEqual(ui.action(2), {"type":"show","index":0})
        ui.render("seats", show=str(SHOW), groups=["B01 B02 | Premium | BDT 800"])
        self.page.get_by_text("Select & continue").click()
        self.assertEqual(ui.action(2), {"type":"auto","index":0})
        ui.render("seats", show=str(SHOW), groups=["B01 B02 | Premium | BDT 800"])
        self.page.locator(".booking-mode select").select_option("browser")
        self.page.get_by_text("Open seat map").click()
        self.assertEqual(ui.action(2), {"type":"browser","index":0})
        ui.render("seats", show=str(SHOW), groups=["B01 B02 | Premium | BDT 800"])
        self.page.locator(".booking-mode select").select_option("accept")
        self.page.get_by_text("Accept & select").click()
        self.assertEqual(ui.action(2), {"type":"accept","index":0})

    def test_choose_all_or_a_single_branch(self):
        self.page.set_viewport_size({"width":360,"height":640})
        ui = Dashboard(self.page)
        ui.render("home", films=[asdict(FILM)])
        self.page.locator(".film").click()
        choose = self.page.get_by_role("button", name="Choose branches")
        choose.click()
        self.assertEqual(self.page.locator(".branch-picker input:checked").count(),2)
        self.page.get_by_text("All branches", exact=True).click()
        self.page.get_by_text(f"Apply ({len(BRANCHES)})").click()
        self.page.get_by_text("Watch for shows").click()
        self.assertEqual(ui.action(2)["branches"],list(range(len(BRANCHES))))
        ui.render("home", films=[asdict(FILM)])
        self.page.locator(".film").click()
        choose.click()
        self.page.get_by_text("Clear", exact=True).click()
        self.assertTrue(self.page.get_by_text("Apply",exact=True).is_disabled())
        self.page.get_by_text("Shimanto Tower").click()
        self.page.get_by_text("Apply (1)").click()
        self.page.get_by_text("Watch for shows").click()
        self.assertEqual(ui.action(2)["branches"],[BRANCHES.index("Shimanto Tower")])

    def test_mobile_catalogue_and_light_theme(self):
        self.page.emulate_media(color_scheme="dark")
        self.page.set_viewport_size({"width": 360, "height": 780})
        ui = Dashboard(self.page)
        ui.render("home", films=[asdict(FILM)])
        self.page.evaluate("document.fonts.ready")
        self.assertTrue(self.page.evaluate('document.fonts.check("700 36px Outfit")'))
        self.assertEqual(self.page.evaluate("getComputedStyle(document.body).backgroundColor"),
                         "rgb(255, 255, 255)")
        self.page.get_by_role("button", name="Coming soon", exact=True).click()
        self.page.locator(".film").click()
        self.assertFalse(self.page.locator(".grid").is_visible())
        self.assertFalse(self.page.locator(".headline").is_visible())
        self.page.get_by_role("button", name="One more ticket").click()
        self.assertTrue(self.page.evaluate("document.body.scrollWidth <= innerWidth"))
        self.page.get_by_text("Watch for shows").click()
        self.assertEqual(ui.action(2)["count"], 3)

    def test_seat_offer_can_be_accepted_while_scanning(self):
        ui = Dashboard(self.page)
        ui.render("shows", shows=[str(SHOW)], summaries=[""], scanning=True, ringing=True)
        self.page.evaluate("updateOffer(0,'D01 D02 | Premium | BDT 800',true)")
        self.page.get_by_text("Select & continue",exact=True).click()
        self.assertEqual(ui.action(2), {"type":"quick","index":0})


if __name__ == "__main__":
    unittest.main()
