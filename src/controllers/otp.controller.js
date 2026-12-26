const otpService = require("../services/otp.service");
const { signAuthToken } = require("../utils/auth.token");
const { OtpError } = require("../utils/otp.error");

function sendFailure(res, error, fallbackMessage) {
  if (error instanceof OtpError) {
    return res
      .status(error.status)
      .json({ success: false, message: error.message });
  }
  console.error("OTP error:", error);
  return res.status(500).json({ success: false, message: fallbackMessage });
}

function createOtpControllers(service) {
  async function sendOtpController(req, res) {
    try {
      const { phone, role } = req.body;
      if (!phone || !role)
        return res
          .status(400)
          .json({ success: false, message: "Phone and role are required" });

      await service.sendOTP(phone, role);
      return res
        .status(200)
        .json({ success: true, message: "OTP sent successfully" });
    } catch (error) {
      return sendFailure(res, error, "Could not send OTP. Please try again.");
    }
  }

  async function verifyOtpController(req, res) {
    try {
      const { phone, role, otp } = req.body;
      if (!phone || !role || !otp)
        return res.status(400).json({
          success: false,
          message: "Phone, role, and OTP are required",
        });

      const verified = await service.verifyOTP(phone, role, otp);
      const token = signAuthToken({
        phone: verified.phone,
        docId: verified.docId,
        role: verified.role,
      });
      if (!token) {
        console.warn(
          "AUTH_TOKEN_SECRET is not configured; verify-otp succeeded without issuing a session token."
        );
      }

      const payload = {
        success: true,
        message: "OTP verified successfully",
      };
      if (token) {
        payload.token = token;
      }

      return res.status(200).json(payload);
    } catch (error) {
      return sendFailure(res, error, "Could not verify OTP. Please try again.");
    }
  }

  async function sendOtpControllerV2(req, res) {
    try {
      const { phone, role } = req.body;
      if (!phone || !role)
        return res
          .status(400)
          .json({ success: false, message: "Phone and role are required" });

      await service.sendOTPV2(phone, role);
      return res
        .status(200)
        .json({ success: true, message: "OTP sent successfully" });
    } catch (error) {
      return sendFailure(res, error, "Could not send OTP. Please try again.");
    }
  }

  async function verifyOtpControllerV2(req, res) {
    try {
      const { phone, role, otp } = req.body;
      if (!phone || !role || !otp)
        return res.status(400).json({
          success: false,
          message: "Phone, role, and OTP are required",
        });

      const verified = await service.verifyOTPV2(phone, role, otp);
      const token = signAuthToken({
        phone: verified.phone,
        docId: verified.docId,
        role: verified.role,
      });
      if (!token) {
        console.warn(
          "AUTH_TOKEN_SECRET is not configured; verify-otp/v2 succeeded without issuing a session token."
        );
      }

      const payload = {
        success: true,
        message: "OTP verified successfully",
      };
      if (token) {
        payload.token = token;
      }

      return res.status(200).json(payload);
    } catch (error) {
      return sendFailure(res, error, "Could not verify OTP. Please try again.");
    }
  }

  return {
    sendOtpController,
    verifyOtpController,
    sendOtpControllerV2,
    verifyOtpControllerV2,
  };
}

const defaultControllers = createOtpControllers(otpService);

module.exports = {
  createOtpControllers,
  sendOtpController: defaultControllers.sendOtpController,
  verifyOtpController: defaultControllers.verifyOtpController,
  sendOtpControllerV2: defaultControllers.sendOtpControllerV2,
  verifyOtpControllerV2: defaultControllers.verifyOtpControllerV2,
};
