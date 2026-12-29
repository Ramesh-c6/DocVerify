const express = require('express');
const path = require('path');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { sameOriginGuard } = require('./middleware/auth');
const { errorHandler } = require('./middleware/errorHandler');

const authRoutes = require('./routes/auth.routes');
const documentRoutes = require('./routes/document.routes');
const verifyRoutes = require('./routes/verify.routes');
const shareRoutes = require('./routes/share.routes');
const adminRoutes = require('./routes/admin.routes');

const app = express();
const publicDir = path.resolve(__dirname, '..', 'public');

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(cookieParser());
app.use(sameOriginGuard);

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'docverify' });
});

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/verify', verifyRoutes);
app.use('/api/shares', shareRoutes);
app.use('/api/admin', adminRoutes);

// Clean HTML routes for QR codes and shared links
app.get('/verify', (_req, res) => res.sendFile(path.join(publicDir, 'verify.html')));
app.get('/verify/:documentId', (_req, res) => res.sendFile(path.join(publicDir, 'verify.html')));
app.get('/share', (_req, res) => res.sendFile(path.join(publicDir, 'share.html')));
app.get('/share/:token', (_req, res) => res.sendFile(path.join(publicDir, 'share.html')));

// Static frontend assets
app.use(express.static(publicDir, { extensions: ['html'] }));

// 404 for unknown API endpoints
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// Fallback error handler
app.use(errorHandler);

module.exports = app;
