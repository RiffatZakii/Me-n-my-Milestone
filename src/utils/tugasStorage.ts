import type { CelestialBodyId } from '../components/SolarSystemView';

export type TugasKind = 'pdf' | 'image' | 'file' | 'link' | 'note';

export interface StoredTugas {
  id: string;
  bodyId: CelestialBodyId;
  title: string;
  meta: string;
  summary: string;
  kind: TugasKind;
  fileName?: string;
  mimeType?: string;
  fileBlob?: Blob;
  externalUrl?: string;
  createdAt: number;
}

const DB_NAME = 'ascend-tugas-db';
const DB_VERSION = 1;
const STORE_NAME = 'assignments';
const BACKUP_KEY = 'ascend-tugas-backup-v1';

// Files up to this size are also mirrored into localStorage as a recovery
// copy. Large files stay in IndexedDB only (localStorage quota is tiny).
const MAX_BACKUP_FILE_BYTES = 1_000_000;

const STORAGE_BLOCKED_MESSAGE =
  'Penyimpanan browser diblokir. Nonaktifkan mode privat atau izinkan penyimpanan situs, lalu coba lagi.';
const FILE_TOO_LARGE_MESSAGE =
  'Penyimpanan browser tidak tersedia untuk file sebesar ini. Coba browser lain atau perkecil ukuran file.';

interface BackupEntry extends Omit<StoredTugas, 'fileBlob'> {
  fileDataUrl?: string;
}

type BackupMap = Record<string, BackupEntry[]>;

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        db?.close();
        return;
      }
      settled = true;
      resolve(db);
    };

    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('by_bodyId', 'bodyId', { unique: false });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        finish(db);
      };
      request.onerror = () => finish(null);
      request.onblocked = () => finish(null);
      window.setTimeout(() => finish(null), 4000);
    } catch {
      finish(null);
    }
  });
}

function requestPersistentStorage(): void {
  try {
    const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!storage?.persist || !storage.persisted) return;
    void storage.persisted().then((alreadyPersisted) => {
      if (!alreadyPersisted) {
        void storage.persist?.().catch(() => {});
      }
    }).catch(() => {});
  } catch {
    // Persistence request is best-effort only.
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Gagal membaca file'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) return null;
  try {
    const mimeType = match[1] || 'application/octet-stream';
    if (match[2]) {
      const binary = atob(match[3]);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      return new Blob([bytes], { type: mimeType });
    }
    return new Blob([decodeURIComponent(match[3])], { type: mimeType });
  } catch {
    return null;
  }
}

