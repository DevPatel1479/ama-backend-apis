const {
  isDeletedUser,
  normalizeTenDigitPhone,
} = require("../utils/auth.token");

function createLeadController(getDb) {
  async function findLeadByPhoneVariants(db, rawPhone, prefer91Prefix) {
    const trimmed = String(rawPhone || "").trim();
    const cleanPhone = normalizeTenDigitPhone(trimmed);
    const phoneWith91 = cleanPhone ? `91${cleanPhone}` : trimmed;

    const candidates = prefer91Prefix
      ? [phoneWith91, cleanPhone, trimmed]
      : [trimmed, phoneWith91, cleanPhone];

    const tried = new Set();
    for (const candidate of candidates) {
      if (!candidate || tried.has(candidate)) continue;
      tried.add(candidate);
      const snap = await db
        .collection("leads")
        .where("phone", "==", candidate)
        .limit(1)
        .get();
      if (!snap.empty) {
        return {
          leadDoc: snap.docs[0],
          matchedPhone: candidate,
          cleanPhone,
          phoneWith91,
        };
      }
    }

    return null;
  }

  // GET /api/leads/:phone
  async function getLeadByPhone(req, res) {
    try {
      const rawPhone = String(req.params.phone || "").trim();

      if (!rawPhone) {
        return res.status(400).json({
          success: false,
          message: "Phone number is required",
        });
      }

      const db = getDb();
      const found = await findLeadByPhoneVariants(db, rawPhone, true);

      if (!found) {
        return res.status(404).json({
          success: false,
          message: "No user found with this phone number",
        });
      }

      const userData = { id: found.leadDoc.id, ...found.leadDoc.data() };

      return res.status(200).json({
        success: true,
        data: userData,
      });
    } catch (error) {
      console.error("Error fetching user:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  }

  // PUT /api/leads/update (handles both 10-digit and 91-prefixed phones atomically)
  async function updateUserData(req, res) {
    try {
      const { phone, name, email, state } = req.body;

      if (!phone) {
        return res.status(400).json({
          success: false,
          message: "Phone number is required for update",
        });
      }

      const leadUpdateData = {};
      const loginUserUpdateData = {};

      if (typeof name === "string" && name.trim()) {
        leadUpdateData.name = name.trim();
        loginUserUpdateData.name = name.trim();
      }
      if (typeof email === "string" && email.trim()) {
        leadUpdateData.email = email.trim();
        loginUserUpdateData.email = email.trim();
      }
      if (typeof state === "string" && state.trim()) {
        // Only update state in leads, not in login_users
        leadUpdateData.state = state.trim();
      }

      if (
        Object.keys(leadUpdateData).length === 0 &&
        Object.keys(loginUserUpdateData).length === 0
      ) {
        return res.status(400).json({
          success: false,
          message: "No valid fields provided for update",
        });
      }

      const db = getDb();
      const found = await findLeadByPhoneVariants(db, phone, true);

      if (!found) {
        return res.status(404).json({
          success: false,
          message: "Lead not found with this phone number",
        });
      }

      const leadRef = db.collection("leads").doc(found.leadDoc.id);
      const loginUserRef = db
        .collection("login_users")
        .doc(found.phoneWith91 || found.matchedPhone);

      let shouldUpdateLoginUser = false;
      if (Object.keys(loginUserUpdateData).length > 0) {
        const loginSnap = await loginUserRef.get();
        if (loginSnap.exists && !isDeletedUser(loginSnap.data())) {
          shouldUpdateLoginUser = true;
        }
      }

      // Atomic batch prevents partial drift between leads and login_users
      const batch = db.batch();
      if (Object.keys(leadUpdateData).length > 0) {
        batch.update(leadRef, leadUpdateData);
      }
      if (shouldUpdateLoginUser) {
        batch.update(loginUserRef, loginUserUpdateData);
      }
      await batch.commit();

      return res.status(200).json({
        success: true,
        message: "User data updated successfully",
        updated: {
          leads: leadUpdateData,
          login_users: shouldUpdateLoginUser ? loginUserUpdateData : {},
        },
      });
    } catch (error) {
      console.error("Error updating user data:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  }

  async function getLeadByPhoneV2(req, res) {
    try {
      const rawPhone = String(req.params.phone || "").trim();

      if (!rawPhone) {
        return res.status(400).json({
          success: false,
          message: "Phone number is required",
        });
      }

      const db = getDb();
      const found = await findLeadByPhoneVariants(db, rawPhone, false);

      if (!found) {
        return res.status(404).json({
          success: false,
          message: "No user found with this phone number",
        });
      }

      const userData = { id: found.leadDoc.id, ...found.leadDoc.data() };

      return res.status(200).json({
        success: true,
        data: userData,
      });
    } catch (error) {
      console.error("Error fetching user:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  }

  async function updateUserDataV2(req, res) {
    return updateUserData(req, res);
  }

  return {
    getLeadByPhone,
    updateUserData,
    getLeadByPhoneV2,
    updateUserDataV2,
  };
}

const defaultLeadController = createLeadController(
  () => require("../config/firebase").db
);

module.exports = {
  createLeadController,
  getLeadByPhone: defaultLeadController.getLeadByPhone,
  updateUserData: defaultLeadController.updateUserData,
  getLeadByPhoneV2: defaultLeadController.getLeadByPhoneV2,
  updateUserDataV2: defaultLeadController.updateUserDataV2,
};
