const express = require('express');
const trips = require('../controllers/tripController');
const tripFlights = require('../controllers/tripFlightController');
const { listDaysForTrips } = require('../controllers/itineraryController');
const requireAuth = require('../middleware/requireAuth');
const itineraryRoutes = require('./itineraryRoutes');
const expenseRoutes = require('./expenseRoutes');
const checklistRoutes = require('./checklistRoutes');

const router = express.Router();

router.use(requireAuth);

router.post('/', trips.createTrip);
router.get('/', trips.listTrips);
// Batch reads for the gateway's DataLoader. They come before /:tripId so "flights" is not read as an id.
router.get('/flights', tripFlights.listFlightsForTrips);
router.get('/itineraries', listDaysForTrips);
router.get('/:tripId', trips.getTrip);
router.put('/:tripId', trips.updateTrip);
router.delete('/:tripId', trips.deleteTrip);

router.get('/:tripId/flights', tripFlights.listFlights);
router.post('/:tripId/flights', tripFlights.addFlight);
router.delete('/:tripId/flights/:tripFlightId', tripFlights.removeFlight);

router.use('/:tripId/itineraries', itineraryRoutes);
router.use('/:tripId/checklist', checklistRoutes);
router.use('/:tripId', expenseRoutes);

module.exports = router;
