/**
 * Offline World Magnetic Model (WMM2025, Epoch 2025.0–2030.0, N=4 spherical harmonics)
 * Public Domain NOAA / NCEI coefficients + Open-Meteo Aloft Wind helper.
 */

import { greatCircleSegments } from './geodesy.js';

const WMM_EPOCH = 2025.0;
const WGS84_A = 6378.137; // semi-major axis km
const WGS84_E2 = 0.00669437999014; // first eccentricity squared
const GEOMAG_RE = 6371.2; // geomagnetic reference radius km
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

// Official NOAA WMM2025 main-field (g, h in nT) & secular-variation (dg, dh in nT/yr) up to degree N=8
const WMM2025_COEFFS = [
  [1, 0, -29351.8, 0.0, 12.0, 0.0],
  [1, 1, -1410.8, 4545.4, 9.7, -21.5],
  [2, 0, -2556.6, 0.0, -11.6, 0.0],
  [2, 1, 2951.1, -3133.6, -5.2, -27.7],
  [2, 2, 1649.3, -815.1, -8.0, -12.1],
  [3, 0, 1361.0, 0.0, -1.3, 0.0],
  [3, 1, -2404.1, -56.6, -4.2, 4.0],
  [3, 2, 1243.8, 237.5, 0.4, -0.3],
  [3, 3, 453.6, -549.5, -15.6, -4.1],
  [4, 0, 895.0, 0.0, -1.6, 0.0],
  [4, 1, 799.5, 278.6, -2.4, -1.1],
  [4, 2, 55.7, -133.9, -6.0, 4.1],
  [4, 3, -281.1, 212.0, 5.6, 1.6],
  [4, 4, 12.1, -375.6, -7.0, -4.4],
  [5, 0, -233.2, 0.0, 0.6, 0.0],
  [5, 1, 368.9, 45.4, 1.4, -0.5],
  [5, 2, 187.2, 220.2, 0.0, 2.2],
  [5, 3, -138.7, -122.9, 0.6, 0.4],
  [5, 4, -142.0, 43.0, 2.2, 1.7],
  [5, 5, 20.9, 106.1, 0.9, 1.9],
  [6, 0, 64.4, 0.0, -0.2, 0.0],
  [6, 1, 63.8, -18.4, -0.4, 0.3],
  [6, 2, 76.9, 16.8, 0.9, -1.6],
  [6, 3, -115.7, 48.8, 1.2, -0.4],
  [6, 4, -40.9, -59.8, -0.9, 0.9],
  [6, 5, 14.9, 10.9, 0.3, 0.7],
  [6, 6, -60.7, 72.7, 0.9, 0.9],
  [7, 0, 79.5, 0.0, -0.1, 0.0],
  [7, 1, -77.0, -48.9, -0.1, 0.6],
  [7, 2, -8.8, -14.4, -0.1, 0.5],
  [7, 3, 59.3, -1.0, 0.5, -0.8],
  [7, 4, 15.8, 23.4, -0.1, 0.0],
  [7, 5, 2.5, -7.4, -0.8, -1.0],
  [7, 6, -11.1, -25.1, -0.8, 0.6],
  [7, 7, 14.2, -2.3, 0.8, -0.2],
  [8, 0, 23.2, 0.0, -0.1, 0.0],
  [8, 1, 10.8, 7.1, 0.2, -0.2],
  [8, 2, -17.5, -12.6, 0.0, 0.5],
  [8, 3, 2.0, 11.4, 0.5, -0.4],
  [8, 4, -21.7, -9.7, -0.1, 0.4],
  [8, 5, 16.9, 12.7, 0.3, -0.5],
  [8, 6, 15.0, 0.7, 0.2, -0.6],
  [8, 7, -16.8, -5.2, 0.0, 0.3],
  [8, 8, 0.9, 3.9, 0.2, 0.2]
];

const MAX_DEG = 8;

/**
 * Compute magnetic declination in degrees (+East, -West) at [lon, lat] (EPSG:4326)
 * using WMM2025 spherical harmonics. Purely offline, zero network calls.
 */
