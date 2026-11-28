# My Stanley Cup Tracker

A mobile-first Progressive Web App for tracking the Seattle Kraken and Detroit Red Wings, including a rooting-interest recommendation for both teams on every NHL matchup in the selected schedule week.

## Files
- `index.html` — app structure
- `styles.css` — responsive dark arena UI
- `app.js` — NHL data loading, standings, schedule and rooting-interest engine
- `manifest.webmanifest` / `sw.js` — installable PWA shell and offline shell cache
- `assets/` — app icons

## Run locally
The app must be served over HTTPS (or localhost) for installability and service workers. From this folder run:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000`.

## Publish and install on Android
1. Publish this folder to **Cloudflare Pages using Git integration** (the `functions/` directory must be included so the same-origin NHL data function is deployed). Use no build command and set the output directory to `.`.
2. Open the published HTTPS URL in Chrome on the Samsung phone.
3. Use Chrome's menu → **Install app** or **Add to Home screen**.

A static drag-and-drop deployment omits the serverless function. The app has a third-party CORS relay fallback for local previews, but the recommended published setup uses the included Cloudflare Pages Function.

## Live data notes
The app reads the NHL's public, undocumented Web API at `https://api-web.nhle.com/v1`. On Cloudflare Pages, the included same-origin Pages Function fetches the two permitted read-only endpoints server-side, avoiding browser CORS issues and avoiding a third-party relay in the deployed configuration. For local preview without Cloudflare, the app falls back to `https://proxy.cors.dev/` and then a direct browser request; that fallback is a third-party dependency and may change availability or terms. No personal information is sent; only public NHL data is requested.

## Rooting-interest methodology
The recommendation engine is intentionally transparent and standings-based. It estimates remaining points using each club's current points-per-game pace, identifies projected division top-three teams and projected wild-card contenders, then assigns greater bubble pressure to clubs close to the relevant cutoff. For games involving Seattle or Detroit, that team's column favors its own win. For other same-conference games, it generally prefers the lower-pressure club to take points from the higher-pressure playoff threat. Cross-conference games are marked no impact. If the two teams create nearly equal pressure, the app says no clear edge.

This is not a true playoff-odds simulation and does not incorporate injuries, strength of schedule, matchup probabilities or every NHL tiebreaker. It is a reasoned rooting guide, not a guarantee of exact playoff impact.
