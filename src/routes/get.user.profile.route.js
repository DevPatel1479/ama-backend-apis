const express = require('express');
const router = express.Router();
const {getUserCompleteInfo}  = require('../controllers/get.user.profile.controller');



router.post("/get-complete-info", getUserCompleteInfo);



module.exports = router;