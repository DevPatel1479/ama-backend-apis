const {
  isDeletedUser,
  normalizeTenDigitPhone,
} = require("../utils/auth.token");

function createUpdateLoginStatusHandler(getDb) {
  return async function updateLoginStatus(req, res) {
    try {
      const { phone, logout } = req.body;

      if (!phone) {
        return res.status(400).json({
          success: false,
          message: "Phone number is required",
        });
      }

      const cleanPhone = normalizeTenDigitPhone(phone);
      if (!/^\d{10,15}$/.test(cleanPhone)) {
        return res.status(400).json({
          success: false,
          message: "Valid phone number is required",
        });
      }

      const phoneWith91 = `91${cleanPhone}`;
      const isLoggedIn = logout === true ? false : true;

      const db = getDb();
      const userRef = db.collection("login_users").doc(phoneWith91);
      const snap = await userRef.get();

      // Prevent creating broken partial "ghost" docs in login_users
      if (!snap.exists || isDeletedUser(snap.data())) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      await userRef.update({
        isLoggedIn,
        updatedAt: new Date(),
      });

      return res.status(200).json({
        success: true,
        phone: phoneWith91,
        isLoggedIn,
      });
    } catch (error) {
      console.error("Login status update error:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  };
}

const updateLoginStatus = createUpdateLoginStatusHandler(
  () => require("../config/firebase").db
);

module.exports = {
  createUpdateLoginStatusHandler,
  updateLoginStatus,
};
