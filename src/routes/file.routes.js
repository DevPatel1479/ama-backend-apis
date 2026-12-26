const express = require('express');
const multer = require('multer');
const { uploadFile } = require('../controllers/file.controller');

const router = express.Router();
const closedApi = require('../middleware/closedApi');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 }, // 3MB
});



router.post('/upload-question-file', closedApi, upload.single('file'), uploadFile);

module.exports = router;
