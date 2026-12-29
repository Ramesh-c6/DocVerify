const rateLimit = require('express-rate-limit');

const isTest = process.env.NODE_ENV === 'test';

function makeLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max: isTest ? 1000 : max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: message },
  });
}

const authLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many authentication attempts. Please try again later.',
});

const verifyLimiter = makeLimiter({
  windowMs: 60 * 1000,
  max: 60,
  message: 'Too many verification requests. Please slow down.',
});

const shareUnlockLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many passcode attempts. Please try again in 15 minutes.',
});

module.exports = { authLimiter, verifyLimiter, shareUnlockLimiter };
