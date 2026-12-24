const { db } = require("../config/firebase");
const { clampLimit } = require("../utils/page.limit");
const {
  sendAnswerNotificationBackground,
} = require("../services/notification.service");
// POST: Create a new question
const createQuestion = async (req, res) => {
  try {
    const { userId, userName, userRole, phone, profileImgUrl, content } =
      req.body;

    if (!userId || !content) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const newQuestionRef = db.collection("questions").doc();

    const unixTimestamp = Date.now(); // ✅ Universal Unix timestamp in ms (UTC)

    const questionData = {
      userId,
      userName,
      userRole,
      phone,
      profileImgUrl: profileImgUrl || null,
      content,
      timestamp: unixTimestamp, // ✅ stored as Unix timestamp
      answer: null,
    };

    await newQuestionRef.set(questionData);

    res.status(201).json({ id: newQuestionRef.id, ...questionData });
  } catch (error) {
    console.error("Error creating question:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
};

const createQuestionV2 = async (req, res) => {
  try {
    const {
      userId,
      userName,
      userRole,
      phone,
      profileImgUrl,
      content,
      selected_service,
    } = req.body;

    if (!userId || !content) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const newQuestionRef = db.collection("questions").doc();

    const unixTimestamp = Date.now(); // ✅ Universal Unix timestamp in ms (UTC)

    const questionData = {
      userId,
      userName,
      userRole,
      phone,
      profileImgUrl: profileImgUrl || null,
      content,
      timestamp: unixTimestamp, // ✅ stored as Unix timestamp
      answer: null,
      selected_service,
    };

    await newQuestionRef.set(questionData);

    res.status(201).json({ id: newQuestionRef.id, ...questionData });
  } catch (error) {
    console.error("Error creating question:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
};

// GET: Fetch all questions with pagination
const getQuestions = async (req, res) => {
  try {
    const { limit = 10, lastVisible } = req.query;

    let query = db
      .collection("questions")
      .orderBy("timestamp", "desc")
      .limit(clampLimit(limit));

    if (lastVisible) {
      const lastDoc = await db.collection("questions").doc(lastVisible).get();
      if (lastDoc.exists) {
        query = query.startAfter(lastDoc.data().timestamp);
      }
    }

    const snapshot = await query.get();
    const questions = [];

    snapshot.forEach((doc) => {
      questions.push({ id: doc.id, ...doc.data() });
    });

    res.json({
      questions,
      lastVisible:
        snapshot.docs.length > 0
          ? snapshot.docs[snapshot.docs.length - 1].id
          : null,
    });
  } catch (error) {
    console.error("Error fetching questions:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
};

const getUserQuestions = async (req, res) => {
  try {
    const { userId } = req.params;
    const { limit = 10, lastVisible } = req.query;

    let query = db
      .collection("questions")
      .where("userId", "==", userId)
      .orderBy("timestamp", "desc")
      .limit(clampLimit(limit));

    // ✅ Pagination using Unix timestamp
    if (lastVisible) {
      const lastTimestamp = Number(lastVisible); // convert query param to number
      query = query.startAfter(lastTimestamp);
    }

    const snapshot = await query.get();
    const questions = [];

    snapshot.forEach((doc) => {
      questions.push({ id: doc.id, ...doc.data() });
    });

    // Send back the last timestamp for next pagination
    const newLastVisible =
      snapshot.docs.length > 0
        ? snapshot.docs[snapshot.docs.length - 1].data().timestamp
        : null;

    res.json({
      questions,
      lastVisible: newLastVisible,
    });
  } catch (error) {
    console.error("Error fetching user questions:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
};

// POST: Add or update an answer to a question
const createAddAnswerHandler =
  ({ getDb, notify }) =>
  async (req, res) => {
    try {
      const { questionId } = req.params;
      const { content, answeredBy, role, questionOwnerPhone } = req.body;

      if (!questionId || !content || !answeredBy || !role) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      const firestore = getDb();
      const questionRef = firestore.collection("questions").doc(questionId);
      const questionSnapshot = await questionRef.get();

      if (!questionSnapshot.exists) {
        return res.status(404).json({ error: "Question not found" });
      }

      const questionData = questionSnapshot.data() || {};
      const phone = String(
        questionOwnerPhone || questionData.phone || ""
      ).trim();
      const userRole = String(questionData.userRole || "user").trim() || "user";

      const unixTimestamp = Date.now(); // Universal Unix timestamp

      const answerData = {
        content,
        answered_by: answeredBy,
        role,
        timestamp: unixTimestamp,
      };

      await questionRef.update({ answer: answerData });

      if (phone) {
        try {
          await notify({
            phone,
            answered_by: answeredBy,
            answer_content: content,
            user_role: userRole,
            questionId: questionId,
          });
        } catch (notifyErr) {
          console.warn(
            "Non-blocking answer notification error:",
            notifyErr?.message || notifyErr
          );
        }
      }

      return res
        .status(200)
        .json({ message: "Answer added successfully", answer: answerData });
    } catch (error) {
      console.error("Error adding answer:", error);
      return res.status(500).json({ error: "Internal Server Error" });
    }
  };

const addAnswer = createAddAnswerHandler({
  getDb: () => db,
  notify: sendAnswerNotificationBackground,
});

// GET: Search questions by content with pagination
const searchQuestions = async (req, res) => {
  try {
    const { term, limit = 10, lastVisible } = req.query;

    if (!term || term.trim() === "") {
      return res.status(400).json({
        error: "Search term is required",
      });
    }

    const searchTerm = term.toLowerCase();

    let query = db
      .collection("questions")
      .orderBy("content")
      .where("content", ">=", searchTerm)
      .where("content", "<=", searchTerm + "\uf8ff")
      .limit(clampLimit(limit));

    // Pagination support
    if (lastVisible) {
      const lastDoc = await db.collection("questions").doc(lastVisible).get();

      if (lastDoc.exists) {
        query = query.startAfter(lastDoc.data().content);
      }
    }

    const snapshot = await query.get();

    if (snapshot.empty) {
      return res.status(404).json({
        questions: [],
        lastVisible: null,
        message: "No matching questions found",
      });
    }

    const questions = [];

    snapshot.forEach((doc) => {
      questions.push({
        id: doc.id,
        ...doc.data(),
      });
    });

    const newLastVisible =
      snapshot.docs.length > 0
        ? snapshot.docs[snapshot.docs.length - 1].id
        : null;

    res.json({
      questions,
      lastVisible: newLastVisible,
    });
  } catch (error) {
    console.error("Error searching questions:", error);
    res.status(500).json({
      error: "Internal Server Error",
    });
  }
};

module.exports = {
  createAddAnswerHandler,
  createQuestion,
  createQuestionV2,
  getQuestions,
  getUserQuestions,
  addAnswer,
  searchQuestions,
};
