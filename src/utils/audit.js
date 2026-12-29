const { prisma } = require('../config/db');

function extractIp(req) {
  if (!req) return null;
  const fwd = req.headers && req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || (req.socket && req.socket.remoteAddress) || '').slice(0, 64) || null;
}

function extractUserAgent(req) {
  if (!req || !req.headers) return null;
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 255) : null;
}

async function logAudit({
  req = null,
  actor = null,
  actorEmail = null,
  action,
  targetType,
  targetId = null,
  documentId = null,
  details = null,
}) {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: actor ? actor.id : null,
        actorEmail: actorEmail || (actor ? actor.email : null),
        action,
        targetType,
        targetId: targetId ? String(targetId) : null,
        documentId: documentId || null,
        ipAddress: extractIp(req),
        userAgent: extractUserAgent(req),
        details: details ? JSON.stringify(details).slice(0, 2000) : null,
      },
    });
  } catch (err) {
    console.error('[AuditLog] Failed to write audit log:', err.message);
  }
}

module.exports = { logAudit };
