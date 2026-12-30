import type { ContentLibraryBackend } from './UnifiedContentLibrary'
import type { Asset, WorkspaceEntry } from './api'

type Store = 'entries' | 'assets' | 'images' | 'cache'
function openLibrary(scope: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('zsverse-library-v1:' + scope, 1)
    request.onupgradeneeded = () => {
      for (const key of ['entries', 'assets', 'images', 'cache']) request.result.createObjectStore(key)
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

export function localLibrary(scope: string): ContentLibraryBackend {
  async function transaction<T>(stores: Store[], mode: IDBTransactionMode,
    run: (tx: IDBTransaction, done: (result: T) => void) => void) {
    const db = await openLibrary(scope)
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(stores, mode)
        let value: T
        tx.oncomplete = () => resolve(value)
        tx.onabort = () => reject(tx.error ?? new Error('本地内容已变更，请刷新后重试。'))
        run(tx, result => { value = result })
      })
    } finally {
      db.close()
    }
  }
  function all<T>(store: Store) {
    return transaction<{ entries: T[] }>([store], 'readonly', (tx, done) => {
      const request = tx.objectStore(store).getAll()
      request.onsuccess = () => done({ entries: request.result })
    })
  }
  return {
    listWorkspace: () => all<WorkspaceEntry<unknown>>('entries'),
    listAssets: () => all<Asset>('assets'),
    saveWorkspace: (kind, id, baseRevision, value) => transaction(['entries'], 'readwrite', (tx, done) => {
      const store = tx.objectStore('entries')
      const key = [kind, id]
      const current = store.get(key)
      current.onsuccess = () => {
        if ((current.result?.revision ?? 0) !== baseRevision) return tx.abort()
        const revision = baseRevision + 1
        store.put({ kind, id, revision, value, updatedAt: new Date().toISOString() }, key)
        done({ revision })
      }
    }),
    uploadAsset: (file, name) => transaction(['assets', 'images'], 'readwrite', (tx, done) => {
      const id = crypto.randomUUID()
      tx.objectStore('assets').add({
        id, name, sizeBytes: file.size, contentType: file.type, createdAt: new Date().toISOString(),
      }, id)
      tx.objectStore('images').add(file, id)
      done({ id })
    }),
    readAsset: id => transaction(['images'], 'readonly', (tx, done) => {
      const image = tx.objectStore('images').get(id)
      image.onsuccess = () => image.result ? done(image.result) : tx.abort()
    }),
    removeAsset: id => transaction(['assets', 'images'], 'readwrite', (tx, done) => {
      tx.objectStore('assets').delete(id)
      tx.objectStore('images').delete(id)
      done(undefined)
    }),
  }
}

export function cachedReader(scope: string, read: NonNullable<ContentLibraryBackend['readAsset']>) {
  const pending = new Map<string, Promise<Blob>>()
  async function load(id: string) {
    const db = await openLibrary(scope).catch(() => null)
    try {
      if (db) {
        const hit = await new Promise<Blob | undefined>(resolve => {
          const request = db.transaction('cache').objectStore('cache').get(id)
          request.onsuccess = () => resolve(request.result?.blob)
          request.onerror = () => resolve(undefined)
        })
        if (hit) return hit
      }
      const blob = await read(id)
      if (db) {
        const cache = db.transaction('cache', 'readwrite').objectStore('cache')
        cache.put({ blob, saved: Date.now() }, id)
        const count = cache.count()
        count.onsuccess = () => {
          if (count.result <= 64) return
          const cursor = cache.openKeyCursor()
          cursor.onsuccess = () => {
            if (cursor.result) cache.delete(cursor.result.key)
          }
        }
      }
      return blob
    } finally {
      db?.close()
    }
  }
  return (id: string) => {
    let request = pending.get(id)
    if (!request) {
      request = load(id).finally(() => pending.delete(id))
      pending.set(id, request)
    }
    return request
  }
}
