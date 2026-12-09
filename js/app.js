/*
 * Weather Lens: live weather from Open-Meteo (no API key needed).
 * Follows the visitor's live location, or any city they search for, and
 * renders current conditions, the next 24 hours, a 10-day forecast,
 * detail tiles and quick links to top cities.
 */
(() => {
  "use strict";

  const { describe, icon } = window.WeatherConditions;
  const FX = window.WeatherEffects;

  /* ---------------------------------------------------------- config */
  const API = {
    forecast: "https://api.open-meteo.com/v1/forecast",
    air: "https://air-quality-api.open-meteo.com/v1/air-quality",
    geocode: "https://geocoding-api.open-meteo.com/v1/search",
  };

  const CURRENT_VARS = [
    "temperature_2m", "relative_humidity_2m", "apparent_temperature", "is_day",
    "precipitation", "weather_code", "cloud_cover", "pressure_msl",
    "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m",
    "visibility", "dew_point_2m", "uv_index",
  ];
  const HOURLY_VARS = ["temperature_2m", "precipitation_probability", "weather_code", "is_day", "pressure_msl"];
  const DAILY_VARS = [
    "weather_code", "temperature_2m_max", "temperature_2m_min",
    "apparent_temperature_max", "apparent_temperature_min", "sunrise", "sunset",
    "daylight_duration", "uv_index_max", "precipitation_sum", "precipitation_probability_max",
    "wind_speed_10m_max", "wind_gusts_10m_max", "wind_direction_10m_dominant",
  ];

  const DAYS_SHOWN = 10;
  const REFRESH_MS = 10 * 60 * 1000;
  const MOVE_KM = 2; // refetch live weather once you've moved this far
  const HOUR_COL = 66; // px per column in the hourly chart

  const DEFAULT_PLACE = {
    name: "Rourkela", admin1: "Odisha", country: "India", country_code: "IN",
    latitude: 22.22496, longitude: 84.86414,
  };

  const TOP_CITIES = [
    { name: "Delhi", admin1: "Delhi", latitude: 28.6139, longitude: 77.209 },
    { name: "Mumbai", admin1: "Maharashtra", latitude: 19.076, longitude: 72.8777 },
    { name: "Kolkata", admin1: "West Bengal", latitude: 22.5726, longitude: 88.3639 },
    { name: "Chennai", admin1: "Tamil Nadu", latitude: 13.0827, longitude: 80.2707 },
    { name: "Hyderabad", admin1: "Telangana", latitude: 17.385, longitude: 78.4867 },
    { name: "Bengaluru", admin1: "Karnataka", latitude: 12.9716, longitude: 77.5946 },
    { name: "Chandigarh", admin1: "Chandigarh", latitude: 30.7333, longitude: 76.7794 },
    { name: "Jaipur", admin1: "Rajasthan", latitude: 26.9124, longitude: 75.7873 },
    { name: "Lucknow", admin1: "Uttar Pradesh", latitude: 26.8467, longitude: 80.9462 },
    { name: "Ahmedabad", admin1: "Gujarat", latitude: 23.0225, longitude: 72.5714 },
  ].map((c) => ({ ...c, country: "India", country_code: "IN" }));

  /* ----------------------------------------------------------- state */
  const store = {
    get(key, fallback) {
      try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
    },
  };

  const state = {
    place: null,
    data: null,
    air: null,
    cities: null,
    units: store.get("wl-units", "metric") === "imperial" ? "imperial" : "metric",
    requestId: 0,
    fetchedAt: 0,
    clockTimer: 0,
    lastMinute: null,
  };

  const geo = { watchId: null, following: false, userAsked: false, last: null, busy: false };

  const $ = (id) => document.getElementById(id);
  const dom = {
    main: $("main"),
    placeName: $("place-name"),
    placeSub: $("place-sub"),
    liveBadge: $("live-badge"),
    dayNight: $("daynight"),
    clock: $("local-time"),
    heroIcon: $("hero-icon"),
    heroTemp: $("hero-temp"),
    heroCond: $("hero-cond"),
    heroHiLo: $("hero-hilo"),
    summary: $("hero-summary"),
    updated: $("updated"),
    hourly: $("hourly"),
    daily: $("daily"),
    details: $("details"),
    cities: $("cities"),
    form: $("search-form"),
    input: $("search-input"),
    suggestions: $("suggestions"),
    locate: $("locate-btn"),
    toast: $("toast"),
  };

  /* ------------------------------------------------------------- api */
  async function getJSON(base, params, signal) {
    const url = new URL(base);
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, Array.isArray(v) ? v.join(",") : String(v));
    }
    const res = await fetch(url, { signal });
    if (!res.ok) {
      let reason = `HTTP ${res.status}`;
      try { reason = (await res.json()).reason || reason; } catch { /* not json */ }
      throw new Error(reason);
    }
    return res.json();
  }

  const fetchForecast = (p) =>
    getJSON(API.forecast, {
      latitude: p.latitude,
      longitude: p.longitude,
      timezone: "auto",
      forecast_days: DAYS_SHOWN + 1,
      current: CURRENT_VARS,
      hourly: HOURLY_VARS,
      daily: DAILY_VARS,
    });

  const fetchAir = (p) =>
    getJSON(API.air, {
      latitude: p.latitude,
      longitude: p.longitude,
      timezone: "auto",
      current: ["us_aqi", "pm2_5", "pm10"],
    }).catch(() => null); // air quality is a bonus; never block the page on it

  // "Paris, FR" or "Springfield, Illinois" narrow the match by country/state.
  async function geocode(query, count = 6, signal) {
    const [name, ...rest] = query.split(",").map((s) => s.trim()).filter(Boolean);
    if (!name || name.length < 2) return [];
    const json = await getJSON(API.geocode, { name, count: rest.length ? 20 : count, language: "en", format: "json" }, signal);
    let results = json.results || [];
    if (rest.length) {
      const hint = rest.join(" ").toLowerCase();
      const filtered = results.filter((r) =>
        [r.country, r.country_code, r.admin1, r.admin2].some((f) => f && (f.toLowerCase().includes(hint) || hint.includes(f.toLowerCase())))
      );
      if (filtered.length) results = filtered;
    }
    return results.slice(0, count);
  }

  async function reverseGeocode(lat, lon) {
    try {
      const j = await getJSON("https://api.bigdatacloud.net/data/reverse-geocode-client", {
        latitude: lat, longitude: lon, localityLanguage: "en",
      });
      const name = j.city || j.locality;
      if (name) return { name, admin1: j.principalSubdivision, country: j.countryName, country_code: j.countryCode };
    } catch { /* try the next one */ }
    try {
      const j = await getJSON("https://nominatim.openstreetmap.org/reverse", {
        format: "jsonv2", lat, lon, zoom: 10, "accept-language": "en",
      });
      const a = j.address || {};
      const name = a.city || a.town || a.village || a.suburb || a.county;
      if (name) return { name, admin1: a.state, country: a.country, country_code: (a.country_code || "").toUpperCase() };
    } catch { /* fall through */ }
    return { name: "Your location", admin1: "", country: "", country_code: "" };
  }

  /* ----------------------------------------------------------- units */
  const imperial = () => state.units === "imperial";
  const fmt = {
    temp: (c) => (c == null ? "--" : Math.round(imperial() ? c * 9 / 5 + 32 : c)),
    deg: (c) => `${fmt.temp(c)}°`,
    wind: (kmh) => Math.round(imperial() ? kmh * 0.621371 : kmh),
    windUnit: () => (imperial() ? "mph" : "km/h"),
    precip: (mm) => (imperial() ? `${(mm / 25.4).toFixed(2)} in` : `${mm.toFixed(1)} mm`),
    visibility: (m) => {
      const v = imperial() ? m / 1609.34 : m / 1000;
      return `${v >= 10 ? Math.round(v) : v.toFixed(1)}<small> ${imperial() ? "mi" : "km"}</small>`;
    },
    pressure: (hpa) => (imperial() ? `${(hpa * 0.02953).toFixed(2)}<small> inHg</small>` : `${Math.round(hpa)}<small> hPa</small>`),
  };

  /* ------------------------------------------------------------ time */
  // Open-Meteo returns times in the city's own local time, e.g. "2026-12-09T19:15".
  function parseLocal(iso) {
    const [d, t = "00:00"] = iso.split("T");
    const [y, m, day] = d.split("-").map(Number);
    const [h, mi] = t.split(":").map(Number);
    return { y, m, d: day, h, mi, minutes: h * 60 + mi };
  }
  const pad = (n) => String(n).padStart(2, "0");
  const ampm = (h) => (h < 12 ? "AM" : "PM");
  const fmtHour = (iso) => { const { h } = parseLocal(iso); return `${h % 12 || 12} ${ampm(h)}`; };
  const fmtTime = (iso) => { const { h, mi } = parseLocal(iso); return `${h % 12 || 12}:${pad(mi)} ${ampm(h)}`; };
  const utcDate = (iso) => { const { y, m, d } = parseLocal(iso); return new Date(Date.UTC(y, m - 1, d)); };
  const weekday = (iso, style = "short") => utcDate(iso).toLocaleDateString("en-US", { weekday: style, timeZone: "UTC" });
  const dayMonth = (iso) => utcDate(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

  // The city's wall-clock time right now, as "YYYY-MM-DDTHH:MM".
  function cityNow() {
    return new Date(Date.now() + state.data.utc_offset_seconds * 1000).toISOString().slice(0, 16);
  }

  function durationText(mins) {
    const h = Math.floor(mins / 60), m = Math.round(mins % 60);
    return h ? `${h}h ${pad(m)}m` : `${m}m`;
  }

  function offsetFromViewer() {
    const diff = state.data.utc_offset_seconds / 60 + new Date().getTimezoneOffset();
    if (diff === 0) return "same time as you";
    return `${durationText(Math.abs(diff)).replace(/ 00m$/, "")} ${diff > 0 ? "ahead of" : "behind"} you`;
  }

  /* --------------------------------------------------------- helpers */
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // Flag images, because Windows doesn't draw flag emojis.
  const flag = (cc) =>
    /^[a-z]{2}$/i.test(cc || "")
      ? `<img class="flag" src="https://flagcdn.com/w40/${cc.toLowerCase()}.png" alt="" width="20" height="15" loading="lazy">`
      : "";
  const compass = (deg) =>
    ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"][Math.round(deg / 22.5) % 16];
  const placeLine = (p) => [p.admin1 !== p.name ? p.admin1 : "", p.country].filter(Boolean).join(", ");
  function distanceKm(a, b) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b.latitude - a.latitude) * rad;
    const dLon = (b.longitude - a.longitude) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // Temperature colour used for the 10-day range bars.
  const TEMP_STOPS = [[-10, [129, 140, 248]], [0, [125, 211, 252]], [10, [103, 232, 249]], [18, [134, 239, 172]], [25, [253, 224, 71]], [32, [251, 146, 60]], [40, [239, 68, 68]]];
  function tempColor(c) {
    if (c <= TEMP_STOPS[0][0]) return `rgb(${TEMP_STOPS[0][1]})`;
    for (let i = 1; i < TEMP_STOPS.length; i++) {
      const [t1, c1] = TEMP_STOPS[i];
      const [t0, c0] = TEMP_STOPS[i - 1];
      if (c <= t1) {
        const k = (c - t0) / (t1 - t0);
        return `rgb(${c0.map((v, j) => Math.round(v + (c1[j] - v) * k)).join(",")})`;
      }
    }
    return `rgb(${TEMP_STOPS.at(-1)[1]})`;
  }

  function currentHourIndex() {
    const t = state.data.hourly.time;
    const hour = cityNow().slice(0, 13) + ":00";
    const i = t.findIndex((x) => x >= hour);
    return i < 0 ? 0 : i;
  }

  function toast(message, ms = 4500) {
    dom.toast.textContent = message;
    dom.toast.classList.add("is-visible");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => dom.toast.classList.remove("is-visible"), ms);
  }

  function replayFade(...nodes) {
    nodes.forEach((n) => {
      n.classList.remove("fade-in");
      void n.offsetWidth;
      n.classList.add("fade-in");
    });
  }

  function countTo(node, target) {
    const from = Number(node.dataset.value ?? target);
    node.dataset.value = target;
    if (from === target || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.textContent = `${target}°`;
      return;
    }
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min((now - t0) / 800, 1);
      const v = Math.round(from + (target - from) * (1 - Math.pow(1 - p, 3)));
      node.textContent = `${v}°`;
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // Catmull-Rom spline through the points, as an SVG path.
  function smoothPath(p) {
    if (!p.length) return "";
    let d = `M${p[0][0]},${p[0][1].toFixed(1)}`;
    for (let i = 0; i < p.length - 1; i++) {
      const p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0]},${p2[1].toFixed(1)}`;
    }
    return d;
  }

  /* ---------------------------------------------------------- render */
  function skyTheme(cond, isDay) {
    const today = state.data.daily;
    const now = parseLocal(cityNow()).minutes;
    const near = (iso) => iso && Math.abs(now - parseLocal(iso).minutes) <= 40;
    if ((cond.kind === "clear" || cond.kind === "partly") && (near(today.sunrise[0]) || near(today.sunset[0]))) {
      return now < 12 * 60 ? "dawn" : "dusk";
    }
    const tod = isDay ? "day" : "night";
    switch (cond.kind) {
      case "clear": return `clear-${tod}`;
      case "partly": return `partly-${tod}`;
      case "fog": return `fog-${tod}`;
      case "drizzle":
      case "rain":
      case "freezing": return `rain-${tod}`;
      case "snow": return `snow-${tod}`;
      case "storm": return `storm-${tod}`;
      default: return `cloudy-${tod}`;
    }
  }

  function applyTheme() {
    const c = state.data.current;
    const cond = describe(c.weather_code, c.is_day);
    FX.set({
      theme: skyTheme(cond, c.is_day),
      kind: cond.kind,
      code: cond.code,
      intensity: cond.intensity,
      isDay: Boolean(c.is_day),
      windKmh: c.wind_speed_10m || 0,
      cloudCover: c.cloud_cover,
    });
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(document.body).getPropertyValue("--theme-color").trim() || "#1d3a63";
  }

  function renderClock() {
    if (!state.data) return;
    const local = new Date(Date.now() + state.data.utc_offset_seconds * 1000);
    const text = local.toLocaleString("en-US", {
      timeZone: "UTC", weekday: "long", day: "numeric", month: "long",
      hour: "numeric", minute: "2-digit",
    });
    dom.clock.innerHTML = `${esc(text)} <span class="muted">· local time, ${esc(offsetFromViewer())}</span>`;

    // Crossing an hour boundary (or sunrise/sunset) changes what we show.
    const minute = cityNow();
    if (state.lastMinute && state.lastMinute.slice(0, 13) !== minute.slice(0, 13)) {
      renderHourly();
      applyTheme();
    }
    state.lastMinute = minute;
  }

  function startClock() {
    clearInterval(state.clockTimer);
    state.lastMinute = null;
    renderClock();
    state.clockTimer = setInterval(renderClock, 15 * 1000);
  }

  function buildSummary() {
    const { current: c, hourly: h, daily: d } = state.data;
    const cond = describe(c.weather_code, c.is_day);
    const i0 = currentHourIndex();
    const upcoming = (n) => h.time.slice(i0 + 1, i0 + 1 + n).map((t, k) => ({ t, k: i0 + 1 + k }));
    const parts = [];

    if (cond.wet) {
      const dry = upcoming(12).find(({ k }) => h.precipitation_probability[k] < 30 && !describe(h.weather_code[k]).wet);
      parts.push(dry ? `${cond.label} right now, easing around ${fmtHour(dry.t)}.` : `${cond.label} is likely to continue for the next several hours.`);
    } else {
      const wet = upcoming(12).find(({ k }) => h.precipitation_probability[k] >= 50);
      if (wet) {
        const what = describe(h.weather_code[wet.k]).kind === "snow" ? "Snow" : "Rain";
        parts.push(`${what} likely around ${fmtHour(wet.t)} (${h.precipitation_probability[wet.k]}% chance).`);
      } else {
        parts.push("No rain expected in the next 12 hours.");
      }
    }

    if (c.is_day && d.uv_index_max[0] >= 8) parts.push(`UV is very high today (${Math.round(d.uv_index_max[0])}), so wear sunscreen.`);
    if (c.wind_gusts_10m >= 50) parts.push(`Gusts up to ${fmt.wind(c.wind_gusts_10m)} ${fmt.windUnit()}.`);
    if (c.visibility < 1000) parts.push("Visibility is very low, so drive carefully.");
    return parts.join(" ");
  }

  function renderCurrent() {
    const { place } = state;
    const { current: c, daily: d } = state.data;
    const cond = describe(c.weather_code, c.is_day);

    dom.placeName.textContent = place.name;
    dom.placeSub.innerHTML = `${flag(place.country_code)} ${esc(placeLine(place)) || "Your current position"}`;
    dom.liveBadge.hidden = !(place.live && geo.following);
    dom.dayNight.hidden = false;
    dom.dayNight.innerHTML = c.is_day
      ? `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>Daytime`
      : `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>Night`;

    dom.heroIcon.innerHTML = icon(cond.icon, cond.label);
    countTo(dom.heroTemp, fmt.temp(c.temperature_2m));
    dom.heroCond.textContent = cond.label;
    dom.heroHiLo.innerHTML =
      `<span>H ${fmt.deg(d.temperature_2m_max[0])}</span><span>L ${fmt.deg(d.temperature_2m_min[0])}</span>` +
      `<span>Feels like ${fmt.deg(c.apparent_temperature)}</span>`;
    dom.summary.textContent = buildSummary();
    dom.updated.textContent = `Observed ${fmtTime(c.time)} local · refreshed ${new Date(state.fetchedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;

    document.title = `${fmt.deg(c.temperature_2m)} ${cond.label} · ${place.name} | Weather Lens`;
  }

  function renderHourly() {
    const { current: c, hourly: h, daily: d } = state.data;
    const i0 = currentHourIndex();
    const end = Math.min(i0 + 25, h.time.length);
    const items = [];

    items.push({
      t: h.time[i0], label: "Now", now: true,
      temp: c.temperature_2m, code: c.weather_code, isDay: c.is_day,
      pop: h.precipitation_probability[i0],
    });
    for (let i = i0 + 1; i < end; i++) {
      items.push({
        t: h.time[i], label: fmtHour(h.time[i]),
        temp: h.temperature_2m[i], code: h.weather_code[i], isDay: h.is_day[i],
        pop: h.precipitation_probability[i],
      });
    }

    // Slot sunrise and sunset into the timeline.
    const now = cityNow();
    const last = h.time[end - 1];
    for (let k = 0; k < 3; k++) {
      for (const [kind, list] of [["sunrise", d.sunrise], ["sunset", d.sunset]]) {
        const t = list[k];
        if (t && t > now && t <= last) items.push({ t, label: fmtTime(t), event: kind });
      }
    }
    items.sort((a, b) => (a.now ? -1 : b.now ? 1 : a.t.localeCompare(b.t) || (a.event ? 1 : -1)));

    // Temperature curve: one point per hour column.
    const temps = items.filter((it) => !it.event).map((it) => it.temp);
    const lo = Math.min(...temps), hi = Math.max(...temps), span = Math.max(hi - lo, 1);
    const CHART_H = 64;
    items.forEach((it, i) => {
      it.x = i * HOUR_COL + HOUR_COL / 2;
      if (!it.event) it.y = 52 - ((it.temp - lo) / span) * 30;
    });
    const pts = items.filter((it) => !it.event).map((it) => [it.x, it.y]);
    const line = smoothPath(pts);
    const width = items.length * HOUR_COL;
    const area = `${line}L${pts.at(-1)[0]},${CHART_H}L${pts[0][0]},${CHART_H}Z`;

    const cols = items.map((it) => {
      if (it.event) {
        return `<div class="hour hour--event" style="width:${HOUR_COL}px">
            <span class="hour-time">${it.label}</span>
            <span class="hour-icon">${icon(it.event)}</span>
            <span class="hour-chart"><span class="hour-rule"></span></span>
            <span class="hour-pop">${it.event === "sunrise" ? "sunrise" : "sunset"}</span>
          </div>`;
      }
      const cond = describe(it.code, it.isDay);
      const pop = it.pop >= 10 ? `${it.pop}%` : "";
      return `<div class="hour${it.now ? " hour--now" : ""}" style="width:${HOUR_COL}px" title="${esc(cond.label)}">
          <span class="hour-time">${it.label}</span>
          <span class="hour-icon">${icon(cond.icon, cond.label)}</span>
          <span class="hour-chart"><span class="hour-temp" style="top:${it.y.toFixed(1)}px">${fmt.deg(it.temp)}</span><span class="hour-dot" style="top:${it.y.toFixed(1)}px"></span></span>
          <span class="hour-pop">${pop}</span>
        </div>`;
    });

    dom.hourly.innerHTML = `<div class="hourly-track" style="width:${width}px">
        <svg class="hourly-curve" width="${width}" height="${CHART_H}" viewBox="0 0 ${width} ${CHART_H}" aria-hidden="true">
          <defs><linearGradient id="curve-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
          <path d="${area}" fill="url(#curve-fill)"/>
          <path class="curve-line" d="${line}"/>
        </svg>
        ${cols.join("")}
      </div>`;
    dom.hourly.scrollLeft = 0;
  }

  function renderDaily() {
    const { current: c, daily: d } = state.data;
    const n = Math.min(DAYS_SHOWN, d.time.length);
    const lo = Math.min(...d.temperature_2m_min.slice(0, n));
    const hi = Math.max(...d.temperature_2m_max.slice(0, n));
    const span = Math.max(hi - lo, 1);
    const pos = (t) => clamp(((t - lo) / span) * 100, 0, 100);

    let html = "";
    for (let i = 0; i < n; i++) {
      const cond = describe(d.weather_code[i], true);
      const min = d.temperature_2m_min[i], max = d.temperature_2m_max[i];
      const pop = d.precipitation_probability_max[i];
      const name = i === 0 ? "Today" : i === 1 ? "Tomorrow" : weekday(d.time[i]);
      const nowDot = i === 0 ? `<span class="range-now" style="left:${pos(c.temperature_2m).toFixed(1)}%"></span>` : "";
      const id = `day-${i}`;

      html += `<li class="day">
        <button type="button" class="day-row" aria-expanded="false" aria-controls="${id}">
          <span class="day-name">${name}<small>${dayMonth(d.time[i])}</small></span>
          <span class="day-icon">${icon(cond.icon, cond.label)}</span>
          <span class="day-cond">${esc(cond.label)}</span>
          <span class="day-pop">${pop >= 10 ? `${pop}%` : ""}</span>
          <span class="day-min">${fmt.deg(min)}</span>
          <span class="range" aria-hidden="true"><span class="range-fill" style="left:${pos(min).toFixed(1)}%;right:${(100 - pos(max)).toFixed(1)}%;background:linear-gradient(90deg,${tempColor(min)},${tempColor(max)})"></span>${nowDot}</span>
          <span class="day-max">${fmt.deg(max)}</span>
          <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        <div class="day-more" id="${id}" hidden>
          <dl>
            <div><dt>Condition</dt><dd>${esc(cond.label)}</dd></div>
            <div><dt>Feels like</dt><dd>${fmt.deg(d.apparent_temperature_min[i])} to ${fmt.deg(d.apparent_temperature_max[i])}</dd></div>
            <div><dt>Precipitation</dt><dd>${fmt.precip(d.precipitation_sum[i] || 0)} · ${pop ?? 0}%</dd></div>
            <div><dt>Wind</dt><dd>${fmt.wind(d.wind_speed_10m_max[i])} ${fmt.windUnit()} ${compass(d.wind_direction_10m_dominant[i])}</dd></div>
            <div><dt>Gusts</dt><dd>${fmt.wind(d.wind_gusts_10m_max[i])} ${fmt.windUnit()}</dd></div>
            <div><dt>UV index</dt><dd>${Math.round(d.uv_index_max[i] ?? 0)} · ${uvLevel(d.uv_index_max[i] ?? 0)}</dd></div>
            <div><dt>Sunrise</dt><dd>${d.sunrise[i] ? fmtTime(d.sunrise[i]) : "–"}</dd></div>
            <div><dt>Sunset</dt><dd>${d.sunset[i] ? fmtTime(d.sunset[i]) : "–"}</dd></div>
          </dl>
        </div>
      </li>`;
    }
    dom.daily.innerHTML = html;
  }

  function uvLevel(uv) {
    if (uv < 3) return "Low";
    if (uv < 6) return "Moderate";
    if (uv < 8) return "High";
    if (uv < 11) return "Very high";
    return "Extreme";
  }

  function aqiLevel(aqi) {
    if (aqi <= 50) return ["Good", "Air quality is satisfactory."];
    if (aqi <= 100) return ["Moderate", "Acceptable; unusually sensitive people should take care."];
    if (aqi <= 150) return ["Unhealthy for sensitive groups", "Sensitive groups should limit long outdoor effort."];
    if (aqi <= 200) return ["Unhealthy", "Everyone may begin to feel effects."];
    if (aqi <= 300) return ["Very unhealthy", "Avoid long outdoor activity."];
    return ["Hazardous", "Stay indoors if you can."];
  }

  const I = {
    thermo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0z"/></svg>',
    drop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/></svg>',
    wind: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h11a3 3 0 1 0-3-3M3 16h15a3 3 0 1 1-3 3M3 12h8"/></svg>',
    sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    leaf: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19c8 0 14-6 14-15-9 0-15 6-15 14zM5 19l7-7"/></svg>',
    rain: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 15a4 4 0 0 1-.6-8A6 6 0 0 1 18 8a3.5 3.5 0 0 1 0 7z"/><path d="M8 18l-1 2M12 18l-1 2M16 18l-1 2"/></svg>',
    gauge: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18a9 9 0 1 1 16 0"/><path d="m12 13 4-4"/></svg>',
    eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    cloud: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.7-9A6.5 6.5 0 0 1 18.6 10 4 4 0 0 1 18 18z"/></svg>',
    sunrise: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 18a5 5 0 0 0-10 0M12 2v7M4.2 10.2l1.4 1.4M1 18h2M21 18h2M18.4 11.6l1.4-1.4M23 22H1M8 6l4-4 4 4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  };

  function tile({ cls = "", icon: ic = "", title, value, sub = "", extra = "" }) {
    return `<article class="card tile ${cls}">
      <h3 class="tile-title">${I[ic] || ""}${title}</h3>
      <div class="tile-value">${value}</div>
      ${extra}
      <p class="tile-sub">${sub}</p>
    </article>`;
  }

  function renderDetails() {
    const { current: c, hourly: h, daily: d } = state.data;
    const i0 = currentHourIndex();
    const tiles = [];

    // Feels like
    const diff = c.apparent_temperature - c.temperature_2m;
    const feelsWhy =
      Math.abs(diff) < 1.5 ? "Similar to the actual temperature."
        : diff < 0 ? (c.wind_speed_10m > 10 ? "Wind is making it feel colder." : "It feels cooler than it is.")
        : c.relative_humidity_2m > 60 ? "Humidity is making it feel warmer." : "Sunshine is making it feel warmer.";
    tiles.push({ icon: "thermo", title: "Feels like", value: fmt.deg(c.apparent_temperature), sub: feelsWhy });

    // Humidity
    tiles.push({
      icon: "drop", title: "Humidity", value: `${Math.round(c.relative_humidity_2m)}<small>%</small>`,
      extra: `<div class="meter" aria-hidden="true"><span style="width:${c.relative_humidity_2m}%"></span></div>`,
      sub: `The dew point is ${fmt.deg(c.dew_point_2m)} right now.`,
    });

    // Wind
    const dir = c.wind_direction_10m;
    tiles.push({
      cls: "tile--wind", icon: "wind", title: "Wind",
      value: `${fmt.wind(c.wind_speed_10m)}<small> ${fmt.windUnit()}</small>`,
      extra: `<svg class="compass" viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="44"/>
          ${Array.from({ length: 24 }, (_, k) => `<line x1="50" y1="8" x2="50" y2="${k % 6 ? 12 : 16}" transform="rotate(${k * 15} 50 50)"/>`).join("")}
          <text x="50" y="28">N</text>
          <g class="compass-needle" style="transform:rotate(${dir + 180}deg)"><path d="M50 20 56 50H44Z"/><path class="tail" d="M44 50h12L50 80Z"/></g>
        </svg>`,
      sub: `From the ${compass(dir)} (${Math.round(dir)}°). Gusts up to ${fmt.wind(c.wind_gusts_10m)} ${fmt.windUnit()}.`,
    });

    // UV
    const uv = c.uv_index ?? 0;
    tiles.push({
      icon: "sun", title: "UV index", value: `${Math.round(uv)}<small> ${uvLevel(uv)}</small>`,
      extra: `<div class="scale scale--uv" aria-hidden="true"><span style="left:${clamp((uv / 11) * 100, 0, 100)}%"></span></div>`,
      sub: c.is_day ? `Today's peak is ${Math.round(d.uv_index_max[0])} (${uvLevel(d.uv_index_max[0]).toLowerCase()}).` : "No UV after sunset.",
    });

    // Air quality
    const aq = state.air?.current;
    if (aq && aq.us_aqi != null) {
      const [lvl, advice] = aqiLevel(aq.us_aqi);
      tiles.push({
        icon: "leaf", title: "Air quality · US AQI", value: `${Math.round(aq.us_aqi)}<small> ${lvl}</small>`,
        extra: `<div class="scale scale--aqi" aria-hidden="true"><span style="left:${clamp((aq.us_aqi / 300) * 100, 0, 100)}%"></span></div>`,
        sub: `${advice} PM2.5 ${Math.round(aq.pm2_5)} µg/m³.`,
      });
    } else {
      tiles.push({ icon: "leaf", title: "Air quality", value: "–", sub: "Air quality isn't available for this place right now." });
    }

    // Chance of rain
    const pop = h.precipitation_probability[i0] ?? 0;
    tiles.push({
      icon: "rain", title: "Chance of rain", value: `${pop}<small>%</small>`,
      extra: `<div class="meter meter--rain" aria-hidden="true"><span style="width:${pop}%"></span></div>`,
      sub: `${fmt.precip(d.precipitation_sum[0] || 0)} expected today${c.precipitation > 0 ? `, ${fmt.precip(c.precipitation)} in the last 15 min` : ""}.`,
    });

    // Pressure with a 3-hour trend
    const past = h.pressure_msl[Math.max(i0 - 3, 0)];
    const delta = c.pressure_msl - past;
    const trend = delta > 1 ? "Rising, which usually means settled weather." : delta < -1 ? "Falling, so the weather may turn unsettled." : "Steady over the last 3 hours.";
    tiles.push({ icon: "gauge", title: "Pressure", value: fmt.pressure(c.pressure_msl), sub: trend });

    // Visibility
    const v = c.visibility;
    const visText = v >= 10000 ? "Perfectly clear view." : v >= 5000 ? "Good visibility." : v >= 2000 ? "Moderate, with some haze." : v >= 1000 ? "Poor, with mist or haze." : "Very poor, with fog.";
    tiles.push({ icon: "eye", title: "Visibility", value: fmt.visibility(v), sub: visText });

    // Cloud cover
    const cc = c.cloud_cover;
    const ccText = cc < 10 ? "Clear skies." : cc < 40 ? "A few clouds." : cc < 70 ? "Partly cloudy." : cc < 90 ? "Mostly cloudy." : "Completely overcast.";
    tiles.push({
      icon: "cloud", title: "Cloud cover", value: `${Math.round(cc)}<small>%</small>`,
      extra: `<div class="meter meter--cloud" aria-hidden="true"><span style="width:${cc}%"></span></div>`, sub: ccText,
    });

    tiles.push(sunTile());

    const moon = moonPhase();
    tiles.push({
      cls: "tile--moon", icon: "moon", title: "Moon phase",
      value: `<span class="moon-emoji" aria-hidden="true">${moon.emoji}</span>${moon.name}`,
      sub: `${moon.lit}% illuminated. ${moon.next}.`,
    });

    dom.details.innerHTML = tiles.map((t) => tile(t)).join("");
  }

  function sunTile() {
    const d = state.data.daily;
    const rise = d.sunrise[0], set = d.sunset[0];
    if (!rise || !set) {
      return { cls: "tile--sun", icon: "sunrise", title: "Sunrise & sunset", value: "–", sub: "The sun doesn't rise or set here today." };
    }
    const now = parseLocal(cityNow()).minutes;
    const r = parseLocal(rise).minutes, s = parseLocal(set).minutes;
    const up = now >= r && now <= s;
    const p = clamp((now - r) / (s - r), 0, 1);
    const a = Math.PI * (1 - p);
    const x = 100 + 88 * Math.cos(a), y = 92 - 72 * Math.sin(a);

    let sub;
    if (now < r) sub = `Sunrise in ${durationText(r - now)}.`;
    else if (up) sub = `Sunset in ${durationText(s - now)}.`;
    else sub = d.sunrise[1] ? `Sunrise tomorrow at ${fmtTime(d.sunrise[1])}.` : "";

    return {
      cls: "tile--sun", icon: "sunrise", title: "Sunrise & sunset",
      value: `<span class="sun-times"><span><small>Sunrise</small>${fmtTime(rise)}</span><span><small>Sunset</small>${fmtTime(set)}</span></span>`,
      extra: `<svg class="sun-arc" viewBox="0 0 200 104" aria-hidden="true">
          <path class="sun-arc-track" d="M12 92A88 72 0 0 1 188 92"/>
          ${up ? `<path class="sun-arc-done" d="M12 92A88 72 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}"/>` : ""}
          <line class="sun-arc-horizon" x1="0" y1="92" x2="200" y2="92"/>
          <circle class="sun-arc-sun${up ? "" : " is-down"}" cx="${up ? x.toFixed(1) : now < r ? 12 : 188}" cy="${up ? y.toFixed(1) : 92}" r="7"/>
        </svg>`,
      sub: `${sub} Daylight today: ${durationText(d.daylight_duration[0] / 60)}.`,
    };
  }

  function moonPhase() {
    const SYNODIC = 29.530588853;
    const knownNew = Date.UTC(2000, 0, 6, 18, 14); // a reference new moon
    const age = ((((Date.now() - knownNew) / 86400000) % SYNODIC) + SYNODIC) % SYNODIC;
    const f = age / SYNODIC;
    const lit = Math.round(((1 - Math.cos(2 * Math.PI * f)) / 2) * 100);
    const PHASES = [
      ["New moon", "🌑"], ["Waxing crescent", "🌒"], ["First quarter", "🌓"], ["Waxing gibbous", "🌔"],
      ["Full moon", "🌕"], ["Waning gibbous", "🌖"], ["Last quarter", "🌗"], ["Waning crescent", "🌘"],
    ];
    const [name, emoji] = PHASES[Math.round(f * 8) % 8];
    const toFull = Math.round((SYNODIC / 2 - age + SYNODIC) % SYNODIC);
    const toNew = Math.round(SYNODIC - age);
    const days = (n) => `${Math.max(1, n)} day${Math.max(1, n) > 1 ? "s" : ""}`;
    const next = toFull < toNew ? `Full moon in ${days(toFull)}` : `New moon in ${days(toNew)}`;
    return { name, emoji, lit, next };
  }

  function renderCities() {
    if (!state.cities) {
      dom.cities.innerHTML = TOP_CITIES.map(
        (c) => `<button type="button" class="city" data-city="${esc(c.name)}"><span class="city-name">${esc(c.name)}</span><span class="skeleton city-skel">&nbsp;</span></button>`
      ).join("");
      return;
    }
    dom.cities.innerHTML = TOP_CITIES.map((c, i) => {
      const w = state.cities[i]?.current;
      const active = state.place && !state.place.live && state.place.name === c.name && state.place.country_code === "IN";
      if (!w) return `<button type="button" class="city" data-city="${esc(c.name)}"><span class="city-name">${esc(c.name)}</span><span class="city-cond">–</span></button>`;
      const cond = describe(w.weather_code, w.is_day);
      return `<button type="button" class="city${active ? " is-active" : ""}" data-city="${esc(c.name)}" aria-label="${esc(`${c.name}: ${fmt.deg(w.temperature_2m)}, ${cond.label}`)}">
          <span class="city-name">${esc(c.name)}</span>
          ${icon(cond.icon)}
          <span class="city-temp">${fmt.deg(w.temperature_2m)}</span>
          <span class="city-cond">${esc(cond.label)}</span>
        </button>`;
    }).join("");
  }

  async function loadCities() {
    try {
      const json = await getJSON(API.forecast, {
        latitude: TOP_CITIES.map((c) => c.latitude),
        longitude: TOP_CITIES.map((c) => c.longitude),
        current: ["temperature_2m", "weather_code", "is_day"],
        timezone: "auto",
      });
      state.cities = Array.isArray(json) ? json : [json];
    } catch {
      state.cities = [];
    }
    renderCities();
  }

  function renderAll({ theme = true } = {}) {
    renderCurrent();
    renderHourly();
    renderDaily();
    renderDetails();
    renderCities();
    if (theme) applyTheme();
  }

  /* --------------------------------------------------------- loading */
  function setLoading(on) {
    dom.main.setAttribute("aria-busy", String(on));
    dom.main.classList.toggle("is-loading", on && Boolean(state.data));
    dom.form.classList.toggle("is-busy", on);
  }

  function renderSkeleton() {
    dom.hourly.innerHTML = `<div class="hourly-track">${Array.from({ length: 9 }, () => `<div class="hour" style="width:${HOUR_COL}px"><span class="skeleton" style="width:3ch">&nbsp;</span><span class="skeleton skel-icon"></span></div>`).join("")}</div>`;
    dom.daily.innerHTML = Array.from({ length: DAYS_SHOWN }, () => '<li class="day"><div class="day-row"><span class="skeleton" style="grid-column:1/-1">&nbsp;</span></div></li>').join("");
    dom.details.innerHTML = Array.from({ length: 11 }, (_, i) => `<article class="card tile${i === 9 ? " tile--sun" : ""}"><span class="skeleton" style="width:60%">&nbsp;</span><span class="skeleton" style="width:40%;height:2rem;margin-top:.8rem">&nbsp;</span></article>`).join("");
  }

  function showFatal(place) {
    dom.placeName.textContent = place.name;
    dom.heroCond.textContent = "Couldn't load the weather.";
    dom.summary.innerHTML = `${navigator.onLine ? "The weather service didn't respond." : "You appear to be offline."} <button type="button" class="link-btn" id="retry-btn">Try again</button>`;
    $("retry-btn").addEventListener("click", () => loadPlace(place));
  }

  async function loadPlace(place, { quiet = false } = {}) {
    const id = ++state.requestId;
    setLoading(true);
    try {
      const [data, air] = await Promise.all([fetchForecast(place), fetchAir(place)]);
      if (id !== state.requestId) return; // a newer request won
      const prev = state.place;
      const changed = !prev || prev.live !== place.live || distanceKm(prev, place) > MOVE_KM;
      state.place = place;
      state.data = data;
      state.air = air;
      state.fetchedAt = Date.now();
      renderAll();
      startClock();
      if (changed) {
        replayFade(...document.querySelectorAll(".hero, .hourly, .daily, .details"));
        store.set("wl-place", { ...place, live: false });
        const url = new URL(location.href);
        if (place.live) url.searchParams.delete("city");
        else url.searchParams.set("city", place.name);
        history.replaceState(null, "", url);
      }
    } catch (err) {
      if (id !== state.requestId) return;
      console.error("Weather request failed:", err);
      if (state.data) {
        // Keep showing the last good place instead of mixing data.
        if (!quiet) toast(`Couldn't load the weather for ${place.name}. ${navigator.onLine ? "Please try again." : "You appear to be offline."}`);
      } else {
        showFatal(place);
      }
    } finally {
      if (id === state.requestId) setLoading(false);
    }
  }

  function loadFallback() {
    if (state.requestId) return; // something is already loading or loaded
    const saved = store.get("wl-place", null);
    loadPlace(saved && Number.isFinite(saved.latitude) ? saved : DEFAULT_PLACE);
  }

  /* --------------------------------------------------- live location */
  function syncLocateButton() {
    dom.locate.setAttribute("aria-pressed", String(geo.following));
    dom.locate.title = geo.following ? "Following your live location (click to stop)" : "Follow my live location";
    dom.locate.classList.toggle("is-busy", geo.busy);
    if (state.place) dom.liveBadge.hidden = !(state.place.live && geo.following);
  }

  function startFollowing({ userAsked }) {
    if (!("geolocation" in navigator)) {
      if (userAsked) toast("Your browser can't share its location.");
      return loadFallback();
    }
    geo.userAsked = userAsked;
    geo.following = true;
    geo.busy = true;
    geo.last = null;
    syncLocateButton();
    if (geo.watchId != null) navigator.geolocation.clearWatch(geo.watchId);
    geo.watchId = navigator.geolocation.watchPosition(onPosition, onGeoError, {
      enableHighAccuracy: false,
      maximumAge: 60 * 1000,
      timeout: 15 * 1000,
    });
  }

  function stopFollowing() {
    geo.following = false;
    geo.busy = false;
    if (geo.watchId != null) navigator.geolocation.clearWatch(geo.watchId);
    geo.watchId = null;
    syncLocateButton();
  }

  async function onPosition({ coords: pos }) {
    if (!geo.following) return;
    const here = { latitude: pos.latitude, longitude: pos.longitude };
    // Phones report tiny movements all the time; only react to real travel.
    if (geo.last && distanceKm(geo.last, here) < MOVE_KM) return;
    geo.last = here;
    const name = await reverseGeocode(here.latitude, here.longitude);
    if (!geo.following) return; // the user picked a city meanwhile
    geo.busy = false;
    syncLocateButton();
    loadPlace({ ...name, ...here, live: true });
  }

  function onGeoError(err) {
    geo.busy = false;
    if (err.code === 1) {
      // Permission denied: stop asking.
      stopFollowing();
      if (geo.userAsked) toast("Location access is blocked. Allow it in your browser's site settings to follow your live location.");
    } else if (geo.userAsked && !geo.last) {
      toast("Couldn't find your location yet. Still trying…");
    }
    syncLocateButton();
    loadFallback();
  }

  dom.locate.addEventListener("click", () => {
    if (geo.following) {
      stopFollowing();
      toast("Stopped following your location.");
    } else {
      startFollowing({ userAsked: true });
    }
  });

  /* ---------------------------------------------------------- search */
  const search = { results: [], active: -1, controller: null, timer: 0 };

  function closeSuggestions() {
    dom.suggestions.hidden = true;
    dom.input.setAttribute("aria-expanded", "false");
    dom.input.removeAttribute("aria-activedescendant");
    search.active = -1;
  }

  function showSuggestions(results, query) {
    search.results = results;
    search.active = -1;
    if (!results.length) {
      dom.suggestions.innerHTML = `<li class="suggestion suggestion--empty" role="option" aria-disabled="true">No places found for “${esc(query)}”</li>`;
    } else {
      dom.suggestions.innerHTML = results
        .map((r, i) => `<li class="suggestion" role="option" id="sugg-${i}" data-index="${i}" aria-selected="false">
            <span class="sugg-flag">${flag(r.country_code)}</span>
            <span><strong>${esc(r.name)}</strong><small>${esc(placeLine(r))}</small></span>
          </li>`)
        .join("");
    }
    dom.suggestions.hidden = false;
    dom.input.setAttribute("aria-expanded", "true");
  }

  function highlight(i) {
    const items = dom.suggestions.querySelectorAll(".suggestion[data-index]");
    if (!items.length) return;
    search.active = (i + items.length) % items.length;
    items.forEach((n, k) => n.setAttribute("aria-selected", String(k === search.active)));
    dom.input.setAttribute("aria-activedescendant", `sugg-${search.active}`);
    items[search.active].scrollIntoView({ block: "nearest" });
  }

  function choose(result) {
    closeSuggestions();
    stopFollowing(); // a chosen city replaces live tracking
    dom.input.value = "";
    dom.input.blur();
    loadPlace({
      name: result.name,
      admin1: result.admin1 || "",
      country: result.country || "",
      country_code: result.country_code || "",
      latitude: result.latitude,
      longitude: result.longitude,
    });
  }

  dom.input.addEventListener("input", () => {
    clearTimeout(search.timer);
    const q = dom.input.value.trim();
    if (q.length < 2) return closeSuggestions();
    search.timer = setTimeout(async () => {
      search.controller?.abort();
      search.controller = new AbortController();
      try {
        const results = await geocode(q, 6, search.controller.signal);
        if (dom.input.value.trim() === q) showSuggestions(results, q);
      } catch (err) {
        if (err.name !== "AbortError") closeSuggestions();
      }
    }, 220);
  });

  dom.input.addEventListener("keydown", (e) => {
    if (dom.suggestions.hidden) return;
    if (e.key === "ArrowDown") { e.preventDefault(); highlight(search.active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); highlight(search.active - 1); }
    else if (e.key === "Escape") closeSuggestions();
  });

  dom.suggestions.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the input
  dom.suggestions.addEventListener("click", (e) => {
    const li = e.target.closest(".suggestion[data-index]");
    if (li) choose(search.results[Number(li.dataset.index)]);
  });

  dom.input.addEventListener("blur", () => setTimeout(closeSuggestions, 120));

  dom.form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!dom.suggestions.hidden && search.active >= 0) return choose(search.results[search.active]);
    const q = dom.input.value.trim();
    if (!q) return toast("Type a city name to search.");
    clearTimeout(search.timer);
    search.controller?.abort();
    try {
      const [best] = await geocode(q, 1);
      if (best) choose(best);
      else toast(`No city found for “${q}”. Check the spelling and try again.`);
    } catch {
      toast("Search is unavailable right now. Please try again.");
    }
  });

  // Daily rows expand to show details
  dom.daily.addEventListener("click", (e) => {
    const row = e.target.closest(".day-row[aria-controls]");
    if (!row) return;
    const open = row.getAttribute("aria-expanded") === "true";
    row.setAttribute("aria-expanded", String(!open));
    $(row.getAttribute("aria-controls")).hidden = open;
  });

  // Top city cards
  dom.cities.addEventListener("click", (e) => {
    const btn = e.target.closest(".city");
    if (!btn) return;
    const city = TOP_CITIES.find((c) => c.name === btn.dataset.city);
    if (city) {
      choose(city);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  // Unit toggle
  function syncUnitButtons() {
    document.querySelectorAll("[data-units]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.units === state.units)));
  }
  document.querySelectorAll("[data-units]").forEach((b) =>
    b.addEventListener("click", () => {
      if (state.units === b.dataset.units) return;
      state.units = b.dataset.units;
      store.set("wl-units", state.units);
      syncUnitButtons();
      if (state.data) renderAll({ theme: false });
      else renderCities();
    })
  );

  // Keep data fresh
  function refreshIfStale() {
    if (state.place && !document.hidden && Date.now() - state.fetchedAt > REFRESH_MS) {
      loadPlace(state.place, { quiet: true });
      loadCities();
    }
  }
  setInterval(refreshIfStale, 60 * 1000);
  document.addEventListener("visibilitychange", refreshIfStale);
  window.addEventListener("online", refreshIfStale);

  /* ------------------------------------------------------------ boot */
  async function boot() {
    syncUnitButtons();
    renderSkeleton();
    renderCities();
    loadCities();

    // A shared link (?city=Paris) wins over live location.
    const fromUrl = new URLSearchParams(location.search).get("city");
    if (fromUrl) {
      try {
        const [best] = await geocode(fromUrl, 1);
        if (best) return choose(best);
      } catch { /* fall back below */ }
    }

    // Otherwise follow the visitor's live location.
    let permission = "prompt";
    try { permission = (await navigator.permissions.query({ name: "geolocation" })).state; } catch { /* unsupported */ }
    if (!("geolocation" in navigator) || permission === "denied") return loadFallback();

    dom.heroCond.textContent = "Finding your location…";
    startFollowing({ userAsked: false });
    // Don't leave the page empty while the visitor decides on the permission prompt.
    setTimeout(loadFallback, permission === "granted" ? 8000 : 5000);
  }

  boot();
})();
