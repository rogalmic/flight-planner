import TileState from 'ol/TileState.js';
import TileLayer from 'ol/layer/Tile.js';
import XYZ from 'ol/source/XYZ.js';

import { getCachedTileBlob, getPickedTileFile } from './offline-tiles.js';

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

  return { catalog, initialMapId: preferredInitialId };
}

function buildOfflineAwareTileLoader(preset) {
  return (imageTile, src) => {
    const img = imageTile.getImage();
    const [z, x, y] = imageTile.getTileCoord();

    if (preset.isPickedFolder) {
      const file = getPickedTileFile(z, x, y);
      if (file) {
        const objUrl = URL.createObjectURL(file);
        img.onload = () => URL.revokeObjectURL(objUrl);
        img.onerror = () => URL.revokeObjectURL(objUrl);
        img.src = objUrl;
      } else {
        imageTile.setState(TileState.EMPTY);
      }
      return;
    }

    const cacheKey = `${preset.id}/${z}/${x}/${y}`;
    getCachedTileBlob(cacheKey).then((blob) => {
      if (blob) {
        const objUrl = URL.createObjectURL(blob);
        img.onload = () => URL.revokeObjectURL(objUrl);
        img.onerror = () => URL.revokeObjectURL(objUrl);
        img.src = objUrl;
      } else {
        img.src = src;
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
    source: fallbackSource,
    visible: false
  });

  const primarySource = new XYZ({
    wrapX: true,
    crossOrigin: null
  });
  const primaryLayer = new TileLayer({
    className: 'ol-layer-map-tiles',
    source: primarySource
  });

  const aeroSource = new XYZ({
    url: OFM_AERO_URL,
    minZoom: 7,
    maxZoom: 12,
    wrapX: true,
    crossOrigin: null,
    attributions: [
      'Airspace &copy; <a href="https://www.openflightmaps.org/" target="_blank" rel="noopener">openflightmaps</a>'
    ]
  });
  const aeroLayer = new TileLayer({
    className: 'ol-layer-map-tiles',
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
      fallbackSource.setUrl(preset.fallbackUrl);
      fallbackLayer.setVisible(true);
    } else {
      fallbackLayer.setVisible(false);
    }

    const recreatedSource = new XYZ({
      url: preset.url,
      minZoom: preset.minZoom ?? 0,
      maxZoom: preset.maxZoom ?? 19,
      wrapX: true,
      crossOrigin: null,
      attributions: preset.attributions,
      tileLoadFunction: buildOfflineAwareTileLoader(preset)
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
