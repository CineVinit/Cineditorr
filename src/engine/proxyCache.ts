import { MediaAsset } from '../types/editor';

const DB_NAME = 'cineeditor-proxy-cache';
const DB_VERSION = 1;
const STORE_NAME = 'proxies';

export interface CachedProxyEntry {
  cacheKey: string;
  mediaId: string;
  sourceFingerprint: string;
  blob: Blob;
  width: number;
  height: number;
  codec: string;
  fileSize: number;
  createdAt: string;
  lastAccessed: number;
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'cacheKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open proxy cache database.'));
  });
}

export function buildSourceFingerprint(asset: MediaAsset): string {
  return `${asset.name}|${asset.fileSize}|${asset.width}x${asset.height}|${asset.duration.toFixed(2)}`;
}

export function buildProxyCacheKey(
  mediaId: string,
  sourceFingerprint: string,
  targetHeight: number,
  codec: string
): string {
  let hash = 2166136261;
  const input = `${mediaId}::${sourceFingerprint}::${targetHeight}::${codec}`;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `px_${(hash >>> 0).toString(16)}_${targetHeight}p`;
}

export async function saveProxyBlob(entry: CachedProxyEntry): Promise<void> {
  const db = await openCacheDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(entry);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to save proxy file to cache.'));
    };
  });
}

export async function loadProxyBlob(cacheKey: string): Promise<CachedProxyEntry | null> {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(cacheKey);
      req.onsuccess = () => {
        const result = (req.result as CachedProxyEntry | undefined) || null;
        if (result) {
          result.lastAccessed = Date.now();
          store.put(result);
        }
        resolve(result);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function deleteProxyBlob(cacheKey: string): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(cacheKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // ignore cache deletion errors
  }
}

export async function listAllCachedProxies(): Promise<CachedProxyEntry[]> {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as CachedProxyEntry[]) || []);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    });
  } catch {
    return [];
  }
}

export async function getTotalCacheBytes(): Promise<number> {
  const entries = await listAllCachedProxies();
  return entries.reduce((sum, e) => sum + (e.fileSize || e.blob?.size || 0), 0);
}

/**
 * Deletes cached proxy blobs not referenced by any current media asset.
 * Never touches original media files.
 */
export async function clearUnusedProxies(activeCacheKeys: Set<string>): Promise<number> {
  const entries = await listAllCachedProxies();
  let removedBytes = 0;
  for (const entry of entries) {
    if (!activeCacheKeys.has(entry.cacheKey)) {
      removedBytes += entry.fileSize || entry.blob?.size || 0;
      await deleteProxyBlob(entry.cacheKey);
    }
  }
  return removedBytes;
}

/**
 * Evicts oldest non-protected proxies when total cache exceeds maxCacheMB.
 */
export async function enforceCacheLimit(
  maxCacheMB: number,
  protectedKeys: Set<string>
): Promise<number> {
  const limitBytes = Math.max(32, maxCacheMB) * 1024 * 1024;
  const entries = await listAllCachedProxies();
  let total = entries.reduce((sum, e) => sum + (e.fileSize || e.blob?.size || 0), 0);
  if (total <= limitBytes) return 0;

  const evictable = entries
    .filter((e) => !protectedKeys.has(e.cacheKey))
    .sort((a, b) => (a.lastAccessed || 0) - (b.lastAccessed || 0));

  let freed = 0;
  for (const item of evictable) {
    if (total <= limitBytes) break;
    const sz = item.fileSize || item.blob?.size || 0;
    await deleteProxyBlob(item.cacheKey);
    total -= sz;
    freed += sz;
  }
  return freed;
}
