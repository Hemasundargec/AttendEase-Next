// Monthly attendance register: one row per calendar date, one column per subject.
// Cell marks:  P present (all periods)  Pt partly present  A absent  H holiday / no classes at all that day
//              -  this subject had no class that day        (empty)  nothing entered yet
// Nothing is ever marked absent just because it was not entered. Percentages reuse percentage() from attendance.js.
import { MONTHS, daysInMonth } from './sheet.js'
import { percentage, weekdayName } from './attendance.js'

const pad = (n) => String(n).padStart(2, '0')
export const monthName = (m) => MONTHS[m - 1]

export function classMark({ conducted, attended }) {
  if (attended === conducted) return 'P'
  if (attended === 0) return 'A'
  return 'Pt'
}

// entries: [{ date, subjectId, semester, conducted, attended }]  subjects: [{ id, code, name }]
// timetables: { [semester]: { 1..7: [subjectId] } | null }   today: 'YYYY-MM-DD' (India)
export function buildMonth({ entries, subjects, timetables = {}, year, month, today, userSemester, extraSubjectIds = [] }) {
  const prefix = `${year}-${pad(month)}-`
  const known = new Map(subjects.map((s) => [s.id, s]))
  const byDate = new Map()
  for (const e of entries) {
    if (!e.date.startsWith(prefix) || !known.has(e.subjectId)) continue
    const day = byDate.get(e.date) || { semester: e.semester, subs: new Map() }
    const cur = day.subs.get(e.subjectId) || { conducted: 0, attended: 0 }
    cur.conducted += e.conducted; cur.attended += e.attended
    day.subs.set(e.subjectId, cur); byDate.set(e.date, day)
  }
  // Columns: every subject that has a record this month (even a 0/0 one), plus any extra the caller asks for.
  const colIds = new Set(extraSubjectIds.filter((id) => known.has(id)))
  for (const d of byDate.values()) for (const id of d.subs.keys()) colIds.add(id)
  const columns = [...colIds].map((id) => known.get(id)).sort((a, b) => a.code.localeCompare(b.code)).map(({ id, code, name }) => ({ id, code, name }))

  const perSubject = new Map(columns.map((c) => [c.id, { ...c, conducted: 0, attended: 0 }]))
  const rows = []
  let conducted = 0, attended = 0
  for (let d = 1; d <= daysInMonth(year, month); d++) {
    const date = `${prefix}${pad(d)}`
    const weekday = weekdayName(date)
    const sunday = weekday === 'Sunday'
    const future = date > today
    const rec = byDate.get(date)
    const wholeDayOff = Boolean(rec) && [...rec.subs.values()].every((v) => v.conducted === 0)
    const table = timetables[rec ? rec.semester : userSemester] || null
    const dayNo = sunday ? 7 : new Date(`${date}T00:00:00Z`).getUTCDay()
    const hasTable = table && Object.values(table).some((l) => Array.isArray(l) && l.length)
    const scheduled = hasTable ? new Set(table[dayNo] || []) : null
    let dayConducted = 0, dayAttended = 0
    const cells = columns.map((c) => {
      const v = rec?.subs.get(c.id)
      if (v) {
        dayConducted += v.conducted; dayAttended += v.attended
        const p = perSubject.get(c.id); p.conducted += v.conducted; p.attended += v.attended
        if (v.conducted === 0) return { mark: wholeDayOff ? 'H' : '-', conducted: 0, attended: 0 }
        return { mark: classMark(v), conducted: v.conducted, attended: v.attended }
      }
      if (sunday && !rec) return { mark: 'H', conducted: 0, attended: 0 }
      if (wholeDayOff) return { mark: 'H', conducted: 0, attended: 0 }
      if (!future && scheduled && !scheduled.has(c.id)) return { mark: '-', conducted: 0, attended: 0 } // not on this weekday's timetable
      return { mark: '', conducted: 0, attended: 0 } // not entered yet
    })
    conducted += dayConducted; attended += dayAttended
    rows.push({ date, display: `${pad(d)}-${pad(month)}-${year}`, weekday, sunday, future, holiday: (sunday && !rec) || wholeDayOff, entered: Boolean(rec), cells, totalClasses: dayConducted, attended: dayAttended })
  }
  const summary = {
    conducted, attended, absences: conducted - attended, percentage: percentage(attended, conducted),
    daysWithClasses: rows.filter((r) => r.totalClasses > 0).length,
    perSubject: [...perSubject.values()].map((s) => ({ ...s, percentage: percentage(s.attended, s.conducted) })),
  }
  return { year, month, monthName: monthName(month), subjects: columns, rows, summary }
}
