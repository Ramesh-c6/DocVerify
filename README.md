# DocVerify — Digital Identity & Document Verification Platform

A full-stack platform for secure document storage, QR-based authenticity verification, hybrid Admin/Organization issuance and approval, time-limited passcode-protected sharing, and complete audit logging.

## Stack
- **Frontend**: Plain HTML, CSS, and Vanilla JS (`public/`)
- **Backend**: Node.js + Express (`src/`)
- **Database**: SQLite via Prisma v6 (`prisma/schema.prisma`)
- **Security**: `AES-256-GCM` encrypted file vault (`storage/*.enc`), `SHA-256` integrity checks, `bcryptjs`, HttpOnly JWT session cookies with `tokenVersion` revocation, Helmet CSP, rate limiting, and Zod validation.

## Quick Start

```powershell
npm install
npm run db:push
npm run db:generate
npm run db:seed
npm run dev
```

Open `http://localhost:3000`.

## Demo Seed Accounts (Development Only)
Created by `npm run db:seed`:
- **Admin**: `admin@docverify.local` / `Admin@123456`
- **Verified Organization**: `registrar@metro-university.edu` / `Org@123456`
- **Individual User**: `alice@example.com` / `User@123456`

## Automated Tests

```powershell
npm test
```

## Key Features
1. **User & Organization Auth** (`/login.html`, `/register.html`) — Self-registration for individuals and organizations (orgs require admin approval before issuing or verifying).
2. **Encrypted Document Vault** (`/dashboard.html`) — Upload PDF/PNG/JPEG/WebP (magic-byte validated, ≤10 MB), encrypted at rest with `AES-256-GCM` and fingerprinted with `SHA-256`.
3. **QR Code & Hybrid Verification** (`/verify/:documentId`) — Unique `DV-YYYY-XXXXXXXX` IDs, downloadable QR PNGs, public privacy-safe verification page with real-time file integrity checks, plus organization review/direct issuance (`/org.html`).
4. **Secure Share Links** (`/share/:token`) — Time-limited links with optional bcrypt-hashed passcodes, atomic max-view enforcement, and one-click revocation.
5. **Admin Dashboard & Audit Logs** (`/admin.html`) — KPI summary, user/org approval & suspension, full document management, filterable append-only audit logs, and CSV export.
