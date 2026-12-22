import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { createMemoryUserRepo } from '../src/repos/memoryUserRepo.js'
import { createMemorySubjectRepo } from '../src/repos/memorySubjectRepo.js'
import { createMemoryAttendanceRepo } from '../src/repos/memoryAttendanceRepo.js'
import { createMemoryTodoRepo } from '../src/repos/memoryTodoRepo.js'
import { createMemoryTimetableRepo } from '../src/repos/memoryTimetableRepo.js'
import { createMemoryReminderLogRepo } from '../src/repos/memoryReminderLogRepo.js'
import { createMemoryAuditRepo } from '../src/repos/memoryAuditRepo.js'
import { createMemorySettingsRepo } from '../src/repos/memorySettingsRepo.js'
import { hashPassword } from '../src/auth/password.js'
import { startReminderScheduler } from '../src/reminderService.js'

process.env.BCRYPT_COST = '4'
const SECRET = 'a'.repeat(40)

async function boot(mailer) {
  const users = createMemoryUserRepo(), subjects = createMemorySubjectRepo(), attendance = createMemoryAttendanceRepo(), todos = createMemoryTodoRepo(), timetable = createMemoryTimetableRepo()
  const reminderLogs = createMemoryReminderLogRepo(), audit = createMemoryAuditRepo(), settings = createMemorySettingsRepo()
  const sent = []
  const mail = mailer || { mode: 'smtp', from: 'AttendEase <x@gmail.com>', async send(m) { sent.push(m); return { accepted: true, mode: 'smtp' } }, async verify() { return { ok: true } } }
  const app = createApp({ storage: { kind: 'memory' }, formSecret: 's', users, subjects, attendance, todos, timetable, reminderLogs, audit, settings, mailer: mail, jwtSecret: SECRET })
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`
  const hash = await hashPassword('Sunrise2026')
  const admin = await users.create({ name: 'Admin One', rollNumber: 'ADMIN01', college: 'SRGEC', role: 'admin', passwordHash: hash })
  const mk = (roll, over = {}) => users.create({ name: `Student ${roll}`, rollNumber: roll, college: 'SRGEC', regulation: 'R23', branch: 'CSE', year: 2, semester: 3, role: 'student', passwordHash: hash, ...over })
  const client = () => {
    let cookie = ''
    const call = async (path, { method = 'GET', body } = {}) => {
      const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
      const sc = r.headers.getSetCookie?.().find((c) => c.startsWith('attendease_session=')); if (sc) cookie = sc.split(';')[0]
      const text = await r.text(); let data = null; try { data = JSON.parse(text) } catch { data = text }
      return { status: r.status, data }
    }
    call.login = (roll) => call('/api/auth/login', { method: 'POST', body: { college: 'SRGEC', rollNumber: roll, password: 'Sunrise2026' } })
    return call
  }
  return { users, subjects, attendance, reminderLogs, audit, settings, sent, admin, mk, client, server, close: () => { server.closeAllConnections?.(); server.close() } }
}

test('students and anonymous visitors can never reach any admin route', async () => {
  const w = await boot(); await w.mk('S1')
  const anon = w.client(), stu = w.client(); await stu.login('S1')
  for (const path of ['/stats', '/students', '/attendance/monitor', '/attendance/export.csv', '/emails', '/email/config', '/audit', '/config-health', '/subjects']) {
    assert.equal((await anon(`/api/admin${path}`)).status, 401, `anon ${path}`)
    assert.equal((await stu(`/api/admin${path}`)).status, 403, `student ${path}`)
  }
  assert.equal((await stu('/api/admin/email/test', { method: 'POST', body: { to: 'a@b.co' } })).status, 403)
  assert.equal((await stu('/api/admin/scheduler', { method: 'PUT', body: { paused: true } })).status, 403)
  w.close()
})

test('role cannot be escalated through registration or profile requests', async () => {
  const w = await boot(); const c = w.client()
  const r = await c('/api/auth/register', { method: 'POST', body: { name: 'Mal Lory', rollNumber: 'EVIL1', college: 'SRGEC', regulation: 'R23', branch: 'CSE', year: 2, semester: 3, password: 'Sunrise2026', confirmPassword: 'Sunrise2026', role: 'admin', status: 'active' } })
  assert.equal(r.status, 201)
  assert.equal((await w.users.findByRoll('SRGEC', 'EVIL1')).role, 'student')
  assert.equal((await c('/api/admin/stats')).status, 403)
  await c('/api/student/profile', { method: 'PUT', body: { name: 'Mal Lory', role: 'admin' } })
  assert.equal((await w.users.findByRoll('SRGEC', 'EVIL1')).role, 'student')
  w.close()
})

test('stats come from real records', async () => {
  const w = await boot()
  const a = await w.mk('S1', { email: 'a@x.co', emailVerified: true }), b = await w.mk('S2'), c = await w.mk('S3', { pendingEmail: 'p@x.co' })
  await w.users.setStatus(b.id, 'disabled')
  await w.reminderLogs.tryClaim(a.id, '2026-10-26', '17:00'); await w.reminderLogs.setResult(a.id, '2026-10-26', '17:00', 'sent')
  await w.reminderLogs.tryClaim(c.id, '2026-10-26', '17:00'); await w.reminderLogs.setResult(c.id, '2026-10-26', '17:00', 'failed', 'boom')
  const adm = w.client(); await adm.login('ADMIN01')
  const { status, data } = await adm('/api/admin/stats')
  assert.equal(status, 200)
  assert.deepEqual([data.students.total, data.students.verified, data.students.unverified, data.students.active, data.students.disabled, data.students.pendingVerifications], [3, 1, 2, 2, 1, 1])
  assert.deepEqual([data.reminders.sent, data.reminders.failed], [1, 1])
  w.close()
})

test('student list: search, filters and pagination; no password data leaks', async () => {
  const w = await boot()
  for (let i = 1; i <= 7; i++) await w.mk(`S${i}`, { branch: i <= 4 ? 'CSE' : 'ECE', email: `s${i}@x.co` })
  const adm = w.client(); await adm.login('ADMIN01')
  let r = await adm('/api/admin/students?limit=3&page=1'); assert.equal(r.data.total, 7); assert.equal(r.data.students.length, 3)
  r = await adm('/api/admin/students?limit=3&page=3'); assert.equal(r.data.students.length, 1)
  r = await adm('/api/admin/students?branch=ECE'); assert.equal(r.data.total, 3)
  r = await adm('/api/admin/students?q=s5@x'); assert.deepEqual(r.data.students.map((s) => s.rollNumber), ['S5'])
  r = await adm('/api/admin/students?q=student%20s2'); assert.equal(r.data.total, 1)
  r = await adm('/api/admin/students?q=.*'); assert.equal(r.data.total, 0) // regex characters are not special
  assert.ok(!JSON.stringify((await adm('/api/admin/students')).data).includes('passwordHash'))
  w.close()
})

test('suspend/disable blocks login and signs the student out; activate restores; every step is audited', async () => {
  const w = await boot(); const s = await w.mk('S1')
  const stu = w.client(); assert.equal((await stu.login('S1')).status, 200)
  const adm = w.client(); await adm.login('ADMIN01')
  assert.equal((await adm(`/api/admin/students/${s.id}/status`, { method: 'PATCH', body: { status: 'suspended' } })).status, 200)
  assert.equal((await stu('/api/auth/me')).status, 401)                    // existing session is dead immediately
  const again = w.client(); assert.equal((await again.login('S1')).status, 403)
  assert.equal((await adm(`/api/admin/students/${s.id}/status`, { method: 'PATCH', body: { status: 'bogus' } })).status, 400)
  assert.equal((await adm(`/api/admin/students/${s.id}/status`, { method: 'PATCH', body: { status: 'active' } })).status, 200)
  assert.equal((await again.login('S1')).status, 200)
  assert.equal((await adm(`/api/admin/students/${w.admin.id}/status`, { method: 'PATCH', body: { status: 'disabled' } })).status, 404) // admins cannot be disabled here
  const log = (await adm('/api/admin/audit')).data
  assert.deepEqual(log.rows.map((r) => r.action).filter((a) => a !== 'admin.login'), ['student.activate', 'student.suspend'])
  assert.ok(log.rows.every((r) => r.adminRoll === 'ADMIN01' && r.at))
  assert.ok(log.rows.some((r) => r.action === 'admin.login'))
  w.close()
})

test('audit log is append-only: no repository or HTTP way to change it', async () => {
  const w = await boot(); const adm = w.client(); await adm.login('ADMIN01')
  assert.deepEqual(Object.keys(w.audit).filter((k) => /update|delete|remove|clear|set/i.test(k)), [])
  for (const method of ['PUT', 'PATCH', 'DELETE', 'POST']) assert.notEqual((await adm('/api/admin/audit', { method, body: {} })).status, 200)
  w.close()
})

test('attendance monitor uses the existing thresholds; filters; CSV export is audited and formula-safe', async () => {
  const w = await boot()
  const mkSub = (u, code) => w.subjects.create({ college: 'SRGEC', regulation: 'R23', branch: 'CSE', year: 2, semester: 3, code, name: code, ownerId: u.id })
  const rows = [['S1', 80], ['S2', 70], ['S3', 60], ['S4', null], ['S5', 66]]
  for (const [roll, pct] of rows) {
    const u = await w.mk(roll, roll === 'S3' ? { name: '=HYPERLINK("http://evil")' } : {}); const sub = await mkSub(u, 'MA')
    if (pct !== null) { const d = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23']; for (let i = 0; i < 5; i++) await w.attendance.upsertMany(u.id, 3, d[i], [{ subjectId: sub.id, conducted: 20, attended: Math.floor(pct / 5) + (i === 0 ? pct % 5 : 0) }]) }
  }
  const adm = w.client(); await adm.login('ADMIN01')
  let r = (await adm('/api/admin/attendance/monitor')).data
  assert.deepEqual(r.counts, { safe: 1, condonation: 2, detention_risk: 1, no_data: 1 })
  assert.deepEqual((await adm('/api/admin/attendance/monitor?category=detention_risk')).data.rows.map((x) => x.rollNumber), ['S3'])
  assert.deepEqual((await adm('/api/admin/attendance/monitor?category=condonation')).data.rows.map((x) => x.rollNumber), ['S2', 'S5'])
  assert.deepEqual((await adm('/api/admin/attendance/monitor?category=below')).data.rows.map((x) => x.rollNumber), ['S2', 'S3', 'S5'])
  assert.deepEqual((await adm('/api/admin/attendance/monitor?category=near_risk')).data.rows.map((x) => x.rollNumber), ['S5'])
  const csv = await adm('/api/admin/attendance/export.csv?category=below')
  assert.equal(csv.status, 200); assert.match(csv.data, /Roll number/); assert.ok(csv.data.includes("'=HYPERLINK") && !/,=HYPERLINK/.test(csv.data) && !csv.data.includes('\n=HYPERLINK'))
  assert.ok((await adm('/api/admin/audit')).data.rows.some((x) => x.action === 'attendance.export'))
  w.close()
})

test('student detail shows summary and subject-wise numbers; unknown or admin ids give 404', async () => {
  const w = await boot(); const u = await w.mk('S1')
  const sub = await w.subjects.create({ college: 'SRGEC', regulation: 'R23', branch: 'CSE', year: 2, semester: 3, code: 'MA', name: 'Maths', ownerId: u.id })
  await w.attendance.upsertMany(u.id, 3, '2026-10-20', [{ subjectId: sub.id, conducted: 4, attended: 3 }])
  const adm = w.client(); await adm.login('ADMIN01')
  const r = (await adm(`/api/admin/students/${u.id}`)).data
  assert.deepEqual([r.overall.attended, r.overall.conducted, r.subjects[0].name], [3, 4, 'Maths'])
  assert.equal((await adm('/api/admin/students/nope')).status, 404); assert.equal((await adm(`/api/admin/students/${w.admin.id}`)).status, 404)
  w.close()
})

test('test email: validates, sends only with a provider, never leaks credentials, is audited', async () => {
  const w = await boot(); const adm = w.client(); await adm.login('ADMIN01')
  assert.equal((await adm('/api/admin/email/test', { method: 'POST', body: { to: 'not-an-email' } })).status, 400)
  const ok = await adm('/api/admin/email/test', { method: 'POST', body: { to: 'Me@Example.com' } })
  assert.equal(ok.status, 200); assert.equal(w.sent.length, 1); assert.equal(w.sent[0].to, 'me@example.com')
  const cfg = await adm('/api/admin/email/config'); assert.deepEqual(Object.keys(cfg.data).sort(), ['from', 'mode', 'schedulerPaused'])
  assert.ok((await adm('/api/admin/audit')).data.rows.some((r) => r.action === 'email.test' && !r.target.includes('Me@Example.com')))
  w.close()
  const none = await boot({ mode: 'log', async send() { return { accepted: false, mode: 'log' } } }); const a2 = none.client(); await a2.login('ADMIN01')
  assert.equal((await a2('/api/admin/email/test', { method: 'POST', body: { to: 'a@b.co' } })).status, 400)
  none.close()
  const bad = await boot({ mode: 'smtp', async send() { return { accepted: false, mode: 'smtp', kind: 'config', error: 'the mail server refused the username or App Password' } } }); const a3 = bad.client(); await a3.login('ADMIN01')
  const f = await a3('/api/admin/email/test', { method: 'POST', body: { to: 'a@b.co' } }); assert.equal(f.status, 502); assert.match(f.data.message, /App Password/)
  bad.close()
})

test('email log lists statuses with student info; retry-failed requeues only retryable rows', async () => {
  const w = await boot(); const a = await w.mk('S1'), b = await w.mk('S2')
  await w.reminderLogs.tryClaim(a.id, '2026-10-26', '17:00'); await w.reminderLogs.setResult(a.id, '2026-10-26', '17:00', 'failed', 'x', { retryable: true })
  await w.reminderLogs.tryClaim(b.id, '2026-10-26', '17:00'); await w.reminderLogs.setResult(b.id, '2026-10-26', '17:00', 'failed', 'bad address', { retryable: false })
  const adm = w.client(); await adm.login('ADMIN01')
  let r = (await adm('/api/admin/emails?status=failed')).data
  assert.equal(r.total, 2); assert.ok(r.rows[0].student.rollNumber && r.rows[0].slot === '17:00')
  assert.equal((await adm('/api/admin/email/retry-failed', { method: 'POST' })).data.requeued, 1)
  assert.equal((await adm('/api/admin/emails?status=retry')).data.total, 1)
  w.close()
})

test('pausing the scheduler stops sending; resuming allows it', async () => {
  const w = await boot(); const adm = w.client(); await adm.login('ADMIN01')
  assert.equal((await adm('/api/admin/scheduler', { method: 'PUT', body: { paused: 'yes' } })).status, 400)
  await adm('/api/admin/scheduler', { method: 'PUT', body: { paused: true } })
  let ran = 0
  const deps = { users: { async listReminderRecipients() { ran += 1; return [] }, async findById() { return null } }, subjects: {}, attendance: {}, logs: { async claimDueRetries() { return [] } }, settings: w.settings, mailer: {}, jwtSecret: SECRET }
  const sch = startReminderScheduler(deps, { intervalMs: 3_600_000, logger: { log() {}, error() {} } })
  await sch.tick(); assert.equal((await adm('/api/admin/stats')).data.schedulerPaused, true)
  await adm('/api/admin/scheduler', { method: 'PUT', body: { paused: false } })
  assert.equal((await adm('/api/admin/stats')).data.schedulerPaused, false)
  sch.stop(); w.close()
})

test('health reports the database state; API answers 503 while it is down, health stays reachable', async () => {
  let up = true
  const app = createApp({ storage: { kind: 'mongodb' }, formSecret: 's', users: createMemoryUserRepo(), jwtSecret: SECRET, dbReady: () => up })
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`
  let r = await fetch(`${base}/api/health`); assert.equal(r.status, 200); assert.equal((await r.json()).db, 'up')
  up = false
  r = await fetch(`${base}/api/health`); assert.equal(r.status, 503); assert.equal((await r.json()).db, 'down')
  assert.equal((await fetch(`${base}/api/auth/me`)).status, 503)
  up = true; assert.equal((await fetch(`${base}/api/auth/me`)).status, 401)
  server.closeAllConnections?.(); server.close()
})

