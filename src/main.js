import Feature from 'ol/Feature.js';
import Map from 'ol/Map.js';
import { unByKey } from 'ol/Observable.js';
import Overlay from 'ol/Overlay.js';
import View from 'ol/View.js';
import ScaleLine from 'ol/control/ScaleLine.js';
import { defaults as defaultControls } from 'ol/control/defaults.js';
import { altKeyOnly, noModifierKeys } from 'ol/events/condition.js';
import LineString from 'ol/geom/LineString.js';
import MultiLineString from 'ol/geom/MultiLineString.js';
import Point from 'ol/geom/Point.js';
import { circular as circularPolygon } from 'ol/geom/Polygon.js';
import Draw from 'ol/interaction/Draw.js';
import Modify from 'ol/interaction/Modify.js';
import VectorLayer from 'ol/layer/Vector.js';
import { fromLonLat, toLonLat } from 'ol/proj.js';
import VectorSource from 'ol/source/Vector.js';
import { getLength } from 'ol/sphere.js';
import CircleStyle from 'ol/style/Circle.js';
import Fill from 'ol/style/Fill.js';
import RegularShape from 'ol/style/RegularShape.js';
import Stroke from 'ol/style/Stroke.js';
import Style from 'ol/style/Style.js';
import Text from 'ol/style/Text.js';

import {
  buildShareableUrl,
  decodeRouteParam,
  encodeRouteParam,
  exportRouteToGeoJson,
  exportRouteToGpx,
  exportRouteToKml,
  loadNamedPlans,
  parseImportedRouteText,
  sanitizeFilename,
  saveNamedPlans,
  triggerFileDownload
} from './formats.js';
import {
  KM_PER_NM,
  computeRouteBboxString,
  formatCoordHuman,
  formatCoordPair,
  formatDeg,
  greatCircleSegments,
  initialBearingDeg,
  solveWindTriangle
} from './geodesy.js';
import {
  BUILTIN_MAPS,
  OFM_AERO_URL,
  createMapLayerController,
  resolveMapCatalog
} from './maps.js';
import { createMetarMapController, formatAgeCompact } from './metar.js';
import {
  cacheRouteCorridorTiles,
  clearCachedTiles,
  countCachedTiles,
  indexPickedTileFiles
} from './offline-tiles.js';
import { computeMagneticDeclination, fetchAloftWinds } from './wmm.js';

const STORAGE_PREFS_KEY = 'vfr_planner_prefs_v1';
const STORAGE_ICAO_KEY = 'icaoCode';

const isFileProtocol = window.location.protocol === 'file:';
const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const searchParams = new URLSearchParams(window.location.search);

const initialLon = Number.parseFloat(searchParams.get('lon') ?? '16.5238');
const initialLat = Number.parseFloat(searchParams.get('lat') ?? '51.8320');
const initialZoom = Number.parseFloat(searchParams.get('z') ?? '5');
const urlUnits = searchParams.get('log_units');
const urlRouteCoords = decodeRouteParam(searchParams.get('route'));
const urlTas = Number.parseFloat(searchParams.get('tas') ?? '');
const urlWindDir = Number.parseFloat(searchParams.get('wdir') ?? '');
const urlWindSpd = Number.parseFloat(searchParams.get('wspd') ?? '');
const urlDecl = searchParams.get('decl');

// DOM References
const el = {
  map: document.getElementById('map'),
  dropOverlay: document.getElementById('drop_overlay'),
  brandSummary: document.getElementById('brand_summary'),
  routeBadge: document.getElementById('route_badge'),
  legCountBadge: document.getElementById('leg_count_badge'),
  legCountVal: document.getElementById('leg_count_val'),
  logChevron: document.getElementById('log_chevron'),
  mobileParamsBtn: document.getElementById('mobile_params_btn'),
  controlsDrawer: document.getElementById('controls_drawer'),
  aircraftSpeed: document.getElementById('aircraft_speed'),
  windDirection: document.getElementById('wind_direction'),
  windSpeed: document.getElementById('wind_speed'),
  aloftWindBtn: document.getElementById('aloft_wind_btn'),
  magneticDeclination: document.getElementById('magnetic_declination'),
  logUnits: document.getElementById('log_units'),
  tileSource: document.getElementById('tile_source'),
  aeroToggle: document.getElementById('aero_toggle'),
  metarMapToggle: document.getElementById('metar_map_toggle'),
  nightToggle: document.getElementById('night_toggle'),
  metarLegend: document.getElementById('metar_legend'),
  metarStatusBadge: document.getElementById('metar_status_badge'),
  metarRefreshBtn: document.getElementById('metar_refresh_btn'),
  historySelect: document.getElementById('history'),
  renamePlanBtn: document.getElementById('rename_plan_btn'),
  pathWeather: document.getElementById('path_weather'),
  pathForecast: document.getElementById('path_forecast'),
  ioBtn: document.getElementById('io_btn'),
  shareBtn: document.getElementById('share_btn'),
  offlineBtn: document.getElementById('offline_btn'),
  trackAdsb: document.getElementById('track_adsb'),
  helpBtn: document.getElementById('help'),
  chartZoomHint: document.getElementById('chart_zoom_hint'),
  chartZoomHintText: document.getElementById('chart_zoom_hint_text'),
  chartZoomBtn: document.getElementById('chart_zoom_btn'),
  zoomInBtn: document.getElementById('zoom_in_btn'),
  zoomOutBtn: document.getElementById('zoom_out_btn'),
  locateBtn: document.getElementById('locate_btn'),
  lockRouteBtn: document.getElementById('lock_route_btn'),
  fitRouteBtn: document.getElementById('fit_route_btn'),
  reverseRouteBtn: document.getElementById('reverse_route_btn'),
  clearRouteBtn: document.getElementById('clear_route_btn'),
  drawToolbar: document.getElementById('draw_toolbar'),
  undoPointBtn: document.getElementById('undo_point_btn'),
  finishDrawBtn: document.getElementById('finish_draw_btn'),
  cancelDrawBtn: document.getElementById('cancel_draw_btn'),
  navlogPanel: document.getElementById('navlog_panel'),
  navlogTitle: document.getElementById('navlog_title'),
  copyCsvBtn: document.getElementById('copy_csv_btn'),
  saveCsvPanelBtn: document.getElementById('save_csv_panel_btn'),
  saveGpxPanelBtn: document.getElementById('save_gpx_panel_btn'),
  expandSheetBtn: document.getElementById('expand_sheet_btn'),
  closeLogBtn: document.getElementById('close_log_btn'),
  windWarning: document.getElementById('wind_warning'),
  thDist: document.getElementById('th_dist'),
  thSpeed: document.getElementById('th_speed'),
  navlogTbody: document.getElementById('navlog_tbody'),
  navlogTfoot: document.getElementById('navlog_tfoot'),
  ioDialog: document.getElementById('io_dialog'),
  exportCsvBtn: document.getElementById('export_csv_btn'),
  exportGpxBtn: document.getElementById('export_gpx_btn'),
  exportKmlBtn: document.getElementById('export_kml_btn'),
  exportGeojsonBtn: document.getElementById('export_geojson_btn'),
  importFileInput: document.getElementById('import_file_input'),
  triggerImportBtn: document.getElementById('trigger_import_btn'),
  importStatus: document.getElementById('import_status'),
  planDialog: document.getElementById('plan_dialog'),
  planForm: document.getElementById('plan_form'),
  planNameInput: document.getElementById('plan_name_input'),
  deletePlanBtn: document.getElementById('delete_plan_btn'),
  windDialog: document.getElementById('wind_dialog'),
  windDialogDesc: document.getElementById('wind_dialog_desc'),
  windLevelsList: document.getElementById('wind_levels_list'),
  offlineDialog: document.getElementById('offline_dialog'),
  cacheCorridorBtn: document.getElementById('cache_corridor_btn'),
  installPwaBtn: document.getElementById('install_pwa_btn'),
  clearTileCacheBtn: document.getElementById('clear_tile_cache_btn'),
  offlineCacheStatus: document.getElementById('offline_cache_status'),
  pwaStatusNote: document.getElementById('pwa_status_note'),
  localFolderInput: document.getElementById('local_folder_input'),
  pickFolderBtn: document.getElementById('pick_folder_btn'),
  folderStatus: document.getElementById('folder_status'),
  offlineWxDialog: document.getElementById('offline_wx_dialog'),
  offlineWxBanner: document.getElementById('offline_wx_banner'),
  offlineWxList: document.getElementById('offline_wx_list'),
  adsbDialog: document.getElementById('adsb_dialog'),
  adsbForm: document.getElementById('adsb_form'),
  icaoInput: document.getElementById('icao_input'),
  helpDialog: document.getElementById('help_dialog')
};

let savedPlans = loadNamedPlans();
let activePlanIndex = savedPlans.length > 0 ? 0 : -1;
let currentGeometry = null;
let currentCsvText = '';
let isDrawing = false;
let isRouteLocked = false;
let uniqueVertexCount = 0;
let geomChangeKey = null;

