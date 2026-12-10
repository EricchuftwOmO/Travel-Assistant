// Gateway tests: stub services on random ports, requests sent through the gateway.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../src/app');

const goodToken = 'good-token'; // the stub user service accepts this one (as user 7)

const rawFetch = fetch;
const fetchAs = (url, opts = {}) =>
    rawFetch(url, { ...opts, headers: { Authorization: `Bearer ${goodToken}`, ...opts.headers } });

const servers = [];

function listen(handler) {
    return new Promise((resolve) => {
        const server = http.createServer(handler);
        server.listen(0, '127.0.0.1', () => {
            servers.push(server);
            resolve(`http://127.0.0.1:${server.address().port}`);
        });
    });
}

function echoService(name) {
    return listen((req, res) => {
        if (req.url === '/health') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end('{"status":"ok"}');
        }
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ service: name, method: req.method, url: req.url, headers: req.headers, body }));
        });
    });
}

// The user service: answers the gateway's token check, and echoes everything else like the others
function userService() {
    return listen((req, res) => {
        if (req.url === '/api/auth/validate') {
            validations.push(req.headers.authorization);
            const ok = req.headers.authorization === `Bearer ${goodToken}`;
            res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(ok ? { userId: 7 } : { error: { code: 'UNAUTHORIZED', message: 'bad token' } }));
        }
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ service: 'user', method: req.method, url: req.url, headers: req.headers, body }));
        });
    });
}
const validations = []; // the Authorization header of every token check the user service received

async function deadUrl() {
    const url = await listen(() => {});
    const server = servers.pop();
    await new Promise((resolve) => server.close(resolve));
    return url;
}

let gateway;
let userUrl;

before(async () => {
    const config = {
        corsOrigins: ['http://localhost:5173'],
        healthPath: '/health',
        healthTimeoutMs: 500,
        logRequests: false,
        services: {
            user: { url: userUrl = await userService(), timeoutMs: 1000 },
            trip: { url: await echoService('trip'), timeoutMs: 1000 },
            search: { url: await echoService('search'), timeoutMs: 1000 },
            flight: { url: await echoService('flight'), timeoutMs: 1000 },
            hotel: { url: await echoService('hotel'), timeoutMs: 1000 },
            carRental: { url: await echoService('carRental'), timeoutMs: 1000 },
            llm: { url: await echoService('llm'), timeoutMs: 1000 },
        },
    };
    gateway = await listen(createApp(config));
});

after(() => {
    for (const server of servers) server.closeAllConnections();
    return Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
});

test('routes each path to the owning service', async () => {
    const cases = [
        ['/api/trips?userId=1', 'trip'],
        ['/api/trips/1', 'trip'],
        ['/api/trips/1/items', 'trip'],
        ['/api/trips/1/itineraries/2/items', 'trip'],
        ['/api/auth/login', 'user'],
        ['/api/users/me', 'user'],
        ['/api/trips/1/flights', 'trip'],
        ['/api/places?city=Tokyo', 'trip'],
        ['/api/activities/search?city=seattle', 'search'],
        ['/api/flights?origin=SEA', 'flight'],
        ['/api/flights/3', 'flight'],
        ['/api/hotels?city=Tokyo', 'hotel'],
        ['/api/car-rentals/2', 'carRental'],
        ['/api/activities?city=Seattle', 'search'],
        ['/api/advice?userId=u1', 'llm'],
    ];
    for (const [path, service] of cases) {
        const res = await fetchAs(gateway + path);
        assert.equal(res.status, 200, path);
        const body = await res.json();
        assert.equal(body.service, service, path);
        assert.equal(body.url, path, `${path} should be forwarded unchanged`);
    }
});

