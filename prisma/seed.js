require('dotenv').config();
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { generateDigitalId } = require('../src/utils/crypto');

const prisma = new PrismaClient();

async function main() {
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@docverify.local').toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@123456';

  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!existingAdmin) {
    await prisma.user.create({
      data: {
        digitalId: generateDigitalId('ADM'),
        email: adminEmail,
        passwordHash: await bcrypt.hash(adminPassword, 12),
        fullName: 'Platform Administrator',
        role: 'ADMIN',
        orgVerified: true,
        isActive: true,
      },
    });
    console.log(`Seeded ADMIN account: ${adminEmail}`);
  } else {
    console.log(`ADMIN account already exists: ${adminEmail}`);
  }

  if (process.env.NODE_ENV !== 'production') {
    const orgEmail = 'registrar@metro-university.edu';
    const existingOrg = await prisma.user.findUnique({ where: { email: orgEmail } });
    if (!existingOrg) {
      await prisma.user.create({
        data: {
          digitalId: generateDigitalId('ORG'),
          email: orgEmail,
          passwordHash: await bcrypt.hash('Org@123456', 12),
          fullName: 'Metro University Registrar',
          role: 'ORGANIZATION',
          orgName: 'Metro University',
          orgType: 'COLLEGE',
          orgVerified: true,
          isActive: true,
        },
      });
      console.log(`Seeded verified ORGANIZATION: ${orgEmail} / Org@123456`);
    }

    const userEmail = 'alice@example.com';
    const existingUser = await prisma.user.findUnique({ where: { email: userEmail } });
    if (!existingUser) {
      await prisma.user.create({
        data: {
          digitalId: generateDigitalId('UID'),
          email: userEmail,
          passwordHash: await bcrypt.hash('User@123456', 12),
          fullName: 'Alice Johnson',
          role: 'USER',
          isActive: true,
        },
      });
      console.log(`Seeded demo USER: ${userEmail} / User@123456`);
    }
  }
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