// --- Preferences Helpers ---

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_PREFS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function savePrefs() {
  try {
    localStorage.setItem(
      STORAGE_PREFS_KEY,
      JSON.stringify({
        tasIndex: el.aircraftSpeed.selectedIndex,
        windDirIndex: el.windDirection.selectedIndex,
        windSpdIndex: el.windSpeed.selectedIndex,
        declValue: el.magneticDeclination.value,
        units: el.logUnits.value,
        aeroOverlay: el.aeroToggle.getAttribute('aria-pressed') === 'true',
        metarOverlay: el.metarMapToggle.getAttribute('aria-pressed') === 'true',
        nightMap: el.nightToggle.getAttribute('aria-pressed') === 'true'
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

function getCurrentSettingsSnapshot() {
  return {
    tasKts: Math.round((Number.parseFloat(el.aircraftSpeed.value) || 0) / KM_PER_NM),
    windDir: Number.parseInt(el.windDirection.value, 10) || 0,
    windSpdKts: Math.round((Number.parseFloat(el.windSpeed.value) || 0) / KM_PER_NM),
    declValue: el.magneticDeclination.value,
    units: el.logUnits.value
  };
}

function applySettingsSnapshot(snap) {
  if (!snap) return;
  if (Number.isFinite(snap.tasKts)) {
    const idx = Math.min(60, Math.max(0, Math.round(snap.tasKts / 5)));
    if (el.aircraftSpeed.options[idx]) el.aircraftSpeed.selectedIndex = idx;
  }
  if (Number.isFinite(snap.windDir)) {
    const idx = ((Math.round(snap.windDir / 10) % 36) + 36) % 36;
    if (el.windDirection.options[idx]) el.windDirection.selectedIndex = idx;
  }
  if (Number.isFinite(snap.windSpdKts)) {
    const idx = Math.min(60, Math.max(0, Math.round(snap.windSpdKts)));
    if (el.windSpeed.options[idx]) el.windSpeed.selectedIndex = idx;
  }
  if (snap.declValue !== undefined && snap.declValue !== null) {
    const opt = [...el.magneticDeclination.options].find(
      (o) => o.value === String(snap.declValue)
    );
    if (opt) el.magneticDeclination.value = String(snap.declValue);
  }
  if (snap.units === 'metric' || snap.units === 'nautical') {
    el.logUnits.value = snap.units;
  }
}

// --- Great Circle Geometry & Styling ---

function dedupConsecutiveCoords(coords) {
  const out = [];
  for (const c of coords) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(c[0] - prev[0], c[1] - prev[1]) > 0.5) {
      out.push(c);
    }
  }
  return out;
}

function buildFeatureFromLonLatCoords(coordsLonLat) {
  const coords3857 = coordsLonLat.map((pt) => fromLonLat(pt));
  return new Feature(new LineString(coords3857));
}

function getActiveLonLatVertices() {
  if (!currentGeometry) return [];
  return dedupConsecutiveCoords(currentGeometry.getCoordinates()).map((c) =>
    toLonLat(c)
  );
}

function getReferenceMidpointLonLat() {
  const verts = getActiveLonLatVertices();
  if (verts.length >= 2) {
    const midIdx = Math.floor((verts.length - 1) / 2);
    const segs = greatCircleSegments(verts[midIdx], verts[midIdx + 1], 3);
    const flat = segs.flat();
    return flat[Math.floor(flat.length / 2)] || verts[0];
  }
  if (verts.length === 1) return verts[0];
  return toLonLat(map.getView().getCenter() || fromLonLat([16.5238, 51.832]));
}

function buildGreatCircleGeometry(lineGeom, viewProjection) {
  const lonLatCoords = lineGeom
    .clone()
    .transform(viewProjection, 'EPSG:4326')
    .getCoordinates();
  if (!Array.isArray(lonLatCoords) || lonLatCoords.length < 2) {
    return lineGeom;
  }

  const multiCoords = [];
  for (let i = 0; i < lonLatCoords.length - 1; i++) {
    const segs = greatCircleSegments(lonLatCoords[i], lonLatCoords[i + 1], 96);
    for (const seg of segs) multiCoords.push(seg);
  }

  const multiLine = new MultiLineString(multiCoords);
  multiLine.transform('EPSG:4326', viewProjection);
  return multiLine;
}

const routeCasingStroke = new Stroke({
  color: 'rgba(255, 255, 255, 0.92)',
  width: 7
});

const routeCoreStroke = new Stroke({
  color: '#c026d3',
  width: 3.5
});

function routeStyleFunction(feature) {
  const geom = feature.getGeometry();
  if (!geom || geom.getType() !== 'LineString') return [];

  const projection = map.getView().getProjection();
  const gcGeom = buildGreatCircleGeometry(geom, projection);
  const coords = dedupConsecutiveCoords(geom.getCoordinates());

  const styles = [
    new Style({ geometry: gcGeom, stroke: routeCasingStroke }),
    new Style({ geometry: gcGeom, stroke: routeCoreStroke })
  ];

  coords.forEach((coord, idx) => {
    const isStart = idx === 0;
    const isEnd = idx === coords.length - 1 && coords.length > 1;
    const fillColor = isStart ? '#10b981' : isEnd ? '#f59e0b' : '#c026d3';

    styles.push(
      new Style({
        geometry: new Point(coord),
        image: new CircleStyle({
          radius: 9,
          fill: new Fill({ color: fillColor }),
          stroke: new Stroke({ color: '#ffffff', width: 2 })
        }),
        text: new Text({
          text: String(idx + 1),
          font: '700 10px sans-serif',
          fill: new Fill({ color: isEnd ? '#1e1b4b' : '#ffffff' }),
          offsetY: 0.5
        })
      })
    );
  });

  return styles;
}

const activeDrawStyle = (feature) => {
  const geom = feature.getGeometry();
  if (!geom) return [];
  if (geom.getType() === 'Point') {
    return [
      new Style({
        image: new CircleStyle({
          radius: 7,
          fill: new Fill({ color: '#d946ef' }),
          stroke: new Stroke({ color: '#ffffff', width: 2 })
        })
      })
    ];
  }
  if (geom.getType() === 'LineString') {
    const styles = [];
    const uniqueCoords = dedupConsecutiveCoords(geom.getCoordinates());

    if (uniqueCoords.length >= 2) {
      const gc = buildGreatCircleGeometry(geom, map.getView().getProjection());
      styles.push(
        new Style({
          geometry: gc,
          stroke: new Stroke({ color: 'rgba(255,255,255,0.85)', width: 5.5 })
        }),
        new Style({
          geometry: gc,
          stroke: new Stroke({
            color: '#d946ef',
            width: 3,
            lineDash: [10, 8]
          })
        })
      );
    }

    uniqueCoords.forEach((coord, idx) => {
      const isStart = idx === 0;
      styles.push(
        new Style({
          geometry: new Point(coord),
          image: new CircleStyle({
            radius: 9,
            fill: new Fill({ color: isStart ? '#10b981' : '#d946ef' }),
            stroke: new Stroke({ color: '#ffffff', width: 2 })
          }),
          text: new Text({
            text: String(idx + 1),
            font: '700 10px sans-serif',
            fill: new Fill({ color: '#ffffff' }),
            offsetY: 0.5
          })
        })
      );
    });

    return styles;
  }
  return [];
};

// --- Map Setup ---

const mapController = createMapLayerController();
const { catalog: mapCatalog, initialMapId } = resolveMapCatalog(
  searchParams,
  isFileProtocol
);

const routeSource = new VectorSource();
const routeLayer = new VectorLayer({
  source: routeSource,
  style: routeStyleFunction
});

const highlightSource = new VectorSource();
const highlightLayer = new VectorLayer({
  source: highlightSource,
  style: (feature) => {
    const gc = buildGreatCircleGeometry(
      feature.getGeometry(),
      map.getView().getProjection()
    );
    return [
      new Style({
        geometry: gc,
        stroke: new Stroke({ color: '#38bdf8', width: 6 })
      })
    ];
  }
});

// Live GPS Position & Accuracy Layer
const gpsSource = new VectorSource();
const gpsAccuracyFeature = new Feature();
const gpsPositionFeature = new Feature();
const gpsLayer = new VectorLayer({
  source: gpsSource,
  style: (feature) => {
    if (feature === gpsAccuracyFeature) {
      return new Style({
        fill: new Fill({ color: 'rgba(56, 189, 248, 0.14)' }),
        stroke: new Stroke({ color: 'rgba(56, 189, 248, 0.45)', width: 1.5 })
      });
    }

    const isStale = Boolean(feature.get('stale'));
    const fillColor = isStale ? '#f59e0b' : '#0ea5e9';
    const heading = feature.get('heading');
    const telemetry = feature.get('telemetry') || '';

    const textStyle = telemetry
      ? new Text({
          text: telemetry,
          offsetY: 18,
          font: '700 11px ui-monospace, SFMono-Regular, Consolas, monospace',
          fill: new Fill({ color: '#38bdf8' }),
          stroke: new Stroke({ color: 'rgba(15, 23, 42, 0.94)', width: 3.5 })
        })
      : undefined;

    if (Number.isFinite(heading)) {
      return new Style({
        image: new RegularShape({
          points: 3,
          radius: 11,
          rotation: (heading * Math.PI) / 180,
          rotateWithView: true,
          fill: new Fill({ color: fillColor }),
          stroke: new Stroke({ color: '#ffffff', width: 2.2 })
        }),
        text: textStyle
      });
    }

    return new Style({
      image: new CircleStyle({
        radius: 8,
        fill: new Fill({ color: fillColor }),
        stroke: new Stroke({ color: '#ffffff', width: 2.5 })
      }),
      text: textStyle
    });
  }
});

const scaleControl = new ScaleLine({
  minWidth: 105
});

const map = new Map({
  target: el.map,
  moveTolerance: 5,
  controls: defaultControls({ zoom: false, rotate: false }).extend([scaleControl]),
  layers: [...mapController.layers, routeLayer, highlightLayer, gpsLayer],
  view: new View({
    center: fromLonLat([
      Number.isFinite(initialLon) ? initialLon : 16.5238,
      Number.isFinite(initialLat) ? initialLat : 51.832
    ]),
    zoom: Number.isFinite(initialZoom) ? initialZoom : 5
  })
});

function applyWindValues(dirDeg, spdKts) {
  const dirIndex = ((Math.round(dirDeg / 10) % 36) + 36) % 36;
  const spdIndex = Math.min(60, Math.max(0, Math.round(spdKts)));
  if (el.windDirection.options[dirIndex]) {
    el.windDirection.selectedIndex = dirIndex;
  }
  if (el.windSpeed.options[spdIndex]) {
    el.windSpeed.selectedIndex = spdIndex;
  }
  syncCurrentPlanSettings();
  savePrefs();
  calculateRoute();
}

const metarController = createMetarMapController(map, {
  canInterceptClick: () => !isDrawing,
  onQueryingChange: (spinning) => {
    el.metarRefreshBtn.classList.toggle('is-spinning', spinning);
  },
  onStatusChange: ({ label, isWarning }) => {
    if (label) {
      el.metarStatusBadge.textContent = label;
      el.metarStatusBadge.classList.toggle('is-warning', Boolean(isWarning));
      el.metarStatusBadge.hidden = false;
    } else {
      el.metarStatusBadge.hidden = true;
    }
  },
  onApplyWind: applyWindValues
});
map.getLayers().insertAt(mapController.layers.length, metarController.layer);

// Overlays
const helpTooltipElement = document.createElement('div');
helpTooltipElement.className = 'ol-tooltip ol-tooltip-help ol-tooltip-hidden';
const helpTooltip = new Overlay({
  element: helpTooltipElement,
  offset: [14, -14],
  positioning: 'bottom-left'
});
map.addOverlay(helpTooltip);

const measureTooltipElement = document.createElement('div');
measureTooltipElement.className = 'ol-tooltip ol-tooltip-hidden';
const measureTooltip = new Overlay({
  element: measureTooltipElement,
  offset: [0, -14],
  positioning: 'bottom-center'
});
map.addOverlay(measureTooltip);

if (canHover) {
  map.on('pointermove', (evt) => {
    if (evt.dragging || isRouteLocked) {
      helpTooltipElement.className = 'ol-tooltip ol-tooltip-help ol-tooltip-hidden';
      return;
    }
    helpTooltipElement.innerHTML = isDrawing
      ? 'Click next waypoint · Double-click or Finish to complete'
      : 'Click map to start new route · Drag route to modify';
    helpTooltipElement.className = 'ol-tooltip ol-tooltip-help';
    helpTooltip.setPosition(evt.coordinate);
  });

  el.map.addEventListener('mouseleave', () => {
    helpTooltipElement.className = 'ol-tooltip ol-tooltip-help ol-tooltip-hidden';
  });
}

// --- Named Plan Management ---

function registerNewOrUpdatedPlan(coordsLonLat, customName = null, updateExisting = false) {
  const settings = getCurrentSettingsSnapshot();
  if (updateExisting && activePlanIndex >= 0 && savedPlans[activePlanIndex]) {
    savedPlans[activePlanIndex] = {
      ...savedPlans[activePlanIndex],
      coordsLonLat,
      ...settings,
      updatedAt: Date.now()
    };
  } else {
    const planNumber = savedPlans.length + 1;
    const newPlan = {
      id: `plan-${Date.now()}`,
      name: customName || `Plan #${planNumber}`,
      coordsLonLat,
      ...settings,
      updatedAt: Date.now()
    };
    savedPlans.unshift(newPlan);
    activePlanIndex = 0;
  }
  saveNamedPlans(savedPlans);
  refreshHistorySelect(activePlanIndex);
}

function syncCurrentPlanSettings() {
  if (activePlanIndex >= 0 && savedPlans[activePlanIndex]) {
    Object.assign(savedPlans[activePlanIndex], getCurrentSettingsSnapshot());
    saveNamedPlans(savedPlans);
  }
}

function loadPlanOntoMap(planIdx, shouldFit = false) {
  const plan = savedPlans[planIdx];
  if (!plan) return;
  setRouteLocked(false);
  activePlanIndex = planIdx;
  highlightSource.clear();
  routeSource.clear();

  const feat = buildFeatureFromLonLatCoords(plan.coordsLonLat);
  routeSource.addFeature(feat);
  currentGeometry = feat.getGeometry();

  applySettingsSnapshot(plan);
  refreshHistorySelect(planIdx);
  calculateRoute();
  setNavlogVisible(true);
  if (shouldFit) {
    fitGeometryWithHudPadding(currentGeometry, 10);
  }
}

// --- Interactions ---

const drawInteraction = new Draw({
  source: routeSource,
  type: 'LineString',
  style: activeDrawStyle,
  clickTolerance: 12,
  dragVertexDelay: 250,
  condition: (evt) => {
    if (!noModifierKeys(evt)) return false;
    if (
      !isDrawing &&
      metarController.isEnabled() &&
      map.hasFeatureAtPixel(evt.pixel, {
        layerFilter: (l) => l === metarController.layer,
        hitTolerance: 10
      })
    ) {
      return false;
    }
    return true;
  }
});
map.addInteraction(drawInteraction);

const modifyInteraction = new Modify({
  source: routeSource,
  pixelTolerance: 18,
  deleteCondition: altKeyOnly
});
map.addInteraction(modifyInteraction);

function attachGeometryListener(feature) {
  if (geomChangeKey) unByKey(geomChangeKey);
  geomChangeKey = feature.getGeometry().on('change', (evt) => {
    currentGeometry = evt.target;
    uniqueVertexCount = dedupConsecutiveCoords(
      currentGeometry.getCoordinates()
    ).length;
    measureTooltip.setPosition(currentGeometry.getLastCoordinate());
    calculateRoute();
    syncActionButtons();
  });
}

drawInteraction.on('drawstart', (evt) => {
  isDrawing = true;
  uniqueVertexCount = 1;
  closeMobileControlsDrawer();
  setNavlogVisible(false);
  highlightSource.clear();
  routeSource.getFeatures().forEach((f) => routeSource.removeFeature(f));
  currentGeometry = evt.feature.getGeometry();
  attachGeometryListener(evt.feature);
  calculateRoute();
  syncActionButtons();
});

drawInteraction.on('drawabort', () => {
  if (geomChangeKey) {
    unByKey(geomChangeKey);
    geomChangeKey = null;
  }
  isDrawing = false;
  uniqueVertexCount = 0;
  if (activePlanIndex >= 0 && savedPlans[activePlanIndex] && routeSource.getFeatures().length === 0) {
    const feat = buildFeatureFromLonLatCoords(savedPlans[activePlanIndex].coordsLonLat);
    routeSource.addFeature(feat);
    currentGeometry = feat.getGeometry();
    measureTooltip.setPosition(currentGeometry.getLastCoordinate());
    calculateRoute();
    setNavlogVisible(true);
  } else {
    currentGeometry = null;
    measureTooltipElement.className = 'ol-tooltip ol-tooltip-hidden';
    calculateRoute();
    syncActionButtons();
  }
});

drawInteraction.on('drawend', (evt) => {
  if (geomChangeKey) {
    unByKey(geomChangeKey);
    geomChangeKey = null;
  }
  isDrawing = false;
  uniqueVertexCount = 0;
  currentGeometry = evt.feature.getGeometry();
  const lonLatVerts = getActiveLonLatVertices();
  if (lonLatVerts.length >= 2) {
    registerNewOrUpdatedPlan(lonLatVerts, null, false);
  }
  measureTooltip.setPosition(currentGeometry.getLastCoordinate());
  measureTooltipElement.className = 'ol-tooltip ol-tooltip-static';
  calculateRoute();
  setNavlogVisible(true);
});

let isModifying = false;
let urlSyncTimer = null;

modifyInteraction.on('modifystart', (evt) => {
  isModifying = true;
  highlightSource.clear();
  const feat = evt.features.item(0);
  if (feat) {
    measureTooltipElement.className = 'ol-tooltip ol-tooltip-measure';
    attachGeometryListener(feat);
  }
});

modifyInteraction.on('modifyend', (evt) => {
  isModifying = false;
  if (geomChangeKey) {
    unByKey(geomChangeKey);
    geomChangeKey = null;
  }
  const feat = evt.features.item(0);
  if (feat) {
    currentGeometry = feat.getGeometry();
    const lonLatVerts = getActiveLonLatVertices();
    if (lonLatVerts.length >= 2) {
      registerNewOrUpdatedPlan(lonLatVerts, null, activePlanIndex >= 0);
    }
    measureTooltip.setPosition(currentGeometry.getLastCoordinate());
    measureTooltipElement.className = 'ol-tooltip ol-tooltip-static';
    calculateRoute();
  }
});

// --- WMM2025 Auto Declination & Permalink Sync ---

function resolveEffectiveDeclinationDeg() {
  const [midLon, midLat] = getReferenceMidpointLonLat();
  const wmmDecl = Math.round(computeMagneticDeclination(midLon, midLat));
  const autoOpt = el.magneticDeclination.options[0];
  if (autoOpt && autoOpt.value === 'auto') {
    const suffix = wmmDecl > 0 ? 'E' : wmmDecl < 0 ? 'W' : '';
    const sign = wmmDecl > 0 ? '+' : '';
    autoOpt.text =
      wmmDecl === 0 ? 'Auto (0°)' : `Auto (${sign}${wmmDecl}° ${suffix})`;
  }
  if (el.magneticDeclination.value === 'auto') {
    return wmmDecl;
  }
  return Number.parseFloat(el.magneticDeclination.value) || 0;
}

function syncBrowserUrlState() {
  if (isDrawing || isModifying) return;
  if (urlSyncTimer) clearTimeout(urlSyncTimer);
  urlSyncTimer = setTimeout(() => {
    try {
      const coordsLonLat = getActiveLonLatVertices();
      const snap = getCurrentSettingsSnapshot();
      const nextUrl = buildShareableUrl({
        coordsLonLat: coordsLonLat.length >= 2 ? coordsLonLat : null,
        ...snap
      });
      window.history.replaceState(null, '', nextUrl);
    } catch {
      // replaceState may be restricted on some strict file:// environments
    }
  }, 250);
}

// --- Route & Navigation Log Calculation ---

function getScaledLengthKmOrNm(geom, unitFactor) {
  return getLength(geom) / 1000 / unitFactor;
}

function formatDurationHuman(minutes) {
  if (!Number.isFinite(minutes) || minutes < 0) return '∞';
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} min`;
  const h = Math.floor(rounded / 60);
  const m = String(rounded % 60).padStart(2, '0');
  return `${h}h ${m}m`;
}

function calculateRoute() {
  const isMetric = el.logUnits.value === 'metric';
  const distUnit = isMetric ? 'km' : 'nm';
  const speedUnit = isMetric ? 'km/h' : 'kts';
  const unitFactor = isMetric ? 1 : KM_PER_NM;

  scaleControl.setUnits(isMetric ? 'metric' : 'nautical');
  el.thDist.textContent = `Dist (${distUnit})`;
  el.thSpeed.textContent = `GS (${speedUnit})`;

  const declinationDeg = resolveEffectiveDeclinationDeg();

  const csvRow = (cols) => cols.join(';') + '\n';
  const headerCols = [
    'FROM(lat,lon)',
    'TO(lat,lon)',
    `DIST(${distUnit})`,
    'TRACK(deg)',
    'HEADING(deg)',
    'MAGNETIC(deg)',
    `SPEED(${speedUnit})`,
    'TIME(min)'
  ];
  let csv = csvRow(headerCols);

  el.navlogTbody.innerHTML = '';
  el.navlogTfoot.innerHTML = '';
  el.windWarning.hidden = true;

  const uniqueCoords = currentGeometry
    ? dedupConsecutiveCoords(currentGeometry.getCoordinates())
    : [];

  const activePlanName =
    activePlanIndex >= 0 && savedPlans[activePlanIndex]
      ? savedPlans[activePlanIndex].name
      : 'Navigation Log';
  el.navlogTitle.textContent = activePlanName;

  if (!currentGeometry || uniqueCoords.length < 2) {
    currentCsvText = csv;
    el.routeBadge.textContent = isDrawing
      ? 'Point 1 set · Tap next'
      : 'Tap map to plan';
    el.legCountBadge.hidden = true;
    el.logChevron.hidden = true;
    measureTooltipElement.className = 'ol-tooltip ol-tooltip-hidden';
    syncActionButtons();
    syncBrowserUrlState();
    return;
  }

  el.logChevron.hidden = false;

  const coords3857 = uniqueCoords;
  const tasKmh = Number.parseFloat(el.aircraftSpeed.value) || 0;
  const windFromDeg = Number.parseFloat(el.windDirection.value) || 0;
  const windSpeedKmh = Number.parseFloat(el.windSpeed.value) || 0;

  let totalTimeMin = 0;
  let hasImpossibleLeg = false;

  for (let i = 1; i < coords3857.length; i++) {
    const from3857 = coords3857[i - 1];
    const to3857 = coords3857[i];
    const fromLonLatPt = toLonLat(from3857);
    const toLonLatPt = toLonLat(to3857);

    const legDist = getScaledLengthKmOrNm(
      new LineString([from3857, to3857]),
      unitFactor
    );
    const trackExact = initialBearingDeg(fromLonLatPt, toLonLatPt);
    const windSol = solveWindTriangle(
      trackExact,
      tasKmh,
      windFromDeg,
      windSpeedKmh,
      declinationDeg
    );

    const gsDisplay = Math.round(windSol.groundSpeedKmh / unitFactor);
    let legMinutes = Number.POSITIVE_INFINITY;
    if (!windSol.impossible && windSol.groundSpeedKmh > 0) {
      const legKm = legDist * unitFactor;
      legMinutes = (legKm / windSol.groundSpeedKmh) * 60;
      totalTimeMin += legMinutes;
    } else {
      hasImpossibleLeg = true;
    }

    const fromCsv = formatCoordPair(fromLonLatPt);
    const toCsv = formatCoordPair(toLonLatPt);
    const distRounded = Math.round(legDist);
    const timeCsv = Number.isFinite(legMinutes) ? String(Math.round(legMinutes)) : 'INF';

    csv += csvRow([
      fromCsv,
      toCsv,
      String(distRounded),
      String(windSol.trackDeg),
      String(windSol.trueHeadingDeg),
      String(windSol.magneticHeadingDeg),
      windSol.impossible ? '0' : String(gsDisplay),
      timeCsv
    ]);

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${i}</td>
      <td>
        <div class="leg-coords">
          <span class="leg-from">${formatCoordHuman(fromLonLatPt)}</span>
          <span class="leg-to">→ ${formatCoordHuman(toLonLatPt)}</span>
        </div>
      </td>
      <td class="num">${distRounded}</td>
      <td class="num">${formatDeg(windSol.trackDeg)}°</td>
      <td class="num">${formatDeg(windSol.trueHeadingDeg)}°</td>
      <td class="num"><span class="mag-pill">${formatDeg(windSol.magneticHeadingDeg)}°</span></td>
      <td class="num">${windSol.impossible ? '—' : gsDisplay}</td>
      <td class="num">${Number.isFinite(legMinutes) ? `${Math.round(legMinutes)}m` : '∞'}</td>
    `;

    tr.addEventListener('mouseenter', () => {
      highlightSource.clear();
      highlightSource.addFeature(new Feature(new LineString([from3857, to3857])));
    });
    tr.addEventListener('mouseleave', () => {
      highlightSource.clear();
    });
    tr.addEventListener('click', () => {
      el.navlogTbody
        .querySelectorAll('tr')
        .forEach((row) => row.classList.remove('is-active'));
      tr.classList.add('is-active');
      const legLine = new LineString([from3857, to3857]);
      highlightSource.clear();
      highlightSource.addFeature(new Feature(legLine));
      fitGeometryWithHudPadding(legLine, 12);
    });

    el.navlogTbody.appendChild(tr);
  }

  const totalLength = Math.round(
    getScaledLengthKmOrNm(currentGeometry, unitFactor)
  );
  const finalMinutes =
    hasImpossibleLeg || totalTimeMin <= 0
      ? Number.POSITIVE_INFINITY
      : Math.round(totalTimeMin);

  csv += '\n';
  csv += csvRow([
    'TOTAL',
    `${coords3857.length - 1} LEGS`,
    String(totalLength),
    '-',
    '-',
    '-',
    '-',
    Number.isFinite(finalMinutes) ? String(finalMinutes) : 'INF'
  ]);
  currentCsvText = csv;

  el.windWarning.hidden = !hasImpossibleLeg;

  const legCount = coords3857.length - 1;
  const humanTime = formatDurationHuman(finalMinutes);
  const summaryText = `${totalLength} ${distUnit} · ${humanTime}`;
  el.routeBadge.textContent = summaryText;
  el.legCountVal.textContent = String(legCount);
  el.legCountBadge.title = `${legCount} route leg${legCount === 1 ? '' : 's'}`;
  el.legCountBadge.hidden = false;

  const tfootRow = document.createElement('tr');
  tfootRow.innerHTML = `
    <td colspan="2">Total (${legCount} leg${legCount === 1 ? '' : 's'})</td>
    <td class="num">${totalLength} ${distUnit}</td>
    <td colspan="4"></td>
    <td class="num">${humanTime}</td>
  `;
  el.navlogTfoot.appendChild(tfootRow);

  measureTooltipElement.textContent = `${totalLength} ${distUnit} · ${humanTime}`;
  measureTooltipElement.className = isDrawing
    ? 'ol-tooltip ol-tooltip-measure'
    : 'ol-tooltip ol-tooltip-static';
  measureTooltip.setPosition(currentGeometry.getLastCoordinate());

  syncActionButtons();
  syncBrowserUrlState();
}

// --- UI State, Scale Bar Lift & Controls ---

function syncBottomScaleLift() {
  if (!el.navlogPanel.hidden && window.innerWidth <= 960) {
    const h = el.navlogPanel.offsetHeight;
    document.documentElement.style.setProperty('--navlog-lift', `${h + 8}px`);
  } else {
    document.documentElement.style.setProperty('--navlog-lift', '0px');
  }
}

function setNavlogVisible(visible) {
  const uniqueCount = currentGeometry
    ? dedupConsecutiveCoords(currentGeometry.getCoordinates()).length
    : 0;
  const show = Boolean(visible && uniqueCount >= 2);
  el.navlogPanel.hidden = !show;
  el.brandSummary.setAttribute('aria-expanded', String(show));
  if (!show) {
    el.navlogPanel.classList.remove('is-expanded');
  }
  requestAnimationFrame(syncBottomScaleLift);
}

function closeMobileControlsDrawer() {
  el.controlsDrawer.classList.remove('is-open');
  el.mobileParamsBtn.setAttribute('aria-expanded', 'false');
}

function setRouteLocked(locked) {
  const uniqueCount = currentGeometry
    ? dedupConsecutiveCoords(currentGeometry.getCoordinates()).length
    : 0;
  const canLock = Boolean(uniqueCount >= 2 && !isDrawing);
  isRouteLocked = Boolean(locked && canLock);

  el.lockRouteBtn.setAttribute('aria-pressed', String(isRouteLocked));
  el.lockRouteBtn.title = isRouteLocked
    ? 'Route locked (tap to unlock editing)'
    : 'Lock route to prevent accidental edits';

  drawInteraction.setActive(!isRouteLocked);
  modifyInteraction.setActive(!isRouteLocked);

  if (isRouteLocked) {
    helpTooltipElement.className = 'ol-tooltip ol-tooltip-help ol-tooltip-hidden';
  }
  syncActionButtons();
}

function syncActionButtons() {
  const uniqueCount = currentGeometry
    ? dedupConsecutiveCoords(currentGeometry.getCoordinates()).length
    : 0;
  const hasValidRoute = Boolean(uniqueCount >= 2 && !isDrawing);

  if (!hasValidRoute && isRouteLocked) {
    isRouteLocked = false;
    el.lockRouteBtn.setAttribute('aria-pressed', 'false');
    el.lockRouteBtn.title = 'Lock route to prevent accidental edits';
    drawInteraction.setActive(true);
    modifyInteraction.setActive(true);
  }

  el.pathWeather.disabled = !hasValidRoute;
  el.pathForecast.disabled = !hasValidRoute;
  el.shareBtn.disabled = !hasValidRoute;
  el.exportCsvBtn.disabled = !hasValidRoute;
  el.exportGpxBtn.disabled = !hasValidRoute;
  el.exportKmlBtn.disabled = !hasValidRoute;
  el.exportGeojsonBtn.disabled = !hasValidRoute;
  el.renamePlanBtn.disabled = !(activePlanIndex >= 0 && savedPlans[activePlanIndex]);
  el.deletePlanBtn.disabled =
    isRouteLocked || !(activePlanIndex >= 0 && savedPlans[activePlanIndex]);
  el.triggerImportBtn.disabled = isRouteLocked;
  if (savedPlans.length > 0) {
    el.historySelect.disabled = isRouteLocked;
  }

  el.lockRouteBtn.disabled = !hasValidRoute;
  el.fitRouteBtn.disabled = !hasValidRoute;
  el.reverseRouteBtn.disabled = !hasValidRoute || isRouteLocked;
  el.clearRouteBtn.disabled = !hasValidRoute || isRouteLocked;

  if (isDrawing) {
    el.drawToolbar.hidden = false;
    el.undoPointBtn.hidden = uniqueVertexCount < 2;
    el.finishDrawBtn.hidden = uniqueVertexCount < 2;
  } else {
    el.drawToolbar.hidden = true;
  }
}

function fitGeometryWithHudPadding(geom, maxZoom = 11) {
  if (!geom) return;
  const topPad = (el.controlsDrawer.offsetHeight || 64) + 36;
  const bottomPad =
    !el.navlogPanel.hidden && window.innerWidth <= 960
      ? el.navlogPanel.offsetHeight + 56
      : 64;
  const rightPad =
    !el.navlogPanel.hidden && window.innerWidth >= 1440
      ? el.navlogPanel.offsetWidth + 72
      : 64;

  map.getView().fit(geom.getExtent(), {
    padding: [Math.min(topPad, 180), rightPad, Math.min(bottomPad, 340), 40],
    maxZoom,
    duration: 320
  });
}

function updateChartZoomHint() {
  const z = map.getView().getZoom() ?? 5;
  const preset = mapController.getActivePreset();
  const minZ = preset.minZoom ?? (mapController.isAeroEffective() ? 7 : 0);

  if (minZ > 0 && z < minZ - 0.05) {
    el.chartZoomHintText.textContent = `${preset.id === 'faa-vfr' ? 'FAA Sectional' : 'VFR airspace'} at zoom ≥ ${minZ}`;
    el.chartZoomHint.hidden = false;
  } else {
    el.chartZoomHint.hidden = true;
  }
}

map.getView().on('change:resolution', updateChartZoomHint);
map.on('moveend', () => {
  if (!currentGeometry && el.magneticDeclination.value === 'auto') {
    resolveEffectiveDeclinationDeg();
  }
});

// --- Live Continuous GPS Position Tracking (3-State Moving Map: off -> follow -> free) ---

let gpsWatchId = null;
let gpsMode = 'off'; // 'off' | 'follow' | 'free'
let lastGpsPt3857 = null;
let wakeLockSentinel = null;
let gpsFirstFix = true;

async function requestCockpitWakeLock(enable) {
  if (!('wakeLock' in navigator)) return;
  try {
    if (enable && !wakeLockSentinel && document.visibilityState === 'visible') {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
      });
    } else if (!enable && wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
    }
  } catch {
    // ignore wakeLock restriction
  }
}

