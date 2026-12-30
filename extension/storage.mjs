const database = typeof indexedDB === 'undefined'
  ? Promise.resolve(null)
  : new Promise((resolve, reject) => {
    const request = indexedDB.open('page-graph-search', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('tasks', { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

export async function loadTask(id) {
  const db = await database
  if (!db) return undefined
  return new Promise((resolve, reject) => {
    const request = db.transaction('tasks').objectStore('tasks').get(id)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function listTasks(limit = 30) {
  const db = await database
  if (!db) return []
  return new Promise((resolve, reject) => {
    const request = db.transaction('tasks').objectStore('tasks').getAll()
    request.onsuccess = () => {
      const items = (request.result ?? [])
        .map(task => ({
          id: task.id,
          query: task.label ?? task.query ?? '',
          url: task.url ?? '',
          status: task.status ?? 'ready',
          attempts: task.attempts ?? 0,
          discovered: Object.keys(task.pages ?? {}).length,
          maxDepth: task.maxDepth ?? 50,
          includeCredentials: task.includeCredentials ?? true,
          useSemantic: task.useSemantic ?? true,
          updatedAt: task.updatedAt ?? task.createdAt ?? 0,
        }))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, Math.max(1, limit))
      resolve(items)
    }
    request.onerror = () => reject(request.error)
  })
}

const MAX_STORED_TASKS = 40
const MAX_TASK_AGE_MS = 14 * 24 * 60 * 60 * 1000
const knownSavedIds = new Set()

function pruneOldTasks(db) {
  return new Promise(resolve => {
    try {
      const tx = db.transaction('tasks', 'readwrite')
      const store = tx.objectStore('tasks')
      const req = store.getAll()
      req.onsuccess = () => {
        const now = Date.now()
        const rows = (req.result ?? [])
          .map(t => ({ id: t.id, updatedAt: t.updatedAt ?? t.createdAt ?? 0 }))
          .sort((a, b) => b.updatedAt - a.updatedAt)
        const toDelete = []
        rows.forEach((row, idx) => {
          if (idx >= MAX_STORED_TASKS || (idx >= 20 && now - row.updatedAt > MAX_TASK_AGE_MS)) {
            toDelete.push(row.id)
          }
        })
        for (const id of toDelete) {
          store.delete(id)
          knownSavedIds.delete(id)
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      resolve()
    }
  })
}

export async function clearTasks() {
  const db = await database
  if (!db) return
  knownSavedIds.clear()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('tasks', 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    tx.objectStore('tasks').clear()
  })
}

export async function saveTask(task) {
  const db = await database
  if (!db) return
  const record = { ...task, updatedAt: Date.now() }
  const isNew = !knownSavedIds.has(record.id)
  knownSavedIds.add(record.id)
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('tasks', 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    transaction.objectStore('tasks').put(record)
  })
  if (isNew) void pruneOldTasks(db)
}
