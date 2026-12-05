import { useCallback, useEffect, useState } from 'react';
import { expensesApi } from '../api';
import { useAuth } from '../auth';
import { formatAmount, formatDate } from '../format';
import ErrorMessage from './ErrorMessage';
import Modal from './Modal';

const CATEGORIES = {
  food: ['🍜', 'Food'],
  transport: ['🚆', 'Transport'],
  lodging: ['🏨', 'Lodging'],
  activity: ['🎟️', 'Activity'],
  shopping: ['🛍️', 'Shopping'],
  other: ['🧾', 'Other'],
};
const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'TWD', 'KRW', 'CNY', 'HKD', 'SGD', 'THB', 'CAD', 'AUD'];

// Money is compared in whole cents, like the Trip Service does.
const toCents = (value) => Math.round(Number(value) * 100);

// Equal split with the leftover cents going to the first people (the same rule as the Trip Service).
const evenSplit = (cents, ids) => {
  if (!ids.length) return {};
  const base = Math.floor(cents / ids.length);
  const extra = cents - base * ids.length;
  return Object.fromEntries(ids.map((id, i) => [id, base + (i < extra ? 1 : 0)]));
};

const signed = (amount, currency) =>
  amount > 0 ? `+${formatAmount(amount, currency)}` : amount < 0 ? `−${formatAmount(-amount, currency)}` : formatAmount(0, currency);

