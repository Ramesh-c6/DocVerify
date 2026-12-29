const express = require('express');
const bcrypt = require('bcryptjs');
const { prisma } = require('../config/db');
const { registerSchema, loginSchema } = require('../utils/validation');
const { generateDigitalId } = require('../utils/crypto');
const { logAudit } = require('../utils/audit');
const { authLimiter } = require('../middleware/rateLimit');
const {
  signSessionToken,
  setSessionCookie,
  clearSessionCookie,
  sanitizeUser,
  requireAuth,
} = require('../middleware/auth');

const router = express.Router();

router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const data = registerSchema.parse(req.body);
    const existing = await prisma.user.findUnique({ where: { email: data.email } });
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const isOrg = data.accountType === 'ORGANIZATION';
    const passwordHash = await bcrypt.hash(data.password, 12);

    let digitalId = generateDigitalId(isOrg ? 'ORG' : 'UID');
    // Retry on unlikely collision
    while (await prisma.user.findUnique({ where: { digitalId } })) {
      digitalId = generateDigitalId(isOrg ? 'ORG' : 'UID');
    }

    const user = await prisma.user.create({
      data: {
        digitalId,
        email: data.email,
        passwordHash,
        fullName: data.fullName,
        role: isOrg ? 'ORGANIZATION' : 'USER',
        orgName: isOrg ? data.orgName : null,
        orgType: isOrg ? data.orgType : null,
        orgVerified: false,
        isActive: true,
      },
    });

    const token = signSessionToken(user);
    setSessionCookie(res, token);

    await logAudit({
      req,
      actor: user,
      action: 'USER_REGISTERED',
      targetType: 'USER',
      targetId: user.digitalId,
      details: { role: user.role, orgName: user.orgName || undefined },
    });

    res.status(201).json({ user: sanitizeUser(user) });
  } catch (err) {
    next(err);
  }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const data = loginSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: data.email } });

    if (!user) {
      await logAudit({
        req,
        actorEmail: data.email,
        action: 'USER_LOGIN_FAILED',
        targetType: 'USER',
        details: { reason: 'NOT_FOUND' },
      });
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const validPassword = await bcrypt.compare(data.password, user.passwordHash);
    if (!validPassword) {
      await logAudit({
        req,
        actor: user,
        action: 'USER_LOGIN_FAILED',
        targetType: 'USER',
        targetId: user.digitalId,
        details: { reason: 'WRONG_PASSWORD' },
      });
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (!user.isActive) {
      await logAudit({
        req,
        actor: user,
        action: 'USER_LOGIN_FAILED',
        targetType: 'USER',
        targetId: user.digitalId,
        details: { reason: 'SUSPENDED' },
      });
      return res.status(403).json({ error: 'Your account has been suspended. Contact an administrator.' });
    }

    const token = signSessionToken(user);
    setSessionCookie(res, token);

    await logAudit({
      req,
      actor: user,
      action: 'USER_LOGIN',
      targetType: 'USER',
      targetId: user.digitalId,
    });

    res.json({ user: sanitizeUser(user) });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await prisma.user.update({
      where: { id: req.user.id },
      data: { tokenVersion: { increment: 1 } },
    });
    clearSessionCookie(res);
    await logAudit({
      req,
      actor: req.user,
      action: 'USER_LOGOUT',
      targetType: 'USER',
      targetId: req.user.digitalId,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: sanitizeUser(req.user) });
});

module.exports = router;
