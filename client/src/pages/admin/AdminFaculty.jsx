import { useState } from 'react'
import { api } from '../../lib/api.js'
import { useAdminApi, State, dmy } from './parts.jsx'

export default function AdminFaculty() {
  const list = useAdminApi('/api/admin/faculty')
  const opts = useAdminApi('/api/meta/academic-options')
  const [f, setF] = useState({ name: '', username: '', password: '', branch: '', year: '', semester: '' })
  const [errs, setErrs] = useState({}); const [msg, setMsg] = useState(null); const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setMsg(null); setErrs({})
    const r = await api('/api/admin/faculty', { method: 'POST', body: f }); setBusy(false)
    if (r.ok) { setMsg({ kind: 'ok', text: `Created ${r.data.faculty.username}. Give them the username and password; they log in at the normal login page.` }); setF({ name: '', username: '', password: '', branch: '', year: '', semester: '' }); list.reload() }
    else { setErrs(r.data.fieldErrors || {}); setMsg({ kind: 'err', text: r.data.message || 'Could not create the account.' }) }
  }
  const toggle = async (u) => { await api(`/api/admin/faculty/${u.id}/status`, { method: 'PATCH', body: { status: u.status === 'active' ? 'disabled' : 'active' } }); list.reload() }
  const E = ({ k }) => (errs[k] ? <span className="error" role="alert">{errs[k]}</span> : null)
  return (
    <div className="stack">
      <h1 className="admin-h1">Faculty</h1>
      <p className="small muted">Faculty accounts are read-only and can only see the attendance report for the class you assign.</p>
      <form className="card filters" onSubmit={submit} noValidate>
        <div className="field"><label htmlFor="fa-name">Name</label><input id="fa-name" value={f.name} onChange={set('name')} maxLength={60} /><E k="name" /></div>
        <div className="field"><label htmlFor="fa-user">Username</label><input id="fa-user" value={f.username} onChange={set('username')} maxLength={30} autoComplete="off" /><E k="username" /></div>
        <div className="field"><label htmlFor="fa-pass">Password</label><input id="fa-pass" type="password" value={f.password} onChange={set('password')} maxLength={72} autoComplete="new-password" /><E k="password" /></div>
        <div className="field"><label htmlFor="fa-branch">Branch</label><select id="fa-branch" value={f.branch} onChange={set('branch')}><option value="">Choose</option>{(opts.data?.branches || []).map((b) => <option key={b.id} value={b.id}>{b.id}</option>)}</select><E k="branch" /></div>
        <div className="field"><label htmlFor="fa-year">Year (optional)</label><select id="fa-year" value={f.year} onChange={set('year')}><option value="">All years</option>{[1, 2, 3, 4].map((y) => <option key={y}>{y}</option>)}</select></div>
        <div className="field"><label htmlFor="fa-sem">Semester (optional)</label><select id="fa-sem" value={f.semester} onChange={set('semester')}><option value="">All</option>{[1, 2, 3, 4, 5, 6, 7, 8].map((y) => <option key={y}>{y}</option>)}</select></div>
        <button className="btn btn-primary" type="submit" disabled={busy}>Create faculty account</button>
      </form>
      {msg && <p className={`status ${msg.kind === 'ok' ? 'ok' : 'err'}`} role="status">{msg.text}</p>}
      <State s={list} />
      {list.data && (list.data.faculty.length === 0 ? <p className="card">No faculty accounts yet.</p> : (
        <div className="table-wrap"><table className="plain">
          <thead><tr><th>Name</th><th>Username</th><th>Sees</th><th>Account</th><th>Created</th><th><span className="sr-only">Action</span></th></tr></thead>
          <tbody>{list.data.faculty.map((u) => <tr key={u.id}><td>{u.name}</td><td>{u.username}</td><td>{u.branch}{u.year ? `, year ${u.year}` : ''}{u.semester ? `, sem ${u.semester}` : ''}</td><td>{u.status}</td><td>{dmy(u.createdAt)}</td>
            <td><button type="button" className="btn btn-quiet small-btn" onClick={() => toggle(u)}>{u.status === 'active' ? 'Disable' : 'Activate'}</button></td></tr>)}</tbody>
        </table></div>
      ))}
    </div>
  )
}
