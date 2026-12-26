const crypto = require("crypto");
const { getAuthSecret } = require("../utils/auth.token");
const { OtpError } = require("../utils/otp.error");

// Private to the backend. Firestore rules must never expose this collection.
const OTP_COLLECTION = "login_otps";

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_WRONG_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 30 * 1000; // matches the app's resend timer
const SEND_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_SENDS_PER_WINDOW = 10;

const NEW_OTP_NEEDED = "OTP has expired. Please request a new OTP.";
const TOO_MANY_ATTEMPTS = "Too many wrong attempts. Please request a new OTP.";

function generateOTP() {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Server-only key for hashing. A 6-digit code can be cracked from its hash and
 * salt alone, so hashing must never happen without a secret. The Firebase key
 * is the fallback because the backend cannot run without it.
 */
function getHashKey() {
  const key = getAuthSecret() || (process.env.FIREBASE_PRIVATE_KEY || "").trim();
  if (!key) {
    throw new Error("No server secret is configured for hashing OTPs");
  }
  return key;
}

function hashOTP(docId, otp, salt) {
  return crypto
    .createHmac("sha256", `${getHashKey()}:${salt}`)
    .update(`${docId}:${otp}`)
    .digest("hex");
}

function sameHash(a, b) {
  const left = Buffer.from(String(a), "utf8");
  const right = Buffer.from(String(b), "utf8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Creates a new OTP for `docId`, replacing any earlier one, and returns it so
 * it can be sent. Throws a 429 when codes are requested too often.
 */
async function issueOTP(db, docId, nowMs = Date.now()) {
  const ref = db.collection(OTP_COLLECTION).doc(docId);
  const otp = generateOTP();
  const salt = crypto.randomBytes(16).toString("hex");

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const previous = (snap.exists && snap.data()) || {};

    const waitMs = (previous.last_sent_at_ms || 0) + RESEND_COOLDOWN_MS - nowMs;
    if (waitMs > 0) {
      throw new OtpError(
        429,
        `Please wait ${Math.ceil(waitMs / 1000)} seconds before requesting another OTP.`
      );
    }

    const windowActive =
      nowMs - (previous.window_started_at_ms || 0) < SEND_WINDOW_MS;
    const sentInWindow = windowActive ? previous.sent_in_window || 0 : 0;
    if (sentInWindow >= MAX_SENDS_PER_WINDOW) {
      throw new OtpError(
        429,
        "Too many OTP requests today. Please try again later."
      );
    }

    tx.set(ref, {
      otp_hash: hashOTP(docId, otp, salt),
      salt,
      expires_at_ms: nowMs + OTP_TTL_MS,
      wrong_attempts: 0,
      last_sent_at_ms: nowMs,
      window_started_at_ms: windowActive
        ? previous.window_started_at_ms
        : nowMs,
      sent_in_window: sentInWindow + 1,
    });
  });

  return otp;
}

/**
 * Lets the user retry straight away when the message could not be sent. The
 * code itself stays valid in case the message was only slow to arrive.
 */
async function releaseFailedSend(db, docId, sentAtMs) {
  const ref = db.collection(OTP_COLLECTION).doc(docId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const data = snap.data() || {};
    if (data.last_sent_at_ms !== sentAtMs) return; // a newer code was issued
    tx.set(ref, {
      ...data,
      last_sent_at_ms: 0,
      sent_in_window: Math.max((data.sent_in_window || 0) - 1, 0),
    });
  });
}

/**
 * Checks `inputOtp` and uses the code up. Throws when it is wrong, expired,
 * already used or guessed too many times.
 */
async function consumeOTP(db, docId, inputOtp, nowMs = Date.now()) {
  const candidate = String(inputOtp || "").trim();
  const ref = db.collection(OTP_COLLECTION).doc(docId);

  // The outcome is returned, not thrown, so a wrong attempt is still saved.
  const failure = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = (snap.exists && snap.data()) || {};
    if (!data.otp_hash || nowMs >= (data.expires_at_ms || 0)) {
      return new OtpError(400, NEW_OTP_NEEDED);
    }

    const cleared = { ...data, otp_hash: null, salt: null };
    if (sameHash(hashOTP(docId, candidate, data.salt), data.otp_hash)) {
      tx.set(ref, cleared);
      return null;
    }

    const wrongAttempts = (data.wrong_attempts || 0) + 1;
    if (wrongAttempts >= MAX_WRONG_ATTEMPTS) {
      tx.set(ref, { ...cleared, wrong_attempts: wrongAttempts });
      return new OtpError(429, TOO_MANY_ATTEMPTS);
    }
    tx.set(ref, { ...data, wrong_attempts: wrongAttempts });
    return new OtpError(400, "Invalid OTP");
  });

  if (failure) throw failure;
}

module.exports = {
  OTP_COLLECTION,
  OTP_TTL_MS,
  MAX_WRONG_ATTEMPTS,
  RESEND_COOLDOWN_MS,
  SEND_WINDOW_MS,
  MAX_SENDS_PER_WINDOW,
  issueOTP,
  releaseFailedSend,
  consumeOTP,
};
