const { getCrmDb } = require("../config/crmFirebase");

exports.getUserCompleteInfo = async (req, res) => {
  const { phone } = req.body;
  try {
    const snapshot = await getCrmDb()
      .collection("clients")
      .where("phone", "==", phone)
      .limit(1)
      .get();

    if (snapshot.empty) {
      return res.status(404).json({
        success: false,
        message: "No such user found",
      });
    }

    const docSnap = snapshot.docs[0];
    return res.status(200).json({
      success: true,
      message: "User information fetched successfully",
      data: docSnap.data(),
    });
  } catch (error) {
    console.error("Error fetching profile:", error);
    return res.status(500).json({
      success: false,
      message: "Something went wrong",
    });
  }
};
