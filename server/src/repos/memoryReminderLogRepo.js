// One row per student + date + slot. tryClaim() is atomic, so two ticks (or two servers) can never both send.
// Statuses: sending, sent, retry (temporary failure, will be tried again), failed (permanent or out of attempts),
// not_sent_no_provider, skipped_complete (student finished before a retry was due).
export function createMemoryReminderLogRepo() {
  const rows = new Map()
  const key = (u, d, s) => `${u}|${d}|${s}`
  const copy = (r) => ({ ...r })
  return {
    kind: 'memory',
    async deleteAllForUser(userId) { for (const [k, r] of [...rows]) if (r.userId === userId) rows.delete(k) },
    _store: rows, // used only by the local-development file persistence
    async tryClaim(userId, date, slot) {
      const k = key(userId, date, slot)
      if (rows.has(k)) return false
      const now = new Date()
      rows.set(k, { userId, date, slot, status: 'sending', detail: '', attempts: 1, nextAttemptAt: null, at: now, updatedAt: now })
      return true
    },
    async setResult(userId, date, slot, status, detail = '', extra = {}) {
      const r = rows.get(key(userId, date, slot))
      if (r) Object.assign(r, { status, detail: String(detail).slice(0, 200), nextAttemptAt: null, ...extra, updatedAt: new Date() })
    },
    // Atomically takes rows whose retry time has come and marks them "sending" (attempts + 1). Each row is returned once.
    async claimDueRetries(now = new Date(), limit = 50) {
      const out = []
      for (const r of rows.values()) {
        if (out.length >= limit) break
        if (r.status === 'retry' && r.nextAttemptAt && new Date(r.nextAttemptAt) <= now) {
          Object.assign(r, { status: 'sending', attempts: (r.attempts || 1) + 1, nextAttemptAt: null, updatedAt: new Date() })
          out.push(copy(r))
        }
      }
      return out
    },
    async list() { return [...rows.values()].map(copy) },
    // Newest first, optional status filter, for the admin email log.
    async page({ status, userId, skip = 0, limit = 25 } = {}) {
      const all = [...rows.values()].filter((r) => (!status || r.status === status) && (!userId || String(r.userId) === String(userId))).sort((a, b) => new Date(b.updatedAt || b.at) - new Date(a.updatedAt || a.at))
      return { total: all.length, rows: all.slice(skip, skip + limit).map(copy) }
    },
    async countByStatus() {
      const c = {}; for (const r of rows.values()) c[r.status] = (c[r.status] || 0) + 1; return c
    },
    // Admin action: make failed rows eligible again (attempt counter restarts so they get a fresh set of tries).
    async requeueFailed(now = new Date()) {
      let n = 0
      for (const r of rows.values()) if (r.status === 'failed' && r.retryable !== false) { Object.assign(r, { status: 'retry', attempts: 0, nextAttemptAt: now, updatedAt: now }); n += 1 }
      return n
    },
  }
}
