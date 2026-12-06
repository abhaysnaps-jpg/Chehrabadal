import type { CacheStats, NormalizedLandmark } from '../types/studio';
import type { ColorStats } from './colorMatcher';
import type { FaceMeshTopology } from './faceMeshTopology';

const DB_NAME = 'kinoswap-model-cache';
const DB_VERSION = 1;
const STORE_NAME = 'models';
const LANDMARKER_KEY = 'face_landmarker_v1';

export interface CachedSourceIdentity {
  url: string;
  landmarks: NormalizedLandmark[];
  topology: FaceMeshTopology;
  colorStats: ColorStats;
  width: number;
  height: number;
  cachedAt: number;
}

class ModelAndFrameCache {
  private modelBufferPromise: Promise<Uint8Array> | null = null;
  private modelCachedInDb = false;
  private modelSizeBytes = 0;

  // In-memory LRU cache for parsed source face identities & Delaunay topologies
  private sourceIdentityCache = new Map<string, CachedSourceIdentity>();

  // In-memory LRU cache for timeline frame detections (quantized to 30fps buckets per video URL)
  private frameLandmarkCache = new Map<string, NormalizedLandmark[][]>();
  private readonly maxFrameCacheEntries = 2400;
  private frameCacheHits = 0;

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
    });
  }

  private async readFromDb(key: string): Promise<ArrayBuffer | null> {
    try {
      const db = await this.openDb();
      return await new Promise<ArrayBuffer | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          resolve(req.result instanceof ArrayBuffer ? req.result : null);
        };
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  private async writeToDb(key: string, buffer: ArrayBuffer): Promise<void> {
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(buffer, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Ignore storage quota errors cleanly
    }
  }

  /**
   * Loads the MediaPipe FaceLandmarker model buffer, reading from IndexedDB cache
   * when available so pooled workers and repeat sessions avoid redundant downloads.
   */
  public async getFaceLandmarkerModelBuffer(useCache = true): Promise<Uint8Array> {
    if (this.modelBufferPromise && useCache) {
      const cached = await this.modelBufferPromise;
      // Return a fresh copy because MediaPipe transfers or consumes typed arrays
      return new Uint8Array(cached);
    }

    const loader = (async () => {
      if (useCache) {
        const dbBuffer = await this.readFromDb(LANDMARKER_KEY);
        if (dbBuffer && dbBuffer.byteLength > 100_000) {
          this.modelCachedInDb = true;
          this.modelSizeBytes = dbBuffer.byteLength;
          return new Uint8Array(dbBuffer);
        }
      }

      const res = await fetch('/mediapipe/face_landmarker.task');
      if (!res.ok) {
        throw new Error(`Failed to fetch face_landmarker.task (${res.status})`);
      }
      const arrBuf = await res.arrayBuffer();
      this.modelSizeBytes = arrBuf.byteLength;

      if (useCache) {
        await this.writeToDb(LANDMARKER_KEY, arrBuf);
        this.modelCachedInDb = true;
      }

      return new Uint8Array(arrBuf);
    })();

    this.modelBufferPromise = loader;
    const bytes = await loader;
    return new Uint8Array(bytes);
  }

  public getSourceIdentity(url: string): CachedSourceIdentity | null {
    const hit = this.sourceIdentityCache.get(url);
    if (!hit) return null;
    // Refresh LRU order
    this.sourceIdentityCache.delete(url);
    this.sourceIdentityCache.set(url, hit);
    return hit;
  }

  public setSourceIdentity(identity: CachedSourceIdentity): void {
    if (this.sourceIdentityCache.size >= 24) {
      const oldestKey = this.sourceIdentityCache.keys().next().value;
      if (oldestKey) this.sourceIdentityCache.delete(oldestKey);
    }
    this.sourceIdentityCache.set(identity.url, identity);
  }

  private makeFrameKey(videoId: string, timeSeconds: number): string {
    // Quantize to ~30fps grid (33.3ms buckets)
    const bucket = Math.round(timeSeconds * 30);
    return `${videoId}::${bucket}`;
  }

  public getCachedFrameLandmarks(
    videoId: string,
    timeSeconds: number
  ): NormalizedLandmark[][] | null {
    const key = this.makeFrameKey(videoId, timeSeconds);
    const hit = this.frameLandmarkCache.get(key);
    if (!hit) return null;
    this.frameLandmarkCache.delete(key);
    this.frameLandmarkCache.set(key, hit);
    this.frameCacheHits++;
    return hit;
  }

  public setCachedFrameLandmarks(
    videoId: string,
    timeSeconds: number,
    faces: NormalizedLandmark[][]
  ): void {
    const key = this.makeFrameKey(videoId, timeSeconds);
    if (this.frameLandmarkCache.size >= this.maxFrameCacheEntries) {
      const oldestKey = this.frameLandmarkCache.keys().next().value;
      if (oldestKey) this.frameLandmarkCache.delete(oldestKey);
    }
    this.frameLandmarkCache.set(key, faces);
  }

  public clearFrameCache(): void {
    this.frameLandmarkCache.clear();
    this.frameCacheHits = 0;
  }

  public async clearAllCaches(): Promise<void> {
    this.sourceIdentityCache.clear();
    this.frameLandmarkCache.clear();
    this.frameCacheHits = 0;
    this.modelBufferPromise = null;
    this.modelCachedInDb = false;

    try {
      const db = await this.openDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore
    }
  }

  public getStats(): CacheStats {
    return {
      modelCachedInDb: this.modelCachedInDb,
      modelSizeBytes: this.modelSizeBytes,
      sourceTopologiesCached: this.sourceIdentityCache.size,
      frameLandmarksCached: this.frameLandmarkCache.size,
      frameCacheHits: this.frameCacheHits,
    };
  }
}

export const modelCache = new ModelAndFrameCache();
