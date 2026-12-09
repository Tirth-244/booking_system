// Seeds 4 movie shows (96 seats each) and one demo customer.
// DESTRUCTIVE: wipes users/movies/seats/bookings/payments in the configured DB.
// Usage: npm run seed
const config = require('../src/config/env');
const { connectDB, disconnectDB } = require('../src/config/db');
const User = require('../src/models/User');
const Movie = require('../src/models/Movie');
const Seat = require('../src/models/Seat');
const Booking = require('../src/models/Booking');
const Payment = require('../src/models/Payment');
const { hashPassword } = require('../src/services/authService');

// Demo login for local testing only (not a real account).
const DEMO_USER = { name: 'Demo Customer', email: 'demo@example.com', password: 'Demo@1234' };

const SECTIONS = [
  { name: 'Recliner', rows: ['A', 'B'], priceInMinorUnits: 50000 }, // ₹500.00
  { name: 'Premium', rows: ['C', 'D', 'E'], priceInMinorUnits: 30000 }, // ₹300.00
  { name: 'Standard', rows: ['F', 'G', 'H'], priceInMinorUnits: 18000 }, // ₹180.00
];
const SEATS_PER_ROW = 12;

const MOVIES = [
  { name: 'The Last Orbit', rating: 8.4, genre: 'Sci-Fi', language: 'English', durationMinutes: 142,
    description: 'A stranded crew races to return home before their station falls apart.',
    venue: 'Galaxy Cinemas, Screen 1', eventDate: '2027-01-15T18:30:00+05:30' },
  { name: 'Monsoon Melodies', rating: 7.6, genre: 'Musical Drama', language: 'Hindi', durationMinutes: 155,
    description: 'Two rival street musicians find harmony during one rainy season in Mumbai.',
    venue: 'Galaxy Cinemas, Screen 2', eventDate: '2027-01-15T20:00:00+05:30' },
  { name: 'Shadow Protocol', rating: 7.9, genre: 'Action Thriller', language: 'English', durationMinutes: 128,
    description: 'A retired agent is pulled back for one final, impossible extraction.',
    venue: 'Galaxy Cinemas, Screen 3', eventDate: '2027-01-16T21:15:00+05:30' },
  { name: 'Little Lanterns', rating: 8.1, genre: 'Animation', language: 'Tamil', durationMinutes: 98,
    description: 'A family adventure about a village that lights the way for lost travellers.',
    venue: 'Galaxy Cinemas, Screen 1', eventDate: '2027-01-17T11:00:00+05:30' },
];

function seatsFor(movieId) {
  const seats = [];
  for (const section of SECTIONS) {
    for (const row of section.rows) {
      for (let number = 1; number <= SEATS_PER_ROW; number += 1) {
        seats.push({ movieId, seatNumber: `${row}${number}`, section: section.name, row, number,
          priceInMinorUnits: section.priceInMinorUnits });
      }
    }
  }
  return seats;
}

async function seedDatabase() {
  await Promise.all([User.deleteMany({}), Movie.deleteMany({}), Seat.deleteMany({}),
    Booking.deleteMany({}), Payment.deleteMany({})]);

  const movies = await Movie.insertMany(MOVIES.map((m) => ({ ...m, eventDate: new Date(m.eventDate) })));
  const seats = movies.flatMap((m) => seatsFor(m._id));
  await Seat.insertMany(seats);
  await User.create({ name: DEMO_USER.name, email: DEMO_USER.email, passwordHash: await hashPassword(DEMO_USER.password) });

  return { movie: movies[0], movies, seatCount: seats.length };
}

module.exports = { seedDatabase, DEMO_USER };

if (require.main === module) {
  (async () => {
    if (config.nodeEnv === 'production') {
      console.error('Refusing to run the destructive seed script with NODE_ENV=production');
      process.exit(1);
    }
    try {
      await connectDB();
      const { movies, seatCount } = await seedDatabase();
      console.log(`Seeded ${movies.length} movies (${seatCount} seats) and demo user ${DEMO_USER.email}`);
    } catch (err) {
      console.error('Seed failed:', err.message);
      process.exitCode = 1;
    } finally {
      await disconnectDB();
    }
  })();
}
