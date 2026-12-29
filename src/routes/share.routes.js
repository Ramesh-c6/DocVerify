const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { prisma } = require('../config/db');
const { config } = require('../config/env');
const { requireAuth } = require('../middleware/auth');
const { shareUnlockLimiter } = require('../middleware/rateLimit');
const { createShareSchema, unlockShareSchema } = require('../utils/validation');
const {
  generateShareToken,
  sha256Hex,
  sanitizeFilename,
  maskName,
} = require('../utils/crypto');
const { loadAndVerifyDocument } = require('../services/document.service');
const { logAudit } = require('../utils/audit');

const router = express.Router();

function computeExpiresAt(expiresIn, customExpiresAt) {
  const now = Date.now();
  const durations = {
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
  };
  if (expiresIn === 'custom') {
    return new Date(customExpiresAt);
  }
  return new Date(now + (durations[expiresIn] || durations['24h']));
}

function getLinkState(link) {
  if (link.isRevoked) return 'REVOKED';
  if (link.expiresAt.getTime() <= Date.now()) return 'EXPIRED';
  if (link.maxViews !== null && link.viewCount >= link.maxViews) return 'LIMIT_REACHED';
  return 'ACTIVE';
}

function formatShareLink(link) {
  return {
    id: link.id,
    tokenPreview: link.tokenPreview,
    documentId: link.documentId,
    documentPublicId: link.document ? link.document.documentId : undefined,
    documentTitle: link.document ? link.document.title : undefined,
    recipientName: link.recipientName,
    recipientType: link.recipientType,
    hasPasscode: Boolean(link.passcodeHash),
    maxViews: link.maxViews,
    viewCount: link.viewCount,
    remainingViews: link.maxViews === null ? null : Math.max(0, link.maxViews - link.viewCount),
    expiresAt: link.expiresAt,
    isRevoked: link.isRevoked,
    revokedAt: link.revokedAt,
    lastAccessedAt: link.lastAccessedAt,
    createdAt: link.createdAt,
    state: getLinkState(link),
  };
}

function grantCookieName(linkId) {
  return `dv_grant_${linkId.slice(-10)}`;
}

function hasValidGrantCookie(req, link) {
  const name = grantCookieName(link.id);
  const raw = req.cookies && req.cookies[name];
  if (!raw) return false;
  try {
    const payload = jwt.verify(raw, config.jwtSecret);
    return payload.sid === link.id && payload.purpose === 'share_unlock';
  } catch {
    return false;
  }
}

// Create a time-limited share link (authenticated owner or admin)
router.post('/', requireAuth, async (req, res, next) => {
  try {
    const data = createShareSchema.parse(req.body);
    const doc = await prisma.document.findUnique({ where: { id: data.documentId } });
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }
    if (doc.ownerId !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only the document owner can create share links' });
    }

    const rawToken = generateShareToken();
    const tokenHash = sha256Hex(rawToken);
    const tokenPreview = `${rawToken.slice(0, 6)}...${rawToken.slice(-4)}`;
    const passcodeHash = data.passcode ? await bcrypt.hash(data.passcode, 10) : null;
    const maxViews =
      data.maxViews === '' || data.maxViews === undefined || data.maxViews === null
        ? null
        : Number(data.maxViews);
    const expiresAt = computeExpiresAt(data.expiresIn, data.customExpiresAt);

    const link = await prisma.shareLink.create({
      data: {
        tokenHash,
        tokenPreview,
        documentId: doc.id,
        createdById: req.user.id,
        recipientName: data.recipientName,
        recipientType: data.recipientType,
        passcodeHash,
        maxViews,
        expiresAt,
      },
      include: { document: { select: { documentId: true, title: true } } },
    });

    await logAudit({
      req,
      actor: req.user,
      action: 'SHARE_LINK_CREATED',
      targetType: 'SHARE_LINK',
      targetId: link.id,
      documentId: doc.id,
      details: {
        documentId: doc.documentId,
        recipientName: link.recipientName,
        recipientType: link.recipientType,
        hasPasscode: Boolean(passcodeHash),
        maxViews,
        expiresAt: expiresAt.toISOString(),
      },
    });

    const shareUrl = `${config.appBaseUrl}/share/${rawToken}`;
    res.status(201).json({ share: formatShareLink(link), shareUrl });
  } catch (err) {
    next(err);
  }
});

