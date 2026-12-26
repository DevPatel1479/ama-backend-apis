const express = require("express");
const router = express.Router();
const closedApi = require("../middleware/closedApi");
const {
  registerUser,
  registerUserV2,
} = require("../controllers/register.controller");

router.post("/register", registerUser);
router.post("/register/v2", closedApi, registerUserV2);

module.exports = router;
