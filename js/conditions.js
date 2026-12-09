/*
 * Weather conditions: turns a WMO weather code (what Open-Meteo returns)
 * into a label, an effect "kind" and an animated SVG icon.
 * https://open-meteo.com/en/docs#weather_variable_documentation
 */
(() => {
  "use strict";

  // code: [day label, night label, kind, intensity 1-3, icon family]
  const CODES = {
    0:  ["Sunny", "Clear", "clear", 1, "clear"],
    1:  ["Mostly sunny", "Mostly clear", "clear", 1, "partly"],
    2:  ["Partly cloudy", "Partly cloudy", "partly", 1, "partly"],
    3:  ["Overcast", "Overcast", "cloudy", 1, "overcast"],
    45: ["Fog", "Fog", "fog", 2, "fog"],
    48: ["Freezing fog", "Freezing fog", "fog", 3, "fog"],
    51: ["Light drizzle", "Light drizzle", "drizzle", 1, "drizzle"],
    53: ["Drizzle", "Drizzle", "drizzle", 2, "drizzle"],
    55: ["Heavy drizzle", "Heavy drizzle", "drizzle", 3, "drizzle"],
    56: ["Light freezing drizzle", "Light freezing drizzle", "freezing", 1, "sleet"],
    57: ["Freezing drizzle", "Freezing drizzle", "freezing", 2, "sleet"],
    61: ["Light rain", "Light rain", "rain", 1, "rain"],
    63: ["Rain", "Rain", "rain", 2, "rain"],
    65: ["Heavy rain", "Heavy rain", "rain", 3, "heavy-rain"],
    66: ["Light freezing rain", "Light freezing rain", "freezing", 1, "sleet"],
    67: ["Freezing rain", "Freezing rain", "freezing", 3, "sleet"],
    71: ["Light snow", "Light snow", "snow", 1, "snow"],
    73: ["Snow", "Snow", "snow", 2, "snow"],
    75: ["Heavy snow", "Heavy snow", "snow", 3, "snow"],
    77: ["Snow grains", "Snow grains", "snow", 1, "snow"],
    80: ["Light showers", "Light showers", "rain", 1, "showers"],
    81: ["Rain showers", "Rain showers", "rain", 2, "showers"],
    82: ["Violent showers", "Violent showers", "rain", 3, "heavy-rain"],
    85: ["Snow showers", "Snow showers", "snow", 1, "snow"],
    86: ["Heavy snow showers", "Heavy snow showers", "snow", 3, "snow"],
    95: ["Thunderstorm", "Thunderstorm", "storm", 2, "storm"],
    96: ["Thunderstorm with hail", "Thunderstorm with hail", "storm", 3, "storm"],
    99: ["Severe thunderstorm", "Severe thunderstorm", "storm", 3, "storm"],
  };

  function describe(code, isDay = true) {
    const row = CODES[code] || ["Unknown", "Unknown", "cloudy", 1, "overcast"];
    const [dayLabel, nightLabel, kind, intensity, family] = row;
    const day = Boolean(isDay);
    const timed = ["clear", "partly", "showers"].includes(family);
    return {
      code,
      label: day ? dayLabel : nightLabel,
      kind,
      intensity,
      icon: timed ? `${family}-${day ? "day" : "night"}` : family,
      wet: ["drizzle", "rain", "freezing", "snow", "storm"].includes(kind),
    };
  }

  /* ---------------------------------------------------------------- icons */
  const COLORS = {
    sun: "#FFC83D",
    moon: "#F3E7B8",
    cloud: "#F4F7FB",
    cloudBack: "#C9D3DF",
    cloudDark: "#8C99AA",
    drop: "#6CC4FF",
    flake: "#FFFFFF",
    bolt: "#FFD23F",
    fog: "#E3E8EE",
  };

  const CLOUD =
    "M19 46h27a9 9 0 0 0 .9-17.96a13 13 0 0 0-25.2-2.6A10 10 0 0 0 19 46z";

  const sun = (x, y, r) => {
    let rays = "";
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const x1 = x + Math.cos(a) * (r + 4), y1 = y + Math.sin(a) * (r + 4);
      const x2 = x + Math.cos(a) * (r + 9), y2 = y + Math.sin(a) * (r + 9);
      rays += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
    }
    return `<g class="i-sun"><g class="i-rays" stroke="${COLORS.sun}" stroke-width="3" stroke-linecap="round">${rays}</g><circle cx="${x}" cy="${y}" r="${r}" fill="${COLORS.sun}"/></g>`;
  };

  const moon = (x, y, r) => {
    const tx = (x + r * 0.5).toFixed(1);
    const ty = (y - r * 0.866).toFixed(1);
    const by = (y + r * 0.866).toFixed(1);
    return `<path class="i-moon" fill="${COLORS.moon}" d="M${tx} ${ty}A${r} ${r} 0 1 0 ${tx} ${by}A${r} ${r} 0 0 1 ${tx} ${ty}Z"/>`;
  };

  const stars = () =>
    `<g class="i-stars" fill="#fff"><circle cx="48" cy="14" r="1.6"/><circle cx="55" cy="26" r="1.1"/><circle cx="44" cy="28" r="0.9"/></g>`;

  const cloud = (tx, ty, s, color, cls = "i-cloud") =>
    `<path class="${cls}" fill="${color}" transform="translate(${tx} ${ty}) scale(${s})" d="${CLOUD}"/>`;

  const drops = (xs, len = 6) =>
    `<g class="i-drops" stroke="${COLORS.drop}" stroke-width="3" stroke-linecap="round">${xs
      .map((x, i) => `<line class="i-drop" style="animation-delay:${(i * 0.27).toFixed(2)}s" x1="${x}" y1="46" x2="${x - 2}" y2="${46 + len}"/>`)
      .join("")}</g>`;

  const flakes = (xs) =>
    `<g fill="${COLORS.flake}">${xs
      .map((x, i) => `<circle class="i-flake" style="animation-delay:${(i * 0.45).toFixed(2)}s" cx="${x}" cy="50" r="2.4"/>`)
      .join("")}</g>`;

  const bolt = () =>
    `<path class="i-bolt" fill="${COLORS.bolt}" d="M35 38l-9 13h7l-4 11 12-15h-7l5-9z"/>`;

  const fogLines = () =>
    `<g class="i-fog" stroke="${COLORS.fog}" stroke-width="3" stroke-linecap="round"><line x1="12" y1="50" x2="46" y2="50"/><line x1="20" y1="57" x2="54" y2="57"/></g>`;

  const ICONS = {
    "clear-day": () => sun(32, 32, 12),
    "clear-night": () => moon(30, 32, 15) + stars(),
    "partly-day": () => sun(24, 22, 9) + cloud(6, 8, 0.88, COLORS.cloud),
    "partly-night": () => moon(24, 22, 11) + cloud(6, 8, 0.88, COLORS.cloud),
    overcast: () => cloud(-5, -6, 0.8, COLORS.cloudBack, "i-cloud i-cloud--back") + cloud(4, 6, 0.9, COLORS.cloud),
    fog: () => cloud(0, -6, 0.95, COLORS.cloudBack) + fogLines(),
    drizzle: () => cloud(0, -8, 1, COLORS.cloud) + drops([25, 39], 4),
    rain: () => cloud(0, -8, 1, COLORS.cloud) + drops([22, 32, 42]),
    "heavy-rain": () => cloud(0, -8, 1, COLORS.cloudDark) + drops([18, 26, 34, 42, 50], 9),
    "showers-day": () => sun(22, 18, 8) + cloud(4, -2, 0.92, COLORS.cloud) + drops([26, 38]),
    "showers-night": () => moon(22, 18, 10) + cloud(4, -2, 0.92, COLORS.cloud) + drops([26, 38]),
    sleet: () => cloud(0, -8, 1, COLORS.cloudBack) + drops([22, 42]) + flakes([32]),
    snow: () => cloud(0, -8, 1, COLORS.cloud) + flakes([22, 32, 42]),
    storm: () => cloud(0, -10, 1, COLORS.cloudDark) + drops([20, 46]) + bolt(),
    sunrise: () =>
      `<path d="M12 46a20 20 0 0 1 40 0" fill="${COLORS.sun}"/><line x1="6" y1="48" x2="58" y2="48" stroke="#fff" stroke-width="3" stroke-linecap="round"/><path d="M32 6v14m-6-8l6-6 6 6" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
    sunset: () =>
      `<path d="M12 46a20 20 0 0 1 40 0" fill="#FF9F5A"/><line x1="6" y1="48" x2="58" y2="48" stroke="#fff" stroke-width="3" stroke-linecap="round"/><path d="M32 6v14m-6-6l6 6 6-6" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
  };

  function icon(key, label = "") {
    const draw = ICONS[key] || ICONS.overcast;
    const a11y = label ? `role="img" aria-label="${label}"` : `aria-hidden="true"`;
    return `<svg class="wx-icon" viewBox="0 0 64 64" ${a11y}>${draw()}</svg>`;
  }

  window.WeatherConditions = { describe, icon };
})();
