const jwt = require('jsonwebtoken');
const { config } = require('../config/env');
const { prisma } = require('../config/db');

const SESSION_COOKIE = 'dv_session';

function signSessionToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, tv: user.tokenVersion },
    config.jwtSecret,
    { expiresIn: '24h' }
  );
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/',
  });
}

function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    digitalId: user.digitalId,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    orgName: user.orgName,
    orgType: user.orgType,
    orgVerified: user.orgVerified,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}

async function requireAuth(req, res, next) {
  try {
    const token = req.cookies && req.cookies[SESSION_COOKIE];
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const payload = jwt.verify(token, config.jwtSecret);
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.isActive || user.tokenVersion !== payload.tv) {
      clearSessionCookie(res);
      return res.status(401).json({ error: 'Session expired or invalid' });
    }
    req.user = user;
    next();
  } catch {
    clearSessionCookie(res);
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

function requireVerifiedOrgOrAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (req.user.role === 'ADMIN') {
    return next();
  }
  if (req.user.role === 'ORGANIZATION' && req.user.orgVerified) {
    return next();
  }
  return res.status(403).json({
    error: 'Only verified organizations or administrators can perform this action',
  });
}

function sameOriginGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next(); // allows same-origin non-browser/test clients

  try {
    const originHost = new URL(origin).host;
    const expectedHost = req.headers.host;
    if (originHost !== expectedHost) {
      return res.status(403).json({ error: 'Cross-origin request blocked' });
    }
    next();
  } catch {
    return res.status(403).json({ error: 'Invalid request origin' });
  }
}

module.exports = {
  SESSION_COOKIE,
  signSessionToken,
  setSessionCookie,
  clearSessionCookie,
  sanitizeUser,
  requireAuth,
  requireRole,
  requireVerifiedOrgOrAdmin,
  sameOriginGuard,
};