// Re-acquire Wake Lock automatically if user switches back to tab mid-flight
document.addEventListener('visibilitychange', () => {
  if (gpsWatchId !== null && document.visibilityState === 'visible') {
    requestCockpitWakeLock(true);
  }
});

// Detach auto-follow cleanly if user manually pans the map
map.on('pointerdrag', () => {
  if (gpsMode === 'follow') {
    setGpsModeState('free');
  }
});

function setGpsModeState(nextMode) {
  gpsMode = nextMode;
  const active = nextMode !== 'off';
  el.locateBtn.setAttribute('aria-pressed', String(active));
  if (active) {
    el.locateBtn.setAttribute('data-gps-mode', nextMode);
    el.locateBtn.title =
      nextMode === 'follow'
        ? 'GPS Following (tap to stop GPS tracking)'
        : 'GPS Active · Map panned (tap to re-center & follow)';
  } else {
    el.locateBtn.removeAttribute('data-gps-mode');
    el.locateBtn.title = 'Toggle live GPS position tracking';
  }
}

function formatGpsTelemetry(coords) {
  const parts = [];
  const isMetric = el.logUnits.value === 'metric';
  if (Number.isFinite(coords.speed) && coords.speed >= 1.0) {
    const spd = isMetric
      ? `${Math.round(coords.speed * 3.6)} km/h`
      : `${Math.round(coords.speed * 1.94384)} kt`;
    parts.push(spd);
  }
  if (
    Number.isFinite(coords.heading) &&
    coords.heading >= 0 &&
    (coords.speed === null || coords.speed >= 1.0)
  ) {
    parts.push(`${formatDeg(coords.heading)}°`);
  }
  if (Number.isFinite(coords.altitude)) {
    const alt = isMetric
      ? `${Math.round(coords.altitude)} m`
      : `${Math.round(coords.altitude * 3.28084)} ft`;
    parts.push(alt);
  }
  return parts.join(' · ');
}

