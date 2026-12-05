const ApiError = require('./ApiError');

// Finds an account in the user service (internal call on the Docker network): by email when a trip owner
// shares a trip with someone, by id for the trip owner. Returns { id, name, email }, or null when there is none.
const USER_SERVICE_URL = process.env.USER_SERVICE_URL || 'http://localhost:3009';
const TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS) || 5000;

const lookup = async (param, value) => {
  const url = new URL('/internal/users/lookup', USER_SERVICE_URL);
  url.searchParams.set(param, String(value));
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new ApiError(502, 'The user service is unavailable');
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new ApiError(502, `The user service answered ${response.status}`);
  return response.json();
};

const findAccountByEmail = (email) => lookup('email', email);
const findAccountById = (id) => lookup('id', id);

module.exports = { findAccountByEmail, findAccountById };
