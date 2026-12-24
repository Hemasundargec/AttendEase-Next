import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { createMemoryUserRepo } from '../src/repos/memoryUserRepo.js'
import { createMemorySubjectRepo } from '../src/repos/memorySubjectRepo.js'
import { createMemoryAttendanceRepo } from '../src/repos/memoryAttendanceRepo.js'
import { createMemoryTodoRepo } from '../src/repos/memoryTodoRepo.js'
import { createMemoryTimetableRepo } from '../src/repos/memoryTimetableRepo.js'
import { createMemoryReminderLogRepo } from '../src/repos/memoryReminderLogRepo.js'

process.env.BCRYPT_COST = '4'

test('export gives your data; delete needs password + DELETE and removes everything of yours only', async () => {
  const users = createMemoryUserRepo(), subjects = createMemorySubjectRepo(), attendance = createMemoryAttendanceRepo(), todos = createMemoryTodoRepo(), timetable = createMemoryTimetableRepo(), reminderLogs = createMemoryReminderLogRepo()
  const app = createApp({ storage: { kind: 'memory' }, users, subjects, attendance, todos, timetable, reminderLogs, now: () => new Date('2026-10-27T05:00:00Z'), jwtSecret: 'x'.repeat(40), formSecret: 'f' })
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`
  try {
    const call = (p, o = {}) => fetch(base + p, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', ...(o.cookie ? { Cookie: o.cookie } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined })
    const reg = async (roll) => (await call('/api/auth/register', { method: 'POST', body: { name: 'S ' + roll, rollNumber: roll, college: 'SRGEC', regulation: 'R23', branch: 'CSE', year: 2, semester: 3, password: 'Sunrise2026', confirmPassword: 'Sunrise2026' } })).headers.getSetCookie().find((c) => c.startsWith('attendease_session=')).split(';')[0]
    const a = await reg('23A91A0801'), b = await reg('23A91A0802')
    for (const c of [a, b]) {
      const sub = (await (await call('/api/student/my-subjects', { method: 'POST', cookie: c, body: { name: 'Maths' } })).json()).subject
      await call('/api/student/timetable', { method: 'PUT', cookie: c, body: { days: { 1: [sub.id], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] } } })
      await call('/api/student/attendance/day/2026-10-26', { method: 'PUT', cookie: c, body: { entries: [{ subjectId: sub.id, conducted: 1, attended: 1 }] } })
      await call('/api/student/todos', { method: 'POST', cookie: c, body: { title: 'Task', dueDate: '2026-11-01' } })
    }
    const ex = await (await call('/api/student/account/export', { cookie: a })).json()
    assert.equal(ex.profile.rollNumber, '23A91A0801'); assert.equal(ex.subjects.length, 1); assert.equal(ex.attendance.length, 1); assert.equal(ex.todos.length, 1); assert.equal(ex.timetables.length, 1)
    assert.ok(!JSON.stringify(ex).includes('passwordHash'))
    // Refusals
    assert.equal((await call('/api/student/account/delete', { method: 'POST', cookie: a, body: { password: 'Sunrise2026', confirm: 'delete' } })).status, 400)
    assert.equal((await call('/api/student/account/delete', { method: 'POST', cookie: a, body: { password: 'WrongPass1', confirm: 'DELETE' } })).status, 400)
    assert.equal((await call('/api/student/account/delete', { method: 'POST', body: { password: 'Sunrise2026', confirm: 'DELETE' } })).status, 401)
    assert.ok(await users.findByRoll('SRGEC', '23A91A0801'))
    // Delete
    const del = await call('/api/student/account/delete', { method: 'POST', cookie: a, body: { password: 'Sunrise2026', confirm: 'DELETE' } })
    assert.equal(del.status, 200)
    assert.equal(await users.findByRoll('SRGEC', '23A91A0801'), null)
    assert.equal((await call('/api/auth/me', { cookie: a })).status, 401) // old session is dead
    // The other student is untouched; the roll number can be registered again.
    const exb = await (await call('/api/student/account/export', { cookie: b })).json()
    assert.equal(exb.subjects.length, 1); assert.equal(exb.attendance.length, 1); assert.equal(exb.todos.length, 1); assert.equal(exb.timetables.length, 1)
    assert.equal((await call('/api/auth/register', { method: 'POST', body: { name: 'Again', rollNumber: '23A91A0801', college: 'SRGEC', regulation: 'R23', branch: 'CSE', year: 2, semester: 3, password: 'Sunrise2026', confirmPassword: 'Sunrise2026' } })).status, 201)
  } finally { server.closeAllConnections?.(); server.close() }
})
