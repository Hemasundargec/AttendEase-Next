import { test } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { createApp } from '../src/app.js'
import { createMemoryUserRepo } from '../src/repos/memoryUserRepo.js'
import { createMemorySubjectRepo } from '../src/repos/memorySubjectRepo.js'
import { createMemoryAttendanceRepo } from '../src/repos/memoryAttendanceRepo.js'
import { createMemoryTodoRepo } from '../src/repos/memoryTodoRepo.js'
import { createMemoryTimetableRepo } from '../src/repos/memoryTimetableRepo.js'
import { buildSheet, dayMark, daysInMonth } from '../src/lib/sheet.js'

process.env.BCRYPT_COST = '4'
const NOW = new Date('2026-10-26T05:00:00Z')

test('dayMark: P, Pt, A, H and blank', () => {
  assert.equal(dayMark({ conducted: 5, attended: 5 }), 'P')
  assert.equal(dayMark({ conducted: 5, attended: 3 }), 'Pt')
  assert.equal(dayMark({ conducted: 5, attended: 0 }), 'A')
  assert.equal(dayMark({ conducted: 0, attended: 0 }), 'H')
  assert.equal(dayMark(undefined, true), 'H')   // Sunday with nothing entered
  assert.equal(dayMark(undefined, false), '')   // nothing entered
  assert.equal(dayMark({ conducted: 2, attended: 2 }, true), 'P') // classes on a Sunday still count
})

test('buildSheet: layout, impossible dates, leap year, totals, other years ignored', () => {
  assert.equal(daysInMonth(2028, 2), 29); assert.equal(daysInMonth(2026, 2), 28)
  const s = buildSheet([
    { date: '2026-10-05', conducted: 3, attended: 3 }, { date: '2026-10-05', conducted: 2, attended: 2 }, // two subjects, same day -> P
    { date: '2026-10-06', conducted: 4, attended: 1 }, { date: '2026-10-07', conducted: 3, attended: 0 },
    { date: '2026-10-08', conducted: 0, attended: 0 }, { date: '2025-10-09', conducted: 9, attended: 9 },
  ], 2026)
  assert.equal(s.rows.length, 31); assert.ok(s.rows.every((r) => r.length === 12))
  assert.equal(s.rows[4][9], 'P'); assert.equal(s.rows[5][9], 'Pt'); assert.equal(s.rows[6][9], 'A'); assert.equal(s.rows[7][9], 'H')
  assert.equal(s.rows[8][9], '')                    // 9 Oct 2026 not entered (2025 entry ignored)
  assert.equal(s.rows[29][1], null); assert.equal(s.rows[30][3], null) // 30 Feb, 31 Apr do not exist
  assert.equal(s.totals.present, 1); assert.equal(s.totals.partial, 1); assert.equal(s.totals.absent, 1)
  assert.equal(s.totals.classesConducted, 12); assert.equal(s.totals.classesAttended, 6)
  const sundays = 52 + 0 // 2026 has 52 Sundays; Oct 4,11,18,25 are blank-Sundays -> H
  assert.equal(s.totals.holiday - 1, sundays) // + the one explicit "no classes" day
})

