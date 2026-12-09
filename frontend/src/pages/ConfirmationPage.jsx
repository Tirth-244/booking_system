import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { api, formatMoney } from '../api/api.js';

export default function ConfirmationPage() {
  const { bookingId } = useParams();
  const [booking, setBooking] = useState(null);
  const [movie, setMovie] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .getBooking(bookingId)
      .then((b) => {
        setBooking(b);
        return api.getMovie(b.movieId).then(setMovie);
      })
      .catch((err) => setError(err.status === 403 || err.status === 404 ? 'Booking not found for your account.' : err.message));
  }, [bookingId]);

  if (error) return <div className="card"><p className="alert alert-error">{error}</p><Link to="/">← Back to movies</Link></div>;
  if (!booking) return <p className="card">Loading confirmation…</p>;
  if (booking.status !== 'CONFIRMED') return <Navigate to={`/checkout/${bookingId}`} replace />;

  return (
    <div className="card narrow">
      <p className="alert alert-success">✅ Payment successful — your seats are booked!</p>
      <h1>Booking confirmed</h1>
      {movie && (
        <p className="muted">
          {movie.name} · {movie.venue} ·{' '}
          {new Date(movie.eventDate).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
        </p>
      )}
      <dl className="details">
        <dt>Booking reference</dt><dd><code>{booking.id}</code></dd>
        <dt>Seats</dt><dd>{booking.seatNumbers.join(', ')}</dd>
        <dt>Total paid</dt><dd>{formatMoney(booking.totalAmountInMinorUnits, booking.currency)}</dd>
        <dt>Payment reference</dt><dd><code>{booking.payment?.transactionReference}</code></dd>
        <dt>Confirmed at</dt><dd>{new Date(booking.confirmedAt).toLocaleString('en-IN')}</dd>
      </dl>
      <Link className="btn btn-primary" to="/">Browse more movies</Link>
    </div>
  );
}
