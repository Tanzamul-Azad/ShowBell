# Star Cineplex read API

ShowBell reads the same public JSON API that [starcineplex.com](https://starcineplex.com/) loads in your browser. Nothing in this guide signs in, holds seats or pays. The API is unofficial and undocumented. Fields can change, and the cinema can rate-limit or block it at any time. Fields below were checked on 16 December 2026.

Try it from a terminal with Node 22 or newer:

```powershell
cd showbell
node cli.mjs films
node cli.mjs shows avengers-doomsday 2
node cli.mjs seats dune-part-three SHOW_ID 2 back-center
```

Add `--json` to any command for the full result. The commands use the same code as the hosted app, in [cinema.mjs](showbell/cinema.mjs).

## Endpoints

All requests are plain `GET` requests to `https://api.kichole.com`, with no key or cookie. Star Cineplex's organisation ID is `0ab00001-0000-0000-0000-000000000001`. Prices are in paisa, so `35000` means BDT 350.

| Endpoint | Returns |
| --- | --- |
| `/catalog/api/movies?listing=active&orgId=ORG` | Films now showing and coming soon |
| `/inventory/api/shows?movieId=MOVIE_ID` | Every show for one film, including cancelled and draft shows |
| `/inventory/api/shows?date=YYYY-MM-DD` | Every branch's shows around one day, for all films. Add `venueId=` for one branch |
| `/inventory/api/shows/SHOW_ID/availability` | The live seat map of one show |
| `/catalog/api/halls` | Hall names, venues and capacity |

The booking page for a show is `https://starcineplex.com/shows/SHOW_ID/seats`.

### Films

| Field | Meaning |
| --- | --- |
| `id`, `slug`, `title.en` | Film ID for the shows request, URL name and English title |
| `isNowShowing`, `isUpcoming` | Catalogue tab |
| `bdReleaseMode`, `localReleaseDate` | `coming-soon` until Bangladesh dates are confirmed, then the local release date |
| `formats`, `certificate`, `language`, `duration`, `posterUrl` | Display details |

### Shows

| Field | Meaning |
| --- | --- |
| `id`, `movieId`, `ownerOrgId` | Show, film and cinema owner |
| `venueId`, `hallId` | Branch and hall. ShowBell maps the nine branch IDs in `cinema.mjs` |
| `date`, `time` | Dhaka date `YYYY-MM-DD` and 24-hour time |
| `status` | Only `Selling` can be booked. Shows can exist as `Draft` or `Cancelled` before sales |
| `availableSeats`, `onlineSeats`, `sharedSeats`, `totalSeats` | Seat counts. `onlineSeats` of 0 with no shared seats means counter-only |
| `pricing[]`, `priceRange` | Price per category, and the lowest and highest price |
| `onlineSalesCutoffMinutes` | Online sales stop this many minutes before the start |
| `format`, `holdDurationMinutes` | 2D or 3D, and how long a checkout hold lasts |

### Seat map

| Field | Meaning |
| --- | --- |
| `seats[]` | `seatId`, `row`, `column`, `category`, `status`, `onlineLocked`, `onlineHold`, `wheelchair`, `width` |
| `orientation` | `reverseRowOrder` and `reverseColumnOrder` say how the hall is drawn on screen |
| `aisleLayout.aisleAfterColumns` | Where aisles split the rows |
| `onlineSalesOpen`, `salesWindowOpen`, `salesChannel` | Whether this show sells online now |
| `salesOpenAtUtc` | When sales open. It was empty on every show checked so far |

ShowBell counts a seat as free only when its status is `Available`, it is not locked or held online, it has a price and it is not a wheelchair or double seat.

## How ShowBell uses it

- **Release checks.** Once a minute, one shows request per watched film, shared by every person watching it. Up to 12 films are checked each minute, the longest-waiting first.
- **Seat maps.** Read when a show starts selling, to suggest seats for alerts, and when someone opens **Choose seats**.
- **Back-off.** A 429 response pauses that film's checks for at least two minutes, or longer if `Retry-After` asks. Other errors back off for 30 seconds to two minutes.

## What ShowBell does not use

Holding seats and checking out need your own signed-in Cineplex session and Cineplex's security check. A server that did this for you would need your account and would have to get past that check, so ShowBell does not. On desktop, the extension instead clicks in your own signed-in tab after you confirm the exact seats and price. It stops at the payment page.

For seat-class price ranges, the server reads `/inventory/api/shows?date=YYYY-MM-DD`, which lists every branch's shows for one day in about 200 KB. It uses tomorrow's date, keeps the result for an hour and caches the request for six.

When auto-booking is armed, the extension itself calls `/inventory/api/shows?movieId=` for that one film every 30 seconds, from the person's browser. On a 429 or 403 it waits at least two minutes, or longer if `Retry-After` says so. It stops after it books once.

Star Cineplex's `robots.txt` asks crawlers to skip `/api/`, `/shows/` and `/checkout` on its website. ShowBell does not crawl pages. It reads the public API that pages call, about once a minute per film. Keep any of your own scripts at least that slow.