// List share links created by current user
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const where = req.user.role === 'ADMIN' && req.query.all === 'true'
      ? {}
      : { createdById: req.user.id };

    if (req.query.documentId && typeof req.query.documentId === 'string') {
      where.documentId = req.query.documentId;
    }

    const links = await prisma.shareLink.findMany({
      where,
      include: { document: { select: { documentId: true, title: true } } },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ shares: links.map(formatShareLink) });
  } catch (err) {
    next(err);
  }
});

// Revoke a share link immediately
router.patch('/:id/revoke', requireAuth, async (req, res, next) => {
  try {
    const link = await prisma.shareLink.findUnique({
      where: { id: req.params.id },
      include: { document: { select: { documentId: true, title: true } } },
    });
    if (!link) {
      return res.status(404).json({ error: 'Share link not found' });
    }
    if (link.createdById !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Access denied' });
    }

    const updated = await prisma.shareLink.update({
      where: { id: link.id },
      data: { isRevoked: true, revokedAt: new Date() },
      include: { document: { select: { documentId: true, title: true } } },
    });

    await logAudit({
      req,
      actor: req.user,
      action: 'SHARE_LINK_REVOKED',
      targetType: 'SHARE_LINK',
      targetId: updated.id,
      documentId: updated.documentId,
      details: { recipientName: updated.recipientName },
    });

    res.json({ share: formatShareLink(updated) });
  } catch (err) {
    next(err);
  }
});

// Public share link status & metadata
router.get('/public/:token', async (req, res, next) => {
  try {
    const rawToken = String(req.params.token || '');
    if (rawToken.length < 20) {
      return res.status(404).json({ state: 'NOT_FOUND', error: 'Share link not found.' });
    }
    const tokenHash = sha256Hex(rawToken);
    const link = await prisma.shareLink.findUnique({
      where: { tokenHash },
      include: {
        document: {
          include: {
            owner: { select: { fullName: true } },
            issuer: { select: { orgName: true, fullName: true, role: true } },
          },
        },
      },
    });

    if (!link) {
      return res.status(404).json({ state: 'NOT_FOUND', error: 'Share link not found.' });
    }

    const state = getLinkState(link);
    if (state !== 'ACTIVE') {
      return res.status(410).json({
        state,
        error:
          state === 'REVOKED'
            ? 'This share link has been revoked by the document owner.'
            : state === 'EXPIRED'
              ? 'This share link has expired.'
              : 'This share link has reached its maximum view limit.',
      });
    }

    const requiresPasscode = Boolean(link.passcodeHash);
    const unlocked = !requiresPasscode || hasValidGrantCookie(req, link);

    const payload = {
      state: 'ACTIVE',
      requiresPasscode,
      unlocked,
      recipientName: link.recipientName,
      recipientType: link.recipientType,
      expiresAt: link.expiresAt,
      maxViews: link.maxViews,
      viewCount: link.viewCount,
      remainingViews: link.maxViews === null ? null : Math.max(0, link.maxViews - link.viewCount),
    };

    if (unlocked) {
      const doc = link.document;
      payload.document = {
        documentId: doc.documentId,
        title: doc.title,
        category: doc.category,
        status: doc.status,
        mimeType: doc.mimeType,
        fileSize: doc.fileSize,
        originalFilename: doc.originalFilename,
        sha256Hash: doc.sha256Hash,
        ownerName: maskName(doc.owner.fullName),
        issuerName: doc.issuer ? doc.issuer.orgName || doc.issuer.fullName : null,
        verifiedAt: doc.verifiedAt,
        verifyUrl: `${config.appBaseUrl}/verify/${encodeURIComponent(doc.documentId)}`,
      };
    }

    res.json(payload);
  } catch (err) {
    next(err);
  }
});

