// Error messages that are safe to show to the person using the app. Anything
// else (database, WhatsApp or storage errors) stays in the server logs.
const PUBLIC_MESSAGES = new Set([
  "User not found",
  "Invalid OTP",
  "This account has been deleted.",
  "Comment not found",
]);

function publicErrorMessage(error, fallback) {
  const message = error && error.message;
  return PUBLIC_MESSAGES.has(message) ? message : fallback;
}

module.exports = { publicErrorMessage };
