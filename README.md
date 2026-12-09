# 🌦️ Weather Lens

A responsive weather website that shows live weather for any city in the world.
Its background changes with the weather and time of day, with animated rain, snow, lightning, clouds, fog and stars.

## 🌐 Live Demo

https://weather-lens-one.vercel.app/

## 🚀 Features

- 🔍 **Search any city in the world.** Suggestions appear as you type and work with the arrow keys and Enter. You can type `Paris, FR` to narrow a search.
- 📍 **Live location:** when you open the site it asks for your location and follows it, updating the weather if you move more than 2 km. The **Live** button turns this on and off, and searching for a city turns it off. A link like `?city=Paris` opens that city instead.
- 🖱️ **Weather you can touch:** your cursor (or finger) is an umbrella that rain splashes off. It also pushes snow aside, joins nearby stars into constellations at night and stirs up dust in the sunlight. In a storm, clicking the sky calls down lightning.
- 📈 **Hourly temperature curve** across the next 24 hours.
- 🌡️ **Current conditions** show the city's own local time (with a live clock), a day or night label, high and low, feels-like temperature and a short summary ("Rain likely around 4 PM").
- ⏱️ **Next 24 hours** shows hourly temperature, conditions and chance of rain, with sunrise and sunset marked.
- 📅 **10-day forecast** shows temperature range bars. Tap a day for feels-like, precipitation, wind, gusts, UV, sunrise and sunset.
- 📊 **Detail tiles:** feels like, humidity and dew point, wind with a compass, UV index, air quality (US AQI and PM2.5), chance of rain, pressure trend, visibility, cloud cover, sunrise and sunset with the sun's position, and moon phase.
- 🌈 **Dynamic sky:** 16 backgrounds, covering clear, partly cloudy, cloudy, rain, storm, snow and fog by day and by night, plus dawn and dusk.
- ✨ **Weather effects:** rain that slants with the real wind, snow, lightning flashes, drifting clouds, fog, twinkling stars and shooting stars.
- 🌡️ **°C / °F** switch, which the site remembers along with your last city.
- ♿ Keyboard and screen-reader friendly. Animations turn off when the system asks for reduced motion.

## 🔑 No API key needed

All data comes from [Open-Meteo](https://open-meteo.com/), which is free and needs no key. Nothing secret is in the code.
A key in a static website can never truly be hidden, because the browser downloads every file.

| Data | Endpoint |
|---|---|
| Current, hourly and 10-day forecast | `api.open-meteo.com/v1/forecast` |
| Air quality | `air-quality-api.open-meteo.com/v1/air-quality` |
| City search | `geocoding-api.open-meteo.com/v1/search` |
| "Use my location" place name | BigDataCloud reverse geocoding (Nominatim as a fallback) |

## 🛠️ Tech Stack

Plain HTML, CSS and JavaScript, with no build step and no dependencies.

```
index.html          page structure
css/style.css       design, sky themes, responsive layout
js/conditions.js    weather codes → labels and animated SVG icons
js/effects.js       background sky, clouds and canvas effects
js/app.js           data fetching, search and rendering
```

## ▶️ Run it

Open `index.html` in a browser, or serve the folder with any static server (for example VS Code Live Server).
"Use my location" needs `https://` or `localhost`.

Weather data by Open-Meteo.com, licensed CC BY 4.0.
