const multer = require("multer");
const {
  isDeletedUser,
  normalizeTenDigitPhone,
} = require("../utils/auth.token");

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

// Multer setup
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
}).single("profile_photo"); // field name in request

// Helper to check required fields
const validateFields = (reqBody, requiredFields) => {
  const missing = requiredFields.filter((field) => !reqBody?.[field]);
  if (missing.length > 0) {
    return `Missing required field(s): ${missing.join(", ")}`;
  }
  return null;
};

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

function createProfileUploadController({ getDb, getBucket, uploadMiddleware }) {
  const runUpload = uploadMiddleware || upload;

  async function handlePhotoUpload(
    req,
    res,
    { use91DocPrefix, deleteOldFirst, missingFileMessage }
  ) {
    try {
      const missingFieldsMessage = validateFields(req.body, ["phone", "role"]);
      if (missingFieldsMessage) {
        return res
          .status(400)
          .json({ success: false, message: missingFieldsMessage });
      }

      if (!req.file) {
        return res
          .status(400)
          .json({ success: false, message: missingFileMessage });
      }

      const mime = String(req.file.mimetype || "").toLowerCase();
      if (mime && !ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
        return res.status(400).json({
          success: false,
          message: "Unsupported image format. Please upload JPG, PNG, or WebP.",
        });
      }

      const { phone } = req.body;
      const cleanPhone = normalizeTenDigitPhone(phone);
      if (!/^\d{10,15}$/.test(cleanPhone)) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid phone number" });
      }

      const docName = use91DocPrefix ? `91${cleanPhone}` : `${cleanPhone}`;
      const db = getDb();
      const docRef = db.collection("login_users").doc(docName);
      const doc = await docRef.get();

      // Verify user exists BEFORE modifying or deleting anything in GCS
      if (!doc.exists || isDeletedUser(doc.data())) {
        return res
          .status(404)
          .json({ success: false, message: "User not found" });
      }

      const bucket = getBucket();
      const file = bucket.file(cleanPhone);

      if (deleteOldFirst) {
        const [exists] = await file.exists();
        if (exists) {
          await file.delete();
        }
      }

      await uploadBufferToFile(file, req.file.buffer, req.file.mimetype);
      await file.makePublic();

      const url = `https://storage.googleapis.com/${bucket.name}/${file.name}`;
      await docRef.update({ profile_img: url });

      return res.status(200).json({ success: true, profile_img: url });
    } catch (error) {
      console.error("Profile photo upload/update error:", error);
      if (!res.headersSent) {
        return res
          .status(500)
          .json({ success: false, message: "Failed to save profile photo" });
      }
    }
  }

  const uploadProfilePhoto = (req, res) => {
    runUpload(req, res, async (err) => {
      if (err) {
        return res.status(400).json({ success: false, message: err.message });
      }
      await handlePhotoUpload(req, res, {
        use91DocPrefix: true,
        deleteOldFirst: false,
        missingFileMessage: "Profile photo is required",
      });
    });
  };

  const updateProfilePhoto = (req, res) => {
    runUpload(req, res, async (err) => {
      if (err) {
        return res.status(400).json({ success: false, message: err.message });
      }
      await handlePhotoUpload(req, res, {
        use91DocPrefix: true,
        deleteOldFirst: true,
        missingFileMessage: "New profile photo is required",
      });
    });
  };

  const getProfilePhoto = async (req, res) => {
    try {
      const { phone, role } = req.body;

      if (!phone || !role) {
        return res.status(400).json({
          success: false,
          message: "Both phone and role are required",
        });
      }

      const cleanPhone = normalizeTenDigitPhone(phone);
      const docName = `91${cleanPhone}`;
      const db = getDb();
      const docRef = db.collection("login_users").doc(docName);
      const doc = await docRef.get();

      if (!doc.exists || isDeletedUser(doc.data())) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const data = doc.data();
      const profileImg = data?.profile_img;

      if (!profileImg) {
        return res.status(404).json({
          success: false,
          message: "Profile photo not uploaded yet",
        });
      }

      return res.status(200).json({
        success: true,
        profile_img: profileImg,
      });
    } catch (error) {
      console.error("Error fetching profile photo:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  };

  const uploadProfilePhotoV2 = (req, res) => {
    runUpload(req, res, async (err) => {
      if (err) {
        return res.status(400).json({ success: false, message: err.message });
      }
      await handlePhotoUpload(req, res, {
        use91DocPrefix: false,
        deleteOldFirst: false,
        missingFileMessage: "Profile photo is required",
      });
    });
  };

  const updateProfilePhotoV2 = (req, res) => {
    runUpload(req, res, async (err) => {
      if (err) {
        return res.status(400).json({ success: false, message: err.message });
      }
      await handlePhotoUpload(req, res, {
        use91DocPrefix: false,
        deleteOldFirst: true,
        missingFileMessage: "New profile photo is required",
      });
    });
  };

  const getProfilePhotoV2 = async (req, res) => {
    try {
      const { phone, role } = req.body;

      if (!phone || !role) {
        return res.status(400).json({
          success: false,
          message: "Both phone and role are required",
        });
      }

      const docName = `${phone}`;
      const db = getDb();
      const docRef = db.collection("login_users").doc(docName);
      const doc = await docRef.get();

      if (!doc.exists || isDeletedUser(doc.data())) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const data = doc.data();
      const profileImg = data?.profile_img;

      if (!profileImg) {
        return res.status(404).json({
          success: false,
          message: "Profile photo not uploaded yet",
        });
      }

      return res.status(200).json({
        success: true,
        profile_img: profileImg,
      });
    } catch (error) {
      console.error("Error fetching profile photo:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  };

  return {
    uploadProfilePhoto,
    updateProfilePhoto,
    getProfilePhoto,
    uploadProfilePhotoV2,
    updateProfilePhotoV2,
    getProfilePhotoV2,
  };
}

const defaultController = createProfileUploadController({
  getDb: () => require("../config/firebase").db,
  getBucket: () => require("../config/firebase").bucket,
});

module.exports = {
  createProfileUploadController,
  uploadProfilePhoto: defaultController.uploadProfilePhoto,
  updateProfilePhoto: defaultController.updateProfilePhoto,
  getProfilePhoto: defaultController.getProfilePhoto,
  uploadProfilePhotoV2: defaultController.uploadProfilePhotoV2,
  updateProfilePhotoV2: defaultController.updateProfilePhotoV2,
  getProfilePhotoV2: defaultController.getProfilePhotoV2,
};
