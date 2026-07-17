# Nordväder

Three national weather services — **SMHI** (SE), **DMI** (DK) and **YR / MET Norway** (NO) —
read at the same coordinate, side by side. Where they disagree, the sky is genuinely
uncertain, and the app shows you exactly where.

- 48-hour hourly table, one column per service (temp · wind · precipitation)
- Overlaid temperature chart with a shaded **disagreement band**
- Precipitation comparison + amount/probability outlook
- Animated **rain radar** over Skåne (RainViewer)
- Runs as a single Cloudflare Worker: app + API proxy, one origin, one deploy

## Layout

```
wrangler.jsonc      Cloudflare config (static assets + worker routing)
package.json
src/worker.js       Proxy: /smhi /yr /dmi /radar
public/index.html   The app (self-contained, no build step)
```

There is **no build step** — `public/index.html` is plain HTML/CSS/JS.

## Deploy

```bash
npm install
npx wrangler login
npm run deploy
```

Or connect this repo in the Cloudflare dashboard:
**Workers & Pages → Create → Workers → Import a repository**.

Local dev: `npm run dev` → http://localhost:8787

## Required setting

MET Norway's terms require an identifying `User-Agent`; a generic one gets blocked.
Set it without touching code:

```bash
npx wrangler secret put USER_AGENT
# e.g. nordvader-weather/1.0 example.com (you@example.com)
```

## Optional settings

| Var | Purpose |
|-----|---------|
| `USER_AGENT` | Contact string for MET Norway (**set this**) |
| `RADAR_UPSTREAM` | A self-hosted [LibreWXR](https://github.com/JoshuaKimsey/LibreWXR) feed unlocks the radar satellite layer |
| `RADAR_KEY` | Only if your radar feed needs one — RainViewer currently has no key |

## Why a proxy at all

Browsers can't set MET Norway's required `User-Agent`, and DMI doesn't guarantee CORS.
The Worker adds the agent, returns CORS, validates coordinates, and caches at the edge
so the app stays inside every service's fair-use limits. It's an allowlist — only those
four routes — so it can't be used as an open proxy.

Static assets are served from Cloudflare's edge and never invoke the Worker, so loading
the app doesn't count against the request quota.

## Data & attribution

Data © [SMHI](https://opendata.smhi.se/) (CC-BY) · [DMI](https://opendatadocs.dmi.govcloud.dk/) (CC-BY) ·
[MET Norway / YR](https://developer.yr.no/) (CC-BY / NLOD) ·
[Open-Meteo](https://open-meteo.com/) (CC-BY) · Weather radar by [RainViewer](https://www.rainviewer.com/).

Not for safety-critical use.
