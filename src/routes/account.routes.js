const express = require("express");
const router = express.Router();
const { requireAuth } = require("../middleware/requireAuth");
const { deleteAccount } = require("../controllers/account.delete.controller");

router.post("/delete", requireAuth, deleteAccount);

module.exports = router;
