const express = require("express");
const {
  raiseQuery,
  getQueries,
  raiseQueryV2,
  getQueriesV2,
} = require("../controllers/raise.user.query.controller");

const router = express.Router();
const closedApi = require("../middleware/closedApi");

router.post("/raise-query", raiseQuery);
router.get("/get-query", getQueries);

router.post("/raise-query/v2", closedApi, raiseQueryV2);
router.get("/get-query/v2", closedApi, getQueriesV2);

module.exports = router;
