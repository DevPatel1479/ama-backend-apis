// controllers/assignWeekTopicController.js
const MAX_BATCH_OPS = 450; // Safely below Firestore's 500-operation batch limit

function createAssignWeekTopicHandler(getDb) {
  return async function assignWeekTopicToClients(req, res) {
    try {
      const db = getDb();
      const baseQuery = db
        .collection("login_users")
        .where("role", "==", "client");
      const snapshot =
        typeof baseQuery.select === "function"
          ? await baseQuery.select("start_date").get()
          : await baseQuery.get();

      if (snapshot.empty) {
        return res.status(200).json({
          success: true,
          message: "No client documents found",
          total_updated: 0,
        });
      }

      const updates = [];
      snapshot.forEach((doc) => {
        const data = doc.data() || {};
        const startDateStr = data.start_date;
        if (!startDateStr) return;

        const startDate = new Date(startDateStr);
        if (Number.isNaN(startDate.getTime())) return;

        const day = startDate.getDate();
        let week_topic = "";
        if (day <= 7) week_topic = "first_week";
        else if (day <= 14) week_topic = "second_week";
        else if (day <= 21) week_topic = "third_week";
        else week_topic = "fourth_week";

        updates.push({
          ref: db.collection("login_users").doc(doc.id),
          week_topic,
        });
      });

      // Commit updates in chunks safely below Firestore's 500-write batch limit
      let batchesCommitted = 0;
      for (let i = 0; i < updates.length; i += MAX_BATCH_OPS) {
        const chunk = updates.slice(i, i + MAX_BATCH_OPS);
        const batch = db.batch();
        for (const item of chunk) {
          batch.update(item.ref, { week_topic: item.week_topic });
        }
        await batch.commit();
        batchesCommitted++;
      }

      return res.status(200).json({
        success: true,
        message: "Week topic assigned successfully to clients",
        total_updated: updates.length,
        batches_committed: batchesCommitted,
      });
    } catch (error) {
      console.error("Error assigning week topics:", error);
      return res.status(500).json({
        success: false,
        error: "Failed to assign week topics",
      });
    }
  };
}

const assignWeekTopicToClients = createAssignWeekTopicHandler(
  () => require("../config/firebase").db
);

module.exports = {
  MAX_BATCH_OPS,
  createAssignWeekTopicHandler,
  assignWeekTopicToClients,
};
