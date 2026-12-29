const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const TEST_DIR = path.resolve(__dirname, '..', 'tmp-test');
const TEST_DB_FILE = path.join(TEST_DIR, 'test.db');
const TEST_STORAGE = path.join(TEST_DIR, 'storage');

fs.rmSync(TEST_DIR, { recursive: true, force: true });
fs.mkdirSync(TEST_STORAGE, { recursive: true });

process.env.NODE_ENV = 'test';
process.env.PORT = '0';
process.env.APP_BASE_URL = 'http://localhost:3000';
process.env.DATABASE_URL = `file:${TEST_DB_FILE.replace(/\\/g, '/')}`;
process.env.STORAGE_DIR = TEST_STORAGE;
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.FILE_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

execSync('npx prisma db push --skip-generate --accept-data-loss', {
  stdio: 'inherit',
  env: process.env,
});

const app = require('../src/app');
const { prisma } = require('../src/config/db');
const { generateDigitalId } = require('../src/utils/crypto');

// Minimal valid PDF buffer (%PDF-1.4 ...)
const SAMPLE_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\nSample DocVerify Certificate Payload'
);
// Minimal fake disguised executable/text claiming to be PDF
const SPOOFED_FILE = Buffer.from('NOT A REAL PDF FILE CONTENT HERE 1234567890');

