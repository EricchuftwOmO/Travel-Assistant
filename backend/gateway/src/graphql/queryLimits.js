// Query limits: a validation rule that rejects an operation before any resolver runs when it is
//   - deeper than maxDepth fields: { trip { flights { id } } } is 3 deep, or
//   - larger than maxFields fields in all: aliases count, so 100 copies of myTrips under different names are
//     100 fields, each one a call to the Trip Service.
// Fragments count wherever they are spread. Introspection (__schema, __type, __typename) is not counted, so
// GraphiQL keeps working. A rejected query is HTTP 400 with extensions.code QUERY_TOO_DEEP or QUERY_TOO_LARGE.
//
// The schema has no cycles today (its deepest path is 5: myTrips.itineraries.items.place.id), so the depth limit
// mostly guards future changes (e.g. trip -> members -> trips). The field limit stops alias fan-out now.

const { GraphQLError, Kind } = require('graphql');

function queryLimits({ maxDepth, maxFields }) {
    return (context) => {
        const fragments = new Map();
        for (const def of context.getDocument().definitions) {
            if (def.kind === Kind.FRAGMENT_DEFINITION) fragments.set(def.name.value, def);
        }

        // Walks a selection set that starts at `depth`; returns { depth: deepest field, fields: how many }.
        // `spread` holds the fragments on this path, so a fragment that spreads itself stops here (the standard
        // NoFragmentCycles rule reports it).
        const measure = (selectionSet, depth, spread) => {
            let deepest = depth;
            let fields = 0;
            const add = (m) => {
                deepest = Math.max(deepest, m.depth);
                fields += m.fields;
            };
            for (const selection of selectionSet.selections) {
                if (selection.kind === Kind.FIELD) {
                    if (selection.name.value.startsWith('__')) continue;
                    fields += 1;
                    if (selection.selectionSet) add(measure(selection.selectionSet, depth + 1, spread));
                    else deepest = Math.max(deepest, depth + 1);
                } else if (selection.kind === Kind.INLINE_FRAGMENT) {
                    add(measure(selection.selectionSet, depth, spread));
                } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
                    const name = selection.name.value;
                    const fragment = fragments.get(name);
                    if (fragment && !spread.has(name)) add(measure(fragment.selectionSet, depth, new Set(spread).add(name)));
                }
            }
            return { depth: deepest, fields };
        };

        return {
            OperationDefinition(node) {
                const { depth, fields } = measure(node.selectionSet, 0, new Set());
                if (depth > maxDepth) {
                    context.reportError(new GraphQLError(
                        `The query is ${depth} levels deep; the limit is ${maxDepth}`,
                        { nodes: [node], extensions: { code: 'QUERY_TOO_DEEP', depth, maxDepth } },
                    ));
                }
                if (fields > maxFields) {
                    context.reportError(new GraphQLError(
                        `The query asks for ${fields} fields; the limit is ${maxFields}`,
                        { nodes: [node], extensions: { code: 'QUERY_TOO_LARGE', fields, maxFields } },
                    ));
                }
            },
        };
    };
}

// GraphQL Yoga plugin: adds the rule to the standard validation.
const queryLimitsPlugin = (limits) => ({
    onValidate({ addValidationRule }) {
        addValidationRule(queryLimits(limits));
    },
});

module.exports = { queryLimits, queryLimitsPlugin };
