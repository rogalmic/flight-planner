import GeoJSON from 'ol/format/GeoJSON.js';
import { toLonLat } from 'ol/proj.js';

const STORAGE_PLANS_V2 = 'vfr_planner_plans_v2';
const STORAGE_HISTORY_V1 = 'vfr_planner_history_v1';
const STORAGE_LEGACY = 'featuresCache';
const MAX_SAVED_PLANS = 20;

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function sanitizeFilename(name, fallback = 'flight-plan') {
  const clean = String(name || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-. ]+/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 60);
  return clean || fallback;
}

export function triggerFileDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// --- Multi-Format Route Exports (GPX, KML, GeoJSON) ---

export function exportRouteToGpx(lonLatVertices, planName = 'VFR Flight Plan') {
  const safeName = escapeXml(planName);
  const rtepts = lonLatVertices
    .map(
      ([lon, lat], idx) =>
        `    <rtept lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">\n      <name>WP${idx + 1}</name>\n    </rtept>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="VFR Flight Planner" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${safeName}</name>
    <time>${new Date().toISOString()}</time>
  </metadata>
  <rte>
    <name>${safeName}</name>
${rtepts}
  </rte>
</gpx>
`;
}

export function exportRouteToKml(lonLatVertices, planName = 'VFR Flight Plan') {
  const safeName = escapeXml(planName);
  const coordStr = lonLatVertices
    .map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)},0`)
    .join(' ');

  const placemarks = lonLatVertices
    .map(
      ([lon, lat], idx) => `    <Placemark>
      <name>WP${idx + 1}</name>
      <Point><coordinates>${lon.toFixed(6)},${lat.toFixed(6)},0</coordinates></Point>
    </Placemark>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${safeName}</name>
    <Placemark>
      <name>${safeName}</name>
      <Style>
        <LineStyle><color>ffd326c0</color><width>4</width></LineStyle>
      </Style>
      <LineString>
        <tessellate>1</tessellate>
        <coordinates>${coordStr}</coordinates>
      </LineString>
    </Placemark>
${placemarks}
  </Document>
