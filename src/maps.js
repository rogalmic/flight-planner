import TileState from 'ol/TileState.js';
import TileLayer from 'ol/layer/Tile.js';
import XYZ from 'ol/source/XYZ.js';

import {
  getCachedTileBlob,
  getPickedTileFile,
  saveViewedTileBlob
} from './offline-tiles.js';

const AUTHOR_ATTR = '&copy; <a href="https://github.com/rogalmic/flight-planner" target="_blank" rel="noopener">Michal R.</a>';
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

export const OFM_AERO_URL =
  'https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}.png?path=latest/aero/latest';
export const OFM_BASE_URL =
  'https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}.jpg?path=latest/base/latest';

export const BUILTIN_MAPS = [
  {
    id: 'osm',
    label: 'OpenStreetMap (Standard)',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxZoom: 19,
    attributions: [AUTHOR_ATTR, OSM_ATTR]
  },
  {
    id: 'ofm-vfr',
    label: 'OpenFlightMaps VFR (Europe · Live AIRAC)',
    url: OFM_BASE_URL,
    minZoom: 7,
    maxZoom: 12,
    tilePixelRatio: 2,
    includesAero: true,
    fallbackUrl: 'https://{a-d}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
    attributions: [
      AUTHOR_ATTR,
      '&copy; <a href="https://www.openflightmaps.org/" target="_blank" rel="noopener">openflightmaps</a> (z7–12)',
      OSM_ATTR
    ]
  },
  {
    id: 'opentopomap',
    label: 'OpenTopoMap (Terrain & Contours)',
    url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
    maxZoom: 17,
    attributions: [
      AUTHOR_ATTR,
      '&copy; <a href="https://opentopomap.org" target="_blank" rel="noopener">OpenTopoMap</a> (CC-BY-SA)',
      OSM_ATTR
    ]
  },
  {
    id: 'esri-imagery',
    label: 'Esri World Imagery (Satellite)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 19,
    attributions: [
      AUTHOR_ATTR,
      'Tiles &copy; Esri, Maxar, Earthstar Geographics'
    ]
  },
  {
    id: 'esri-topo',
    label: 'Esri World Topographic (Relief)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 19,
    attributions: [AUTHOR_ATTR, 'Tiles &copy; Esri']
  },
  {
    id: 'cyclosm',
    label: 'CyclOSM (Landmarks, Rails & Powerlines)',
    url: 'https://{a-c}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
    maxZoom: 20,
    attributions: [
      AUTHOR_ATTR,
      '<a href="https://www.cyclosm.org" target="_blank" rel="noopener">CyclOSM</a>',
      OSM_ATTR
    ]
  },
  {
    id: 'carto-voyager',
    label: 'CARTO Voyager (Clean Light)',
    url: 'https://{a-d}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
    maxZoom: 20,
    attributions: [
      AUTHOR_ATTR,
      '&copy; <a href="https://carto.com/" target="_blank" rel="noopener">CARTO</a>',
      OSM_ATTR
    ]
  },
  {
    id: 'carto-dark',
    label: 'CARTO Dark Matter (Night / Low Glare)',
    url: 'https://{a-d}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
    maxZoom: 20,
    attributions: [
      AUTHOR_ATTR,
      '&copy; <a href="https://carto.com/" target="_blank" rel="noopener">CARTO</a>',
      OSM_ATTR
    ]
  },
  {
    id: 'faa-vfr',
    label: 'FAA VFR Sectional (USA · z8–12)',
    url: 'https://tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ/arcgis/rest/services/VFR_Sectional/MapServer/tile/{z}/{y}/{x}',
    minZoom: 8,
    maxZoom: 12,
    fallbackUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attributions: [
      AUTHOR_ATTR,
      'Charts &copy; <a href="https://www.faa.gov/air_traffic/flight_info/aeronav/" target="_blank" rel="noopener">FAA AeroNav</a>'
    ]
  },
  {
    id: 'local-default',
    label: 'Offline Local Tiles (./tiles/)',
    url: './tiles/{z}/{x}/{y}.png',
    maxZoom: 18,
    isLocal: true,
    attributions: [AUTHOR_ATTR, 'Local offline tiles']
  },
  {
    id: 'picked-folder',
    label: 'Selected Local Folder (Device Storage)',
    url: 'picked://{z}/{x}/{y}',
    maxZoom: 18,
    isLocal: true,
    isPickedFolder: true,
    attributions: [AUTHOR_ATTR, 'Local folder tiles']
  }
];

