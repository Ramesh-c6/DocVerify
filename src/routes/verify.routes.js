const express = require('express');
const { prisma } = require('../config/db');
const { requireAuth, requireVerifiedOrgOrAdmin } = require('../middleware/auth');
const { verifyLimiter } = require('../middleware/rateLimit');
const { reviewDocumentSchema } = require('../utils/validation');
const { maskName } = require('../utils/crypto');
const { generateQrDataUrl, buildVerifyUrl } = require('../utils/qrcode');
const { loadAndVerifyDocument } = require('../services/document.service');
const { logAudit } = require('../utils/audit');

const router = express.Router();

// Public authenticity verification endpoint (privacy-safe)
router.get('/:documentId', verifyLimiter, async (req, res, next) => {
  try {
    const documentId = String(req.params.documentId || '').trim().toUpperCase();
    if (!/^DV-\d{4}-[A-Z0-9]{6,12}$/.test(documentId)) {
      return res.status(400).json({ error: 'Invalid Document ID format (expected DV-YYYY-XXXXXXXX)' });
    }

    const doc = await prisma.document.findUnique({
      where: { documentId },
      include: {
        owner: { select: { fullName: true } },
        issuer: { select: { fullName: true, orgName: true, orgType: true, role: true } },
        verifiedBy: { select: { fullName: true, orgName: true, role: true } },
      },
    });

    if (!doc) {
      await logAudit({
        req,
        action: 'DOCUMENT_VERIFY_NOT_FOUND',
        targetType: 'DOCUMENT',
        targetId: documentId,
      });
      return res.status(404).json({
        found: false,
        documentId,
        error: 'No document found matching this Document ID.',
      });
    }

    const { integrityOk } = await loadAndVerifyDocument(doc, req);
    const { dataUrl, verifyUrl } = await generateQrDataUrl(doc.documentId);

    await logAudit({
      req,
      action: 'DOCUMENT_VERIFIED_PUBLIC',
      targetType: 'DOCUMENT',
      targetId: doc.documentId,
      documentId: doc.id,
      details: { status: doc.status, integrityOk },
    });

    const issuerLabel = doc.issuer
      ? doc.issuer.orgName || (doc.issuer.role === 'ADMIN' ? 'DocVerify Administration' : doc.issuer.fullName)
      : null;

    const verifierLabel = doc.verifiedBy
      ? doc.verifiedBy.orgName || (doc.verifiedBy.role === 'ADMIN' ? 'DocVerify Administration' : doc.verifiedBy.fullName)
      : null;

    res.json({
      found: true,
      document: {
        documentId: doc.documentId,
        title: doc.title,
        category: doc.category,
        status: integrityOk ? doc.status : 'TAMPERED',
        rawStatus: doc.status,
        integrityOk,
        ownerName: maskName(doc.owner.fullName),
        issuerName: issuerLabel,
        issuerType: doc.issuer ? doc.issuer.orgType : null,
        verifierName: verifierLabel,
        sha256Hash: doc.sha256Hash,
        issuedAt: doc.issuedAt,
        verifiedAt: doc.verifiedAt,
        createdAt: doc.createdAt,
        verifyUrl,
        qrDataUrl: dataUrl,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Hybrid verification action: Admin or assigned Verified Organization
router.patch('/:documentId/review', requireAuth, requireVerifiedOrgOrAdmin, async (req, res, next) => {
  try {
    const data = reviewDocumentSchema.parse(req.body);
    const docIdParam = String(req.params.documentId || '').trim().toUpperCase();

    const doc = await prisma.document.findUnique({ where: { documentId: docIdParam } });
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const isAdmin = req.user.role === 'ADMIN';
    const isAssignedOrg =
      req.user.role === 'ORGANIZATION' &&
      req.user.orgVerified &&
      (doc.assignedOrgId === req.user.id || doc.issuerId === req.user.id);

    if (!isAdmin && !isAssignedOrg) {
      return res.status(403).json({
        error: 'You can only review documents assigned to or issued by your organization.',
      });
    }

    const now = new Date();
    const updated = await prisma.document.update({
      where: { id: doc.id },
      data: {
        status: data.decision,
        reviewNote: data.reviewNote || null,
        verifiedById: req.user.id,
        verifiedAt: data.decision === 'VERIFIED' ? now : doc.verifiedAt,
      },
    });

    const actionMap = {
      VERIFIED: 'DOCUMENT_APPROVED',
      REJECTED: 'DOCUMENT_REJECTED',
      REVOKED: 'DOCUMENT_REVOKED',
    };

    await logAudit({
      req,
      actor: req.user,
      action: actionMap[data.decision],
      targetType: 'DOCUMENT',
      targetId: updated.documentId,
      documentId: updated.id,
      details: { reviewNote: data.reviewNote || undefined, previousStatus: doc.status },
    });

    res.json({
      document: {
        id: updated.id,
        documentId: updated.documentId,
        status: updated.status,
        reviewNote: updated.reviewNote,
        verifiedAt: updated.verifiedAt,
        verifyUrl: buildVerifyUrl(updated.documentId),
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
