<p align="center">
  <a href="https://showbell.pages.dev/"><img src="assets/icon-192.png" width="72" height="72" alt="ShowBell ticket icon"></a>
</p>

<h1 align="center">ShowBell</h1>

<p align="center">
  Find a show, get a ticket alert and pick seats together at Star Cineplex in Bangladesh.
</p>

<p align="center">
  <strong><a href="https://showbell.pages.dev/">Open ShowBell</a></strong> &nbsp; · &nbsp;
  <strong><a href="https://showbell.pages.dev/?telegram=1">Connect Telegram</a></strong> &nbsp; · &nbsp;
  <strong><a href="https://showbell.pages.dev/?email=1">Connect email</a></strong> &nbsp; · &nbsp;
  <strong><a href="https://github.com/Tanzamul-Azad/ShowBell/releases/latest/download/ShowBell-Chrome.zip">Download extension</a></strong> &nbsp; · &nbsp;
  <a href="https://showbell.pages.dev/?setup=1">Setup guide</a>
</p>

**New to ShowBell?** [Connect Telegram](https://showbell.pages.dev/?telegram=1) for the fastest alerts, tap **Start** in the bot chat, then tap **Send test**. Email works as a backup. On desktop Chrome or Edge, [set up the extension](#install-auto-select-on-desktop) to select seats automatically. Phone alerts work without it.

[![ShowBell film catalogue, branch selection and ticket preferences](docs/images/catalogue.png)](https://showbell.pages.dev/)

**Waiting for a release?** Pick a film and your branches. ShowBell checks the public schedule about once a minute, even when your PC is off. You can get an alert by Telegram, email or browser notification. No release date yet? Keep **Any day** and you'll hear about the first show whenever it opens. ShowBell keeps watching and tells you again when new shows open.

**Going to the cinema today?** Open [Now showing](https://showbell.pages.dev/?now=1) to compare showtimes, ticket prices and available seats. Your existing alert stays active.

**Just exploring?** Open the [demo](https://showbell.pages.dev/?demo=1) and tap **Play full walkthrough**. Hear the chime, see the suggested seats and preview checkout without sending messages or holding seats.

## Set up your first alert

Open [ShowBell](https://showbell.pages.dev/) on your phone or computer. You can set up alerts without installing an extension or signing in to Cineplex.

1. Choose a film under **Coming soon** and set the number of **Tickets**.
2. Tap **Change** next to **Branches**. Pick your locations or **All branches**, then tap **Apply**.
3. Optional: below **Watch for shows**, the settings are already open. Choose a seat class, days, a showtime and a seat area. Each class shows today's price range at your branches, for example **Premium ৳400–800**. Suggested seats stay in the class you pick. Days decide which shows alert you. Keep **Any day** if the release date is unknown. **Alert me again when new shows open** is on by default.
4. Open **Email & Telegram** and connect Telegram, email or both. Use **Send test** for each one and check your chat or inbox.
5. Return to the film and tap **Watch for shows**. For push notifications, tap **Enable browser alerts** and allow notifications.

| Choose a film and tickets | Pick your branches | Connect your alerts |
| :---: | :---: | :---: |
| ![Set up a ticket alert for an upcoming film](docs/images/alert.png) | ![Choose all branches or individual locations](docs/images/branches.png) | ![Email verification and Telegram connection options](docs/images/notifications.png) |

<details>
<summary><strong>How do I connect and test notifications?</strong></summary>

- **Telegram (recommended)** — In the same browser where you watch films, choose [Connect Telegram](https://showbell.pages.dev/?telegram=1). Tap **Open Telegram** on your phone or scan the private QR code on your computer. Tap **Start** in the bot chat, then return to ShowBell and tap **Send test** under Telegram. Your link is private and expires after 10 minutes. Alerts list the cinema, date, showtime, seats, class and price on separate lines, with a button that names the seats, for example **Book K4 K5 on Star Cineplex**. Every link says what it opens. Give the chat a loud custom notification sound in Telegram so you don't miss it.
- **Everything in Telegram** — The bot works without the website. Send `/new` or type a film name, then tap your branches, tickets, seat class and days. `/alerts` shows, changes or stops your alerts, including one linked from your browser. A chat can hold three alerts of its own. Under an alert, **Other seats** lists more open seats with prices and **Other shows** lists every matching show by day. You still choose the seats and pay on Star Cineplex.
- **Email (backup)** — Enter your address, tap **Send code**, then enter the code and tap **Verify email**. The code expires in 10 minutes. If it takes a while, check Spam and All Mail. Email can arrive a minute or two after Telegram, and the sender has a daily limit.
- **iPhone** — In Safari, use **Share → Add to Home Screen**. Open ShowBell from that icon before setting up your watch and enabling push.
- **Live release test** — In **Email & Telegram**, choose a film that is playing now and tap **Run live test**. If a matching show appears within five minutes, look for a message marked **TEST**. This leaves your main alert in place.

Each browser keeps its own watch. Use the same browser to change or stop it. Clearing cookies can remove your access to a watch while the server continues checking. See [alert settings and limits](SHOWBELL.md).

</details>

<details>
<summary><strong>What will my ticket alert look like?</strong></summary>

The alert leads with the show its suggested seats are in, in your seat class if you chose one. If none of the shows checked has your party's seats together in that class, it says so. On a phone, tap **Choose seats on Star Cineplex**. On desktop, open **Review seats in ShowBell** in the browser where you installed the extension. Both links open the same show. No seats are held when the email arrives.

The film, times and availability below are an example.

<img src="docs/images/email-preview.png" width="390" alt="Example ShowBell email with a branch, showtime and two ways to open the seat map">

</details>

## Pick seats for a show

1. In [Now showing](https://showbell.pages.dev/?now=1), choose a film, your branches and ticket count. Tap **View showtimes**.
2. Find a date, branch and time that work for you. Tap **Choose seats**.
3. Compare the price categories. **Lowest** marks the cheapest option. ShowBell outlines the best seats together in the middle or back rows and lists up to three suggestions above the map. Nothing is selected for you. Tap a suggestion or pick seats on the map.

![Dune seat map showing two Regular seats for ৳800 and the selected Premium pair J14 and J15 for ৳900 before fees](docs/images/seats.png)

In this example, choosing Regular saves ৳100 for two tickets, but the suggested pair is in the front rows. Prices and availability can change. Use **Refresh seats** before continuing.

| Your device | How to continue |
| --- | --- |
| Phone | Tap **Choose seats on Cineplex**. Select the seats on the official cinema map. No installation is needed. |
| Desktop without the extension | Open the setup guide or select **Choose manually on Cineplex**. |
| Desktop Chrome or Edge with the extension | Review the backup groups, click **Select & continue** and confirm the show, seats and subtotal once. Leave ShowBell and Cineplex open. |

> [!IMPORTANT]
> Picking seats in ShowBell does not reserve them. Confirming a selection on a live show can place a temporary hold at Cineplex. Only Cineplex can confirm the hold. Complete sign-in, any security checks and payment yourself on the official site.

### What happens after confirmation?

With extension **v1.2.0 or later** on the hosted app, uncheck **Allow same-price backups** if you only want your first choice. Otherwise the confirmation lists up to three nearby groups. Each keeps your party together at the approved price and in the same class. ShowBell can use a listed backup if a selected seat becomes unavailable.

| Message | What to do |
| --- | --- |
| **Cineplex busy** | Keep both tabs open. ShowBell retries temporary loading errors up to 10 times within 10 minutes. Use **Stop retries** in ShowBell to cancel a pending retry. |
| **Payment ready** | Click the desktop notification or **Open Cineplex** in ShowBell. Review the actual seats, fees and hold timer before paying. ShowBell also tries to play a chime. |
| **Checkout status unknown** | Check the official page and **My tickets** before trying again. A timeout can happen after a successful hold. ShowBell stops instead of resubmitting an uncertain request. |

After **Continue**, automatic resubmission requires an explicit, recognized Cineplex message that no hold was created and retrying is allowed. A local lock blocks another automated submission for that show for 30 minutes after an unconfirmed or successful attempt. It cannot prevent manual bookings or submissions from other profiles or devices.

### Auto-book when tickets open

On desktop Chrome or Edge with extension **v1.3.1**, ShowBell can take a watched film all the way to the Cineplex payment page by itself. You set it up once.

1. Set up an alert for the film with your branches, ticket count, days and seat class.
2. Sign in to [Star Cineplex](https://starcineplex.com/) in the same browser profile.
3. On the watch page, under **Auto-book on this computer**, choose a **Seat class** (or keep **Any class**) and check the maximum price per ticket. It is filled in from today's top price for your class at your branches. A class chosen here also applies to your alert and suggested seats. Armed with **Any class**, the box offers **Change class**, which disarms so you can pick a class and arm again. Change it if you like, then click **Arm auto-booking**. Check the limits and confirm. Click **Test voice** to hear the spoken alert.

While armed, the extension checks the film's schedule every 30 seconds. When a show at your branches and days opens with enough seats in your class within your price, it opens that show in ShowBell and picks the best seats there. Suggested groups come first, then the best group in your class. It never books another class. If the film is already selling, arming books the earliest matching show right away. It then continues to Cineplex checkout once, without asking again. It notifies you and speaks when tickets open, when the Cineplex security check appears, and when payment is ready.

You finish the security check and pay on Star Cineplex. ShowBell never clicks **Pay** and never sees passwords, OTPs or PINs.

| Limit | Why |
| --- | --- |
| The computer must stay awake with the browser open | The booking runs in your own signed-in browser. A server cannot hold seats with your account or pass the security check for you. Telegram and email alerts still work while the PC is off. |
| One film at a time | Arming another film replaces it. |
| It books once, then stops | Arming also ends after three weeks, 15 minutes after tickets open, or when you close the tab it opened. |
| Shows starting in the next 20 minutes are skipped | There would be no time to pay. Cineplex's own online cutoff is added on top. |
| Cineplex holds seats only briefly | If nobody pays in time, Cineplex releases them. |

The voice uses a Bangla (Bangladesh) voice to read the English alerts when your browser has one, which gives a Bangladeshi accent. Otherwise it uses a Bengali, Indian English or Hindi voice, then the browser's default.

### Install auto-select on desktop

**Upgrading?** Extract the new ZIP over the existing extension folder, click the reload arrow on its Extensions card, approve the updated permissions and refresh ShowBell. Keep just one copy enabled. The extension uses notifications for checkout updates, watches for failed seat-page loads on Star Cineplex, and since v1.3.0 reads the Cineplex schedule and speaks alerts while auto-booking is armed. v1.3.1 books only the seat class you chose.

1. [Download ShowBell-Chrome.zip](https://github.com/Tanzamul-Azad/ShowBell/releases/latest/download/ShowBell-Chrome.zip) and extract it into a folder you will keep. On Windows, right-click the ZIP and choose **Extract All**.
2. Enter `chrome://extensions` in Chrome or `edge://extensions` in Edge. Turn on **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
4. Open the [setup guide](https://showbell.pages.dev/?setup=1). If the guide was already open, click **Check installation**. Refresh any other ShowBell tabs and sign in to [Star Cineplex](https://starcineplex.com/) in the same browser profile.

## Run ShowBell yourself

The [hosted app](https://showbell.pages.dev/) works without a local server. To run the local dashboard on Windows, install Git and Python 3.10 or newer and have Microsoft Edge available.

```powershell
git clone https://github.com/Tanzamul-Azad/ShowBell.git
cd ShowBell
python run.py
```

The launcher installs dependencies and opens [localhost on port 8765](http://127.0.0.1:8765/). It also makes the dashboard available on your local network. Use trusted Wi-Fi and keep the PC awake for local monitoring. Press **Ctrl+C** to stop the server.

| Guide | What it covers |
| --- | --- |
| [Windows](WINDOWS.md) | Local dashboard, phone pairing and the desktop helper |
| [Cloudflare](SHOWBELL.md) | Pages, Workers, D1, scheduled checks, email and Telegram |
| [Docker](CLOUD.md) | Running the Python service on an always-on host |
| [Browser extension](Chrome-Extension/) | Seat selection and the checkout handoff |
| [Cineplex API](CINEPLEX_API.md) | The public read API ShowBell uses, with a command-line tool |

<details>
<summary><strong>Run the offline tests</strong></summary>

From the repository root, use Node.js 22.13 or newer for the Cloudflare service.

```sh
cd showbell
npm ci
npm test
npm run prepare-site
```

For the Windows and extension tests, start from the repository root in PowerShell.

```powershell
python -m venv .phone-env
.phone-env\Scripts\python.exe -m pip install -r requirements-phone.txt
.phone-env\Scripts\python.exe -m playwright install chromium
.phone-env\Scripts\python.exe -m unittest test_ticket_alert test_phone test_extension
```

The browser tests use sample cinema pages. They do not place bookings or make payments.

</details>

---

Something not working, or an idea? Tap **Send feedback** at the bottom of [ShowBell](https://showbell.pages.dev/). Bangla or English is fine.

ShowBell is an independent project by **[Tanzamul-Azad](https://github.com/Tanzamul-Azad)**. It is unaffiliated with Star Cineplex. The screenshots show sample availability. Alert delivery depends on the cinema schedule, network and notification services.
