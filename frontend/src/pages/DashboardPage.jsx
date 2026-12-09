import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, auth } from '../api/api.js';

const formatShowTime = (d) => new Date(d).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export default function DashboardPage() {
  const [movies, setMovies] = useState(null);
  const [error, setError] = useState('');
  const user = auth.user();

  useEffect(() => {
    api.getMovies().then(setMovies).catch((err) => setError(err.message));
  }, []);

  return (
    <div>
      <h1>Hi {user?.name?.split(' ')[0] || 'there'} 👋</h1>
      <p className="muted">Pick a movie to choose your seats.</p>
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {!movies && !error && <p className="card">Loading movies…</p>}
      {movies && movies.length === 0 && <p className="card">No movies are showing right now.</p>}
      <div className="movie-grid">
        {movies?.map((m) => (
          <Link key={m._id} to={`/movies/${m._id}`} className="card movie-card">
            <div className="poster" aria-hidden="true">🎬</div>
            <h2>{m.name}</h2>
            <p className="muted small">{[m.genre, m.language, m.durationMinutes && `${m.durationMinutes} min`].filter(Boolean).join(' · ')}</p>
            <p className="small">{m.description}</p>
            <p className="small"><strong>{formatShowTime(m.eventDate)}</strong> · {m.venue}</p>
            <span className="btn btn-primary">Select seats</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
