const IDB_NAME = 'dubias-checker-cache-v1'
const IDB_VERSION = 2

export const STORE_SNAPSHOTS = 'snapshots'
export const STORE_ENGINE = 'engine'

export function openCacheDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
          db.createObjectStore(STORE_SNAPSHOTS)
        }
        if (!db.objectStoreNames.contains(STORE_ENGINE)) {
          db.createObjectStore(STORE_ENGINE)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function idbGet<T>(store: string, key: string): Promise<T | null> {
  const db = await openCacheDB()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readonly')
      const req = tx.objectStore(store).get(key)
      req.onsuccess = () => { db.close(); resolve((req.result as T) ?? null) }
      req.onerror = () => { db.close(); resolve(null) }
    } catch {
      try { db.close() } catch {}
      resolve(null)
    }
  })
}

export async function idbSet<T>(store: string, key: string, value: T): Promise<boolean> {
  const db = await openCacheDB()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite')
      tx.objectStore(store).put(value, key)
      tx.oncomplete = () => { db.close(); resolve(true) }
      tx.onerror = () => { db.close(); resolve(false) }
    } catch {
      try { db.close() } catch {}
      resolve(false)
    }
  })
}

export async function idbClearAll(): Promise<boolean> {
  const db = await openCacheDB()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_SNAPSHOTS, STORE_ENGINE], 'readwrite')
      tx.objectStore(STORE_SNAPSHOTS).clear()
      tx.objectStore(STORE_ENGINE).clear()
      tx.oncomplete = () => { db.close(); resolve(true) }
      tx.onerror = () => { db.close(); resolve(false) }
    } catch {
      try { db.close() } catch {}
      resolve(false)
    }
  })
}
