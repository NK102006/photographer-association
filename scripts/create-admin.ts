// Creates an admin, or gives an existing account the admin role:
//   npm run admin:create -- 98XXXXXXXX "Full Name"
// It prints a temporary password that must be changed at the first login. An existing account
// also gets a new password: registration does not prove who owns a number, so whoever
// registered it earlier must not become an admin with a password they already know.
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");

async function main() {
  const { eq } = await import("drizzle-orm");
  const { db, pool } = await import("../src/db");
  const { auditLog, profiles, sessions, users } = await import("../src/db/schema");
  const { hashPassword, temporaryPassword, temporaryPasswordExpiry } = await import("../src/lib/password");
  const { normalizeMobile } = await import("../src/lib/validation");

  const mobile = normalizeMobile(process.argv[2] ?? "");
  const fullName = process.argv[3]?.trim().slice(0, 80);
  if (!mobile || !fullName) {
    console.error('Usage: npm run admin:create -- <10-digit WhatsApp number> "<Full Name>"');
    process.exitCode = 1;
  } else {
    const password = temporaryPassword();
    const access = {
      passwordHash: await hashPassword(password),
      role: "admin" as const,
      status: "approved" as const,
      statusReason: null,
      mustChangePassword: true,
      temporaryPasswordExpiresAt: temporaryPasswordExpiry(),
    };
    await db.transaction(async (tx) => {
      const [user] = await tx.insert(users).values({ mobile, ...access })
        .onConflictDoUpdate({ target: users.mobile, set: access })
        .returning({ id: users.id });
      await tx.insert(profiles).values({ userId: user.id, fullName })
        .onConflictDoUpdate({ target: profiles.userId, set: { fullName } });
      await tx.delete(sessions).where(eq(sessions.userId, user.id));
      await tx.insert(auditLog).values({ targetId: user.id, action: "admin_created_or_reset" });
    });
    console.log(`Admin ready.\n  WhatsApp number:    ${mobile}\n  Temporary password: ${password} (works for 72 hours)`);
  }
  await pool.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
