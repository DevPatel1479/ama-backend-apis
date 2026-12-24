const { getAmaDb } = require("../config/amaFirebase");
const { clampLimit } = require("../utils/page.limit");

const ROLE_PRIORITY = ["lawyer", "tech", "business_development"];
const TEAM_CACHE_MS = 5 * 60 * 1000;

function createGetTeamMembers(getDb, now = Date.now) {
  let cache = null;

  async function loadTeam() {
    if (cache && now() - cache.loadedAt < TEAM_CACHE_MS) return cache.members;

    const usersRef = getDb().collection("users");
    const snapshots = await Promise.all(
      ROLE_PRIORITY.map((role) =>
        usersRef
          .where("role", "==", role)
          .orderBy("sort", "asc")
          .select("image", "name", "position")
          .get(),
      ),
    );

    const members = snapshots.flatMap((snapshot) =>
      snapshot.docs.map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          image: data.image || "",
          name: data.name || "",
          position: data.position || "",
        };
      }),
    );

    cache = { members, loadedAt: now() };
    return members;
  }

  return async (req, res) => {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = clampLimit(req.query.limit);
      const skip = (page - 1) * limit;

      const members = await loadTeam();
      const total = members.length;

      return res.status(200).json({
        success: true,
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        data: members.slice(skip, skip + limit),
      });
    } catch (error) {
      console.error("🔥 Error fetching team members:", error);
      return res.status(500).json({
        success: false,
        message: "Server error while fetching team data",
      });
    }
  };
}

exports.createGetTeamMembers = createGetTeamMembers;
exports.getTeamMembers = createGetTeamMembers(getAmaDb);
