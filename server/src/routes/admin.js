import { Router } from 'express'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { validateSubject } from '../validators/subject.js'
import { DuplicateSubjectError } from '../repos/errors.js'
import rateLimit from 'express-rate-limit'
import { summarize, STATUS } from '../lib/attendance.js'
import { policy } from '../config/policy.js'
import { academics } from '../config/academics.js'
import { hashPassword } from '../auth/password.js'
import { dayStatus } from '../lib/dayStatus.js'
import { unsubscribeToken } from '../reminderService.js'
import { todayInIndia } from '../lib/attendance.js'

const STATUSES = ['active', 'disabled', 'suspended']
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const num = (v) => (v === undefined || v === '' ? undefined : Number(v))
const pageArgs = (q, max = 100) => {
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 25, 1), max)
  const page = Math.max(parseInt(q.page, 10) || 1, 1)
  return { page, limit, skip: (page - 1) * limit }
}
// A spreadsheet treats a cell starting with = + - @ as a formula. Neutralise that so a student's name cannot run anything.
const csvCell = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
const maskEmail = (e) => (e ? e.replace(/^(.).*(@.*)$/, '$1***$2') : '')

// Every admin route sits behind login AND the admin role, checked on the server.
export function adminRoutes({ users, subjects, jwtSecret, attendance = null, timetable = null, logs = null, mailer = null, audit = null, settings = null, siteUrl = '', adminLimit = { windowMs: 60_000, max: 300 } }) {
  const router = Router()
  router.use(requireAuth({ users, jwtSecret }))
  // Administrators may use everything. A faculty account (read-only, limited to its own branch/year/semester) may use
  // only the attendance report and its CSV. Every other role is refused.
  const FACULTY_OK = new Set(['/attendance/monitor', '/attendance/export.csv'])
  router.use((req, res, next) => {
    if (req.user.role === 'admin') return next()
    if (req.user.role === 'faculty' && req.method === 'GET' && FACULTY_OK.has(req.path)) return next()
    return res.status(403).json({ message: 'You do not have access to this.' })
  })
  router.use(rateLimit({ ...adminLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `admin:${req.user.id}`, message: { message: 'Too many requests. Please slow down.' } }))
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
  // Every important action is written to the append-only audit log, with the administrator responsible.
  const record = async (req, action, target = '', detail = '') => { if (audit) await audit.append({ adminId: req.user.id, adminRoll: req.user.rollNumber, action, target, detail }) }
  const adminView = (u) => ({
    id: u.id, name: u.name, rollNumber: u.rollNumber, college: u.college, regulation: u.regulation, branch: u.branch, year: u.year, semester: u.semester,
    status: u.status || 'active', email: u.email || null, emailVerified: Boolean(u.emailVerified), pendingEmail: u.pendingEmail ? maskEmail(u.pendingEmail) : null,
    remindersEnabled: Boolean(u.remindersEnabled), createdAt: u.createdAt,
  })
  const summaryFor = async (u) => {
    const list = await subjects.forStudent(u)
    const entries = attendance ? await attendance.forSemester(u.id, u.semester) : []
    return { list, ...summarize(list, entries) }
  }

  router.get('/overview', async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json({
      totalStudents: await users.countStudents(),
      byBranchAndSemester: await users.countStudentsByBranchAndSemester(),
    })
  })

  // ---- Faculty accounts (administrator only) ----
  router.get('/faculty', async (_req, res) => {
    const list = await users.listByRole('faculty')
    res.json({ faculty: list.map((u) => ({ id: u.id, name: u.name, username: u.rollNumber, status: u.status || 'active', branch: u.scopeBranch, year: u.scopeYear, semester: u.scopeSemester, createdAt: u.createdAt })) })
  })
  router.post('/faculty', async (req, res) => {
    const b = req.body || {}
    const name = String(b.name || '').trim(), username = String(b.username || '').trim().toUpperCase(), password = String(b.password || '')
    const fieldErrors = {}
    if (name.length < 2 || name.length > 60) fieldErrors.name = 'Enter a name (2 to 60 characters).'
    if (!/^[A-Z0-9._-]{3,30}$/.test(username)) fieldErrors.username = 'Use 3 to 30 letters, numbers, dots, dashes or underscores.'
    if (password.length < 10 || password.length > 72 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) fieldErrors.password = 'Use 10 to 72 characters with letters and numbers.'
    if (!b.branch || !academics.branches.some((x) => x.id === b.branch)) fieldErrors.branch = 'Choose the branch this faculty member can see.'
    const year = b.year ? Number(b.year) : null, semester = b.semester ? Number(b.semester) : null
    if (year !== null && ![1, 2, 3, 4].includes(year)) fieldErrors.year = 'Year must be 1 to 4.'
    if (semester !== null && !(Number.isInteger(semester) && semester >= 1 && semester <= 8)) fieldErrors.semester = 'Semester must be 1 to 8.'
    if (Object.keys(fieldErrors).length) return res.status(400).json({ message: 'Please fix the highlighted fields.', fieldErrors })
    if (await users.findByRoll(academics.colleges[0].id, username)) return res.status(409).json({ message: 'That username is already taken.', fieldErrors: { username: 'That username is already taken.' } })
    const u = await users.create({ name, rollNumber: username, college: academics.colleges[0].id, role: 'faculty', passwordHash: await hashPassword(password), scopeBranch: b.branch, scopeYear: year, scopeSemester: semester })
    await record(req, 'faculty.create', username, `${b.branch}${year ? ` year ${year}` : ''}${semester ? ` sem ${semester}` : ''}`)
    res.status(201).json({ faculty: { id: u.id, name: u.name, username: u.rollNumber } })
  })
  router.patch('/faculty/:id/status', async (req, res) => {
    const status = req.body?.status
    if (!['active', 'disabled'].includes(status)) return res.status(400).json({ message: 'Status must be active or disabled.' })
    const u = await users.findById(req.params.id)
    if (!u || u.role !== 'faculty') return res.status(404).json({ message: 'Faculty account not found.' })
    await users.setStatus(u.id, status)
    await record(req, status === 'active' ? 'faculty.activate' : 'faculty.disable', u.rollNumber, '')
    res.json({ ok: true })
  })

  router.get('/stats', async (_req, res) => {
    const u = await users.stats()
    const logCounts = logs ? await logs.countByStatus() : {}
    res.json({
      students: u,
      totalSubjects: subjects ? (subjects.countAll ? await subjects.countAll() : (await subjects.list({})).length) : 0,
      totalAttendanceRecords: attendance ? await attendance.countAll() : 0,
      reminders: { sent: logCounts.sent || 0, failed: logCounts.failed || 0, pending: (logCounts.retry || 0) + (logCounts.sending || 0), retrying: logCounts.retry || 0, notSentNoProvider: logCounts.not_sent_no_provider || 0, skipped: logCounts.skipped_complete || 0 },
      byBranchAndSemester: await users.countStudentsByBranchAndSemester(),
      emailMode: mailer ? mailer.mode : 'log',
      schedulerPaused: settings ? Boolean(await settings.get('remindersPaused', false)) : false,
    })
  })

  // ---- Students ----------------------------------------------------------------------
  const filters = (q) => ({
    q: String(q.q || '').slice(0, 80), branch: q.branch || undefined, regulation: q.regulation || undefined, year: num(q.year), semester: num(q.semester),
    status: STATUSES.includes(q.status) ? q.status : undefined, verified: q.verified === 'true' ? true : q.verified === 'false' ? false : undefined,
  })
  router.get('/students', async (req, res) => {
    const { page, limit, skip } = pageArgs(req.query)
    const r = await users.search({ ...filters(req.query), skip, limit })
    res.json({ page, limit, total: r.total, students: r.users.map(adminView) })
  })

  router.get('/students/:id', async (req, res) => {
    const u = await users.findById(req.params.id)
    if (!u || u.role !== 'student') return res.status(404).json({ message: 'Student not found.' })
    const s = await summaryFor(u)
    const activity = logs ? (await logs.page({ userId: u.id, limit: 10 })).rows.map((r) => ({ date: r.date, slot: r.slot, status: r.status, attempts: r.attempts, detail: r.detail })) : []
    res.json({ student: adminView(u), overall: s.overall, subjects: s.subjects, subjectWarnings: s.subjectWarnings, policy: { safePercent: policy.safePercent, condonationPercent: policy.condonationPercent }, reminderActivity: activity })
  })

  router.patch('/students/:id/status', async (req, res) => {
    const status = req.body?.status
    if (!STATUSES.includes(status)) return res.status(400).json({ message: 'Status must be active, disabled or suspended.' })
    const u = await users.findById(req.params.id)
    if (!u || u.role !== 'student') return res.status(404).json({ message: 'Student not found.' }) // admins cannot be changed here
    if ((u.status || 'active') === status) return res.json({ student: adminView(u) })
    const updated = await users.setStatus(u.id, status)
    await record(req, status === 'active' ? 'student.activate' : status === 'suspended' ? 'student.suspend' : 'student.disable', u.rollNumber, `${u.status || 'active'} -> ${status}`)
    res.json({ student: adminView(updated) })
  })

  // ---- Attendance monitoring ---------------------------------------------------------
  // Uses the same summarize() and thresholds as the student pages; no separate policy.
  const CATEGORIES = ['all', 'below', 'condonation', 'detention_risk', 'near_risk']
  const monitorRows = async (q, user = null) => {
    const f = filters(q)
    if (user?.role === 'faculty') { // the browser cannot widen a faculty member's view
      if (!user.scopeBranch) return { rows: [], capped: false }
      f.branch = user.scopeBranch
      if (user.scopeYear) f.year = user.scopeYear
      if (user.scopeSemester) f.semester = user.scopeSemester
    }
    const subjectId = q.subjectId ? String(q.subjectId) : ''
    const category = CATEGORIES.includes(q.category) ? q.category : 'all'
    const out = []
    const MAX = 5000
    const first = await users.search({ ...f, skip: 0, limit: MAX })
    for (const u of first.users) {
      const s = await summaryFor(u)
      let attended = s.overall.attended, conducted = s.overall.conducted, pct = s.overall.percentage, status = s.overall.status
      if (subjectId) {
        const sub = s.subjects.find((x) => x.subjectId === subjectId); if (!sub) continue
        ;({ attended, conducted } = sub); pct = sub.percentage; status = sub.status
      }
      const near = status === STATUS.CONDONATION && pct !== null && pct < policy.condonationPercent + 5
      const keep = category === 'all' || (category === 'below' && (status === STATUS.CONDONATION || status === STATUS.DETENTION_RISK)) || (category === 'condonation' && status === STATUS.CONDONATION) || (category === 'detention_risk' && status === STATUS.DETENTION_RISK) || (category === 'near_risk' && near)
      if (keep) out.push({ id: u.id, name: u.name, rollNumber: u.rollNumber, branch: u.branch, year: u.year, semester: u.semester, attended, conducted, percentage: pct, status, nearRisk: near, subjectWarnings: s.subjectWarnings })
    }
    return { rows: out, capped: first.total > MAX }
  }
  router.get('/attendance/monitor', async (req, res) => {
    if (!attendance) return res.status(503).json({ message: 'Attendance is not available.' })
    const { page, limit, skip } = pageArgs(req.query)
    const { rows, capped } = await monitorRows(req.query, req.user)
    const counts = { safe: 0, condonation: 0, detention_risk: 0, no_data: 0 }
    for (const r of rows) counts[r.status] += 1
    res.json({ page, limit, total: rows.length, capped, counts, thresholds: { safePercent: policy.safePercent, condonationPercent: policy.condonationPercent }, rows: rows.slice(skip, skip + limit) })
  })
  router.get('/attendance/export.csv', async (req, res) => {
    if (!attendance) return res.status(503).json({ message: 'Attendance is not available.' })
    const { rows } = await monitorRows(req.query, req.user)
    const head = ['Roll number', 'Name', 'Branch', 'Year', 'Semester', 'Attended', 'Conducted', 'Percentage', 'Status', 'Subjects below minimum']
    const lines = [head, ...rows.map((r) => [r.rollNumber, r.name, r.branch, r.year, r.semester, r.attended, r.conducted, r.percentage ?? '', r.status, r.subjectWarnings.join(' ')])]
    await record(req, 'attendance.export', 'csv', `${rows.length} students, category=${req.query.category || 'all'}`)
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="attendance-report-${todayInIndia()}.csv"` })
    res.send('\ufeff' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n'))
  })

  // ---- Email students whose attendance is low (preview first, then send) --------------------------
  const BULK_MAX = 200 // one send never goes past this, so a mistake or a stolen admin session cannot mail the whole college
  const bulkLimiter = rateLimit({ windowMs: 60 * 60_000, max: 5, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `bulk:${req.user.id}`, message: { message: 'Bulk email limit reached. Try again in an hour.' } })
  router.post('/attendance/email-low', bulkLimiter, async (req, res) => {
    if (!attendance || !mailer) return res.status(503).json({ message: 'Email is not available.' })
    const category = ['below', 'condonation', 'detention_risk', 'near_risk'].includes(req.body?.category) ? req.body.category : null
    if (!category) return res.status(400).json({ message: 'Choose which students to email.' })
    const { rows } = await monitorRows({ ...req.body, category })
    const targets = []
    for (const r of rows) {
      const u = await users.findById(r.id)
      // Only verified addresses of students who have not switched reminders off or unsubscribed.
      if (u && (u.status || 'active') === 'active' && u.email && u.emailVerified && u.remindersEnabled) targets.push({ u, r })
    }
    const summary = { matching: rows.length, canEmail: targets.length, skippedNoEmail: rows.length - targets.length, max: BULK_MAX }
    if (req.body?.confirm !== true) return res.json({ preview: true, ...summary })
    if (mailer.mode === 'log') return res.status(400).json({ message: 'No email provider is configured, so nothing can be sent.' })
    if (targets.length > BULK_MAX) return res.status(400).json({ message: `That is ${targets.length} students; the limit for one send is ${BULK_MAX}. Narrow the filters (branch, year, semester).`, ...summary })
    let sent = 0, failed = 0
    for (const { u, r } of targets) {
      const link = siteUrl ? `${siteUrl.replace(/\/$/, '')}/api/reminders/unsubscribe?token=${encodeURIComponent(unsubscribeToken(jwtSecret, u.id))}` : ''
      const pct = r.percentage === null ? 'not available yet' : `${r.percentage}%`
      const text = [`Hi ${u.name.split(' ')[0]},`, '', `Your attendance in AttendEase is ${pct} (${r.attended} of ${r.conducted} classes).`,
        r.status === 'detention_risk' ? 'This is in the detention-risk range. Please attend your classes and check with your department.' : r.status === 'condonation' ? 'This is in the condonation range, below the 75% safe level.' : 'Please keep an eye on it.',
        r.subjectWarnings.length ? `Subjects below the minimum: ${r.subjectWarnings.join(', ')}.` : '', '',
        siteUrl ? `Open AttendEase: ${siteUrl.replace(/\/$/, '')}/attendance` : '', '',
        'This figure comes from the classes you entered yourself. Official attendance is decided by the college.',
        link ? `To stop emails from AttendEase: ${link}` : ''].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n')
      const out = await mailer.send({ to: u.email, subject: `AttendEase: your attendance is ${pct}`, text })
      if (out.accepted) sent += 1; else failed += 1
    }
    await record(req, 'attendance.bulk_email', category, `sent ${sent}, failed ${failed}`)
    res.json({ preview: false, ...summary, sent, failed, message: `Sent ${sent} email${sent === 1 ? '' : 's'}${failed ? `, ${failed} failed` : ''}.` })
  })

  // ---- Email and reminders -----------------------------------------------------------
  router.get('/emails', async (req, res) => {
    if (!logs) return res.json({ total: 0, rows: [], counts: {} })
    const { page, limit, skip } = pageArgs(req.query)
    const status = ['sent', 'failed', 'retry', 'sending', 'not_sent_no_provider', 'skipped_complete'].includes(req.query.status) ? req.query.status : undefined
    const r = await logs.page({ status, skip, limit })
    const rows = []
    for (const l of r.rows) {
      const u = await users.findById(l.userId)
      rows.push({ student: u ? { id: u.id, name: u.name, rollNumber: u.rollNumber } : null, date: l.date, slot: l.slot, status: l.status, attempts: l.attempts || 1, nextAttemptAt: l.nextAttemptAt || null, lastAttemptAt: l.updatedAt || l.at, detail: l.detail || '' })
    }
    res.json({ page, limit, total: r.total, counts: await logs.countByStatus(), rows })
  })

  router.get('/email/config', async (_req, res) => {
    // Only the mode and the sender address are shown. The password is never read back out.
    res.json({ mode: mailer ? mailer.mode : 'log', from: mailer?.from || null, schedulerPaused: settings ? Boolean(await settings.get('remindersPaused', false)) : false })
  })
  router.post('/email/verify', async (req, res) => {
    if (!mailer || mailer.mode === 'log') return res.json({ ok: false, message: 'No email provider is configured. Add the sender settings to server/.env and restart.' })
    const r = mailer.verify ? await mailer.verify() : { ok: false, error: 'Not supported.' }
    await record(req, 'email.verify_config', mailer.mode, r.ok ? 'ok' : r.error)
    res.json({ ok: r.ok, message: r.ok ? 'The mail server accepted the login.' : `Could not log in: ${r.error}` })
  })
  const testLimiter = rateLimit({ windowMs: 60 * 60_000, max: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `test:${req.user.id}`, message: { message: 'Test email limit reached. Try again in an hour.' } })
  router.post('/email/test', testLimiter, async (req, res) => {
    const to = String(req.body?.to || '').trim().toLowerCase()
    if (!EMAIL.test(to) || to.length > 254) return res.status(400).json({ message: 'Enter a valid email address.', fieldErrors: { to: 'Enter a valid email address.' } })
    if (!mailer || mailer.mode === 'log') return res.status(400).json({ message: 'No email provider is configured, so nothing can be sent. Add the sender settings to server/.env and restart.' })
    const r = await mailer.send({ to, subject: 'AttendEase test email', text: 'This is a test email from the AttendEase admin dashboard. If you can read it, email sending works.' })
    await record(req, 'email.test', maskEmail(to), r.accepted ? 'accepted' : r.error)
    if (!r.accepted) return res.status(502).json({ message: `The test email was not sent: ${r.error}` })
    res.json({ message: `Test email handed to the mail server for ${to}. Check that inbox (and spam).` })
  })
  router.post('/email/retry-failed', async (req, res) => {
    if (!logs) return res.json({ requeued: 0 })
    const n = await logs.requeueFailed()
    await record(req, 'email.retry_failed', '', `${n} reminders queued`)
    res.json({ requeued: n, message: n ? `${n} failed reminder${n === 1 ? '' : 's'} will be tried again within a minute (today's only; older ones expire).` : 'Nothing to retry. Permanently rejected addresses are never retried.' })
  })
  router.put('/scheduler', async (req, res) => {
    if (!settings || typeof req.body?.paused !== 'boolean') return res.status(400).json({ message: 'Send { "paused": true } or { "paused": false }.' })
    await settings.set('remindersPaused', req.body.paused)
    await record(req, 'settings.scheduler', '', req.body.paused ? 'paused' : 'resumed')
    res.json({ schedulerPaused: req.body.paused })
  })

  // ---- Configuration health: who is missing subjects or a timetable --------------------
  router.get('/config-health', async (_req, res) => {
    const r = await users.search({ skip: 0, limit: 5000 })
    let noSubjects = 0, noTimetable = 0
    for (const u of r.users) {
      const list = await subjects.forStudent(u)
      if (list.length === 0) { noSubjects += 1; continue }
      const t = timetable ? await timetable.get(u.id, u.semester) : null
      if (!dayStatus({ subjects: list, table: t, date: '2026-01-05', entries: [] }).hasTimetable) noTimetable += 1
    }
    res.json({ students: r.total, withoutSubjects: noSubjects, withoutTimetable: noTimetable, capped: r.total > 5000 })
  })

  router.get('/audit', async (req, res) => {
    if (!audit) return res.json({ total: 0, rows: [] })
    const { page, limit, skip } = pageArgs(req.query)
    const r = await audit.page({ skip, limit, action: req.query.action ? String(req.query.action) : undefined })
    res.json({ page, limit, total: r.total, rows: r.rows })
  })

  // ---- Subject management -------------------------------------------------------------
  const dupMessage = { message: 'That subject code already exists for this college, regulation, branch and semester.', fieldErrors: { code: 'Already used in this semester.' } }
  const bad = (res, fieldErrors) => res.status(400).json({ message: 'Please fix the highlighted fields.', fieldErrors })

  router.get('/subjects', async (req, res) => {
    const { branch, year, semester, regulation, active } = req.query
    const filter = {
      branch: branch || undefined, regulation: regulation || undefined,
      year: year ? Number(year) : undefined, semester: semester ? Number(semester) : undefined,
      active: active === undefined ? undefined : active === 'true',
    }
    res.set('Cache-Control', 'no-store')
    res.json({ subjects: await subjects.list(filter) })
  })

  router.post('/subjects', async (req, res) => {
    const { ok, fieldErrors, value } = validateSubject(req.body)
    if (!ok) return bad(res, fieldErrors)
    try { const subject = await subjects.create(value); await record(req, 'subject.create', subject.code); res.status(201).json({ subject }) } catch (e) {
      if (e instanceof DuplicateSubjectError) return res.status(409).json(dupMessage)
      throw e
    }
  })

  router.patch('/subjects/:id', async (req, res) => {
    const existing = await subjects.findById(req.params.id)
    if (!existing || existing.ownerId) return res.status(404).json({ message: 'Subject not found.' }) // students' own subjects are private
    // Year and semester travel together because one is validated against the other.
    const merged = { ...existing, ...req.body }
    const { ok, fieldErrors, value } = validateSubject({ ...merged }, { partial: false })
    if (!ok) return bad(res, fieldErrors)
    try { const subject = await subjects.update(req.params.id, value); await record(req, 'subject.update', subject.code); res.json({ subject }) } catch (e) {
      if (e instanceof DuplicateSubjectError) return res.status(409).json(dupMessage)
      throw e
    }
  })

  return router
}
