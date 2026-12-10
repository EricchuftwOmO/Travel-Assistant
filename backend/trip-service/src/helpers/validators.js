const ApiError = require('./ApiError');
const { countDays } = require('./dates');

const MAX_ID = 2147483647; // largest value of a PostgreSQL INTEGER
const MAX_TRIP_DAYS = 90; // every day becomes an itinerary row, so length is capped
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TRIP_STATUSES = ['upcoming', 'past'];
const PLACE_CATEGORIES = ['attraction', 'food', 'museum', 'nature', 'shopping'];
const GOOGLE_PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

const fail = (details) => {
  throw new ApiError(400, 'Request validation failed', details);
};

const bodyOf = (req) => {
  const { body } = req;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    fail(['Request body must be a JSON object']);
  }
  return body;
};

const isId = (value) => Number.isInteger(value) && value >= 1 && value <= MAX_ID;

// Trims a required string, or records a problem in errors.
const readText = (body, field, maxLength, errors) => {
  const value = body[field];
  if (typeof value !== 'string' || value.includes('\0') || value.trim() === '') {
    errors.push(`${field} is required and must be a non-empty string`);
    return undefined;
  }
  const text = value.trim();
  if (text.length > maxLength) errors.push(`${field} must be at most ${maxLength} characters`);
  return text;
};

// Reads an optional query-string filter. A repeated parameter arrives as an
// array and is rejected, and a blank value counts as no filter.
const readQueryText = (query, field, errors) => {
  const value = query[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.includes('\0') || value.length > 120) {
    errors.push(`${field} must be a single string of at most 120 characters`);
    return undefined;
  }
  return value.trim() || undefined;
};

const readIdParam = (req, name) => {
  const value = req.params[name];
  const id = Number(value);
  if (!/^\d+$/.test(value) || !isId(id)) fail([`${name} must be a positive integer`]);
  return id;
};

const isRealDate = (value) => {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  // Rejects values such as 2027-02-30, which Date would roll over to March.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

const validateTrip = (req) => {
  const body = bodyOf(req);
  const errors = [];
  const title = readText(body, 'title', 120, errors);
  const destination = readText(body, 'destination', 120, errors);
  const { startDate, endDate } = body;
  const startValid = isRealDate(startDate);
  const endValid = isRealDate(endDate);
  if (!startValid) errors.push('startDate must be a valid date in YYYY-MM-DD format');
  if (!endValid) errors.push('endDate must be a valid date in YYYY-MM-DD format');
  if (startValid && endValid) {
    if (endDate < startDate) {
      errors.push('endDate must be on or after startDate');
    } else if (countDays(startDate, endDate) > MAX_TRIP_DAYS) {
      errors.push(`a trip can last at most ${MAX_TRIP_DAYS} days`);
    }
  }
  if (errors.length) fail(errors);
  return { title, destination, startDate, endDate };
};

// flightId is optional when creating a trip: a trip can start with or without a flight.
const validateOptionalFlightId = (req) => {
  const { flightId } = bodyOf(req);
  if (flightId === undefined || flightId === null) return undefined;
  if (!isId(flightId)) fail(['flightId must be a positive integer']);
  return flightId;
};

const validateFlightId = (req) => {
  const { flightId } = bodyOf(req);
  if (!isId(flightId)) fail(['flightId is required and must be a positive integer']);
  return flightId;
};

const validateTripId = (req) => readIdParam(req, 'tripId');
const validateChecklistItemId = (req) => readIdParam(req, 'itemId');

// Checklist items, as the LLM service's pre-trip notes chain sends them: { items: [{ category, priority,
// title, detail, day }] }. The categories and priorities are the notes' own.
const CHECKLIST_CATEGORIES = ['entry', 'culture', 'weather', 'money', 'transport', 'electricity', 'health', 'safety', 'itinerary'];
const CHECKLIST_PRIORITIES = ['high', 'medium', 'low'];
const MAX_CHECKLIST_ITEMS = 30;
const validateChecklistItems = (req) => {
  const body = bodyOf(req);
  const { items } = body;
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_CHECKLIST_ITEMS) {
    fail([`items must be a list of 1 to ${MAX_CHECKLIST_ITEMS} checklist items`]);
  }
  const errors = [];
  const clean = items.map((item, index) => {
    const problems = [];
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      errors.push(`items[${index}] must be an object`);
      return null;
    }
    const title = readText(item, 'title', 80, problems);
    const detail = readText(item, 'detail', 400, problems);
    if (!CHECKLIST_CATEGORIES.includes(item.category)) problems.push(`category must be one of: ${CHECKLIST_CATEGORIES.join(', ')}`);
    if (!CHECKLIST_PRIORITIES.includes(item.priority)) problems.push(`priority must be one of: ${CHECKLIST_PRIORITIES.join(', ')}`);
    const day = item.day ?? null;
    if (day !== null && !(Number.isInteger(day) && day >= 1 && day <= MAX_TRIP_DAYS)) problems.push(`day must be a day of the trip (1 to ${MAX_TRIP_DAYS}) or null`);
    errors.push(...problems.map((problem) => `items[${index}].${problem}`));
    return { category: item.category, priority: item.priority, title, detail, day };
  });
  if (errors.length) fail(errors);
  return clean;
};