function stopGpsTracking() {
  if (gpsWatchId !== null && 'geolocation' in navigator) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
  }
  gpsFirstFix = true;
  lastGpsPt3857 = null;
  gpsSource.clear();
  setGpsModeState('off');
  requestCockpitWakeLock(false);
}

function toggleGpsTracking() {
  if (!('geolocation' in navigator)) return;

  // If tracking is active but user panned away ('free'), tapping re-centers & resumes 'follow'
  if (gpsWatchId !== null) {
    if (gpsMode === 'free' && lastGpsPt3857) {
      setGpsModeState('follow');
      map.getView().animate({ center: lastGpsPt3857, duration: 300 });
      return;
    }
    stopGpsTracking();
    return;
  }

  setGpsModeState('follow');
  gpsFirstFix = true;
  requestCockpitWakeLock(true);

  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const { coords } = pos;
      const lonLat = [coords.longitude, coords.latitude];
      const pt3857 = fromLonLat(lonLat);
      lastGpsPt3857 = pt3857;

      const validMovingHeading =
        Number.isFinite(coords.heading) &&
        coords.heading >= 0 &&
        (coords.speed === null || coords.speed >= 1.0)
          ? coords.heading
          : null;

      gpsPositionFeature.setGeometry(new Point(pt3857));
      gpsPositionFeature.setProperties({
        heading: validMovingHeading,
        stale: false,
        telemetry: formatGpsTelemetry(coords)
      });

      if (Number.isFinite(coords.accuracy) && coords.accuracy > 5) {
        const poly = circularPolygon(lonLat, coords.accuracy, 48);
        poly.transform('EPSG:4326', map.getView().getProjection());
        gpsAccuracyFeature.setGeometry(poly);
      } else {
        gpsAccuracyFeature.setGeometry(undefined);
      }

      if (gpsSource.getFeatures().length === 0) {
        gpsSource.addFeatures([gpsAccuracyFeature, gpsPositionFeature]);
      }

      if (gpsFirstFix) {
        gpsFirstFix = false;
        map.getView().animate({
          center: pt3857,
          zoom: Math.max(map.getView().getZoom() ?? 5, 10),
          duration: 420
        });
      } else if (gpsMode === 'follow') {
        map.getView().animate({
          center: pt3857,
          duration: 250
        });
      }
    },
    (err) => {
      console.warn('GPS tracking warning:', err.code, err.message);
      // Code 1 = PERMISSION_DENIED -> stop permanently.
      // Codes 2 (POSITION_UNAVAILABLE) & 3 (TIMEOUT) are transient -> keep watchPosition alive!
      if (err.code === 1) {
        stopGpsTracking();
      } else if (lastGpsPt3857) {
        gpsPositionFeature.set('stale', true);
      }
    },
    {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 25000
    }
  );
}

