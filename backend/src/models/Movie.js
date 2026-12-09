const mongoose = require('mongoose');

// A movie screening (one show time in one screen). Each has its own seats.
const movieSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, default: '', maxlength: 2000 },
    genre: { type: String, default: '', maxlength: 60 },
    language: { type: String, default: '', maxlength: 40 },
    rating: { type: Number, min: 0, max: 10, default: null },
    durationMinutes: { type: Number, min: 1, default: null },
    venue: { type: String, required: true, trim: true, maxlength: 200 }, // theatre + screen
    eventDate: { type: Date, required: true }, // show time
    currency: { type: String, default: 'INR', match: /^[A-Z]{3}$/ },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Movie', movieSchema);
