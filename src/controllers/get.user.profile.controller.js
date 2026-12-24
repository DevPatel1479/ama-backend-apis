const { db } = require("../config/firebase");
const { getCrmDb } = require("../config/crmFirebase");

exports.getUserProfile = async (req, res) => {
  const { role, phone } = req.body;
  if (!role || !phone) {
    return res.status(400).json({
      success: false,
      message: "Role and phone are required",
    });
  }
  const docId = `91${phone}`;
  try {
    const docRef = db.collection("login_users").doc(docId);
    const docSnap = await docRef.get();

    if (!docSnap.exists) {
      return res.status(404).json({
        success: false,
        message: "No such user found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Profile fetched successfully",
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
