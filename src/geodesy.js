export const KM_PER_NM = 1.852;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Normalize an angle in degrees to [0, 360) rounded to integer (000..359).
 */
export function normalizeHeading(deg) {
  if (!Number.isFinite(deg)) return 0;
  const rounded = Math.round(((deg % 360) + 360) % 360);
  return rounded === 360 ? 0 : rounded;
}

export function formatDeg(deg) {
  return String(normalizeHeading(deg)).padStart(3, '0');
}

/**
 * Compute initial spherical great-circle bearing in degrees [0, 360)
 * from [lon1, lat1] to [lon2, lat2] (EPSG:4326 degrees).
 */
export function initialBearingDeg(fromLonLat, toLonLat) {
  const [lon1, lat1] = fromLonLat;
  const [lon2, lat2] = toLonLat;
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;

  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);

  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return 0;
  const theta = Math.atan2(y, x) * RAD_TO_DEG;
  return ((theta % 360) + 360) % 360;
}

/**
 * Aviation wind triangle calculation.
 * @param {number} trackDeg Desired course over ground (true, degrees 0..360)
 * @param {number} tasKmh Aircraft True Air Speed in km/h
 * @param {number} windFromDeg Meteorological wind direction (degrees wind blows FROM)
 * @param {number} windSpeedKmh Wind speed in km/h
 * @param {number} declinationDeg Magnetic declination (+East, -West)
 */
export function solveWindTriangle(
  trackDeg,
  tasKmh,
  windFromDeg,
  windSpeedKmh,
  declinationDeg
) {
  const trackRounded = normalizeHeading(trackDeg);

  if (!(tasKmh > 0)) {
    return {
      impossible: true,
      trackDeg: trackRounded,
      wcaDeg: 0,
      trueHeadingDeg: trackRounded,
      magneticHeadingDeg: normalizeHeading(trackDeg - declinationDeg),
      groundSpeedKmh: 0
    };
  }

  const relWindRad = (windFromDeg - trackDeg) * DEG_TO_RAD;
  const sinWca = (windSpeedKmh * Math.sin(relWindRad)) / tasKmh;

  if (Math.abs(sinWca) >= 1) {
    return {
      impossible: true,
      trackDeg: trackRounded,
      wcaDeg: Math.sign(sinWca) * 90,
      trueHeadingDeg: trackRounded,
      magneticHeadingDeg: normalizeHeading(trackDeg - declinationDeg),
      groundSpeedKmh: 0
    };
  }

  const wcaRad = Math.asin(sinWca);
  const wcaDeg = wcaRad * RAD_TO_DEG;
  const groundSpeedKmh =
    tasKmh * Math.cos(wcaRad) - windSpeedKmh * Math.cos(relWindRad);

  const trueHeadingExact = trackDeg + wcaDeg;
  const trueHeadingDeg = normalizeHeading(trueHeadingExact);
  const magneticHeadingDeg = normalizeHeading(trueHeadingExact - declinationDeg);

  if (groundSpeedKmh <= 0.5) {
    return {
      impossible: true,
      trackDeg: trackRounded,
      wcaDeg: Math.round(wcaDeg),
      trueHeadingDeg,
      magneticHeadingDeg,
      groundSpeedKmh: 0
    };
  }

  return {
    impossible: false,
    trackDeg: trackRounded,
    wcaDeg: Math.round(wcaDeg),
    trueHeadingDeg,
    magneticHeadingDeg,
    groundSpeedKmh
  };
}

/**
 * Generate spherical Great Circle MultiLineString segments in [lon, lat],
 * cleanly splitting across the +/-180 antimeridian.
 */
