import { useCallback, useEffect, useState } from 'react';
import { expensesApi, tripsApi } from '../api';
import { useAuth } from '../auth';
import ErrorMessage from './ErrorMessage';
import Modal from './Modal';

const NEW_PERSON = 'new';

// Owner only. Shares the whole trip with other accounts: they see it in their trips, can open its plan and
// can add and edit its shared expenses. Each account is one of the people on the trip, so it shows up in
// Shared expenses too; an account can also be given to someone already on the trip (added by name).
export default function ShareTripDialog({ trip, onClose, onChanged }) {
  const { user } = useAuth();
  const [members, setMembers] = useState(null);
  const [email, setEmail] = useState('');
  const [as, setAs] = useState(NEW_PERSON);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setMembers(await tripsApi.members(trip.id));
    } catch (err) {
      setError(err);
    }
  }, [trip.id]);

  useEffect(() => {
    load();
  }, [load]);

  // The owner (you) is listed first on their own; everyone else linked to an account has access.
  const shared = members?.filter((m) => m.userId != null && String(m.userId) !== String(trip.ownerId)) ?? [];
  const byName = members?.filter((m) => m.userId == null) ?? [];

  const share = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (as === NEW_PERSON) await expensesApi.addMember(trip.id, { email: email.trim() });
      else await expensesApi.linkMember(trip.id, as, email.trim());
      setEmail('');
      setAs(NEW_PERSON);
      onChanged();
      await load();
    } catch (err) {
      setError(err); // no account uses that email, it already has access, or the name is taken
    } finally {
      setBusy(false);
    }
  };

  const stopSharing = async (member) => {
    if (!window.confirm(`Stop sharing this trip with ${member.name}? They stay in Shared expenses by name.`)) return;
    setError(null);
    try {
      await expensesApi.linkMember(trip.id, member.id, null);
      onChanged();
      await load();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <Modal title="Share trip" onClose={onClose}>
      <p className="muted small">
        People you share <strong>{trip.title}</strong> with see it in their trips, can open its plan, and can add and edit
        its shared expenses. Only you can change the plan, the flights and the trip itself.
      </p>

      <form className="form" onSubmit={share}>
        <div className="field-row">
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
          {byName.length > 0 && (
            <label className="field">
              <span>In Shared expenses as</span>
              <select value={as} onChange={(event) => setAs(event.target.value)}>
                <option value={NEW_PERSON}>New person</option>
                {byName.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy || !email.trim()}>
            {busy ? 'Sharing…' : 'Share'}
          </button>
        </div>
      </form>
      <ErrorMessage error={error} />

      <section>
        <h3 className="share-heading">Who has access</h3>
        <ul className="plain-list">
          <li className="row-item">
            <span className="member-name">
              <span className="avatar" aria-hidden="true">{(user?.name || '?').slice(0, 1).toUpperCase()}</span>
              <span className="member-info">
                <span>
                  {user?.name} <span className="muted">(you)</span>
                </span>
                <span className="muted small">{user?.email}</span>
              </span>
            </span>
            <span className="muted small">Owner</span>
          </li>
          {shared.map((member) => (
            <li key={member.id} className="row-item">
              <span className="member-name">
                <span className="avatar" aria-hidden="true">{member.name.slice(0, 1).toUpperCase()}</span>
                <span className="member-info">
                  <span>{member.name}</span>
                  <span className="muted small">{member.email}</span>
                </span>
              </span>
              <button type="button" className="link-btn small" onClick={() => stopSharing(member)}>
                Stop sharing
              </button>
            </li>
          ))}
        </ul>
        {members === null && !error && <p className="muted small">Loading…</p>}
        {members !== null && shared.length === 0 && <p className="muted small">Not shared with anyone yet.</p>}
      </section>
    </Modal>
  );
}
