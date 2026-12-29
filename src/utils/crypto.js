const crypto = require('crypto');
const { config } = require('../config/env');

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // excludes ambiguous 0,O,1,I

function randomChars(length) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ID_ALPHABET[crypto.randomInt(0, ID_ALPHABET.length)];
  }
  return out;
}

function generateDocumentId() {
  const year = new Date().getUTCFullYear();
  return `DV-${year}-${randomChars(8)}`;
}

function generateDigitalId(prefix = 'UID') {
  return `${prefix}-${randomChars(8)}`;
}

function generateShareToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function generateStorageKey() {
  return `${crypto.randomUUID()}.enc`;
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function encryptBuffer(buffer) {
  const iv = crypto.randomBytes(12); // standard GCM 96-bit IV
  const cipher = crypto.createCipheriv('aes-256-gcm', config.encryptionKeyBuffer, iv);
  const ciphertext = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext,
    ivHex: iv.toString('hex'),
    tagHex: tag.toString('hex'),
  };
}

function decryptBuffer(ciphertext, ivHex, tagHex) {
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.encryptionKeyBuffer, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function detectMimeType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // PDF: %PDF-
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function sanitizeFilename(name) {
  const base = String(name || 'document')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/[\r\n\0]/g, '')
    .trim();
  return base.slice(0, 120) || 'document';
}

function maskName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Verified User';
  return parts
    .map((p) => (p.length <= 2 ? `${p[0]}*` : `${p[0]}${'*'.repeat(Math.min(p.length - 2, 4))}${p[p.length - 1]}`))
    .join(' ');
}

module.exports = {
  generateDocumentId,
  generateDigitalId,
  generateShareToken,
  generateStorageKey,
  sha256Hex,
  encryptBuffer,
  decryptBuffer,
  detectMimeType,
  sanitizeFilename,
  maskName,
};
