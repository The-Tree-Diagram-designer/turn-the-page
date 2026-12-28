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

export async function saveTask(task) {
  const db = await database
  if (!db) return
  const record = { ...task, updatedAt: Date.now() }
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('tasks', 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    transaction.objectStore('tasks').put(record)
  })
}
