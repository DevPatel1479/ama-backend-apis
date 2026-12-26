const { FieldValue } = require("firebase-admin/firestore");
const {
  isDeletedUser,
  normalizeTenDigitPhone,
} = require("../utils/auth.token");
const { isReviewDemoPhone } = require("../utils/review.demo");
const { OTP_COLLECTION } = require("../services/otp.store");

const MAX_REASON_LENGTH = 1000;

function createDeleteAccountController({ getDb, getBucket, serverTimestamp }) {
  return async function deleteAccount(req, res) {
    try {
      const auth = req.auth;
      if (!auth || !auth.docId || !auth.phone) {
        return res.status(401).json({
          success: false,
          message: "Authentication required. Please log in again.",
        });
      }

      const rawConfirmation = String(req.body?.confirmation || "").trim();
      if (rawConfirmation !== "DELETE") {
        return res.status(400).json({
          success: false,
          message: 'Please type "DELETE" to confirm account deletion.',
        });
      }

      const rawReason = String(req.body?.reason || "").trim();
      if (!rawReason) {
        return res.status(400).json({
          success: false,
          message: "Please provide a reason for deleting your account.",
        });
      }

      const reason = rawReason.slice(0, MAX_REASON_LENGTH);

      // For the configured Store Reviewer Demo account, complete the deletion
      // response cleanly without permanently locking out future store reviewers.
      if (auth.isDemo === true || isReviewDemoPhone(auth.phone)) {
        return res.status(200).json({
          success: true,
          message: "Your account has been permanently deleted.",
          isDemo: true,
        });
      }

      const db = getDb();
      const userRef = db.collection("login_users").doc(auth.docId);
      const userSnap = await userRef.get();

      if (!userSnap.exists) {
        return res.status(404).json({
          success: false,
          message: "Account not found.",
        });
      }

      const userData = userSnap.data() || {};
      if (isDeletedUser(userData)) {
        return res.status(200).json({
          success: true,
          message: "Your account has already been deleted.",
        });
      }

      const ts = serverTimestamp();
      const nowEpochSec = Math.floor(Date.now() / 1000);
      const requestRef = db.collection("account_deletion_requests").doc();

      const batch = db.batch();
      batch.set(requestRef, {
        request_id: requestRef.id,
        user_id: auth.docId,
        phone: String(userData.phone || auth.docId),
        role: String(userData.role || auth.role || "user").trim().toLowerCase(),
        name: String(userData.name || ""),
        email: String(userData.email || ""),
        reason,
        status: "completed",
        requested_at: ts,
        deleted_at: ts,
      });

      batch.update(userRef, {
        status: "deleted",
        isDeleted: true,
        isLoggedIn: false,
        deleted_at: ts,
        updated_at: nowEpochSec,
        deletion_reason: reason,
        fcm_token: "",
        otp: "",
        profile_img: "",
        name: "Deleted User",
        email: "",
      });

      await batch.commit();

      // Best-effort removal of the private login-code record
      try {
        await db.collection(OTP_COLLECTION).doc(auth.docId).delete();
      } catch (otpError) {
        console.warn(
          "Non-blocking login-code cleanup failed during account deletion:",
          otpError?.message || otpError
        );
      }

      // Best-effort removal of stored profile photo in amalegal-app bucket
      const safePhotoName = normalizeTenDigitPhone(auth.phone);
      if (/^\d{10,15}$/.test(safePhotoName) && typeof getBucket === "function") {
        try {
          const bucket = getBucket();
          if (bucket) {
            const file = bucket.file(safePhotoName);
            const [exists] = await file.exists();
            if (exists) {
              await file.delete();
            }
          }
        } catch (storageError) {
          console.warn(
            "Non-blocking profile photo cleanup failed during account deletion:",
            storageError?.message || storageError
          );
        }
      }

      return res.status(200).json({
        success: true,
        message: "Your account has been permanently deleted.",
        requestId: requestRef.id,
      });
    } catch (error) {
      console.error("Account deletion error:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to delete account right now. Please try again.",
      });
    }
  };
}

const deleteAccount = createDeleteAccountController({
  getDb: () => require("../config/firebase").db,
  getBucket: () => require("../config/firebase").bucket,
  serverTimestamp: () => FieldValue.serverTimestamp(),
});

module.exports = {
  createDeleteAccountController,
  deleteAccount,
};
