// The pre-trip checklist's request validators (POST /trips/:id/checklist from the LLM service's notes chain,
// PATCH .../checklist/:itemId from the app). Pure functions, so no database is needed.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateChecklistItems, validateChecklistUpdate } = require('../src/helpers/validators');

const NOTE = { category: 'entry', priority: 'high', title: 'Check the entry rules', detail: 'US passport holders need no visa for 90 days.', day: null };

const problems = (validate, body) => {
  try {
    return validate({ body });
  } catch (err) {
    assert.equal(err.status, 400);
    return err.details;
  }
};

test('a list of notes passes, trimmed, with day null when left out', () => {
  const { day, ...noDay } = NOTE;
  assert.deepEqual(validateChecklistItems({ body: { items: [{ ...NOTE, title: '  Check the entry rules ' }, { ...noDay, title: 'Plugs', category: 'electricity', priority: 'low', day: 2 }] } }), [
    NOTE,
    { ...noDay, title: 'Plugs', category: 'electricity', priority: 'low', day: 2 },
  ]);
});

test('items must be a list of 1 to 30', () => {
  const message = ['items must be a list of 1 to 30 checklist items'];
  assert.deepEqual(problems(validateChecklistItems, {}), message);
  assert.deepEqual(problems(validateChecklistItems, { items: [] }), message);
  assert.deepEqual(problems(validateChecklistItems, { items: Array(31).fill(NOTE) }), message);
  assert.equal(validateChecklistItems({ body: { items: Array(30).fill(NOTE) } }).length, 30);
});

test('every problem is listed with the item it belongs to', () => {
  const details = problems(validateChecklistItems, {
    items: [NOTE, { ...NOTE, category: 'shopping', priority: 'urgent', title: '', detail: 'x'.repeat(401), day: 0 }, 'not an object'],
  });
  assert.deepEqual(details, [
    'items[1].title is required and must be a non-empty string',
    'items[1].detail must be at most 400 characters',
    'items[1].category must be one of: entry, culture, weather, money, transport, electricity, health, safety, itinerary',
    'items[1].priority must be one of: high, medium, low',
    'items[1].day must be a day of the trip (1 to 90) or null',
    'items[2] must be an object',
  ]);
});

test('a title is at most 80 characters, like the notes', () => {
  assert.deepEqual(problems(validateChecklistItems, { items: [{ ...NOTE, title: 't'.repeat(81) }] }), ['items[0].title must be at most 80 characters']);
});

test('PATCH: done must be true or false', () => {
  assert.deepEqual(validateChecklistUpdate({ body: { done: true } }), { done: true });
  assert.deepEqual(problems(validateChecklistUpdate, { done: 'yes' }), ['done is required and must be true or false']);
  assert.deepEqual(problems(validateChecklistUpdate, {}), ['done is required and must be true or false']);
});
