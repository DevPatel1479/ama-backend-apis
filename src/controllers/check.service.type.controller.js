// controllers/checkServiceTypeController.js

const { db } = require("../config/firebase");
const { findUserByPhone } = require("../utils/find.user");

exports.checkServiceType = async (req, res) => {
  try {
    const { phone } = req.query;

    // Validate phone number
    if (!phone) {
      return res.status(400).json({
        success: false,
        message: "Phone number is required.",
        isLoanSettlement: false,
      });
    }

    const userDoc = await findUserByPhone(db, `91${phone}`);

    // User not found
    if (!userDoc) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
        isLoanSettlement: false,
      });
    }

    const userData = userDoc.data();
    const serviceType = userData.service_type || "";

    return res.status(200).json({
      success: true,
      message: "Service type fetched successfully.",
      isLoanSettlement: serviceType === "loan settlement",
      serviceType,
    });
  } catch (error) {
    console.error("🔥 Error checking service type:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error while checking service type.",
      isLoanSettlement: false,
    });
  }
};
