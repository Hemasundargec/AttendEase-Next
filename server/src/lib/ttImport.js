// Parses pasted timetable text such as:
//   Monday: Maths, Physics, Chemistry
//   Tue - DSA | Maths | Lab        (also tab or comma separated rows: "Wednesday,Maths,Physics")
const DAY_WORDS = { mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6, sun: 7, sunday: 7 }

export function parseTimetableText(text) {
  const days = {}; const problems = []
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length > 30) return { days, problems: ['That is too many lines for a timetable.'] }
  for (const line of lines) {
    const m = line.match(/^([A-Za-z]+)\s*[:\-–|,\t]\s*(.*)$/)
    const day = m && DAY_WORDS[m[1].toLowerCase()]
    if (!day) { problems.push(`Could not find a weekday at the start of: "${line.slice(0, 40)}"`); continue }
    if (day === 7) { problems.push('Sunday is a holiday, so it was skipped.'); continue }
    const periods = m[2].split(/[,|\t;]+/).map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean)
    if (periods.length > 10) { problems.push(`${m[1]} has more than 10 periods.`); continue }
    if (periods.some((p) => p.length > 100)) { problems.push(`A subject name on ${m[1]} is too long.`); continue }
    days[day] = [...(days[day] || []), ...periods]
  }
  return { days, problems }
}