// PATCH body for one checklist item: { done }.
const validateChecklistUpdate = (req) => {
  const body = bodyOf(req);
  if (typeof body.done !== 'boolean') fail(['done is required and must be true or false']);
  return { done: body.done };
};

// ?tripIds=1,2,3 for the batch reads that the gateway's DataLoader makes (repeats are dropped).
const MAX_BATCH_TRIPS = 100;
const validateTripIds = (req) => {
  const raw = req.query.tripIds;
  const parts = typeof raw === 'string' ? raw.split(',').map((s) => s.trim()) : [];
  if (!parts.length || parts.some((p) => !/^\d+$/.test(p) || !isId(Number(p)))) {
    fail(['tripIds must be a comma-separated list of positive integers, e.g. 1,2,3']);
  }
  const ids = [...new Set(parts.map(Number))];
  if (ids.length > MAX_BATCH_TRIPS) fail([`tripIds can name at most ${MAX_BATCH_TRIPS} trips`]);
  return ids;
};

// ?include=items adds each day's places to a list of days.
const validateIncludeItems = (req) => {
  const { include } = req.query;
  if (include === undefined) return false;
  if (include !== 'items') fail(["include must be 'items'"]);
  return true;
};
const validateTripFlightId = (req) => readIdParam(req, 'tripFlightId');
const validateDayNumber = (req) => readIdParam(req, 'dayNumber');
const validateItemId = (req) => readIdParam(req, 'itemId');

const validateTripFilters = (req) => {
  const errors = [];
  const search = readQueryText(req.query, 'search', errors);
  const { status } = req.query;
  if (status !== undefined && !TRIP_STATUSES.includes(status)) {
    errors.push(`status must be one of: ${TRIP_STATUSES.join(', ')}`);
  }
  if (errors.length) fail(errors);
  return { search, status };
};

// A place from the sample catalog (placeId) or from Google Places (googlePlaceId), not both.
// position is optional; leaving it out adds the place to the end of the day.
const validateNewItem = (req) => {
  const body = bodyOf(req);
  const errors = [];
  const hasLocal = body.placeId !== undefined;
  const hasGoogle = body.googlePlaceId !== undefined;
  if (hasLocal === hasGoogle) {
    errors.push('send either placeId (sample catalog) or googlePlaceId (Google Places), not both');
  } else if (hasLocal && !isId(body.placeId)) {
    errors.push('placeId must be a positive integer');
  } else if (hasGoogle && (typeof body.googlePlaceId !== 'string' || !GOOGLE_PLACE_ID.test(body.googlePlaceId))) {
    errors.push('googlePlaceId must be a Google place ID');
  }
  if (body.position !== undefined && !isId(body.position)) {
    errors.push('position must be a positive integer');
  }
  if (body.language !== undefined && (typeof body.language !== 'string' || !LANGUAGE.test(body.language))) {
    errors.push('language must be a language code such as en or zh-TW');
  }
  if (errors.length) fail(errors);
  return {
    placeId: body.placeId,
    googlePlaceId: body.googlePlaceId,
    position: body.position,
    language: body.language || 'en',
  };
};

