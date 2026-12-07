// Optional Firebase Admin setup. Add service-account JSON path to .env to enable it.
const admin = require('firebase-admin');
const path = require('path');

let firebaseApp = null;
try {
  const servicePath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  if (servicePath) {
    const serviceAccount = require(path.resolve(servicePath));
    firebaseApp = admin.apps.length ? admin.app() : admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
  }
} catch (error) {
  console.error('Firebase initialization failed:', error.message);
}
module.exports = { admin, firebaseApp };