// --- Populate Select Controls ---

function populateFlightSelects() {
  for (let i = 0; i <= 60; i++) {
    const kts = i * 5;
    const kmh = kts * KM_PER_NM;
    const label = `${String(kts).padStart(3, '0')} kts (${Math.round(kmh)} km/h)`;
    el.aircraftSpeed.add(new Option(label, String(kmh), i === 16, i === 16));
  }

  for (let i = 0; i < 36; i++) {
    const deg = i * 10;
    const label = `${String(deg).padStart(3, '0')}°`;
    el.windDirection.add(new Option(label, String(deg), i === 0, i === 0));
  }

  for (let i = 0; i <= 60; i++) {
    const kts = i;
    const kmh = kts * KM_PER_NM;
    const label = `${String(kts).padStart(2, '0')} kts (${Math.round(kmh)} km/h)`;
    el.windSpeed.add(new Option(label, String(kmh), i === 0, i === 0));
  }

  // Option 0: Offline WMM2025 Auto Declination
  el.magneticDeclination.add(new Option('Auto (WMM)', 'auto', true, true));
  for (let decl = -30; decl <= 30; decl++) {
    const suffix = decl > 0 ? 'E' : decl < 0 ? 'W' : '';
    const sign = decl > 0 ? '+' : '';
    const label = decl === 0 ? '0°' : `${sign}${decl}° ${suffix}`;
    el.magneticDeclination.add(new Option(label, String(decl)));
  }

  const prefs = loadPrefs();
  if (Number.isInteger(prefs.tasIndex) && el.aircraftSpeed.options[prefs.tasIndex]) {
    el.aircraftSpeed.selectedIndex = prefs.tasIndex;
  }
  if (Number.isInteger(prefs.windDirIndex) && el.windDirection.options[prefs.windDirIndex]) {
    el.windDirection.selectedIndex = prefs.windDirIndex;
  }
  if (Number.isInteger(prefs.windSpdIndex) && el.windSpeed.options[prefs.windSpdIndex]) {
    el.windSpeed.selectedIndex = prefs.windSpdIndex;
  }
  if (prefs.declValue !== undefined) {
    const hasOpt = [...el.magneticDeclination.options].some(
      (o) => o.value === String(prefs.declValue)
    );
    if (hasOpt) el.magneticDeclination.value = String(prefs.declValue);
  }

  if (prefs.units === 'metric' || prefs.units === 'nautical') {
    el.logUnits.value = prefs.units;
  }

  // URL search parameter overrides
  applySettingsSnapshot({
    tasKts: Number.isFinite(urlTas) ? urlTas : undefined,
    windDir: Number.isFinite(urlWindDir) ? urlWindDir : undefined,
    windSpdKts: Number.isFinite(urlWindSpd) ? urlWindSpd : undefined,
    declValue: urlDecl ?? undefined,
    units: urlUnits ?? undefined
  });

  if (prefs.aeroOverlay) {
    el.aeroToggle.setAttribute('aria-pressed', 'true');
    mapController.setAeroOverlay(true);
  }

  if (prefs.nightMap) {
    el.nightToggle.setAttribute('aria-pressed', 'true');
    document.body.classList.add('is-night-map');
  }

  if (prefs.metarOverlay) {
    toggleMetarLayer(true);
  }
}

