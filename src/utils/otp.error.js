/** An OTP failure whose message is safe to show to the user. */
class OtpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "OtpError";
    this.status = status;
  }
}

module.exports = { OtpError };