const validateItemOrder = (req) => {
  const { itemIds } = bodyOf(req);
  if (!Array.isArray(itemIds) || !itemIds.every(isId)) {
    fail(['itemIds must be an array of item IDs']);
  }
  if (new Set(itemIds).size !== itemIds.length) fail(['itemIds must not contain duplicates']);
  return itemIds;
};

const validatePlaceFilters = (req) => {
  const errors = [];
  const city = readQueryText(req.query, 'city', errors);
  const category = readQueryText(req.query, 'category', errors);
  if (errors.length) fail(errors);
  return { city, category };
};

const readNumber = (query, field, min, max, errors, { required = true } = {}) => {
  const value = query[field];
  if (value === undefined) {
    if (required) errors.push(`${field} is required`);
    return undefined;
  }
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(number) || number < min || number > max) {
    errors.push(`${field} must be a number from ${min} to ${max}`);
    return undefined;
  }
  return number;
};

const readLanguage = (query, errors) => {
  const { language } = query;
  if (language === undefined) return 'en';
  if (typeof language !== 'string' || !LANGUAGE.test(language)) {
    errors.push('language must be a language code such as en or zh-TW');
    return undefined;
  }
  return language;
};

// GET /api/places/nearby: the visible map area as a center and a radius in meters.
const validateNearby = (req) => {
  const errors = [];
  const lat = readNumber(req.query, 'lat', -90, 90, errors);
  const lng = readNumber(req.query, 'lng', -180, 180, errors);
  const radius = readNumber(req.query, 'radius', 100, 50000, errors, { required: false }) ?? 1500;
  const category = readQueryText(req.query, 'category', errors);
  if (category && !PLACE_CATEGORIES.includes(category)) {
    errors.push(`category must be one of: ${PLACE_CATEGORIES.join(', ')}`);
  }
  const language = readLanguage(req.query, errors);
  if (errors.length) fail(errors);
  return { lat, lng, radius: Math.round(radius), category, language };
};

// GET /api/places/locate?q=Tokyo
const validateLocate = (req) => {
  const errors = [];
  const q = readQueryText(req.query, 'q', errors);
  if (!q && !errors.length) errors.push('q is required, e.g. q=Tokyo');
  const language = readLanguage(req.query, errors);
  if (errors.length) fail(errors);
  return { q, language };
};

// ---- Shared expenses ----

const EXPENSE_CATEGORIES = ['food', 'transport', 'lodging', 'activity', 'shopping', 'other'];
const CURRENCY = /^[A-Z]{3}$/;
const MAX_AMOUNT = 1000000;
const MAX_SHARES = 50;

// A positive amount of money with at most 2 decimals, e.g. 12.5 or 12.50.
const isMoney = (value, { allowZero = false } = {}) =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  (allowZero ? value >= 0 : value > 0) &&
  value <= MAX_AMOUNT &&
  Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

const MEMBER_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// An optional email address, lowercased (accounts store emails in lowercase).
const readOptionalEmail = (body, errors) => {
  const { email } = body;
  if (email === undefined || email === null) return undefined;
  if (typeof email !== 'string' || email.length > 254 || !MEMBER_EMAIL.test(email.trim())) {
    errors.push('email must be a valid email address');
    return undefined;
  }
  return email.trim().toLowerCase();
};

// A member is a name, an account (by email, which shares the trip with that person), or both.
// With only an email, the account's name is used.
const validateMember = (req) => {
  const body = bodyOf(req);
  const errors = [];
  const email = readOptionalEmail(body, errors);
  const nameGiven = body.name !== undefined && body.name !== null;
  const name = nameGiven || !body.email ? readText(body, 'name', 60, errors) : undefined;
  if (errors.length) fail(errors);
  return { name, email };
};

// { email } shares the trip with that account through this member; { email: null } stops sharing.
const validateMemberLink = (req) => {
  const body = bodyOf(req);
  if (!('email' in body)) fail(['email is required: an email address, or null to stop sharing']);
  if (body.email === null) return { email: null };
  const errors = [];
  const email = readOptionalEmail(body, errors);
  if (errors.length) fail(errors);
  return { email };
};

