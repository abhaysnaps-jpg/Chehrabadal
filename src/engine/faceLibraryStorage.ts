import type { FaceSlotMap, SwapSettings } from '../types/studio';

export interface StoredReferenceFace {
  id: string;
  name: string;
  url: string;
  createdAt: number;
}

export interface StoredRenderHistoryItem {
  id: string;
  title: string;
  mode: 'photo' | '3d' | 'video';
  thumbnailUrl: string;
  outputUrl?: string;
  createdAt: number;
  durationSec?: number;
  fileSizeMb?: number;
  projectKey?: string;
  parentId?: string | null;
  versionLabel?: string;
  settingsSnapshot?: SwapSettings;
  faceSlotMapSnapshot?: FaceSlotMap;
  fallbackSourceIdSnapshot?: string | null;
  threeDMaterialSnapshot?: {
    roughness: number;
    metalness: number;
    faceUrl: string;
  };
  c2paSignature?: string;
  aiCalibrationSummary?: string;
}

const DB_NAME = 'UniversalFaceEngineDB';
const DB_VERSION = 1;

export class FaceLibraryStorage {
  private static openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains('portraits')) {
          db.createObjectStore('portraits', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('history')) {
          db.createObjectStore('history', { keyPath: 'id' });
        }
      };
    });
  }

  public static async savePortrait(portrait: StoredReferenceFace): Promise<void> {
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('portraits', 'readwrite');
        const store = tx.objectStore('portraits');
        const req = store.put(portrait);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      // fallback in-memory or storage quota error
    }
  }

  public static async getPortraits(): Promise<StoredReferenceFace[]> {
    try {
      const db = await this.openDb();
      return await new Promise<StoredReferenceFace[]>((resolve, reject) => {
        const tx = db.transaction('portraits', 'readonly');
        const store = tx.objectStore('portraits');
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  }

  public static async deletePortrait(id: string): Promise<void> {
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('portraits', 'readwrite');
        const store = tx.objectStore('portraits');
        const req = store.delete(id);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {}
  }

  public static async saveHistory(item: StoredRenderHistoryItem): Promise<void> {
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('history', 'readwrite');
        const store = tx.objectStore('history');
        const req = store.put(item);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {}
  }

  public static async getHistory(): Promise<StoredRenderHistoryItem[]> {
    try {
      const db = await this.openDb();
      return await new Promise<StoredRenderHistoryItem[]>((resolve, reject) => {
        const tx = db.transaction('history', 'readonly');
        const store = tx.objectStore('history');
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result || []).sort((a, b) => b.createdAt - a.createdAt));
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  }

  public static async deleteHistory(id: string): Promise<void> {
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('history', 'readwrite');
        const store = tx.objectStore('history');
        const req = store.delete(id);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {}
  }
}
