import { greatCircleSegments } from './geodesy.js';

const DB_NAME = 'vfr_planner_tiles_v1';
const STORE_NAME = 'tiles';
const MAX_CORRIDOR_TILES = 900;
const MAX_TOTAL_CACHED_TILES = 6000;

let dbPromise = null;
let writesSincePrune = 0;
const memoryFolderFiles = new Map(); // "z/x/y" -> File

function openTileDb() {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function getCachedTileBlob(cacheKey) {
  const db = await openTileDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(cacheKey);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putCachedTileBlob(cacheKey, blob) {
  const db = await openTileDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, cacheKey);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function pruneExcessTilesIfNeeded() {
  const total = await countCachedTiles();
  if (total <= MAX_TOTAL_CACHED_TILES) return;
  const db = await openTileDb();
  if (!db) return;
  const toDelete = total - MAX_TOTAL_CACHED_TILES + 100;

  await new Promise((resolve) => {
    try {
      let removed = 0;
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const cursorReq = tx.objectStore(STORE_NAME).openKeyCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor && removed < toDelete) {
          tx.objectStore(STORE_NAME).delete(cursor.key);
          removed++;
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Opportunistically save a viewed online tile so OSM (no-cache) and OFM (1h max-age)
 * remain available offline throughout a multi-hour flight.
 */
export async function saveViewedTileBlob(cacheKey, blob) {
  if (!blob || blob.size === 0) return;
  const ok = await putCachedTileBlob(cacheKey, blob);
  if (ok) {
    writesSincePrune++;
    if (writesSincePrune >= 60) {
      writesSincePrune = 0;
      pruneExcessTilesIfNeeded();
    }
  }
}

export async function countCachedTiles() {
  const db = await openTileDb();
  if (!db) return 0;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
    } catch {
      resolve(0);
    }
  });
}

export async function clearCachedTiles() {
  const db = await openTileDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// --- Local Directory Picker Indexing ---

export function indexPickedTileFiles(fileList) {
  memoryFolderFiles.clear();
  for (const file of fileList || []) {
    const rel = String(file.webkitRelativePath || file.name || '').replace(/\\/g, '/');
    const match = rel.match(/(?:^|\/)(\d+)\/(\d+)\/(\d+)\.(png|jpg|jpeg|webp)$/i);
    if (match) {
      const key = `${match[1]}/${match[2]}/${match[3]}`;
      memoryFolderFiles.set(key, file);
    }
  }
  return memoryFolderFiles.size;
}

export function getPickedTileFile(z, x, y) {
  return memoryFolderFiles.get(`${z}/${x}/${y}`) || null;
}

export function getPickedTileCount() {
  return memoryFolderFiles.size;
}

// --- Slippy Tile Math & Route Corridor + Airfield Terminal Prefetcher ---

function lonLatToTileXY(lon, lat, z) {
  const n = 2 ** z;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const x = Math.min(n - 1, Math.max(0, Math.floor(((lon + 180) / 360) * n)));
  const latRad = (clampedLat * Math.PI) / 180;
  const y = Math.min(
    n - 1,
    Math.max(
      0,
      Math.floor(
        ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
      )
    )
  );
  return [x, y];
}

export function resolveTileTemplateUrl(template, z, x, y) {
  return template
    .replace(/\{([a-z])-([a-z])\}/i, (_, startChar, endChar) => {
      const start = startChar.charCodeAt(0);
      const end = endChar.charCodeAt(0);
      const code = start + ((x + y) % Math.max(1, end - start + 1));
      return String.fromCharCode(code);
    })
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

/**
 * Collect sharp mobile-ready corridor tiles (z = minZoom..12 along the full route)
 * plus high-resolution airfield rings (z = 13..14) around every waypoint.
 */
export function collectCorridorTiles(
  lonLatVertices,
  minZoom = 5,
  maxZoom = 14,
  maxTiles = MAX_CORRIDOR_TILES
) {
  const isSinglePoint = lonLatVertices.length === 1;
  const samplePts = [];
  if (isSinglePoint) {
    samplePts.push(lonLatVertices[0]);
  } else {
    for (let i = 0; i < lonLatVertices.length - 1; i++) {
      const [lon1, lat1] = lonLatVertices[i];
      const [lon2, lat2] = lonLatVertices[i + 1];
      // Dense ~1.8 km sampling so zero z=11/12 tiles are skipped on long legs
      const approxDeg = Math.hypot(lon2 - lon1, lat2 - lat1);
      const steps = Math.min(280, Math.max(48, Math.ceil(approxDeg * 60)));
      const segs = greatCircleSegments(lonLatVertices[i], lonLatVertices[i + 1], steps);
      for (const seg of segs) {
        for (const pt of seg) samplePts.push(pt);
      }
    }
  }

  const seen = new Set();
  const tiles = [];

  const pushHalo = (pts, z, pad) => {
    const n = 2 ** z;
    for (const [lon, lat] of pts) {
      const [cx, cy] = lonLatToTileXY(lon, lat, z);
      for (let dx = -pad; dx <= pad; dx++) {
        for (let dy = -pad; dy <= pad; dy++) {
          const x = ((cx + dx) % n + n) % n;
          const y = Math.min(n - 1, Math.max(0, cy + dy));
          const id = `${z}/${x}/${y}`;
          if (!seen.has(id)) {
            seen.add(id);
            tiles.push({ z, x, y });
            if (tiles.length >= maxTiles) return true;
          }
        }
      }
    }
    return false;
  };

  if (isSinglePoint) {
    // Local flying area around current map center when no route is plotted
    for (let z = minZoom; z <= Math.min(14, maxZoom); z++) {
      const pad = z <= 13 ? 2 : 1;
      if (pushHalo(samplePts, z, pad)) return tiles;
    }
    return tiles;
  }

  // 1. Full-width en-route corridor (z = minZoom..11 with 3x3 halo, z = 12 along track)
  const corridorMaxZ = Math.min(12, maxZoom);
  for (let z = minZoom; z <= corridorMaxZ; z++) {
    const pad = z <= 11 ? 1 : 0;
    if (pushHalo(samplePts, z, pad)) return tiles;
  }

  // 2. Ensure 3x3 halo at z=12 around every waypoint
  if (maxZoom >= 12 && minZoom <= 12) {
    if (pushHalo(lonLatVertices, 12, 1)) return tiles;
  }

  // 3. High-DPI terminal / airfield detail (z=13 5x5 ~24km, z=14 3x3 ~7km) around waypoints
  if (maxZoom >= 13 && minZoom <= 13) {
    if (pushHalo(lonLatVertices, 13, 2)) return tiles;
  }
  if (maxZoom >= 14 && minZoom <= 14) {
    if (pushHalo(lonLatVertices, 14, 1)) return tiles;
  }

  return tiles;
}

/**
 * Download and store route corridor + terminal tiles (including fallback overview
 * and OpenFlightMaps +Aero airspace overlay when active) into IndexedDB.
 */
export async function cacheRouteCorridorTiles({
  preset,
  includeAero = false,
  aeroUrl = '',
  lonLatVertices,
  onProgress
}) {
  if (!preset || preset.isLocal || !preset.url.startsWith('http')) {
    throw new Error('Select an online map layer first to cache its tiles.');
  }

  const jobs = [];

  // 1. Overview fallback tiles (e.g. z=5..7 under OpenFlightMaps or FAA Sectional)
  if (preset.fallbackUrl && (preset.minZoom ?? 0) > 5) {
    const fbMaxZ = Math.min(7, (preset.minZoom ?? 7) - 1);
    const fbTiles = collectCorridorTiles(lonLatVertices, 5, fbMaxZ, 80);
    for (const t of fbTiles) {
      jobs.push({
        cacheKey: `fallback-${preset.id}/${t.z}/${t.x}/${t.y}`,
        url: resolveTileTemplateUrl(preset.fallbackUrl, t.z, t.x, t.y)
      });
    }
  }

  // 2. Primary map corridor (z=min..12) + high-DPI airfield rings (z=13..14)
  const minZ = Math.max(5, preset.minZoom ?? 5);
  const maxZ = Math.min(14, preset.maxZoom ?? 14);
  const baseTiles = collectCorridorTiles(lonLatVertices, minZ, maxZ, MAX_CORRIDOR_TILES);
  for (const t of baseTiles) {
    jobs.push({
      cacheKey: `${preset.id}/${t.z}/${t.x}/${t.y}`,
      url: resolveTileTemplateUrl(preset.url, t.z, t.x, t.y)
    });
  }

  // 3. OpenFlightMaps +Aero VFR airspace layer (z=7..12) when active
  if (includeAero && aeroUrl && aeroUrl.startsWith('http')) {
    const aeroTiles = collectCorridorTiles(lonLatVertices, 7, 12, MAX_CORRIDOR_TILES);
    for (const t of aeroTiles) {
      jobs.push({
        cacheKey: `ofm-aero/${t.z}/${t.x}/${t.y}`,
        url: resolveTileTemplateUrl(aeroUrl, t.z, t.x, t.y)
      });
    }
  }

  let completed = 0;
  let stored = 0;
  onProgress?.(0, jobs.length);

  const concurrency = 6;
  let cursor = 0;

  async function worker() {
    while (cursor < jobs.length) {
      const job = jobs[cursor++];
      const existing = await getCachedTileBlob(job.cacheKey);
      if (existing) {
        stored++;
      } else {
        try {
          const res = await fetch(job.url);
          if (res.ok) {
            const blob = await res.blob();
            if (await putCachedTileBlob(job.cacheKey, blob)) stored++;
          }
        } catch {
          // skip failed tile
        }
      }
      completed++;
      onProgress?.(completed, jobs.length);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return { requested: jobs.length, stored };
}
