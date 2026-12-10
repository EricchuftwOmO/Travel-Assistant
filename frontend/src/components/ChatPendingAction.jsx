import { useState } from 'react';
import { notifyTripChanged, tripsApi } from '../api';
import { formatDateTime, formatLocalTime, formatMoney } from '../format';

// A change the assistant proposed with its add_flight_to_trip tool. Nothing has been changed yet:
// the flight is added only when the user confirms here (human in the loop). Cancel changes nothing.
const times = (flight) =>
  flight.departLocal && flight.arriveLocal
    ? `${formatLocalTime(flight.departLocal)} → ${formatLocalTime(flight.arriveLocal)}`
    : `${formatDateTime(flight.departAt)} → ${formatDateTime(flight.arriveAt)}`;

export default function ChatPendingAction({ action }) {
  const [state, setState] = useState('pending'); // pending | adding | added | cancelled
  const [error, setError] = useState(null);

  if (!action || action.type !== 'add_flight_to_trip') return null;
  const { flight, tripTitle } = action;

  const confirm = async () => {
    setState('adding');
    setError(null);
    try {
      await tripsApi.attachFlight(action.tripId, flight.id);
      setState('added');
      notifyTripChanged(action.tripId);
    } catch (err) {
      // Confirming twice (or adding it from a flight card first) is not an error for the user.
      if (err.status === 409) return setState('added');
      setError(err.message || 'The flight could not be added.');
      setState('pending');
    }
    return undefined;
  };

  return (
    <div className={`chat-action chat-action-${state}`} role="group" aria-label="Proposed change">
      <div className="chat-action-title">
        {state === 'added' ? '✓ Added to your trip' : state === 'cancelled' ? 'Cancelled' : 'Confirm this change?'}
      </div>
      <p className="chat-action-what">
        Add <strong>{flight.airline} {flight.flightNumber}</strong> ({flight.origin} → {flight.destination},{' '}
        {formatMoney(flight.price, flight.currency || 'USD')}) to <strong>{tripTitle}</strong>
      </p>
      <p className="muted small">{times(flight)}</p>
      {state === 'pending' || state === 'adding' ? (
        <>
          <p className="muted small">Proposed by the AI assistant. Nothing changes until you confirm.</p>
          <div className="chat-action-buttons">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setState('cancelled')} disabled={state === 'adding'}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={confirm} disabled={state === 'adding'}>
              {state === 'adding' ? 'Adding…' : 'Confirm and add'}
            </button>
          </div>
        </>
      ) : (
        <p className="muted small">
          {state === 'added' ? `It's on ${tripTitle} now.` : 'Nothing was added.'}
        </p>
      )}
      {error && (
        <p className="chat-action-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
