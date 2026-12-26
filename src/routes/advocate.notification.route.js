const express = require("express");
const router = express.Router();
const closedApi = require("../middleware/closedApi");

const {
  sendNotificationToAllAdvocates,
  sendNotificationToAllAdvocatesV2,
} = require("../controllers/advocate.notification.controller");

router.post("/send", sendNotificationToAllAdvocates);

router.post("/send/v2", closedApi, sendNotificationToAllAdvocatesV2);

module.exports = router;
