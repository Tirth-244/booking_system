const express = require('express');
const controller = require('../controllers/movieController');
const { objectIdParam } = require('../middleware/validate');

const router = express.Router();

router.get('/', controller.listMovies);
router.get('/:movieId', objectIdParam('movieId'), controller.getMovie);
router.get('/:movieId/seats', objectIdParam('movieId'), controller.getSeats);

module.exports = router;
