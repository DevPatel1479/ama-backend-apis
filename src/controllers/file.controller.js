const path = require("path");
const {
  isDeletedUser,
  normalizeTenDigitPhone,
} = require("../utils/auth.token");

function sanitizeFileName(rawName) {
  const base = path.basename(String(rawName || "file"));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
  return cleaned || "file";
}

function uploadBufferToFile(gcsFile, buffer, contentType) {
  return new Promise((resolve, reject) => {
    const stream = gcsFile.createWriteStream({
      metadata: { contentType },
    });
    stream.on("error", reject);
    stream.on("finish", resolve);
    stream.end(buffer);
  });
}

function createFileController({ getDb, getBucket }) {
  async function uploadFile(req, res) {
    try {
      const { phone, role } = req.body;
      const file = req.file;

      if (!phone || !role || !file) {
        return res
          .status(400)
          .json({ success: false, message: "Missing phone, role or file." });
      }

      const cleanPhone = normalizeTenDigitPhone(phone);
      if (!/^\d{10,15}$/.test(cleanPhone)) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid phone number." });
      }

      const db = getDb();
      const userDocId = `91${cleanPhone}`;
      const userDoc = await db.collection("login_users").doc(userDocId).get();

      if (!userDoc.exists || isDeletedUser(userDoc.data())) {
        return res
          .status(403)
          .json({ success: false, message: "User not authorized." });
      }

      const bucket = getBucket();
      const safeName = sanitizeFileName(file.originalname);
      const fileName = `${Date.now()}_${safeName}`;
      const fileUpload = bucket.file(`questions/${fileName}`);

      await uploadBufferToFile(fileUpload, file.buffer, file.mimetype);
      await fileUpload.makePublic();

      const publicUrl = `https://storage.googleapis.com/${bucket.name}/questions/${fileName}`;
      return res.status(200).json({ success: true, url: publicUrl });
    } catch (err) {
      console.error("Firebase Storage upload error:", err);
      if (!res.headersSent) {
        return res
          .status(500)
          .json({ success: false, message: "Upload error." });
      }
    }
  }

  return { uploadFile };
}

const defaultFileController = createFileController({
  getDb: () => require("../config/firebase").db,
  getBucket: () => require("../config/firebase").bucket,
});

module.exports = {
  createFileController,
  sanitizeFileName,
  uploadFile: defaultFileController.uploadFile,
};
