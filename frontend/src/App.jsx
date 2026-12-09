import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { auth } from './api/api.js';
import LoginPage from './pages/LoginPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import BookingPage from './pages/BookingPage.jsx';
import CheckoutPage from './pages/CheckoutPage.jsx';
import ConfirmationPage from './pages/ConfirmationPage.jsx';
import MyTicketsPage from './pages/MyTicketsPage.jsx';

// Redirects to /login when there is no token. (UX only: the backend checks
// the token on every protected API call.)
function RequireAuth({ children }) {
  const location = useLocation();
  if (!auth.token()) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
}

export default function App() {
  const navigate = useNavigate();
  useLocation(); // re-render navbar on navigation (login/logout)
  const user = auth.user();

  function logout() {
    auth.clear();
    navigate('/login', { replace: true });
  }

  return (
    <div className="app">
      <header className="navbar">
        <Link to="/" className="brand">CINE<span>SEAT</span></Link>
        {user && (
          <>
            <nav className="nav-links">
              <NavLink to="/" end>Home</NavLink>
              <NavLink to="/tickets">🎟 My Tickets</NavLink>
            </nav>
            <div className="userbar">
              <span className="avatar" aria-hidden="true">{user.name?.[0]?.toUpperCase()}</span>
              <span className="user-name">{user.name}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>Log out</button>
            </div>
          </>
        )}
      </header>
      <main className="container">
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<RequireAuth><DashboardPage /></RequireAuth>} />
          <Route path="/tickets" element={<RequireAuth><MyTicketsPage /></RequireAuth>} />
          <Route path="/movies/:movieId" element={<RequireAuth><BookingPage /></RequireAuth>} />
          <Route path="/checkout/:bookingId" element={<RequireAuth><CheckoutPage /></RequireAuth>} />
          <Route path="/confirmation/:bookingId" element={<RequireAuth><ConfirmationPage /></RequireAuth>} />
          <Route path="*" element={<p className="card">Page not found. <Link to="/">Go to movies</Link></p>} />
        </Routes>
      </main>
    </div>
  );
}
