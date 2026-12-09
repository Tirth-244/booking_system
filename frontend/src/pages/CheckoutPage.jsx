import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import CountdownTimer from '../components/CountdownTimer.jsx';
import { api, activeBooking, formatMoney } from '../api/api.js';

// One idempotency key per payment attempt, kept in sessionStorage so a retry
// after a network error (or a refresh mid-payment) reuses the same key and
// can never be charged twice.
const keyStore = {
  get: (id) => {
    let k = sessionStorage.getItem(`payKey:${id}`);
    if (!k) {
      k = crypto.randomUUID();
      sessionStorage.setItem(`payKey:${id}`, k);
    }
    return k;
  },
  clear: (id) => sessionStorage.removeItem(`payKey:${id}`),
};

export default function CheckoutPage() {
  const { bookingId } = useParams();
  const navigate = useNavigate();
  const [booking, setBooking] = useState(null);
  const [movie, setMovie] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const b = await api.getBooking(bookingId);
      if (b.status === 'CONFIRMED') {
        activeBooking.clear();
        navigate(`/confirmation/${b.id}`, { replace: true });
        return;
      }
      if (b.status !== 'HELD') activeBooking.clear();
      setBooking(b);
      setError('');
    } catch (err) {
      setError(err.status === 403 || err.status === 404 ? 'Booking not found for your account.' : err.message);
    }
  }, [bookingId, navigate]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (booking?.movieId) api.getMovie(booking.movieId).then(setMovie).catch(() => {});
  }, [booking?.movieId]);

  async function pay(simulateOutcome) {
    if (busy) return; // ignore double clicks
    setBusy(true);
    setMessage(null);
    const key = keyStore.get(bookingId);
    try {
      await api.pay(bookingId, key, simulateOutcome);
      keyStore.clear(bookingId);
      activeBooking.clear();
      navigate(`/confirmation/${bookingId}`, { replace: true });
    } catch (err) {
      if (err.status === 0) {
        // Keep the key: clicking Pay again safely replays the same request.
        setMessage({ type: 'error', text: 'Network problem. Click Pay again — you will not be charged twice.' });
      } else {
        keyStore.clear(bookingId); // a definite answer: next attempt is a new payment
        if (err.code === 'PAYMENT_FAILED') setMessage({ type: 'error', text: err.message });
        else if (err.code === 'BOOKING_ALREADY_PAID') await load();
        else {
          setMessage({ type: 'error', text: err.message });
          await load();
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function release() {
    if (busy) return;
    setBusy(true);
    try {
      await api.release(bookingId);
      activeBooking.clear();
      navigate(`/movies/${booking.movieId}`, { replace: true });
    } catch (err) {
      setMessage({ type: 'error', text: err.message });
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (error) return <div className="card"><p className="alert alert-error">{error}</p><Link to="/">← Back to movies</Link></div>;
  if (!booking) return <p className="card">Loading booking…</p>;

  const held = booking.status === 'HELD';

  return (
    <div className="card narrow">
      <h1>Checkout</h1>
      {movie && <p className="muted">{movie.name} · {movie.venue}</p>}

      {held ? (
        <CountdownTimer expiresAt={booking.expiresAt} serverTime={booking.serverTime} onExpire={load} />
      ) : (
        <p className="alert alert-error" role="alert">
          {booking.status === 'EXPIRED'
            ? 'Your hold expired and the seats went back on sale. You were not charged.'
            : 'This hold was released.'}
        </p>
      )}

      <ul className="line-items">
        {booking.seatNumbers.map((n) => <li key={n}><span>Seat {n}</span></li>)}
      </ul>
      <div className="total">
        <span>Total payable</span>
        <strong>{formatMoney(booking.totalAmountInMinorUnits, booking.currency)}</strong>
      </div>
      <p className="muted small">Booking reference: {booking.id}</p>

      {message && <p className={`alert alert-${message.type}`} role="alert">{message.text}</p>}

      {held ? (
        <div className="actions">
          <button className="btn btn-primary" disabled={busy} onClick={() => pay('SUCCESS')}>
            {busy ? 'Processing…' : 'Pay now (simulated)'}
          </button>
          <button className="btn btn-secondary" disabled={busy} onClick={() => pay('FAIL')}>
            Simulate failed payment
          </button>
          <button className="btn btn-link" disabled={busy} onClick={release}>Release seats</button>
        </div>
      ) : (
        <Link className="btn btn-primary" to={`/movies/${booking.movieId}`}>Choose seats again</Link>
      )}
    </div>
  );
}