function populateMapSelect() {
  el.tileSource.innerHTML = '';
  for (const preset of mapCatalog) {
    const opt = new Option(preset.label, preset.id);
    opt.title = preset.url;
    el.tileSource.add(opt);
  }
  const initialPreset =
    mapCatalog.find((m) => m.id === initialMapId) || mapCatalog[0];
  el.tileSource.value = initialPreset.id;
  mapController.applyMapPreset(initialPreset);
  syncAeroToggleState();
  updateChartZoomHint();
}

function syncAeroToggleState() {
  const preset = mapController.getActivePreset();
  if (preset.includesAero) {
    el.aeroToggle.disabled = true;
    el.aeroToggle.textContent = 'Aero ✓';
  } else {
    el.aeroToggle.disabled = false;
    const pressed = el.aeroToggle.getAttribute('aria-pressed') === 'true';
    el.aeroToggle.textContent = pressed ? 'Aero ✓' : '+ Aero';
  }
}

function refreshHistorySelect(selectedIndex = 0) {
  el.historySelect.innerHTML = '';
  if (savedPlans.length === 0) {
    el.historySelect.add(new Option('No saved plans', '-1'));
    el.historySelect.disabled = true;
    el.renamePlanBtn.disabled = true;
    return;
  }

  el.historySelect.disabled = isRouteLocked;
  const isMetric = el.logUnits.value === 'metric';
  const unitFactor = isMetric ? 1 : KM_PER_NM;
  const distUnit = isMetric ? 'km' : 'nm';

  savedPlans.forEach((plan, idx) => {
    const feat = buildFeatureFromLonLatCoords(plan.coordsLonLat);
    const dist = Math.round(getScaledLengthKmOrNm(feat.getGeometry(), unitFactor));
    el.historySelect.add(
      new Option(`${plan.name} · ${dist} ${distUnit}`, String(idx))
    );
  });

  const validIdx = Math.min(Math.max(0, selectedIndex), savedPlans.length - 1);
  el.historySelect.value = String(validIdx);
  el.renamePlanBtn.disabled = false;
}

// --- Event Listeners ---

[
  el.aircraftSpeed,
  el.windDirection,
  el.windSpeed,
  el.magneticDeclination,
  el.logUnits
].forEach((selectEl) => {
  selectEl.addEventListener('change', () => {
    syncCurrentPlanSettings();
    savePrefs();
    refreshHistorySelect(activePlanIndex);
    calculateRoute();
  });
});

el.tileSource.addEventListener('change', () => {
  const chosen = mapCatalog.find((m) => m.id === el.tileSource.value);
  if (chosen) {
    mapController.applyMapPreset(chosen);
    syncAeroToggleState();
    updateChartZoomHint();
  }
});

el.aeroToggle.addEventListener('click', () => {
  const next = el.aeroToggle.getAttribute('aria-pressed') !== 'true';
  el.aeroToggle.setAttribute('aria-pressed', String(next));
  mapController.setAeroOverlay(next);
  syncAeroToggleState();
  updateChartZoomHint();
  savePrefs();
});

el.nightToggle.addEventListener('click', () => {
  const next = el.nightToggle.getAttribute('aria-pressed') !== 'true';
  el.nightToggle.setAttribute('aria-pressed', String(next));
  document.body.classList.toggle('is-night-map', next);
  savePrefs();
});

async function toggleMetarLayer(forceState) {
  const next =
    typeof forceState === 'boolean'
      ? forceState
      : el.metarMapToggle.getAttribute('aria-pressed') !== 'true';

  el.metarMapToggle.setAttribute('aria-pressed', String(next));
  savePrefs();

  if (!next) {
    await metarController.setEnabled(false);
    el.metarMapToggle.textContent = '⛅ METARs';
    el.metarLegend.hidden = true;
    return;
  }

  el.metarLegend.hidden = false;
  el.metarMapToggle.textContent = '⛅ Loading…';
  try {
    await metarController.setEnabled(true);
    el.metarMapToggle.textContent = '⛅ METARs ✓';
  } catch (err) {
    console.warn('Failed to load live METAR feed:', err);
    el.metarMapToggle.setAttribute('aria-pressed', 'false');
    el.metarMapToggle.textContent = '⛅ Retry METARs';
    el.metarLegend.hidden = true;
  }
}

el.metarMapToggle.addEventListener('click', () => toggleMetarLayer());
el.metarRefreshBtn.addEventListener('click', () => {
  metarController.refresh();
});

el.chartZoomBtn.addEventListener('click', () => {
  const preset = mapController.getActivePreset();
  const targetZoom = Math.max(preset.minZoom ?? 7, 8);
  const view = map.getView();
  const anim = { zoom: targetZoom, duration: 350 };
  if (preset.id === 'faa-vfr') {
    const [lon] = toLonLat(view.getCenter());
    if (lon > -30 || lon < -170) {
      anim.center = fromLonLat([-97.479, 39.408]);
    }
  }
  view.animate(anim);
});

el.historySelect.addEventListener('change', () => {
  const idx = Number.parseInt(el.historySelect.value, 10);
  if (!Number.isNaN(idx) && savedPlans[idx]) {
    loadPlanOntoMap(idx, true);
  }
});

// Named Plan Rename / Delete Dialog
el.renamePlanBtn.addEventListener('click', () => {
  if (activePlanIndex < 0 || !savedPlans[activePlanIndex]) return;
  el.planNameInput.value = savedPlans[activePlanIndex].name;
  el.planDialog.showModal();
  el.planNameInput.select();
});

el.planForm.addEventListener('submit', (evt) => {
  evt.preventDefault();
  const nextName = el.planNameInput.value.trim();
  if (nextName && activePlanIndex >= 0 && savedPlans[activePlanIndex]) {
    savedPlans[activePlanIndex].name = nextName;
    saveNamedPlans(savedPlans);
    refreshHistorySelect(activePlanIndex);
    calculateRoute();
  }
  el.planDialog.close();
});

el.deletePlanBtn.addEventListener('click', () => {
  if (isRouteLocked || activePlanIndex < 0 || !savedPlans[activePlanIndex]) return;
  savedPlans.splice(activePlanIndex, 1);
  saveNamedPlans(savedPlans);
  el.planDialog.close();

  if (savedPlans.length > 0) {
    activePlanIndex = Math.min(activePlanIndex, savedPlans.length - 1);
    loadPlanOntoMap(activePlanIndex, false);
  } else {
    activePlanIndex = -1;
    routeSource.clear();
    highlightSource.clear();
    currentGeometry = null;
    refreshHistorySelect(0);
    setNavlogVisible(false);
    calculateRoute();
  }
});