export function computeMagneticDeclination(lonDeg, latDeg, altKm = 0.3, date = new Date()) {
  const clampedLat = Math.max(-89.5, Math.min(89.5, latDeg));
  const lonRad = lonDeg * DEG_TO_RAD;
  const latRad = clampedLat * DEG_TO_RAD;

  const yearFrac =
    date.getUTCFullYear() +
    (date.getUTCMonth() * 30.4375 + date.getUTCDate()) / 365.25;
  const dt = Math.max(-1, Math.min(7, yearFrac - WMM_EPOCH));

  // Geodetic (lon, lat, alt) -> Geocentric spherical (r, phi', lambda)
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const rc = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const xp = (rc + altKm) * cosLat;
  const zp = (rc * (1 - WGS84_E2) + altKm) * sinLat;
  const r = Math.hypot(xp, zp);
  const phiGeocentric = Math.asin(zp / r);

  // Co-latitude theta = 90° - phi'
  const sinPhi = Math.sin(phiGeocentric);
  const cosPhi = Math.cos(phiGeocentric);
  // In standard geomagnetism: x = sin(phi') = cos(colatitude), sin(theta) = cos(phi')
  const sinTheta = Math.max(1e-8, cosPhi);
  const cosTheta = sinPhi;

  // Compute Schmidt semi-normalized associated Legendre P_n^m(cosTheta) and dP_n^m / dTheta
  const P = Array.from({ length: MAX_DEG + 1 }, () => new Float64Array(MAX_DEG + 1));
  const dP = Array.from({ length: MAX_DEG + 1 }, () => new Float64Array(MAX_DEG + 1));
  P[0][0] = 1.0;
  dP[0][0] = 0.0;

  // Gauss-normalized recurrence first, then convert to Schmidt semi-normalized
  for (let n = 1; n <= MAX_DEG; n++) {
    P[n][n] = sinTheta * P[n - 1][n - 1];
    dP[n][n] = sinTheta * dP[n - 1][n - 1] + cosTheta * P[n - 1][n - 1];

    for (let m = 0; m < n; m++) {
      if (n === 1) {
        P[1][0] = cosTheta * P[0][0];
        dP[1][0] = cosTheta * dP[0][0] - sinTheta * P[0][0];
      } else {
        const k = ((n - 1) * (n - 1) - m * m) / ((2 * n - 1) * (2 * n - 3));
        P[n][m] = cosTheta * P[n - 1][m] - k * P[n - 2][m];
        dP[n][m] =
          cosTheta * dP[n - 1][m] - sinTheta * P[n - 1][m] - k * dP[n - 2][m];
      }
    }
  }

  // Apply Schmidt quasi-normalization factors S_{n,m}
  const S = Array.from({ length: MAX_DEG + 1 }, () => new Float64Array(MAX_DEG + 1));
  S[0][0] = 1.0;
  for (let n = 1; n <= MAX_DEG; n++) {
    S[n][0] = S[n - 1][0] * ((2 * n - 1) / n);
    for (let m = 1; m <= n; m++) {
      S[n][m] =
        S[n][m - 1] *
        Math.sqrt(((n - m + 1) * (m === 1 ? 2 : 1)) / (n + m));
    }
  }
  for (let n = 1; n <= MAX_DEG; n++) {
    for (let m = 0; m <= n; m++) {
      P[n][m] *= S[n][m];
      dP[n][m] *= S[n][m];
    }
  }

  // Sum spherical harmonic magnetic field vector in geocentric frame (Br, Btheta, Bphi)
  let Br = 0;
  let Btheta = 0;
  let Bphi = 0;

  for (const [n, m, g0, h0, dg, dh] of WMM2025_COEFFS) {
    const g = g0 + dt * dg;
    const h = h0 + dt * dh;
    const ratio = (GEOMAG_RE / r) ** (n + 2);
    const cosMLon = Math.cos(m * lonRad);
    const sinMLon = Math.sin(m * lonRad);
    const ghCosSin = g * cosMLon + h * sinMLon;

    Br += (n + 1) * ratio * ghCosSin * P[n][m];
    Btheta += -ratio * ghCosSin * dP[n][m];
    if (m > 0) {
      Bphi += (ratio * m * (g * sinMLon - h * cosMLon) * P[n][m]) / sinTheta;
    }
  }

  // Rotate from geocentric (phi') to geodetic (lat) local tangent frame (North X, East Y)
  const Xprime = -Btheta;
  const Zprime = -Br;
  const psi = phiGeocentric - latRad;
  const X = Xprime * Math.cos(psi) - Zprime * Math.sin(psi);
  const Y = Bphi;

  return Math.atan2(Y, X) * RAD_TO_DEG;
}

