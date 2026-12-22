import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { createMemoryUserRepo } from '../src/repos/memoryUserRepo.js'
import { createMemorySubjectRepo } from '../src/repos/memorySubjectRepo.js'
import { createMemoryAttendanceRepo } from '../src/repos/memoryAttendanceRepo.js'
import { createMemoryTodoRepo } from '../src/repos/memoryTodoRepo.js'
import { createMemoryTimetableRepo } from '../src/repos/memoryTimetableRepo.js'
import { parseTimetableText } from '../src/lib/ttImport.js'

process.env.BCRYPT_COST = '4'

test('parser: weekday lines, separators, Sunday and bad lines', () => {
  const r = parseTimetableText('Monday: Maths, Physics\nTue - DSA | Maths\nWed,Lab\nSunday: Fun\nhello world')
  assert.deepEqual(r.days, { 1: ['Maths', 'Physics'], 2: ['DSA', 'Maths'], 3: ['Lab'] })
  assert.equal(r.problems.length, 2)
})

test('import previews, then creates missing subjects and saves the timetable', async () => {
  const subjects = createMemorySubjectRepo()
  const app = createApp({ storage: { kind: 'memory' }, users: createMemoryUserRepo(), subjects, attendance: createMemoryAttendanceRepo(), todos: createMemoryTodoRepo(), timetable: createMemoryTimetableRepo(), now: () => new Date('2026-10-26T05:00:00Z'), jwtSecret: 'x'.repeat(40), formSecret: 'f' })
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`
  try {
    const call = (p, o = {}) => fetch(base + p, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', ...(o.cookie ? { Cookie: o.cookie } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined })
    const reg = await call('/api/auth/register', { method: 'POST', body: { name: 'Stu', rollNumber: '23A91A0701', college: 'SRGEC', regulation: 'R23', branch: 'CSE', year: 2, semester: 3, password: 'Sunrise2026', confirmPassword: 'Sunrise2026' } })
    const cookie = reg.headers.getSetCookie().find((c) => c.startsWith('attendease_session=')).split(';')[0]
    const text = 'Monday: Maths, Physics, maths\nTuesday: Physics'
    const pv = await (await call('/api/student/timetable/import', { method: 'POST', cookie, body: { text } })).json()
    assert.equal(pv.applied, false); assert.deepEqual(pv.missing, ['Maths', 'Physics'])
    assert.equal((await (await call('/api/student/subjects', { cookie })).json()).subjects.length, 0) // preview changed nothing
    const ok = await call('/api/student/timetable/import', { method: 'POST', cookie, body: { text, apply: true } })
    assert.equal(ok.status, 200)
    const tt = await (await call('/api/student/timetable', { cookie })).json()
    assert.equal(tt.subjects.length, 2); assert.equal(tt.days['1'].length, 3); assert.equal(tt.days['2'].length, 1)
    assert.equal(tt.days['1'][0], tt.days['1'][2]) // same subject matched case-insensitively
    // Importing again reuses subjects and creates no duplicates.
    await call('/api/student/timetable/import', { method: 'POST', cookie, body: { text: 'Friday: Maths', apply: true } })
    assert.equal((await (await call('/api/student/timetable', { cookie })).json()).subjects.length, 2)
    assert.equal((await call('/api/student/timetable/import', { method: 'POST', cookie, body: { text: 'nonsense' } })).status, 400)
    assert.equal((await call('/api/student/timetable/import', { method: 'POST', body: { text } })).status, 401)
  } finally { server.closeAllConnections?.(); server.close() }
})