async function withServer(fn) {
  const app = createApp({ storage: { kind: 'memory' }, users: createMemoryUserRepo(), subjects: createMemorySubjectRepo(), attendance: createMemoryAttendanceRepo(), todos: createMemoryTodoRepo(), timetable: createMemoryTimetableRepo(), now: () => NOW, jwtSecret: 'x'.repeat(40), formSecret: 'f' })
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`
  const call = (path, { method = 'GET', body, cookie } = {}) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const reg = (roll) => call('/api/auth/register', { method: 'POST', body: { name: 'Sheet ' + roll, rollNumber: roll, college: 'SRGEC', regulation: 'R23', branch: 'CSE', year: 2, semester: 3, password: 'Sunrise2026', confirmPassword: 'Sunrise2026' } }).then((r) => r.headers.getSetCookie().find((c) => c.startsWith('attendease_session=')).split(';')[0])
  try { await fn({ call, reg }) } finally { server.close() }
}

test('sheet endpoint + Excel download reflect saved attendance; login required; bad year refused', async () => {
  await withServer(async ({ call, reg }) => {
    assert.equal((await call('/api/student/attendance/sheet')).status, 401)
    assert.equal((await call('/api/student/attendance/sheet.xlsx')).status, 401)
    const c = await reg('23A91A0699')
    const m = (await (await call('/api/student/my-subjects', { method: 'POST', cookie: c, body: { name: 'Maths' } })).json()).subject
    const p = (await (await call('/api/student/my-subjects', { method: 'POST', cookie: c, body: { name: 'Physics' } })).json()).subject
    const put = (date, entries) => call(`/api/student/attendance/day/${date}`, { method: 'PUT', cookie: c, body: { entries } })
    assert.equal((await put('2026-10-20', [{ subjectId: m.id, conducted: 2, attended: 2 }, { subjectId: p.id, conducted: 1, attended: 1 }])).status, 200)
    assert.equal((await put('2026-10-21', [{ subjectId: m.id, conducted: 2, attended: 0 }, { subjectId: p.id, conducted: 1, attended: 0 }])).status, 200)
    assert.equal((await put('2026-10-22', [{ subjectId: m.id, conducted: 2, attended: 1 }, { subjectId: p.id, conducted: 0, attended: 0 }])).status, 200)

    const j = await (await call('/api/student/attendance/sheet', { cookie: c })).json()
    assert.equal(j.year, 2026); assert.deepEqual([j.rows[19][9], j.rows[20][9], j.rows[21][9]], ['P', 'A', 'Pt'])
    assert.equal(j.totals.classesConducted, 8); assert.equal(j.totals.classesAttended, 4)
    assert.ok(j.years.includes(2026))
    assert.equal((await call('/api/student/attendance/sheet?year=1999', { cookie: c })).status, 400)
    assert.equal((await call('/api/student/attendance/sheet?year=abc', { cookie: c })).status, 400)
    assert.equal((await (await call('/api/student/attendance/sheet?year=2025', { cookie: c })).json()).totals.present, 0)

    const x = await call('/api/student/attendance/sheet.xlsx?year=2026', { cookie: c })
    assert.equal(x.status, 200)
    assert.match(x.headers.get('content-type'), /spreadsheetml/)
    assert.match(x.headers.get('content-disposition'), /attachment; filename="AttendEase-attendance-2026-23A91A0699\.xlsx"/)
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await x.arrayBuffer()))
    const ws = wb.getWorksheet('Attendance 2026')
    assert.equal(ws.getCell('A9').value, 'Date | Month'); assert.equal(ws.getCell('K9').value, 'October')
    assert.equal(ws.getCell('K29').value, 'P'); assert.equal(ws.getCell('K30').value, 'A'); assert.equal(ws.getCell('K31').value, 'Pt') // row 10 = day 1
    assert.equal(ws.getCell('C39').value, '-')   // 30 Feb is not a date
    assert.equal(ws.getCell('B6').value.formula.startsWith('COUNTIF'), true)
    const sw = wb.getWorksheet('Subject-wise')
    assert.equal(sw.getCell('B2').value, 'Maths'); assert.equal(sw.getCell('C2').value, 6); assert.equal(sw.getCell('D2').value, 3)
    assert.equal(sw.getCell('B3').value, 'Physics'); assert.equal(sw.getCell('C3').value, 2); assert.equal(sw.getCell('D3').value, 1)
  })
})

// ---------- Monthly register ----------
import { buildMonth, classMark } from '../src/lib/month.js'

test('classMark and buildMonth: marks, holidays, not-entered, timetable dashes, totals', () => {
  assert.deepEqual([classMark({ conducted: 2, attended: 2 }), classMark({ conducted: 2, attended: 0 }), classMark({ conducted: 2, attended: 1 })], ['P', 'A', 'Pt'])
  const subjects = [{ id: 'm', code: 'MA', name: 'Maths' }, { id: 'p', code: 'PH', name: 'Physics' }]
  const e = (date, subjectId, conducted, attended) => ({ date, subjectId, semester: 3, conducted, attended })
  const timetables = { 3: { 1: ['m'], 2: ['m', 'p'], 3: ['m', 'p'], 4: ['m', 'p'], 5: ['m', 'p'], 6: [], 7: [] } }
  const r = buildMonth({ year: 2026, month: 10, today: '2026-10-26', userSemester: 3, subjects, timetables, extraSubjectIds: ['m', 'p'], entries: [
    e('2026-10-20', 'm', 2, 2), e('2026-10-20', 'p', 1, 1), e('2026-10-21', 'm', 2, 0), e('2026-10-21', 'p', 1, 0),
    e('2026-10-22', 'm', 2, 1), e('2026-10-22', 'p', 0, 0), e('2026-10-23', 'm', 0, 0), e('2026-10-23', 'p', 0, 0),
    e('2026-09-30', 'm', 5, 5), // another month: ignored
  ] })
  const row = (d) => r.rows[d - 1]
  const marks = (d) => row(d).cells.map((c) => c.mark)
  assert.equal(r.rows.length, 31); assert.equal(row(20).weekday, 'Tuesday'); assert.equal(row(20).display, '20-10-2026')
  assert.deepEqual(marks(20), ['P', 'P']); assert.deepEqual(marks(21), ['A', 'A']); assert.deepEqual(marks(22), ['Pt', '-']); assert.deepEqual(marks(23), ['H', 'H'])
  assert.deepEqual([row(20).totalClasses, row(20).attended, row(22).totalClasses, row(22).attended], [3, 3, 2, 1])
  assert.deepEqual(marks(25), ['H', 'H']); assert.equal(row(25).sunday, true)             // Sunday
  assert.deepEqual(marks(19), ['', '-'])                                                   // Monday, nothing entered: blank for Maths, no Physics class on Mondays
  assert.deepEqual(marks(24), ['-', '-'])                                                  // Saturday with no timetable periods
  assert.deepEqual(marks(27), ['', '']); assert.equal(row(27).future, true)                // future: never marked
  assert.ok(!marks(19).includes('A'))                                                      // never absent just because not entered
  assert.deepEqual([r.summary.conducted, r.summary.attended, r.summary.absences, r.summary.percentage], [8, 4, 4, 50])
  assert.deepEqual(r.summary.perSubject.map((s) => [s.code, s.conducted, s.attended, s.percentage]), [['MA', 6, 3, 50], ['PH', 2, 1, 50]])
  // leap-year February and a month with no data
  assert.equal(buildMonth({ year: 2028, month: 2, today: '2028-03-01', userSemester: 3, subjects, entries: [] }).rows.length, 29)
  const empty = buildMonth({ year: 2026, month: 8, today: '2026-10-26', userSemester: 3, subjects, entries: [] })
  assert.equal(empty.summary.percentage, null); assert.equal(empty.subjects.length, 0)
})

test('monthly API and Excel show the real saved records; validation and login enforced', async () => {
  await withServer(async ({ call, reg }) => {
    assert.equal((await call('/api/student/attendance/month')).status, 401)
    assert.equal((await call('/api/student/attendance/month.xlsx')).status, 401)
    const c = await reg('23A91A0688')
    const m = (await (await call('/api/student/my-subjects', { method: 'POST', cookie: c, body: { name: 'Maths' } })).json()).subject
    const p = (await (await call('/api/student/my-subjects', { method: 'POST', cookie: c, body: { name: 'Physics' } })).json()).subject
    const put = (date, entries) => call(`/api/student/attendance/day/${date}`, { method: 'PUT', cookie: c, body: { entries } })
    await put('2026-10-20', [{ subjectId: m.id, conducted: 2, attended: 2 }, { subjectId: p.id, conducted: 1, attended: 1 }])
    await put('2026-10-21', [{ subjectId: m.id, conducted: 2, attended: 0 }, { subjectId: p.id, conducted: 1, attended: 0 }])
    await put('2026-10-22', [{ subjectId: m.id, conducted: 2, attended: 1 }, { subjectId: p.id, conducted: 0, attended: 0 }])
    const j = await (await call('/api/student/attendance/month?year=2026&month=10', { cookie: c })).json()
    assert.equal(j.monthName, 'October'); assert.equal(j.rows.length, 31); assert.deepEqual(j.subjects.map((s) => s.name), ['Maths', 'Physics'])
    assert.deepEqual(j.rows[19].cells.map((x) => x.mark), ['P', 'P']); assert.deepEqual(j.rows[20].cells.map((x) => x.mark), ['A', 'A']); assert.deepEqual(j.rows[21].cells.map((x) => x.mark), ['Pt', '-'])
    assert.deepEqual([j.summary.conducted, j.summary.attended, j.summary.absences, j.summary.percentage], [8, 4, 4, 50])
    assert.equal(j.student.rollNumber, '23A91A0688'); assert.ok(j.years.includes(2026))
    const dflt = await (await call('/api/student/attendance/month', { cookie: c })).json(); assert.equal(dflt.month, 10) // current month in India
    for (const q of ['month=0', 'month=13', 'month=abc', 'year=1999', 'year=abc']) assert.equal((await call(`/api/student/attendance/month?${q}`, { cookie: c })).status, 400, q)
    assert.equal((await (await call('/api/student/attendance/month?year=2026&month=8', { cookie: c })).json()).summary.conducted, 0)

    const x = await call('/api/student/attendance/month.xlsx?year=2026&month=10', { cookie: c })
    assert.equal(x.status, 200); assert.match(x.headers.get('content-type'), /spreadsheetml/)
    assert.match(x.headers.get('content-disposition'), /filename="AttendEase_October_2026_Attendance\.xlsx"/)
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await x.arrayBuffer()))
    const ws = wb.getWorksheet('October 2026')
    assert.equal(ws.getCell('A1').value, 'Attendance register: October 2026'); assert.equal(ws.getCell('C3').value, '23A91A0688')
    assert.deepEqual([ws.getCell('A8').value, ws.getCell('B8').value, ws.getCell('E8').value, ws.getCell('F8').value], ['Date', 'Day', 'Total classes', 'Attended'])
    const r20 = 8 + 20                                                       // 20 October is row 28
    assert.deepEqual([ws.getCell(`A${r20}`).value, ws.getCell(`B${r20}`).value, ws.getCell(`C${r20}`).value, ws.getCell(`D${r20}`).value, ws.getCell(`E${r20}`).value, ws.getCell(`F${r20}`).value], ['20-10-2026', 'Tuesday', 'P 2/2', 'P', 3, 3])
    assert.equal(ws.getCell(`C${8 + 22}`).value, 'Pt 1/2'); assert.equal(ws.getCell(`D${8 + 22}`).value, '-')
    assert.equal(ws.getCell(`C${8 + 21}`).value, 'A 0/2')
    assert.equal(ws.getCell(`C${8 + 21}`).fill.fgColor.argb, 'FFF8E1E4')
    assert.equal(ws.getCell('A40').value, 'Month total'); assert.equal(ws.getCell('E40').value.result, 8)
    let found = 0; ws.eachRow((row) => { if (String(row.getCell(1).value).startsWith('Overall')) { found++; assert.deepEqual([row.getCell(3).value, row.getCell(4).value, row.getCell(5).value], [8, 4, 50]) } })
    assert.equal(found, 1)
    assert.equal((await call('/api/student/attendance/month.xlsx?month=13', { cookie: c })).status, 400)
  })
})