</kml>
`;
}

export function exportRouteToGeoJson(lonLatVertices, planName = 'VFR Flight Plan') {
  const collection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          name: planName,
          created: new Date().toISOString()
        },
        geometry: {
          type: 'LineString',
          coordinates: lonLatVertices.map(([lon, lat]) => [
            Number(lon.toFixed(6)),
            Number(lat.toFixed(6))
          ])
        }
      },
      ...lonLatVertices.map(([lon, lat], idx) => ({
        type: 'Feature',
        properties: {
          name: `WP${idx + 1}`,
          index: idx + 1
        },
        geometry: {
          type: 'Point',
          coordinates: [Number(lon.toFixed(6)), Number(lat.toFixed(6))]
        }
      }))
    ]
  };
  return JSON.stringify(collection, null, 2);
}

// --- Multi-Format Route Import (GPX, KML, GeoJSON) ---

export function parseImportedRouteText(filename, rawText) {
  const lower = (filename || '').toLowerCase();
  const trimmed = (rawText || '').trim();
  if (!trimmed) throw new Error('Empty file');

  if (lower.endsWith('.geojson') || lower.endsWith('.json') || trimmed.startsWith('{')) {
    return parseGeoJsonRoute(trimmed, filename);
  }
  if (lower.endsWith('.kml') || /<kml[\s>]/i.test(trimmed)) {
    return parseKmlRoute(trimmed, filename);
  }
  return parseGpxRoute(trimmed, filename);
}

function defaultNameFromFilename(filename) {
  return (
    String(filename || 'Imported Route')
      .replace(/\.[^.]+$/, '')
      .slice(0, 48) || 'Imported Route'
  );
}

function isValidLonLat([lon, lat]) {
  return (
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    lon >= -180 &&
    lon <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

function parseGpxRoute(xmlText, filename) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const nameEl = doc.querySelector('rte > name, trk > name, metadata > name');
  const name = nameEl?.textContent?.trim() || defaultNameFromFilename(filename);

  let ptEls = [...doc.querySelectorAll('rtept')];
  if (ptEls.length < 2) ptEls = [...doc.querySelectorAll('trkpt')];
  if (ptEls.length < 2) ptEls = [...doc.querySelectorAll('wpt')];

  const coords = ptEls
    .map((el) => [
      Number.parseFloat(el.getAttribute('lon') ?? ''),
      Number.parseFloat(el.getAttribute('lat') ?? '')
    ])
    .filter(isValidLonLat);

  if (coords.length < 2) {
    throw new Error('GPX file must contain at least 2 route/track waypoints');
  }
  return { name, coordsLonLat: simplifyTrackIfDense(coords) };
}

function parseKmlRoute(xmlText, filename) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const name =
    doc.querySelector('Document > name, Placemark > name')?.textContent?.trim() ||
    defaultNameFromFilename(filename);

  const lineCoordsEl = doc.querySelector('LineString > coordinates');
  let coords = [];

  if (lineCoordsEl?.textContent) {
    coords = lineCoordsEl.textContent
      .trim()
      .split(/\s+/)
      .map((tuple) => {
        const [lon, lat] = tuple.split(',').map(Number.parseFloat);
        return [lon, lat];
      })
      .filter(isValidLonLat);
  } else {
    coords = [...doc.querySelectorAll('Point > coordinates')]
      .map((el) => {
        const [lon, lat] = el.textContent.trim().split(',').map(Number.parseFloat);
        return [lon, lat];
      })
      .filter(isValidLonLat);
  }

  if (coords.length < 2) {
    throw new Error('KML file must contain at least 2 valid coordinates');
  }
  return { name, coordsLonLat: simplifyTrackIfDense(coords) };
}

function parseGeoJsonRoute(jsonText, filename) {
  const data = JSON.parse(jsonText);
  let name = data?.properties?.name || defaultNameFromFilename(filename);
  let coords = [];

  const extractFromGeom = (geom) => {
    if (!geom) return;
    if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
      coords = geom.coordinates.map((c) => [Number(c[0]), Number(c[1])]);
    } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
      coords = geom.coordinates.flat().map((c) => [Number(c[0]), Number(c[1])]);
    }
  };

  if (data.type === 'FeatureCollection' && Array.isArray(data.features)) {
    const lineFeat = data.features.find(
      (f) =>
        f.geometry?.type === 'LineString' ||
        f.geometry?.type === 'MultiLineString'
    );
    if (lineFeat) {
      if (lineFeat.properties?.name) name = lineFeat.properties.name;
      extractFromGeom(lineFeat.geometry);
    } else {
      coords = data.features
        .filter((f) => f.geometry?.type === 'Point')
        .map((f) => [
          Number(f.geometry.coordinates[0]),
          Number(f.geometry.coordinates[1])
        ]);
    }
  } else if (data.type === 'Feature') {
    extractFromGeom(data.geometry);
  } else {
    extractFromGeom(data);
  }

  coords = coords.filter(isValidLonLat);
  if (coords.length < 2) {
    throw new Error('GeoJSON must contain a LineString or at least 2 Points');
  }
  return { name, coordsLonLat: simplifyTrackIfDense(coords) };
}

/**
 * If an imported GPS track log has hundreds/thousands of breadcrumb points,
 * downsample cleanly using Ramer-Douglas-Peucker so waypoint editing stays snappy.
 */
function simplifyTrackIfDense(coords) {
  if (coords.length <= 40) return coords;
  return simplifyRdp(coords, 0.008);
}

function simplifyRdp(points, epsilon) {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let index = 0;
  const start = points[0];
  const end = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i], start, end);
    if (d > maxDist) {
      index = i;
      maxDist = d;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyRdp(points.slice(0, index + 1), epsilon);
    const right = simplifyRdp(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [start, end];
}

function perpendicularDistance(pt, lineStart, lineEnd) {
  const dx = lineEnd[0] - lineStart[0];
  const dy = lineEnd[1] - lineStart[1];
  if (dx === 0 && dy === 0) {
    return Math.hypot(pt[0] - lineStart[0], pt[1] - lineStart[1]);
  }
  const t =
    ((pt[0] - lineStart[0]) * dx + (pt[1] - lineStart[1]) * dy) /
    (dx * dx + dy * dy);
  const clampedT = Math.max(0, Math.min(1, t));
  const projX = lineStart[0] + clampedT * dx;
  const projY = lineStart[1] + clampedT * dy;
  return Math.hypot(pt[0] - projX, pt[1] - projY);
}

// --- URL Route Permalink Encoding & Decoding ---

export function encodeRouteParam(coordsLonLat) {
  if (!Array.isArray(coordsLonLat) || coordsLonLat.length < 2) return '';
  return coordsLonLat
    .map(([lon, lat]) => `${lat.toFixed(4)},${lon.toFixed(4)}`)
    .join(';');
}

export function decodeRouteParam(routeStr) {
  if (!routeStr) return null;
  const coords = routeStr
    .split(';')
    .map((pair) => {
      const [latStr, lonStr] = pair.split(',');
      const lat = Number.parseFloat(latStr);
      const lon = Number.parseFloat(lonStr);
      return [lon, lat];
    })
    .filter(isValidLonLat);
  return coords.length >= 2 ? coords : null;
}

export function buildShareableUrl({
  coordsLonLat,
  tasKts,
  windDir,
  windSpdKts,
  declValue,
  units
}) {
  const url = new URL(window.location.href);
  const routeParam = encodeRouteParam(coordsLonLat);
  if (routeParam) {
    url.searchParams.set('route', routeParam);
  } else {
    url.searchParams.delete('route');
  }
  if (Number.isFinite(tasKts)) url.searchParams.set('tas', String(Math.round(tasKts)));
  if (Number.isFinite(windDir)) url.searchParams.set('wdir', String(Math.round(windDir)));
  if (Number.isFinite(windSpdKts)) url.searchParams.set('wspd', String(Math.round(windSpdKts)));
  if (declValue !== undefined) url.searchParams.set('decl', String(declValue));
  if (units) url.searchParams.set('log_units', units);
  return url.toString();
}

// --- Named Flight Plans Storage ---

export function loadNamedPlans() {
  try {
    const rawV2 = localStorage.getItem(STORAGE_PLANS_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (p) => Array.isArray(p.coordsLonLat) && p.coordsLonLat.length >= 2
        );
      }
    }

    // Migrate from v1 / legacy GeoJSON feature arrays
    const rawLegacy =
      localStorage.getItem(STORAGE_HISTORY_V1) ??
      localStorage.getItem(STORAGE_LEGACY);
    if (!rawLegacy) return [];

    const geoJson = new GeoJSON();
    const arr = JSON.parse(rawLegacy);
    if (!Array.isArray(arr)) return [];

    const migrated = arr
      .map((item, idx) => {
        try {
          const feat = geoJson.readFeature(item);
          const coords3857 = feat?.getGeometry()?.getCoordinates() || [];
          const coordsLonLat = coords3857.map((c) => toLonLat(c)).filter(isValidLonLat);
          if (coordsLonLat.length < 2) return null;
          return {
            id: `plan-${Date.now()}-${idx}`,
            name: `Plan #${idx + 1}`,
            coordsLonLat,
            updatedAt: Date.now() - idx * 1000
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    if (migrated.length > 0) {
      saveNamedPlans(migrated);
    }
    return migrated;
  } catch (err) {
    console.warn('Could not load saved flight plans:', err);
    return [];
  }
}

export function saveNamedPlans(plans) {
  try {
    const trimmed = plans.slice(0, MAX_SAVED_PLANS);
    localStorage.setItem(STORAGE_PLANS_V2, JSON.stringify(trimmed));
  } catch (err) {
    console.warn('Could not persist flight plans:', err);
  }
}