test('forwards method and body unchanged', async () => {
    const payload = JSON.stringify({ activityId: 3, day: 1 });
    const res = await fetchAs(`${gateway}/api/trips/1/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
    });
    const body = await res.json();
    assert.equal(body.method, 'POST');
    assert.equal(body.body, payload);
    assert.equal(body.headers['content-type'], 'application/json');
});

test('adds a request ID and forwards it to the service', async () => {
    const res = await fetchAs(`${gateway}/api/trips`);
    const id = res.headers.get('x-request-id');
    assert.match(id, /^[0-9a-f-]{36}$/);
    const body = await res.json();
    assert.equal(body.headers['x-request-id'], id);
});

test('sends the service its own Host and the client details in X-Forwarded-*', async () => {
    const res = await fetchAs(`${gateway}/api/trips`);
    const body = await res.json();
    const gatewayHost = new URL(gateway).host;
    assert.notEqual(body.headers.host, gatewayHost);
    assert.equal(body.headers['x-forwarded-host'], gatewayHost);
    assert.ok(body.headers['x-forwarded-for']);
    assert.equal(body.headers['x-forwarded-proto'], 'http');
});

test('keeps a valid client request ID and replaces an invalid one', async () => {
    let res = await fetchAs(`${gateway}/api/trips`, { headers: { 'X-Request-Id': 'abc-123' } });
    assert.equal(res.headers.get('x-request-id'), 'abc-123');

    res = await fetchAs(`${gateway}/api/trips`, { headers: { 'X-Request-Id': 'bad id with spaces' } });
    assert.notEqual(res.headers.get('x-request-id'), 'bad id with spaces');
});

test('unknown path returns 404 NOT_FOUND', async () => {
    const res = await fetchAs(`${gateway}/api/nope`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'NOT_FOUND');
});

// A gateway whose trip service never answers ("slow"), to test timeouts.
async function slowTripGateway() {
    const config = {
        corsOrigins: [], healthPath: '/health', healthTimeoutMs: 200, logRequests: false,
        services: { user: { url: userUrl, timeoutMs: 1000 }, trip: { url: await listen(() => {}), timeoutMs: 200 } },
    };
    return listen(createApp(config));
}

test('service that does not answer returns 504 UPSTREAM_TIMEOUT', async () => {
    const res = await fetchAs(`${await slowTripGateway()}/api/trips`, { method: 'POST' });
    assert.equal(res.status, 504);
    assert.equal((await res.json()).error.code, 'UPSTREAM_TIMEOUT');
});

test('service that is down returns 502 UPSTREAM_UNAVAILABLE', async () => {
    const config = {
        corsOrigins: [], healthPath: '/health', healthTimeoutMs: 500, logRequests: false,
        services: { user: { url: userUrl, timeoutMs: 1000 }, trip: { url: await deadUrl(), timeoutMs: 1000 } },
    };
    const downGateway = await listen(createApp(config));

    const res = await fetchAs(`${downGateway}/api/trips`);
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.error.code, 'UPSTREAM_UNAVAILABLE');
    assert.ok(res.headers.get('x-request-id'));
});

test('a service without a URL is not routed', async () => {
    const config = {
        corsOrigins: [], healthPath: '/health', healthTimeoutMs: 500, logRequests: false,
        services: { user: { url: userUrl, timeoutMs: 1000 }, llm: { url: '', timeoutMs: 1000 } },
    };
    const noLlm = await listen(createApp(config));
    const res = await fetchAs(`${noLlm}/api/advice`, { method: 'POST' });
    assert.equal(res.status, 404);
});

test('removed routes for services that were never built are not routed', async () => {
    for (const path of ['/api/budget/estimate', '/api/planner/proposals']) {
        const res = await fetchAs(gateway + path);
        assert.equal(res.status, 404, path);
    }
});

test('CORS: allowed origin gets headers, preflight answered by the gateway', async () => {
    let res = await fetchAs(`${gateway}/api/trips`, { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.match(res.headers.get('access-control-expose-headers'), /X-Total-Count/);

    res = await fetchAs(`${gateway}/api/trips`, { headers: { Origin: 'http://evil.example' } });
    assert.equal(res.headers.get('access-control-allow-origin'), null);

    res = await fetchAs(`${gateway}/api/trips`, {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(res.status, 204);
    assert.match(res.headers.get('access-control-allow-methods'), /POST/);
});

test('combined health check: ok when every service is up, degraded when one is not', async () => {
    let res = await fetchAs(`${gateway}/api/health`);
    assert.equal(res.status, 200);
    let body = await res.json();
    assert.equal(body.status, 'ok');
    assert.deepEqual(Object.keys(body.services).sort(), ['carRental', 'flight', 'hotel', 'llm', 'search', 'trip', 'user']);

    // The slow trip service never answers
    res = await fetchAs(`${await slowTripGateway()}/api/health`);
    assert.equal(res.status, 503);
    body = await res.json();
    assert.equal(body.status, 'degraded');
    assert.equal(body.services.user.status, 'up');
    assert.equal(body.services.trip.status, 'down');
    assert.equal(body.services.trip.reason, 'timeout');
});

test('gateway liveness check', async () => {
    const res = await fetchAs(`${gateway}/health`);
    assert.equal(res.status, 200);
});

test('login check: protected routes need a token the user service accepts', async () => {
    const noToken = await rawFetch(`${gateway}/api/trips`);
    assert.equal(noToken.status, 401);
    assert.equal(noToken.headers.get('www-authenticate'), 'Bearer');
    assert.equal((await noToken.json()).error.code, 'UNAUTHORIZED');

    for (const header of ['Bearer wrong-token', 'Basic abc', 'Bearer']) {
        const res = await rawFetch(`${gateway}/api/advice`, { headers: { Authorization: header } });
        assert.equal(res.status, 401, header);
    }
    // The gateway asked the user service about the tokens it could ask about, with the header as sent
    assert.ok(validations.includes('Bearer wrong-token'));
    assert.ok(!validations.includes('Basic abc'));
});

test('login check: public routes need no token', async () => {
    for (const [method, path, service] of [
        ['POST', '/api/auth/login', 'user'],
        ['POST', '/api/auth/register', 'user'],
        ['POST', '/api/auth/google', 'user'],
        ['GET', '/api/flights?origin=SEA', 'flight'],
        ['GET', '/api/hotels', 'hotel'],
    ]) {
        const res = await rawFetch(gateway + path, { method });
        assert.equal(res.status, 200, path);
        assert.equal((await res.json()).service, service);
    }
    assert.equal((await rawFetch(`${gateway}/api/flights`, { method: 'POST' })).status, 401);
});

test('login check: the user service checks its own routes (no token check at the gateway first)', async () => {
    validations.length = 0;
    const res = await rawFetch(`${gateway}/api/users/me`);
    assert.equal(res.status, 200); // the stub user service answers; the real one would say 401
    assert.equal((await res.json()).service, 'user');
    assert.equal(validations.length, 0);
});

test('login check: the gateway sets X-User-Id and drops a forged one', async () => {
    const res = await fetchAs(`${gateway}/api/trips`, { headers: { 'X-User-Id': '999' } });
    assert.equal((await res.json()).headers['x-user-id'], '7');
    const pub = await rawFetch(`${gateway}/api/flights`, { headers: { 'X-User-Id': '999' } });
    assert.equal((await pub.json()).headers['x-user-id'], undefined);
});

test('login check: user service down gives 502, not 401', async () => {
    const config = {
        corsOrigins: [], healthPath: '/health', healthTimeoutMs: 500, logRequests: false,
        services: { user: { url: await deadUrl(), timeoutMs: 1000 }, trip: { url: userUrl, timeoutMs: 1000 } },
    };
    const noUser = await listen(createApp(config));
    const res = await fetchAs(`${noUser}/api/trips`);
    assert.equal(res.status, 502);
    assert.equal((await res.json()).error.code, 'UPSTREAM_UNAVAILABLE');
});

test('GraphQL is served by the gateway at /graphql and /api/graphql', async () => {
    for (const path of ['/graphql', '/api/graphql']) {
        const res = await rawFetch(gateway + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: '{ __typename }' }),
        });
        assert.equal(res.status, 200, path);
        assert.equal((await res.json()).data.__typename, 'Query');
    }
});
