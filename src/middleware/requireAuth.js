const {
  getAuthSecret,
  verifyAuthToken,
  isDeletedUser,
} = require("../utils/auth.token");
const {
  getReviewDemoConfig,
  isReviewDemoPhone,
  sanitizeDemoRole,
} = require("../utils/review.demo");

function createRequireAuth(getDb) {
  return async function requireAuth(req, res, next) {
    if (!getAuthSecret()) {
      console.error(
        "AUTH_TOKEN_SECRET is missing or shorter than 16 characters."
      );
      return res.status(503).json({
        success: false,
        message: "Authentication service is not configured. Please contact support.",
      });
    }

    const authHeader = String(req.headers.authorization || "").trim();
    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Authentication required. Please log in again.",
      });
    }

    const token = authHeader.slice(7).trim();
    const payload = verifyAuthToken(token);
    if (!payload) {
      return res.status(401).json({
        success: false,
        message: "Your session has expired. Please log in again.",
      });
    }

    // Store Reviewer Demo account: allow verified demo JWT even without a Firestore doc
    if (isReviewDemoPhone(payload.phone)) {
      const demoCfg = getReviewDemoConfig();
      if (demoCfg) {
        let userData = {
          name: demoCfg.name,
          email: demoCfg.email,
          phone: demoCfg.docId,
          role: demoCfg.role,
          status: "active",
        };
        try {
          const db = typeof getDb === "function" ? getDb() : getDb;
          const docSnap = await db
            .collection("login_users")
            .doc(demoCfg.docId)
            .get();
          if (docSnap.exists) {
            const existing = docSnap.data() || {};
            if (!isDeletedUser(existing)) {
              userData = {
                ...existing,
                role: sanitizeDemoRole(existing.role, demoCfg.role),
              };
            }
          }
        } catch (_) {
          // Fall back to env-defined demo metadata
        }

        req.auth = {
          phone: demoCfg.phone,
          docId: demoCfg.docId,
          role: sanitizeDemoRole(userData.role, demoCfg.role),
          userData,
          isDemo: true,
        };
        return next();
      }
    }

    try {
      const db = typeof getDb === "function" ? getDb() : getDb;
      const docRef = db.collection("login_users").doc(payload.docId);
      const docSnap = await docRef.get();

      if (!docSnap.exists) {
        return res.status(401).json({
          success: false,
          message: "Account not found. Please log in again.",
        });
      }

      const userData = docSnap.data() || {};
      if (isDeletedUser(userData)) {
        return res.status(401).json({
          success: false,
          message: "This account has already been deleted.",
        });
      }

      req.auth = {
        phone: payload.phone,
        docId: payload.docId,
        role: String(userData.role || payload.role || "user").trim().toLowerCase(),
        userData,
      };
      return next();
    } catch (error) {
      console.error("Auth middleware verification error:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to verify session. Please try again.",
      });
    }
  };
}

const requireAuth = createRequireAuth(() => require("../config/firebase").db);

module.exports = {
  createRequireAuth,
  requireAuth,
};
