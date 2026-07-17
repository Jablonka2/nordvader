/**
 * nordväder — Cloudflare Worker (app + proxy on one origin)
 *
 * Static assets (public/index.html) are served straight from Cloudflare's edge
 * and never invoke this Worker. This code only runs for the four API routes
 * declared in `assets.run_worker_first` in wrangler.jsonc:
 *
 *   GET /smhi?lat=&lon=      → SMHI point forecast (SE)
 *   GET /yr?lat=&lon=        → MET Norway locationforecast (NO)
 *   GET /dmi?lat=&lon=       → DMI HARMONIE DINI (DK)
 *   GET /radar               → RainViewer weather-maps.json
 *
 * Why it exists: browsers can't set YR's required User-Agent, and DMI doesn't
 * guarantee CORS. This adds the agent, returns permissive CORS, and caches each
 * response at the edge so you stay inside every service's fair-use limits.
 *
 * Allowlisted by design — only these four routes, coordinates validated — so it
 * can't be abused as an open proxy.
 *
 * ► REQUIRED: set USER_AGENT to a real contact. MET Norway's TOS demand it and
 *   will block a generic agent. Either edit it below, or (better) set a
 *   USER_AGENT secret/var in Cloudflare and it will be picked up automatically.
 */

const DEFAULT_USER_AGENT =
  "nordvader-weather/1.0 github.com/YOURNAME/nordvader (you@example.com)";

// RainViewer has NO API key / paid tier at present, so RADAR_KEY normally stays "".
// For the satellite layer + a guaranteed nowcast, point RADAR_UPSTREAM at a
// self-hosted LibreWXR endpoint returning the same v2 JSON shape.
const DEFAULT_RADAR_UPSTREAM = "https://api.rainviewer.com/public/weather-maps.json";

const POINT_TTL = 1800; // s — point forecasts change slowly
const RADAR_TTL = 60;   // s — radar JSON refreshes ~every 5 min

const UPSTREAMS = {
  smhi: (lat, lon) =>
    `https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/${lon}/lat/${lat}/data.json`,
  yr: (lat, lon) =>
    `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}`,
  dmi: (lat, lon) =>
    `https://opendataapi.dmi.dk/v1/forecastedr/collections/harmonie_dini_sf/position` +
    `?coords=POINT(${lon}%20${lat})&crs=crs84` +
    `&parameter-name=temperature-2m,wind-speed,wind-dir,total-precipitation,fraction-of-cloud-cover&f=CoverageJSON`,
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const json = (status, obj) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

const validCoord = (v) =>
  v !== null && v !== "" && Number.isFinite(+v) && Math.abs(+v) <= 180;

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });

    const url = new URL(request.url);
    const route = url.pathname.replace(/^\/+/, "").split("/")[0].toLowerCase();

    const userAgent = env.USER_AGENT || DEFAULT_USER_AGENT;
    const radarUpstream = env.RADAR_UPSTREAM || DEFAULT_RADAR_UPSTREAM;
    const radarKey = env.RADAR_KEY || "";

    const isApi = route === "radar" || route in UPSTREAMS;
    if (!isApi) {
      // Not one of our API routes — hand back to static assets (the app).
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return json(404, { error: "not found", use: ["/smhi", "/yr", "/dmi", "/radar"] });
    }

    // Serve from the edge cache when we can — keeps upstreams happy.
    const cache = caches.default;
    const cacheKey = new Request(url.toString(), { method: "GET" });
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    let target, ttl, headers;
    if (route === "radar") {
      target = radarUpstream + (radarKey ? (radarUpstream.includes("?") ? "&" : "?") + "apikey=" + radarKey : "");
      ttl = RADAR_TTL;
      headers = { Accept: "application/json" };
    } else {
      const lat = url.searchParams.get("lat");
      const lon = url.searchParams.get("lon");
      if (!validCoord(lat) || !validCoord(lon))
        return json(400, { error: "numeric lat and lon required" });
      target = UPSTREAMS[route]((+lat).toFixed(4), (+lon).toFixed(4));
      ttl = POINT_TTL;
      headers = { "User-Agent": userAgent, Accept: "application/json" };
    }

    let upstream;
    try {
      upstream = await fetch(target, { headers, cf: { cacheTtl: ttl, cacheEverything: true } });
    } catch (e) {
      return json(502, { error: `${route} upstream fetch failed`, detail: String(e) });
    }
    if (!upstream.ok) return json(upstream.status, { error: `${route} upstream ${upstream.status}` });

    const resp = new Response(upstream.body, {
      status: 200,
      headers: {
        ...CORS,
        "Content-Type": upstream.headers.get("Content-Type") || "application/json",
        "Cache-Control": `public, max-age=${ttl}`,
        "X-Proxied-Source": route,
      },
    });
    ctx.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  },
};
