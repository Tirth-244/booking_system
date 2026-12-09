import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatShowTime, posterStyle } from '../api/api.js';

export default function DashboardPage() {
  const [movies, setMovies] = useState(null);
  const [error, setError] = useState('');
  const [genre, setGenre] = useState('All');
  const [query, setQuery] = useState('');

  useEffect(() => {
    api.getMovies().then(setMovies).catch((err) => setError(err.message));
  }, []);

  const genres = useMemo(() => ['All', ...new Set((movies || []).map((m) => m.genre).filter(Boolean))], [movies]);
  const visible = (movies || []).filter(
    (m) => (genre === 'All' || m.genre === genre) && m.name.toLowerCase().includes(query.trim().toLowerCase())
  );
  const featured = movies?.[0];

  if (error) return <p className="alert alert-error" role="alert">{error}</p>;
  if (!movies) return <p className="muted">Loading movies…</p>;

  return (
    <div>
      {featured && (
        <section className="hero" style={posterStyle(featured._id)}>
          <div className="hero-overlay">
            <p className="hero-meta">
              {featured.durationMinutes && <>Duration: {featured.durationMinutes} min · </>}
              {featured.rating && <span className="star">★ {featured.rating}</span>} · {featured.genre} · {featured.language}
            </p>
            <h1 className="hero-title">{featured.name}</h1>
            <p className="hero-desc">{featured.description}</p>
            <p className="hero-meta">{formatShowTime(featured.eventDate)} · {featured.venue}</p>
            <div className="hero-actions">
              <Link to={`/movies/${featured._id}`} className="btn btn-red">🎟 Book seats</Link>
              <Link to="/tickets" className="btn btn-dark">My tickets</Link>
            </div>
          </div>
        </section>
      )}

      <section className="section-block">
        <div className="section-head">
          <h2>🎬 Now Showing</h2>
          <input
            className="search"
            type="search"
            placeholder="Search movies…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search movies"
          />
        </div>
        <div className="chips" role="group" aria-label="Filter by genre">
          {genres.map((g) => (
            <button key={g} type="button" className={`chip ${g === genre ? 'chip-active' : ''}`} aria-pressed={g === genre} onClick={() => setGenre(g)}>
              {g}
            </button>
          ))}
        </div>

        {visible.length === 0 ? (
          <p className="muted">No movies match your filter.</p>
        ) : (
          <div className="poster-grid">
            {visible.map((m) => (
              <Link key={m._id} to={`/movies/${m._id}`} className="poster-card">
                <div className="poster" style={posterStyle(m._id)}>
                  <span className="poster-title">{m.name}</span>
                  <span className="poster-cta">Select seats →</span>
                </div>
                <div className="poster-info">
                  <strong>{m.name}</strong>
                  <div className="poster-sub">
                    <span>{m.language} · {m.genre}</span>
                    {m.rating && <span className="star">★ {m.rating}</span>}
                  </div>
                  <span className="poster-time">{formatShowTime(m.eventDate)}</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
