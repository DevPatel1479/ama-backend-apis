const {
  isDeletedUser,
  normalizeTenDigitPhone,
} = require("../utils/auth.token");
const {
  getReviewDemoConfig,
  isReviewDemoPhone,
  verifyReviewDemoOtp,
} = require("../utils/review.demo");

function generateOTP() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

async function sendWhatsappOTP(phone, otp) {
  const fetch = (await import("node-fetch")).default;

  // Load WATI credentials from environment
  const apiKey = process.env.WATI_API_KEY;
  const baseUrl = process.env.WATI_BASE_URL || "https://live-mt-server.wati.io";
  const tenantId = process.env.WATI_TENANT_ID || "366071";
  const templateName = process.env.WATI_TEMPLATE_NAME;

  if (!apiKey || !templateName) {
    console.error("Missing WATI API key or template name");
    return;
  }

  let formattedPhone = phone.replace(/\D/g, "");
  if (formattedPhone.length === 10) {
    formattedPhone = `91${formattedPhone}`;
  }

  const url = `${baseUrl}/${tenantId}/api/v1/sendTemplateMessages`;
  const requestBody = {
    template_name: templateName,
    broadcast_name: `OTP_${Date.now()}`,
    receivers: [
      {
        whatsappNumber: formattedPhone,
        customParams: [{ name: "1", value: otp }],
      },
    ],
    channel_number: "",
  };

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`WATI API Error ${response.status}: ${text}`);
  }

  const result = await response.json();
  console.log("WATI API response:", result);
  return result;
}

async function sendWhatsappOTPV2(phone, otp) {
  const fetch = (await import("node-fetch")).default;

  // Load WATI credentials from environment
  const apiKey = process.env.WATI_API_KEY;
  const baseUrl = process.env.WATI_BASE_URL || "https://live-mt-server.wati.io";
  const tenantId = process.env.WATI_TENANT_ID || "366071";
  const templateName = process.env.WATI_TEMPLATE_NAME;

  if (!apiKey || !templateName) {
    console.error("Missing WATI API key or template name");
    return;
  }

  const formattedPhone = phone.replace(/\D/g, "");
  const url = `${baseUrl}/${tenantId}/api/v1/sendTemplateMessages`;
  const requestBody = {
    template_name: templateName,
    broadcast_name: `OTP_${Date.now()}`,
    receivers: [
      {
        whatsappNumber: formattedPhone,
        customParams: [{ name: "1", value: otp }],
      },
    ],
    channel_number: "",
  };

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`WATI API Error ${response.status}: ${text}`);
  }

  const result = await response.json();
  console.log("WATI API response:", result);
  return result;
}

function createOtpService({
  getDb,
  sendWhatsapp = sendWhatsappOTP,
  sendWhatsappV2 = sendWhatsappOTPV2,
}) {
  async function sendOTP(phone, role) {
    const cleanPhone = normalizeTenDigitPhone(phone);

    // Server-side Store Reviewer demo login: skip WATI and never return/write an OTP
    if (isReviewDemoPhone(cleanPhone)) {
      return null;
    }

    const db = getDb();
    const docId = `91${cleanPhone}`;
    const userRef = db.collection("login_users").doc(docId);
    const userSnap = await userRef.get();

    if (!userSnap.exists) {
      throw new Error("User not found");
    }

    if (isDeletedUser(userSnap.data())) {
      throw new Error("This account has been deleted.");
    }

    const otp = generateOTP();
    await userRef.update({ otp });
    await sendWhatsapp(cleanPhone, otp);

    return otp;
  }

  async function verifyOTP(phone, role, inputOtp) {
    const cleanPhone = normalizeTenDigitPhone(phone);

    if (isReviewDemoPhone(cleanPhone)) {
      if (!verifyReviewDemoOtp(cleanPhone, inputOtp)) {
        throw new Error("Invalid OTP");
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

    const db = getDb();
    const docId = `91${cleanPhone}`;
    const userRef = db.collection("login_users").doc(docId);
    const userSnap = await userRef.get();

    if (!userSnap.exists) {
      throw new Error("User not found");
    }

    const userData = userSnap.data() || {};
    if (isDeletedUser(userData)) {
      throw new Error("This account has been deleted.");
    }

    const storedOtp = userData.otp;

    if (!storedOtp || storedOtp !== inputOtp) {
      throw new Error("Invalid OTP");
    }

    await userRef.update({ otp: "" });

    return {
      verified: true,
      phone: cleanPhone,
      docId,
      role: String(userData.role || role || "user").trim().toLowerCase(),
    };
  }

  async function sendOTPV2(phone, role) {
    if (isReviewDemoPhone(phone)) {
      return null;
    }

    const db = getDb();
    const docId = `${phone}`;
    const userRef = db.collection("login_users").doc(docId);
    const userSnap = await userRef.get();

    if (!userSnap.exists) {
      throw new Error("User not found");
    }

    if (isDeletedUser(userSnap.data())) {
      throw new Error("This account has been deleted.");
    }

    const otp = generateOTP();
    await userRef.update({ otp });
    await sendWhatsappV2(phone, otp);

    return otp;
  }

  async function verifyOTPV2(phone, role, inputOtp) {
    if (isReviewDemoPhone(phone)) {
      if (!verifyReviewDemoOtp(phone, inputOtp)) {
        throw new Error("Invalid OTP");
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

    const db = getDb();
    const docId = `${phone}`;
    const userRef = db.collection("login_users").doc(docId);
    const userSnap = await userRef.get();

    if (!userSnap.exists) {
      throw new Error("User not found");
    }

    const userData = userSnap.data() || {};
    if (isDeletedUser(userData)) {
      throw new Error("This account has been deleted.");
    }

    const storedOtp = userData.otp;

    if (!storedOtp || storedOtp !== inputOtp) {
      throw new Error("Invalid OTP");
    }

    await userRef.update({ otp: "" });

    return {
      verified: true,
      phone: normalizeTenDigitPhone(phone),
      docId,
      role: String(userData.role || role || "user").trim().toLowerCase(),
    };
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
