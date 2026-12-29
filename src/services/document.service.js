const fs = require('fs/promises');
const path = require('path');
const { config } = require('../config/env');
const {
  encryptBuffer,
  decryptBuffer,
  sha256Hex,
  generateStorageKey,
} = require('../utils/crypto');
const { logAudit } = require('../utils/audit');

function resolveStoragePath(storageKey) {
  const safeName = path.basename(storageKey);
  const fullPath = path.resolve(config.storageDir, safeName);
  if (!fullPath.startsWith(config.storageDir + path.sep)) {
    throw new Error('Invalid storage path');
  }
  return fullPath;
}

async function ensureStorageDir() {
  await fs.mkdir(config.storageDir, { recursive: true });
}

async function storeEncryptedDocument(buffer) {
  await ensureStorageDir();
  const sha256Hash = sha256Hex(buffer);
  const { ciphertext, ivHex, tagHex } = encryptBuffer(buffer);
  const storageKey = generateStorageKey();
  const fullPath = resolveStoragePath(storageKey);
  await fs.writeFile(fullPath, ciphertext);

  return {
    storageKey,
    encryptionIv: ivHex,
    encryptionTag: tagHex,
    sha256Hash,
    fileSize: buffer.length,
  };
}

async function loadAndVerifyDocument(doc, req = null) {
  try {
    const fullPath = resolveStoragePath(doc.storageKey);
    const ciphertext = await fs.readFile(fullPath);
    const buffer = decryptBuffer(ciphertext, doc.encryptionIv, doc.encryptionTag);
    const currentHash = sha256Hex(buffer);
    const integrityOk = currentHash === doc.sha256Hash;

    if (!integrityOk) {
      await logAudit({
        req,
        action: 'DOCUMENT_TAMPER_DETECTED',
        targetType: 'DOCUMENT',
        targetId: doc.documentId,
        documentId: doc.id,
        details: { expected: doc.sha256Hash.slice(0, 16), actual: currentHash.slice(0, 16) },
      });
    }

    return { buffer, integrityOk };
  } catch (err) {
    await logAudit({
      req,
      action: 'DOCUMENT_TAMPER_DETECTED',
      targetType: 'DOCUMENT',
      targetId: doc.documentId,
      documentId: doc.id,
      details: { reason: err.code === 'ENOENT' ? 'FILE_MISSING' : 'DECRYPTION_FAILED' },
    });
    return { buffer: null, integrityOk: false };
  }
}

async function deleteStoredFile(storageKey) {
  try {
    const fullPath = resolveStoragePath(storageKey);
    await fs.unlink(fullPath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('[Storage] Failed to delete file:', err.message);
    }
  }
}

module.exports = {
  ensureStorageDir,
  storeEncryptedDocument,
  loadAndVerifyDocument,
  deleteStoredFile,
  resolveStoragePath,
};
