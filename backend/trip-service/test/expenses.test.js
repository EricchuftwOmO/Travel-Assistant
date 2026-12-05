// Shared expenses: the money math (splitting, balances, settlements) and the request validators.
// Pure functions only, so no database is needed.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { toCents, splitEvenly, computeBalances, planOwnerMember } = require('../src/helpers/expenses');
const {
  validateExpense,
  validateMember,
  validateMemberLink,
  validateExpenseFilters,
} = require('../src/helpers/validators');

const members = [
  { id: 1, name: 'Alice' },
  { id: 2, name: 'Bob' },
  { id: 3, name: 'Carol' },
];

const expense = (paidBy, amount, shares, currency = 'USD') => ({
  currency,
  amount,
  paidBy: { memberId: paidBy },
  shares: shares.map(([memberId, share]) => ({ memberId, amount: share })),
});

// Runs a validator and returns its error details, or undefined when it passes.
const problems = (validate, body) => {
  try {
    validate({ body, query: body });
    return undefined;
  } catch (err) {
    assert.equal(err.status ?? err.statusCode, 400);
    return err.details;
  }
};

const validBody = { title: 'Dinner', amount: 90, spentOn: '2027-01-29', paidBy: 1 };

test('toCents avoids floating-point drift', () => {
  assert.equal(toCents(0.1 + 0.2), 30);
  assert.equal(toCents(19.99), 1999);
});

test('splitEvenly gives leftover cents to the first members and always adds up', () => {
  assert.deepEqual(splitEvenly(1000, [1, 2, 3]), [
    { memberId: 1, cents: 334 },
    { memberId: 2, cents: 333 },
    { memberId: 3, cents: 333 },
  ]);
  for (const total of [1, 2, 99, 100, 101, 12345]) {
    const parts = splitEvenly(total, [4, 5, 6, 7]);
    assert.equal(parts.reduce((sum, p) => sum + p.cents, 0), total);
  }
});

test('computeBalances: one payer, split three ways', () => {
  const [usd] = computeBalances(members, [expense(1, 90, [[1, 30], [2, 30], [3, 30]])]);
  assert.equal(usd.currency, 'USD');
  assert.equal(usd.total, 90);
  assert.deepEqual(usd.members.map((m) => m.net), [60, -30, -30]);
  assert.deepEqual(
    usd.settlements.map((s) => [s.fromName, s.toName, s.amount]),
    [['Bob', 'Alice', 30], ['Carol', 'Alice', 30]],
  );
});

test('computeBalances: debts net out and need at most members - 1 transfers', () => {
  const [usd] = computeBalances(members, [
    expense(1, 120, [[1, 40], [2, 40], [3, 40]]),
    expense(2, 30, [[1, 10], [2, 10], [3, 10]]),
    expense(3, 10.01, [[1, 3.34], [2, 3.34], [3, 3.33]]),
  ]);
  const net = Object.fromEntries(usd.members.map((m) => [m.name, m.net]));
  assert.deepEqual(net, { Alice: 66.66, Bob: -23.34, Carol: -43.32 });
  assert.ok(usd.settlements.length <= members.length - 1);
  // Paying the settlements brings everyone to zero.
  const after = new Map(usd.members.map((m) => [m.memberId, toCents(m.net)]));
  for (const s of usd.settlements) {
    after.set(s.fromMemberId, after.get(s.fromMemberId) + toCents(s.amount));
    after.set(s.toMemberId, after.get(s.toMemberId) - toCents(s.amount));
  }
  assert.ok([...after.values()].every((cents) => cents === 0));
});

test('computeBalances keeps currencies apart and sorts them', () => {
  const result = computeBalances(members, [
    expense(2, 3000, [[1, 1500], [2, 1500]], 'JPY'),
    expense(1, 20, [[1, 10], [3, 10]], 'USD'),
  ]);
  assert.deepEqual(result.map((c) => c.currency), ['JPY', 'USD']);
  assert.deepEqual(result[0].settlements.map((s) => [s.fromName, s.toName, s.amount]), [['Alice', 'Bob', 1500]]);
  assert.deepEqual(result[1].settlements.map((s) => [s.fromName, s.toName, s.amount]), [['Carol', 'Alice', 10]]);
});

test('computeBalances with no expenses returns no currencies', () => {
  assert.deepEqual(computeBalances(members, []), []);
});

test('validateExpense fills defaults and reads the three kinds of split', () => {
  const everyone = validateExpense({ body: validBody });
  assert.equal(everyone.currency, 'USD');
  assert.equal(everyone.category, 'other');
  assert.deepEqual(everyone.split, { kind: 'everyone' });

  assert.deepEqual(validateExpense({ body: { ...validBody, splitAmong: [1, 2] } }).split, {
    kind: 'even',
    memberIds: [1, 2],
  });

  const exact = validateExpense({ body: { ...validBody, amount: 10.5, shares: [{ memberId: 1, amount: 10.5 }, { memberId: 2, amount: 0 }] } });
  assert.equal(exact.split.kind, 'exact');
  assert.equal(exact.split.shares.length, 2);
});

