import { useCallback, useEffect, useState } from 'react';
import { CHECKLIST_CHANGED, checklistApi } from '../api';
import ErrorMessage from './ErrorMessage';

const ICON = {
  entry: '🛂', culture: '🙏', weather: '🌦️', money: '💵', transport: '🚆',
  electricity: '🔌', health: '🩺', safety: '🛡️', itinerary: '🗓️',
};

// Open items first, then the most important (the same order the Trip Service uses).
const RANK = { high: 0, medium: 1, low: 2 };
const sorted = (items) => [...items].sort((a, b) => a.done - b.done || RANK[a.priority] - RANK[b.priority] || a.id - b.id);

// The trip's pre-trip checklist (Trip Service): the notes saved from "Before you go". The owner and the people the
// trip is shared with can tick items off and remove them. Hidden until something has been saved.
export default function ChecklistCard({ trip, onOpenDay }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null); // id of the item being changed

  const load = useCallback(async () => {
    try {
      setItems(await checklistApi.list(trip.id));
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [trip.id]);

  useEffect(() => {
    load();
  }, [load]);

  // The notes card saved notes: it sends the new list along, so there is nothing to fetch.
  useEffect(() => {
    const onChange = (event) => {
      if (event.detail.tripId === String(trip.id)) setItems(event.detail.items);
    };
    window.addEventListener(CHECKLIST_CHANGED, onChange);
    return () => window.removeEventListener(CHECKLIST_CHANGED, onChange);
  }, [trip.id]);

  const toggle = async (item) => {
    setBusy(item.id);
    setError(null);
    try {
      const updated = await checklistApi.setDone(trip.id, item.id, !item.done);
      setItems((list) => list.map((i) => (i.id === item.id ? updated : i)));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (item) => {
    setBusy(item.id);
    setError(null);
    try {
      await checklistApi.remove(trip.id, item.id);
      setItems((list) => list.filter((i) => i.id !== item.id));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  if (!error && (!items || items.length === 0)) return null;
  const done = items ? items.filter((i) => i.done).length : 0;

  return (
    <section className="card checklist">
      <div className="card-header">
        <h2>Checklist</h2>
      </div>
      <ErrorMessage error={error} />
      {items && items.length > 0 && (
        <>
          <p className="muted small checklist-progress">
            {done} of {items.length} done
          </p>
          <ul className="note-list">
            {sorted(items).map((item) => (
              <li key={item.id} className={`note checklist-item note-${item.priority}${item.done ? ' done' : ''}`}>
                <input
                  type="checkbox"
                  checked={item.done}
                  disabled={busy === item.id}
                  onChange={() => toggle(item)}
                  aria-label={`${item.done ? 'Mark as not done' : 'Mark as done'}: ${item.title}`}
                />
                <div>
                  <div className="note-title">
                    <span aria-hidden="true">{ICON[item.category] || '•'}</span>
                    <strong>{item.title}</strong>
                    {item.priority === 'high' && !item.done && <span className="badge badge-high">Important</span>}
                    {item.day && (
                      <button type="button" className="link-btn small" onClick={() => onOpenDay(item.day)}>
                        Day {item.day} →
                      </button>
                    )}
                  </div>
                  <p className="muted small">{item.detail}</p>
                </div>
                <button
                  type="button"
                  className="icon-btn danger"
                  aria-label={`Remove ${item.title}`}
                  disabled={busy === item.id}
                  onClick={() => remove(item)}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
