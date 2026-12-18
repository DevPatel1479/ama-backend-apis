const crypto = require("crypto");
const { normalizeTenDigitPhone } = require("./auth.token");

const ALLOWED_DEMO_ROLES = new Set(["user", "client"]);

function sanitizeDemoRole(rawRole, fallback = "user") {
  const normalized = String(rawRole || "")
    .trim()
    .toLowerCase();
  if (ALLOWED_DEMO_ROLES.has(normalized)) {
    return normalized;
  }
  const normalizedFallback = String(fallback || "user")
    .trim()
    .toLowerCase();
  return ALLOWED_DEMO_ROLES.has(normalizedFallback)
    ? normalizedFallback
    : "user";
}

/**
 * Returns validated reviewer demo configuration from environment variables,
 * or null whenever REVIEW_DEMO_ENABLED is not "true" or required values are
 * missing/malformed. Never falls back to hardcoded credentials.
 */
function getReviewDemoConfig() {
  const enabled =
    String(process.env.REVIEW_DEMO_ENABLED || "")
      .trim()
      .toLowerCase() === "true";
  if (!enabled) return null;

  const phone = normalizeTenDigitPhone(process.env.REVIEW_DEMO_PHONE);
  if (!/^\d{10}$/.test(phone)) return null;

  const otp = String(process.env.REVIEW_DEMO_OTP || "").trim();
  if (!/^\d{6}$/.test(otp)) return null;

  const role = sanitizeDemoRole(process.env.REVIEW_DEMO_ROLE, "user");
  const name =
    String(process.env.REVIEW_DEMO_NAME || "App Reviewer").trim() ||
    "App Reviewer";
  const email =
    String(
      process.env.REVIEW_DEMO_EMAIL || "reviewer@amalegalsolutions.com"
    ).trim() || "reviewer@amalegalsolutions.com";

  return {
    phone,
    docId: `91${phone}`,
    otp,
    role,
    name,
    email,
  };
}

function isReviewDemoPhone(rawPhone) {
  const cfg = getReviewDemoConfig();
  if (!cfg) return false;
  return normalizeTenDigitPhone(rawPhone) === cfg.phone;
}

function verifyReviewDemoOtp(rawPhone, inputOtp) {
  const cfg = getReviewDemoConfig();
  if (!cfg) return false;
  if (normalizeTenDigitPhone(rawPhone) !== cfg.phone) return false;

  const candidate = String(inputOtp || "").trim();
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(cfg.otp, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  ALLOWED_DEMO_ROLES,
  sanitizeDemoRole,
  getReviewDemoConfig,
  isReviewDemoPhone,
  verifyReviewDemoOtp,
};
