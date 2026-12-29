const multer = require('multer');
const { config } = require('../config/env');

const ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxFileSizeBytes,
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_MIMES.has(file.mimetype)) {
      const err = new Error('Only PDF, PNG, JPEG, and WebP files are allowed.');
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
});

module.exports = { upload, ALLOWED_MIMES };
