import Feature from 'ol/Feature.js';
import Overlay from 'ol/Overlay.js';
import Point from 'ol/geom/Point.js';
import VectorLayer from 'ol/layer/Vector.js';
import { fromLonLat, transformExtent } from 'ol/proj.js';
import VectorSource from 'ol/source/Vector.js';
import CircleStyle from 'ol/style/Circle.js';
import Fill from 'ol/style/Fill.js';
import Stroke from 'ol/style/Stroke.js';
import Style from 'ol/style/Style.js';
import Text from 'ol/style/Text.js';

import { greatCircleSegments } from './geodesy.js';
import { IEM_ASOS_NETWORKS } from './metar-networks.js';

const IEM_CURRENTS_BASE = 'https://mesonet.agron.iastate.edu/api/1/currents.geojson?network=';
const STORAGE_METAR_CACHE_KEY = 'vfr_planner_metar_cache_v1';
const MAX_PERSISTED_STATIONS = 600;
const CACHE_TTL_MS = 10 * 60 * 1000;
const AUTO_REFRESH_MS = 10 * 60 * 1000;
const STALE_WARN_MS = 35 * 60 * 1000;
const MIN_SPIN_MS = 5000;
const MAX_NETWORKS_PER_VIEW = 16;

export const FLIGHT_CATEGORY_COLORS = {
  VFR: '#22c55e',
  MVFR: '#38bdf8',
  IFR: '#ef4444',
  LIFR: '#e879f9',
  UNKNOWN: '#94a3b8'
};