// Public passcode unlock
router.post('/public/:token/unlock', shareUnlockLimiter, async (req, res, next) => {
  try {
    const rawToken = String(req.params.token || '');
    const data = unlockShareSchema.parse(req.body);
    const tokenHash = sha256Hex(rawToken);
    const link = await prisma.shareLink.findUnique({ where: { tokenHash } });

    if (!link) {
      return res.status(404).json({ error: 'Share link not found.' });
    }
    const state = getLinkState(link);
    if (state !== 'ACTIVE') {
      return res.status(410).json({ state, error: `This share link is ${state.toLowerCase()}.` });
    }
    if (!link.passcodeHash) {
      return res.json({ unlocked: true });
    }

    const valid = await bcrypt.compare(data.passcode, link.passcodeHash);
    if (!valid) {
      await logAudit({
        req,
        action: 'SHARE_PASSCODE_FAILED',
        targetType: 'SHARE_LINK',
        targetId: link.id,
        documentId: link.documentId,
        details: { recipientName: link.recipientName },
      });
      return res.status(401).json({ error: 'Incorrect passcode. Please try again.' });
    }

    const grant = jwt.sign(
      { sid: link.id, purpose: 'share_unlock' },
      config.jwtSecret,
      { expiresIn: '15m' }
    );

    res.cookie(grantCookieName(link.id), grant, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      maxAge: 15 * 60 * 1000,
      path: `/api/shares/public/${rawToken}`,
    });

    res.json({ unlocked: true });
  } catch (err) {
    next(err);
  }
});

// Public shared file download (atomically increments viewCount)
router.get('/public/:token/file', async (req, res, next) => {
  try {
    const rawToken = String(req.params.token || '');
    const tokenHash = sha256Hex(rawToken);
    const link = await prisma.shareLink.findUnique({
      where: { tokenHash },
      include: { document: true },
    });

    if (!link) {
      return res.status(404).json({ error: 'Share link not found.' });
    }

    const initialState = getLinkState(link);
    if (initialState !== 'ACTIVE') {
      await logAudit({
        req,
        action: 'SHARE_LINK_DENIED',
        targetType: 'SHARE_LINK',
        targetId: link.id,
        documentId: link.documentId,
        details: { reason: initialState },
      });
      return res.status(410).json({ state: initialState, error: `Link is ${initialState.toLowerCase()}.` });
    }

    if (link.passcodeHash && !hasValidGrantCookie(req, link)) {
      return res.status(401).json({ error: 'Passcode verification required before downloading.' });
    }

    // Atomic conditional increment to prevent race conditions on maxViews
    const now = new Date();
    const updateWhere = {
      id: link.id,
      isRevoked: false,
      expiresAt: { gt: now },
    };
    if (link.maxViews !== null) {
      updateWhere.viewCount = { lt: link.maxViews };
    }

    const updated = await prisma.shareLink.updateMany({
      where: updateWhere,
      data: {
        viewCount: { increment: 1 },
        lastAccessedAt: now,
      },
    });

    if (updated.count === 0) {
      await logAudit({
        req,
        action: 'SHARE_LINK_DENIED',
        targetType: 'SHARE_LINK',
        targetId: link.id,
        documentId: link.documentId,
        details: { reason: 'LIMIT_REACHED_OR_EXPIRED' },
      });
      return res.status(410).json({
        state: 'LIMIT_REACHED',
        error: 'Share link is no longer available (expired, revoked, or max views reached).',
      });
    }

    const { buffer, integrityOk } = await loadAndVerifyDocument(link.document, req);
    if (!integrityOk || !buffer) {
      return res.status(500).json({
        error: 'Document integrity verification failed.',
      });
    }

    await logAudit({
      req,
      action: 'SHARE_LINK_ACCESSED',
      targetType: 'SHARE_LINK',
      targetId: link.id,
      documentId: link.documentId,
      details: {
        documentId: link.document.documentId,
        recipientName: link.recipientName,
        viewNumber: link.viewCount + 1,
        maxViews: link.maxViews,
      },
    });

    const safeName = sanitizeFilename(link.document.originalFilename);
    const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', link.document.mimeType);
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