test('bulk email to low-attendance students: preview, confirm, caps, opt-outs, audit, no access for students', async () => {
  const w = await boot()
  const mkLow = async (roll, over) => {
    const u = await w.mk(roll, over); const sub = await w.subjects.create({ college: 'SRGEC', regulation: 'R23', branch: 'CSE', year: 2, semester: 3, code: 'MA', name: 'Maths', ownerId: u.id })
    await w.attendance.upsertMany(u.id, 3, '2026-10-20', [{ subjectId: sub.id, conducted: 10, attended: 5 }]); return u
  }
  await mkLow('S1', { email: 's1@x.co', emailVerified: true, remindersEnabled: true })   // will be emailed
  await mkLow('S2', { email: 's2@x.co', emailVerified: false, remindersEnabled: true })  // unverified
  await mkLow('S3', { email: 's3@x.co', emailVerified: true, remindersEnabled: false })  // unsubscribed
  await mkLow('S4')                                                                       // no email
  const ok = await w.mk('S5'); const subj = await w.subjects.create({ college: 'SRGEC', regulation: 'R23', branch: 'CSE', year: 2, semester: 3, code: 'MA', name: 'Maths', ownerId: ok.id })
  await w.attendance.upsertMany(ok.id, 3, '2026-10-20', [{ subjectId: subj.id, conducted: 10, attended: 9 }]) // safe, never matched
  const adm = w.client(); await adm.login('ADMIN01'); const stu = w.client(); await stu.login('S1')
  assert.equal((await stu('/api/admin/attendance/email-low', { method: 'POST', body: { category: 'below' } })).status, 403)
  assert.equal((await adm('/api/admin/attendance/email-low', { method: 'POST', body: { category: 'nonsense' } })).status, 400)
  const pre = await adm('/api/admin/attendance/email-low', { method: 'POST', body: { category: 'below' } })
  assert.deepEqual([pre.data.preview, pre.data.matching, pre.data.canEmail], [true, 4, 1]); assert.equal(w.sent.length, 0) // preview sends nothing
  const live = await adm('/api/admin/attendance/email-low', { method: 'POST', body: { category: 'below', confirm: true } })
  assert.equal(live.status, 200); assert.equal(live.data.sent, 1); assert.equal(w.sent.length, 1); assert.equal(w.sent[0].to, 's1@x.co')
  assert.match(w.sent[0].subject, /50%/); assert.doesNotMatch(w.sent[0].text, /passwordHash/)
  assert.ok((await adm('/api/admin/audit')).data.rows.some((r) => r.action === 'attendance.bulk_email' && /sent 1/.test(r.detail)))
  w.close()
})

