const COMMENTS_DELETE_BATCH_SIZE = 450;

function createDeleteQuestionHandler(getDb) {
  return async function deleteQuestion(req, res) {
    try {
      const { questionId, role } = req.body;

      // Role check
      if (role !== "admin") {
        return res.status(401).json({
          success: false,
          message: "Unauthenticated: Admin access required",
        });
      }

      if (!questionId) {
        return res.status(400).json({
          success: false,
          message: "Question ID is required",
        });
      }

      const db = getDb();
      const questionRef = db.collection("questions").doc(questionId);

      // Check existence
      const questionSnap = await questionRef.get();

      if (!questionSnap.exists) {
        return res.status(404).json({
          success: false,
          message: "Question not found",
        });
      }

      // Cascade delete comments subcollection in bounded batches so no orphan docs remain
      const commentsCol = questionRef.collection("comments");
      let deletedComments = 0;
      while (true) {
        const commentsSnap = await commentsCol
          .limit(COMMENTS_DELETE_BATCH_SIZE)
          .get();
        if (commentsSnap.empty) break;

        const batch = db.batch();
        commentsSnap.docs.forEach((doc) => {
          batch.delete(doc.ref);
        });
        await batch.commit();
        deletedComments += commentsSnap.docs.length;

        if (commentsSnap.docs.length < COMMENTS_DELETE_BATCH_SIZE) {
          break;
        }
      }

      await questionRef.delete();

      return res.status(200).json({
        success: true,
        message: "Question deleted successfully",
        questionId,
        deletedComments,
      });
    } catch (error) {
      console.error("Delete Question Error:", error);

      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  };
}

const deleteQuestion = createDeleteQuestionHandler(
  () => require("../config/firebase").db
);

module.exports = {
  COMMENTS_DELETE_BATCH_SIZE,
  createDeleteQuestionHandler,
  deleteQuestion,
};
