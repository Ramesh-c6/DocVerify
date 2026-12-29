const { z } = require('zod');

const DOCUMENT_CATEGORIES = [
  'ID_PROOF',
  'EDUCATION',
  'EMPLOYMENT',
  'GOVERNMENT',
  'CERTIFICATE',
  'OTHER',
];

const ORG_TYPES = ['COLLEGE', 'COMPANY', 'GOVERNMENT', 'OTHER'];

const REVIEW_DECISIONS = ['VERIFIED', 'REJECTED', 'REVOKED'];

const registerSchema = z
  .object({
    accountType: z.enum(['USER', 'ORGANIZATION']).default('USER'),
    fullName: z.string().trim().min(2, 'Full name is required').max(120),
    email: z.string().trim().toLowerCase().email('Valid email is required').max(160),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128)
      .regex(/[A-Za-z]/, 'Password must include at least one letter')
      .regex(/[0-9]/, 'Password must include at least one number'),
    orgName: z.string().trim().max(160).optional(),
    orgType: z.enum(ORG_TYPES).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.accountType === 'ORGANIZATION') {
      if (!data.orgName || data.orgName.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['orgName'],
          message: 'Organization name is required for organization accounts',
        });
      }
      if (!data.orgType) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['orgType'],
          message: 'Organization type is required',
        });
      }
    }
  });

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

const uploadDocumentSchema = z.object({
  title: z.string().trim().min(2, 'Document title is required').max(160),
  category: z.enum(DOCUMENT_CATEGORIES),
  description: z.string().trim().max(500).optional(),
  assignedOrgId: z.string().trim().min(1).optional().or(z.literal('')),
});

const issueDocumentSchema = z.object({
  recipientIdentifier: z.string().trim().min(3, 'Recipient email or Digital ID is required').max(160),
  title: z.string().trim().min(2, 'Document title is required').max(160),
  category: z.enum(DOCUMENT_CATEGORIES),
  description: z.string().trim().max(500).optional(),
});

const reviewDocumentSchema = z.object({
  decision: z.enum(REVIEW_DECISIONS),
  reviewNote: z.string().trim().max(500).optional(),
});

const createShareSchema = z
  .object({
    documentId: z.string().trim().min(1, 'Document is required'),
    recipientName: z.string().trim().min(2, 'Recipient name is required').max(140),
    recipientType: z.enum(ORG_TYPES).default('OTHER'),
    expiresIn: z.enum(['1h', '24h', '7d', '30d', 'custom']).default('24h'),
    customExpiresAt: z.string().optional(),
    maxViews: z
      .union([z.number().int().min(1).max(1000), z.null(), z.literal('')])
      .optional(),
    passcode: z.string().max(32).optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    if (data.passcode && data.passcode.length > 0 && data.passcode.length < 4) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['passcode'],
        message: 'Passcode must be at least 4 characters',
      });
    }
    if (data.expiresIn === 'custom') {
      const dt = data.customExpiresAt ? new Date(data.customExpiresAt) : null;
      if (!dt || Number.isNaN(dt.getTime())) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['customExpiresAt'],
          message: 'Valid custom expiration date is required',
        });
      } else {
        const now = Date.now();
        const maxMs = now + 90 * 24 * 60 * 60 * 1000;
        if (dt.getTime() <= now + 60 * 1000) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['customExpiresAt'],
            message: 'Expiration must be in the future',
          });
        } else if (dt.getTime() > maxMs) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['customExpiresAt'],
            message: 'Expiration cannot exceed 90 days',
          });
        }
      }
    }
  });

const unlockShareSchema = z.object({
  passcode: z.string().min(1, 'Passcode is required').max(32),
});

const adminUserUpdateSchema = z
  .object({
    isActive: z.boolean().optional(),
    orgVerified: z.boolean().optional(),
  })
  .refine((data) => data.isActive !== undefined || data.orgVerified !== undefined, {
    message: 'At least one field (isActive or orgVerified) must be provided',
  });

module.exports = {
  DOCUMENT_CATEGORIES,
  ORG_TYPES,
  REVIEW_DECISIONS,
  registerSchema,
  loginSchema,
  uploadDocumentSchema,
  issueDocumentSchema,
  reviewDocumentSchema,
  createShareSchema,
  unlockShareSchema,
  adminUserUpdateSchema,
};
