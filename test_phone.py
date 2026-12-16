"""Offline tests. Never publish to ntfy or contact a cinema."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

try:
    from fastapi.testclient import TestClient
    import mobile_server as server
except ModuleNotFoundError as ex:
    if ex.name not in {"fastapi", "uvicorn", "pywebpush", "qrcode", "py_vapid", "httpx"}:
        raise
    raise unittest.SkipTest("Install requirements-phone.txt for phone tests") from ex

from ticket_alert import BRANCHES, Film, Show, SITE
from cloud_server import create_app


class HostingTests(unittest.TestCase):
    def test_site_notices_only(self):
        parser = server.WebsiteNotices()
        parser.feed('<main><p>Coming soon</p><div hidden class="notice">Old notice</div>'
                    '<section class="site-announcement">New <strong>opening hours</strong>'
                    '<script>ignore()</script></section><aside data-notice><h3>Notice</h3>'
                    '<p>Screen 1 closed</p></aside></main>')
        parser.close()
        self.assertEqual(parser.items, ["New opening hours","Notice Screen 1 closed"])

    def test_missing_password_stops_startup(self):
        with tempfile.TemporaryDirectory() as path, self.assertRaises(ValueError):
            create_app(Path(path), "", start_worker=False)

    def test_hosted_access_and_https_proxy(self):
        with tempfile.TemporaryDirectory() as path:
            password = "test-only-password-for-this-run"
            app = create_app(Path(path), password, start_worker=False)
            with TestClient(app, base_url="https://desk.example") as client:
                self.assertEqual(client.get("/healthz").text, "ok")
                for route in ("/", "/api/films", "/api/status", "/assets/phone.js"):
                    self.assertEqual(client.get(route).status_code, 401)
                client.auth = ("desk", password)
                response = client.get("/")
                self.assertEqual(response.status_code, 200)
                self.assertIn("Secure",response.headers["set-cookie"])
                self.assertTrue(client.get("/api/films").json()["hosted"])
                client.headers.update({"X-Ticket-Desk":"1","origin":"https://desk.example"})
                self.assertEqual(client.post("/api/phone").status_code,200)
                self.assertEqual(client.post("/api/phone",headers={"origin":"https://else.example"}).status_code,403)
                self.assertEqual(client.get("/api/qr").status_code,200)
                cookie = client.cookies["desk"]
            with TestClient(create_app(Path(path), password, start_worker=False)) as proxy:
                # Hosting providers often forward HTTP internally while preserving Host.
                proxy.headers.update({"Host":"desk.example","X-Ticket-Desk":"1","origin":"https://desk.example"})
                proxy.cookies.set("desk",cookie)
                proxy.auth = ("desk", password)
                self.assertEqual(proxy.get("/api/qr").status_code,200)
                self.assertEqual(proxy.post("/api/phone/off").status_code,200)


class PhoneTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.reader = server.Monitor(Path(folder.name))
        self.addCleanup(self.reader.push_pool.shutdown)
        self.reader.films["dune"] = Film("Dune", SITE + "/movies/dune", "now-showing", "")
        self.app = server.make_app(self.reader, start_worker=False)
        self.a, self.b = self.client(), self.client()
        self.choice = {"film":"dune","branches":[1],"count":2}
        stub = patch.object(server, "relay", return_value=True)
        self.send = stub.start()
        self.addCleanup(stub.stop)
        self.reader.push_pool.submit = lambda fn,*args: fn(*args)

    def client(self):
        c = TestClient(self.app, headers={"X-Ticket-Desk":"1"})
        self.addCleanup(c.close)
        self.assertEqual(c.get("/").status_code, 200)
        return c

    def schedule(self, branch):
        show = Show("17 Dec", "Hall 1, " + BRANCHES[branch], "1:15 PM 2D - Hall 1", "BDT 400")
        self.reader.states["dune"] = {"shows":[show]}
        self.reader.signal("dune",[show])
        self.reader.deliver_pending()

    def enable(self):
        topic = self.a.post("/api/phone").json()["topic"]
        self.assertEqual(self.a.post("/api/phone/test").status_code,200)
        self.assertEqual(self.a.post("/api/phone/enable").status_code,200)
        self.send.reset_mock()
        return topic

    def test_alert_requires_test_and_opt_in(self):
        self.assertEqual(self.a.post("/api/phone/test").status_code,400)
        self.assertEqual(self.a.get("/api/qr").status_code,404)
        topic = self.a.post("/api/phone").json()["topic"]
        self.assertRegex(topic, r"^td-[0-9a-f]{40}$")
        self.assertIn(b"<svg",self.a.get("/api/qr").content)
        self.assertEqual(self.b.get("/api/qr").status_code,404)
        self.assertNotEqual(topic, self.b.post("/api/phone").json()["topic"])
        self.assertEqual(self.a.post("/api/phone/enable").status_code,400)
        self.send.assert_not_called()
        self.send.return_value = False
        self.assertEqual(self.a.post("/api/phone/test").status_code,503)
        self.assertEqual(self.a.post("/api/phone/enable").status_code,400)
        self.assertEqual(self.a.post("/api/phone/test").status_code,429)

    def test_one_notification_for_selected_branch_and_browser(self):
        topic = self.enable()
        self.a.post("/api/watch",json=self.choice).raise_for_status()
        self.assertFalse(self.b.get("/api/status").json()["active"])
        self.schedule(0)
        self.send.assert_not_called()
        self.assertFalse(self.a.get("/api/status").json()["shows"])
        self.schedule(1)
        self.schedule(1)
        self.send.assert_called_once_with(topic,"Dune — Shimanto Shambhar, 17 Dec, 1:15 PM. Tap to see shows.", SITE+"/movies/dune")
        state = self.a.get("/api/status").json()
        self.assertTrue(state["alerted"])
        self.assertEqual(state["delivery"],"Sent to ntfy")
        self.assertNotIn(topic,str(state))
        self.assertEqual(len(state["shows"]),1)
        self.a.post("/api/phone/off").raise_for_status()
        self.a.post("/api/watch",json=self.choice).raise_for_status()
        self.schedule(1)
        self.assertEqual(self.send.call_count,1)
        self.assertNotEqual(topic,self.a.post("/api/phone").json()["topic"])

    def test_all_and_single_branch(self):
        indices = list(range(len(BRANCHES)))
        self.assertEqual(len(self.a.get("/api/films").json()["locations"]),len(indices))
        self.a.post("/api/watch",json={**self.choice,"branches":indices}).raise_for_status()
        self.b.post("/api/watch",json={**self.choice,"branches":[indices[-1]]}).raise_for_status()
        for i in indices:
            self.schedule(i)
            self.assertEqual(self.a.get("/api/status").json()["shows"][0]["branch"],BRANCHES[i])
            self.assertEqual(bool(self.b.get("/api/status").json()["alerted"]),i==indices[-1])

    def test_restart_and_stop(self):
        self.a.post("/api/watch",json=self.choice).raise_for_status()
        reopened = server.Monitor(self.reader.db.parent)
        self.addCleanup(reopened.push_pool.shutdown)
        self.assertEqual(self.reader.public_key,reopened.public_key)
        self.assertTrue(reopened.snapshot(self.a.cookies["desk"])["active"])
        self.a.post("/api/stop").raise_for_status()
        self.assertFalse(reopened.snapshot(self.a.cookies["desk"])["active"])

    def test_delivery_failure_keeps_in_app_alert(self):
        self.enable()
        self.send.return_value = False
        self.a.post("/api/watch",json=self.choice).raise_for_status()
        self.schedule(1)
        state = self.a.get("/api/status").json()
        self.assertTrue(state["alerted"])
        self.assertIn("failed",state["delivery"])
        self.reader.deliver_pending()
        self.send.assert_called_once()
        restarted = server.Monitor(self.reader.db.parent)
        self.addCleanup(restarted.push_pool.shutdown)
        restarted.write("UPDATE pending_alert SET due=0")
        self.send.return_value = True
        restarted.deliver_pending()
        restarted.deliver_pending()
        self.assertEqual(self.send.call_count,2)
        self.assertEqual(self.a.get("/api/status").json()["delivery"],"Sent to ntfy")

    def test_stopped_alert_does_not_retry(self):
        self.enable()
        self.send.return_value = False
        self.a.post("/api/watch",json=self.choice).raise_for_status()
        self.schedule(1)
        self.a.post("/api/stop").raise_for_status()
        self.reader.write("UPDATE pending_alert SET due=0")
        self.reader.deliver_pending()
        self.send.assert_called_once()
        self.assertFalse(self.reader.query("SELECT 1 FROM pending_alert"))

    def test_invalid_requests(self):
        for key, value in [("count",0),("branches",[-1]),("film","unknown")]:
            out = self.a.post("/api/watch",json={**self.choice,key:value})
            self.assertIn(out.status_code,(400,422))
        self.assertEqual(self.a.post("/api/phone",headers={"origin":"https://other.example"}).status_code,403)
        self.assertFalse(server.valid_endpoint("https://example.org/push"))
        with patch.dict(os.environ,DESK_PUSH_CONTACT="mailto:desk@example.org"):
            self.assertEqual(self.a.post("/api/subscribe",json={"endpoint":"http://localhost","keys":{}}).status_code,400)


if __name__=="__main__":
    unittest.main()
