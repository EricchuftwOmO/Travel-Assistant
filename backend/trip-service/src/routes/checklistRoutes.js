const express = require('express');
const checklist = require('../controllers/checklistController');

// The pre-trip checklist, mounted under /trips/:tripId/checklist by tripRoutes (which already requires a
// signed-in user). mergeParams makes :tripId readable here.
const router = express.Router({ mergeParams: true });

router.get('/', checklist.listItems);
router.post('/', checklist.addItems);
router.patch('/:itemId', checklist.updateItem);
router.delete('/:itemId', checklist.removeItem);

module.exports = router;
