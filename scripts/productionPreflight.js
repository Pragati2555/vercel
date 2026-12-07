require('dotenv').config();
const fs = require('fs');
const path = require('path');

const blockers = [];
const warnings = [];
if (process.env.NODE_ENV !== 'production') {
  blockers.push('Set NODE_ENV=production in the deployment environment.');
}
const requireValue = (name) => {
  const value = process.env[name]?.trim();
  if (!value) blockers.push(`Set ${name} in the deployment environment.`);
  return value;
};

const mongoUri = requireValue('MONGO_URI');
if (mongoUri) {
  try {
    const parsed = new URL(mongoUri);
    if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) {
      blockers.push('MONGO_URI must use the mongodb or mongodb+srv protocol.');
    }
    if (decodeURIComponent(parsed.pathname).toLowerCase().endsWith('_test')) {
      blockers.push('MONGO_URI must not point to the acceptance-test database.');
    }
  } catch {
    blockers.push('MONGO_URI is not a valid MongoDB connection URI.');
  }
}

const jwtSecret = requireValue('JWT_SECRET');
if (jwtSecret && (jwtSecret.length < 32 || jwtSecret.startsWith('REPLACE_WITH_'))) {
  blockers.push('JWT_SECRET must be a unique value with at least 32 characters.');
}

const clientUrl = requireValue('CLIENT_URL');
if (clientUrl && clientUrl.split(',').some((origin) => {
  try {
    return new URL(origin.trim()).protocol !== 'https:';
  } catch {
    return true;
  }
})) {
  blockers.push('Every CLIENT_URL origin must be a valid HTTPS URL.');
}

const serviceAccountPath = requireValue('FIREBASE_SERVICE_ACCOUNT_PATH');
if (serviceAccountPath) {
  const absolutePath = path.resolve(serviceAccountPath);
  if (!fs.existsSync(absolutePath)) {
    blockers.push('FIREBASE_SERVICE_ACCOUNT_PATH does not point to a readable local file.');
  } else {
    try {
      const account = JSON.parse(fs.readFileSync(absolutePath, 'utf8'));
      if (account.type !== 'service_account' || !account.project_id || !account.client_email || !account.private_key) {
        blockers.push('Firebase service-account file is missing required fields.');
      }
    } catch {
      blockers.push('Firebase service-account file is not valid JSON.');
    }
  }
}

const frontendEnvPath = path.resolve(__dirname, '..', '..', 'Frontend', '.env.production');
const frontendEnv = fs.existsSync(frontendEnvPath) ? fs.readFileSync(frontendEnvPath, 'utf8') : '';
const frontendApiUrl = process.env.VITE_API_BASE_URL
  || frontendEnv.match(/^VITE_API_BASE_URL=(.*)$/m)?.[1]?.trim().replace(/^["']|["']$/g, '');
if (!frontendApiUrl) {
  blockers.push('Set VITE_API_BASE_URL for the production frontend.');
} else {
  try {
    if (new URL(frontendApiUrl).protocol !== 'https:') blockers.push('VITE_API_BASE_URL must use HTTPS.');
  } catch {
    blockers.push('VITE_API_BASE_URL is not a valid URL.');
  }
}

const androidRoot = path.resolve(__dirname, '..', '..', 'PartnerAndroid');
const firebaseAndroidConfig = path.join(androidRoot, 'app', 'google-services.json');
if (!fs.existsSync(firebaseAndroidConfig)) {
  blockers.push('Add the production Firebase Android google-services.json locally.');
}
const localPropertiesPath = path.join(androidRoot, 'local.properties');
const localProperties = fs.existsSync(localPropertiesPath)
  ? fs.readFileSync(localPropertiesPath, 'utf8')
  : '';
if (!/^MAPS_API_KEY=.+$/m.test(localProperties)) {
  blockers.push('Set MAPS_API_KEY in PartnerAndroid/local.properties.');
}

warnings.push('Installation evidence currently uses local /uploads storage; production needs private, persistent media storage and retention controls.');

if (blockers.length) {
  console.error('Production preflight failed:');
  blockers.forEach((blocker) => console.error(`- ${blocker}`));
} else {
  console.log('Production configuration preflight passed.');
}
warnings.forEach((warning) => console.warn(`WARNING: ${warning}`));
process.exitCode = blockers.length ? 1 : 0;
