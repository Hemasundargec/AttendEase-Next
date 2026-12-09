import { useEffect, useState } from 'react'
import Seo from '../components/Seo.jsx'
import { useApi } from '../hooks.js'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const LABEL = { P: 'Present', Pt: 'Partly present', A: 'Absent', H: 'Holiday or no classes', '-': 'No class for this subject', '': 'Not entered' }

const cellText = (c) => (c.mark && c.mark !== '-' && c.mark !== 'H' && c.conducted > 1 ? `${c.mark} ${c.attended}/${c.conducted}` : c.mark === '-' ? '–' : c.mark)

export default function AttendanceSheet() {
  const [applied, setApplied] = useState(null)   // null = ask for the current month
  const [sel, setSel] = useState({ year: '', month: '' })
  const path = `/api/student/attendance/month${applied ? `?year=${applied.year}&month=${applied.month}` : ''}`
  const { loading, error, data } = useApi(path, [path])
  const [busy, setBusy] = useState(false)
  const [dlError, setDlError] = useState('')

  // The first load is the current month; fill the selectors from it.
  useEffect(() => { if (data && sel.year === '') setSel({ year: String(data.year), month: String(data.month) }) }, [data, sel.year])

  const view = (e) => { e?.preventDefault(); if (sel.year && sel.month) setApplied({ year: Number(sel.year), month: Number(sel.month) }) }
  const go = (delta) => {
    if (!data) return
    let y = data.year, m = data.month + delta
    if (m < 1) { m = 12; y -= 1 } else if (m > 12) { m = 1; y += 1 }
    setSel({ year: String(y), month: String(m) }); setApplied({ year: y, month: m })
  }
  const minYear = data ? Math.min(...data.years) : 0
  const isCurrent = data && data.today.startsWith(`${data.year}-${String(data.month).padStart(2, '0')}`)
  const atStart = data && data.year <= minYear && data.month === 1

  const download = async () => {
    setBusy(true); setDlError('')
    try {
      const res = await fetch(`/api/student/attendance/month.xlsx?year=${data.year}&month=${data.month}`, { credentials: 'same-origin' })
      if (!res.ok) {
        let msg = 'Could not make the Excel file. Please try again.'
        try { msg = (await res.json()).message || msg } catch { /* keep default */ }
        setDlError(msg); return
      }
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url; a.download = `AttendEase_${data.monthName}_${data.year}_Attendance.xlsx`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch {
      setDlError('Could not reach the server. Check your connection and try again.')
    } finally { setBusy(false) }
  }

  const s = data?.summary
  return (
    <div className="container section">
      <Seo path="/attendance/sheet" />
      <h1 style={{ fontSize: 'clamp(1.7rem, 5vw, 2.4rem)' }}>Attendance register</h1>
      <p>Pick a year and a month to see your attendance, subject by subject, for every date.</p>

      <form className="row reg-controls" onSubmit={view}>
        <label htmlFor="reg-year" className="small">Year</label>
        <select id="reg-year" className="sheet-select" value={sel.year} onChange={(e) => setSel((x) => ({ ...x, year: e.target.value }))} disabled={!data}>
          {(data?.years || []).map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <label htmlFor="reg-month" className="small">Month</label>
        <select id="reg-month" className="sheet-select" value={sel.month} onChange={(e) => setSel((x) => ({ ...x, month: e.target.value }))} disabled={!data}>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <button type="submit" className="btn btn-primary" disabled={!data}>View Attendance</button>
      </form>

      {loading && <p role="status">Loading...</p>}
      {error && <p className="status err" role="alert">{error}</p>}

      {data && (
        <>
          <div className="row reg-head">
            <button type="button" className="btn btn-quiet small-btn" onClick={() => go(-1)} disabled={atStart} aria-label="Previous month">&larr; Previous</button>
            <h2 className="reg-title" aria-live="polite">{data.monthName} {data.year}</h2>
            <button type="button" className="btn btn-quiet small-btn" onClick={() => go(1)} disabled={isCurrent} aria-label="Next month">Next &rarr;</button>
            <button type="button" className="btn btn-primary reg-download" onClick={download} disabled={busy}>{busy ? 'Preparing Excel...' : 'Download Monthly Excel'}</button>
          </div>
          {dlError && <p className="status err" role="alert">{dlError}</p>}

          <section className="card reg-summary" aria-label="Monthly summary">
            <div><span className="small">Classes conducted</span><strong>{s.conducted}</strong></div>
            <div><span className="small">Classes attended</span><strong className="m-P">{s.attended}</strong></div>
            <div><span className="small">Absences</span><strong className="m-A">{s.absences}</strong></div>
            <div><span className="small">Attendance</span><strong>{s.percentage === null ? '-' : `${s.percentage}%`}</strong></div>
          </section>

          {data.subjects.length === 0 ? (
            <p className="card">No attendance has been entered for {data.monthName} {data.year}. Use <a href="/attendance/mark">Mark attendance</a> to add it.</p>
          ) : (
            <>
              <p className="card sheet-legend" aria-label="Legend">
                <span><b className="m-P">P</b> Present</span>
                <span><b className="m-Pt">Pt</b> Partly present</span>
                <span><b className="m-A">A</b> Absent</span>
                <span><b className="m-H">H</b> Holiday / no classes</span>
                <span><b>{'–'}</b> No class for the subject</span>
                <span><b>blank</b> Not entered</span>
              </p>
              <div className="card table-wrap sheet-wrap">
                <table className="sheet-table reg-table">
                  <caption className="sr-only">Attendance for {data.monthName} {data.year}: one row per date, one column per subject</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="reg-date">Date</th><th scope="col" className="reg-day">Day</th>
                      {data.subjects.map((sub) => <th scope="col" key={sub.id} title={sub.name}>{sub.name}</th>)}
                      <th scope="col">Total classes</th><th scope="col">Attended</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => (
                      <tr key={r.date} className={`${r.holiday ? 'reg-off' : ''}${r.future ? ' reg-future' : ''}${r.date === data.today ? ' reg-today' : ''}`}>
                        <th scope="row" className="reg-date">{r.display}</th>
                        <td className="reg-day">{r.weekday}</td>
                        {r.cells.map((c, i) => (
                          <td key={i} className={c.mark && c.mark !== '-' ? `m-${c.mark}` : c.mark === '-' ? 'reg-none' : ''} aria-label={`${data.subjects[i].name}, ${r.display}: ${LABEL[c.mark]}`}>{cellText(c)}</td>
                        ))}
                        <td>{r.totalClasses || (r.entered || r.holiday ? 0 : '')}</td>
                        <td>{r.totalClasses ? r.attended : (r.entered || r.holiday ? 0 : '')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h2 className="reg-sub-h">Subject-wise this month</h2>
              <div className="card table-wrap">
                <table className="sheet-table" style={{ minWidth: 0 }}>
                  <thead><tr><th scope="col" style={{ textAlign: 'left' }}>Subject</th><th scope="col">Conducted</th><th scope="col">Attended</th><th scope="col">%</th></tr></thead>
                  <tbody>
                    {s.perSubject.map((x) => (
                      <tr key={x.id}><th scope="row" style={{ position: 'static', textAlign: 'left' }}>{x.name}</th><td>{x.conducted}</td><td>{x.attended}</td><td>{x.percentage === null ? '-' : x.percentage}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
