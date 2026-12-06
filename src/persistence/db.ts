// IndexedDB persistence: save games and imported map packs (stored as Blobs, read lazily).
import type { SerializedGame } from '../game/save';
import type { MapPack } from '../map/manifest';

const DB_NAME = 'world-command';
const DB_VERSION = 1;

export interface SaveMeta {
  id: string;
  name: string;
  createdAt: number;
  gameTime: number;
  regionName: string;
  regionBounds: [number, number, number, number];
  units: number;
  buildings: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('saveMeta')) d.createObjectStore('saveMeta', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('saveData')) d.createObjectStore('saveData');
      if (!d.objectStoreNames.contains('mapPacks')) d.createObjectStore('mapPacks', { keyPath: 'entry.id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function done(tx: IDBTransaction) {
  return new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
}
function req<T>(r: IDBRequest<T>) {
  return new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

export async function writeSave(meta: SaveMeta, data: SerializedGame) {
  const d = await db();
  const tx = d.transaction(['saveMeta', 'saveData'], 'readwrite');
  tx.objectStore('saveMeta').put(meta);
  tx.objectStore('saveData').put(data, meta.id);
  await done(tx);
}
export async function listSaves(): Promise<SaveMeta[]> {
  const d = await db();
  const all = await req(d.transaction('saveMeta').objectStore('saveMeta').getAll() as IDBRequest<SaveMeta[]>);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}
export async function readSave(id: string): Promise<SerializedGame | undefined> {
  const d = await db();
  return req(d.transaction('saveData').objectStore('saveData').get(id) as IDBRequest<SerializedGame | undefined>);
}
export async function deleteSave(id: string) {
  const d = await db();
  const tx = d.transaction(['saveMeta', 'saveData'], 'readwrite');
  tx.objectStore('saveMeta').delete(id);
  tx.objectStore('saveData').delete(id);
  await done(tx);
}

export interface StoredPack { entry: MapPack; blob: Blob }
export async function listImportedPacks(): Promise<StoredPack[]> {
  const d = await db();
  return req(d.transaction('mapPacks').objectStore('mapPacks').getAll() as IDBRequest<StoredPack[]>);
}
export async function putImportedPack(p: StoredPack) {
  const d = await db();
  const tx = d.transaction('mapPacks', 'readwrite');
  tx.objectStore('mapPacks').put(p);
  await done(tx);
}
export async function deleteImportedPack(id: string) {
  const d = await db();
  const tx = d.transaction('mapPacks', 'readwrite');
  tx.objectStore('mapPacks').delete(id);
  await done(tx);
}
