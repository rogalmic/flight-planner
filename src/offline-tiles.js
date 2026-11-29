import { greatCircleSegments } from './geodesy.js';

const DB_NAME = 'vfr_planner_tiles_v1';
const STORE_NAME = 'tiles';
const MAX_CORRIDOR_TILES = 200;

let dbPromise = null;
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

// --- Slippy Tile Math & Route Corridor Prefetcher ---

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

export function collectCorridorTiles(lonLatVertices, minZoom = 5, maxZoom = 10) {
  const samplePts = [];
  if (lonLatVertices.length === 1) {
    samplePts.push(lonLatVertices[0]);
  } else {
    for (let i = 0; i < lonLatVertices.length - 1; i++) {
      const segs = greatCircleSegments(lonLatVertices[i], lonLatVertices[i + 1], 32);
      for (const seg of segs) {
        for (const pt of seg) samplePts.push(pt);
      }
    }
  }

  const seen = new Set();
  const tiles = [];

  for (let z = minZoom; z <= maxZoom; z++) {
    const n = 2 ** z;
    // Include 1-tile neighbor halo at mid zooms for corridor width
    const pad = z <= 8 ? 1 : 0;
    for (const [lon, lat] of samplePts) {
      const [cx, cy] = lonLatToTileXY(lon, lat, z);
      for (let dx = -pad; dx <= pad; dx++) {
        for (let dy = -pad; dy <= pad; dy++) {
          const x = ((cx + dx) % n + n) % n;
          const y = Math.min(n - 1, Math.max(0, cy + dy));
          const id = `${z}/${x}/${y}`;
          if (!seen.has(id)) {
            seen.add(id);
            tiles.push({ z, x, y });
            if (tiles.length >= MAX_CORRIDOR_TILES) return tiles;
          }
        }
      }
    }
  }

  return tiles;
}

/**
 * Download and store route corridor tiles into IndexedDB for offline flight use.
 */
export async function cacheRouteCorridorTiles({
  preset,
  lonLatVertices,
  onProgress
}) {
  if (!preset || preset.isLocal || !preset.url.startsWith('http')) {
    throw new Error('Select an online map layer first to cache its tiles.');
  }

  const minZ = Math.max(5, preset.minZoom ?? 5);
  const maxZ = Math.min(10, preset.maxZoom ?? 10);
  const tiles = collectCorridorTiles(lonLatVertices, minZ, maxZ);

  let completed = 0;
  let stored = 0;
  onProgress?.(0, tiles.length);

  const concurrency = 4;
  let cursor = 0;

  async function worker() {
    while (cursor < tiles.length) {
      const item = tiles[cursor++];
      const cacheKey = `${preset.id}/${item.z}/${item.x}/${item.y}`;
      const existing = await getCachedTileBlob(cacheKey);
      if (existing) {
        stored++;
      } else {
        const url = resolveTileTemplateUrl(preset.url, item.z, item.x, item.y);
        try {
          const res = await fetch(url);
          if (res.ok) {
            const blob = await res.blob();
            if (await putCachedTileBlob(cacheKey, blob)) stored++;
          }
        } catch {
          // skip failed tile
        }
      }
      completed++;
      onProgress?.(completed, tiles.length);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return { requested: tiles.length, stored };
}
