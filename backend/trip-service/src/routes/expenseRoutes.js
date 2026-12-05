const express = require('express');
const shared = require('../controllers/expenseController');

// Shared expenses, mounted under /trips/:tripId by tripRoutes (which already requires a signed-in user).
// Who may do what (owner or member of a shared trip) is checked in the controller.
// mergeParams makes :tripId readable here.
const router = express.Router({ mergeParams: true });

router.get('/members', shared.listMembers);
router.post('/members', shared.addMember);
router.patch('/members/:memberId', shared.linkMember);
router.delete('/members/:memberId', shared.removeMember);

router.get('/expenses', shared.listExpenses);
router.post('/expenses', shared.createExpense);
router.get('/expenses/:expenseId', shared.getExpense);
router.put('/expenses/:expenseId', shared.updateExpense);
router.delete('/expenses/:expenseId', shared.deleteExpense);

router.get('/balances', shared.getBalances);

module.exports = router;
