const express = require("express");
const router = express.Router();
const closedApi = require("../middleware/closedApi");

const {
  createScheduledNotification,
  getDueScheduledNotifications,
  updateScheduledNotificationStatus,
} = require("../controllers/scheduled.notification.controller");

// From Flutter app
router.post("/schedule", createScheduledNotification);

// From Cloud Scheduler / Cloud Function
router.get("/schedule/due", closedApi, getDueScheduledNotifications);

// Update after send (sent / failed)
router.post("/schedule/status", closedApi, updateScheduledNotificationStatus);

module.exports = router;
