// Money math for shared expenses. Amounts are handled as whole cents so that splitting and
// adding never pick up floating-point errors; the API reads and writes dollars with 2 decimals.

const toCents = (amount) => Math.round(Number(amount) * 100);
const toAmount = (cents) => cents / 100;

// Splits totalCents equally between memberIds. Leftover cents go one each to the first members,
// so the shares always add up exactly: 10.00 between 3 people is 3.34, 3.33, 3.33.
const splitEvenly = (totalCents, memberIds) => {
  const base = Math.floor(totalCents / memberIds.length);
  const extra = totalCents - base * memberIds.length;
  return memberIds.map((memberId, i) => ({ memberId, cents: base + (i < extra ? 1 : 0) }));
};

// Who owes whom, per currency. members: [{ id, name }].
// expenses: [{ currency, amount, paidBy: { memberId }, shares: [{ memberId, amount }] }].
// For each member: paid (what they paid for), owed (their shares) and net = paid - owed.
// Settlements pay the largest debt to the largest credit until everyone is at zero, which needs at most
// (members - 1) transfers.
const computeBalances = (members, expenses) => {
  const byCurrency = new Map();
  const ledger = (currency) => {
    if (!byCurrency.has(currency)) {
      byCurrency.set(currency, {
        total: 0,
        rows: new Map(members.map((m) => [m.id, { paid: 0, owed: 0 }])),
      });
    }
    return byCurrency.get(currency);
  };

  for (const expense of expenses) {
    const book = ledger(expense.currency);
    const cents = toCents(expense.amount);
    book.total += cents;
    book.rows.get(expense.paidBy.memberId).paid += cents;
    for (const share of expense.shares) book.rows.get(share.memberId).owed += toCents(share.amount);
  }

  const names = new Map(members.map((m) => [m.id, m.name]));
  return [...byCurrency.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, book]) => {
      const rows = members.map((m) => {
        const { paid, owed } = book.rows.get(m.id);
        return { memberId: m.id, name: m.name, paid, owed, net: paid - owed };
      });

      const creditors = rows.filter((r) => r.net > 0).map((r) => ({ id: r.memberId, cents: r.net }));
      const debtors = rows.filter((r) => r.net < 0).map((r) => ({ id: r.memberId, cents: -r.net }));
      const biggestFirst = (a, b) => b.cents - a.cents || a.id - b.id;
      const settlements = [];
      while (creditors.length && debtors.length) {
        creditors.sort(biggestFirst);
        debtors.sort(biggestFirst);
        const [to, from] = [creditors[0], debtors[0]];
        const cents = Math.min(to.cents, from.cents);
        settlements.push({
          fromMemberId: from.id, fromName: names.get(from.id),
          toMemberId: to.id, toName: names.get(to.id),
          amount: toAmount(cents),
        });
        to.cents -= cents;
        from.cents -= cents;
        if (!to.cents) creditors.shift();
        if (!from.cents) debtors.shift();
      }

      return {
        currency,
        total: toAmount(book.total),
        members: rows.map((r) => ({ ...r, paid: toAmount(r.paid), owed: toAmount(r.owed), net: toAmount(r.net) })),
        settlements,
      };
    });
};

module.exports = { toCents, toAmount, splitEvenly, computeBalances };
