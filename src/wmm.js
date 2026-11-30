/**
 * Offline World Magnetic Model (WMM2025, Epoch 2025.0–2030.0, N=4 spherical harmonics)
 * Public Domain NOAA / NCEI coefficients + Open-Meteo Aloft Wind helper.
 */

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
const MAX_CACHED_WIND_POINTS = 6;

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
  const cosLat = Math.cos((lat * Math.PI) / 180);
  let best = null;
  let bestDistKm = Infinity;
  for (const item of list) {
    if (!item?.hourly?.time?.length) continue;
    const dxKm = (item.lon - lon) * cosLat * 111.32;
    const dyKm = (item.lat - lat) * 111.32;
    const distKm = Math.hypot(dxKm, dyKm);
    if (distKm <= maxDistKm && distKm < bestDistKm) {
      bestDistKm = distKm;
      best = item;
    }
  }
  return best;
}

function extractLevelsFromForecastData(data) {
  const times = data.hourly?.time || [];
  const nowUtcHour = new Date().toISOString().slice(0, 13) + ':00';
  let idx = times.indexOf(nowUtcHour);
  if (idx < 0) {
    // Pick closest hourly timestamp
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
  if (idx < 0) idx = 0;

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

/**
 * Fetch current/hourly forecast winds aloft at [lon, lat] from Open-Meteo (free, CORS: *, no API key),
 * persisting the multi-hour forecast profile locally for offline in-flight fallback.
 */
export async function fetchAloftWinds(lon, lat) {
  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    current: 'wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    hourly:
      'wind_speed_10m,wind_direction_10m,wind_gusts_10m,wind_speed_925hPa,wind_direction_925hPa,wind_speed_850hPa,wind_direction_850hPa,wind_speed_700hPa,wind_direction_700hPa',
    wind_speed_unit: 'kn',
    forecast_days: '2',
    timezone: 'UTC'
  });

  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const fetchedAt = Date.now();
    saveWindsCacheEntry({
      lon: Number(lon.toFixed(3)),
      lat: Number(lat.toFixed(3)),
      fetchedAt,
      current: data.current,
      hourly: data.hourly
    });
    return {
      ...extractLevelsFromForecastData(data),
      fromCache: false,
      fetchedAt
    };
  } catch (err) {
    const cached = findNearestCachedWindEntry(lon, lat);
    if (cached) {
      return {
        ...extractLevelsFromForecastData(cached),
        fromCache: true,
        fetchedAt: cached.fetchedAt
      };
    }
    throw err;
  }
}
