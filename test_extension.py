"""Exercise the actual unpacked extension against an intercepted, offline seat map."""

from pathlib import Path
import os
import re
from urllib.parse import urlsplit
from threading import Thread
import time
import unittest

from playwright.sync_api import sync_playwright

from checkout import Approval
from test_ticket_alert import FILM, SHOW, MAP, URL, row


EXT = Path(__file__).resolve().parent / "Chrome-Extension"
FIXTURE = MAP.split("</div><button onclick=")[0] + """
</div>
<span id="total" aria-label="Total: ৳0">৳0</span>
<button id="checkout" disabled>Continue</button>
<button id="pay">Pay now</button>
<script>
window.calls = {checkout:0, pay:0};
document.getElementById("checkout").onclick=()=>calls.checkout++;
document.getElementById("pay").onclick=()=>calls.pay++;
document.querySelector('[role=grid]').addEventListener("click",()=>{
    const n=document.querySelectorAll('[aria-selected=true]').length;
    const amount=n*400;
    document.getElementById("total").setAttribute("aria-label","Total: ৳"+amount);
    const button=document.getElementById("checkout");
    button.disabled=false;
    button.setAttribute("aria-label","Proceed to checkout with "+n+" seats for ৳"+amount);
});
</script>
"""


class CheckoutTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.p = sync_playwright().start()
        executable = os.environ.get("SHOWBELL_TEST_CHROMIUM", cls.p.chromium.executable_path)
        if not Path(executable).is_file():
            cls.p.stop()
            raise unittest.SkipTest("Install Playwright Chromium for unpacked extension tests.")
        cls.context = cls.p.chromium.launch_persistent_context(
            "", executable_path=executable, headless=True,
            args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"])

    @classmethod
    def tearDownClass(cls):
        cls.context.close()
        cls.p.stop()

    def check_page(self, html, approved=True):
        page = self.context.new_page()
        self.addCleanup(page.close)
        page.route("https://**/*", lambda r: r.fulfill(
            content_type="text/html; charset=utf-8", body=html))
        if approved:
            with Approval(URL, FILM, SHOW, row("D", [1, 2])) as plan:
                plan.deadline = time.monotonic() + 5
                worker = Thread(target=plan.wait_for_extension)
                worker.start()
                page.goto(plan.url)
                worker.join()
                self.assertTrue(plan.claimed)
        else:
            page.goto(URL)
        page.wait_for_timeout(1100)
        return page

    def test_exact_approval_continues_once_never_pays(self):
        page = self.check_page(FIXTURE)
        page.wait_for_function("calls.checkout===1",timeout=4000)
        self.assertEqual(page.evaluate("calls"), {"checkout": 1, "pay": 0})
        self.assertEqual(page.locator('[aria-selected=true]').count(), 2)

    def test_waits_for_cinema_readiness_before_continue(self):
        page = self.check_page(FIXTURE+'<p id="pending">This show needs a quick security check before seats are held.</p>')
        page.wait_for_timeout(900)
        self.assertEqual(page.evaluate("calls"), {"checkout":0,"pay":0})
        self.assertEqual(page.locator('[aria-selected=true]').count(), 2)
        page.evaluate("document.querySelector('#pending').remove()")
        page.wait_for_function("calls.checkout===1",timeout=4000)
        self.assertEqual(page.evaluate("calls"), {"checkout":1,"pay":0})

    def test_successful_transition_stops_at_payment_options(self):
        page=self.check_page(FIXTURE+"""
          <script>
          document.getElementById('checkout').onclick=()=>{
            calls.checkout++;
            history.pushState(null,'','/checkout');
            document.querySelector('[role=grid]').remove();
            const title=document.createElement('h1');
            title.textContent='Payment method';
            document.body.append(title);
          };
          </script>""")
        page.get_by_text("Payment method",exact=True).wait_for(timeout=4500)
        page.get_by_text("Continue requested once",exact=False).wait_for(state="hidden",timeout=2500)
        self.assertEqual(page.evaluate("calls"),{"checkout":1,"pay":0})

    def test_price_change_stops_before_clicking(self):
        page = self.check_page(FIXTURE.replace("Premium, ৳400", "Premium, ৳500"))
        self.assertEqual(page.evaluate("calls"), {"checkout": 0, "pay": 0})
        self.assertEqual(page.locator('[aria-selected=true]').count(), 0)

    def test_plain_show_url_does_nothing(self):
        page = self.check_page(FIXTURE, approved=False)
        self.assertEqual(page.locator('[aria-selected=true]').count(), 0)

    def test_friend_demo_stays_local_even_with_extension(self):
        root=EXT.parent
        unexpected=[]
        def route(r):
            url=urlsplit(r.request.url)
            if url.hostname=="showbell.pages.dev" and url.path=="/":
                html=(root/"dashboard.html").read_text(encoding="utf-8")
                return r.fulfill(content_type="text/html; charset=utf-8",body=html.replace(
                    "<head>",'<head><meta name="showbell-cloud" content="1">'))
            if url.hostname=="showbell.pages.dev" and url.path.startswith("/assets/"):
                return r.fulfill(path=root/url.path.lstrip("/"))
            unexpected.append(url.path)
            return r.abort()
        self.context.route("**/*",route)
        self.addCleanup(self.context.unroute,"**/*",route)
        page=self.context.new_page()
        self.addCleanup(page.close)
        page.set_default_timeout(5000)
        page.set_viewport_size({"width":390,"height":844})
        page.goto("https://showbell.pages.dev/?demo=1")
        page.get_by_role("button",name="Play full walkthrough").click()
        page.get_by_text("Tickets available",exact=True).wait_for()
        page.locator(".seat-plan[open]").wait_for()
        self.assertEqual(page.locator("[data-showbell-plan]").count(),0)
        page.get_by_text("Payment method",exact=True).wait_for(timeout=6500)
        page.get_by_text("F07, F08",exact=True).wait_for()
        page.get_by_role("button",name="Change preferences").click()
        page.get_by_label("Tickets").select_option("3")
        page.get_by_label("Branch",exact=True).select_option("Bashundhara City")
        page.get_by_label("Seats",exact=True).select_option("Back")
        page.get_by_role("button",name="Start demo alert").click()
        page.get_by_role("button",name="Choose seats").click()
        self.assertTrue(page.get_by_role("button",name="Preview checkout").is_disabled())
        page.locator(".suggested button").first.click()
        page.get_by_role("button",name="Preview checkout").click()
        page.get_by_text("J06, J07, J08",exact=True).wait_for()
        page.get_by_text("৳1,200",exact=True).wait_for()
        self.assertFalse(page.evaluate("document.documentElement.scrollWidth>innerWidth"))
        self.assertEqual(unexpected,[])

    def test_first_visit_email_and_extension_setup(self):
        root = EXT.parent
        mail = {"ready": True}
        telegram = {"ready": True}
        link = "https://t.me/ExampleBot?start=" + "a"*32
        requests = []
        def route(r):
            path = urlsplit(r.request.url).path
            if path == "/":
                html = (root/"dashboard.html").read_text(encoding="utf-8")
                return r.fulfill(content_type="text/html", body=html.replace(
                    "<head>", '<head><meta name="showbell-cloud" content="1">'))
            if path == "/assets/qr.js":
                return r.fulfill(content_type="text/javascript", path=root/"showbell/node_modules/uqr/dist/index.mjs")
            if path.startswith("/assets/"):
                return r.fulfill(path=root/path.lstrip("/"))
            if path == "/api/films":
                return r.fulfill(json=dict(cloud=True, hosted=True, locations=["City"],
                    films=[dict(slug="sample", title="Sample", status="coming-soon")]))
            if path == "/api/channels":
                return r.fulfill(json=dict(email=mail, telegram=telegram))
            if path == "/api/channels/connect":
                if r.request.post_data_json["kind"] == "telegram":
                    requests.append("connect")
                    telegram.update(pending=True, link=link)
                    return r.fulfill(json=dict(link=link))
                mail.update(pending=True, address="test@example.org")
            if path == "/api/channels/test":
                requests.append(r.request.post_data_json["kind"])
                telegram.update(last=dict(event="test", result="sent"))
            if path == "/api/channels/verify":
                mail.update(pending=False, connected=True)
            return r.fulfill(json={})
        def open_page(mobile=False):
            options = dict(service_workers="block")
            if mobile:
                options.update(user_agent="Mozilla/5.0 (Linux; Android 14) Chrome/143 Mobile",
                               viewport={"width": 360, "height": 740}, is_mobile=True, has_touch=True)
            ctx = self.context.browser.new_context(**options)
            self.addCleanup(ctx.close)
            ctx.route("**/*", route)
            page = ctx.new_page()
            page.set_default_timeout(5000)
            page.goto("https://offline.test/")
            page.get_by_text("Connect email", exact=True).wait_for()
            return page
        mobile = open_page(True)
        self.assertFalse(mobile.get_by_text("Set up extension", exact=True).count())
        self.assertFalse(mobile.get_by_text("Extension setup", exact=True).count())
        self.assertFalse(mobile.get_by_text("Try demo", exact=True).count())
        self.assertFalse(mobile.evaluate("document.documentElement.scrollWidth>innerWidth"))
        mobile.get_by_role("button", name="Hide setup").click()
        mobile.reload()
        mobile.locator(".film").first.wait_for()
        self.assertFalse(mobile.locator(".first-steps").count())
        mobile.goto("https://offline.test/?telegram=1")
        mobile.get_by_role("dialog").get_by_text("Connect Telegram", exact=True).click()
        launch = mobile.get_by_role("link", name="Open Telegram")
        self.assertEqual(launch.get_attribute("href"), link)
        self.assertEqual(launch.get_attribute("target"), "_blank")
        self.assertFalse(mobile.locator(".telegram-qr").count())
        mobile.reload()
        mobile.get_by_role("button", name="Email & Telegram").click()
        launch.wait_for()
        self.assertEqual(requests, ["connect"])
        telegram.clear()
        telegram.update(ready=True, connected=True)
        mobile.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        mobile.get_by_text("Private chat · Connected", exact=True).wait_for()
        mobile.get_by_role("button", name="Send test").click()
        mobile.get_by_text("Test · Accepted by Telegram", exact=True).wait_for()
        self.assertEqual(requests, ["connect", "telegram"])
        mobile.close()
        telegram.clear()
        telegram.update(ready=True)
        page = open_page()
        setup = page.get_by_role("link", name="Set up extension")
        self.assertEqual(setup.get_attribute("href"), "/?setup=1")
        page.get_by_text("Connect email", exact=True).click()
        page.get_by_label("Email address").fill("test@example.org")
        page.get_by_role("button", name="Send code").click()
        page.get_by_label("Email code").fill("123456")
        page.get_by_role("button", name="Verify email", exact=True).click()
        page.get_by_text("Email connected.", exact=True).wait_for()
        page.get_by_role("button", name="Close", exact=True).click()
        self.assertTrue(setup.is_visible())
        self.assertFalse(page.get_by_text("Connect email", exact=True).count())
        page.goto("https://offline.test/?email=1")
        page.get_by_role("button", name="Send test", exact=True).wait_for()
        self.assertEqual(page.url, "https://offline.test/")
        page.get_by_role("button", name="Close", exact=True).click()
        page.locator(".first-steps").get_by_text("Connect Telegram", exact=True).click()
        page.locator(".telegram-qr").wait_for()
        self.assertTrue(page.locator(".telegram-qr").evaluate(
            "c => c.getContext('2d').getImageData(4,4,1,1).data[0] === 0"))
        self.assertEqual(requests, ["connect", "telegram", "connect"])

    def test_settings_open_before_watching_and_closed_after(self):
        root = EXT.parent
        watching = {}
        watch = dict(active=True, film="sample", started=91, count=1, branches=[0], days=[], period="any", classes=[],
                     zone="middle-center", again=True, shows=[], status="Watching for matching shows.", updated=int(time.time()))
        def route(r):
            path = urlsplit(r.request.url).path
            if path == "/":
                html = (root/"dashboard.html").read_text(encoding="utf-8")
                return r.fulfill(content_type="text/html", body=html.replace(
                    "<head>", '<head><meta name="showbell-cloud" content="1">'))
            if path.startswith("/assets/") and (root/path.lstrip("/")).is_file():
                return r.fulfill(path=root/path.lstrip("/"))
            if path == "/api/films":
                return r.fulfill(json=dict(cloud=True, hosted=True, locations=["City"],
                    films=[dict(slug="sample", title="Sample", status="coming-soon")]))
            if path == "/api/prices":
                return r.fulfill(json=dict(prices=[dict(branch=0, category="premium", min=40000, max=45000)]))
            if path == "/api/watch":
                watching.update(watch)
                return r.fulfill(json=watch)
            if path == "/api/status":
                return r.fulfill(json=watching or dict(active=False))
            return r.fulfill(json={})
        ctx = self.context.browser.new_context(service_workers="block")
        self.addCleanup(ctx.close)
        ctx.route("**/*", route)
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.goto("https://offline.test/")
        picker = page.locator(".zone-picker")
        def pick_film():
            page.locator(".film", has_text="Sample").first.click()
            page.get_by_role("button", name="Watch for shows").wait_for()
        pick_film()
        # Before watching, class, days and seat area are on show without a tap.
        self.assertTrue(picker.evaluate("d => d.open"))
        page.locator(".class-picker").get_by_role("button", name="Premium ৳400–450").wait_for()
        # Closing it sticks while the panel is drawn again.
        picker.locator("summary").click()
        picker.evaluate("d => d.dataset.drawn = 'before'")
        page.locator(".film", has_text="Sample").first.click()
        page.wait_for_function("document.querySelectorAll('.zone-picker').length===1 && !document.querySelector('.zone-picker[data-drawn]')")
        self.assertFalse(picker.evaluate("d => d.open"))
        picker.locator("summary").click()
        self.assertTrue(picker.evaluate("d => d.open"))
        # The watch page keeps it closed so the status and Auto-book stay in view.
        page.get_by_role("button", name="Watch for shows").click()
        page.get_by_text("Watching for matching shows.", exact=True).wait_for()
        self.assertFalse(page.locator(".zone-picker").evaluate("d => d.open"))
        self.assertTrue(page.locator(".zone-picker summary").inner_text().startswith("Any class · Middle center"))

    def test_web_user_replaces_suggestion_and_approves_exact_seats(self):
        # All hosts are intercepted. Exercise the real ShowBell UI and both content scripts.
        root = EXT.parent
        link = "https://starcineplex.com/shows/00000000-0000-0000-0000-000000000001/seats"
        branch = "Bashundhara City Shopping Mall"
        show = dict(id=link.split("/")[-2], branch=branch, day="17 Dec",
                    label="1:15 PM 2D", link=link, available=4, compared=True,
                    prices={"premium":40000}, groups=[])
        data = dict(film="sample", active=True, started=77, count=2, branches=[0], shows=[show])
        seats = [dict(row="D", column=n, category="premium", price=40000,
                      seatId=f"D0{n}", available=True) for n in range(1,5)]
        seats.append(dict(row="D",column=26,category="premium",price=40000,
                          seatId="D22",available=False))
        screen = FIXTURE.replace('<div role="grid">','<div role="grid">'+
                                 MAP.split('<div role="grid">')[1].split('</div>')[0]
                                 .replace("D01","D03").replace("D02","D04"))
        def route(r):
            url = urlsplit(r.request.url)
            if r.request.url.split("#")[0]==link:
                return r.fulfill(content_type="text/html; charset=utf-8",body=screen)
            if url.hostname not in ("showbell.pages.dev","offline.test"):
                return r.abort()
            if url.path=="/":
                html=(root/"dashboard.html").read_text(encoding="utf-8")
                return r.fulfill(content_type="text/html; charset=utf-8",body=html.replace(
                    "<head>",'<head><meta name="showbell-cloud" content="1">'))
            if url.path in ["/assets/desk.js","/assets/phone.js","/assets/desk.css","/assets/Outfit.ttf"]:
                return r.fulfill(path=root/url.path.lstrip("/"))
            if url.path=="/assets/ShowBell-Chrome.zip":
                return r.fulfill(content_type="application/zip",body=b"test-download")
            if url.path=="/api/films":
                return r.fulfill(json=dict(cloud=True,hosted=True,locations=[branch],
                                           films=[dict(slug="sample",title="Sample",status="now-showing")]))
            if url.path=="/api/status":
                return r.fulfill(json=data)
            if url.path=="/api/channels":
                return r.fulfill(json=dict(trial=dict(film="sample",count=2,show=show)))
            if url.path=="/api/showtimes" and "id=" not in url.query:
                return r.fulfill(json=dict(shows=[show]))
            if url.path in ("/api/seats","/api/showtimes"):
                return r.fulfill(json=dict(open=True,checkedAt=int(time.time()*1000),rows=["D"],
                    fares=[dict(category="premium",price=40000,available=4,codes=["D01","D02"])],
                    seats=seats,groups=[],suggestions=[dict(codes=["D01","D02"],label="D01 D02 | Premium | BDT 800")]))
            return r.fulfill(json={})
        self.context.route("**/*",route)
        self.addCleanup(self.context.unroute,"**/*",route)
        page=self.context.new_page()
        self.addCleanup(page.close)
        page.set_default_timeout(5500)
        # The second test origin has no matching content script. Refreshing must
        # restore the trial pair without sending anything to the cinema.
        mobile=self.context.browser.new_context(is_mobile=True,has_touch=True,
            user_agent="Mozilla/5.0 (Linux; Android 14) Chrome/143.0.0.0 Mobile Safari/537.36",
            viewport={"width":390,"height":844},service_workers="block")
        self.addCleanup(mobile.close)
        mobile.route("**/*",route)
        phone=mobile.new_page()
        phone.goto("https://offline.test/?setup=1")
        phone.get_by_role("button",name="Browse films").wait_for(timeout=5000)
        self.assertFalse(phone.get_by_role("link",name="Download extension").count())
        self.assertNotIn("://extensions",phone.locator("body").inner_text())
        self.assertFalse(phone.get_by_role("button",name="Check installation").count())
        self.assertFalse(phone.evaluate("document.documentElement.scrollWidth>innerWidth"))
        phone.goto("https://offline.test/?trial="+show["id"])
        # Suggestions are outlined, never chosen for the visitor.
        phone.get_by_text("4 available · Suggested D01, D02",exact=True).wait_for(timeout=5500)
        self.assertEqual(phone.locator(".chair.picked").count(),0)
        self.assertEqual(phone.locator(".chair.hint").all_inner_texts(),["D01","D02"])
        self.assertFalse(phone.get_by_role("dialog",name="Set up auto-select").is_visible())
        self.assertFalse(phone.get_by_role("button",name="Set up auto-select").is_visible())
        self.assertTrue(phone.get_by_role("button",name="Choose seats on Cineplex",exact=True).is_visible())
        edge=self.context.browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
            service_workers="block")
        self.addCleanup(edge.close)
        edge.route("**/*",route)
        guide=edge.new_page()
        guide.set_default_timeout(5000)
        guide.goto("https://offline.test/?setup=1")
        guide.get_by_text("edge://extensions",exact=True).wait_for()
        self.assertEqual(guide.get_by_text("chrome://extensions",exact=True).count(),0)
        guide.get_by_role("button",name="Check installation").click()
        guide.get_by_text("Extension not detected.",exact=False).wait_for()
        guide.goto("https://offline.test/?trial="+show["id"])
        guide.get_by_role("dialog",name="Set up auto-select").get_by_text("edge://extensions",exact=True).wait_for()
        page.goto("https://showbell.pages.dev/?setup=1")
        page.get_by_text("The ShowBell extension is active",exact=False).wait_for()
        self.assertEqual(page.get_by_role("link",name="Download extension").count(),0)
        page.goto("https://offline.test/?setup=1")
        page.get_by_text("chrome://extensions",exact=True).wait_for()
        self.assertEqual(page.get_by_role("link",name="Download extension").get_attribute("href"),"/assets/ShowBell-Chrome.zip")
        page.goto("https://offline.test/?trial="+show["id"])
        popup=page.get_by_role("dialog",name="Set up auto-select")
        popup.wait_for()
        self.assertIn("Extract the ZIP",popup.inner_text())
        self.assertEqual(popup.locator("ol").evaluate("e => getComputedStyle(e).listStyleType"),"decimal")
        self.assertEqual(page.locator("html").get_attribute("lang"),"en")
        with page.expect_download() as download:
            popup.get_by_role("link",name="Download extension").click()
        self.assertEqual(download.value.suggested_filename,"ShowBell-Chrome.zip")
        popup.get_by_role("button",name="Not now").click()
        self.assertEqual(page.get_by_role("button",name="Clear",exact=True).count(),0)
        for code in ("D03","D04"):
            page.get_by_label(code+" · premium").click()
        page.get_by_role("button",name="Set up auto-select").click()
        with page.expect_navigation():
            page.get_by_role("button",name="Refresh & restore seats").click()
        page.get_by_text("4 available · Selected D03, D04",exact=True).wait_for()
        self.assertFalse(popup.is_visible())
        self.assertEqual(page.locator("[data-showbell-plan]").count(),0)
        self.assertEqual(page.locator(".chair.picked").count(),2)
        self.assertEqual(page.locator(".chair.picked").all_inner_texts(),["D03","D04"])
        self.assertEqual(page.locator(".chair.taken").inner_text(),"")
        self.assertTrue(page.get_by_label("D22 · premium · Unavailable").is_disabled())
        page.set_viewport_size({"width":390,"height":844})
        page.reload()
        page.get_by_text("4 available · Selected D03, D04",exact=True).wait_for()
        self.assertEqual(page.locator(".zoomed .chair.picked").all_inner_texts(),["D03","D04"])
        page.get_by_role("button",name="Fit map",exact=True).click()
        page.get_by_role("button",name="Zoom",exact=True).click()
        self.assertEqual(page.locator(".zoomed .chair.picked").all_inner_texts(),["D03","D04"])
        page.set_viewport_size({"width":1280,"height":800})
        page.goto("https://showbell.pages.dev/?now=1&count=2")
        page.get_by_role("button",name="View showtimes").click()
        page.get_by_role("button",name="Choose seats").click()
        page.get_by_text("Pick 2 seats or tap a suggestion, then Select & continue.",exact=True).wait_for()
        self.assertFalse(popup.is_visible())
        self.assertEqual(page.locator(".chair.picked").count(),0)
        self.assertEqual(page.locator(".chair.hint").all_inner_texts(),["D01","D02"])
        page.locator(".suggested button").first.click()
        page.get_by_role("button",name="Select & continue").wait_for()
        self.assertEqual(page.locator(".chair.picked").all_inner_texts(),["D01","D02"])
        self.assertEqual(page.locator(".chair.hint").count(),0)
        self.assertNotIn("Stop watching",page.locator("body").inner_text())
        self.assertIn("seat="+show["id"],page.url)
        page.get_by_label("D03 · premium").click()
        self.assertEqual(page.locator(".chair.picked").all_inner_texts(),["D02","D03"])
        seats[2]["available"]=False
        page.get_by_role("button",name="Refresh seats",exact=True).click()
        page.get_by_text("D03 unavailable or repriced",exact=False).wait_for()
        self.assertEqual(page.locator(".chair.picked").all_inner_texts(),["D02"])
        self.assertFalse(page.locator("[data-showbell-plan]").count())
        seats[2]["available"]=True
        page.goto("https://showbell.pages.dev/")
        page.get_by_role("button",name="Choose seats").click()
        page.get_by_label("D01 · premium").wait_for()
        if page.get_by_role("button",name="Clear",exact=True).count():
            page.get_by_role("button",name="Clear",exact=True).click()
        for code in ("D03","D04"):
            page.get_by_label(code+" · premium").click()
        self.assertIn("Selected D03, D04",page.locator(".class-choice").inner_text())
        prompts=[]
        def approve(dialog):
            prompts.append(dialog.message)
            if "D03, D04 · BDT 800" in dialog.message:
                dialog.accept()
            else:
                dialog.dismiss()
        page.once("dialog",approve)
        with self.context.expect_page(timeout=5500) as created:
            page.get_by_role("button",name="Select & continue").click()
        target=created.value
        self.addCleanup(target.close)
        target.wait_for_function("window.calls?.checkout===1",timeout=6000)
        self.assertEqual(len(prompts),1)
        page.get_by_text("Check the Cineplex tab.",exact=False).wait_for()
        self.assertEqual(page.locator("[data-showbell-plan]").count(),0)
        self.assertEqual(target.locator("[aria-selected=true]").all_inner_texts(),["D03","D04"])
        self.assertEqual(target.evaluate("calls"),{"checkout":1,"pay":0})

    def open_retry_case(self, num, responses, backup=False):
        path = f"/shows/00000000-0000-0000-0000-{num:012}/seats"
        loads = []
        def route(r):
            url = urlsplit(r.request.url)
            if url.hostname == "showbell.pages.dev":
                return r.fulfill(content_type="text/html", body="""<dialog open>
                    <input class="allow-backups" type=checkbox checked>
                    <button>Approve</button></dialog>""")
            if url.path == "/checkout":
                return r.fulfill(content_type="text/html", body="""<h1>Payment method</h1>
                    <button onclick="window.paid=true">Pay now</button>""")
            if url.hostname != "starcineplex.com" or url.path != path:
                return r.abort()
            status, html = responses[min(len(loads), len(responses)-1)]
            loads.append(status)
            return r.fulfill(status=status, content_type="text/html; charset=utf-8", body=html)
        self.context.route("**/*", route)
        self.addCleanup(self.context.unroute, "**/*", route)
        page = self.context.new_page()
        self.addCleanup(page.close)
        page.set_default_timeout(12000)
        page.goto("https://showbell.pages.dev/")
        page.wait_for_selector("html[data-showbell-version]")
        def group(*codes):
            return [dict(code=code, category="premium", price=400) for code in codes]
        plan = dict(title="Sample", time="1:15 PM", day="17 Dec", branch="Bashundhara City Shopping Mall",
                    path=path, expires=int(time.time()*1000)+45000, seats=group("D01","D02"),
                    backups=[group("D03","D04")] if backup else [])
        page.locator("button").evaluate("(b,p)=>b.dataset.showbellPlan=JSON.stringify(p)", plan)
        page.on("dialog", lambda d: d.accept())
        with self.context.expect_page(timeout=5000) as new:
            page.locator("button").click()
        target = new.value
        self.addCleanup(target.close)
        target.set_default_timeout(12000)
        return page, target, loads

    def test_busy_get_recovers_and_notifies_payment(self):
        paid = FIXTURE.replace("()=>calls.checkout++", "()=>{calls.checkout++;location.assign('/checkout')}")
        page, target, loads = self.open_retry_case(10, [(503,"<h1>Service unavailable</h1>"), (200,paid)])
        page.get_by_text("Payment ready for Sample",exact=False).wait_for()
        self.assertEqual(loads, [503,200])
        self.assertEqual(target.url, "https://starcineplex.com/checkout")
        self.assertFalse(target.evaluate("!!window.paid"))

    def test_only_explicit_no_hold_allows_new_attempt(self):
        failed = FIXTURE.replace("()=>calls.checkout++", """()=>{
            calls.checkout++;
            document.body.insertAdjacentHTML("beforeend",'<p role=alert>No seats were held. Please try again.</p>');
        }""")
        page, target, loads = self.open_retry_case(11, [(200,failed),(200,FIXTURE)])
        page.get_by_text("Retrying in",exact=False).wait_for()
        self.assertEqual(target.evaluate("calls"), {"checkout":1,"pay":0})
        target.wait_for_url("https://starcineplex.com/**")
        page.get_by_text("Checking checkout",exact=False).wait_for()
        target.wait_for_function("window.calls?.checkout===1")
        self.assertEqual(loads,[200,200])
        self.assertEqual(target.evaluate("calls"), {"checkout":1,"pay":0})

    def test_ambiguous_checkout_no_retry_or_duplicate_tab(self):
        page, target, loads = self.open_retry_case(12, [(200,FIXTURE+"<p>Server busy</p>")])
        target.wait_for_function("window.calls?.checkout===1")
        target.evaluate("document.body.insertAdjacentHTML('beforeend','<p role=alert>Gateway timeout</p>')")
        page.locator("button[data-showbell-plan]").evaluate("b=>{b.disabled=false;b.textContent='Approve'}")
        count=len(self.context.pages)
        page.locator("button[data-showbell-plan]").click()
        target.wait_for_timeout(5500)
        self.assertEqual(len(self.context.pages),count)
        self.assertEqual(loads,[200])
        self.assertEqual(target.evaluate("calls"), {"checkout":1,"pay":0})
        self.assertNotIn("Payment ready",page.title())

    def test_backup_requires_unavailable_primary_and_matching_price(self):
        extra = MAP.split('<div role="grid">')[1].split('</div>')[0].replace("D01","D03").replace("D02","D04")
        sold = FIXTURE.replace('data-seat-state="available"', 'data-seat-state="sold"',1)
        sold = sold.replace('<div role="grid">','<div role="grid">'+extra)
        page, target, loads = self.open_retry_case(13, [(200,sold)], True)
        target.wait_for_function("window.calls?.checkout===1")
        self.assertEqual(target.locator('[aria-selected=true]').all_inner_texts(),["D03","D04"])
        self.assertEqual(target.evaluate("calls"),{"checkout":1,"pay":0})
        page, target, loads = self.open_retry_case(14, [(200,sold.replace("৳400","৳500"))], True)
        page.get_by_text("No approved alternative",exact=False).wait_for()
        self.assertEqual(target.evaluate("calls"),{"checkout":0,"pay":0})

    def test_cancel_retries_does_not_open_another_map(self):
        page, target, loads = self.open_retry_case(15, [(200,"<h1>Service unavailable</h1>"),(200,FIXTURE)])
        page.get_by_role("button",name="Stop retries").click()
        page.get_by_text("Stopped by you",exact=False).wait_for()
        target.wait_for_timeout(5300)
        self.assertEqual(loads,[200])

    def test_same_tab_payment_heading_and_manual_payment_only(self):
        spa = FIXTURE.replace("()=>calls.checkout++", """()=>{
            calls.checkout++;
            history.pushState(null,'','/checkout');
            document.querySelector('[role=grid]').remove();
            document.body.insertAdjacentHTML("afterbegin","<h2>Select payment method</h2>");
        }""")
        page, target, loads = self.open_retry_case(16, [(200, spa)])
        page.get_by_text("Payment ready for Sample",exact=False).wait_for()
        self.assertEqual(target.evaluate("calls"), {"checkout":1,"pay":0})
        self.assertIn("Payment ready", target.title())
        self.assertIn("Payment ready", page.title())

    def test_busy_page_stop_on_verification_or_changed_price(self):
        page,target,loads=self.open_retry_case(17,[(200,FIXTURE.replace("৳400","৳500"))],True)
        page.get_by_text("price or category changed",exact=False).wait_for()
        self.assertEqual(target.evaluate("calls"),{"checkout":0,"pay":0})
        self.assertEqual(loads,[200])

    def extension_worker(self):
        for worker in self.context.service_workers:
            if worker.url.startswith("chrome-extension://"):
                return worker
        return self.context.wait_for_event("serviceworker")

    def test_armed_autobook_books_matching_show_once(self):
        # Arm from the real ShowBell page. The release, ShowBell and Cineplex are all intercepted.
        root = EXT.parent
        movie = "dded1001-0000-0000-0000-00000000000a"
        venue = "8be12859-1385-45b6-89da-46ab8154ea3d"
        show_id = "00000000-0000-0000-0000-000000000003"
        link = "https://starcineplex.com/shows/" + show_id + "/seats"
        branch = "Bashundhara City Shopping Mall"
        selling = {"on": False}
        api_calls = []
        release = dict(id=show_id, movieId=movie, ownerOrgId="0ab00001-0000-0000-0000-000000000001",
                       venueId=venue, date=time.strftime("%Y-%m-%d", time.gmtime(time.time() + 3 * 86400)),
                       time="13:15", status="Selling", availableSeats=4, onlineSeats=4, format="2D",
                       pricing=[dict(category="premium", price=40000)])
        show = dict(id=show_id, branch=branch, day="17 Dec", label="1:15 PM 2D", link=link, available=4,
                    compared=True, prices={"premium": 40000}, groups=[])
        watch = dict(film="sample", active=True, started=78, count=2, branches=[0], days=[], period="any",
                     zone="middle-center", again=True, classes=["premium"], shows=[], status="Watching for matching shows.")
        seats = [dict(row="D", column=n, category="premium", price=40000, seatId=f"D0{n}", available=True)
                 for n in range(1, 5)]
        def route(r):
            url = urlsplit(r.request.url)
            if url.hostname == "api.kichole.com":
                api_calls.append(url.path + "?" + url.query)
                return r.fulfill(json=[release] if selling["on"] else [])
            if r.request.url.split("#")[0] == link:
                return r.fulfill(content_type="text/html; charset=utf-8", body=FIXTURE)
            if url.hostname != "showbell.pages.dev":
                return r.abort()
            if url.path == "/":
                html = (root / "dashboard.html").read_text(encoding="utf-8")
                return r.fulfill(content_type="text/html; charset=utf-8", body=html.replace(
                    "<head>", '<head><meta name="showbell-cloud" content="1">'))
            if url.path in ["/assets/desk.js", "/assets/phone.js", "/assets/desk.css", "/assets/Outfit.ttf"]:
                return r.fulfill(path=root / url.path.lstrip("/"))
            if url.path == "/api/films":
                return r.fulfill(json=dict(cloud=True, hosted=True, locations=[branch, "Sony Square, Mirpur"],
                    venues=[venue, "07ce0273-2b9f-4563-a02c-bb160284cb3b"],
                    films=[dict(slug="sample", id=movie, title="Sample", status="coming-soon")]))
            if url.path == "/api/prices":
                return r.fulfill(json=dict(prices=[dict(branch=0, category="premium", min=40000, max=45000),
                                                   dict(branch=0, category="vip", min=90000, max=90000),
                                                   dict(branch=3, category="royal", min=140000, max=180000)]))
            if url.path == "/api/status":
                # After the release the watch lists shows. The armed status must stay visible.
                return r.fulfill(json=dict(watch, updated=int(time.time()), shows=[show] if selling["on"] else [],
                                           alerted=int(time.time()) if selling["on"] else None))
            if url.path == "/api/showtimes" and "id=" not in url.query:
                return r.fulfill(json=dict(shows=[show] if selling["on"] else []))
            if url.path == "/api/showtimes":
                return r.fulfill(json=dict(open=True, checkedAt=int(time.time() * 1000), rows=["D"],
                    fares=[dict(category="premium", price=40000, available=4, codes=["D01", "D02"])],
                    seats=seats, groups=[], suggestions=[dict(codes=["D01", "D02"], label="D01 D02 | Premium | BDT 800")]))
            return r.fulfill(json={})
        self.context.route("**/*", route)
        self.addCleanup(self.context.unroute, "**/*", route)
        worker = self.extension_worker()
        self.addCleanup(worker.evaluate, "chrome.storage.local.remove('showbell-armed').then(()=>chrome.alarms.clear('showbell-armed-check'))")
        page = self.context.new_page()
        self.addCleanup(page.close)
        page.set_default_timeout(6000)
        page.goto("https://showbell.pages.dev/")
        page.get_by_role("button", name="Test voice").click()
        page.get_by_role("button", name=re.compile("^Test voice · ")).wait_for()
        page.get_by_text("2 tickets · Premium · Bashundhara City", exact=True).wait_for()
        page.get_by_text("Premium ৳400–450 at your branches today.", exact=False).wait_for()
        price = page.get_by_label("Max price per ticket (৳)")
        self.assertEqual(price.input_value(), "450", "filled from today's Premium price")
        # The class picker offers classes at the chosen branch only, with today's prices.
        page.locator(".zone-picker summary").click()
        for where in (".zone-picker", ".auto-book"):
            self.assertEqual(page.locator(where + " .class-picker button").all_inner_texts(),
                             ["Any class", "Premium ৳400–450", "VIP ৳900"])
            self.assertEqual(page.locator(where + " .class-picker [aria-pressed=true]").all_inner_texts(), ["Premium ৳400–450"])
        # The class can be changed right in the Auto-book box, and the alert settings follow.
        page.locator(".auto-book .class-picker").get_by_role("button", name="Any class").click()
        page.get_by_text("2 tickets · Any class · Bashundhara City", exact=True).wait_for()
        page.wait_for_function("document.querySelector('.zone-picker summary').textContent.startsWith('Any class · Middle center')")
        self.assertEqual(page.locator(".zone-picker .class-picker [aria-pressed=true]").all_inner_texts(), ["Any class"])
        page.locator(".auto-book .class-picker").get_by_role("button", name="Premium ৳400–450").click()
        page.get_by_text("2 tickets · Premium · Bashundhara City", exact=True).wait_for()
        self.assertEqual(price.input_value(), "450")
        price.fill("500")
        arm = page.get_by_role("button", name="Arm auto-booking")
        prompts = []
        def accept(dialog):
            prompts.append(dialog.message)
            dialog.accept()
        page.on("dialog", accept)
        arm.click()
        page.get_by_text("Armed · 2 tickets · Premium · 1 branch · up to ৳500 each.", exact=True).wait_for()
        self.assertIn("2 tickets · Premium · up to BDT 500 each · 1 branch · any day", prompts[0])
        self.assertIn("You finish any security check and pay", prompts[0])
        page.get_by_text("every 30 seconds", exact=False).wait_for()
        self.assertTrue(api_calls and api_calls[0] == "/inventory/api/shows?movieId=" + movie)
        self.assertFalse([p for p in self.context.pages if "seat=" in p.url or p.url.startswith(link)],
                         "nothing opens before tickets are on sale")
        # Tickets open. Re-arming checks at once instead of waiting for the 30-second alarm.
        page.get_by_role("button", name="Disarm").click()
        selling["on"] = True
        page.get_by_role("button", name="Arm auto-booking").click()
        end = time.monotonic() + 20
        target = None
        while time.monotonic() < end and not target:
            target = next((p for p in self.context.pages if p.url.startswith(link)), None)
            page.wait_for_timeout(200)
        self.assertIsNotNone(target, "Cineplex seat page did not open")
        target.wait_for_function("window.calls?.checkout===1", timeout=8000)
        self.assertEqual(target.evaluate("calls"), {"checkout": 1, "pay": 0})
        trigger = next(p for p in self.context.pages if "seat=" + show_id in p.url)
        self.assertIn("&count=2&branches=0&seat=" + show_id, trigger.url)
        self.assertEqual(trigger.locator(".chair.picked").all_inner_texts(), ["D01", "D02"])
        self.assertEqual(len(prompts), 2, "the booking itself asks nothing more")
        page.reload()
        page.get_by_text("Checkout started. Check the Cineplex tab.", exact=True).wait_for()
        self.assertGreaterEqual(page.locator(".phone-show").count(), 1, "status shown beside the open shows")
        calls = len(api_calls)
        worker.evaluate("checkArmed()")
        page.wait_for_timeout(500)
        self.assertEqual(len(api_calls), calls, "one booking only, no further checks")
        for p in self.context.pages:
            if p not in (page,) and not p.url.startswith("chrome-extension"):
                p.close()

    def test_web_plan_exact_group_once_offline(self):
        page = self.context.new_page()
        self.addCleanup(page.close)
        path = "/shows/00000000-0000-0000-0000-000000000002/seats"
        self.context.route("https://starcineplex.com/**", lambda r: r.fulfill(
            content_type="text/html; charset=utf-8",body=FIXTURE))
        self.addCleanup(self.context.unroute, "https://starcineplex.com/**")
        page.route("https://showbell.pages.dev/**",lambda r: r.fulfill(
            content_type="text/html; charset=utf-8",body="<dialog open><button>Choose</button></dialog>"))
        page.goto("https://showbell.pages.dev/")
        page.wait_for_selector("html[data-showbell-extension]",timeout=4000)
        page.locator("button").evaluate("(b,p)=>b.dataset.showbellPlan=JSON.stringify(p)",{
            "title":"Sample","time":"1:15 PM","day":"17 Dec","branch":"Bashundhara City Shopping Mall",
            "path":path,"expires":int(time.time()*1000)+45000,
            "seats":[{"code":s,"category":"premium","price":400} for s in ("D01","D02")]})
        page.once("dialog",lambda dialog:dialog.accept())
        with self.context.expect_page(timeout=5000) as created:
            page.locator("button").click()
        target=created.value
        self.addCleanup(target.close)
        # The extension creates about:blank before navigating the new tab.
        # Wait for the fixture to run, then verify the exact destination.
        target.wait_for_function("window.calls?.checkout===1",timeout=6000)
        self.assertEqual(target.url.split("#")[0], "https://starcineplex.com" + path)
        self.assertEqual(target.evaluate("calls"), {"checkout":1,"pay":0})
        target.reload()
        target.wait_for_timeout(800)
        self.assertEqual(target.evaluate("calls"), {"checkout":0,"pay":0})
