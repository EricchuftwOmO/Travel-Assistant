const express = require('express');
const shared = require('../controllers/expenseController');

// Shared expenses, mounted under /trips/:tripId by tripRoutes (which already requires a signed-in user).
// mergeParams makes :tripId readable here.
const router = express.Router({ mergeParams: true });

router.get('/members', shared.listMembers);
router.post('/members', shared.addMember);
router.delete('/members/:memberId', shared.removeMember);

router.get('/expenses', shared.listExpenses);
router.post('/expenses', shared.createExpense);
router.get('/expenses/:expenseId', shared.getExpense);
router.put('/expenses/:expenseId', shared.updateExpense);
router.delete('/expenses/:expenseId', shared.deleteExpense);

router.get('/balances', shared.getBalances);

module.exports = router;
