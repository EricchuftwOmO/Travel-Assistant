// The first matching rule wins. A service without a URL in the config is left out.
const ROUTE_RULES = [
    { service: 'trip', pattern: /^\/api\/trips(\/|$)/ },
    { service: 'user', pattern: /^\/api\/(auth|users)(\/|$)/ },
    { service: 'trip', pattern: /^\/api\/places(\/|$)/ },
    { service: 'search', pattern: /^\/api\/activities(\/|$)/ },
    { service: 'flight', pattern: /^\/api\/flights(\/|$)/ },
    { service: 'hotel', pattern: /^\/api\/hotels(\/|$)/ },
    { service: 'carRental', pattern: /^\/api\/car-rentals(\/|$)/ },
    { service: 'llm', pattern: /^\/api\/advice(\/|$)/ },
];

function buildRouteTable(services) {
    return ROUTE_RULES
        .filter((rule) => services[rule.service] && services[rule.service].url)
        .map((rule) => ({ ...rule, ...services[rule.service] }));
}

function matchRoute(routeTable, path) {
    return routeTable.find((route) => route.pattern.test(path)) || null;
}

module.exports = { buildRouteTable, matchRoute };
