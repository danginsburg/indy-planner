# Indy Trip Planner (unofficial)

A free, map-based planner for [Indy Pass](https://www.indyskipass.com) holders. Pick your pass, enter where you're driving from, and you get:

- **Drive times** to every Indy resort within your range (default 2.5 hours), shown on the map and in a list sorted nearest first.
- **Days used / days left** at each resort. Click a dot to mark a day used, and click it again to undo.
- **Blackout dates** for Indy Base passes. Enter trip dates and resorts that are blacked out are flagged. Indy+ and XC passes have no blackouts, so the date picker only appears for Base.
- Reservation requirements, Allied (discount-only) resorts, and XC-only passes.

> **Unofficial, AI-written, and for information only.** Not affiliated with Indy Pass. Always confirm blackout dates and reservations with Indy Pass and the resort before you go. See the [Disclaimer](#disclaimer).

## How it works

It's a static website with no server, no accounts, and no API keys. Everything it uses is free:

| What | Service | Notes |
| --- | --- | --- |
| Map tiles | [OpenFreeMap](https://openfreemap.org) | OpenStreetMap data, no key |
| Address search | [Photon](https://photon.komoot.io) (Nominatim fallback) | No key |
| Drive times | [OSRM](https://project-osrm.org) + [Valhalla](https://github.com/valhalla/valhalla) public servers (FOSSGIS, Project OSRM) | OSRM gives times to every resort in one request but runs ~20-40% slow, so nearby resorts use Valhalla's times and the rest start as scaled estimates (shown with ≈) that are replaced by real Valhalla routes in the background, one per second, for resorts within your drive limit. Cached in the browser for 30 days |
| Resort data | Built ahead of time from indyskipass.com by `scripts/update-data.ts` | Refreshed weekly by a GitHub Action |
| Hosting | GitHub Pages | Free |

**Privacy:** your passes, logged days, and starting point are stored only in your browser's localStorage. Use **Back up / Restore** at the bottom of the sidebar to save them or move them to another device. The only things sent anywhere are the address you type (to the geocoder) and its coordinates (to the router).

**Why no Indy Pass login?** Indy has no public API. Logging in for users would mean handling their passwords, would break whenever their site changes, and probably violates their terms. Logging your own days takes one click.

## Run it locally

Requires Node 20+.

```bash
npm install
npm run dev        # http://localhost:5173
npm run check      # typecheck + unit tests
npm run build      # production build in dist/
```

## Resort data

`public/data/resorts.json` is generated, so don't edit it by hand. To regenerate it:

```bash
npm run data            # uses a 6-day page cache in .cache/
npm run data -- --fresh # re-download everything
```

The script reads three public pages:

1. **[Our Resorts](https://www.indyskipass.com/our-resorts):** names, coordinates, and type tags (Alpine, XC, Allied, …).
2. **Each resort's page:** region, website, vertical, acres, snowfall, terrain mix, and XC km.
3. **[Blackout Dates & Reservations](https://www.indyskipass.com/blackout-dates-reservations):** a published Google Sheet of blackouts plus the reservation lists.

The blackout sheet is typed by people, so the parser (`scripts/lib/blackout-parse.ts`) handles real-world formats like `12/27-12/28/2026; 2/6-2/7/2027`, `02/13/27-02-21,2027`, and "All weekends are blacked out between …". Anything it can't fully understand is flagged, and the app tells the user to check the official list.

### Fixing data by hand: `data/overrides.json`

When the scraper gets something wrong, fix it here rather than in code. Keys starting with `_` are comments.

```jsonc
{
  // Sheet/reservation name -> resort id, when the fuzzy name match picks the wrong resort (null = ignore the row)
  "nameMatches": { "Some Resort, VT": 123 },
  // Replace parts of a resort's parsed blackout info
  "blackouts": { "123": { "_name": "Some Resort", "dates": ["2027-01-16"], "needsReview": false } },
  // Patch resort fields (bad location strings, special rules)
  "resorts": { "456": { "_name": "Winter4Kids", "restrictedTo": ["2026-12-20", "2027-03-07"] } }
}
```

Resort ids are the `id` values in `resorts.json`, which match Indy's own node ids.

### New season checklist

1. Run `npm run data -- --fresh`. The season (e.g. "27/28") is read from the blackout page.
2. Read the match report it prints, and add any unmatched names to `nameMatches`.
3. Look for resorts marked `[needs review]` and add `blackouts` overrides where needed.
4. Check that pass rules in `src/lib/passes.ts` still match Indy's [How It Works](https://www.indyskipass.com/this-is-indy/how-it-works) page.

## Deploying

### GitHub Pages (included)

1. Push this repo to GitHub.
2. Go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Every push to `main` deploys to `https://<user>.github.io/<repo>/`.

`.github/workflows/update-data.yml` re-scrapes Indy's site every Monday, commits any changes, and redeploys. You can also run it from the **Actions** tab. It fails loudly if a blackout-sheet name can't be matched, so someone knows to add an override.

### Other free hosts

Any static host works: Cloudflare Pages, Netlify, Vercel. Use build command `npm run build` and output directory `dist`. Set `BASE_PATH` only if the site isn't served from the domain root.

## Project layout

```
scripts/
  update-data.ts          scrape indyskipass.com -> public/data/resorts.json
  lib/blackout-parse.ts   blackout sheet parsing (+ tests)
  lib/match.ts            fuzzy resort-name matching
  lib/location.ts         normalize hand-typed locations to state/country
data/overrides.json       manual data fixes
src/
  lib/passes.ts           Indy Pass rules: where your pass works, and when (+ tests)
  lib/routing.ts          OSRM drive times and routes
  lib/geocode.ts          address search
  lib/store.ts            saved state (localStorage)
  components/             MapView (MapLibre), resort list, resort detail, days-used dots
```

## Contributing

Issues and pull requests are welcome. Some ideas:

- Snow reports and forecasts per resort
- Multi-stop road trips (home → A → B → home)
- Shareable trip links
- Lodging near a resort

Please keep it free to run, and be gentle with the volunteer-run routing and geocoding servers: cache results, and don't add per-keystroke routing calls.

## Disclaimer

This project was written largely by AI (Anthropic's Claude) under human direction. It is provided for informational purposes only, "as is," without warranty of any kind. Resort details, blackout dates, reservation rules, and drive times may be incomplete, out of date, or wrong. Always confirm with Indy Pass and the resort before you travel.

This project is not affiliated with, endorsed by, or sponsored by Indy Pass or any resort. "Indy Pass" is a trademark of its owner. Drive times are estimates that don't account for traffic, weather, or winter road conditions.

## License

MIT. See [LICENSE](LICENSE). Map data © OpenStreetMap contributors. Resort information © Indy Pass.