const STORAGE_WINDS_CACHE_KEY = 'vfr_planner_winds_cache_v1';
const MAX_CACHED_WIND_POINTS = 14;

const WMO_WEATHER_LABELS = {
  0: 'Clear',
  1: 'Mainly clear',
  2: 'SCT clouds',
  3: 'OVC clouds',
  45: 'Fog',
  48: 'Rime fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Heavy drizzle',
  56: 'Frz drizzle',
  57: 'Frz drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  66: 'Frz rain',
  67: 'Frz rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Rain showers',
  81: 'Showers',
  82: 'Heavy showers',
  85: 'Snow showers',
  86: 'Heavy snow shwrs',
  95: 'Thunderstorm',
  96: 'TS + hail',
  99: 'Heavy TS + hail'
};

function approxDistKm(lon1, lat1, lon2, lat2) {
  const cosLat = Math.cos((((lat1 + lat2) * 0.5) * Math.PI) / 180);
  return Math.hypot((lon2 - lon1) * cosLat * 111.32, (lat2 - lat1) * 111.32);
}

function loadWindsCache() {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_WINDS_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveWindsCacheEntry(entry) {
  if (typeof localStorage === 'undefined') return;
  try {
    const list = loadWindsCache().filter(
      (item) =>
        Math.abs(item.lon - entry.lon) > 0.08 ||
        Math.abs(item.lat - entry.lat) > 0.08
    );
    list.unshift(entry);
    localStorage.setItem(
      STORAGE_WINDS_CACHE_KEY,
      JSON.stringify(list.slice(0, MAX_CACHED_WIND_POINTS))
    );
  } catch {
    // ignore storage quota errors
  }
}

function findNearestCachedWindEntry(lon, lat, maxDistKm = 350) {
  const list = loadWindsCache();
  let best = null;
  let bestDistKm = Infinity;
  for (const item of list) {
    if (!item?.hourly?.time?.length) continue;
    const distKm = approxDistKm(lon, lat, item.lon, item.lat);
    if (distKm <= maxDistKm && distKm < bestDistKm) {
      bestDistKm = distKm;
      best = item;
    }
  }
  return best;
}

function findCurrentHourIndex(times) {
  if (!Array.isArray(times) || times.length === 0) return 0;
  const nowUtcHour = new Date().toISOString().slice(0, 13) + ':00';
  let idx = times.indexOf(nowUtcHour);
  if (idx < 0) {
    const nowMs = Date.now();
    let bestDiff = Infinity;
    times.forEach((t, i) => {
      const diff = Math.abs(Date.parse(`${t}Z`) - nowMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        idx = i;
      }
    });
  }
  return idx < 0 ? 0 : idx;
}

function estimateForecastCategory(visMeters, cloudLowPct, wxCode) {
  const vis = Number.isFinite(visMeters) ? visMeters : 10000;
  const lowCld = Number.isFinite(cloudLowPct) ? cloudLowPct : 0;
  if (vis < 1600 || wxCode === 45 || wxCode === 48) return 'LIFR';
  if (vis < 5000 || wxCode >= 95) return 'IFR';
  if (vis <= 8000 || lowCld >= 75) return 'MVFR';
  return 'VFR';
}

function extractLevelsFromForecastData(data) {
  const times = data.hourly?.time || [];
  const idx = findCurrentHourIndex(times);

  const sfcDir =
    data.hourly?.wind_direction_10m?.[idx] ?? data.current?.wind_direction_10m ?? 0;
  const sfcSpd =
    data.hourly?.wind_speed_10m?.[idx] ?? data.current?.wind_speed_10m ?? 0;
  const sfcGust =
    data.hourly?.wind_gusts_10m?.[idx] ?? data.current?.wind_gusts_10m ?? null;

  const levels = [
    {
      label: 'Surface (10 m AGL)',
      dirDeg: Math.round(sfcDir),
      spdKts: Math.round(sfcSpd),
      gustKts: sfcGust ? Math.round(sfcGust) : null
    },
    {
      label: '~2,500 ft MSL (925 hPa)',
      dirDeg: Math.round(data.hourly?.wind_direction_925hPa?.[idx] ?? 0),
      spdKts: Math.round(data.hourly?.wind_speed_925hPa?.[idx] ?? 0),
      gustKts: null
    },
    {
      label: '~5,000 ft MSL (850 hPa)',
      dirDeg: Math.round(data.hourly?.wind_direction_850hPa?.[idx] ?? 0),
      spdKts: Math.round(data.hourly?.wind_speed_850hPa?.[idx] ?? 0),
      gustKts: null
    },
    {
      label: '~10,000 ft MSL (700 hPa)',
      dirDeg: Math.round(data.hourly?.wind_direction_700hPa?.[idx] ?? 0),
      spdKts: Math.round(data.hourly?.wind_speed_700hPa?.[idx] ?? 0),
      gustKts: null
    }
  ];

  return {
    utcHour: times[idx] ? `${times[idx].slice(11, 16)}Z` : 'Now',
    levels
  };
}

export function extractHourlySurfaceForecast(data, maxRows = 10) {
  const h = data?.hourly;
  const times = h?.time || [];
  if (times.length === 0) return [];

  const startIdx = findCurrentHourIndex(times);
  // Tactical 1h steps for first 4h, then 2h/3h steps across ~24h
  const offsets = [0, 1, 2, 3, 5, 7, 10, 13, 17, 21];
  const baseDate = times[startIdx]?.slice(0, 10) || '';
  const rows = [];

  for (const off of offsets) {
    const i = startIdx + off;
    if (i >= times.length || rows.length >= maxRows) break;
    const iso = times[i];
    const dayPrefix = iso.slice(0, 10) !== baseDate ? '+1d ' : '';
    const utcLabel = `${dayPrefix}${iso.slice(11, 16)}Z`;

    const visMeters = h.visibility?.[i];
    const cloudLow = h.cloud_cover_low?.[i];
    const cloudTotal = h.cloud_cover?.[i];
    const wxCode = h.weather_code?.[i];
    const windDir = h.wind_direction_10m?.[i];
    const windSpd = h.wind_speed_10m?.[i];
    const windGust = h.wind_gusts_10m?.[i];
    const tempC = h.temperature_2m?.[i];
    const dewC = h.dew_point_2m?.[i];
    const qnh = h.pressure_msl?.[i];
    const precipProb = h.precipitation_probability?.[i];

    rows.push({
      utcLabel,
      category: estimateForecastCategory(visMeters, cloudLow, wxCode),
      windDirDeg: Number.isFinite(windDir) ? Math.round(windDir) : null,
      windSpdKts: Number.isFinite(windSpd) ? Math.round(windSpd) : null,
      windGustKts:
        Number.isFinite(windGust) && windGust > (windSpd ?? 0) + 4
          ? Math.round(windGust)
          : null,
      visText: Number.isFinite(visMeters)
        ? visMeters >= 10000
          ? '≥10km'
          : `${(visMeters / 1000).toFixed(1)}km`
        : '—',
      cloudText: Number.isFinite(cloudLow)
        ? `L:${Math.round(cloudLow)}% T:${Math.round(cloudTotal ?? cloudLow)}%`
        : Number.isFinite(cloudTotal)
          ? `${Math.round(cloudTotal)}%`
          : '—',
      tempDewText:
        Number.isFinite(tempC) && Number.isFinite(dewC)
          ? `${Math.round(tempC)}°/${Math.round(dewC)}°`
          : '—',
      qnhText: Number.isFinite(qnh) ? `${Math.round(qnh)}` : '—',
      wxText:
        WMO_WEATHER_LABELS[wxCode] ||
        (Number.isFinite(precipProb) && precipProb >= 30
          ? `${Math.round(precipProb)}% precip`
          : '—')
    });
  }

  return rows;
}

export function buildRouteSamplePoints(lonLatVertices) {
  if (!Array.isArray(lonLatVertices) || lonLatVertices.length === 0) return [];
  if (lonLatVertices.length === 1) {
    return [{ label: 'Waypoint', lon: lonLatVertices[0][0], lat: lonLatVertices[0][1] }];
  }

  const dep = lonLatVertices[0];
  const dest = lonLatVertices[lonLatVertices.length - 1];
  const midIdx = Math.floor((lonLatVertices.length - 1) / 2);
  const segs = greatCircleSegments(lonLatVertices[midIdx], lonLatVertices[midIdx + 1], 5);
  const flat = segs.flat();
  const mid = flat[Math.floor(flat.length / 2)] || dep;

  const out = [{ label: 'Departure', lon: dep[0], lat: dep[1] }];
  if (
    approxDistKm(dep[0], dep[1], mid[0], mid[1]) > 25 &&
    approxDistKm(dest[0], dest[1], mid[0], mid[1]) > 25
  ) {
    out.push({ label: 'Enroute Midpoint', lon: mid[0], lat: mid[1] });
  }
  if (approxDistKm(dep[0], dep[1], dest[0], dest[1]) > 15) {
    out.push({ label: 'Destination', lon: dest[0], lat: dest[1] });
  }
  return out;
}

/**
 * Fetch current/hourly forecast winds aloft + aviation surface weather at [lon, lat]
 * from Open-Meteo (free, CORS: *, no API key), persisting the 48h profile locally for offline flight.
 */
export async function fetchAloftWinds(lon, lat) {
  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    current: 'wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    hourly:
      'temperature_2m,dew_point_2m,pressure_msl,visibility,cloud_cover,cloud_cover_low,precipitation_probability,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,wind_speed_925hPa,wind_direction_925hPa,wind_speed_850hPa,wind_direction_850hPa,wind_speed_700hPa,wind_direction_700hPa',
    wind_speed_unit: 'kn',
    forecast_days: '2',
    timezone: 'UTC'
  });

  const isOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false;

  if (!isOffline) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6500);
      const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const fetchedAt = Date.now();
      const entry = {
        lon: Number(lon.toFixed(3)),
        lat: Number(lat.toFixed(3)),
        fetchedAt,
        current: data.current,
        hourly: data.hourly
      };
      saveWindsCacheEntry(entry);
      return {
        ...extractLevelsFromForecastData(entry),
        hourlyRows: extractHourlySurfaceForecast(entry),
        fromCache: false,
        fetchedAt
      };
    } catch (err) {
      const cached = findNearestCachedWindEntry(lon, lat);
      if (cached) {
        return {
          ...extractLevelsFromForecastData(cached),
          hourlyRows: extractHourlySurfaceForecast(cached),
          fromCache: true,
          fetchedAt: cached.fetchedAt
        };
      }
      throw err;
    }
  }

  const cached = findNearestCachedWindEntry(lon, lat);
  if (cached) {
    return {
      ...extractLevelsFromForecastData(cached),
      hourlyRows: extractHourlySurfaceForecast(cached),
      fromCache: true,
      fetchedAt: cached.fetchedAt
    };
  }
  throw new Error('Offline — no cached forecast available near this point');
}

