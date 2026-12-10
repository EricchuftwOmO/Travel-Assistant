import { useState } from 'react';
import { notifyChecklistChanged, tripNotesApi } from '../api';
import ErrorMessage from './ErrorMessage';

const CATEGORY = {
  entry: ['🛂', 'Entry'],
  culture: ['🙏', 'Culture'],
  weather: ['🌦️', 'Weather'],
  money: ['💵', 'Money'],
  transport: ['🚆', 'Getting around'],
  electricity: ['🔌', 'Plugs'],
  health: ['🩺', 'Health'],
  safety: ['🛡️', 'Safety'],
  itinerary: ['🗓️', 'Your plan'],
};

// Notes already fetched, kept while the app is open so switching tabs does not ask again.
const fetched = new Map();

// "Before you go": pre-trip notes from the LLM service's fixed chain. Reading them changes nothing. Saving them
// to the trip's checklist is the chain's last step, so it waits for the user to confirm (human in the loop).
export default function TripNotesCard({ trip, onOpenDay }) {
  const [result, setResult] = useState(() => fetched.get(trip.id) || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // idle -> confirming -> saving -> saved { added, skipped }; Cancel goes back to idle.
  const [save, setSave] = useState({ state: 'idle' });

  const load = async () => {
    setLoading(true);
    setError(null);
    setSave({ state: 'idle' });
    try {
      const notes = await tripNotesApi.get(trip.id);
      fetched.set(trip.id, notes);
      setResult(notes);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  const saveToChecklist = async () => {
    setSave({ state: 'saving' });
    try {
      const { added, skipped, items } = await tripNotesApi.saveToChecklist(result.id);
      setSave({ state: 'saved', added, skipped });
      notifyChecklistChanged(trip.id, items);
    } catch (err) {
      setSave({ state: 'confirming', error: err });
    }
  };

  return (
    <section className="card trip-notes">
      <div className="card-header">
        <h2>Before you go</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={load} disabled={loading}>
          {loading ? 'Checking…' : result ? 'Refresh' : '✨ Get notes'}
        </button>
      </div>
      <ErrorMessage error={error} />

      {!result && !loading && (
        <p className="muted">
          What to know for {trip.destination} on these dates: customs, weather, money, plugs, and anything in your plan
          that needs a second look.
        </p>
      )}
      {loading && <p className="muted">Reading your trip and writing notes… this can take a few seconds.</p>}

      {result && (
        <>
          <p className="muted small notes-source">
            {result.source === 'llm'
              ? 'Written by AI from your trip, then checked by the app. Always confirm entry rules on official sites.'
              : 'Basic notes from your trip details (the AI is not available right now).'}
          </p>
          <ul className="note-list">
            {result.notes.map((note, index) => {
              const [icon, label] = CATEGORY[note.category] || ['•', note.category];
              return (
                <li key={index} className={`note note-${note.priority}`}>
                  <span className="note-icon" aria-hidden="true">{icon}</span>
                  <div>
                    <div className="note-title">
                      <strong>{note.title}</strong>
                      <span className="badge">{label}</span>
                      {note.priority === 'high' && <span className="badge badge-high">Important</span>}
                      {note.day && (
                        <button type="button" className="link-btn small" onClick={() => onOpenDay(note.day)}>
                          Day {note.day} →
                        </button>
                      )}
                    </div>
                    <p className="muted small">{note.detail}</p>
                  </div>
                </li>
              );
            })}
          </ul>
          {result.id && (
            <div className="notes-save">
              {save.state === 'idle' && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSave({ state: 'confirming' })}>
                  📋 Save to checklist
                </button>
              )}
              {(save.state === 'confirming' || save.state === 'saving') && (
                <div className="chat-action" role="group" aria-label="Confirm saving the notes">
                  <div className="chat-action-title">Save these notes to the trip's checklist?</div>
                  <p className="chat-action-what">
                    {result.notes.length} notes become items you can tick off
                    {trip.role === 'member' ? ' (everyone on the trip sees them)' : ''}. Notes already on the checklist are
                    skipped.
                  </p>
                  {save.error && <p className="chat-action-error">{save.error.message || 'The notes could not be saved.'}</p>}
                  <div className="chat-action-buttons">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSave({ state: 'idle' })} disabled={save.state === 'saving'}>
                      Cancel
                    </button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={saveToChecklist} disabled={save.state === 'saving'}>
                      {save.state === 'saving' ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              )}
              {save.state === 'saved' && (
                <p className="muted small">
                  ✓ {save.added ? `Added ${save.added} to the checklist` : 'The checklist already had these notes'}
                  {save.added && save.skipped ? ` (${save.skipped} already there)` : ''}.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
