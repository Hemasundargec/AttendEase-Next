import { NavLink, Route, Routes } from 'react-router-dom'
import Seo from '../../components/Seo.jsx'
import AdminOverview from './AdminOverview.jsx'
import AdminStudents from './AdminStudents.jsx'
import AdminAttendance from './AdminAttendance.jsx'
import AdminEmails from './AdminEmails.jsx'
import AdminSubjects from './AdminSubjects.jsx'
import AdminFaculty from './AdminFaculty.jsx'
import AdminAudit from './AdminAudit.jsx'

const LINKS = [['', 'Overview'], ['students', 'Students'], ['attendance', 'Attendance'], ['emails', 'Emails'], ['subjects', 'Subjects'], ['faculty', 'Faculty'], ['audit', 'Activity log']]

// Separate administrative interface: sidebar on desktop, a scrolling tab bar on phones.
export default function AdminApp() {
  return (
    <div className="container section admin-shell">
      <Seo path="/admin" />
      <nav className="admin-nav" aria-label="Admin sections">
        {LINKS.map(([to, label]) => <NavLink key={to} to={to === '' ? '/admin' : `/admin/${to}`} end={to === ''}>{label}</NavLink>)}
      </nav>
      <main className="admin-main" id="admin-main">
        <Routes>
          <Route index element={<AdminOverview />} />
          <Route path="students" element={<AdminStudents />} />
          <Route path="attendance" element={<AdminAttendance />} />
          <Route path="emails" element={<AdminEmails />} />
          <Route path="subjects" element={<AdminSubjects />} />
          <Route path="faculty" element={<AdminFaculty />} />
          <Route path="audit" element={<AdminAudit />} />
          <Route path="*" element={<p className="card">That admin page does not exist.</p>} />
        </Routes>
      </main>
    </div>
  )
}
