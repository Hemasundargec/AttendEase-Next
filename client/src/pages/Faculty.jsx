import Seo from '../components/Seo.jsx'
import AdminAttendance from './admin/AdminAttendance.jsx'

// Read-only class report for faculty. The server limits the data to the branch/year/semester assigned to the account.
export default function Faculty() {
  return (
    <div className="container section">
      <Seo path="/faculty" />
      <AdminAttendance facultyView />
    </div>
  )
}
