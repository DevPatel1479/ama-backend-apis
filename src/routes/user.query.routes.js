const express = require("express");
const router = express.Router();
const closedApi = require("../middleware/closedApi");
const { submitUserQuery, getUserQuery, updateUserQueryStatus, getAdminUserQuery, updateAdminUserQueryStatus } = require("../controllers/user.query.controller");

router.post("/submit-user-query", closedApi, submitUserQuery);
router.get("/get-user-query", closedApi, getUserQuery);
router.post("/update-query-status", closedApi, updateUserQueryStatus);
router.get("/get-admin-user-query", closedApi, getAdminUserQuery);
router.post("/update-admin-query-status", closedApi, updateAdminUserQueryStatus);


module.exports = router;