export function formatAgeCompact(timestampMs) {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
  const diffMs = Math.max(0, Date.now() - timestampMs);
  if (diffMs < 90_000) return 'now';
  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

/**
 * Parse a single raw METAR string into station ID, wind, observation time, and flight category.
 */
export function parseMetarLine(rawLine) {
  const cleaned = (rawLine || '').trim();
  if (!cleaned) return null;

  const idMatch = cleaned.match(/^(?:METAR\s+|SPECI\s+)?([A-Z0-9]{4})\b/);
  if (!idMatch) return null;
  const icao = idMatch[1];

  const mainBody = cleaned.replace(
    /\s+(?:TEMPO|BECMG|NOSIG|PROB\d{2}|RMK)\b.*$/,
    ''
  );

  const timeMatch = mainBody.match(/\b(\d{2})(\d{2})(\d{2})Z\b/);
  const obsTimeUtc = timeMatch ? `${timeMatch[2]}:${timeMatch[3]}Z` : '';

  let windDirDeg = null;
  let windSpdKts = null;
  let windGustKts = null;
  const windMatch = mainBody.match(
    /\b(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)\b/
  );
  if (windMatch) {
    const [, dirStr, spdStr, gustStr, unit] = windMatch;
    const toKts =
      unit === 'MPS' ? 1.943844 : unit === 'KMH' ? 0.539957 : 1;
    windSpdKts = Math.round(Number.parseInt(spdStr, 10) * toKts);
    windGustKts = gustStr
      ? Math.round(Number.parseInt(gustStr, 10) * toKts)
      : null;
    if (dirStr !== 'VRB') {
      windDirDeg = Number.parseInt(dirStr, 10);
    }
  }

  const category = evaluateFlightCategory(mainBody);

  return {
    icao,
    raw: cleaned,
    obsTimeUtc,
    windDirDeg,
    windSpdKts,
    windGustKts,
    category
  };
}

function evaluateFlightCategory(body) {
  const isCavok = /\bCAVOK\b/.test(body);

  let ceilingFt = Number.POSITIVE_INFINITY;
  const cloudRegex = /\b(?:BKN|OVC|VV)(\d{3})\b/g;
  let m;
  while ((m = cloudRegex.exec(body)) !== null) {
    const ft = Number.parseInt(m[1], 10) * 100;
    if (ft < ceilingFt) ceilingFt = ft;
  }

  let visMeters = null;
  if (isCavok) {
    visMeters = 10000;
  } else {
    const smMixed = body.match(/\b(\d+)\s+(\d+)\/(\d+)SM\b/);
    const smFrac = body.match(/\bM?(\d+)\/(\d+)SM\b/);
    const smWhole = body.match(/\bP?(\d+)SM\b/);

    if (smMixed) {
      const miles =
        Number(smMixed[1]) + Number(smMixed[2]) / Math.max(1, Number(smMixed[3]));
      visMeters = miles * 1609.34;
    } else if (smFrac) {
      const miles = Number(smFrac[1]) / Math.max(1, Number(smFrac[2]));
      visMeters = miles * 1609.34;
    } else if (smWhole) {
      visMeters = Number(smWhole[1]) * 1609.34;
    } else {
      const afterTime = body.replace(/^.*?\b\d{6}Z\b/, '');
      const mVis = afterTime.match(/(?:^|\s)(\d{4})(?:\s|[A-Z]{1,2}\s|$)/);
      if (mVis) {
        const val = Number.parseInt(mVis[1], 10);
        visMeters = val === 9999 ? 10000 : val;
      }
    }
  }

  const hasSkyInfo =
    isCavok ||
    Number.isFinite(ceilingFt) ||
    /\b(?:SKC|CLR|NSC|NCD|FEW\d{3}|SCT\d{3})\b/.test(body);

  if (visMeters === null && !hasSkyInfo) {
    return 'UNKNOWN';
  }

  const effVis = visMeters ?? 10000;

  if (ceilingFt < 500 || effVis < 1600) return 'LIFR';
  if (ceilingFt < 1000 || effVis < 5000) return 'IFR';
  if (ceilingFt <= 3000 || effVis <= 8000) return 'MVFR';
  return 'VFR';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Compute shortest off-track distance (in NM) and along-track distance (in NM from departure)
 * from a point [ptLon, ptLat] to a great-circle route polyline.
 */
export function computeCorridorMetricsNm(ptLon, ptLat, lonLatVertices) {
  if (!Array.isArray(lonLatVertices) || lonLatVertices.length === 0) {
    return { offTrackNm: Infinity, alongNm: 0 };
  }
  if (lonLatVertices.length === 1) {
    const [lon0, lat0] = lonLatVertices[0];
    const cosLat = Math.cos((((ptLat + lat0) * 0.5) * Math.PI) / 180);
    const dxNm = (ptLon - lon0) * 60 * cosLat;
    const dyNm = (ptLat - lat0) * 60;
    return { offTrackNm: Math.hypot(dxNm, dyNm), alongNm: 0 };
  }

  const densePts = [];
  for (let i = 0; i < lonLatVertices.length - 1; i++) {
    const segs = greatCircleSegments(lonLatVertices[i], lonLatVertices[i + 1], 16);
    for (const seg of segs) {
      for (let j = 0; j < seg.length; j++) {
        if (densePts.length === 0 || j > 0) densePts.push(seg[j]);
      }
    }
  }

  let bestOffNm = Infinity;
  let bestAlongNm = 0;
  let cumNm = 0;

  for (let i = 0; i < densePts.length - 1; i++) {
    const [lonA, latA] = densePts[i];
    const [lonB, latB] = densePts[i + 1];
    // Skip antimeridian jump discontinuity if any
    if (Math.abs(lonB - lonA) > 90) continue;

    const cosLat = Math.cos((((latA + latB + ptLat) / 3) * Math.PI) / 180);
    const bx = (lonB - lonA) * 60 * cosLat;
    const by = (latB - latA) * 60;
    const px = (ptLon - lonA) * 60 * cosLat;
    const py = (ptLat - latA) * 60;

    const segLenSq = bx * bx + by * by;
    const segLen = Math.sqrt(segLenSq);
    const t =
      segLenSq > 1e-9
        ? Math.max(0, Math.min(1, (px * bx + py * by) / segLenSq))
        : 0;

    const offNm = Math.hypot(px - t * bx, py - t * by);
    if (offNm < bestOffNm) {
      bestOffNm = offNm;
      bestAlongNm = cumNm + t * segLen;
    }
    cumNm += segLen;
  }

  return { offTrackNm: bestOffNm, alongNm: bestAlongNm };
}

function findVisibleNetworks(viewExtentLonLat, maxNets = MAX_NETWORKS_PER_VIEW) {
  const [vMinLon, vMinLat, vMaxLon, vMaxLat] = viewExtentLonLat;
  const centerLon = (vMinLon + vMaxLon) / 2;
  const centerLat = (vMinLat + vMaxLat) / 2;
  const pad = 1.2;

  const hits = [];
  for (const [netId, minLon, minLat, maxLon, maxLat] of IEM_ASOS_NETWORKS) {
    const overlaps =
      minLon - pad <= vMaxLon &&
      maxLon + pad >= vMinLon &&
      minLat - pad <= vMaxLat &&
      maxLat + pad >= vMinLat;
    if (overlaps) {
      const nLon = (minLon + maxLon) / 2;
      const nLat = (minLat + maxLat) / 2;
      const distSq = (nLon - centerLon) ** 2 + (nLat - centerLat) ** 2;
      hits.push({ netId, distSq });
    }
  }

  hits.sort((a, b) => a.distSq - b.distSq);
  return hits.slice(0, maxNets).map((h) => h.netId);
}

/**
 * Create the interactive OpenLayers METAR station layer + hover/click popup controller
 * powered by Public Domain Iowa Environmental Mesonet (Iowa State University),
 * with localStorage persistence and offline/staleness age indicators.
 */
export function createMetarMapController(
  map,
  { onApplyWind, canInterceptClick, onQueryingChange, onStatusChange }
) {
  const metarSource = new VectorSource({
    attributions: [
      'METAR &copy; <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noopener">IEM / Iowa State Univ.</a>'
    ]
  });

  const smallDotCache = new Map();
  const mediumDotCache = new Map();

  function getDotStyle(category, radius, strokeWidth) {
    const cache = radius <= 5.5 ? smallDotCache : mediumDotCache;
    if (cache.has(category)) return cache.get(category);
    const color =
      FLIGHT_CATEGORY_COLORS[category] || FLIGHT_CATEGORY_COLORS.UNKNOWN;
    const style = new Style({
      image: new CircleStyle({
        radius,
        fill: new Fill({ color }),
        stroke: new Stroke({ color: '#0f172a', width: strokeWidth })
      })
    });
    cache.set(category, style);
    return style;
  }

  const metarLayer = new VectorLayer({
    source: metarSource,
    visible: false,
    declutter: true,
    style: (feature, resolution) => {
      const cat = feature.get('category') || 'UNKNOWN';
      if (resolution > 2200) {
        return getDotStyle(cat, 5, 1.4);
      }
      if (resolution > 950) {
        return getDotStyle(cat, 6.5, 1.8);
      }

      const color =
        FLIGHT_CATEGORY_COLORS[cat] || FLIGHT_CATEGORY_COLORS.UNKNOWN;
      return new Style({
        image: new CircleStyle({
          radius: 7.5,
          fill: new Fill({ color }),
          stroke: new Stroke({ color: '#0f172a', width: 2 })
        }),
        text: new Text({
          text: feature.get('icao'),
          offsetY: 15,
          font: '700 11px ui-monospace, SFMono-Regular, Consolas, monospace',
          fill: new Fill({ color: '#f8fafc' }),
          stroke: new Stroke({ color: 'rgba(15, 23, 42, 0.92)', width: 3.5 })
        })
      });
    }
  });

  const popupEl = document.createElement('div');
  popupEl.className = 'metar-popup metar-popup-hidden';
  const popupOverlay = new Overlay({
    element: popupEl,
    offset: [0, -12],
    positioning: 'bottom-center',
    stopEvent: true
  });
  map.addOverlay(popupOverlay);

  // Persisted station store: icao -> { icao, lon, lat, raw, siteName, savedAt }
  const persistedRecords = new Map();
  let lastOnlineSyncAt = 0;
  let lastFetchFailed = false;
  let persistDebounceTimer = null;

  let enabled = false;
  let pinnedFeature = null;
  const networkCacheTime = new Map();
  const inFlightNetworks = new Set();
  let moveTimer = null;
  let autoRefreshTimer = null;
  let ageTickerTimer = null;
  let spinUntil = 0;
  let spinStopTimer = null;
  let isSpinning = false;

  function upsertFeatureFromRecord(rec) {
    const parsed = parseMetarLine(rec.raw);
    if (!parsed) return false;
    const id = rec.icao || parsed.icao;
    const olFeat = new Feature({
      geometry: new Point(fromLonLat([rec.lon, rec.lat])),
      ...parsed,
      icao: id,
      siteName: rec.siteName || '',
      lon: rec.lon,
      lat: rec.lat,
      savedAt: rec.savedAt || lastOnlineSyncAt
    });
    olFeat.setId(id);
    const existing = metarSource.getFeatureById(id);
    if (existing) metarSource.removeFeature(existing);
    metarSource.addFeature(olFeat);
    return true;
  }

  function hydratePersistedCache() {
    if (typeof localStorage === 'undefined') return;
    try {
      const rawJson = localStorage.getItem(STORAGE_METAR_CACHE_KEY);
      if (!rawJson) return;
      const data = JSON.parse(rawJson);
      if (Number.isFinite(data?.lastSyncAt)) {
        lastOnlineSyncAt = data.lastSyncAt;
      }
      if (Array.isArray(data?.stations)) {
        for (const row of data.stations) {
          const [icao, lon, lat, raw, siteName, savedAt] = row;
          if (icao && Number.isFinite(lon) && Number.isFinite(lat) && raw) {
            persistedRecords.set(icao, {
              icao,
              lon,
              lat,
              raw,
              siteName: siteName || '',
              savedAt: savedAt || lastOnlineSyncAt
            });
          }
        }
      }
    } catch {
      // ignore corrupted cache
    }
  }

  function scheduleSaveMetarCache() {
    if (typeof localStorage === 'undefined') return;
    if (persistDebounceTimer) clearTimeout(persistDebounceTimer);
    persistDebounceTimer = setTimeout(() => {
      try {
        const sorted = [...persistedRecords.values()]
          .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
          .slice(0, MAX_PERSISTED_STATIONS);

        if (persistedRecords.size > MAX_PERSISTED_STATIONS) {
          persistedRecords.clear();
          for (const rec of sorted) persistedRecords.set(rec.icao, rec);
        }

        const payload = {
          lastSyncAt: lastOnlineSyncAt,
          stations: sorted.map((r) => [
            r.icao,
            Number(r.lon.toFixed(4)),
            Number(r.lat.toFixed(4)),
            r.raw,
            r.siteName || '',
            r.savedAt || lastOnlineSyncAt
          ])
        };
        localStorage.setItem(STORAGE_METAR_CACHE_KEY, JSON.stringify(payload));
      } catch {
        // ignore storage quota errors
      }
    }, 350);
  }

  hydratePersistedCache();

  function emitStatus() {
    const isBrowserOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    const isOffline = isBrowserOffline || lastFetchFailed;
    const ageMs = lastOnlineSyncAt > 0 ? Date.now() - lastOnlineSyncAt : Infinity;
    const isStale = ageMs >= STALE_WARN_MS;
    const ageTxt = formatAgeCompact(lastOnlineSyncAt);

    let label = '';
    if (lastOnlineSyncAt > 0) {
      if (isOffline) {
        label = `Offline · ${ageTxt === 'now' ? '<1m' : ageTxt} old`;
      } else if (isStale) {
        label = `Stale · ${ageTxt}`;
      } else {
        label = ageTxt === 'now' ? 'Live' : `${ageTxt} ago`;
      }
    } else if (isOffline) {
      label = 'Offline';
    }

    onStatusChange?.({
      label,
      isWarning: Boolean(isOffline || isStale),
      lastSyncAt: lastOnlineSyncAt,
      stationCount: persistedRecords.size
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      lastFetchFailed = false;
      emitStatus();
      if (enabled) loadVisibleNetworks(true);
    });
    window.addEventListener('offline', () => {
      emitStatus();
    });
  }

  function beginQuerySpin() {
    spinUntil = Math.max(spinUntil, Date.now() + MIN_SPIN_MS);
    if (spinStopTimer) {
      clearTimeout(spinStopTimer);
      spinStopTimer = null;
    }
    if (!isSpinning) {
      isSpinning = true;
      onQueryingChange?.(true);
    }
  }

  function checkStopQuerySpin() {
    if (inFlightNetworks.size > 0) return;
    const remaining = spinUntil - Date.now();
    if (remaining > 0) {
      if (spinStopTimer) clearTimeout(spinStopTimer);
      spinStopTimer = setTimeout(() => {
        spinStopTimer = null;
        checkStopQuerySpin();
      }, remaining);
      return;
    }
    if (isSpinning) {
      isSpinning = false;
      onQueryingChange?.(false);
    }
  }

  function renderPopup(feature, isPinned) {
    const icao = feature.get('icao');
    const siteName = feature.get('siteName') || '';
    const cat = feature.get('category');
    const raw = feature.get('raw');
    const obsTime = feature.get('obsTimeUtc');
    const savedAt = feature.get('savedAt') || lastOnlineSyncAt;
    const windDir = feature.get('windDirDeg');
    const windSpd = feature.get('windSpdKts');
    const windGust = feature.get('windGustKts');

    let windSummary = '';
    if (windSpd !== null) {
      const dirPart =
        windDir !== null ? `${String(windDir).padStart(3, '0')}°` : 'VRB';
      const gustPart = windGust ? `G${windGust}` : '';
      windSummary = `${dirPart}/${windSpd}${gustPart}kt`;
    }

    const isOfflineOrStale =
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      lastFetchFailed ||
      (savedAt > 0 && Date.now() - savedAt > 20 * 60_000);
    const savedAge = savedAt > 0 ? formatAgeCompact(savedAt) : '';
    const staleNote =
      isOfflineOrStale && savedAge
        ? `<span class="metar-stale-tag">cached ${savedAge === 'now' ? '<1m' : `${savedAge} ago`}</span>`
        : '';

    const canApplyWind = windSpd !== null && (windDir !== null || windSpd === 0);

    popupEl.className = `metar-popup ${isPinned ? 'is-pinned' : 'is-hover'}`;
    popupEl.innerHTML = `
      <div class="metar-popup-head">
        <span class="metar-cat-badge metar-cat-${cat.toLowerCase()}">${escapeHtml(cat)}</span>
        <strong class="metar-icao">${escapeHtml(icao)}</strong>
        ${siteName ? `<span class="metar-meta">${escapeHtml(siteName)}</span>` : ''}
        ${obsTime ? `<span class="metar-meta">${escapeHtml(obsTime)}</span>` : ''}
        ${staleNote}
        ${windSummary ? `<span class="metar-wind">${escapeHtml(windSummary)}</span>` : ''}
        ${isPinned ? '<button type="button" class="metar-close-btn" data-metar-close aria-label="Close">✕</button>' : ''}
      </div>
      <div class="metar-raw-line">${escapeHtml(raw)}</div>
      ${
        isPinned
          ? `<div class="metar-popup-actions">
              ${
                canApplyWind
                  ? `<button type="button" class="mini-btn mini-btn-accent" data-metar-apply-wind>Apply Wind (${windDir ?? 0}° / ${windSpd} kt)</button>`
                  : ''
              }
              <button type="button" class="mini-btn" data-metar-copy>Copy</button>
            </div>`
          : '<div class="metar-popup-hint">Click station to pin or apply wind</div>'
      }
    `;

    popupOverlay.setPosition(feature.getGeometry().getCoordinates());

    if (isPinned) {
      popupEl
        .querySelector('[data-metar-close]')
        ?.addEventListener('click', () => clearPopup(true));

      popupEl
        .querySelector('[data-metar-apply-wind]')
        ?.addEventListener('click', () => {
          onApplyWind?.(windDir ?? 0, windSpd ?? 0);
          clearPopup(true);
        });

      const copyBtn = popupEl.querySelector('[data-metar-copy]');
      copyBtn?.addEventListener('click', async () => {
        try {
          await navigator.clipboard?.writeText(raw);
          copyBtn.textContent = 'Copied ✓';
        } catch {
          // ignore
        }
      });
    }
  }

  function clearPopup(unpin = false) {
    if (pinnedFeature && !unpin) return;
    pinnedFeature = null;
    popupEl.className = 'metar-popup metar-popup-hidden';
    popupOverlay.setPosition(undefined);
  }

  map.on('pointermove', (evt) => {
    if (!enabled || evt.dragging) return;
    const hit = map.forEachFeatureAtPixel(
      evt.pixel,
      (feat) => feat,
      {
        layerFilter: (l) => l === metarLayer,
        hitTolerance: 7
      }
    );

    const targetEl = map.getTargetElement();
    if (targetEl && (!canInterceptClick || canInterceptClick())) {
      targetEl.style.cursor = hit ? 'pointer' : '';
    }

    if (pinnedFeature) return;

    if (hit) {
      renderPopup(hit, false);
    } else {
      clearPopup(false);
    }
  });

  map.on('singleclick', (evt) => {
    if (!enabled) return;
    if (canInterceptClick && !canInterceptClick()) return;

    const hit = map.forEachFeatureAtPixel(
      evt.pixel,
      (feat) => feat,
      {
        layerFilter: (l) => l === metarLayer,
        hitTolerance: 12
      }
    );

    if (hit) {
      pinnedFeature = hit;
      renderPopup(hit, true);
    } else if (pinnedFeature) {
      clearPopup(true);
    }
  });

  async function fetchNetwork(netId) {
    if (inFlightNetworks.has(netId)) return 0;
    inFlightNetworks.add(netId);
    beginQuerySpin();
    let count = 0;
    try {
      const res = await fetch(
        `${IEM_CURRENTS_BASE}${encodeURIComponent(netId)}`,
        { cache: 'no-store' }
      );
      if (!res.ok) {
        lastFetchFailed = true;
        emitStatus();
        return 0;
      }
      const geojson = await res.json();
      const now = Date.now();
      networkCacheTime.set(netId, now);
      lastOnlineSyncAt = now;
      lastFetchFailed = false;

      for (const feat of geojson.features || []) {
        const props = feat.properties || {};
        const raw = props.raw;
        const coords = feat.geometry?.coordinates;
        if (!raw || !Array.isArray(coords) || coords.length < 2) continue;

        const parsed = parseMetarLine(raw);
        if (!parsed) continue;

        const id = parsed.icao || String(props.station || '').toUpperCase();
        const rec = {
          icao: id,
          lon: coords[0],
          lat: coords[1],
          raw,
          siteName: props.name || '',
          savedAt: now
        };
        persistedRecords.set(id, rec);
        if (upsertFeatureFromRecord(rec)) count++;
      }

      if (count > 0) scheduleSaveMetarCache();
      emitStatus();
      return count;
    } catch (err) {
      lastFetchFailed = true;
      emitStatus();
      console.warn(`METAR network ${netId} load failed:`, err);
      return 0;
    } finally {
      inFlightNetworks.delete(netId);
      checkStopQuerySpin();
    }
  }

  async function loadVisibleNetworks(force = false) {
    if (!enabled) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      lastFetchFailed = true;
      emitStatus();
      if (force) {
        beginQuerySpin();
        checkStopQuerySpin();
      }
      return;
    }

    const size = map.getSize();
    if (!size) return;
    const ext3857 = map.getView().calculateExtent(size);
    const extLonLat = transformExtent(
      ext3857,
      map.getView().getProjection(),
      'EPSG:4326'
    );

    const visibleNets = findVisibleNetworks(extLonLat);
    const now = Date.now();
    const toFetch = visibleNets.filter(
      (netId) =>
        force ||
        !networkCacheTime.has(netId) ||
        now - networkCacheTime.get(netId) > CACHE_TTL_MS
    );

    if (force && toFetch.length === 0) {
      beginQuerySpin();
      checkStopQuerySpin();
      emitStatus();
      return;
    }

    await Promise.all(toFetch.map((netId) => fetchNetwork(netId)));
  }

  map.on('moveend', () => {
    if (!enabled) return;
    if (moveTimer) clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      loadVisibleNetworks(false);
    }, 220);
  });

  document.addEventListener('visibilitychange', () => {
    if (enabled && document.visibilityState === 'visible') {
      emitStatus();
      loadVisibleNetworks(false);
    }
  });

  async function setEnabled(nextEnabled) {
    enabled = Boolean(nextEnabled);
    metarLayer.setVisible(enabled);
    if (!enabled) {
      if (autoRefreshTimer) {
        clearInterval(autoRefreshTimer);
        autoRefreshTimer = null;
      }
      if (ageTickerTimer) {
        clearInterval(ageTickerTimer);
        ageTickerTimer = null;
      }
      if (spinStopTimer) {
        clearTimeout(spinStopTimer);
        spinStopTimer = null;
      }
      spinUntil = 0;
      if (isSpinning) {
        isSpinning = false;
        onQueryingChange?.(false);
      }
      clearPopup(true);
      const targetEl = map.getTargetElement();
      if (targetEl) targetEl.style.cursor = '';
      return { enabled: false };
    }

    // Immediately restore any locally persisted stations (vital for offline reloads)
    if (metarSource.getFeatures().length === 0 && persistedRecords.size > 0) {
      for (const rec of persistedRecords.values()) {
        upsertFeatureFromRecord(rec);
      }
    }
    emitStatus();

    if (!autoRefreshTimer) {
      autoRefreshTimer = setInterval(() => {
        if (enabled) refresh();
      }, AUTO_REFRESH_MS);
    }
    if (!ageTickerTimer) {
      ageTickerTimer = setInterval(() => {
        if (enabled) emitStatus();
      }, 30_000);
    }

    await loadVisibleNetworks(false);
    return { enabled: true };
  }

  async function refresh() {
    networkCacheTime.clear();
    beginQuerySpin();
    await loadVisibleNetworks(true);
    checkStopQuerySpin();
  }

  /**
   * Prefetch and persist all METAR stations covering a route corridor for offline flight.
   */
  async function prefetchCorridorMetars(lonLatVertices) {
    if (!Array.isArray(lonLatVertices) || lonLatVertices.length === 0) {
      return { networksFetched: 0, stationsStored: 0 };
    }
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (const [lon, lat] of lonLatVertices) {
      if (lon < minLon) minLon = lon;
      if (lat < minLat) minLat = lat;
      if (lon > maxLon) maxLon = lon;
      if (lat > maxLat) maxLat = lat;
    }
    const pad = 0.7;
    const nets = findVisibleNetworks(
      [minLon - pad, minLat - pad, maxLon + pad, maxLat + pad],
      18
    );
    const counts = await Promise.all(nets.map((netId) => fetchNetwork(netId)));
    return {
      networksFetched: nets.length,
      stationsStored: counts.reduce((acc, n) => acc + n, 0)
    };
  }

  /**
   * Return locally cached METAR observations within `corridorNm` (default 45 NM)
   * of the actual great-circle route legs, ordered from departure to destination.
   */
  function getCachedCorridorMetars(lonLatVertices, corridorNm = 45) {
    if (!Array.isArray(lonLatVertices) || lonLatVertices.length === 0) {
      return { lastSyncAt: lastOnlineSyncAt, stations: [] };
    }
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (const [lon, lat] of lonLatVertices) {
      if (lon < minLon) minLon = lon;
      if (lat < minLat) minLat = lat;
      if (lon > maxLon) maxLon = lon;
      if (lat > maxLat) maxLat = lat;
    }
    const coarseLatPad = corridorNm / 55;
    const midLat = (minLat + maxLat) * 0.5;
    const coarseLonPad =
      corridorNm / Math.max(12, 55 * Math.cos((midLat * Math.PI) / 180));

    const matches = [];
    for (const rec of persistedRecords.values()) {
      if (
        rec.lon < minLon - coarseLonPad ||
        rec.lon > maxLon + coarseLonPad ||
        rec.lat < minLat - coarseLatPad ||
        rec.lat > maxLat + coarseLatPad
      ) {
        continue;
      }
      const { offTrackNm, alongNm } = computeCorridorMetricsNm(
        rec.lon,
        rec.lat,
        lonLatVertices
      );
      if (offTrackNm > corridorNm) continue;

      const parsed = parseMetarLine(rec.raw);
      if (parsed) {
        matches.push({
          ...parsed,
          siteName: rec.siteName || '',
          savedAt: rec.savedAt || lastOnlineSyncAt,
          offTrackNm: Math.round(offTrackNm),
          alongNm: Math.round(alongNm)
        });
      }
    }

    matches.sort((a, b) => a.alongNm - b.alongNm || a.offTrackNm - b.offTrackNm);
    return { lastSyncAt: lastOnlineSyncAt, stations: matches };
  }

  return {
    layer: metarLayer,
    setEnabled,
    refresh,
    prefetchCorridorMetars,
    getCachedCorridorMetars,
    getLastSyncAt: () => lastOnlineSyncAt,
    getCachedCount: () => persistedRecords.size,
    isEnabled: () => enabled,
    clearPopup: () => clearPopup(true)
  };
}
