require("dotenv").config();
const crypto = require("crypto");
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString("hex");
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(salt + ":" + derivedKey.toString("hex"));
    });
  });
}

async function main() {
  const rawName = process.env.SUPER_ADMIN_NAME;
  const rawEmail = process.env.SUPER_ADMIN_EMAIL;
  const rawPassword = process.env.SUPER_ADMIN_PASSWORD;

  if (!rawName || !rawName.trim()) {
    console.error("Error: SUPER_ADMIN_NAME is required.");
    process.exit(1);
  }

  if (!rawEmail || !rawEmail.trim()) {
    console.error("Error: SUPER_ADMIN_EMAIL is required.");
    process.exit(1);
  }

  if (!rawPassword) {
    console.error("Error: SUPER_ADMIN_PASSWORD is required.");
    process.exit(1);
  }

  const name = rawName.trim();
  const email = rawEmail.trim().toLowerCase();

  try {
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      console.log("User with this email already exists. No changes made.");
      return;
    }

    const passwordHash = await hashPassword(rawPassword);

    await prisma.user.create({
      data: {
        name,
        email,
        passwordHash,
        role: "super_admin",
        status: "active",
        gymId: null,
      },
    });

    console.log("Super Admin created successfully.");
    console.log(`Email: ${email}`);
  } catch (error) {
    console.error("Failed to create Super Admin.");
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
