// The query limits rule on the real schema, with small limits (depth 3, 5 fields) so each case is easy to see.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { buildSchema, parse, validate, specifiedRules } = require('graphql');
const { queryLimits } = require('../src/graphql/queryLimits');

const schema = buildSchema(readFileSync(path.join(__dirname, '..', 'src', 'graphql', 'schema.graphql'), 'utf8'));
const rule = queryLimits({ maxDepth: 3, maxFields: 5 });

// The codes our rule reported (the standard rules' errors are left out).
const limitErrors = (query) => validate(schema, parse(query), [...specifiedRules, rule])
    .map((e) => e.extensions?.code)
    .filter(Boolean);

test('a query within both limits passes', () => {
    assert.deepEqual(limitErrors('{ myTrips { flights { id } } }'), []); // depth 3, 3 fields
});

test('one level too deep is QUERY_TOO_DEEP, with the depth in the message', () => {
    assert.deepEqual(limitErrors('{ myTrips { itineraries { items { id } } } }'), ['QUERY_TOO_DEEP']);
    const [error] = validate(schema, parse('{ myTrips { itineraries { items { id } } } }'), [rule]);
    assert.equal(error.message, 'The query is 4 levels deep; the limit is 3');
    assert.deepEqual(error.extensions, { code: 'QUERY_TOO_DEEP', depth: 4, maxDepth: 3 });
});

test('fragments and inline fragments count where they are used', () => {
    assert.deepEqual(limitErrors(`
        { myTrips { ...Days } }
        fragment Days on Trip { itineraries { items { id } } }`), ['QUERY_TOO_DEEP']);
    assert.deepEqual(limitErrors('{ myTrips { ... on Trip { itineraries { items { id } } } } }'), ['QUERY_TOO_DEEP']);
});

test('aliases count as separate fields: QUERY_TOO_LARGE', () => {
    assert.deepEqual(limitErrors('{ a: flights { id } b: flights { id } }'), []); // 4 fields
    assert.deepEqual(limitErrors('{ a: flights { id } b: flights { id } c: flights { id } }'), ['QUERY_TOO_LARGE']); // 6
});

test('a fragment spread twice counts twice', () => {
    assert.deepEqual(limitErrors(`
        { a: flights { ...F } b: flights { ...F } }
        fragment F on Flight { id airline }`), ['QUERY_TOO_LARGE']); // 2 + 2 x 2 = 6
});

test('introspection is not counted, so GraphiQL works under any limit', () => {
    assert.deepEqual(limitErrors('{ __schema { types { name fields { name type { name ofType { name ofType { name } } } } } } }'), []);
    assert.deepEqual(limitErrors('{ flights { __typename id } }'), []);
});

test('a fragment that spreads itself does not hang the rule (the standard rules report the cycle)', () => {
    const errors = validate(schema, parse('{ myTrips { ...Loop } } fragment Loop on Trip { id ...Loop }'), [...specifiedRules, rule]);
    assert.ok(errors.some((e) => /cannot spread fragment "Loop" within itself/i.test(e.message)));
});

test('each operation in a document is measured on its own', () => {
    assert.deepEqual(limitErrors(`
        query Small { flights { id } }
        query Deep { myTrips { itineraries { items { id } } } }`), ['QUERY_TOO_DEEP']);
});