function readBackupMap(): BackupMap {
  try {
    if (typeof window === 'undefined' || !('localStorage' in window)) return {};
    const raw = window.localStorage.getItem(BACKUP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as BackupMap;
  } catch {
    return {};
  }
}

function writeBackupMap(map: BackupMap): boolean {
  try {
    if (typeof window === 'undefined' || !('localStorage' in window)) return false;
    window.localStorage.setItem(BACKUP_KEY, JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

function backupEntryToTugas(entry: BackupEntry): StoredTugas | null {
  if (!entry || typeof entry.id !== 'string' || typeof entry.bodyId !== 'string') {
    return null;
  }

  const { fileDataUrl, ...rest } = entry;
  const fileBlob = fileDataUrl ? dataUrlToBlob(fileDataUrl) : undefined;

  if ((rest.kind === 'pdf' || rest.kind === 'image' || rest.kind === 'file') && !fileBlob) {
    return null;
  }

  return {
    ...rest,
    mimeType: rest.mimeType || fileBlob?.type || undefined,
    fileBlob: fileBlob ?? undefined,
  };
}

async function upsertBackupEntry(tugas: StoredTugas): Promise<boolean> {
  if (tugas.fileBlob && tugas.fileBlob.size > MAX_BACKUP_FILE_BYTES) {
    return false;
  }

  let fileDataUrl: string | undefined;
  if (tugas.fileBlob) {
    try {
      fileDataUrl = await blobToDataUrl(tugas.fileBlob);
    } catch {
      return false;
    }
  }

  const { fileBlob: _fileBlob, ...rest } = tugas;
  const entry: BackupEntry = fileDataUrl ? { ...rest, fileDataUrl } : rest;

  const map = readBackupMap();
  const existing = Array.isArray(map[tugas.bodyId]) ? map[tugas.bodyId] : [];
  map[tugas.bodyId] = [...existing.filter((item) => item?.id !== tugas.id), entry];
  return writeBackupMap(map);
}

function loadBackupForBody(bodyId: CelestialBodyId): StoredTugas[] {
  const map = readBackupMap();
  const entries = Array.isArray(map[bodyId]) ? map[bodyId] : [];
  return entries
    .map(backupEntryToTugas)
    .filter((item): item is StoredTugas => item !== null && item.bodyId === bodyId);
}

function removeBackupEntry(id: string): boolean {
  const map = readBackupMap();
  let changed = false;
  for (const key of Object.keys(map)) {
    const entries = map[key];
    if (!Array.isArray(entries)) continue;
    const next = entries.filter((item) => item?.id !== id);
    if (next.length !== entries.length) {
      map[key] = next;
      changed = true;
    }
  }
  if (!changed) return true;
  return writeBackupMap(map);
}

function readFromDatabase(db: IDBDatabase, bodyId: CelestialBodyId): Promise<StoredTugas[]> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('by_bodyId');
      const req = index.getAll(bodyId);

      req.onsuccess = () => {
        const results = (req.result as StoredTugas[]) ?? [];
        resolve(results);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function writeToDatabase(db: IDBDatabase, tugas: StoredTugas): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite', { durability: 'strict' });
      const store = tx.objectStore(STORE_NAME);
      store.put(tugas);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save assignment'));
      tx.onabort = () => reject(tx.error ?? new Error('Failed to save assignment'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function loadTugasForBody(bodyId: CelestialBodyId): Promise<StoredTugas[]> {
  const backupItems = loadBackupForBody(bodyId);
  const db = await openDatabase();
  let dbItems: StoredTugas[] = [];

  if (db) {
    try {
      dbItems = await readFromDatabase(db, bodyId);
    } finally {
      db.close();
    }
  }

  const merged = new Map<string, StoredTugas>();
  for (const item of backupItems) {
    merged.set(item.id, item);
  }
  for (const item of dbItems) {
    const recovered = merged.get(item.id);
    merged.set(
      item.id,
      recovered?.fileBlob && !item.fileBlob ? { ...item, fileBlob: recovered.fileBlob } : item,
    );
  }

  return [...merged.values()].sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveTugas(tugas: StoredTugas): Promise<void> {
  requestPersistentStorage();

  const db = await openDatabase();
  let storedInDatabase = false;

  if (db) {
    try {
      await writeToDatabase(db, tugas);
      storedInDatabase = true;
    } catch {
      storedInDatabase = false;
    } finally {
      db.close();
    }
  }

  // Keep a localStorage mirror when possible so small files and notes survive
  // even if IndexedDB is blocked on a later visit.
  const mirroredToBackup = await upsertBackupEntry(tugas);

  if (storedInDatabase) return;

  if (!mirroredToBackup) {
    throw new Error(tugas.fileBlob ? FILE_TOO_LARGE_MESSAGE : STORAGE_BLOCKED_MESSAGE);
  }
}

export async function deleteTugas(id: string): Promise<void> {
  const db = await openDatabase();
  let deletedFromDatabase = false;

  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite', { durability: 'strict' });
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed to delete assignment'));
        tx.onabort = () => reject(tx.error ?? new Error('Failed to delete assignment'));
      });
      deletedFromDatabase = true;
    } catch {
      deletedFromDatabase = false;
    } finally {
      db.close();
    }
  }

  const removedFromBackup = removeBackupEntry(id);

  if (!deletedFromDatabase && !removedFromBackup) {
    throw new Error(STORAGE_BLOCKED_MESSAGE);
  }
}
