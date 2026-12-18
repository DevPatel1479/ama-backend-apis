const crypto = require("crypto");

const DEFAULT_TOKEN_TTL_SECONDS = 60 * 24 * 60 * 60; // 60 days (matches app session)

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return buf
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(segment) {
  if (typeof segment !== "string" || !segment) return null;
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + "=".repeat(padding), "base64").toString("utf8");
}

function getAuthSecret() {
  const secret = (process.env.AUTH_TOKEN_SECRET || "").trim();
  return secret.length >= 16 ? secret : null;
}

function normalizeTenDigitPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return digits.slice(1);
  }
  return digits;
}

function isDeletedUser(userData) {
  if (!userData || typeof userData !== "object") return false;
  return (
    userData.isDeleted === true ||
    String(userData.status || "")
      .trim()
      .toLowerCase() === "deleted"
  );
}

/**
 * Signs an HMAC-SHA256 JWT (RFC 7519) using AUTH_TOKEN_SECRET.
 * Returns null if AUTH_TOKEN_SECRET is not configured (never falls back to a hardcoded key).
 */
function signAuthToken({ phone, docId, role }, options = {}) {
  const secret = getAuthSecret();
  if (!secret) return null;

  const ttlSeconds =
    typeof options.ttlSeconds === "number" && options.ttlSeconds > 0
      ? Math.floor(options.ttlSeconds)
      : DEFAULT_TOKEN_TTL_SECONDS;

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: String(docId),
      phone: normalizeTenDigitPhone(phone),
      docId: String(docId),
      role: String(role || "user").trim().toLowerCase(),
      iat: nowSec,
      exp: nowSec + ttlSeconds,
    })
  );

  const signingInput = `${header}.${payload}`;
  const signature = base64UrlEncode(
    crypto.createHmac("sha256", secret).update(signingInput).digest()
  );

  return `${signingInput}.${signature}`;
}

/**
 * Verifies an HMAC-SHA256 JWT. Returns decoded payload or null on any failure.
 */
function verifyAuthToken(token) {
  const secret = getAuthSecret();
  if (!secret || typeof token !== "string") return null;

  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;

  const [headerSeg, payloadSeg, sigSeg] = parts;
  if (!headerSeg || !payloadSeg || !sigSeg) return null;

  try {
    const header = JSON.parse(base64UrlDecode(headerSeg) || "null");
    if (!header || header.alg !== "HS256") return null;

    const expectedSig = base64UrlEncode(
      crypto
        .createHmac("sha256", secret)
        .update(`${headerSeg}.${payloadSeg}`)
        .digest()
    );

    const sigBuf = Buffer.from(sigSeg, "utf8");
    const expectedBuf = Buffer.from(expectedSig, "utf8");
    if (
      sigBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expectedBuf)
    ) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(payloadSeg) || "null");
    if (!payload || typeof payload !== "object") return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
      return null;
    }
    if (!payload.docId || !payload.phone) return null;

    return payload;
  } catch (_) {
    return null;
  }
}

module.exports = {
  DEFAULT_TOKEN_TTL_SECONDS,
  getAuthSecret,
  normalizeTenDigitPhone,
  isDeletedUser,
  signAuthToken,
  verifyAuthToken,
};
