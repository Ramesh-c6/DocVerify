require('dotenv').config();
const path = require('path');

const HEX_64 = /^[0-9a-fA-F]{64}$/;

function loadEnv() {
  const jwtSecret = process.env.JWT_SECRET || '';
  const encryptionKey = process.env.FILE_ENCRYPTION_KEY || '';

  if (jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long.');
  }
  if (!HEX_64.test(encryptionKey)) {
    throw new Error('FILE_ENCRYPTION_KEY must be a 64-character hex string (32 bytes for AES-256-GCM).');
  }

  return {
    port: Number(process.env.PORT || 3000),
    nodeEnv: process.env.NODE_ENV || 'development',
    isProd: process.env.NODE_ENV === 'production',
    appBaseUrl: (process.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, ''),
    jwtSecret,
    encryptionKeyBuffer: Buffer.from(encryptionKey, 'hex'),
    storageDir: path.resolve(process.cwd(), process.env.STORAGE_DIR || './storage'),
    maxFileSizeBytes: 10 * 1024 * 1024, // 10 MB
  };
}

const config = loadEnv();

module.exports = { config, loadEnv };
