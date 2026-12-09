const bookingService = require('../services/bookingService');

async function listMovies(_req, res) {
  const movies = await bookingService.listMovies();
  res.json({ success: true, data: movies });
}

async function getMovie(req, res) {
  const movie = await bookingService.getMovie(req.params.movieId);
  res.json({ success: true, data: movie });
}

async function getSeats(req, res) {
  const seats = await bookingService.getSeats(req.params.movieId);
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { serverTime: new Date(), seats } });
}

module.exports = { listMovies, getMovie, getSeats };
