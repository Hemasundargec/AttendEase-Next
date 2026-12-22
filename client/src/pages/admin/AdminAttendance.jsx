import { useState } from 'react'
import { api } from '../../lib/api.js'
import ConfirmDialog from '../../components/ConfirmDialog.jsx'
import { useAdminApi, State, Pager, Stat, Bars, qs } from './parts.jsx'

const CATS = [['all', 'All students'], ['below', 'Below 75% (condonation or detention risk)'], ['condonation', 'Condonation range'], ['detention_risk', 'Detention risk'], ['near_risk', 'Close to detention risk']]
const LABEL = { safe: 'Safe', condonation: 'Condonation', detention_risk: 'Detention risk', no_data: 'No data' }

export default function AdminAttendance({ facultyView = false }) {
  const [f, setF] = useState({ category: 'below', branch: '', year: '', semester: '', q: '' })
  const [applied, setApplied] = useState(f)
  const [page, setPage] = useState(1)
  const s = useAdminApi(`/api/admin/attendance/monitor?${qs({ ...applied, page, limit: 20 })}`)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const d = s.data
  const [mail, setMail] = useState(null)   // { preview } or { done }
  const [mailMsg, setMailMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const canMail = applied.category !== 'all'
  const body = { category: applied.category, branch: applied.branch, year: applied.year, semester: applied.semester, q: applied.q }
  const askPreview = async () => {
    setBusy(true); setMailMsg(null)
    const r = await api('/api/admin/attendance/email-low', { method: 'POST', body })
    setBusy(false)
    if (r.ok) setMail(r.data); else setMailMsg({ kind: 'err', text: r.data.message || 'Could not prepare the email.' })
  }
  const send = async () => {
    setBusy(true)
    const r = await api('/api/admin/attendance/email-low', { method: 'POST', body: { ...body, confirm: true } })
    setBusy(false); setMail(null)
    setMailMsg({ kind: r.ok ? 'ok' : 'err', text: r.data.message || (r.ok ? 'Done.' : 'Could not send.') })
  }
  return (
    <div className="stack">
      <h1 className="admin-h1">{facultyView ? 'Class attendance' : 'Attendance monitoring'}</h1>
      {facultyView && <p className="small muted">You can see the students of your assigned class only. This view is read-only.</p>}
      <p className="small muted">Uses the same rules as the student pages: safe from {d?.thresholds.safePercent ?? 75}%, condonation from {d?.thresholds.condonationPercent ?? 65}%, below that is detention risk.</p>
      <form className="card filters" onSubmit={(e) => { e.preventDefault(); setApplied(f); setPage(1) }}>
        <div className="field"><label htmlFor="a-cat">Show</label><select id="a-cat" value={f.category} onChange={set('category')}>{CATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className="field"><label htmlFor="a-q">Search</label><input id="a-q" value={f.q} onChange={set('q')} maxLength={80} /></div>
        <div className="field"><label htmlFor="a-year">Year</label><select id="a-year" value={f.year} onChange={set('year')}><option value="">All</option>{[1, 2, 3, 4].map((y) => <option key={y}>{y}</option>)}</select></div>
        <div className="field"><label htmlFor="a-sem">Semester</label><select id="a-sem" value={f.semester} onChange={set('semester')}><option value="">All</option>{[1, 2, 3, 4, 5, 6, 7, 8].map((y) => <option key={y}>{y}</option>)}</select></div>
        <button className="btn btn-primary" type="submit">Apply</button>
        {!facultyView && <button type="button" className="btn btn-quiet" disabled={!canMail || busy} onClick={askPreview} title={canMail ? '' : 'Choose a category other than All students first'}>Email these students</button>}
        <a className="btn btn-quiet" href={`/api/admin/attendance/export.csv?${qs(applied)}`} download>Download CSV</a>
      </form>
      {mailMsg && <p className={`status ${mailMsg.kind === 'ok' ? 'ok' : 'err'}`} role="status">{mailMsg.text}</p>}
      <ConfirmDialog open={Boolean(mail)} title="Email these students?" confirmLabel={busy ? 'Sending...' : 'Yes, send emails'} onConfirm={send} onCancel={() => setMail(null)}>
        {mail && <p>{mail.matching} students match. <strong>{mail.canEmail}</strong> can be emailed (verified address, reminders on). {mail.skippedNoEmail} will be skipped. One send is limited to {mail.max} students.</p>}
      </ConfirmDialog>
      <State s={s} />
      {d && (
        <>
          <div className="stat-grid">
            <Stat label="Safe" value={d.counts.safe} /><Stat label="Condonation" value={d.counts.condonation} /><Stat label="Detention risk" value={d.counts.detention_risk} tone={d.counts.detention_risk ? 'warn' : ''} /><Stat label="No data yet" value={d.counts.no_data} />
          </div>
          <section className="card"><Bars title="Students in this view by status" items={[{ label: 'Safe', value: d.counts.safe }, { label: 'Condonation', value: d.counts.condonation }, { label: 'Detention risk', value: d.counts.detention_risk, tone: 'bad' }, { label: 'No data', value: d.counts.no_data }]} /></section>
          {d.capped && <p className="status err" role="note">Only the first 5000 students are included. Narrow the filters.</p>}
          {d.rows.length === 0 ? <p className="card">No students in this view.</p> : (
            <>
              <div className="table-wrap"><table className="plain">
                <thead><tr><th>Roll</th><th>Name</th><th>Branch</th><th>Yr/Sem</th><th>Attended</th><th>%</th><th>Status</th></tr></thead>
                <tbody>{d.rows.map((r) => <tr key={r.id}><td>{r.rollNumber}</td><td>{r.name}</td><td>{r.branch}</td><td>{r.year}/{r.semester}</td><td>{r.attended}/{r.conducted}</td><td>{r.percentage === null ? '-' : r.percentage}</td><td>{LABEL[r.status]}{r.nearRisk ? ' (close to risk)' : ''}</td></tr>)}</tbody>
              </table></div>
              <Pager page={d.page} limit={d.limit} total={d.total} onPage={setPage} />
            </>
          )}
        </>
      )}
    </div>
  )
}
