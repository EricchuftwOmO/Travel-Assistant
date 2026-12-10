// Configuration read from environment variables (see .env.example).

function intFromEnv(name, fallback) {
    const value = Number.parseInt(process.env[name], 10);
    return Number.isInteger(value) && value > 0 ? value : fallback;
}

function loadConfig() {
    const defaultTimeoutMs = intFromEnv('UPSTREAM_TIMEOUT_MS', 5000);

    return {
        port: intFromEnv('PORT', 8080),

        corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:3000')
            .split(',')
            .map((origin) => origin.trim())
            .filter(Boolean),

        healthPath: process.env.SERVICE_HEALTH_PATH || '/health',
        healthTimeoutMs: intFromEnv('HEALTH_TIMEOUT_MS', 2000),

        logRequests: process.env.LOG_REQUESTS !== 'false',

        // GraphQL query limits (graphql/queryLimits.js). The deepest path in the schema is 5 levels.
        graphqlLimits: {
            maxDepth: intFromEnv('GRAPHQL_MAX_DEPTH', 6),
            maxFields: intFromEnv('GRAPHQL_MAX_FIELDS', 300),
        },

        // A service with no URL is not routed (the planner has no default).
        services: {
            user: {
                url: process.env.USER_SERVICE_URL || 'http://localhost:3009',
                timeoutMs: defaultTimeoutMs,
            },
            trip: {
                url: process.env.TRIP_SERVICE_URL || 'http://localhost:3001',
                timeoutMs: defaultTimeoutMs,
            },
            search: {
                url: process.env.SEARCH_SERVICE_URL || 'http://localhost:3002',
                timeoutMs: defaultTimeoutMs,
            },
            budget: {
                url: process.env.BUDGET_SERVICE_URL || 'http://localhost:3003',
                timeoutMs: defaultTimeoutMs,
            },
            // A live Google Flights search (SerpApi) takes a few seconds and may be retried once
            // (2 x 8 s at most in the flight service), so flights get longer than the default.
            flight: {
                url: process.env.FLIGHT_SERVICE_URL || 'http://localhost:3004',
                timeoutMs: intFromEnv('FLIGHT_TIMEOUT_MS', 20000),
            },
            hotel: {
                url: process.env.HOTEL_SERVICE_URL || 'http://localhost:3005',
                timeoutMs: defaultTimeoutMs,
            },
            carRental: {
                url: process.env.CAR_RENTAL_SERVICE_URL || 'http://localhost:3006',
                timeoutMs: defaultTimeoutMs,
            },
            // The LLM Service waits on a language model, so it gets a longer timeout
            llm: {
                url: process.env.LLM_SERVICE_URL || 'http://localhost:3008',
                // Answers may now include up to two flight searches (each can be a live Google Flights search)
                timeoutMs: intFromEnv('LLM_TIMEOUT_MS', 60000),
            },
            planner: {
                url: process.env.PLANNER_SERVICE_URL || '',
                timeoutMs: intFromEnv('PLANNER_TIMEOUT_MS', 60000),
            },
        },
    };
}

module.exports = { loadConfig };
