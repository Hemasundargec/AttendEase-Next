// In-memory user store used by tests. Mirrors the contract of mongoUserRepo.js exactly.
import { randomUUID } from 'node:crypto'
import { DuplicateUserError } from './errors.js'

export function createMemoryUserRepo() {
  const users = new Map()
  const key = (college, rollNumber) => `${college}:${rollNumber}`
  const publicCopy = (u) => (u ? { ...u } : null)

  return {
    kind: 'memory',
    async remove(id) { return users.delete(String(id)) },
    _store: users, // used only by the local-development file persistence
    async findByRoll(college, rollNumber) {
      return publicCopy([...users.values()].find((u) => key(u.college, u.rollNumber) === key(college, rollNumber)))
    },
    async findById(id) { return publicCopy(users.get(String(id))) },
    async create(data) {
      if ([...users.values()].some((u) => key(u.college, u.rollNumber) === key(data.college, data.rollNumber))) {
        throw new DuplicateUserError()
      }
      const now = new Date()
      const user = { id: randomUUID(), tokenVersion: 0, createdAt: now, updatedAt: now, ...data }
      users.set(user.id, user)
      return publicCopy(user)
    },
    async updatePassword(id, passwordHash) {
      const u = users.get(String(id))
      if (!u) return null
      u.passwordHash = passwordHash
      u.tokenVersion += 1 // invalidates every session issued before the change
      u.updatedAt = new Date()
      return publicCopy(u)
    },
    async updateProfile(id, { name }) {
      const u = users.get(String(id)); if (!u) return null
      u.name = name; u.updatedAt = new Date(); return publicCopy(u)
    },
    async updateAcademic(id, { year, semester }) {
      const u = users.get(String(id)); if (!u) return null
      Object.assign(u, { year, semester, updatedAt: new Date() }); return publicCopy(u)
    },
    async setEmailChallenge(id, { email, codeHash, expiresAt }) {
      const u = users.get(String(id)); if (!u) return null
      Object.assign(u, { pendingEmail: email, codeHash, codeExpiresAt: expiresAt, codeAttempts: 0 }); return publicCopy(u)
    },
    async bumpCodeAttempts(id) { const u = users.get(String(id)); if (u) u.codeAttempts = (u.codeAttempts || 0) + 1; return publicCopy(u) },
    async confirmEmail(id) {
      const u = users.get(String(id)); if (!u || !u.pendingEmail) return null
      Object.assign(u, { email: u.pendingEmail, emailVerified: true, remindersEnabled: true, pendingEmail: null, codeHash: null, codeExpiresAt: null, codeAttempts: 0 }); return publicCopy(u)
    },
    async removeEmail(id) {
      const u = users.get(String(id)); if (!u) return null
      Object.assign(u, { email: null, emailVerified: false, remindersEnabled: false, pendingEmail: null, codeHash: null, codeExpiresAt: null }); return publicCopy(u)
    },
    async setRemindersEnabled(id, enabled) { const u = users.get(String(id)); if (!u) return null; u.remindersEnabled = enabled; return publicCopy(u) },
    async listReminderRecipients() { return [...users.values()].filter((u) => u.role === 'student' && u.remindersEnabled && u.emailVerified && u.email).map(publicCopy) },
    // ---- admin: accounts are 'active', 'disabled' or 'suspended'. Anything but active cannot log in.
    async setStatus(id, status) {
      const u = users.get(String(id)); if (!u) return null
      Object.assign(u, { status, tokenVersion: u.tokenVersion + 1, updatedAt: new Date() }) // signs the student out everywhere
      return publicCopy(u)
    },
    async search(f = {}) {
      const q = String(f.q || '').trim().toLowerCase()
      const all = [...users.values()].filter((u) => u.role === 'student'
        && (!q || [u.name, u.rollNumber, u.email].some((x) => String(x || '').toLowerCase().includes(q)))
        && (!f.branch || u.branch === f.branch) && (!f.year || u.year === f.year) && (!f.semester || u.semester === f.semester)
        && (!f.regulation || u.regulation === f.regulation)
        && (!f.status || (u.status || 'active') === f.status)
        && (f.verified === undefined || Boolean(u.emailVerified) === f.verified))
        .sort((a, b) => String(a.rollNumber).localeCompare(String(b.rollNumber)))
      return { total: all.length, users: all.slice(f.skip || 0, (f.skip || 0) + (f.limit || 25)).map(publicCopy) }
    },
    async stats() {
      const s = [...users.values()].filter((u) => u.role === 'student')
      return {
        total: s.length, verified: s.filter((u) => u.emailVerified).length, unverified: s.filter((u) => !u.emailVerified).length,
        active: s.filter((u) => (u.status || 'active') === 'active').length, disabled: s.filter((u) => (u.status || 'active') === 'disabled').length,
        suspended: s.filter((u) => u.status === 'suspended').length, pendingVerifications: s.filter((u) => u.pendingEmail && !u.emailVerified).length,
        remindersOn: s.filter((u) => u.remindersEnabled && u.emailVerified).length,
      }
    },
    async listByRole(role) { return [...users.values()].filter((u) => u.role === role).sort((a, b) => b.createdAt - a.createdAt).map(publicCopy) },
    async countStudents() { return [...users.values()].filter((u) => u.role === 'student').length },
    async countStudentsByBranchAndSemester() {
      const counts = new Map()
      for (const u of users.values()) {
        if (u.role !== 'student') continue
        const k = `${u.branch}|${u.semester}`
        counts.set(k, (counts.get(k) || 0) + 1)
      }
      return [...counts].map(([k, count]) => { const [branch, semester] = k.split('|'); return { branch, semester: Number(semester), count } })
    },
  }
}
