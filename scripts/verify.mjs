import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  decodeRouteParam,
  encodeRouteParam,
  exportRouteToGeoJson,
  exportRouteToGpx,
  exportRouteToKml,
  parseImportedRouteText
} from '../src/formats.js';
import {
  KM_PER_NM,
  computeRouteBboxString,
  greatCircleSegments,
  initialBearingDeg,
  normalizeHeading,
  solveWindTriangle
} from '../src/geodesy.js';
import {
  STANDARD_GRAVITY,
  buildLevelCalibrationFrame,
  computeCockpitReadouts,
  createGpsVsiTracker,
  dotVec3,
  orientationUpVector
} from '../src/instruments.js';
import { IEM_ASOS_NETWORKS } from '../src/metar-networks.js';
import {
  computeCorridorMetricsNm,
  formatAgeCompact,
  parseMetarLine
} from '../src/metar.js';
import {
  collectCorridorTiles,
  resolveTileTemplateUrl
} from '../src/offline-tiles.js';
import {
  buildRouteSamplePoints,
  computeMagneticDeclination,
  extractHourlySurfaceForecast
} from '../src/wmm.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// 1. Verify standalone single-file HTML outputs have zero external JS or CSS dependencies
assert(!fs.existsSync(path.join(rootDir, 'flight.html')), 'legacy flight.html must not exist in project root');
for (const fileName of ['index.html', 'links.html']) {
  const fullPath = path.join(rootDir, fileName);
  assert(fs.existsSync(fullPath), `${fileName} must exist in project root`);
  const html = fs.readFileSync(fullPath, 'utf8');
  assert(!/<script[^>]+src=/i.test(html), `${fileName} must not contain external <script src=...>`);
  assert(!/<link[^>]+rel=['"]stylesheet['"]/i.test(html), `${fileName} must not contain external stylesheet links`);
  assert(/<meta\s+charset=['"]utf-8['"]/i.test(html), `${fileName} must declare UTF-8 charset`);
  if (fileName !== 'links.html') {
    assert(html.includes('id="lock_route_btn"'), `${fileName} must include lock_route_btn`);
    assert(html.includes('id="gmeter_btn"'), `${fileName} must include gmeter_btn`);
    assert(html.includes('id="instruments_panel"'), `${fileName} must include instruments_panel`);
    assert(html.includes('id="inst_level_btn"'), `${fileName} must include inst_level_btn`);
    assert(html.includes('id="wx_tab_taf"'), `${fileName} must include wx_tab_taf`);
    assert(html.includes('id="leg_count_badge"'), `${fileName} must include leg_count_badge`);
    assert(!html.includes('navlog_summary'), `${fileName} must not contain removed navlog_summary`);
    assert(!html.includes('id="copy_csv_btn"'), `${fileName} must not contain removed copy_csv_btn`);
  }
}

// 2. Verify heading wrap-around [0..359] & spherical initial bearing
assert.equal(normalizeHeading(-12), 348);
assert.equal(normalizeHeading(365), 5);
assert.equal(normalizeHeading(359.7), 0);
assert.equal(Math.round(initialBearingDeg([16.5, 51.0], [16.5, 52.0])), 0);
assert.equal(Math.round(initialBearingDeg([0, 0], [10, 0])), 90);

// 3. Verify aviation wind triangle
const crosswind = solveWindTriangle(0, 100 * KM_PER_NM, 270, 20 * KM_PER_NM, 5);
assert.equal(crosswind.impossible, false);
assert.equal(crosswind.trueHeadingDeg, 348);
assert.equal(crosswind.magneticHeadingDeg, 343);
assert.equal(Math.round(crosswind.groundSpeedKmh / KM_PER_NM), 98);

const headwind = solveWindTriangle(0, 100 * KM_PER_NM, 0, 20 * KM_PER_NM, 0);
assert.equal(Math.round(headwind.groundSpeedKmh / KM_PER_NM), 80);

const impossible = solveWindTriangle(90, 40, 90, 60, 0);
assert.equal(impossible.impossible, true);
assert.equal(impossible.groundSpeedKmh, 0);

// 4. Verify antimeridian splitting & bbox formatting
const segments = greatCircleSegments([175, 50], [-175, 50], 32);
assert.equal(segments.length, 2);

const bbox = computeRouteBboxString([[16.524, 51.832], [16.877, 52.421]], 45);
assert.match(bbox, /^-?\d+\.\d{3},-?\d+\.\d{3},-?\d+\.\d{3},-?\d+\.\d{3}$/);

// 5. Verify METAR parser & IEM ASOS network index
assert(IEM_ASOS_NETWORKS.length > 200);
assert(IEM_ASOS_NETWORKS.some(([id]) => id === 'PL__ASOS'));

const vfrObs = parseMetarLine('EPPO 291830Z 13010KT CAVOK M05/M08 Q1036');
assert.equal(vfrObs.icao, 'EPPO');
assert.equal(vfrObs.category, 'VFR');
assert.equal(vfrObs.windDirDeg, 130);
assert.equal(vfrObs.windSpdKts, 10);

const ifrObs = parseMetarLine('KJFK 291851Z 04015G24KT 1 1/2SM BR OVC006 04/03 A2992 RMK AO2');
assert.equal(ifrObs.category, 'IFR');
assert.equal(ifrObs.windGustKts, 24);

// 6. Verify Offline WMM2025 Magnetic Declination
const declLeszno = computeMagneticDeclination(16.524, 51.832, 0.3, new Date('2026-06-01T00:00:00Z'));
assert(declLeszno > 5 && declLeszno < 7, `Expected Poland decl ~6°E, got ${declLeszno}`);
const declJfk = computeMagneticDeclination(-73.778, 40.641, 0.3, new Date('2026-06-01T00:00:00Z'));
assert(declJfk < -11 && declJfk > -14, `Expected NYC decl ~-12.5°W, got ${declJfk}`);

// 7. Verify URL Route Permalinks & GeoJSON / GPX / KML Export
const sampleRoute = [
  [16.5238, 51.832],
  [16.8264, 52.4211]
];
const encoded = encodeRouteParam(sampleRoute);
const decoded = decodeRouteParam(encoded);
assert.equal(decoded.length, 2);
assert(Math.abs(decoded[0][0] - 16.5238) < 0.001);

const geojsonStr = exportRouteToGeoJson(sampleRoute, 'EPLS-EPPO');
const parsedGeo = parseImportedRouteText('test.geojson', geojsonStr);
assert.equal(parsedGeo.name, 'EPLS-EPPO');
assert.equal(parsedGeo.coordsLonLat.length, 2);

const gpxStr = exportRouteToGpx(sampleRoute, 'EPLS-EPPO');
assert(gpxStr.includes('<rtept lat="51.832000" lon="16.523800">'));
const kmlStr = exportRouteToKml(sampleRoute, 'EPLS-EPPO');
assert(kmlStr.includes('16.523800,51.832000,0'));

// 8. Verify Offline Corridor + Terminal Tile Collector, Age Formatter & Service Worker
const corridorTiles = collectCorridorTiles(sampleRoute, 6, 14);
assert(corridorTiles.length > 0 && corridorTiles.length <= 900);
assert(corridorTiles.some((t) => t.z === 12), 'Must include z=12 corridor tiles');
assert(corridorTiles.some((t) => t.z === 13), 'Must include z=13 airfield terminal tiles');
assert(corridorTiles.some((t) => t.z === 14), 'Must include z=14 runway/airfield detail tiles');
assert.equal(
  resolveTileTemplateUrl('https://{a-c}.tile.osm.org/{z}/{x}/{y}.png', 7, 70, 42),
  'https://b.tile.osm.org/7/70/42.png'
);

assert.equal(formatAgeCompact(Date.now() - 20_000), 'now');
assert.equal(formatAgeCompact(Date.now() - 15 * 60_000), '15m');
assert.equal(formatAgeCompact(Date.now() - 95 * 60_000), '1h 35m');

const swPath = path.join(rootDir, 'sw.js');
assert(fs.existsSync(swPath), 'sw.js must exist in project root');
const swCode = fs.readFileSync(swPath, 'utf8');
assert(swCode.includes('ignoreSearch: true'), 'sw.js must ignore ?route= query strings when matching offline HTML');
assert(swCode.includes('cachedShell'), 'sw.js must serve cachedShell immediately for zero-hang offline launch');

// 9. Verify True Route-Corridor METAR Distance & 48h Forecast Extraction
const diagRoute = [
  [16.0, 51.0],
  [19.0, 53.0]
];
const onTrackMid = computeCorridorMetricsNm(17.5, 52.02, diagRoute);
assert(onTrackMid.offTrackNm < 5, `Expected midpoint near route, got ${onTrackMid.offTrackNm} NM`);
assert(onTrackMid.alongNm > 60 && onTrackMid.alongNm < 120);

const offTrackCorner = computeCorridorMetricsNm(16.0, 53.0, diagRoute);
assert(offTrackCorner.offTrackNm > 65, `Expected bbox corner to be rejected (>45 NM), got ${offTrackCorner.offTrackNm} NM`);

const samplePts = buildRouteSamplePoints(diagRoute);
assert.equal(samplePts.length, 3, 'Long cross-country route must sample Departure, Midpoint, and Destination');

const nowHourIso = new Date().toISOString().slice(0, 13) + ':00';
const fcstRows = extractHourlySurfaceForecast({
  hourly: {
    time: [nowHourIso],
    visibility: [1200],
    cloud_cover_low: [95],
    cloud_cover: [100],
    weather_code: [45],
    wind_direction_10m: [240],
    wind_speed_10m: [14],
    wind_gusts_10m: [22],
    temperature_2m: [8],
    dew_point_2m: [7.5],
    pressure_msl: [1016]
  }
});
assert.equal(fcstRows.length, 1);
assert.equal(fcstRows[0].category, 'LIFR');
assert.equal(fcstRows[0].wxText, 'Fog');
assert.equal(fcstRows[0].qnhText, '1016');

// 10. Verify 3D Cockpit Instruments Math, 1-Click Level Calibration & GPS VSI
const upFlat = orientationUpVector(0, 0);
assert(Math.abs(upFlat[2] - 1) < 1e-6);
const upPortrait = orientationUpVector(90, 0);
assert(Math.abs(upPortrait[1] - 1) < 1e-6);

// Tilted kneeboard mount (beta = 38 deg, gamma = -6 deg) in landscape (90 deg)
const mountUp = orientationUpVector(38, -6);
const calFrame = buildLevelCalibrationFrame(mountUp, 90);
assert(Math.abs(dotVec3(calFrame.eRight, calFrame.eUp)) < 1e-9);
assert(Math.abs(dotVec3(calFrame.eFwd, calFrame.eUp)) < 1e-9);
assert(Math.abs(dotVec3(calFrame.eRight, calFrame.eFwd)) < 1e-9);

// Straight-and-level 1G readout right after 1-click Level calibration
const levelReadout = computeCockpitReadouts({
  frame: calFrame,
  accUpBody: mountUp.map((v) => v * STANDARD_GRAVITY),
  rotRateBodyDegPerSec: [0, 0, 0],
  worldUpBody: mountUp
});
assert(Math.abs(levelReadout.gLoad - 1.0) < 1e-3);
assert(Math.abs(levelReadout.pitchDeg) < 1e-3);
assert(Math.abs(levelReadout.bankDeg) < 1e-3);
assert(Math.abs(levelReadout.ballNorm) < 1e-3);

// Coordinated 60 deg right turn: 2.0G straight along aircraft eUp (ball centered!),
// world-up tilted 60 deg toward left wing (-sin60 eRight + cos60 eUp), +3 deg/s right turn
const sin60 = Math.sin(Math.PI / 3);
const cos60 = Math.cos(Math.PI / 3);
const worldUpInRightBank = [
  -sin60 * calFrame.eRight[0] + cos60 * calFrame.eUp[0],
  -sin60 * calFrame.eRight[1] + cos60 * calFrame.eUp[1],
  -sin60 * calFrame.eRight[2] + cos60 * calFrame.eUp[2]
];
const coordTurn = computeCockpitReadouts({
  frame: calFrame,
  accUpBody: calFrame.eUp.map((v) => v * 2.0 * STANDARD_GRAVITY),
  rotRateBodyDegPerSec: worldUpInRightBank.map((v) => -3.0 * v),
  worldUpBody: worldUpInRightBank
});
assert(Math.abs(coordTurn.gLoad - 2.0) < 1e-2);
assert(Math.abs(coordTurn.ballNorm) < 1e-3, 'Ball must stay centered in a coordinated 2G turn');
assert(Math.abs(coordTurn.bankDeg - 60) < 0.2);
assert(Math.abs(coordTurn.turnRateDegPerSec - 3.0) < 0.05);

// Uncoordinated stationary right slip (30 deg right bank, 0 turn rate): ball deflects right (> +0.5)
const sin30 = 0.5;
const cos30 = Math.cos(Math.PI / 6);
const slipUp = [
  -sin30 * calFrame.eRight[0] + cos30 * calFrame.eUp[0],
  -sin30 * calFrame.eRight[1] + cos30 * calFrame.eUp[1],
  -sin30 * calFrame.eRight[2] + cos30 * calFrame.eUp[2]
];
const rightSlip = computeCockpitReadouts({
  frame: calFrame,
  accUpBody: slipUp.map((v) => v * STANDARD_GRAVITY),
  rotRateBodyDegPerSec: [0, 0, 0],
  worldUpBody: slipUp
});
assert(rightSlip.ballNorm > 0.8, 'Right slip must deflect ball right (step on right rudder)');

const vsi = createGpsVsiTracker();
vsi.pushFix(500, 1000, 10);
vsi.pushFix(515, 4000, 10); // +5 m/s climb
const climbMps = vsi.pushFix(530, 7000, 10);
assert(climbMps > 4.5 && climbMps < 5.5, `Expected ~5 m/s climb, got ${climbMps}`);

// 11. Verify PWA Manifest & App Icons
const manifestPath = path.join(rootDir, 'manifest.webmanifest');
assert(fs.existsSync(manifestPath), 'manifest.webmanifest must exist in project root');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
assert.equal(manifest.display, 'standalone');
assert(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

for (const iconFile of ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) {
  const iconPath = path.join(rootDir, 'icons', iconFile);
  assert(fs.existsSync(iconPath), `icons/${iconFile} must exist in project root`);
  assert(fs.statSync(iconPath).size > 1000, `icons/${iconFile} must be a valid non-empty PNG`);
}

const builtIndexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
assert(
  /<link\s+rel=['"]manifest['"]\s+href=['"]\.\/manifest\.webmanifest['"]/i.test(builtIndexHtml),
  'index.html must preserve external ./manifest.webmanifest link for browser PWA installability'
);

console.log('✔ All standalone HTML, aviation math, WMM2025, format I/O, METAR, offline forecasts, 3D IMU calibration, and PWA checks passed.');
