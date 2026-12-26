const express = require("express");
const router = express.Router();
const closedApi = require("../middleware/closedApi");

const {
  runScheduledNotifications,
} = require("../controllers/scheduled.worker.controller");

// 🔐 Optional security via header
router.post("/run-scheduler", closedApi, runScheduledNotifications);

module.exports = router;