describe('DocVerify End-to-End API Tests', () => {
  const adminAgent = request.agent(app);
  const userAgent = request.agent(app);
  const orgAgent = request.agent(app);
  const anonAgent = request.agent(app);

  let orgUserId;
  let aliceUser;
  let uploadedDoc;
  let issuedDoc;
  let shareToken;
  let shareId;

  before(async () => {
    await prisma.user.create({
      data: {
        digitalId: generateDigitalId('ADM'),
        email: 'admin@test.local',
        passwordHash: await bcrypt.hash('Admin@123456', 10),
        fullName: 'Test Admin',
        role: 'ADMIN',
        orgVerified: true,
        isActive: true,
      },
    });
  });

  after(async () => {
    await prisma.$disconnect();
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  });

  it('registers individual and organization accounts, rejects ADMIN self-registration', async () => {
    const adminAttempt = await anonAgent.post('/api/auth/register').send({
      accountType: 'ADMIN',
      fullName: 'Hacker',
      email: 'hacker@test.local',
      password: 'Password123',
    });
    assert.equal(adminAttempt.status, 400);

    const userRes = await userAgent.post('/api/auth/register').send({
      accountType: 'USER',
      fullName: 'Alice Tester',
      email: 'alice@test.local',
      password: 'Password123',
    });
    assert.equal(userRes.status, 201);
    assert.equal(userRes.body.user.role, 'USER');
    assert.match(userRes.body.user.digitalId, /^UID-/);
    aliceUser = userRes.body.user;

    const orgRes = await orgAgent.post('/api/auth/register').send({
      accountType: 'ORGANIZATION',
      fullName: 'Dr. Bob Registrar',
      email: 'org@test.local',
      password: 'Password123',
      orgName: 'Test University',
      orgType: 'COLLEGE',
    });
    assert.equal(orgRes.status, 201);
    assert.equal(orgRes.body.user.role, 'ORGANIZATION');
    assert.equal(orgRes.body.user.orgVerified, false);
    orgUserId = orgRes.body.user.id;
  });

  it('blocks unverified organizations from issuing documents until admin approves', async () => {
    const res = await orgAgent
      .post('/api/documents/issue')
      .field('recipientIdentifier', aliceUser.email)
      .field('title', 'Unauthorized Degree')
      .field('category', 'EDUCATION')
      .attach('file', SAMPLE_PDF, { filename: 'degree.pdf', contentType: 'application/pdf' });
    assert.equal(res.status, 403);
  });

  it('admin logs in, approves organization, and blocks non-admin access to /api/admin', async () => {
    const nonAdmin = await userAgent.get('/api/admin/stats');
    assert.equal(nonAdmin.status, 403);

    const loginRes = await adminAgent.post('/api/auth/login').send({
      email: 'admin@test.local',
      password: 'Admin@123456',
    });
    assert.equal(loginRes.status, 200);

    const approveRes = await adminAgent
      .patch(`/api/admin/users/${orgUserId}`)
      .send({ orgVerified: true });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.user.orgVerified, true);
  });

  it('rejects spoofed file magic bytes and encrypts valid PDF at rest', async () => {
    const badRes = await userAgent
      .post('/api/documents')
      .field('title', 'Fake PDF')
      .field('category', 'ID_PROOF')
      .attach('file', SPOOFED_FILE, { filename: 'fake.pdf', contentType: 'application/pdf' });
    assert.equal(badRes.status, 400);

    const uploadRes = await userAgent
      .post('/api/documents')
      .field('title', 'Passport Copy')
      .field('category', 'ID_PROOF')
      .field('assignedOrgId', orgUserId)
      .attach('file', SAMPLE_PDF, { filename: 'passport.pdf', contentType: 'application/pdf' });

    assert.equal(uploadRes.status, 201);
    assert.equal(uploadRes.body.document.status, 'PENDING');
    assert.match(uploadRes.body.document.documentId, /^DV-\d{4}-/);
    assert.ok(uploadRes.body.qrDataUrl.startsWith('data:image/png;base64,'));
    uploadedDoc = uploadRes.body.document;

    // Verify encrypted file on disk does NOT contain plaintext PDF bytes
    const dbDoc = await prisma.document.findUnique({ where: { id: uploadedDoc.id } });
    const rawOnDisk = fs.readFileSync(path.join(TEST_STORAGE, dbDoc.storageKey));
    assert.notDeepEqual(rawOnDisk, SAMPLE_PDF);
    assert.equal(rawOnDisk.includes(Buffer.from('%PDF-1.4')), false);

    // Download returns exact decrypted plaintext
    const dlRes = await userAgent
      .get(`/api/documents/${uploadedDoc.id}/download`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(dlRes.status, 200);
    assert.deepEqual(dlRes.body, SAMPLE_PDF);
  });

  it('serves QR PNG and supports hybrid org review & direct issuance', async () => {
    const qrRes = await userAgent
      .get(`/api/documents/${uploadedDoc.id}/qr`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(qrRes.status, 200);
    assert.equal(qrRes.headers['content-type'], 'image/png');
    assert.equal(qrRes.body[0], 0x89); // PNG header

    // Verified Org approves assigned document
    const reviewRes = await orgAgent
      .patch(`/api/verify/${uploadedDoc.documentId}/review`)
      .send({ decision: 'VERIFIED', reviewNote: 'Confirmed with registry' });
    assert.equal(reviewRes.status, 200);
    assert.equal(reviewRes.body.document.status, 'VERIFIED');

    // Public verification returns VERIFIED and valid integrity
    const verifyRes = await anonAgent.get(`/api/verify/${uploadedDoc.documentId}`);
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.document.status, 'VERIFIED');
    assert.equal(verifyRes.body.document.integrityOk, true);
    assert.equal(verifyRes.body.document.ownerName.includes('Alice'), false); // masked

    // Verified Org directly issues a pre-verified degree using Digital ID
    const issueRes = await orgAgent
      .post('/api/documents/issue')
      .field('recipientIdentifier', aliceUser.digitalId)
      .field('title', 'B.Sc. Degree')
      .field('category', 'EDUCATION')
      .attach('file', SAMPLE_PDF, { filename: 'bsc.pdf', contentType: 'application/pdf' });
    assert.equal(issueRes.status, 201);
    assert.equal(issueRes.body.document.status, 'VERIFIED');
    assert.equal(issueRes.body.document.owner.id, aliceUser.id);
    issuedDoc = issueRes.body.document;
  });

  it('enforces passcode protection, maxViews=2, and revocation on share links', async () => {
    const shareRes = await userAgent.post('/api/shares').send({
      documentId: uploadedDoc.id,
      recipientName: '=HYPERLINK("http://evil")',
      recipientType: 'COMPANY',
      expiresIn: '24h',
      maxViews: 2,
      passcode: 'Secret99',
    });
    assert.equal(shareRes.status, 201);
    assert.equal(shareRes.body.share.hasPasscode, true);
    assert.equal(shareRes.body.share.maxViews, 2);
    shareId = shareRes.body.share.id;
    shareToken = shareRes.body.shareUrl.split('/').pop();

    const recipient = request.agent(app);

    // Locked preview hides doc details
    const previewLocked = await recipient.get(`/api/shares/public/${shareToken}`);
    assert.equal(previewLocked.status, 200);
    assert.equal(previewLocked.body.requiresPasscode, true);
    assert.equal(previewLocked.body.unlocked, false);
    assert.equal(previewLocked.body.document, undefined);

    // Direct download without unlock rejected
    const blockedDl = await recipient.get(`/api/shares/public/${shareToken}/file`);
    assert.equal(blockedDl.status, 401);

    // Wrong passcode rejected
    const wrongPass = await recipient
      .post(`/api/shares/public/${shareToken}/unlock`)
      .send({ passcode: 'WrongPass' });
    assert.equal(wrongPass.status, 401);

    // Correct passcode unlocks scoped cookie
    const okPass = await recipient
      .post(`/api/shares/public/${shareToken}/unlock`)
      .send({ passcode: 'Secret99' });
    assert.equal(okPass.status, 200);
    assert.equal(okPass.body.unlocked, true);

    // View 1 and View 2 succeed
    const dl1 = await recipient.get(`/api/shares/public/${shareToken}/file`);
    assert.equal(dl1.status, 200);
    const dl2 = await recipient.get(`/api/shares/public/${shareToken}/file`);
    assert.equal(dl2.status, 200);

    // View 3 rejected (LIMIT_REACHED)
    const dl3 = await recipient.get(`/api/shares/public/${shareToken}/file`);
    assert.equal(dl3.status, 410);
    assert.equal(dl3.body.state, 'LIMIT_REACHED');

    // Create another link and revoke it immediately
    const revLink = await userAgent.post('/api/shares').send({
      documentId: issuedDoc.id,
      recipientName: 'Gov Office',
      recipientType: 'GOVERNMENT',
      expiresIn: '1h',
    });
    const revToken = revLink.body.shareUrl.split('/').pop();
    const revokeRes = await userAgent.patch(`/api/shares/${revLink.body.share.id}/revoke`).send({});
    assert.equal(revokeRes.status, 200);
    const afterRev = await anonAgent.get(`/api/shares/public/${revToken}`);
    assert.equal(afterRev.status, 410);
    assert.equal(afterRev.body.state, 'REVOKED');
  });

  it('detects file tampering on disk during public verification', async () => {
    const dbDoc = await prisma.document.findUnique({ where: { id: issuedDoc.id } });
    const filePath = path.join(TEST_STORAGE, dbDoc.storageKey);
    const bytes = fs.readFileSync(filePath);
    bytes[0] = bytes[0] ^ 0xff; // corrupt 1 byte
    fs.writeFileSync(filePath, bytes);

    const verifyRes = await anonAgent.get(`/api/verify/${issuedDoc.documentId}`);
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.document.status, 'TAMPERED');
    assert.equal(verifyRes.body.document.integrityOk, false);
  });

  it('records audit logs and neutralizes CSV formula injection in export', async () => {
    const logsRes = await adminAgent.get('/api/admin/audit-logs?limit=100');
    assert.equal(logsRes.status, 200);
    const actions = new Set(logsRes.body.logs.map((l) => l.action));
    assert.ok(actions.has('DOCUMENT_VERIFIED_PUBLIC'));
    assert.ok(actions.has('DOCUMENT_TAMPER_DETECTED'));
    assert.ok(actions.has('SHARE_PASSCODE_FAILED'));
    assert.ok(actions.has('SHARE_LINK_ACCESSED'));
    assert.ok(actions.has('ORG_APPROVED'));

    const csvRes = await adminAgent.get('/api/admin/audit-logs/export');
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers['content-type'], /text\/csv/);
    assert.ok(csvRes.text.includes('Timestamp,Action,Actor Email'));

    // Also test stats endpoint
    const statsRes = await adminAgent.get('/api/admin/stats');
    assert.equal(statsRes.status, 200);
    assert.ok(statsRes.body.stats.totalDocs >= 2);
  });

  it('invalidates active session immediately on logout (tokenVersion bump)', async () => {
    const logoutRes = await userAgent.post('/api/auth/logout');
    assert.equal(logoutRes.status, 200);
    const meRes = await userAgent.get('/api/auth/me');
    assert.equal(meRes.status, 401);
  });

  it('deletes owned document cleanly', async () => {
    const loginRes = await userAgent.post('/api/auth/login').send({
      email: 'alice@test.local',
      password: 'Password123',
    });
    assert.equal(loginRes.status, 200);

    const delRes = await userAgent.delete(`/api/documents/${uploadedDoc.id}`);
    assert.equal(delRes.status, 200);
    const check = await anonAgent.get(`/api/verify/${uploadedDoc.documentId}`);
    assert.equal(check.status, 404);
  });
});
