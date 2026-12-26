// routes/file.dispute.routes.js
const express = require("express");
const router = express.Router();
const closedApi = require("../middleware/closedApi");
const {
  fileDispute,
  fileDisputeV2,
} = require("../controllers/file.dispute.controller");

// POST /api/file-dispute
router.post("/file-dispute", fileDispute);

router.post("/file-dispute/v2", closedApi, fileDisputeV2);
module.exports = router;
