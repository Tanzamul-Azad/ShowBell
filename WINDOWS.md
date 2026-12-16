# ShowBell on Windows

For the personal Cloudflare site and phone alerts with the PC off, see [ShowBell on Cloudflare](SHOWBELL.md). A separate [Docker setup](CLOUD.md) is also available. The local launcher below requires the PC to stay on.

## Phone alerts and web dashboard

Clone the repository or extract the [source ZIP](https://github.com/Tanzamul-Azad/ShowBell/archive/refs/heads/main.zip) on a Windows PC with Python 3.10+ and Edge. Double-click **Start Phone Site.cmd** or run `python run.py` from the project folder. The launcher installs dependencies on first use and opens [ShowBell on this PC](http://127.0.0.1:8765/). If the site is already running, the launcher reopens it. Use `python run.py --no-open` to skip opening the browser.

Keep the original server window open and the PC awake and online. Press Ctrl+C in that window to stop. For a phone on the same trusted Wi-Fi, use the address printed in the window. The local site uses HTTP. Keep it off public networks and do not forward the port.

1. Sign in once on the official Star Cineplex tab if you want to book from this browser. **My tickets** uses an existing session when available. Return to ShowBell. **Browse as guest** works for alerts. The public schedule reader needs no cinema account.
2. Choose **Phone alerts** or [go directly to phone setup from this PC](http://127.0.0.1:8765/?connect=phone&film=avengers-doomsday). Scan the QR on the PC or tap **Open ntfy on this phone** on a phone. Subscribe to the displayed topic and allow notifications. If asked, use **Copy topic if asked**. In Android Chrome, enable background notifications in ntfy settings. On iOS 16.4+, add ntfy to the Home Screen from Safari first, open it there and subscribe. Open ntfy at least weekly. See [ntfy background notifications](https://docs.ntfy.sh/subscribe/web/#background-notifications).
3. Back in ShowBell, choose **Send test alert**. Check your phone and press **I received it · Enable alerts** only after receipt. Keep the QR and topic private. Anyone who knows the topic can read or post messages. With alerts enabled, ntfy.sh receives the film, branch, show date and time and official film link. **Phone connected → Disconnect phone** stops sending and discards the saved topic. Remove the topic from ntfy separately.
4. In the **same ShowBell browser and address used for setup**, choose a film. Use **Branches → Change** to pick one or several locations, or **All branches → Apply** for all nine. The initial choices are Bashundhara City and Shimanto Shambhar. Choose 1–10 tickets and press **Watch for shows**. Each browser profile and site address keeps its own watch. A second device or the separate Windows desktop app does not inherit that watch.
5. The server scans the public schedule across all listed dates, waiting about 50 seconds after a scan and longer after errors. The first matching enabled show triggers one alert per watch. Delivery depends on the network and notification settings. Without background alerts, leave the page open with sound on. A show alert does not guarantee a suitable seat group. Compare seats for up to 15 minutes after the alert, filter by branch, or start another watch. Seat maps load one at a time and prices can change.
6. Tap the phone notification to open the official cinema film page, even when away from your Wi-Fi. The local dashboard offers **Open seat map** when a map has been checked. Select the suggested seats and finish payment yourself on Star Cineplex. No extension is needed for web alerts. The cinema may ask you to sign in again.

The PC stores per-browser preferences, pairing data and keys under `.desk-data`. Keep this directory private. Redeploying this dashboard for public access requires separate hosting, access controls and HTTPS. Direct browser push is optional on secure origins when `DESK_PUSH_CONTACT` is set to a valid VAPID contact such as a mailto URI. To run the phone tests without sending messages, use `.phone-env\Scripts\python.exe -m unittest test_phone -v`.

## Optional Windows desktop workflow

### One-time setup for automatic seat selection

Extract the ZIP first. Run **Setup Chrome.cmd**. In your regular Chrome profile open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the **Chrome-Extension** folder. Leave that folder in place. Use this Chrome profile as your Windows default browser for Star Cineplex. See [Chrome's instructions for loading an unpacked extension](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked).

The extension runs on Star Cineplex seat maps. It uses a short-lived connection to ShowBell on 127.0.0.1, port 48763. Only an approved group linked from this app starts selection. A normal seat map link does nothing. It never fills login details or submits payment. To remove the extension, use **Remove** on the same Chrome settings page.

### Watch a film

Double-click **Start Tickets.cmd**. Leave the command window and both Edge tabs open. The dashboard reads the [Now Showing](https://starcineplex.com/movies?status=now-showing) and [Coming Soon](https://starcineplex.com/movies?status=coming-soon) lists on startup and when you press **Refresh films**.

1. **Sign in with Star Cineplex** opens the official ticket history in your default Windows browser. Finish sign-in there if asked and keep that profile open. Return to ShowBell and press **Continue to films**. If already signed in, choose **Browse as guest** in ShowBell. It cannot see your browser’s login status.
2. Choose a film, branches and number of tickets. The defaults are Avengers: Doomsday when listed, Bashundhara City and Shimanto Shambhar in Dhanmondi, and two tickets.
3. Press **Watch for shows**. Keep Windows awake and sound enabled. The helper checks all visible dates and sounds the alarm immediately when it detects a matching enabled show. It waits 40–50 seconds after each empty scan, longer on errors. It cannot guarantee instant detection or availability.
4. Seat comparisons start automatically, one show at a time. No seats are selected during comparison. Choose a listed offer immediately or use **Other seats** to see alternatives. The alarm signals a matching show, which may still lack suitable seats.
5. **Select & continue** approves the displayed group, category and total. Chrome checks the show, seats and prices, selects the group and clicks the official **Continue** once if the total matches. A seat selection may cause a temporary hold. If prompted, handle verification or sign-in yourself. Review the checkout page and pay yourself. If the site asks for another confirmation, finish it on the official site. The helper cannot guarantee checkout or recover expired holds.
6. If checkout stalls, leave that tab open. **My tickets** opens the official ticket history. Check your booking and payment status before retrying. **Alert when map loads** tests only the public seat map and backs off on errors. It cannot confirm checkout availability, extend a hold, or resubmit a payment. Only use **Reopen seat map** after resolving any pending attempt.

Under **Other seats**, **Booking window** also offers manual selection in your normal browser or selection only in the guest Edge window. Edge has a separate session and may fail verification. If selection stops partway, review any partial selection in the cinema tab.

The ranking skips the first third of rows in screen-to-back order and favors central seats around two-thirds of the way back. It uses grid columns to avoid crossing aisles. When no adjacent group fits, **SPLIT** marks nearby groups in one row or two consecutive rows. All seats in a suggestion have the same class and listed unit price.

ShowBell runs only while open. It uses a temporary Edge session to read public schedules. Your regular browser handles sign-in and checkout independently. No credentials or cookies are copied between them. Changes to the cinema's layout may require an update.

## Setup on another Windows PC

Keep the `assets` folder next to `dashboard.html`. It contains the interface files and the Outfit typeface, distributed under the [SIL Open Font License](assets/OFL.txt). Poster images load directly from Star Cineplex.

Install Microsoft Edge and Python 3.10 or newer, then run the following in Command Prompt inside this folder.

```bat
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
"Start Tickets.cmd"
```

The launcher also detects Python installations with Playwright already installed on PATH. Run `"Start Tickets.cmd" --check` for a signed-out, read-only catalogue and Doomsday schedule check. Run `python -m unittest -v` with the Playwright-enabled Python interpreter for the offline tests.
