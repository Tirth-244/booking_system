import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import SeatMap, { Legend } from '../components/SeatMap.jsx';
import { api, activeBooking, formatMoney } from '../api/api.js';

const POLL_MS = 5000;
const MAX_SEATS = 6; // UX hint only; the server enforces the real limit

export default function BookingPage() {
  const navigate = useNavigate();
  const { movieId } = useParams();
  const [movie, setMovie] = useState(null);
  const [seats, setSeats] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState(null); // { type: 'error'|'info', text }
  const [holding, setHolding] = useState(false);
  const [myHold, setMyHold] = useState(null);

  // Load the selected movie.
  useEffect(() => {
    setLoading(true);
    api
      .getMovie(movieId)
      .then(setMovie)
      .catch((err) => setLoadError(err.status === 404 || err.status === 400 ? 'Movie not found.' : err.message))
      .finally(() => setLoading(false));
  }, [movieId]);

  // Restore an existing hold after refresh / in another tab.
  useEffect(() => {
    const id = activeBooking.get();
    if (!id) return;
    api
      .getBooking(id)
      .then((b) => (b.status === 'HELD' ? setMyHold(b) : activeBooking.clear()))
      .catch(() => activeBooking.clear());
  }, []);

  const refreshSeats = useCallback(async () => {
    if (!movie) return;
    try {
      const { seats: fresh } = await api.getSeats(movie._id);
      setSeats(fresh);
      setLoadError('');
      // Drop selections that someone else just took.
      setSelectedIds((prev) => {
        const stillFree = prev.filter((id) => fresh.find((s) => s.id === id)?.status === 'AVAILABLE');
        if (stillFree.length !== prev.length) {
          setMessage({ type: 'info', text: 'Some selected seats were just taken by someone else and were removed.' });
        }
        return stillFree;
      });
    } catch (err) {
      setLoadError(err.status === 0 ? 'Connection lost. Retrying…' : err.message);
    }
  }, [movie]);

  // Poll seat availability (paused while the tab is hidden).
  useEffect(() => {
    if (!movie) return undefined;
    refreshSeats();
    const timer = setInterval(() => {
      if (!document.hidden) refreshSeats();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [movie, refreshSeats]);

  function toggleSeat(seat) {
    setMessage(null);
    setSelectedIds((prev) => {
      if (prev.includes(seat.id)) return prev.filter((id) => id !== seat.id);
      if (prev.length >= MAX_SEATS) {
        setMessage({ type: 'error', text: `You can select up to ${MAX_SEATS} seats.` });
        return prev;
      }
      return [...prev, seat.id];
    });
  }

  async function holdSelected() {
    if (holding || !selectedIds.length) return; // guard against double clicks
    setHolding(true);
    setMessage(null);
    try {
      const booking = await api.holdSeats(movie._id, selectedIds);
      activeBooking.set(booking.id);
      navigate(`/checkout/${booking.id}`);
    } catch (err) {
      if (err.code === 'SEATS_UNAVAILABLE') {
        setMessage({ type: 'error', text: `${err.message}. Please choose other seats.` });
        await refreshSeats();
      } else if (err.code === 'ACTIVE_HOLD_EXISTS') {
        setMessage({ type: 'error', text: err.message });
        if (err.details?.bookingId) {
          activeBooking.set(err.details.bookingId);
          api.getBooking(err.details.bookingId).then(setMyHold).catch(() => {});
        }
      } else {
        setMessage({ type: 'error', text: err.message });
      }
    } finally {
      setHolding(false);
    }
  }

  if (loading) return <p className="card">Loading movie…</p>;
  if (!movie) return <div className="card"><p className="error">{loadError || 'Movie not found.'}</p><Link to="/">← All movies</Link></div>;

  const selectedSeats = seats.filter((s) => selectedIds.includes(s.id));
  const total = selectedSeats.reduce((sum, s) => sum + s.priceInMinorUnits, 0);

  return (
    <div className="layout">
      <div className="card">
        <Link to="/" className="small">← All movies</Link>
        <h1>{movie.name}</h1>
        <p className="muted">{[movie.genre, movie.language, movie.durationMinutes && `${movie.durationMinutes} min`].filter(Boolean).join(' · ')}</p>
        <p className="muted">
          {movie.venue} ·{' '}
          {new Date(movie.eventDate).toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short' })}
        </p>
        {movie.description && <p>{movie.description}</p>}
        {loadError && <p className="alert alert-error" role="alert">{loadError}</p>}
        <Legend />
        {seats.length === 0 ? (
          <p className="muted">Loading seats…</p>
        ) : (
          <SeatMap
            seats={seats}
            selectedIds={selectedIds}
            mySeatIds={myHold?.movieId === movie._id ? myHold.seatIds : []}
            currency={movie.currency}
            onToggle={toggleSeat}
          />
        )}
      </div>

      <aside className="card summary">
        {myHold && (
          <div className="alert alert-info">
            You have seats on hold ({myHold.seatNumbers.join(', ')}).{' '}
            <Link to={`/checkout/${myHold.id}`}>Continue to checkout →</Link>
          </div>
        )}
        <h2>Your selection</h2>
        {selectedSeats.length === 0 ? (
          <p className="muted">Click available seats to select them.</p>
        ) : (
          <ul className="line-items">
            {selectedSeats.map((s) => (
              <li key={s.id}>
                <span>{s.seatNumber} <span className="muted">({s.section})</span></span>
                <span>{formatMoney(s.priceInMinorUnits, movie.currency)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="total">
          <span>Total</span>
          <strong>{formatMoney(total, movie.currency)}</strong>
        </div>
        {message && (
          <p className={`alert alert-${message.type}`} role="alert">{message.text}</p>
        )}
        <button className="btn btn-primary" disabled={!selectedIds.length || holding} onClick={holdSelected}>
          {holding ? 'Holding seats…' : `Hold ${selectedIds.length || ''} seat${selectedIds.length === 1 ? '' : 's'}`}
        </button>
        <p className="muted small">Seats are held for a few minutes while you pay. The final price is calculated by the server.</p>
      </aside>
    </div>
  );
}
