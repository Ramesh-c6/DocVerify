const QRCode = require('qrcode');
const { config } = require('../config/env');

function buildVerifyUrl(documentId) {
  return `${config.appBaseUrl}/verify/${encodeURIComponent(documentId)}`;
}

async function generateQrDataUrl(documentId) {
  const verifyUrl = buildVerifyUrl(documentId);
  const dataUrl = await QRCode.toDataURL(verifyUrl, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 320,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
  return { dataUrl, verifyUrl };
}

async function generateQrPngBuffer(documentId) {
  const verifyUrl = buildVerifyUrl(documentId);
  const buffer = await QRCode.toBuffer(verifyUrl, {
    type: 'png',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 400,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
  return { buffer, verifyUrl };
}

module.exports = { buildVerifyUrl, generateQrDataUrl, generateQrPngBuffer };
