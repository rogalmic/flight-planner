# VFR Flight Planner — Modernization & Feature Roadmap

## Completed Modernization Milestones

- [x] **True Single-File HTML Build (`Vite + vite-plugin-singlefile` + `ol` `10.11.0`)** compiling modular `src/` into standalone root `flight.html` and `links.html` (works directly on GitHub Pages and `file:///`)
- [x] **Core Navigation & Bug Fixes** (`<meta charset="utf-8">`, fixed `FROM`/`TO` leg coordinates, spherical great-circle bearings & antimeridian wrapping, `000°–359°` heading normalization, unified `1.852 km/nm` speed math, retired NOAA ADDS URLs migrated to AWC Data API)
- [x] **Responsive Mobile, Touch & Ultrawide UI** (`100dvh`, safe-area insets, CSS `@layer`, collapsible mobile Options drawer & NavLog bottom sheet, guaranteed-visible bottom scale bar, right-side `3 + 3` SVG button stack, `@media print` kneeboard layout)
- [x] **Verified Open Map Catalog + `+ Aero` Overlay** (OpenStreetMap, OpenFlightMaps live AIRAC `z=7–12`, OpenTopoMap, Esri Imagery & Topo, CyclOSM, CARTO Voyager & Dark, US FAA VFR Sectional)
- [x] **Live METAR Map Layer** (Public Domain Iowa State Univ. IEM GeoJSON feed, Flight Category color dots `VFR/MVFR/IFR/LIFR`, hover/tap raw METAR card, 1-click Apply Wind, 10-minute auto-refresh with ≥5s animated spinner)
- [x] **Continuous GPS Tracking & Wake Lock** (`navigator.geolocation.watchPosition` + accuracy circle + heading indicator + `navigator.wakeLock`)
- [x] **Multi-Format Import / Export & Drag-and-Drop** (`.csv`, `.gpx`, `.kml`, `.geojson`)
- [x] **URL Route Permalinks & Native Share** (`?route=...` auto-sync + `navigator.share` / clipboard copy)
- [x] **Named Flight Plans** (save, rename, switch, and delete named routes with aircraft/wind settings)
- [x] **Offline Auto Magnetic Declination (`WMM2025`)** & **Optional Forecast Winds Aloft (`Open-Meteo`)**
- [x] **Cockpit Night Mode (`🌙` Map Tile Dimmer)**
- [x] **Browser IndexedDB Route Tile Caching & Local `{z}/{x}/{y}` Folder Picker**
- [x] **Modernized `links.html` Flight-Deck Launchpad** & **GitHub Actions CI/Release Workflow**

---

## Future Ideas (Optional Next Steps)

- **Single-File `.pmtiles` Archive Reader:** Load regional offline vector/raster charts from a single `.pmtiles` file via `File.slice()` / HTTP Range requests.
- **Offline Airfield / Waypoint Gazetteer Search:** Optional lightweight ICAO aerodrome & VFR reporting-point search box (e.g., type `EPLS EPPO` to plot waypoints by identifier).
- **Fuel & Endurance Summary:** Optional fuel burn rate (`L/h` or `gal/h`) + VFR reserve calculation in the Navigation Log footer.
- **Route Elevation / Terrain Clearance Profile:** Optional terrain elevation profile chart along the great-circle path.