test('validateExpense rejects bad money, dates, categories and splits', () => {
  const cases = [
    [{ ...validBody, amount: 0 }, /amount/],
    [{ ...validBody, amount: 1.234 }, /amount/],
    [{ ...validBody, amount: '90' }, /amount/],
    [{ ...validBody, currency: 'usd' }, /currency/],
    [{ ...validBody, category: 'fun' }, /category/],
    [{ ...validBody, spentOn: '2027-02-30' }, /spentOn/],
    [{ ...validBody, paidBy: 'Alice' }, /paidBy/],
    [{ ...validBody, title: '  ' }, /title/],
    [{ ...validBody, splitAmong: [] }, /splitAmong/],
    [{ ...validBody, splitAmong: [1, 1] }, /duplicates/],
    [{ ...validBody, splitAmong: [1], shares: [{ memberId: 1, amount: 90 }] }, /not both/],
    [{ ...validBody, shares: [{ memberId: 1, amount: 50 }, { memberId: 2, amount: 39.99 }] }, /add up/],
    [{ ...validBody, shares: [{ memberId: 1, amount: 45 }, { memberId: 1, amount: 45 }] }, /twice/],
  ];
  for (const [body, pattern] of cases) {
    const details = problems(validateExpense, body);
    assert.ok(details, `expected ${JSON.stringify(body)} to fail`);
    assert.ok(details.some((d) => pattern.test(d)), `${JSON.stringify(details)} should match ${pattern}`);
  }
});

test('validateMember and validateExpenseFilters', () => {
  assert.deepEqual(validateMember({ body: { name: '  Bob ' } }), { name: 'Bob', email: undefined });
  assert.ok(problems(validateMember, { name: 'x'.repeat(61) }));
  assert.ok(problems(validateMember, {}));
  assert.deepEqual(validateExpenseFilters({ query: { category: 'food' } }), { category: 'food' });
  assert.ok(problems(validateExpenseFilters, { category: 'fun' }));
});

test('validateMember: an email shares the trip, and is enough on its own', () => {
  assert.deepEqual(validateMember({ body: { email: ' Bob@Example.com ' } }), { name: undefined, email: 'bob@example.com' });
  assert.deepEqual(validateMember({ body: { name: 'Bobby', email: 'bob@example.com' } }), {
    name: 'Bobby',
    email: 'bob@example.com',
  });
  assert.ok(problems(validateMember, { email: 'not-an-email' }).some((d) => /email/.test(d)));
  assert.ok(problems(validateMember, { name: 'Bob', email: 42 }).some((d) => /email/.test(d)));
  assert.ok(problems(validateMember, { name: '', email: 'bob@example.com' }).some((d) => /name/.test(d)));
});

test('validateMemberLink: an email links the member, null unlinks, anything else is refused', () => {
  assert.deepEqual(validateMemberLink({ body: { email: 'CAROL@example.com' } }), { email: 'carol@example.com' });
  assert.deepEqual(validateMemberLink({ body: { email: null } }), { email: null });
  assert.ok(problems(validateMemberLink, {}).some((d) => /email is required/.test(d)));
  assert.ok(problems(validateMemberLink, { email: 'carol' }).some((d) => /valid email/.test(d)));
});

test('planOwnerMember: the owner is linked once, matched by name, or added', () => {
  const owner = { id: 7, name: 'Alice Chen', firstName: 'Alice', email: 'alice@example.com' };
  assert.deepEqual(planOwnerMember([{ id: 1, name: 'Bob', userId: 2 }, { id: 2, name: 'Alice Chen', userId: 7 }], owner), {
    action: 'none',
  });
  // Added by hand before, with no account: that person is the owner.
  assert.deepEqual(planOwnerMember([{ id: 3, name: 'alice chen', userId: null }], owner), { action: 'link', memberId: 3 });
  assert.deepEqual(planOwnerMember([{ id: 4, name: 'Bob', userId: null }], owner), { action: 'add', name: 'Alice Chen' });
  assert.deepEqual(planOwnerMember([], owner), { action: 'add', name: 'Alice Chen' });
  // Added by hand with the first name only; the full name wins when both are there.
  assert.deepEqual(planOwnerMember([{ id: 6, name: 'ALICE', userId: null }], owner), { action: 'link', memberId: 6 });
  assert.deepEqual(
    planOwnerMember([{ id: 6, name: 'Alice', userId: null }, { id: 8, name: 'Alice Chen', userId: null }], owner),
    { action: 'link', memberId: 8 }
  );
  // A first name taken by another account is not the owner.
  assert.deepEqual(planOwnerMember([{ id: 6, name: 'Alice', userId: 3 }], owner), { action: 'add', name: 'Alice Chen' });
  // Another account already has that name on the trip.
  assert.deepEqual(planOwnerMember([{ id: 5, name: 'Alice Chen', userId: 9 }], owner), {
    action: 'add',
    name: 'Alice Chen (owner)',
  });
});
