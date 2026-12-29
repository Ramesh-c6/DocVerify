const express = require('express');
const { prisma } = require('../config/db');
const { upload } = require('../middleware/upload');
const { requireAuth, requireVerifiedOrgOrAdmin } = require('../middleware/auth');
const { uploadDocumentSchema, issueDocumentSchema } = require('../utils/validation');
const {
  generateDocumentId,
  detectMimeType,
  sanitizeFilename,
} = require('../utils/crypto');
const { generateQrDataUrl, generateQrPngBuffer, buildVerifyUrl } = require('../utils/qrcode');
const {
  storeEncryptedDocument,
  loadAndVerifyDocument,
  deleteStoredFile,
} = require('../services/document.service');
const { logAudit } = require('../utils/audit');

const router = express.Router();

const DOC_INCLUDE = {
  owner: { select: { id: true, fullName: true, email: true, digitalId: true } },
  issuer: { select: { id: true, fullName: true, orgName: true, orgType: true, digitalId: true, role: true } },
  assignedOrg: { select: { id: true, orgName: true, orgType: true, digitalId: true } },
  verifiedBy: { select: { id: true, fullName: true, orgName: true, role: true } },
};

function formatDocument(doc) {
  return {
    id: doc.id,
    documentId: doc.documentId,
    title: doc.title,
    category: doc.category,
    description: doc.description,
    originalFilename: doc.originalFilename,
    mimeType: doc.mimeType,
    fileSize: doc.fileSize,
    sha256Hash: doc.sha256Hash,
    status: doc.status,
    reviewNote: doc.reviewNote,
    issuedAt: doc.issuedAt,
    verifiedAt: doc.verifiedAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    verifyUrl: buildVerifyUrl(doc.documentId),
    owner: doc.owner || null,
    issuer: doc.issuer || null,
    assignedOrg: doc.assignedOrg || null,
    verifiedBy: doc.verifiedBy || null,
  };
}

function canAccessDocument(user, doc) {
  if (user.role === 'ADMIN') return true;
  if (doc.ownerId === user.id) return true;
  if (doc.issuerId === user.id) return true;
  if (user.role === 'ORGANIZATION' && user.orgVerified && doc.assignedOrgId === user.id) {
    return true;
  }
  return false;
}

async function createUniqueDocumentId() {
  let docId = generateDocumentId();
  while (await prisma.document.findUnique({ where: { documentId: docId } })) {
    docId = generateDocumentId();
  }
  return docId;
}

// List verified organizations (for upload reviewer dropdown)
router.get('/meta/verified-orgs', requireAuth, async (req, res, next) => {
  try {
    const orgs = await prisma.user.findMany({
      where: { role: 'ORGANIZATION', orgVerified: true, isActive: true },
      select: { id: true, digitalId: true, orgName: true, orgType: true },
      orderBy: { orgName: 'asc' },
    });
    res.json({ organizations: orgs });
  } catch (err) {
    next(err);
  }
});

// Upload a document (self-upload -> PENDING review)
router.post('/', requireAuth, upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please attach a PDF, PNG, JPEG, or WebP document.' });
    }
    const data = uploadDocumentSchema.parse(req.body);
    const detectedMime = detectMimeType(req.file.buffer);
    if (!detectedMime || detectedMime !== req.file.mimetype) {
      return res.status(400).json({
        error: 'File contents do not match an allowed document format (PDF, PNG, JPEG, WebP).',
      });
    }

    let assignedOrgId = null;
    if (data.assignedOrgId) {
      const org = await prisma.user.findFirst({
        where: {
          id: data.assignedOrgId,
          role: 'ORGANIZATION',
          orgVerified: true,
          isActive: true,
        },
      });
      if (!org) {
        return res.status(400).json({ error: 'Selected organization is not valid or not verified.' });
      }
      assignedOrgId = org.id;
    }

    const stored = await storeEncryptedDocument(req.file.buffer);
    const documentId = await createUniqueDocumentId();

    const doc = await prisma.document.create({
      data: {
        documentId,
        title: data.title,
        category: data.category,
        description: data.description || null,
        originalFilename: sanitizeFilename(req.file.originalname),
        mimeType: detectedMime,
        fileSize: stored.fileSize,
        storageKey: stored.storageKey,
        encryptionIv: stored.encryptionIv,
        encryptionTag: stored.encryptionTag,
        sha256Hash: stored.sha256Hash,
        status: 'PENDING',
        ownerId: req.user.id,
        assignedOrgId,
      },
      include: DOC_INCLUDE,
    });

    await logAudit({
      req,
      actor: req.user,
      action: 'DOCUMENT_UPLOADED',
      targetType: 'DOCUMENT',
      targetId: doc.documentId,
      documentId: doc.id,
      details: { category: doc.category, fileSize: doc.fileSize, assignedOrgId },
    });

    const qr = await generateQrDataUrl(doc.documentId);
    res.status(201).json({ document: formatDocument(doc), qrDataUrl: qr.dataUrl });
  } catch (err) {
    next(err);
  }
});

