const express = require("express");
const router = express.Router();
const closedApi = require("../middleware/closedApi");
const { loginUser, loginUserV2 } = require("../controllers/login.controller");

router.post("/login", loginUser);
router.post("/login/v2", closedApi, loginUserV2);
module.exports = router;