export async function prefetchRouteForecasts(lonLatVertices) {
  const pts = buildRouteSamplePoints(lonLatVertices);
  const results = await Promise.allSettled(
    pts.map((pt) => fetchAloftWinds(pt.lon, pt.lat))
  );
  const okCount = results.filter((r) => r.status === 'fulfilled').length;
  return { requested: pts.length, stored: okCount };
}

export async function getRouteForecastBriefing(lonLatVertices) {
  const pts = buildRouteSamplePoints(lonLatVertices);
  const sections = [];
  let anyLive = false;
  let oldestFetchedAt = 0;

  await Promise.all(
    pts.map(async (pt, idx) => {
      try {
        const res = await fetchAloftWinds(pt.lon, pt.lat);
        if (!res.fromCache) anyLive = true;
        if (
          res.fetchedAt &&
          (oldestFetchedAt === 0 || res.fetchedAt < oldestFetchedAt)
        ) {
          oldestFetchedAt = res.fetchedAt;
        }
        sections[idx] = {
          label: pt.label,
          lon: pt.lon,
          lat: pt.lat,
          fromCache: res.fromCache,
          fetchedAt: res.fetchedAt,
          levels: res.levels,
          hourlyRows: res.hourlyRows || []
        };
      } catch {
        sections[idx] = null;
      }
    })
  );

  return {
    anyLive,
    fetchedAt: oldestFetchedAt,
    sections: sections.filter(Boolean)
  };
}
