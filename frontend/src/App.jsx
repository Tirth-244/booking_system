import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { auth } from './api/api.js';
import LoginPage from './pages/LoginPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import BookingPage from './pages/BookingPage.jsx';
import CheckoutPage from './pages/CheckoutPage.jsx';
import ConfirmationPage from './pages/ConfirmationPage.jsx';

// Redirects to /login when there is no token. (UX only: the backend checks
// the token on every protected API call.)
function RequireAuth({ children }) {
  const location = useLocation();
  if (!auth.token()) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
}

export default function App() {
  const navigate = useNavigate();
  useLocation(); // re-render header on navigation (login/logout)
  const user = auth.user();

  function logout() {
    auth.clear();
    navigate('/login', { replace: true });
  }

  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">🎬 Movie Seats</Link>
        {user && (
          <div className="userbar">
            <span>{user.name}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={logout}>Log out</button>
          </div>
        )}
      </header>
      <main className="container">
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<RequireAuth><DashboardPage /></RequireAuth>} />
          <Route path="/movies/:movieId" element={<RequireAuth><BookingPage /></RequireAuth>} />
          <Route path="/checkout/:bookingId" element={<RequireAuth><CheckoutPage /></RequireAuth>} />
          <Route path="/confirmation/:bookingId" element={<RequireAuth><ConfirmationPage /></RequireAuth>} />
          <Route path="*" element={<p className="card">Page not found. <Link to="/">Go to movies</Link></p>} />
        </Routes>
      </main>
    </div>
  );
}
