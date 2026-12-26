// src/routes/reply.route.js
const express = require('express');
const router = express.Router();
const closedApi = require('../middleware/closedApi');
const { addReplyController } = require('../controllers/reply.controller');
const { voteReplyController } = require('../controllers/vote.reply.controller');
const { paginateRepliesController } = require('../controllers/paginate.replies.controller');
const { removeVoteReplyController } = require('../controllers/remove.vote.reply.controller');

// POST /api/reply/:questionId/:commentId
router.post('/:questionId/:commentId', closedApi, addReplyController);
router.get('/:questionId/:commentId', closedApi, paginateRepliesController);
router.patch('/:questionId/:commentId/:replyId/vote', closedApi, voteReplyController);
router.patch('/:questionId/:commentId/:replyId/vote/remove', closedApi, removeVoteReplyController);

module.exports = router;
