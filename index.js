const express = require("express");
const helmet = require("helmet");
const app = express();
// Security headers. The resource policy stays off so any website already using
// this API keeps working.
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(express.json()); // parse application/json
app.use(express.urlencoded({ extended: true }));

require("dotenv").config({ path: ".env.local" });
const registerRoutes = require("./src/routes/register.route");
const loginRoutes = require("./src/routes/login.route");
const otpRoutes = require("./src/routes/otp.route");
const clearOtpRoute = require("./src/routes/clear.otp.route");
const fileRoutes = require("./src/routes/file.routes");
const questionRoutes = require("./src/routes/question.routes");
const addCommentsRoutes = require("./src/routes/add.comments.route");
const replyRoute = require("./src/routes/reply.route");
const userProfileRoute = require("./src/routes/get.user.profile.route");
const userQueryRoutes = require("./src/routes/user.query.routes");
const fcmRoutes = require("./src/routes/fcm.routes");
const notificationRoutes = require("./src/routes/notification.routes");
const profilePhotoRoutes = require("./src/routes/profile.photo.routes");
const userRaiseQueryRoutes = require("./src/routes/query.routes");
const resolvedQueryRoutes = require("./src/routes/resolve.query.routes");
const clientRoutes = require("./src/routes/client.route");
const addTopicRoutes = require("./src/routes/add.topic.route");
const advocateNotificationRoutes = require("./src/routes/advocate.notification.route");
const feedbackRoutes = require("./src/routes/feedback.routes");
const fileDisputeRoutes = require("./src/routes/file.dispute.routes");
const leadRoutes = require("./src/routes/lead.routes");
const teamRoutes = require("./src/routes/team.routes");
const imageRoutes = require("./src/routes/image.routes");
const loginStatusRoutes = require("./src/routes/login.status.routes");
const scheduledNotificationRoutes = require("./src/routes/scheduled.notification.routes");
const schedulerExecutorRoutes = require("./src/routes/scheduler.routes");
const amaLeadsRoutes = require("./src/routes/amaLeads.routes");
const billCutLeadsRoutes = require("./src/routes/billCutLeads.routes");
const updateQueryRemarksRoutes = require("./src/routes/update.query.remarks.routes");
const accountRoutes = require("./src/routes/account.routes");

app.use("/api", registerRoutes);
app.use("/api", loginRoutes);
app.use("/api", clearOtpRoute);
app.use("/api", fileRoutes);
app.use("/api/question", questionRoutes);
app.use("/api/question/comment", addCommentsRoutes);
app.use("/api", userProfileRoute);
app.use("/api/otp", otpRoutes);
app.use("/api/reply", replyRoute);
app.use("/api", userQueryRoutes);
app.use("/api/fcm", fcmRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/profile", profilePhotoRoutes);
app.use("/api/query/", userRaiseQueryRoutes);
app.use("/api/query/", resolvedQueryRoutes);
app.use("/api/clients", clientRoutes);
app.use("/api", addTopicRoutes);
app.use("/api/notification/advocate", advocateNotificationRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api", fileDisputeRoutes);
app.use("/api/leads", leadRoutes);
app.use("/api/team", teamRoutes);
app.use("/api/images", imageRoutes);
app.use("/api", loginStatusRoutes);
app.use("/api/notifications", scheduledNotificationRoutes);
app.use("/api/notif/scheduler", schedulerExecutorRoutes);
app.use("/api", amaLeadsRoutes);
app.use("/api", billCutLeadsRoutes);
app.use("/api", updateQueryRemarksRoutes);
app.use("/api/account", accountRoutes);
// ✅ Error handler for Multer file size limits
app.use((err, req, res, next) => {
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      success: false,
      message: "File size exceeds 3MB limit.",
    });
  }

  // Request-parsing errors can quote the request itself (phone, OTP), so log only
  // their type.
  console.error("Unhandled error:", err.type || err);
  return res.status(500).json({
    success: false,
    message: "Internal server error.",
  });
});

if (require.main === module) {
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => console.log(`Server is running on port ${PORT}`));
}

module.exports = app;
