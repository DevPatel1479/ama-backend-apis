const {
  isDeletedUser,
  normalizeTenDigitPhone,
} = require("../utils/auth.token");
const {
  getReviewDemoConfig,
  isReviewDemoPhone,
  sanitizeDemoRole,
} = require("../utils/review.demo");

const WEEK_ORDER = {
  1: "first_week",
  2: "second_week",
  3: "third_week",
  4: "fourth_week",
};

function computeWeekTopic(startDateStr, fallbackTopic = "") {
  if (!startDateStr) return fallbackTopic || "";
  const startDate = new Date(startDateStr);
  if (Number.isNaN(startDate.getTime())) return fallbackTopic || "";
  const dayOfMonth = startDate.getDate();
  const weekNum =
    dayOfMonth <= 7 ? 1 : dayOfMonth <= 14 ? 2 : dayOfMonth <= 21 ? 3 : 4;
  return WEEK_ORDER[weekNum] || fallbackTopic || "";
}

function createLoginHandlers(getDb) {
  async function resolveReviewDemoLogin(phoneQueryValue) {
    const demoCfg = getReviewDemoConfig();
    if (!demoCfg) return null;

    let name = demoCfg.name;
    let email = demoCfg.email;
    let role = demoCfg.role;
    let weekTopic = "";

    try {
      const db = getDb();
      const snapshot = await db
        .collection("login_users")
        .where("phone", "==", phoneQueryValue)
        .limit(1)
        .get();

      if (!snapshot.empty) {
        const data = snapshot.docs[0].data() || {};
        if (!isDeletedUser(data)) {
          role = sanitizeDemoRole(data.role, demoCfg.role);
          if (data.name) name = String(data.name);
          if (data.email) email = String(data.email);
          weekTopic = computeWeekTopic(data.start_date, data.week_topic || "");
        }
      }
    } catch (_) {
      // Fall back cleanly to env-defined reviewer demo metadata
    }

    return {
      role,
      name,
      email,
      week_topic: weekTopic,
    };
  }

  async function loginUser(req, res) {
    try {
      const { phone } = req.body;

      if (!phone) {
        return res.status(400).json({ error: "Phone number is required" });
      }

      const cleanPhone = normalizeTenDigitPhone(phone);

      if (isReviewDemoPhone(cleanPhone)) {
        const demoPayload = await resolveReviewDemoLogin(`91${cleanPhone}`);
        if (demoPayload) {
          return res.status(200).json(demoPayload);
        }
      }

      const db = getDb();
      const snapshot = await db
        .collection("login_users")
        .where("phone", "==", `91${cleanPhone}`)
        .limit(1)
        .get();

      if (snapshot.empty) {
        return res
          .status(404)
          .json({ error: "User with this phone number not found" });
      }

      const userDoc = snapshot.docs[0];
      const data = userDoc.data() || {};

      if (isDeletedUser(data)) {
        return res.status(403).json({
          success: false,
          error: "This account has been deleted.",
          message: "This account has been deleted.",
        });
      }

      const weekTopic = computeWeekTopic(data.start_date, data.week_topic || "");
      const role = data.role || "unknown";
      const name = data.name || "N/A";
      const email = data.email || "N/A";

      return res.status(200).json({
        role,
        name,
        email,
        week_topic: weekTopic,
      });
    } catch (error) {
      console.error("Login error:", error);
      return res.status(500).json({ error: "Internal server error" });
    }
  }

  async function loginUserV2(req, res) {
    try {
      const { phone } = req.body;

      if (!phone) {
        return res.status(400).json({ error: "Phone number is required" });
      }

      if (isReviewDemoPhone(phone)) {
        const demoPayload = await resolveReviewDemoLogin(`${phone}`);
        if (demoPayload) {
          return res.status(200).json(demoPayload);
        }
      }

      const db = getDb();
      const snapshot = await db
        .collection("login_users")
        .where("phone", "==", `${phone}`)
        .limit(1)
        .get();

      if (snapshot.empty) {
        return res
          .status(404)
          .json({ error: "User with this phone number not found" });
      }

      const userDoc = snapshot.docs[0];
      const data = userDoc.data() || {};

      if (isDeletedUser(data)) {
        return res.status(403).json({
          success: false,
          error: "This account has been deleted.",
          message: "This account has been deleted.",
        });
      }

      const weekTopic = computeWeekTopic(data.start_date, data.week_topic || "");
      const role = data.role || "unknown";
      const name = data.name || "N/A";
      const email = data.email || "N/A";

      return res.status(200).json({
        role,
        name,
        email,
        week_topic: weekTopic,
      });
    } catch (error) {
      console.error("Login error:", error);
      return res.status(500).json({ error: "Internal server error" });
    }
  }

  return { loginUser, loginUserV2 };
}

const defaultHandlers = createLoginHandlers(
  () => require("../config/firebase").db
);

module.exports = {
  createLoginHandlers,
  loginUser: defaultHandlers.loginUser,
  loginUserV2: defaultHandlers.loginUserV2,
};
