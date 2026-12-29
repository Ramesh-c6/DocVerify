const express = require('express');
const { prisma } = require('../config/db');
const { requireAuth, requireRole, sanitizeUser } = require('../middleware/auth');
const { adminUserUpdateSchema } = require('../utils/validation');
const { buildVerifyUrl } = require('../utils/qrcode');
const { logAudit } = require('../utils/audit');

const router = express.Router();

router.use(requireAuth, requireRole('ADMIN'));

function csvSafeCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  // Neutralize CSV formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

// Dashboard KPI statistics
router.get('/stats', async (req, res, next) => {
  try {
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const [
      totalUsers,
      totalOrgs,
      pendingOrgs,
      totalDocs,
      verifiedDocs,
      pendingDocs,
      rejectedDocs,
      revokedDocs,
      activeShares,
      totalVerifications,
      recentVerifications,
    ] = await Promise.all([
      prisma.user.count({ where: { role: 'USER' } }),
      prisma.user.count({ where: { role: 'ORGANIZATION' } }),
      prisma.user.count({ where: { role: 'ORGANIZATION', orgVerified: false } }),
      prisma.document.count(),
      prisma.document.count({ where: { status: 'VERIFIED' } }),
      prisma.document.count({ where: { status: 'PENDING' } }),
      prisma.document.count({ where: { status: 'REJECTED' } }),
      prisma.document.count({ where: { status: 'REVOKED' } }),
      prisma.shareLink.count({ where: { isRevoked: false, expiresAt: { gt: now } } }),
      prisma.auditLog.count({ where: { action: 'DOCUMENT_VERIFIED_PUBLIC' } }),
      prisma.auditLog.count({
        where: { action: 'DOCUMENT_VERIFIED_PUBLIC', createdAt: { gte: sevenDaysAgo } },
      }),
    ]);

    res.json({
      stats: {
        totalUsers,
        totalOrgs,
        pendingOrgs,
        totalDocs,
        verifiedDocs,
        pendingDocs,
        rejectedDocs,
        revokedDocs,
        activeShares,
        totalVerifications,
        recentVerifications,
      },
    });
  } catch (err) {
    next(err);
  }
});

