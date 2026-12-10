// The query parameters of the batch reads (GET /api/trips/flights and /api/trips/itineraries) that the
// gateway's DataLoaders make. Pure validators, so no database is needed.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateTripIds, validateIncludeItems } = require('../src/helpers/validators');

const problems = (validate, query) => {
  try {
    return validate({ query });
  } catch (err) {
    assert.equal(err.status, 400);
    return err.details;
  }
};

test('tripIds: a comma-separated list of ids, repeats dropped, order kept', () => {
  assert.deepEqual(validateTripIds({ query: { tripIds: '3,1,3, 2' } }), [3, 1, 2]);
  assert.deepEqual(validateTripIds({ query: { tripIds: '7' } }), [7]);
});

test('tripIds: missing, empty or not ids is 400', () => {
  const message = ['tripIds must be a comma-separated list of positive integers, e.g. 1,2,3'];
  for (const tripIds of [undefined, '', '1,,2', '1,a', '0', '-1', '1.5', '99999999999', ['1', '2']]) {
    assert.deepEqual(problems(validateTripIds, { tripIds }), message, String(tripIds));
  }
});

test('tripIds: at most 100 trips', () => {
  const ids = (n) => Array.from({ length: n }, (_, i) => i + 1).join(',');
  assert.equal(validateTripIds({ query: { tripIds: ids(100) } }).length, 100);
  assert.deepEqual(problems(validateTripIds, { tripIds: ids(101) }), ['tripIds can name at most 100 trips']);
});

test("include: absent, or 'items'", () => {
  assert.equal(validateIncludeItems({ query: {} }), false);
  assert.equal(validateIncludeItems({ query: { include: 'items' } }), true);
  assert.deepEqual(problems(validateIncludeItems, { include: 'flights' }), ["include must be 'items'"]);
});
