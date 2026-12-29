const { ZodError } = require('zod');
const multer = require('multer');

function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    const first = err.errors[0];
    return res.status(400).json({
      error: first ? first.message : 'Validation failed',
      details: err.errors.map((e) => ({ field: e.path.join('.'), message: e.message })),
    });
  }

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'File exceeds the 10 MB size limit.' });
    }
    return res.status(400).json({ error: err.message });
  }

  if (err && err.code === 'P2002') {
    return res.status(409).json({ error: 'A record with this unique value already exists.' });
  }

  if (err && err.code === 'P2025') {
    return res.status(404).json({ error: 'Requested record was not found.' });
  }

  const status = err && Number.isInteger(err.status) ? err.status : 500;
  if (status >= 500) {
    console.error('[Server Error]', err);
  }
  res.status(status).json({
    error: status >= 500 ? 'Internal server error' : err.message || 'Request failed',
  });
}

module.exports = { errorHandler };