// List users & organizations
router.get('/users', async (req, res, next) => {
  try {
    const { role, search, orgVerified, isActive } = req.query;
    const where = {};
    if (role && typeof role === 'string') where.role = role;
    if (orgVerified === 'true') where.orgVerified = true;
    if (orgVerified === 'false') where.orgVerified = false;
    if (isActive === 'true') where.isActive = true;
    if (isActive === 'false') where.isActive = false;
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { email: { contains: q } },
        { fullName: { contains: q } },
        { orgName: { contains: q } },
        { digitalId: { contains: q } },
      ];
    }

    const users = await prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { ownedDocuments: true, issuedDocuments: true } },
      },
    });

    res.json({
      users: users.map((u) => ({
        ...sanitizeUser(u),
        ownedDocumentCount: u._count.ownedDocuments,
        issuedDocumentCount: u._count.issuedDocuments,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// Approve/revoke organization or suspend/activate user
router.patch('/users/:id', async (req, res, next) => {
  try {
    const data = adminUserUpdateSchema.parse(req.body);
    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) {
      return res.status(404).json({ error: 'User not found' });
    }
    if (target.id === req.user.id && data.isActive === false) {
      return res.status(400).json({ error: 'You cannot suspend your own administrator account.' });
    }

    const updateData = {};
    if (data.isActive !== undefined) {
      updateData.isActive = data.isActive;
      if (data.isActive === false) {
        updateData.tokenVersion = { increment: 1 }; // immediately invalidate active sessions
      }
    }
    if (data.orgVerified !== undefined) {
      if (target.role !== 'ORGANIZATION') {
        return res.status(400).json({ error: 'orgVerified only applies to organization accounts.' });
      }
      updateData.orgVerified = data.orgVerified;
    }

    const updated = await prisma.user.update({
      where: { id: target.id },
      data: updateData,
    });

    if (data.orgVerified !== undefined && data.orgVerified !== target.orgVerified) {
      await logAudit({
        req,
        actor: req.user,
        action: data.orgVerified ? 'ORG_APPROVED' : 'ORG_REVOKED',
        targetType: 'USER',
        targetId: updated.digitalId,
        details: { orgName: updated.orgName, email: updated.email },
      });
    }
    if (data.isActive !== undefined && data.isActive !== target.isActive) {
      await logAudit({
        req,
        actor: req.user,
        action: data.isActive ? 'USER_ACTIVATED' : 'USER_SUSPENDED',
        targetType: 'USER',
        targetId: updated.digitalId,
        details: { email: updated.email },
      });
    }

    res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    next(err);
  }
});

// List all documents on the platform
router.get('/documents', async (req, res, next) => {
  try {
    const { status, category, search } = req.query;
    const where = {};
    if (status && typeof status === 'string') where.status = status;
    if (category && typeof category === 'string') where.category = category;
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { documentId: { contains: q } },
        { title: { contains: q } },
        { owner: { email: { contains: q } } },
        { owner: { fullName: { contains: q } } },
      ];
    }

    const docs = await prisma.document.findMany({
      where,
      include: {
        owner: { select: { id: true, fullName: true, email: true, digitalId: true } },
        issuer: { select: { id: true, orgName: true, fullName: true, digitalId: true } },
        assignedOrg: { select: { id: true, orgName: true, digitalId: true } },
        verifiedBy: { select: { id: true, orgName: true, fullName: true, role: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({
      documents: docs.map((d) => ({
        id: d.id,
        documentId: d.documentId,
        title: d.title,
        category: d.category,
        mimeType: d.mimeType,
        fileSize: d.fileSize,
        status: d.status,
        reviewNote: d.reviewNote,
        sha256Hash: d.sha256Hash,
        createdAt: d.createdAt,
        verifiedAt: d.verifiedAt,
        verifyUrl: buildVerifyUrl(d.documentId),
        owner: d.owner,
        issuer: d.issuer,
        assignedOrg: d.assignedOrg,
        verifiedBy: d.verifiedBy,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// Build filter for audit logs
function buildAuditWhere(query) {
  const { action, search, from, to } = query;
  const where = {};
  if (action && typeof action === 'string') where.action = action;
  if (search && typeof search === 'string' && search.trim()) {
    const q = search.trim();
    where.OR = [
      { actorEmail: { contains: q } },
      { targetId: { contains: q } },
      { details: { contains: q } },
      { ipAddress: { contains: q } },
    ];
  }
  if (from || to) {
    where.createdAt = {};
    if (from) {
      const f = new Date(String(from));
      if (!Number.isNaN(f.getTime())) where.createdAt.gte = f;
    }
    if (to) {
      const t = new Date(String(to));
      if (!Number.isNaN(t.getTime())) {
        t.setHours(23, 59, 59, 999);
        where.createdAt.lte = t;
      }
    }
  }
  return where;
}

// Paginated audit logs
router.get('/audit-logs', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const where = buildAuditWhere(req.query);

    const [total, logs] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    res.json({
      logs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    next(err);
  }
});

// CSV export of audit logs
router.get('/audit-logs/export', async (req, res, next) => {
  try {
    const where = buildAuditWhere(req.query);
    const logs = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 5000,
    });

    const header = [
      'Timestamp',
      'Action',
      'Actor Email',
      'Target Type',
      'Target ID',
      'IP Address',
      'Details',
    ].join(',');

    const rows = logs.map((l) =>
      [
        l.createdAt.toISOString(),
        l.action,
        l.actorEmail || 'PUBLIC/SYSTEM',
        l.targetType,
        l.targetId || '',
        l.ipAddress || '',
        l.details || '',
      ]
        .map(csvSafeCell)
        .join(',')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="docverify-audit-logs.csv"');
    res.send([header, ...rows].join('\r\n'));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
