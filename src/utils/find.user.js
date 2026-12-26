// Finds a user by full phone number (with 91). User records are normally saved
// under that number, so it is looked up directly first.
async function findUserByPhone(db, phone) {
  const users = db.collection("login_users");

  // Anything but digits could point Firestore at a different path.
  if (/^\d+$/.test(phone)) {
    const direct = await users.doc(phone).get();
    if (direct.exists && direct.data().phone === phone) return direct;
  }

  const snapshot = await users.where("phone", "==", phone).limit(1).get();
  return snapshot.empty ? null : snapshot.docs[0];
}

module.exports = { findUserByPhone };
