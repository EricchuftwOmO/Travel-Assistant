const ApiError = require('./ApiError');

// Finds the account behind an email in the user service (internal call on the Docker network), when a trip
// owner shares a trip with someone. Returns { id, name, email }, or null when no account uses the email.
const USER_SERVICE_URL = process.env.USER_SERVICE_URL || 'http://localhost:3009';
const TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS) || 5000;

const findAccountByEmail = async (email) => {
  const url = new URL('/internal/users/lookup', USER_SERVICE_URL);
  url.searchParams.set('email', email);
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

module.exports = { findAccountByEmail };