// How the expense is split, in one of three ways:
//   neither field      -> equally between every member of the trip
//   splitAmong: [ids]  -> equally between these members
//   shares: [{ memberId, amount }] -> exact amounts, which must add up to the expense amount
const readSplit = (body, amount, errors) => {
  const { splitAmong, shares } = body;
  if (splitAmong !== undefined && shares !== undefined) {
    errors.push('send either splitAmong or shares, not both');
    return undefined;
  }
  if (splitAmong !== undefined) {
    if (!Array.isArray(splitAmong) || !splitAmong.length || splitAmong.length > MAX_SHARES || !splitAmong.every(isId)) {
      errors.push(`splitAmong must be a list of 1 to ${MAX_SHARES} member IDs`);
    } else if (new Set(splitAmong).size !== splitAmong.length) {
      errors.push('splitAmong must not contain duplicates');
    } else {
      return { kind: 'even', memberIds: splitAmong };
    }
    return undefined;
  }
  if (shares !== undefined) {
    const valid =
      Array.isArray(shares) &&
      shares.length >= 1 &&
      shares.length <= MAX_SHARES &&
      shares.every((s) => s && typeof s === 'object' && isId(s.memberId) && isMoney(s.amount, { allowZero: true }));
    if (!valid) {
      errors.push(`shares must be a list of 1 to ${MAX_SHARES} { memberId, amount } with amounts of at most 2 decimals`);
    } else if (new Set(shares.map((s) => s.memberId)).size !== shares.length) {
      errors.push('shares must not list a member twice');
    } else if (amount !== undefined && shares.reduce((sum, s) => sum + Math.round(s.amount * 100), 0) !== Math.round(amount * 100)) {
      errors.push('shares must add up to amount');
    } else {
      return { kind: 'exact', shares: shares.map((s) => ({ memberId: s.memberId, amount: s.amount })) };
    }
    return undefined;
  }
  return { kind: 'everyone' };
};

const validateExpense = (req) => {
  const body = bodyOf(req);
  const errors = [];
  const title = readText(body, 'title', 120, errors);

  let { amount } = body;
  if (!isMoney(amount)) {
    errors.push(`amount must be a number above 0 and at most ${MAX_AMOUNT}, with at most 2 decimals`);
    amount = undefined;
  }

  const currency = body.currency === undefined ? 'USD' : body.currency;
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) {
    errors.push('currency must be a 3-letter code such as USD or JPY');
  }

  const category = body.category === undefined ? 'other' : body.category;
  if (!EXPENSE_CATEGORIES.includes(category)) {
    errors.push(`category must be one of: ${EXPENSE_CATEGORIES.join(', ')}`);
  }

  if (!isRealDate(body.spentOn)) errors.push('spentOn must be a valid date in YYYY-MM-DD format');
  if (!isId(body.paidBy)) errors.push('paidBy is required and must be a member ID');

  const split = readSplit(body, amount, errors);
  if (errors.length) fail(errors);
  return { title, amount, currency, category, spentOn: body.spentOn, paidBy: body.paidBy, split };
};

const validateExpenseFilters = (req) => {
  const errors = [];
  const category = readQueryText(req.query, 'category', errors);
  if (category && !EXPENSE_CATEGORIES.includes(category)) {
    errors.push(`category must be one of: ${EXPENSE_CATEGORIES.join(', ')}`);
  }
  if (errors.length) fail(errors);
  return { category };
};

const validateMemberId = (req) => readIdParam(req, 'memberId');
const validateExpenseId = (req) => readIdParam(req, 'expenseId');

module.exports = {
  validateMember,
  validateMemberLink,
  validateExpense,
  validateExpenseFilters,
  validateMemberId,
  validateExpenseId,
  validateNearby,
  validateLocate,
  validateTrip,
  validateOptionalFlightId,
  validateFlightId,
  validateTripFlightId,
  validateTripId,
  validateTripIds,
  validateChecklistItemId,
  validateChecklistItems,
  validateChecklistUpdate,
  validateIncludeItems,
  validateDayNumber,
  validateItemId,
  validateTripFilters,
  validateNewItem,
  validateItemOrder,
  validatePlaceFilters,
};