export function greatCircleSegments(fromLonLat, toLonLat, numPoints = 96) {
  const [lon1, lat1] = fromLonLat;
  const [lon2, lat2] = toLonLat;

  const phi1 = lat1 * DEG_TO_RAD;
  const lam1 = lon1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const lam2 = lon2 * DEG_TO_RAD;

  const dPhi = phi2 - phi1;
  const dLam = lam2 - lam1;
  const a =
    Math.sin(dPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLam / 2) ** 2;
  const angularDist = 2 * Math.asin(Math.min(1, Math.sqrt(a)));

  if (!Number.isFinite(angularDist) || angularDist < 1e-7) {
    return [[fromLonLat, toLonLat]];
  }

  // Near-antipodal fallback: midpoint nudge so slerp stays well-defined
  const sinD = Math.sin(angularDist);
  if (Math.abs(sinD) < 1e-6) {
    return [[fromLonLat, toLonLat]];
  }

  const rawPoints = [];
  const steps = Math.max(2, numPoints);
  for (let i = 0; i < steps; i++) {
    const f = i / (steps - 1);
    const A = Math.sin((1 - f) * angularDist) / sinD;
    const B = Math.sin(f * angularDist) / sinD;
    const x =
      A * Math.cos(phi1) * Math.cos(lam1) +
      B * Math.cos(phi2) * Math.cos(lam2);
    const y =
      A * Math.cos(phi1) * Math.sin(lam1) +
      B * Math.cos(phi2) * Math.sin(lam2);
    const z = A * Math.sin(phi1) + B * Math.sin(phi2);
    const lat = Math.atan2(z, Math.hypot(x, y)) * RAD_TO_DEG;
    const lon = Math.atan2(y, x) * RAD_TO_DEG;
    rawPoints.push([lon, lat]);
  }

  // Split across the antimeridian (+/- 180 deg)
  const segments = [[]];
  for (let i = 0; i < rawPoints.length; i++) {
    const pt = rawPoints[i];
    if (i > 0) {
      const prev = rawPoints[i - 1];
      const diff = pt[0] - prev[0];
      if (Math.abs(diff) > 180) {
        const prevLon = prev[0];
        const curLon = pt[0] + (diff > 0 ? -360 : 360);
        const borderLon = prevLon >= 0 ? 180 : -180;
        const t = (borderLon - prevLon) / (curLon - prevLon);
        const crossLat = prev[1] + t * (pt[1] - prev[1]);
        segments[segments.length - 1].push([borderLon, crossLat]);
        segments.push([[-borderLon, crossLat]]);
      }
    }
    segments[segments.length - 1].push(pt);
  }

  return segments.filter((s) => s.length >= 2);
}

/**
 * Build a padded bounding box (lat0,lon0,lat1,lon1) along all great-circle legs
 * for AviationWeather.gov Data API queries.
 */
export function computeRouteBboxString(lonLatVertices, radiusNm = 45) {
  let minLat = 90;
  let maxLat = -90;
  let minLon = 180;
  let maxLon = -180;

  const includePt = ([lon, lat]) => {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  };

  if (lonLatVertices.length === 1) {
    includePt(lonLatVertices[0]);
  } else {
    for (let i = 0; i < lonLatVertices.length - 1; i++) {
      const segs = greatCircleSegments(lonLatVertices[i], lonLatVertices[i + 1], 24);
      for (const seg of segs) {
        for (const pt of seg) includePt(pt);
      }
    }
  }

  const padLat = radiusNm / 60;
  const midLatRad = ((minLat + maxLat) / 2) * DEG_TO_RAD;
  const cosLat = Math.max(0.2, Math.cos(midLatRad));
  const padLon = radiusNm / (60 * cosLat);

  const lat0 = Math.max(-89.9, minLat - padLat).toFixed(3);
  const lon0 = Math.max(-179.9, minLon - padLon).toFixed(3);
  const lat1 = Math.min(89.9, maxLat + padLat).toFixed(3);
  const lon1 = Math.min(179.9, maxLon + padLon).toFixed(3);

  return `${lat0},${lon0},${lat1},${lon1}`;
}

export function formatCoordPair(lonLat) {
  const [lon, lat] = lonLat;
  return `[${lat.toFixed(3)},${lon.toFixed(3)}]`;
}

export function formatCoordHuman(lonLat) {
  const [lon, lat] = lonLat;
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(3)}°${ns} ${Math.abs(lon).toFixed(3)}°${ew}`;
}