function normalizeUrlForMatch(url) {
  return url
    .trim()
    .replace(/^https?:\/\/\{a-c\}\.tile\.openstreetmap\.org\//i, 'https://tile.openstreetmap.org/');
}

function summarizeCustomUrl(url, isLocal) {
  if (url === './tiles/{z}/{x}/{y}.png') return 'Offline Local Tiles (./tiles/)';
  try {
    const parsed = new URL(url, window.location.href);
    const host = parsed.hostname || 'local';
    const shortPath = parsed.pathname.replace(/\/\{z\}.*$/i, '').slice(-28);
    return `${isLocal ? 'Local' : 'Custom'}: ${host}${shortPath}`;
  } catch {
    return `${isLocal ? 'Local' : 'Custom'}: ${url.slice(0, 38)}`;
  }
}

export function resolveMapCatalog(searchParams, isFileProtocol) {
  const catalog = BUILTIN_MAPS.filter((m) => !m.isPickedFolder);
  const seenUrls = new Set(catalog.map((m) => normalizeUrlForMatch(m.url)));

  const paramRemote = searchParams.getAll('remote_tile_url').filter((u) => u.trim() !== '');
  const paramLocal = searchParams.getAll('local_tile_url').filter((u) => u.trim() !== '');
  const hasUrlMapOverride =
    paramRemote.length > 0 ||
    paramLocal.length > 0 ||
    searchParams.has('local_tile_url');

  let preferredInitialId = isFileProtocol ? 'local-default' : 'osm';
  let firstRemoteMatchedId = null;
  let firstLocalMatchedId = null;

  const registerParamUrl = (rawUrl, isLocal) => {
    const trimmed = rawUrl.trim();
    if (/snapshots\.openflightmaps\.org/i.test(trimmed)) {
      if (!isLocal && !firstRemoteMatchedId) firstRemoteMatchedId = 'ofm-vfr';
      return;
    }
    if (/maps\.wikimedia\.org/i.test(trimmed)) {
      if (!isLocal && !firstRemoteMatchedId) firstRemoteMatchedId = 'osm';
      return;
    }

    const norm = normalizeUrlForMatch(trimmed);
    const existing = catalog.find((m) => normalizeUrlForMatch(m.url) === norm);
    if (existing) {
      if (isLocal && !firstLocalMatchedId) firstLocalMatchedId = existing.id;
      if (!isLocal && !firstRemoteMatchedId) firstRemoteMatchedId = existing.id;
      return;
    }

    if (!seenUrls.has(norm)) {
      seenUrls.add(norm);
      const customId = `custom-${catalog.length}`;
      catalog.unshift({
        id: customId,
        label: summarizeCustomUrl(trimmed, isLocal),
        url: trimmed,
        maxZoom: 19,
        isLocal,
        attributions: [AUTHOR_ATTR, OSM_ATTR]
      });
      if (isLocal && !firstLocalMatchedId) firstLocalMatchedId = customId;
      if (!isLocal && !firstRemoteMatchedId) firstRemoteMatchedId = customId;
    }
  };

  paramLocal.forEach((u) => registerParamUrl(u, true));
  paramRemote.forEach((u) => registerParamUrl(u, false));

  if (isFileProtocol) {
    if (searchParams.has('local_tile_url') && paramLocal.length === 0) {
      preferredInitialId = firstRemoteMatchedId || 'osm';
    } else {
      preferredInitialId = firstLocalMatchedId || 'local-default';
    }
  } else {
    preferredInitialId = firstRemoteMatchedId || firstLocalMatchedId || 'osm';
  }

  return { catalog, initialMapId: preferredInitialId, hasUrlMapOverride };
}

function assignBlobToTileImage(img, blob) {
  const objUrl = URL.createObjectURL(blob);
  const cleanup = () => URL.revokeObjectURL(objUrl);
  img.addEventListener('load', cleanup, { once: true });
  img.addEventListener('error', cleanup, { once: true });
  img.src = objUrl;
}

async function decodeBlobToImageSource(blob) {
  if (typeof createImageBitmap === 'function') {
    return await createImageBitmap(blob);
  }
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(blob);
    const tmpImg = new Image();
    tmpImg.onload = () => {
      URL.revokeObjectURL(objUrl);
      resolve(tmpImg);
    };
    tmpImg.onerror = (err) => {
      URL.revokeObjectURL(objUrl);
      reject(err);
    };
    tmpImg.src = objUrl;
  });
}

