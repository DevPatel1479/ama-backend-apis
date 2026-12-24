const { db } = require("../config/firebase");
const {
  isDeletedUser,
  normalizeTenDigitPhone,
} = require("../utils/auth.token");
const { getRegistrationError } = require("../utils/registration.validator");

exports.registerUser = async (req, res) => {
  const body = req.body || {};
  const invalid = getRegistrationError(body);
  if (invalid) {
    return res.status(400).json({ success: false, message: invalid });
  }

  const { name, email, phone, state, query, source } = body;
  const cleanPhone = normalizeTenDigitPhone(phone);
  const docId = `91${cleanPhone}`;
  const loginUsersRef = db.collection("login_users").doc(docId);

  try {
    const doc = await loginUsersRef.get();
    if (doc.exists && !isDeletedUser(doc.data())) {
      return res
        .status(409)
        .json({ message: "User already exists. Please sign in." });
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const today = new Date();
    const start_date = today.toISOString().split("T")[0];

    await loginUsersRef.set({
      id: docId,
      name,
      email,
      phone: docId,
      role: "user",
      created_at: timestamp,
      updated_at: timestamp,
      lastOpenedNotificationTime: timestamp,
      status: "active",
      isDeleted: false,
      deleted_at: null,
      deletion_reason: null,
      otp: "",
      fcm_token: "",
      profile_img: "",
      start_date,
      topic: "all_users",
    });

    await db.collection("leads").add({
      name,
      email,
      phone: docId,
      state,
      query: query || null,
      source,

      created_at: timestamp,
    });

    res.status(201).json({ message: "User registered successfully" });
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ error: "Something went wrong." });
  }
};

exports.registerUserV2 = async (req, res) => {
  const body = req.body || {};
  const invalid = getRegistrationError(body, { withCountryCode: true });
  if (invalid) {
    return res.status(400).json({ success: false, message: invalid });
  }

  const { name, email, phone, state, query, source } = body;
  const docId = `${phone}`;
  const loginUsersRef = db.collection("login_users").doc(docId);

  try {
    const doc = await loginUsersRef.get();
    if (doc.exists && !isDeletedUser(doc.data())) {
      return res
        .status(409)
        .json({ message: "User already exists. Please sign in." });
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const today = new Date();
    const start_date = today.toISOString().split("T")[0];

    await loginUsersRef.set({
      id: docId,
      name,
      email,
      phone: `${phone}`,
      role: "user",
      created_at: timestamp,
      updated_at: timestamp,
      lastOpenedNotificationTime: timestamp,
      status: "active",
      isDeleted: false,
      deleted_at: null,
      deletion_reason: null,
      otp: "",
      fcm_token: "",
      profile_img: "",
      start_date,
      topic: "all_users",
    });

    await db.collection("leads").add({
      name,
      email,
      phone: `${phone}`,
      state,
      query: query || null,
      source,

      created_at: timestamp,
    });

    res.status(201).json({ message: "User registered successfully" });
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ error: "Something went wrong." });
  }
};
