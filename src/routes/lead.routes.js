const express = require("express");
const router = express.Router();
const closedApi = require("../middleware/closedApi");
const {
  getLeadByPhone,
  updateUserData,
  getLeadByPhoneV2,
  updateUserDataV2,
} = require("../controllers/lead.controller");

// GET /api/leads/:phone
router.get("/:phone", getLeadByPhone);
router.put("/update", updateUserData);
router.get("/:phone/v2", closedApi, getLeadByPhoneV2);
router.put("/update/v2", closedApi, updateUserDataV2);

module.exports = router;
