// controllers/clientWeekCountController.js
const { db } = require("../config/firebase");
const { createTimedCache } = require("../utils/timed.cache");

const COUNT_CACHE_MS = 5 * 60 * 1000;

async function countClientsByWeek() {
  const snapshot = await db
    .collection("login_users")
    .where("role", "==", "client")
    .select("start_date") // the count needs no other field
    .get();

  const counts = { first_week: 0, second_week: 0, third_week: 0, fourth_week: 0 };
  snapshot.docs.forEach((doc) => {
    const startDate = doc.data().start_date;
    if (!startDate) return;

    const day = new Date(startDate).getDate();
    if (day <= 7) counts.first_week += 1;
    else if (day <= 14) counts.second_week += 1;
    else if (day <= 21) counts.third_week += 1;
    else counts.fourth_week += 1; // also dates that can't be read
  });
  return counts;
}

// This reads every client, so the result is reused for a few minutes.
const getCounts = createTimedCache(countClientsByWeek, COUNT_CACHE_MS);

exports.getWeeklyClientCount = async (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      total_clients_by_week: await getCounts(),
    });
  } catch (error) {
    console.error("Error fetching weekly client count:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
};
