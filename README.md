# VFR Flight Planner

![Flight planner](./img/flight_planner.png "Flight planner")

Click below to try online:

[------------------>    **TRY ONLINE**    <------------------](https://vfr-planner.pages.dev/?z=8&lon=16.5238&lat=51.8320)

## Highlights

* **True Single-File HTML Deliverable:** Compiles into a **100% standalone single HTML file** (`index.html`) in the repository root and `./dist/` (all CSS, SVG icons, navigation & geomagnetic math, and tree-shaken OpenLayers inlined — zero external runtime files required). Works directly on **Cloudflare Pages**, **GitHub Pages**, **local `file:///`**, or copied onto any phone/tablet/USB stick.
* **Responsive Across All Screens:** Ergonomic interface across mobile phones (`320px+` touch drawers & bottom sheet), cockpit tablets, and `4K`/ultrawide monitors, with an always-visible bottom distance scale and a dedicated `Ctrl+P` kneeboard print layout.
* **Great-Circle, Wind Triangle & WMM2025 Navigation:**
  * Spherical great-circle route geometry & initial true track bearing (with `±180°` antimeridian wrapping)
  * **Offline Auto Magnetic Declination (`WMM2025`):** Automatically computes magnetic variation for your route midpoint completely offline (`Decl → Auto`), with full manual override (`-30° W` to `+30° E`)
  * Wind correction angle (`WCA`), True Heading (`000°–359°`), Magnetic Heading, Ground Speed, and leg/total ETE
  * Dual-unit speed inputs (`kts` & `km/h` shown side-by-side) and switchable output units (`km · km/h` or `nm · kts`)
* **Multi-Format Import, Export, Permalinks & Named Plans:**
  * **Export** routes to **CSV (`.csv`)**, **GPX (`.gpx`)**, **Google Earth KML (`.kml`)**, and **GeoJSON (`.geojson`)** for SkyDemon, ForeFlight, Garmin Pilot, Little Navmap, and spreadsheets
  * **Import** `.gpx`, `.kml`, or `.geojson` routes via file picker or **drag-and-drop directly onto the map**
  * **Share Permalinks:** Route waypoints and flight settings sync into the URL (`?route=...`) for bookmarking or 1-tap sharing via `Share`
  * **Named Flight Plans:** Save, rename (`✎`), switch, and delete multiple named routes in local storage
* **Live Weather & Situational Awareness:**
  * **Live METAR Map Overlay (`⛅ METARs`):** Plots color-coded Flight Category dots (**VFR**, **MVFR**, **IFR**, **LIFR**) from Iowa State University's Public Domain IEM feed, auto-updating every **10 minutes**. Hover or tap any station to inspect the raw METAR and apply its wind in 1 click
  * **Forecast Winds Aloft (`☁` in Wind):** Optional 1-click query (Open-Meteo, CORS-enabled, no API key) showing winds at Surface, `~2,500 ft (925 hPa)`, `~5,000 ft (850 hPa)`, and `~10,000 ft (700 hPa)`
  * **In-App & Offline Route Briefings (`METAR` / `TAF`):** Displays 45 NM corridor METARs (ordered Departure → Destination) and 24h hourly route weather forecasts (visibility, clouds, QNH, temp/dewpoint, winds) offline or online, with 1-click link to official AviationWeather.gov text
  * **Live Airplane GPS, Discreet Instruments & Cockpit Night Mode:** Directional airplane GPS moving map + Wake Lock, expandable **Backup Flight Instruments** strip (Gyro Turn Rate, Slip/Skid Ball, Attitude with **1-Click Level Calibration**, G-Meter + audible G-tone, GPS Alt & VSI), **Route Lock**, and **`🌙`** map dimmer
* **Installable Cockpit PWA & Offline Flight Support (No API Keys Required):**
  * **Installable PWA:** Install directly to iOS/Android Home Screen (`Add to Home Screen` or `Offline → 📲 Install App`) for full-screen standalone cockpit view, instant Service Worker offline shell (`sw.js`), and persistent storage protection
  * **Open Map Sources:** **OpenStreetMap**, **OpenFlightMaps VFR — Europe (Live AIRAC, `z=7–12`)**, **`+ Aero` Airspace Overlay**, **OpenTopoMap**, **Esri World Imagery**, **Esri World Topographic**, **CyclOSM**, **CARTO Voyager**, **CARTO Dark Matter**, and **FAA VFR Sectional (US, `z=8–12`)**
  * **3 Offline Modes:** 1-click **Offline Pre-Flight Pack** (`Offline → Prepare Route for Offline` caches `z6–14` corridor + airfield tiles including `+ Aero` airspace, 45 NM corridor METARs, and multi-point 48h route forecasts), **Local `{z}/{x}/{y}` Folder Picker**, and classic `./tiles/{z}/{x}/{y}.png` alongside `index.html`

## Reference

### URL Search Parameters

* `route` — semicolon-separated `lat,lon` waypoints, e.g. `?route=51.8320,16.5238;52.4211,16.8264`
* `tas` — True Air Speed in knots (e.g. `100`)
* `wdir` / `wspd` — meteorological wind direction (`0–350` degrees FROM) and speed in knots
* `decl` — magnetic declination (`auto` for WMM2025, or `-30` to `30`)
* `log_units` — Navigation Log & CSV output units: `metric` (`km`, `km/h`) or `nautical` (`nm`, `kts`)
* `remote_tile_url` — custom remote XYZ tile URL(s) (`https://site.org/{z}/{x}/{y}.png`); repeatable
* `local_tile_url` — local tile source URL(s), automatically preferred when opening `index.html` via `file:///` (defaults to `./tiles/{z}/{x}/{y}.png`)
* `z`, `lon`, `lat` — initial `EPSG:3857` zoom level (`5`), center longitude (`16.5238`), and center latitude (`51.8320`)

## Sample Direct Links

* [OpenStreetMap (Metric, Europe)](https://vfr-planner.pages.dev/?log_units=metric&z=7&lon=16.5238&lat=51.8320)
* [Sample Shared Route: EPLS Leszno → EPPO Poznań (OpenFlightMaps VFR)](https://vfr-planner.pages.dev/?z=9&lon=16.68&lat=52.12&route=51.8320,16.5238;52.4211,16.8264&tas=95&decl=auto&remote_tile_url=https%3A%2F%2Fnwy-tiles-api.prod.newaydata.com%2Ftiles%2F%7Bz%7D%2F%7Bx%7D%2F%7By%7D.jpg%3Fpath%3Dlatest%2Fbase%2Flatest)
* [OpenTopoMap — Terrain & Contours](https://vfr-planner.pages.dev/?z=8&lon=16.5238&lat=51.8320&remote_tile_url=https%3A%2F%2Ftile.opentopomap.org%2F%7Bz%7D%2F%7Bx%7D%2F%7By%7D.png)
* [Esri World Imagery — Satellite](https://vfr-planner.pages.dev/?z=12&lon=16.5238&lat=51.8320&remote_tile_url=https%3A%2F%2Fserver.arcgisonline.com%2FArcGIS%2Frest%2Fservices%2FWorld_Imagery%2FMapServer%2Ftile%2F%7Bz%7D%2F%7By%7D%2F%7Bx%7D)
* [CyclOSM — High-Contrast Landmarks](https://vfr-planner.pages.dev/?z=9&lon=16.5238&lat=51.8320&remote_tile_url=https%3A%2F%2F%7Ba-c%7D.tile-cyclosm.openstreetmap.fr%2Fcyclosm%2F%7Bz%7D%2F%7Bx%7D%2F%7By%7D.png)
* [FAA VFR Sectional — USA (Nautical Units)](https://vfr-planner.pages.dev/?log_units=nautical&z=9&lon=-97.479&lat=39.408&remote_tile_url=https%3A%2F%2Ftiles.arcgis.com%2Ftiles%2FssFJjBXIUyZDrSYZ%2Farcgis%2Frest%2Fservices%2FVFR_Sectional%2FMapServer%2Ftile%2F%7Bz%7D%2F%7By%7D%2F%7Bx%7D)

## Development & Building

Modular source files live in `./src/` (`index.html`, `main.js`, `instruments.js`, `geodesy.js`, `wmm.js`, `formats.js`, `maps.js`, `metar.js`, `offline-tiles.js`, `styles.css`) and compile into standalone single-file `index.html` in the repository root via **Vite + `vite-plugin-singlefile`**.

```shell
npm install
npm run dev     # Start local dev server with HMR
npm run build   # Build standalone single-file HTML in repo root
npm test        # Run verification suite
```

Because `npm run build` outputs standalone `index.html` to `./dist/` and the repository root, pushing to `master` deploys straight to **Cloudflare Pages** and **GitHub Pages**.

## Disclaimer & Third-Party Licenses

* **Aviation Safety Disclaimer:** This software and all displayed map/weather layers are provided **"AS IS"**, without warranty of any kind, strictly for pre-flight situational awareness and educational cross-checking. It is **not** certified for primary aviation navigation—pilots must always verify official state Aeronautical Information Publications (AIP), current NOTAMs, and authorized meteorological briefings.
* **Bundled Software:** Bundles [OpenLayers (`ol`)](https://openlayers.org/) under the permissive **BSD-2-Clause License** and NOAA/NCEI **WMM2025** Public Domain geomagnetic coefficients.
* **External Map & Weather Data:** No third-party map tiles or proprietary datasets are stored in this repository. Client-side map and weather layers fetch directly from public open-data providers with on-map attribution: OpenStreetMap contributors (ODbL), OpenFlightMaps Association (OFMA General Users' License), OpenTopoMap (CC-BY-SA), FAA AeroNav (US Public Domain), NOAA Aviation Weather Center (US Public Domain), Iowa Environmental Mesonet / Iowa State University (Public Domain), Open-Meteo (CC-BY 4.0), CARTO (non-commercial basemap terms), and Esri. Avoid automated high-zoom bulk scraping of community OSM tile servers.