// The "Expenses" tab of a trip: who is on the trip, what was paid, and who owes whom.
export default function ExpensesTab({ trip }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [category, setCategory] = useState('');
  const [editing, setEditing] = useState(null); // null, 'new', or the expense being changed

  const load = useCallback(async () => {
    try {
      setData(await expensesApi.load(trip.id));
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [trip.id]);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) return error ? <ErrorMessage error={error} /> : <p className="muted">Loading expenses…</p>;

  const { members, expenses, balances } = data;
  const shown = category ? expenses.filter((expense) => expense.category === category) : expenses;
  const usedCategories = Object.keys(CATEGORIES).filter((c) => expenses.some((expense) => expense.category === c));

  return (
    <div className="expenses-layout">
      <div className="expenses-main">
        <BalancesCard balances={balances} />

        <section className="card">
          <div className="card-header">
            <h2 className="section-title">
              Expenses <span className="count">{expenses.length}</span>
            </h2>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!members.length}
              title={members.length ? undefined : 'Add the people on this trip first'}
              onClick={() => setEditing('new')}
            >
              + Add expense
            </button>
          </div>
          <ErrorMessage error={error} />

          {usedCategories.length > 1 && (
            <div className="segmented expense-filter" role="tablist">
              <button type="button" role="tab" aria-selected={!category} onClick={() => setCategory('')}>
                All
              </button>
              {usedCategories.map((c) => (
                <button key={c} type="button" role="tab" aria-selected={category === c} onClick={() => setCategory(c)}>
                  {CATEGORIES[c][0]} {CATEGORIES[c][1]}
                </button>
              ))}
            </div>
          )}

          {!members.length ? (
            <div className="empty">Add the people on this trip (on the right), then record who paid for what.</div>
          ) : shown.length === 0 ? (
            <div className="empty">No expenses yet. Add the first one, like a hotel or a dinner.</div>
          ) : (
            <ul className="expense-list">
              {shown.map((expense) => (
                <li key={expense.id}>
                  <button type="button" className="expense-row" onClick={() => setEditing(expense)}>
                    <span className="expense-icon" aria-hidden="true">{CATEGORIES[expense.category][0]}</span>
                    <span className="expense-info">
                      <strong>{expense.title}</strong>
                      <span className="muted small">
                        {expense.paidBy.name} paid · {formatDate(expense.spentOn, { year: false })} · split between{' '}
                        {expense.shares.length === members.length ? 'everyone' : expense.shares.map((s) => s.name).join(', ')}
                      </span>
                    </span>
                    <span className="expense-amount">{formatAmount(expense.amount, expense.currency)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <MembersCard trip={trip} members={members} onChanged={load} />

      {editing && (
        <ExpenseDialog
          trip={trip}
          members={members}
          expense={editing === 'new' ? null : editing}
          defaultCurrency={expenses.at(-1)?.currency || 'USD'}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function BalancesCard({ balances }) {
  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2>Who owes whom</h2>
          <p className="muted small">The fewest payments that settle everything. Each currency is settled on its own.</p>
        </div>
      </div>
      {balances.length === 0 ? (
        <p className="muted">Nothing to settle yet.</p>
      ) : (
        balances.map((book) => (
          <div key={book.currency} className="currency-block">
            <div className="currency-head">
              <span className="badge">{book.currency}</span>
              <span className="muted small">Total spent {formatAmount(book.total, book.currency)}</span>
            </div>
            {book.settlements.length === 0 ? (
              <p className="settled">✓ Everyone is settled up</p>
            ) : (
              <ul className="settlement-list">
                {book.settlements.map((s) => (
                  <li key={`${s.fromMemberId}-${s.toMemberId}`} className="settlement">
                    <strong>{s.fromName}</strong>
                    <span className="muted">pays</span>
                    <strong>{s.toName}</strong>
                    <span className="settlement-amount">{formatAmount(s.amount, book.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
            <table className="balance-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Paid</th>
                  <th>Share</th>
                  <th>Balance</th>
                </tr>
              </thead>
              <tbody>
                {book.members.map((m) => (
                  <tr key={m.memberId}>
                    <td>{m.name}</td>
                    <td>{formatAmount(m.paid, book.currency)}</td>
                    <td>{formatAmount(m.owed, book.currency)}</td>
                    <td className={m.net > 0 ? 'positive' : m.net < 0 ? 'negative' : 'muted'}>{signed(m.net, book.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
    </section>
  );
}

// The people who share the costs. The owner adds them, by name or by the email of their account; an
// account sees the trip in its own list and can record expenses too. Others see the list only.
function MembersCard({ trip, members, onChanged }) {
  const { user } = useAuth();
  const isOwner = trip.role === 'owner';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [sharing, setSharing] = useState(null); // the member whose account is being entered
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const add = async (event) => {
    event.preventDefault();
    if (!name.trim() && !email.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await expensesApi.addMember(trip.id, { name: name.trim(), email: email.trim() });
      setName('');
      setEmail('');
      onChanged();
    } catch (err) {
      setError(err); // e.g. no account uses that email, or the name is taken
    } finally {
      setBusy(false);
    }
  };

  const remove = async (member) => {
    if (!window.confirm(`Remove ${member.name} from this trip?`)) return;
    setError(null);
    try {
      await expensesApi.removeMember(trip.id, member.id);
      onChanged();
    } catch (err) {
      setError(err); // e.g. they paid for or share an expense
    }
  };

  const stopSharing = async (member) => {
    if (!window.confirm(`Stop sharing this trip with ${member.name}? They stay on the trip by name.`)) return;
    setError(null);
    try {
      await expensesApi.linkMember(trip.id, member.id, null);
      onChanged();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <section className="card">
      <h2 className="section-title">
        People <span className="count">{members.length}</span>
      </h2>
      <p className="muted small">
        {isOwner
          ? 'Everyone who shares the costs, you included. Add the email of their account to share the trip, so they can add expenses too.'
          : "Shared with you by the trip's owner. Only they can add or remove people."}
      </p>
      <ErrorMessage error={error} />
      {members.length > 0 && (
        <ul className="plain-list member-list">
          {members.map((member) => {
            const isYou = member.userId != null && String(member.userId) === String(user?.id);
            return (
              <li key={member.id} className="row-item">
                <span className="member-name">
                  <span className="avatar" aria-hidden="true">{member.name.slice(0, 1).toUpperCase()}</span>
                  <span className="member-info">
                    <span>
                      {member.name}
                      {isYou && <span className="muted"> (you)</span>}
                    </span>
                    {member.email && <span className="muted small">Shared · {member.email}</span>}
                  </span>
                </span>
                {isOwner && (
                  <span className="member-actions">
                    {member.email ? (
                      <button type="button" className="link-btn small" onClick={() => stopSharing(member)}>
                        Stop sharing
                      </button>
                    ) : (
                      <button type="button" className="link-btn small" onClick={() => setSharing(member)}>
                        Share
                      </button>
                    )}
                    <button type="button" className="icon-btn danger" aria-label={`Remove ${member.name}`} onClick={() => remove(member)}>
                      ✕
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {isOwner && (
        <form className="member-add" onSubmit={add}>
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            placeholder="Name"
            maxLength={60}
            aria-label="Name"
          />
          <input
            type="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setError(null);
            }}
            placeholder="Email (optional)"
            maxLength={254}
            aria-label="Email of their account (optional, shares the trip)"
          />
          <button type="submit" className="btn btn-ghost" disabled={busy || (!name.trim() && !email.trim())}>
            Add
          </button>
        </form>
      )}

      {sharing && (
        <ShareDialog
          trip={trip}
          member={sharing}
          onClose={() => setSharing(null)}
          onShared={() => {
            setSharing(null);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

// Links a person on the trip to the account that uses an email: the trip then shows up in their list.
function ShareDialog({ trip, member, onClose, onShared }) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const share = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await expensesApi.linkMember(trip.id, member.id, email.trim());
      onShared();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Modal title={`Share with ${member.name}`} onClose={onClose}>
      <form className="form" onSubmit={share}>
        <p className="muted small">
          {member.name} will see <strong>{trip.title}</strong> in their trips and can add and edit its expenses. Only you can
          change the plan, the flights and the people.
        </p>
        <label className="field">
          <span>Email of their account</span>
          <input
            type="email"
            required
            data-autofocus
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setError(null);
            }}
            maxLength={254}
            placeholder="name@example.com"
          />
        </label>
        <ErrorMessage error={error} />
        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !email.trim()}>
            {busy ? 'Sharing…' : 'Share trip'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// Today when it falls inside the trip, otherwise the trip's first day.
const defaultDate = (trip) => {
  const today = new Date().toISOString().slice(0, 10);
  return today >= trip.startDate && today <= trip.endDate ? today : trip.startDate;
};

// How an existing expense was split, to open the dialog on the same mode.
const readSplit = (expense, members) => {
  const allIds = members.map((m) => m.id);
  if (!expense) return { mode: 'everyone', selected: allIds, exact: {} };
  const ids = expense.shares.map((s) => s.memberId);
  const cents = expense.shares.map((s) => toCents(s.amount));
  const exact = Object.fromEntries(expense.shares.map((s) => [s.memberId, String(s.amount)]));
  const even = Math.max(...cents) - Math.min(...cents) <= 1;
  if (even && ids.length === members.length) return { mode: 'everyone', selected: ids, exact };
  return { mode: even ? 'some' : 'exact', selected: ids, exact };
};

const SPLIT_MODES = [
  ['everyone', 'Everyone equally'],
  ['some', 'Some people equally'],
  ['exact', 'Exact amounts'],
];

function ExpenseDialog({ trip, members, expense, defaultCurrency, onClose, onSaved }) {
  const { user } = useAuth();
  // A new expense is paid by you when you are on the trip through your account, otherwise by the first person.
  const you = members.find((m) => m.userId != null && String(m.userId) === String(user?.id));
  const [form, setForm] = useState(() => ({
    title: expense?.title ?? '',
    amount: expense ? String(expense.amount) : '',
    currency: expense?.currency ?? defaultCurrency,
    category: expense?.category ?? 'food',
    spentOn: expense?.spentOn?.slice(0, 10) ?? defaultDate(trip),
    paidBy: expense?.paidBy.memberId ?? (you ?? members[0]).id,
  }));
  const [split, setSplit] = useState(() => readSplit(expense, members));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));
  const setMode = (mode) => setSplit((current) => ({ ...current, mode }));
  const toggle = (id) =>
    setSplit((current) => ({
      ...current,
      selected: current.selected.includes(id) ? current.selected.filter((x) => x !== id) : [...current.selected, id],
    }));
  const setExact = (id, value) => setSplit((current) => ({ ...current, exact: { ...current.exact, [id]: value } }));

  const amountCents = toCents(form.amount) || 0;
  const currencies = CURRENCIES.includes(form.currency) ? CURRENCIES : [form.currency, ...CURRENCIES];
  // Selected people in the trip's order, so the preview matches what the service stores.
  const selected = members.map((m) => m.id).filter((id) => split.selected.includes(id));
  const preview =
    split.mode === 'everyone' ? evenSplit(amountCents, members.map((m) => m.id)) : split.mode === 'some' ? evenSplit(amountCents, selected) : {};
  const exactCents = members.reduce((sum, m) => sum + (toCents(split.exact[m.id]) || 0), 0);
  const remaining = amountCents - exactCents;

  const problem =
    !form.title.trim() ? 'Give the expense a name.'
    : amountCents <= 0 ? 'Enter an amount above 0.'
    : split.mode === 'some' && !selected.length ? 'Pick at least one person to split with.'
    : split.mode === 'exact' && remaining !== 0
      ? `The amounts must add up to ${formatAmount(amountCents / 100, form.currency)} (${remaining > 0 ? `${formatAmount(remaining / 100, form.currency)} left` : `${formatAmount(-remaining / 100, form.currency)} too much`}).`
    : null;

  const save = async (event) => {
    event.preventDefault();
    if (problem) return;
    const input = {
      title: form.title.trim(),
      amount: amountCents / 100,
      currency: form.currency,
      category: form.category,
      spentOn: form.spentOn,
      paidBy: form.paidBy,
    };
    if (split.mode === 'some') input.splitAmong = selected;
    if (split.mode === 'exact') {
      input.shares = members
        .filter((m) => toCents(split.exact[m.id]) > 0)
        .map((m) => ({ memberId: m.id, amount: toCents(split.exact[m.id]) / 100 }));
    }
    setBusy(true);
    setError(null);
    try {
      if (expense) await expensesApi.update(trip.id, expense.id, input);
      else await expensesApi.add(trip.id, input);
      onSaved();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete "${expense.title}"?`)) return;
    try {
      await expensesApi.remove(trip.id, expense.id);
      onSaved();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <Modal title={expense ? 'Edit expense' : 'Add an expense'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <ErrorMessage error={error} />
        <label className="field">
          <span>What for</span>
          <input value={form.title} onChange={set('title')} placeholder="Dinner in Shinjuku" maxLength={120} data-autofocus />
        </label>
        <div className="field-row">
          <label className="field">
            <span>Amount</span>
            <input type="number" inputMode="decimal" min="0.01" step="0.01" value={form.amount} onChange={set('amount')} placeholder="0.00" />
          </label>
          <label className="field field-narrow">
            <span>Currency</span>
            <select value={form.currency} onChange={set('currency')}>
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="field-row">
          <label className="field">
            <span>Category</span>
            <select value={form.category} onChange={set('category')}>
              {Object.entries(CATEGORIES).map(([value, [icon, label]]) => (
                <option key={value} value={value}>
                  {icon} {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Date</span>
            <input type="date" value={form.spentOn} onChange={set('spentOn')} required />
          </label>
        </div>
        <label className="field">
          <span>Paid by</span>
          <select value={form.paidBy} onChange={set('paidBy')}>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>

        <div className="field">
          <span>Split</span>
          <div className="segmented" role="tablist">
            {SPLIT_MODES.map(([mode, label]) => (
              <button key={mode} type="button" role="tab" aria-selected={split.mode === mode} onClick={() => setMode(mode)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <ul className="split-list">
          {members.map((m) => (
            <li key={m.id} className="split-row">
              {split.mode === 'some' ? (
                <label className="split-name">
                  <input type="checkbox" checked={split.selected.includes(m.id)} onChange={() => toggle(m.id)} />
                  {m.name}
                </label>
              ) : (
                <span className="split-name">{m.name}</span>
              )}
              {split.mode === 'exact' ? (
                <input
                  className="share-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={split.exact[m.id] ?? ''}
                  onChange={(event) => setExact(m.id, event.target.value)}
                  placeholder="0.00"
                  aria-label={`${m.name}'s share`}
                />
              ) : (
                <span className="muted split-share">{m.id in preview ? formatAmount(preview[m.id] / 100, form.currency) : '—'}</span>
              )}
            </li>
          ))}
        </ul>
        {problem && form.title && amountCents > 0 && <p className="hint small">{problem}</p>}

        <div className="modal-footer">
          {expense && (
            <button type="button" className="btn btn-danger push-left" onClick={remove}>
              Delete
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || Boolean(problem)}>
            {busy ? 'Saving…' : expense ? 'Save changes' : 'Add expense'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// The Overview tab's summary: what is left to settle, and a way into the Expenses tab.
export function ExpensesSummaryCard({ trip, onOpen }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    expensesApi.load(trip.id).then(setData).catch(setError);
  }, [trip.id]);

  const settlements = data?.balances.flatMap((book) => book.settlements.map((s) => ({ ...s, currency: book.currency }))) ?? [];

  return (
    <section className="card">
      <div className="card-header">
        <h2>Shared expenses</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onOpen}>
          {data && !data.members.length ? 'Set up' : 'Open'}
        </button>
      </div>
      <ErrorMessage error={error} />
      {!data ? (
        !error && <p className="muted">Loading…</p>
      ) : !data.members.length ? (
        <p className="muted">Add the people on this trip, record who paid for what, and see who owes whom.</p>
      ) : (
        <>
          <p className="muted small">
            {data.members.length} {data.members.length === 1 ? 'person' : 'people'} · {data.expenses.length}{' '}
            {data.expenses.length === 1 ? 'expense' : 'expenses'}
            {data.balances.map((book) => ` · ${formatAmount(book.total, book.currency)}`).join('')}
          </p>
          {data.expenses.length > 0 &&
            (settlements.length === 0 ? (
              <p className="settled">✓ Everyone is settled up</p>
            ) : (
              <ul className="settlement-list">
                {settlements.slice(0, 3).map((s) => (
                  <li key={`${s.currency}-${s.fromMemberId}-${s.toMemberId}`} className="settlement">
                    <strong>{s.fromName}</strong>
                    <span className="muted">pays</span>
                    <strong>{s.toName}</strong>
                    <span className="settlement-amount">{formatAmount(s.amount, s.currency)}</span>
                  </li>
                ))}
                {settlements.length > 3 && <li className="muted small">and {settlements.length - 3} more</li>}
              </ul>
            ))}
        </>
      )}
    </section>
  );
}
