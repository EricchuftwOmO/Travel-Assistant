// Builds the Express app. server.js prepares the database and starts listening.

const fs = require('fs');
const path = require('path');
const express = require('express');
const swaggerUi = require('swagger-ui-express');
const YAML = require('yaml');
const db = require('./data/db');
const routes = require('./routes');
const users = require('./data/userQueries');
const ApiError = require('./helpers/ApiError');
const { notFound, errorHandler } = require('./middleware/errorHandlers');

const specPath = path.join(__dirname, '..', 'openapi.yaml');
const apiSpec = YAML.parse(fs.readFileSync(specPath, 'utf8'));

const app = express();
app.disable('x-powered-by');

// CORS is handled by the API gateway, the only service the browser talks to.
app.use(express.json());

app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ status: 'ok', service: 'user-service' });
  } catch {
    res.status(503).json({ status: 'down', service: 'user-service', reason: 'database unavailable' });
  }
});

app.use('/docs', swaggerUi.serve, swaggerUi.setup(apiSpec));
app.get('/openapi.yaml', (req, res) => res.type('application/yaml').sendFile(specPath));

app.use('/api', routes);

// Internal, service to service: the trip service asks who uses an email (?email=) when a trip owner shares a
// trip, and the name of a trip's owner (?id=), who is always one of the people on the trip.
// The gateway only forwards /api paths, so this cannot be reached from outside the Docker network.
app.get('/internal/users/lookup', async (req, res) => {
  const { email, id } = req.query;
  let account;
  if (id !== undefined) {
    if (typeof id !== 'string' || !/^[1-9]d{0,9}$/.test(id) || Number(id) > 2147483647) {
      throw new ApiError(400, 'Request validation failed', ['id must be a positive integer']);
    }
    account = await users.findAccountById(Number(id));
  } else {
    if (typeof email !== 'string' || !email.includes('@') || email.length > 254) {
      throw new ApiError(400, 'Request validation failed', ['email must be an email address']);
    }
    account = await users.findAccountByEmail(email.trim());
  }
  if (!account) throw new ApiError(404, 'No such account');
  res.json(account);
});

app.use(notFound);
app.use(errorHandler);

module.exports = app;
