const express = require("express");
const router = express.Router();
const closedApi = require("../middleware/closedApi");
const { assignWeekTopicToClients } = require("../controllers/assign.week.topic.controller");

router.post("/assign-week-topic", closedApi, assignWeekTopicToClients);

module.exports = router;
