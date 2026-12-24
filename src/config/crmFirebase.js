const admin = require("firebase-admin");

const APP_NAME = "crmApp";

function getApp() {
  try {
    return admin.app(APP_NAME);
  } catch (e) {
    const serviceAccount = {
      type: process.env.CRM_FIREBASE_TYPE,
      project_id: process.env.CRM_FIREBASE_PROJECT_ID,
      private_key_id: process.env.CRM_FIREBASE_PRIVATE_KEY_ID,
      private_key: (process.env.CRM_FIREBASE_PRIVATE_KEY || "").replace(
        /\\n/g,
        "\n"
      ),
      client_email: process.env.CRM_FIREBASE_CLIENT_EMAIL,
      client_id: process.env.CRM_FIREBASE_CLIENT_ID,
      auth_uri: process.env.CRM_FIREBASE_AUTH_URI,
      token_uri: process.env.CRM_FIREBASE_TOKEN_URI,
      auth_provider_x509_cert_url:
        process.env.CRM_FIREBASE_AUTH_PROVIDER_CERT_URL,
      client_x509_cert_url: process.env.CRM_FIREBASE_CLIENT_CERT_URL,
    };

    return admin.initializeApp(
      {
        credential: admin.credential.cert(serviceAccount),
        storageBucket: process.env.CRM_FIREBASE_STORAGE_BUCKET,
      },
      APP_NAME
    );
  }
}

// Connects on the first call, so APIs that don't need this project start faster.
function getCrmDb() {
  return getApp().firestore();
}

module.exports = { getCrmDb };
