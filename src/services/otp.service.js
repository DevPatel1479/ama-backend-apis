const {
  isDeletedUser,
  normalizeTenDigitPhone,
} = require("../utils/auth.token");
const { OtpError } = require("../utils/otp.error");
const {
  getReviewDemoConfig,
  isReviewDemoPhone,
  verifyReviewDemoOtp,
} = require("../utils/review.demo");
const { issueOTP, releaseFailedSend, consumeOTP } = require("./otp.store");

const WATI_TIMEOUT_MS = 12000; // the app gives up after 20 seconds

/** Sends the OTP on WhatsApp. Throws whenever it was not accepted for sending. */
async function sendWhatsappOTP(whatsappNumber, otp) {
  const apiKey = process.env.WATI_API_KEY;
  const baseUrl = process.env.WATI_BASE_URL || "https://live-mt-server.wati.io";
  const tenantId = process.env.WATI_TENANT_ID || "366071";
  const templateName = process.env.WATI_TEMPLATE_NAME;

  if (!apiKey || !templateName) {
    throw new Error("Missing WATI API key or template name");
  }

  const url = `${baseUrl}/${tenantId}/api/v1/sendTemplateMessages`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      template_name: templateName,
      broadcast_name: `OTP_${Date.now()}`,
      receivers: [
        { whatsappNumber, customParams: [{ name: "1", value: otp }] },
      ],
      channel_number: "",
    }),
    signal: AbortSignal.timeout(WATI_TIMEOUT_MS),
  });

  // Response bodies are never logged: they can echo the phone number and OTP.
  if (!response.ok) {
    throw new Error(`WATI API error ${response.status}`);
  }
  const result = await response.json();
  if (result && result.result === false) {
    throw new Error("WATI rejected the message");
  }
}

function createOtpService({
  getDb,
  sendWhatsapp = sendWhatsappOTP,
  nowMs = () => Date.now(),
}) {
  async function loadActiveUser(db, docId) {
    // A "/" would point Firestore at a different path.
    if (!docId || docId.includes("/")) {
      throw new OtpError(404, "User not found");
    }
    const userRef = db.collection("login_users").doc(docId);
    const userSnap = await userRef.get();
    if (!userSnap.exists) {
      throw new OtpError(404, "User not found");
    }
    const userData = userSnap.data() || {};
    if (isDeletedUser(userData)) {
      throw new OtpError(403, "This account has been deleted.");
    }
    return { userRef, userData };
  }

  async function send(docId, whatsappNumber) {
    const db = getDb();
    const { userRef, userData } = await loadActiveUser(db, docId);

    const sentAtMs = nowMs();
    const otp = await issueOTP(db, docId, sentAtMs);

    // Clear any readable code left behind by earlier backend versions.
    if (userData.otp) {
      await userRef.update({ otp: "" });
    }

    try {
      await sendWhatsapp(whatsappNumber, otp);
    } catch (error) {
      console.error("OTP could not be sent:", error?.message || error);
      try {
        await releaseFailedSend(db, docId, sentAtMs);
      } catch (releaseError) {
        console.error(
          "OTP retry could not be unlocked:",
          releaseError?.message || releaseError
        );
      }
      throw new OtpError(502, "Could not send OTP. Please try again.");
    }
  }

  async function verify(docId, phone, role, inputOtp) {
    const db = getDb();
    const { userData } = await loadActiveUser(db, docId);
    await consumeOTP(db, docId, inputOtp, nowMs());

    return {
      verified: true,
      phone,
      docId,
      role: String(userData.role || role || "user").trim().toLowerCase(),
    };
  }

  // Store Reviewer demo login: checked server-side, never sent or stored.
  function verifyDemo(phone, inputOtp) {
    if (!verifyReviewDemoOtp(phone, inputOtp)) {
      throw new OtpError(400, "Invalid OTP");
    }
    const demoCfg = getReviewDemoConfig();
    return {
      verified: true,
      phone: demoCfg.phone,
      docId: demoCfg.docId,
      role: demoCfg.role,
      isDemo: true,
    };
  }

  // v1 takes a 10-digit Indian number.
  async function sendOTP(phone) {
    const cleanPhone = normalizeTenDigitPhone(phone);
    if (isReviewDemoPhone(cleanPhone)) return;
    await send(
      `91${cleanPhone}`,
      cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone
    );
  }

  async function verifyOTP(phone, role, inputOtp) {
    const cleanPhone = normalizeTenDigitPhone(phone);
    if (isReviewDemoPhone(cleanPhone)) return verifyDemo(cleanPhone, inputOtp);
    return verify(`91${cleanPhone}`, cleanPhone, role, inputOtp);
  }

  // v2 takes the number with its country code.
  async function sendOTPV2(phone) {
    if (isReviewDemoPhone(phone)) return;
    await send(`${phone}`, `${phone}`.replace(/\D/g, ""));
  }

  async function verifyOTPV2(phone, role, inputOtp) {
    if (isReviewDemoPhone(phone)) return verifyDemo(phone, inputOtp);
    return verify(`${phone}`, normalizeTenDigitPhone(phone), role, inputOtp);
  }

  return {
    sendOTP,
    verifyOTP,
    sendOTPV2,
    verifyOTPV2,
  };
}

const defaultOtpService = createOtpService({
  getDb: () => require("../config/firebase").db,
});

module.exports = {
  createOtpService,
  sendOTP: defaultOtpService.sendOTP,
  verifyOTP: defaultOtpService.verifyOTP,
  sendOTPV2: defaultOtpService.sendOTPV2,
  verifyOTPV2: defaultOtpService.verifyOTPV2,
};
