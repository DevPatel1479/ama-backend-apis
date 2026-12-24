const { normalizeTenDigitPhone } = require("./auth.token");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_LENGTHS = {
  name: 100,
  email: 254,
  state: 100,
  source: 500,
  query: 5000,
};

function isBlank(value) {
  return typeof value !== "string" || value.trim() === "";
}

/**
 * Returns a message describing the first problem, or null when the details are
 * valid. `withCountryCode` is for the v2 API, which sends the full number.
 */
function getRegistrationError(body, { withCountryCode = false } = {}) {
  const { name, email, phone } = body;

  if (isBlank(name)) return "Name is required";
  if (isBlank(email) || !EMAIL_PATTERN.test(email.trim())) {
    return "A valid email address is required";
  }

  const phoneIsValid = withCountryCode
    ? /^\d{10,15}$/.test(String(phone ?? ""))
    : /^\d{10}$/.test(normalizeTenDigitPhone(phone));
  if (!phoneIsValid) return "A valid phone number is required";

  for (const [field, max] of Object.entries(MAX_LENGTHS)) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") return `Invalid ${field}`;
    if (value.length > max) {
      return `${field} must be ${max} characters or fewer`;
    }
  }

  return null;
}

module.exports = { getRegistrationError };