/**
 * When offline (or zoomed past max cached zoom), walk parent tiles in IndexedDB (dz = 1..5)
 * so OpenLayers renders from the sharpest cached zoom (e.g. z=12/13) instead of stretching
 * a blurry overview tile (z=5..7) from its small RAM cache.
 */
async function tryRenderAncestorTile(img, cacheNamespace, z, x, y, isPickedFolder) {
  const maxDz = Math.min(5, z - 4);
  for (let dz = 1; dz <= maxDz; dz++) {
    const pz = z - dz;
    const px = x >> dz;
    const py = y >> dz;
    const parentBlob = isPickedFolder
      ? getPickedTileFile(pz, px, py)
      : await getCachedTileBlob(`${cacheNamespace}/${pz}/${px}/${py}`);
    if (!parentBlob) continue;

    try {
      const source = await decodeBlobToImageSource(parentBlob);
      const scale = 1 << dz;
      const subX = x & (scale - 1);
      const subY = y & (scale - 1);
      const sw = source.width / scale;
      const sh = source.height / scale;

      const outSize = Math.max(256, source.width);
      const canvas = document.createElement('canvas');
      canvas.width = outSize;
      canvas.height = outSize;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, subX * sw, subY * sh, sw, sh, 0, 0, outSize, outSize);
      if (typeof source.close === 'function') source.close();

      const croppedBlob = await new Promise((resolve) =>
        canvas.toBlob(resolve, 'image/png')
      );
      if (croppedBlob) {
        assignBlobToTileImage(img, croppedBlob);
        return true;
      }
    } catch {
      // try next ancestor level
    }
  }
  return false;
}

function buildOfflineAwareTileLoader(cacheNamespace, { isPickedFolder = false } = {}) {
  return (imageTile, src) => {
    const img = imageTile.getImage();
    const [z, x, y] = imageTile.getTileCoord();

    if (isPickedFolder) {
      const file = getPickedTileFile(z, x, y);
      if (file) {
        assignBlobToTileImage(img, file);
      } else {
        tryRenderAncestorTile(img, cacheNamespace, z, x, y, true).then((rendered) => {
          if (!rendered) imageTile.setState(TileState.EMPTY);
        });
      }
      return;
    }

    const cacheKey = `${cacheNamespace}/${z}/${x}/${y}`;
    getCachedTileBlob(cacheKey).then(async (cachedBlob) => {
      if (cachedBlob) {
        assignBlobToTileImage(img, cachedBlob);
        return;
      }

      if (!src.startsWith('http')) {
        img.src = src;
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const rendered = await tryRenderAncestorTile(img, cacheNamespace, z, x, y, false);
        if (!rendered) imageTile.setState(TileState.ERROR);
        return;
      }

      try {
        const res = await fetch(src);
        if (res.ok) {
          const blob = await res.blob();
          if (blob.size > 0) {
            assignBlobToTileImage(img, blob);
            saveViewedTileBlob(cacheKey, blob);
            return;
          }
          imageTile.setState(TileState.EMPTY);
          return;
        }
        if (res.status === 204 || res.status === 404) {
          imageTile.setState(TileState.EMPTY);
          return;
        }
        const rendered = await tryRenderAncestorTile(img, cacheNamespace, z, x, y, false);
        if (!rendered) imageTile.setState(TileState.ERROR);
      } catch {
        // Offline drop before navigator.onLine updated, or custom non-CORS server
        const rendered = await tryRenderAncestorTile(img, cacheNamespace, z, x, y, false);
        if (rendered) return;
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          img.src = src;
        } else {
          imageTile.setState(TileState.ERROR);
        }
      }
    });
  };
}