// Direct issuance by Admin or Verified Organization -> VERIFIED immediately
router.post('/issue', requireAuth, requireVerifiedOrgOrAdmin, upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please attach a PDF, PNG, JPEG, or WebP document.' });
    }
    const data = issueDocumentSchema.parse(req.body);
    const detectedMime = detectMimeType(req.file.buffer);
    if (!detectedMime || detectedMime !== req.file.mimetype) {
      return res.status(400).json({
        error: 'File contents do not match an allowed document format (PDF, PNG, JPEG, WebP).',
      });
    }

    const identifier = data.recipientIdentifier.trim();
    const recipient = await prisma.user.findFirst({
      where: {
        OR: [
          { email: identifier.toLowerCase() },
          { digitalId: identifier.toUpperCase() },
        ],
        isActive: true,
      },
    });
    if (!recipient) {
      return res.status(404).json({
        error: 'No active recipient found with that email or Digital ID.',
      });
    }

    const stored = await storeEncryptedDocument(req.file.buffer);
    const documentId = await createUniqueDocumentId();
    const now = new Date();

    const doc = await prisma.document.create({
      data: {
        documentId,
        title: data.title,
        category: data.category,
        description: data.description || null,
        originalFilename: sanitizeFilename(req.file.originalname),
        mimeType: detectedMime,
        fileSize: stored.fileSize,
        storageKey: stored.storageKey,
        encryptionIv: stored.encryptionIv,
        encryptionTag: stored.encryptionTag,
        sha256Hash: stored.sha256Hash,
        status: 'VERIFIED',
        ownerId: recipient.id,
        issuerId: req.user.id,
        verifiedById: req.user.id,
        assignedOrgId: req.user.role === 'ORGANIZATION' ? req.user.id : null,
        issuedAt: now,
        verifiedAt: now,
      },
      include: DOC_INCLUDE,
    });

    await logAudit({
      req,
      actor: req.user,
      action: 'DOCUMENT_ISSUED',
      targetType: 'DOCUMENT',
      targetId: doc.documentId,
      documentId: doc.id,
      details: {
        recipientDigitalId: recipient.digitalId,
        category: doc.category,
        issuer: req.user.orgName || req.user.fullName,
      },
    });

    const qr = await generateQrDataUrl(doc.documentId);
    res.status(201).json({ document: formatDocument(doc), qrDataUrl: qr.dataUrl });
  } catch (err) {
    next(err);
  }
});

// List current user's owned documents
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const { status, category, search } = req.query;
    const where = { ownerId: req.user.id };
    if (status && typeof status === 'string') where.status = status;
    if (category && typeof category === 'string') where.category = category;
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { title: { contains: q } },
        { documentId: { contains: q } },
      ];
    }

    const docs = await prisma.document.findMany({
      where,
      include: DOC_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });

    res.json({ documents: docs.map(formatDocument) });
  } catch (err) {
    next(err);
  }
});

// Organization portal queue (assigned reviews + issued documents)
router.get('/org-queue', requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== 'ORGANIZATION' && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Organization access required' });
    }

    const [assigned, issued] = await Promise.all([
      prisma.document.findMany({
        where: {
          assignedOrgId: req.user.id,
          issuerId: null,
        },
        include: DOC_INCLUDE,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.document.findMany({
        where: { issuerId: req.user.id },
        include: DOC_INCLUDE,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    res.json({
      assigned: assigned.map(formatDocument),
      issued: issued.map(formatDocument),
    });
  } catch (err) {
    next(err);
  }
});

// Get single document metadata
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const doc = await prisma.document.findUnique({
      where: { id: req.params.id },
      include: DOC_INCLUDE,
    });
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }
    if (!canAccessDocument(req.user, doc)) {
      return res.status(403).json({ error: 'Access denied' });
    }
    await logAudit({
      req,
      actor: req.user,
      action: 'DOCUMENT_VIEWED',
      targetType: 'DOCUMENT',
      targetId: doc.documentId,
      documentId: doc.id,
    });
    res.json({ document: formatDocument(doc) });
  } catch (err) {
    next(err);
  }
});

// Download decrypted document with integrity check
router.get('/:id/download', requireAuth, async (req, res, next) => {
  try {
    const doc = await prisma.document.findUnique({ where: { id: req.params.id } });
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }
    if (!canAccessDocument(req.user, doc)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const { buffer, integrityOk } = await loadAndVerifyDocument(doc, req);
    if (!integrityOk || !buffer) {
      return res.status(500).json({
        error: 'Document integrity check failed. File may be missing or tampered with.',
      });
    }

    await logAudit({
      req,
      actor: req.user,
      action: 'DOCUMENT_DOWNLOADED',
      targetType: 'DOCUMENT',
      targetId: doc.documentId,
      documentId: doc.id,
    });

    const safeName = sanitizeFilename(doc.originalFilename);
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

// QR code image or JSON data URL
router.get('/:id/qr', requireAuth, async (req, res, next) => {
  try {
    const doc = await prisma.document.findUnique({ where: { id: req.params.id } });
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }
    if (!canAccessDocument(req.user, doc)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    if (req.query.format === 'json') {
      const { dataUrl, verifyUrl } = await generateQrDataUrl(doc.documentId);
      return res.json({ documentId: doc.documentId, verifyUrl, dataUrl });
    }

    const { buffer } = await generateQrPngBuffer(doc.documentId);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${doc.documentId}-qr.png"`
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

// Delete document
router.delete('/:id', requireAuth, async (req, res, next) => {
  try {
    const doc = await prisma.document.findUnique({ where: { id: req.params.id } });
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }
    const isAdmin = req.user.role === 'ADMIN';
    if (!isAdmin && doc.ownerId !== req.user.id) {
      return res.status(403).json({ error: 'Only the owner or an admin can delete this document' });
    }

    // Record audit before deleting document row so documentId stays informative as string targetId
    await logAudit({
      req,
      actor: req.user,
      action: 'DOCUMENT_DELETED',
      targetType: 'DOCUMENT',
      targetId: doc.documentId,
      details: { title: doc.title, category: doc.category },
    });

    await prisma.document.delete({ where: { id: doc.id } });
    await deleteStoredFile(doc.storageKey);

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
