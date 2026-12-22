import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'

// Convenience for the UI only. The REAL protection is on the server for every API call.
const HOME = { student: '/dashboard', admin: '/admin', faculty: '/faculty' }

export default function ProtectedRoute({ role }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <p className="container section" role="status">Loading...</p>
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  const allowed = role ? [].concat(role) : null
  if (allowed && !allowed.includes(user.role)) return <Navigate to={HOME[user.role] || '/login'} replace />
  return <Outlet />
}
