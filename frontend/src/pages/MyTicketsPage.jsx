import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatMoney, formatShowTime, posterStyle } from '../api/api.js';

const STATUS_TEXT = { CONFIRMED: 'Confirmed', HELD: 'Awaiting payment', EXPIRED: 'Expired', RELEASED: 'Cancelled' };
const FILTERS = ['ALL', 'CONFIRMED', 'HELD', 'EXPIRED', 'RELEASED'];

export default function MyTicketsPage() {
  const [bookings, setBookings] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('ALL');

  useEffect(() => {
    api.getMyBookings().then(setBookings).catch((err) => setError(err.message));
  }, []);

  if (error) return <p className="alert alert-error" role="alert">{error}</p>;
  if (!bookings) return <p className="muted">Loading your tickets…</p>;

  const visible = filter === 'ALL' ? bookings : bookings.filter((b) => b.status === filter);

  return (
    <section className="section-block">
      <div className="section-head">
        <h2>🎟 My Tickets</h2>
        <span className="muted small">{bookings.filter((b) => b.status === 'CONFIRMED').length} confirmed</span>
      </div>
      <div className="chips" role="group" aria-label="Filter tickets">
        {FILTERS.map((f) => (
          <button key={f} type="button" className={`chip ${f === filter ? 'chip-active' : ''}`} aria-pressed={f === filter} onClick={() => setFilter(f)}>
            {f === 'ALL' ? 'All' : STATUS_TEXT[f]}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="card empty">
          <p>No tickets here yet.</p>
          <Link to="/" className="btn btn-red">Browse movies</Link>
        </div>
      ) : (
        <div className="ticket-list">
          {visible.map((b) => (
            <article key={b.id} className={`ticket ticket-${b.status.toLowerCase()}`}>
              <div className="ticket-poster" style={posterStyle(b.movieId)} aria-hidden="true">🎬</div>
              <div className="ticket-body">
                <div className="ticket-top">
                  <h3>{b.movie?.name || 'Movie'}</h3>
                  <span className={`badge badge-${b.status.toLowerCase()}`}>{STATUS_TEXT[b.status]}</span>
                </div>
                {b.movie && <p className="muted small">{formatShowTime(b.movie.eventDate)} · {b.movie.venue}</p>}
                <p><strong>Seats:</strong> {b.seatNumbers.join(', ')} · <strong>{formatMoney(b.totalAmountInMinorUnits, b.currency)}</strong></p>
                <p className="muted small">Booking ref: <code>{b.id}</code></p>
                {b.payment && <p className="muted small">Payment ref: <code>{b.payment.transactionReference}</code></p>}
                <div className="ticket-actions">
                  {b.status === 'CONFIRMED' && <Link to={`/confirmation/${b.id}`} className="btn btn-dark btn-sm">View ticket</Link>}
                  {b.status === 'HELD' && <Link to={`/checkout/${b.id}`} className="btn btn-red btn-sm">Complete payment</Link>}
                  {(b.status === 'EXPIRED' || b.status === 'RELEASED') && b.movie && (
                    <Link to={`/movies/${b.movie.id}`} className="btn btn-dark btn-sm">Book again</Link>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
