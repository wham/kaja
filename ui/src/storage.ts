const DB_NAME = "kaja";
const UI_STATE_STORE = "ui-state";
const TYPE_MEMORY_STORE = "type-memory";
// The one store nothing is read out of at startup: a call's payload once it has left
// the heap, fetched back only when a row is selected. See payloadArchive.ts.
const PAYLOAD_STORE = "call-payloads";
// The other store read per entry rather than whole: the manifest an app last compiled
// to, wanted once per app when the window opens. See manifestCache.ts.
const MANIFEST_STORE = "app-manifests";
const DB_VERSION = 4;
const WRITE_DEBOUNCE_MS = 500;
// A write is held back while writes keep arriving, but never longer than this: a
// keystroke a second would otherwise keep a draft off the disk for as long as it lasts.
const WRITE_MAX_WAIT_MS = 5000;

// A database per workspace; the default keeps the one there was. The window's own
// keys stay in the shared one whichever workspace is open.
export interface WorkspaceStorage {
  dir: string;
  default: boolean;
}

const WINDOW_KEYS = new Set([
  "sidebarWidth",
  "sidebarCollapsed",
  "sidebarTab",
  "editorHeight",
  "editorHeightAuto",
  "editorWidth",
  "editorLayout",
  "logPlace",
  "logHeight",
  "colorMode",
  "zoom",
  "featurePreview:previewApps",
  "payloadRawJson",
]);

function databaseName(workspace: WorkspaceStorage | undefined): string {
  return workspace === undefined || workspace.default ? DB_NAME : `${DB_NAME}:${workspace.dir}`;
}

let cache = new Map<string, any>();
let typeMemoryCache = new Map<string, any>();
let db: IDBDatabase | null = null;
let windowDb: IDBDatabase | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;
let writesHeldSince = 0;
let typeMemoryWriteTimer: ReturnType<typeof setTimeout> | null = null;
const pendingWrites = new Map<string, any>();
const pendingTypeMemoryWrites = new Map<string, any>();
const pendingTypeMemoryDeletes = new Set<string>();

function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(UI_STATE_STORE)) {
        database.createObjectStore(UI_STATE_STORE);
      }
      if (!database.objectStoreNames.contains(TYPE_MEMORY_STORE)) {
        database.createObjectStore(TYPE_MEMORY_STORE);
      }
      if (!database.objectStoreNames.contains(PAYLOAD_STORE)) {
        // Keyed by an ordinal the archive hands out, so letting the oldest go is one
        // range delete; the index is what takes a run's payloads with the run.
        database.createObjectStore(PAYLOAD_STORE).createIndex("runId", "runId");
      }
      if (!database.objectStoreNames.contains(MANIFEST_STORE)) {
        database.createObjectStore(MANIFEST_STORE);
      }
    };
    request.onsuccess = () => {
      // Another tab upgrading the schema is held up by this connection, so it is let
      // go rather than making the newer window wait on the older one.
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    // A tab still on the old schema is one this window cannot wait out — it goes on
    // without a database rather than never drawing.
    request.onblocked = () => reject(new Error("A window on an older version of Kaja is holding the database open"));
  });
}

function readAllFromStore(database: IDBDatabase, storeName: string): Promise<Map<string, any>> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readonly");
    const store = transaction.objectStore(storeName);
    const request = store.openCursor();
    const entries = new Map<string, any>();
    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor) {
        entries.set(cursor.key as string, cursor.value);
        cursor.continue();
      } else {
        resolve(entries);
      }
    };
    request.onerror = () => reject(request.error);
  });
}

// A write that was refused is work that is gone, so it is an error and lands in the
// footer. Nothing else in the app would ever say so - and a quota refusal arrives on
// the transaction rather than from the call that opened it.
function reportRefused(transaction: IDBTransaction, what: string): void {
  transaction.onerror = () => console.error(`Failed to write to ${what}:`, transaction.error);
  transaction.onabort = () => console.error(`Failed to write to ${what}:`, transaction.error ?? "the transaction was aborted");
}

function writeUiState(database: IDBDatabase | null, writes: Map<string, any>): void {
  if (!database || writes.size === 0) return;
  try {
    const transaction = database.transaction(UI_STATE_STORE, "readwrite");
    reportRefused(transaction, "storage");
    const store = transaction.objectStore(UI_STATE_STORE);
    for (const [key, value] of writes) {
      store.put(value, key);
    }
  } catch (error) {
    console.error("Failed to write to storage:", error);
  }
}

function flushWrites(): void {
  if (pendingWrites.size === 0) return;
  const writes = new Map(pendingWrites);
  pendingWrites.clear();
  if (writeTimer !== null) clearTimeout(writeTimer);
  writeTimer = null;
  writesHeldSince = 0;
  if (windowDb === db) {
    writeUiState(db, writes);
    return;
  }
  const workspaceWrites = new Map<string, any>();
  const windowWrites = new Map<string, any>();
  for (const [key, value] of writes) {
    (WINDOW_KEYS.has(key) ? windowWrites : workspaceWrites).set(key, value);
  }
  writeUiState(db, workspaceWrites);
  writeUiState(windowDb, windowWrites);
}