// Forecast Winds Aloft Dialog (Open-Meteo)
el.aloftWindBtn.addEventListener('click', async () => {
  const [lon, lat] = getReferenceMidpointLonLat();
  el.windDialogDesc.textContent = `Querying winds aloft at ${formatCoordHuman([lon, lat])}…`;
  el.windLevelsList.innerHTML = '';
  el.windDialog.showModal();

  try {
    const { utcHour, levels, fromCache, fetchedAt } = await fetchAloftWinds(lon, lat);
    if (fromCache) {
      const age = formatAgeCompact(fetchedAt);
      el.windDialogDesc.textContent = `⚠ Offline cached forecast (saved ${age === 'now' ? '<1m' : `${age} ago`}) · Valid ${utcHour} near ${formatCoordHuman([lon, lat])}:`;
    } else {
      el.windDialogDesc.textContent = `Forecast winds at ${formatCoordHuman([lon, lat])} (${utcHour}):`;
    }
    for (const lvl of levels) {
      const row = document.createElement('div');
      row.className = 'wind-level-row';
      const dirTxt = `${String(lvl.dirDeg).padStart(3, '0')}°`;
      const gustTxt = lvl.gustKts ? ` (G${lvl.gustKts})` : '';
      row.innerHTML = `
        <span class="wind-level-label">${lvl.label}</span>
        <span class="wind-level-val">${dirTxt} / ${lvl.spdKts} kt${gustTxt}</span>
        <button type="button" class="mini-btn mini-btn-accent">Use</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        applyWindValues(lvl.dirDeg, lvl.spdKts);
        el.windDialog.close();
      });
      el.windLevelsList.appendChild(row);
    }
  } catch (err) {
    el.windDialogDesc.textContent =
      'Could not reach Open-Meteo forecast service (check internet connection).';
    console.warn(err);
  }
});

// Import / Export & Drag-and-Drop
function getActiveExportBaseName() {
  const rawName =
    activePlanIndex >= 0 && savedPlans[activePlanIndex]
      ? savedPlans[activePlanIndex].name
      : 'flight-plan';
  return sanitizeFilename(rawName);
}

function downloadCsv() {
  if (!currentCsvText) return;
  triggerFileDownload(
    `${getActiveExportBaseName()}.csv`,
    '\uFEFF' + currentCsvText,
    'text/csv;charset=utf-8'
  );
}

function downloadGpx() {
  const verts = getActiveLonLatVertices();
  if (verts.length < 2) return;
  const planName =
    activePlanIndex >= 0 && savedPlans[activePlanIndex]
      ? savedPlans[activePlanIndex].name
      : 'VFR Flight Plan';
  triggerFileDownload(
    `${getActiveExportBaseName()}.gpx`,
    exportRouteToGpx(verts, planName),
    'application/gpx+xml;charset=utf-8'
  );
}

function downloadKml() {
  const verts = getActiveLonLatVertices();
  if (verts.length < 2) return;
  const planName =
    activePlanIndex >= 0 && savedPlans[activePlanIndex]
      ? savedPlans[activePlanIndex].name
      : 'VFR Flight Plan';
  triggerFileDownload(
    `${getActiveExportBaseName()}.kml`,
    exportRouteToKml(verts, planName),
    'application/vnd.google-earth.kml+xml;charset=utf-8'
  );
}

function downloadGeoJson() {
  const verts = getActiveLonLatVertices();
  if (verts.length < 2) return;
  const planName =
    activePlanIndex >= 0 && savedPlans[activePlanIndex]
      ? savedPlans[activePlanIndex].name
      : 'VFR Flight Plan';
  triggerFileDownload(
    `${getActiveExportBaseName()}.geojson`,
    exportRouteToGeoJson(verts, planName),
    'application/geo+json;charset=utf-8'
  );
}

async function importRouteFromFile(file) {
  if (!file || isRouteLocked) return;
  try {
    const text = await file.text();
    const { name, coordsLonLat } = parseImportedRouteText(file.name, text);
    registerNewOrUpdatedPlan(coordsLonLat, name, false);
    loadPlanOntoMap(0, true);
    el.importStatus.textContent = `Imported "${name}" (${coordsLonLat.length} waypoints)`;
    el.ioDialog.close();
  } catch (err) {
    el.importStatus.textContent = `Import error: ${err.message}`;
  }
}

el.ioBtn.addEventListener('click', () => {
  el.importStatus.textContent = isRouteLocked
    ? 'Route is locked — unlock first to import a new file.'
    : '';
  el.ioDialog.showModal();
});

el.exportCsvBtn.addEventListener('click', downloadCsv);
el.exportGpxBtn.addEventListener('click', downloadGpx);
el.exportKmlBtn.addEventListener('click', downloadKml);
el.exportGeojsonBtn.addEventListener('click', downloadGeoJson);
el.saveCsvPanelBtn.addEventListener('click', downloadCsv);
el.saveGpxPanelBtn.addEventListener('click', downloadGpx);

el.triggerImportBtn.addEventListener('click', () => el.importFileInput.click());
el.importFileInput.addEventListener('change', () => {
  const file = el.importFileInput.files?.[0];
  if (file) importRouteFromFile(file);
  el.importFileInput.value = '';
});

// Drag & Drop GPX / KML / GeoJSON directly onto window
let dragDepth = 0;
window.addEventListener('dragenter', (evt) => {
  if (!isRouteLocked && evt.dataTransfer?.types?.includes('Files')) {
    evt.preventDefault();
    dragDepth++;
    el.dropOverlay.hidden = false;
  }
});
window.addEventListener('dragover', (evt) => {
  if (!isRouteLocked && evt.dataTransfer?.types?.includes('Files')) {
    evt.preventDefault();
  }
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) el.dropOverlay.hidden = true;
});
window.addEventListener('drop', (evt) => {
  evt.preventDefault();
  dragDepth = 0;
  el.dropOverlay.hidden = true;
  if (isRouteLocked) return;
  const file = evt.dataTransfer?.files?.[0];
  if (file) importRouteFromFile(file);
});

// Permalink Share Button (Web Share API + Clipboard fallback)
el.shareBtn.addEventListener('click', async () => {
  const coordsLonLat = getActiveLonLatVertices();
  if (coordsLonLat.length < 2) return;
  const shareUrl = buildShareableUrl({
    coordsLonLat,
    ...getCurrentSettingsSnapshot()
  });
  const title =
    activePlanIndex >= 0 && savedPlans[activePlanIndex]
      ? `✈ ${savedPlans[activePlanIndex].name}`
      : '✈ VFR Flight Plan';

  if (navigator.share && !isFileProtocol) {
    try {
      await navigator.share({ title, url: shareUrl });
      return;
    } catch {
      // user canceled share sheet or fallback to clipboard
    }
  }

  try {
    await navigator.clipboard.writeText(shareUrl);
    const prev = el.shareBtn.textContent;
    el.shareBtn.textContent = 'Link Copied ✓';
    setTimeout(() => {
      el.shareBtn.textContent = prev;
    }, 1800);
  } catch {
    window.prompt('Copy shareable route URL:', shareUrl);
  }
});

// Offline Pre-Flight Pack, PWA Install & Persistent Storage
let deferredInstallPrompt = null;

function isStandalonePwa() {
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
  );
}

async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore storage permission restriction
  }
  return false;
}

async function updatePwaStatusUi() {
  if (isStandalonePwa()) {
    el.installPwaBtn.hidden = true;
    const persisted = await navigator.storage?.persisted?.().catch(() => false);
    el.pwaStatusNote.textContent = persisted
      ? '✓ Running as installed cockpit app · Offline storage protected'
      : '✓ Running as installed cockpit app (full-screen mode)';
    el.pwaStatusNote.hidden = false;
    return;
  }

  el.installPwaBtn.hidden = !deferredInstallPrompt;
  const isIosSafari =
    /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  if (isIosSafari && !isFileProtocol) {
    el.pwaStatusNote.textContent =
      'Tip: Tap Share → Add to Home Screen for full-screen cockpit mode & stronger cache retention.';
    el.pwaStatusNote.hidden = false;
  } else {
    el.pwaStatusNote.hidden = true;
  }
}

window.addEventListener('beforeinstallprompt', (evt) => {
  evt.preventDefault();
  deferredInstallPrompt = evt;
  updatePwaStatusUi();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  requestPersistentStorage();
  updatePwaStatusUi();
});

el.installPwaBtn.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice.catch(() => {});
  deferredInstallPrompt = null;
  updatePwaStatusUi();
});

if (isStandalonePwa()) {
  requestPersistentStorage();
}

async function refreshOfflineCacheCount() {
  const count = await countCachedTiles();
  const wxCount = metarController.getCachedCount();
  const syncAt = metarController.getLastSyncAt();
  const wxPart =
    wxCount > 0
      ? ` · Cached METARs: ${wxCount}${syncAt ? ` (${formatAgeCompact(syncAt) === 'now' ? 'fresh' : `${formatAgeCompact(syncAt)} old`})` : ''}`
      : '';
  el.offlineCacheStatus.textContent = `Cached tiles in browser: ${count}${wxPart}`;
}

el.offlineBtn.addEventListener('click', () => {
  refreshOfflineCacheCount();
  updatePwaStatusUi();
  el.offlineDialog.showModal();
});

el.cacheCorridorBtn.addEventListener('click', async () => {
  const verts = getActiveLonLatVertices();
  const midPt = getReferenceMidpointLonLat();
  const targetPts = verts.length >= 2 ? verts : [midPt];
  const preset = mapController.getActivePreset();
  const includeAero = mapController.isAeroEffective();

  el.cacheCorridorBtn.disabled = true;
  requestPersistentStorage();
  try {
    const res = await cacheRouteCorridorTiles({
      preset,
      includeAero,
      aeroUrl: OFM_AERO_URL,
      lonLatVertices: targetPts,
      onProgress: (done, total) => {
        el.offlineCacheStatus.textContent = `1/2 Caching ${preset.label}${includeAero ? ' + Aero' : ''} (z6–12): ${done} / ${total} tiles…`;
      }
    });

    el.offlineCacheStatus.textContent = '2/2 Caching corridor METARs & 48h winds aloft…';
    const [wxRes, windOk] = await Promise.all([
      metarController.prefetchCorridorMetars(targetPts).catch(() => ({ stationsStored: 0 })),
      fetchAloftWinds(midPt[0], midPt[1]).then(() => true).catch(() => false)
    ]);

    const totalNow = await countCachedTiles();
    const aeroNote = includeAero ? ' (+Aero)' : '';
    const windNote = windOk ? ' · Winds ✓' : '';
    el.offlineCacheStatus.textContent = `Flight-ready: ${res.stored} tiles${aeroNote} · ${wxRes.stationsStored} METARs${windNote} (Total tiles: ${totalNow})`;
  } catch (err) {
    el.offlineCacheStatus.textContent = err.message;
  } finally {
    el.cacheCorridorBtn.disabled = false;
  }
});

el.clearTileCacheBtn.addEventListener('click', async () => {
  await clearCachedTiles();
  await refreshOfflineCacheCount();
});

el.pickFolderBtn.addEventListener('click', () => el.localFolderInput.click());
el.localFolderInput.addEventListener('change', () => {
  const files = el.localFolderInput.files;
  if (!files || files.length === 0) return;
  const indexed = indexPickedTileFiles(files);
  if (indexed === 0) {
    el.folderStatus.textContent = 'No {z}/{x}/{y} image tiles found in folder.';
    return;
  }
  el.folderStatus.textContent = `Loaded ${indexed} local tiles`;

  const pickedPreset = BUILTIN_MAPS.find((m) => m.isPickedFolder);
  if (pickedPreset) {
    if (!mapCatalog.some((m) => m.id === pickedPreset.id)) {
      mapCatalog.unshift(pickedPreset);
      const opt = new Option(`${pickedPreset.label} (${indexed})`, pickedPreset.id);
      el.tileSource.add(opt, 0);
    }
    el.tileSource.value = pickedPreset.id;
    mapController.applyMapPreset(pickedPreset);
    syncAeroToggleState();
    updateChartZoomHint();
    el.offlineDialog.close();
  }
});

// NavLog & Drawer Controls
el.brandSummary.addEventListener('click', () => {
  const uniqueCount = currentGeometry
    ? dedupConsecutiveCoords(currentGeometry.getCoordinates()).length
    : 0;
  if (uniqueCount < 2) return;
  closeMobileControlsDrawer();
  setNavlogVisible(el.navlogPanel.hidden);
});

el.closeLogBtn.addEventListener('click', () => setNavlogVisible(false));

el.expandSheetBtn.addEventListener('click', () => {
  el.navlogPanel.classList.toggle('is-expanded');
  requestAnimationFrame(syncBottomScaleLift);
});

el.mobileParamsBtn.addEventListener('click', () => {
  const open = el.controlsDrawer.classList.toggle('is-open');
  el.mobileParamsBtn.setAttribute('aria-expanded', String(open));
});

// Active Drawing Sketch Buttons
el.undoPointBtn.addEventListener('click', () => {
  if (!isDrawing) return;
  if (uniqueVertexCount <= 1) {
    drawInteraction.abortDrawing();
  } else {
    drawInteraction.removeLastPoint();
  }
});

el.finishDrawBtn.addEventListener('click', () => {
  if (isDrawing && uniqueVertexCount >= 2) {
    drawInteraction.finishDrawing();
  }
});

el.cancelDrawBtn.addEventListener('click', () => {
  if (isDrawing) {
    drawInteraction.abortDrawing();
  }
});

window.addEventListener('keydown', (evt) => {
  if (evt.key === 'Escape' && isDrawing) {
    drawInteraction.abortDrawing();
  }
});

// Right-Edge Stack Buttons
el.zoomInBtn.addEventListener('click', () => {
  const v = map.getView();
  v.animate({ zoom: (v.getZoom() ?? 5) + 1, duration: 180 });
});

el.zoomOutBtn.addEventListener('click', () => {
  const v = map.getView();
  v.animate({ zoom: (v.getZoom() ?? 5) - 1, duration: 180 });
});

el.locateBtn.addEventListener('click', toggleGpsTracking);

el.lockRouteBtn.addEventListener('click', () => {
  if (el.lockRouteBtn.disabled) return;
  setRouteLocked(!isRouteLocked);
});

el.fitRouteBtn.addEventListener('click', () => {
  if (currentGeometry) fitGeometryWithHudPadding(currentGeometry, 11);
});

el.reverseRouteBtn.addEventListener('click', () => {
  if (isRouteLocked) return;
  const feat = routeSource.getFeatures()[0];
  if (!feat) return;
  const reversed = feat.getGeometry().getCoordinates().slice().reverse();
  feat.getGeometry().setCoordinates(reversed);
  currentGeometry = feat.getGeometry();
  registerNewOrUpdatedPlan(getActiveLonLatVertices(), null, activePlanIndex >= 0);
  highlightSource.clear();
  calculateRoute();
});

el.clearRouteBtn.addEventListener('click', () => {
  if (isRouteLocked) return;
  highlightSource.clear();
  routeSource.clear();
  currentGeometry = null;
  setNavlogVisible(false);
  calculateRoute();
});

el.copyCsvBtn.addEventListener('click', async () => {
  if (!currentCsvText || !navigator.clipboard) return;
  try {
    await navigator.clipboard.writeText(currentCsvText);
    const prev = el.copyCsvBtn.textContent;
    el.copyCsvBtn.textContent = 'Copied ✓';
    setTimeout(() => {
      el.copyCsvBtn.textContent = prev;
    }, 1600);
  } catch {
    // clipboard blocked on insecure context
  }
});

// METAR & TAF via NOAA AviationWeather.gov Data API (with offline cached METAR fallback)
function renderOfflineRouteWeatherDialog(kind, lonLatVertices) {
  const { lastSyncAt, stations } = metarController.getCachedCorridorMetars(lonLatVertices);
  const ageStr = lastSyncAt ? formatAgeCompact(lastSyncAt) : '';
  const ageLabel = ageStr ? (ageStr === 'now' ? '<1m ago' : `${ageStr} ago`) : 'never synced';

  if (kind === 'taf') {
    el.offlineWxBanner.textContent = `⚠ Offline mode — AviationWeather.gov TAFs require internet before takeoff. Showing cached corridor METARs below (last synced ${ageLabel}).`;
  } else {
    el.offlineWxBanner.textContent = `⚠ Offline mode — showing ${stations.length} cached corridor METAR station${stations.length === 1 ? '' : 's'} (last synced ${ageLabel}).`;
  }

  el.offlineWxList.innerHTML = '';
  if (stations.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'status-note';
    empty.textContent =
      'No cached METARs along this route yet. Connect to internet before flight and tap Offline → Prepare Route for Offline.';
    el.offlineWxList.appendChild(empty);
  } else {
    for (const st of stations) {
      const card = document.createElement('div');
      card.className = 'offline-wx-item';

      const head = document.createElement('div');
      head.className = 'offline-wx-head';

      const catBadge = document.createElement('span');
      catBadge.className = `metar-cat-badge metar-cat-${st.category.toLowerCase()}`;
      catBadge.textContent = st.category;
      head.appendChild(catBadge);

      const icaoEl = document.createElement('strong');
      icaoEl.className = 'metar-icao';
      icaoEl.textContent = st.icao;
      head.appendChild(icaoEl);

      if (st.siteName) {
        const nameEl = document.createElement('span');
        nameEl.className = 'metar-meta';
        nameEl.textContent = st.siteName;
        head.appendChild(nameEl);
      }

      if (st.windSpdKts !== null && (st.windDirDeg !== null || st.windSpdKts === 0)) {
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'mini-btn mini-btn-accent';
        useBtn.style.marginLeft = 'auto';
        useBtn.textContent = `Use Wind (${st.windDirDeg ?? 0}°/${st.windSpdKts}kt)`;
        useBtn.addEventListener('click', () => {
          applyWindValues(st.windDirDeg ?? 0, st.windSpdKts ?? 0);
          el.offlineWxDialog.close();
        });
        head.appendChild(useBtn);
      }

      const rawEl = document.createElement('div');
      rawEl.className = 'metar-raw-line';
      rawEl.textContent = st.raw;

      card.append(head, rawEl);
      el.offlineWxList.appendChild(card);
    }
  }

  el.offlineWxDialog.showModal();
}

function openRouteWeather(kind) {
  const lonLatVertices = getActiveLonLatVertices();
  if (lonLatVertices.length < 2) return;
  if (navigator.onLine === false) {
    renderOfflineRouteWeatherDialog(kind, lonLatVertices);
    return;
  }
  const bbox = computeRouteBboxString(lonLatVertices, 45);
  const url =
    kind === 'metar'
      ? `https://aviationweather.gov/api/data/metar?bbox=${bbox}&hours=2&format=raw`
      : `https://aviationweather.gov/api/data/taf?bbox=${bbox}&format=raw`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

el.pathWeather.addEventListener('click', () => openRouteWeather('metar'));
el.pathForecast.addEventListener('click', () => openRouteWeather('taf'));

// Dialogs
el.trackAdsb.addEventListener('click', () => {
  const saved = localStorage.getItem(STORAGE_ICAO_KEY) || '';
  el.icaoInput.value = saved;
  el.adsbDialog.showModal();
  el.icaoInput.select();
});

el.adsbForm.addEventListener('submit', (evt) => {
  evt.preventDefault();
  const hex = el.icaoInput.value.trim().toLowerCase();
  if (!hex) return;
  localStorage.setItem(STORAGE_ICAO_KEY, hex);
  el.adsbDialog.close();
  window.open(
    `https://globe.adsbexchange.com/?icao=${encodeURIComponent(hex)}`,
    '_blank',
    'noopener,noreferrer'
  );
});

el.helpBtn.addEventListener('click', () => {
  el.helpDialog.showModal();
});

document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
  btn.addEventListener('click', () => {
    btn.closest('dialog')?.close();
  });
});

[
  el.ioDialog,
  el.planDialog,
  el.windDialog,
  el.offlineDialog,
  el.offlineWxDialog,
  el.adsbDialog,
  el.helpDialog
].forEach((dlg) => {
  dlg.addEventListener('click', (evt) => {
    if (evt.target === dlg) dlg.close();
  });
});

if ('ResizeObserver' in window) {
  new ResizeObserver(() => map.updateSize()).observe(el.map);
  new ResizeObserver(syncBottomScaleLift).observe(el.navlogPanel);
}
window.addEventListener('resize', syncBottomScaleLift);

// --- Initialization ---

populateFlightSelects();
populateMapSelect();
refreshHistorySelect(activePlanIndex >= 0 ? activePlanIndex : 0);

if (urlRouteCoords && urlRouteCoords.length >= 2) {
  const incomingKey = encodeRouteParam(urlRouteCoords);
  const existingIdx = savedPlans.findIndex(
    (p) => encodeRouteParam(p.coordsLonLat) === incomingKey
  );
  if (existingIdx >= 0) {
    loadPlanOntoMap(existingIdx, false);
  } else {
    registerNewOrUpdatedPlan(urlRouteCoords, 'Shared Route', false);
    loadPlanOntoMap(0, true);
  }
} else if (savedPlans.length > 0) {
  loadPlanOntoMap(0, false);
} else {
  calculateRoute();
}

// Register lightweight Service Worker on HTTPS (GitHub Pages) so background tab reloads work offline
if (
  'serviceWorker' in navigator &&
  !import.meta.env.DEV &&
  window.location.protocol === 'https:'
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
