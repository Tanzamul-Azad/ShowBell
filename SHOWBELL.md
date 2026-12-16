# ShowBell on Cloudflare

Open [ShowBell](https://showbell.pages.dev/) directly on your phone or computer. No key, QR, extension or local server is required. Star Cineplex handles sign-in and payment when booking.

Use [Now Showing](https://showbell.pages.dev/?now=1) to book a released film while keeping your existing alert active. Choose a film, branches and ticket count, then use **View showtimes** and **Choose seats**. Share this page to show real availability. The link contains no personal sign-in or alert information.

First-time visitors can also try the [interactive demo](https://showbell.pages.dev/?demo=1). **Play full walkthrough** shows sample availability, the in-page chime, suggested seats and checkout preview. **Start demo alert** lets you pick a sample show and edit the seats. The demo does not subscribe anyone, send messages, contact Cineplex or hold real seats.

1. Tap **Doomsday alert** for two tickets at Bashundhara City and Shimanto Shambhar. For different settings, tap any film, choose branches and a ticket count, then tap **Watch for shows**.
2. Choose **Enable browser alerts** on the device that should receive notifications. Allow notifications and look for the test. On iPhone, add the site to the Home Screen from Safari and launch it there first.
3. Each browser stores a random cookie for its own watch. Devices do not sync. Clearing cookies or using a different browser starts a separate session. **Stop watching** only affects the current browser. Watches expire after 90 days.
4. Cloudflare checks roughly once per minute with your PC off. A matching selling show triggers one alert and refreshes for another 15 minutes. Network delays, free service limits, phone settings and changing cinema inventory can affect timing. The site suggests seats. It never reserves a seat or pays.
5. **Notices** checks the STAR Cineplex home page, showtimes and the watched film page for text marked as an announcement or notice. While ShowBell is visible, it checks every three minutes and when you return. New text pops up once per browser. Image-only, unlabelled or dynamically inserted notices may be missed. Ticket alerts run separately.

### Verifying alerts

After you enable alerts, a test is sent to your browser. **Test received by this browser** means the service worker received the push and the browser accepted the notification for display. Check your notification tray, since device settings can silence or hide banners. The latest receipt time is stored on this browser only. A server transmission alone is not a delivery receipt.

## Email and Telegram

In **Email & Telegram**, enter your own email, request a code and verify it. For Telegram, tap **Connect Telegram** and then **Start** in the private bot chat. Tap **Send test** for each connected method. Check your actual inbox or chat. Gmail and Telegram accepting a message cannot confirm its arrival on a phone. Set these up before starting a watch. Only new matching releases trigger messages. The site does not read your Cineplex account.

Connections expire after 90 days. Use **Disconnect**, the link at the bottom of an alert email, or `/stop` in Telegram. Clearing cookies alone does not cancel existing watches. The Worker stores the destination and watch under a browser-specific identifier in D1. Verification codes expire in 10 minutes. A release message expires after 15 minutes. The app checks for releases roughly every minute and Gmail normally polls once per minute. Delays and quota limits are possible.

### Live release test

Open **Email & Telegram** in the browser where the watch is set up. After connecting at least one account, choose another currently playing film under **Live release test** and press **Run live test**. You may close the tab. The regular Cloudflare schedule will check that film for up to five minutes, using your watch's ticket count and branches, or one ticket anywhere if there is no watch. The first match queues one message marked TEST per connected email and Telegram account. This uses no seat selection or checkout and leaves your main alert active. A test without a matching show sends nothing. Check the actual inbox and chat for delivery. Live tests have a 15-minute cooldown, a maximum of three per browser and twelve across the site per 24 hours. Regular ticket checks do not use the test allowance.

### Operator setup

The Worker builds the HTML and plain-text versions of each message. If you already have a sender, update the `MailApp.sendEmail` call to match [ShowBell.gs](showbell/ShowBell.gs) and save the project. Keep the existing trigger and pairing. The sender name is ShowBell and recipients can see the sending Google account.

Apply `channels.sql`, `recovery.sql` and `trial.sql` after the other D1 migrations before deploying the Worker. Use a dedicated Telegram bot. On Windows with Node, Python and Wrangler signed in, run `showbell/Connect Telegram.cmd`. Paste the token from the official BotFather into the local window only. The helper checks the bot and webhook, stores the token as a Worker secret and enables a secret-authenticated webhook. Keep both bot and script owner accounts private.

Copy `showbell/ShowBell.gs` into a **private standalone** Google Apps Script project. Run `setupShowBell` and review the Google permissions. Use `python showbell/pair_mail.py` with the **public fingerprint** printed by that run. This trusts the script to fetch pending email jobs. Never share its script properties or add untrusted editors. No web app deployment is needed. Run `stopShowBell` to stop the trigger and discard the secret. Run setup and pair again to rotate. Replace the production hostname in the scripts if you deploy a different instance.

The display name is ShowBell. Recipients can see the sender's Gmail address. Personal Gmail Apps Script quotas are shared across scripts. See [Google quotas](https://developers.google.com/apps-script/guides/services/quotas). The sender polls only for messages generated by this app. It does not read mail. Use a dedicated sender account before wider publication.

## Seat planning

**Lowest listed price first** sorts all matching shows by their lowest listed price per ticket. Each class shows its unit price, ticket subtotal before fees and remaining seats once its map loads. In **Choose seats**, tap a category to preview that group. A cheaper category may have only front-row seats. ShowBell labels those and keeps the default recommendations in the middle and back rows. If a category has too few seats or no suggested group, the map still shows its availability.


Before tickets open, tap **Middle center · Any showtime** to set a preferred area and time. These preferences are stored with the browser’s watch. The first matching release alert covers any time. Cloudflare then compares up to three shows in your time window when available, trying distinct branches first. The ShowBell link in the message opens suggested seats when ready. The direct cinema shortcut opens the first matching official show. Check the exact group before continuing. Every real show supplies its own layout, price and inventory. **Choose seats** opens the map inside ShowBell. Tap **Zoom** to enlarge seats. The last map is saved locally for up to a day and is marked unconfirmed when the cinema cannot be reached.

Pick the exact seats and tap **Check & retry**. Cloudflare checks the live schedule, prices, availability and whether the public booking page responds. It retries temporary failures up to five times within 12 minutes, respecting the cinema's retry delay. **Stop checks** cancels pending retries. A change in price or seating requires a new selection. If a retry finds the booking page responsive or the seats changed, ShowBell notifies connected Telegram and email accounts as well as enabled browser push. A delayed message may be stale. Check the seats again. The server only reads public information. A response from the seat page does not guarantee checkout or a hold.

**Manual booking** and **Choose manually on Cineplex** open the official seat map for this show. They do not transfer the selected seats. Release notifications include a shortcut to that map in Telegram, email and browser push. On a phone select your seats there. Star Cineplex creates checkout for the signed-in session after accepting a hold.

Share the [setup guide](https://showbell.pages.dev/?setup=1) with desktop Chrome and Edge users. The first live seat map offers **Set up auto-select** if the extension is missing. **Not now** dismisses the prompt. Open it again from the map or use **Extension setup** in the footer.

1. Choose **Download extension**. Extract the [ZIP](https://showbell.pages.dev/assets/ShowBell-Chrome.zip) into a folder you will keep.
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge. Enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
4. Return to the guide and click **Check installation**. From an open seat map, use **Refresh & restore seats** instead. Sign in to Cineplex in the same browser profile. Only the official checkout page confirms a hold.

On desktop Chrome, load or reload the unpacked ShowBell extension v1.1.1 from the Windows package and refresh ShowBell. Open **Choose seats**, or **Review seats** in a matching live test. When a current group is available use **Select & continue** and confirm the exact show, seats and subtotal. This can temporarily hold real seats even if opened from a test. The extension checks the visible map again, selects those seats, waits while Cineplex displays the security check, and presses Continue at most once. Only the official checkout page confirms a hold. Sign-in, security checks, availability changes or timeouts can interrupt it. Check the official booking status before another attempt. Payment always stays on the cinema site.

## Monitoring and limits

A one-minute schedule means 1,440 scheduled runs on a full day. Each run shares one schedule lookup per movie across watches in the batch. The release is queued before optional hall names or seat recommendations. A scheduled check that encounters an initial 502, 503, 504 or timeout without a requested delay can try once more after 10 seconds. Persistent failures use a shared cooldown. HTTP 429 pauses the schedule lookup for at least two minutes, and longer Retry-After instructions take precedence. Seat-plan retries run at the next scheduled check after each delay. They never submit a booking or hold.

The waiting screen checks ShowBell status every 20 seconds in the foreground and resumes when visible. The cloud monitor continues independently. Gmail polls once per minute and sends only on queued work. Its delivery can lag Telegram. Before scaling, check [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 usage](https://developers.cloudflare.com/d1/platform/pricing/) and [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas). All visitors and other workloads on the accounts can affect the available quota.

## Maintenance

The Worker serves the app and scheduled checks. The Pages project only forwards requests over the binding. Use `npm run deploy:pages` after changing the files in `showbell/pages`. Deploy the Worker before the Pages project on a fresh account. If the project has a different hostname, change the allowed production origin in `pages/site/_worker.js` as well as the contact address in `push.mjs`.

With Node 22.13+ in the original project, enter `showbell`, run `npm ci`, `npm test`, then `npm run deploy` while authenticated with Wrangler. The local configuration preserves the D1 ID. For a fresh installation, create D1 database `showbell-watches`, run `node setup.mjs YOUR_DATABASE_UUID`, apply `schema.sql`, `push.sql`, `devices.sql`, `plans.sql`, `channels.sql`, `recovery.sql` and `trial.sql` in order using `npx wrangler d1 execute showbell-watches --remote --file FILE_NAME` for each, then deploy. The migration preserves the original two-branch Doomsday watch as a preset without copying any phone or subscription data. Keep local data out of uploads.
