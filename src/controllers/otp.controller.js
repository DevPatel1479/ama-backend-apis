const otpService = require("../services/otp.service");
const { signAuthToken } = require("../utils/auth.token");
const { publicErrorMessage } = require("../utils/public.error");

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
      console.error("OTP send failed:", error.message);
      return res.status(500).json({
        success: false,
        message: publicErrorMessage(
          error,
          "Could not send the OTP. Please try again."
        ),
      });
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
      console.error("OTP verify failed:", error.message);
      return res.status(400).json({
        success: false,
        message: publicErrorMessage(
          error,
          "Could not verify the OTP. Please try again."
        ),
      });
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
      console.error("OTP send failed:", error.message);
      return res.status(500).json({
        success: false,
        message: publicErrorMessage(
          error,
          "Could not send the OTP. Please try again."
        ),
      });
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
      console.error("OTP verify failed:", error.message);
      return res.status(400).json({
        success: false,
        message: publicErrorMessage(
          error,
          "Could not verify the OTP. Please try again."
        ),
      });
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