function flushTypeMemoryWrites(): void {
  if (!db || (pendingTypeMemoryWrites.size === 0 && pendingTypeMemoryDeletes.size === 0)) return;
  const writes = new Map(pendingTypeMemoryWrites);
  const deletes = new Set(pendingTypeMemoryDeletes);
  pendingTypeMemoryWrites.clear();
  pendingTypeMemoryDeletes.clear();
  typeMemoryWriteTimer = null;
  try {
    const transaction = db.transaction(TYPE_MEMORY_STORE, "readwrite");
    reportRefused(transaction, "type memory storage");
    const store = transaction.objectStore(TYPE_MEMORY_STORE);
    for (const [key, value] of writes) {
      store.put(value, key);
    }
    for (const key of deletes) {
      store.delete(key);
    }
  } catch (error) {
    console.error("Failed to write to type memory storage:", error);
  }
}

export async function initializeStorage(workspace?: WorkspaceStorage): Promise<void> {
  try {
    const name = databaseName(workspace);
    db = await openDatabase(name);
    windowDb = name === DB_NAME ? db : await openDatabase(DB_NAME);
    cache = await readAllFromStore(db, UI_STATE_STORE);
    if (windowDb !== db) {
      for (const key of WINDOW_KEYS) cache.delete(key);
      for (const [key, value] of await readAllFromStore(windowDb, UI_STATE_STORE)) {
        if (WINDOW_KEYS.has(key)) cache.set(key, value);
      }
    }
    typeMemoryCache = await readAllFromStore(db, TYPE_MEMORY_STORE);
  } catch (error) {
    console.error("Failed to initialize storage:", error);
  }
}

// Asked before a payload is handed over, so shelving one costs no transaction when
// there is nowhere to put it.
export function payloadStoreAvailable(): boolean {
  return db !== null;
}

/**
 * The payload store, opened per transaction. Everything else here is a cache read
 * once and answered from memory; this one is deliberately not, so the caller gets the
 * store rather than its contents. A database that isn't there yet is not a failure —
 * the archive simply has nowhere to write and the row says so.
 */
export function payloadStore(mode: IDBTransactionMode): IDBObjectStore | null {
  return openStore(PAYLOAD_STORE, mode);
}

export function manifestStore(mode: IDBTransactionMode): IDBObjectStore | null {
  return openStore(MANIFEST_STORE, mode);
}

function openStore(name: string, mode: IDBTransactionMode): IDBObjectStore | null {
  if (!db) return null;
  try {
    const transaction = db.transaction(name, mode);
    if (mode === "readwrite") reportRefused(transaction, name);
    return transaction.objectStore(name);
  } catch {
    return null;
  }
}

export function getPersistedValue<T>(key: string): T | undefined {
  return cache.get(key) as T | undefined;
}

// Everything held back, on its way out: a window closing, above all.
export function flushPersistedWrites(): void {
  flushWrites();
  flushTypeMemoryWrites();
}

export function setPersistedValue(key: string, value: any): void {
  cache.set(key, value);
  pendingWrites.set(key, value);
  const now = Date.now();
  if (writeTimer === null) writesHeldSince = now;
  else clearTimeout(writeTimer);
  if (now - writesHeldSince >= WRITE_MAX_WAIT_MS) {
    flushWrites();
    return;
  }
  writeTimer = setTimeout(flushWrites, WRITE_DEBOUNCE_MS);
}

// Type memory storage functions
export function getTypeMemoryValue<T>(key: string): T | undefined {
  return typeMemoryCache.get(key) as T | undefined;
}

export function setTypeMemoryValue(key: string, value: any): void {
  typeMemoryCache.set(key, value);
  pendingTypeMemoryDeletes.delete(key);
  pendingTypeMemoryWrites.set(key, value);
  if (typeMemoryWriteTimer !== null) {
    clearTimeout(typeMemoryWriteTimer);
  }
  typeMemoryWriteTimer = setTimeout(flushTypeMemoryWrites, WRITE_DEBOUNCE_MS);
}

export function deleteTypeMemoryValue(key: string): void {
  typeMemoryCache.delete(key);
  pendingTypeMemoryWrites.delete(key);
  pendingTypeMemoryDeletes.add(key);
  if (typeMemoryWriteTimer !== null) {
    clearTimeout(typeMemoryWriteTimer);
  }
  typeMemoryWriteTimer = setTimeout(flushTypeMemoryWrites, WRITE_DEBOUNCE_MS);
}

export function getAllTypeMemoryKeys(): string[] {
  return Array.from(typeMemoryCache.keys());
}

export function getTypeMemoryKeyCount(): number {
  return typeMemoryCache.size;
}

export function clearTypeMemoryStore(): void {
  for (const key of typeMemoryCache.keys()) {
    pendingTypeMemoryDeletes.add(key);
    pendingTypeMemoryWrites.delete(key);
  }
  typeMemoryCache.clear();
  if (typeMemoryWriteTimer !== null) {
    clearTimeout(typeMemoryWriteTimer);
  }
  typeMemoryWriteTimer = setTimeout(flushTypeMemoryWrites, WRITE_DEBOUNCE_MS);
}