export function createMapLayerController() {
  const fallbackSource = new XYZ({
    wrapX: true,
    crossOrigin: null
  });
  const fallbackLayer = new TileLayer({
    className: 'ol-layer-map-tiles',
    cacheSize: 512,
    source: fallbackSource,
    visible: false
  });

  const primarySource = new XYZ({
    wrapX: true,
    crossOrigin: null
  });
  const primaryLayer = new TileLayer({
    className: 'ol-layer-map-tiles',
    cacheSize: 512,
    source: primarySource
  });

  const aeroSource = new XYZ({
    url: OFM_AERO_URL,
    minZoom: 7,
    maxZoom: 12,
    tilePixelRatio: 2,
    wrapX: true,
    crossOrigin: null,
    tileLoadFunction: buildOfflineAwareTileLoader('ofm-aero'),
    attributions: [
      'Airspace &copy; <a href="https://www.openflightmaps.org/" target="_blank" rel="noopener">openflightmaps</a>'
    ]
  });
  const aeroLayer = new TileLayer({
    className: 'ol-layer-map-tiles',
    cacheSize: 512,
    source: aeroSource,
    minZoom: 6.5,
    opacity: 0.92,
    visible: false
  });

  let activePreset = BUILTIN_MAPS[0];
  let userAeroOverlay = false;

  function applyMapPreset(preset) {
    activePreset = preset;

    if (preset.fallbackUrl) {
      const recreatedFallback = new XYZ({
        url: preset.fallbackUrl,
        maxZoom: 19,
        wrapX: true,
        crossOrigin: null,
        tileLoadFunction: buildOfflineAwareTileLoader(`fallback-${preset.id}`)
      });
      fallbackLayer.setSource(recreatedFallback);
      fallbackLayer.setVisible(true);
    } else {
      fallbackLayer.setVisible(false);
    }

    const recreatedSource = new XYZ({
      url: preset.url,
      minZoom: preset.minZoom ?? 0,
      maxZoom: preset.maxZoom ?? 19,
      tilePixelRatio: preset.tilePixelRatio ?? 1,
      wrapX: true,
      crossOrigin: null,
      attributions: preset.attributions,
      tileLoadFunction: buildOfflineAwareTileLoader(preset.id, {
        isPickedFolder: Boolean(preset.isPickedFolder)
      })
    });
    primaryLayer.setSource(recreatedSource);
    primaryLayer.setMinZoom(preset.minZoom ? preset.minZoom - 0.5 : 0);

    aeroLayer.setVisible(Boolean(preset.includesAero || userAeroOverlay));
  }

  function setAeroOverlay(enabled) {
    userAeroOverlay = Boolean(enabled);
    aeroLayer.setVisible(Boolean(activePreset.includesAero || userAeroOverlay));
  }

  function isAeroEffective() {
    return Boolean(activePreset.includesAero || userAeroOverlay);
  }

  function getActivePreset() {
    return activePreset;
  }

  return {
    layers: [fallbackLayer, primaryLayer, aeroLayer],
    applyMapPreset,
    setAeroOverlay,
    isAeroEffective,
    getActivePreset
  };
}