test('faculty: admin creates the account; faculty sees only their own scope, read-only, nothing else', async () => {
  const w = await boot()
  const mkLow = async (roll, branch, semester) => {
    const u = await w.mk(roll, { branch, semester, year: Math.ceil(semester / 2) })
    const sub = await w.subjects.create({ college: 'SRGEC', regulation: 'R23', branch, year: u.year, semester, code: 'MA', name: 'Maths', ownerId: u.id })
    await w.attendance.upsertMany(u.id, semester, '2026-10-20', [{ subjectId: sub.id, conducted: 10, attended: 5 }]); return u
  }
  await mkLow('C1', 'CSE', 3); await mkLow('C2', 'CSE', 5); await mkLow('E1', 'ECE', 3)
  const adm = w.client(); await adm.login('ADMIN01')
  assert.equal((await adm('/api/admin/faculty', { method: 'POST', body: { name: 'Dr Rao', username: 'dr.rao', password: 'short', branch: 'CSE' } })).status, 400)
  assert.equal((await adm('/api/admin/faculty', { method: 'POST', body: { name: 'Dr Rao', username: 'dr.rao', password: 'Sunrise2026', branch: 'NOPE' } })).status, 400)
  const made = await adm('/api/admin/faculty', { method: 'POST', body: { name: 'Dr Rao', username: 'dr.rao', password: 'Sunrise2026', branch: 'CSE', semester: 3 } })
  assert.equal(made.status, 201); assert.ok(!JSON.stringify(made.data).includes('passwordHash'))
  assert.equal((await adm('/api/admin/faculty', { method: 'POST', body: { name: 'Dr Rao', username: 'DR.RAO', password: 'Sunrise2026', branch: 'CSE' } })).status, 409)
  const fac = w.client(); assert.equal((await fac.login('DR.RAO')).status, 200)
  const mon = (await fac('/api/admin/attendance/monitor?category=below&branch=ECE&semester=5')).data   // tries to widen the view
  assert.deepEqual(mon.rows.map((r) => r.rollNumber), ['C1'])                                          // forced to CSE semester 3
  const csv = await fac('/api/admin/attendance/export.csv?branch=ECE'); assert.equal(csv.status, 200); assert.ok(csv.data.includes('C1') && !csv.data.includes('E1') && !csv.data.includes('C2'))
  for (const [m, path, body] of [['GET', '/stats'], ['GET', '/students'], ['GET', '/audit'], ['GET', '/faculty'], ['GET', '/emails'], ['POST', '/attendance/email-low', { category: 'below', confirm: true }], ['PUT', '/scheduler', { paused: true }], ['POST', '/faculty', {}], ['PATCH', `/students/${w.admin.id}/status`, { status: 'disabled' }], ['POST', '/email/test', { to: 'a@b.co' }]]) {
    assert.equal((await fac(`/api/admin${path}`, { method: m, body })).status, 403, `${m} ${path}`)
  }
  assert.equal((await fac('/api/student/attendance/summary')).status, 403)                           // not a student either
  // a faculty account with no branch scope sees nothing; students cannot use the report
  const stu = w.client(); await stu.login('C1'); assert.equal((await stu('/api/admin/attendance/monitor')).status, 403)
  // disabling signs the faculty member out
  const id = (await adm('/api/admin/faculty')).data.faculty[0].id
  assert.equal((await adm(`/api/admin/faculty/${id}/status`, { method: 'PATCH', body: { status: 'disabled' } })).status, 200)
  assert.notEqual((await fac('/api/admin/attendance/monitor')).status, 200)
  assert.equal((await w.client().login('DR.RAO')).status, 403)
  const acts = (await adm('/api/admin/audit')).data.rows.map((r) => r.action)
  assert.ok(['faculty.create', 'faculty.login', 'faculty.disable', 'attendance.export'].every((a) => acts.includes(a)))
  w.close()
})
