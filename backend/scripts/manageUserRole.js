import { getDrizzleDb, closePgPool } from "../db/index.js";
import { userRepository } from "../repositories/userRepository.js";
import { authSessionRepository } from "../repositories/authSessionRepository.js";
import { sessionStore } from "../infrastructure/redis/sessionStore.js";
import { closeRedisClient } from "../infrastructure/redis/redisClient.js";

/**
 * Shared CLI utility function to promote or demote a user's role.
 * Increments users.auth_version atomically and revokes active sessions.
 *
 * @param {"admin" | "user"} targetRole
 * @param {string} commandName
 */
export async function setUserRole(targetRole, commandName) {
  const emailArg = process.argv[2];

  if (!emailArg || !emailArg.trim()) {
    console.error(`Usage: npm run ${commandName} -- <email>`);
    process.exit(1);
  }

  const cleanEmail = emailArg.trim();

  try {
    const existingUser = await userRepository.findByEmail(cleanEmail);

    if (!existingUser) {
      console.error(`No user found with email: ${cleanEmail}`);
      process.exitCode = 1;
      return;
    }

    const db = getDrizzleDb();
    const updatedUser = await db.transaction(async (tx) => {
      const updated = await userRepository.update(
        existingUser.id,
        {
          accountType: targetRole,
          incrementAuthVersion: true,
        },
        tx
      );
      await authSessionRepository.markAllRevokedForUser(
        existingUser.id,
        "role_change",
        {},
        tx
      );
      return updated;
    });

    if (!updatedUser) {
      console.error(`Failed to update account type for: ${cleanEmail}`);
      process.exitCode = 1;
      return;
    }

    await sessionStore.revokeAllForUser(existingUser.id).catch((err) => {
      console.warn(
        "[manageUserRole] Warning: Redis cleanup skipped/failed (authVersion already incremented):",
        err?.message
      );
    });

    if (targetRole === "admin") {
      console.log("Admin access granted.\n");
    } else {
      console.log("Admin access removed.\n");
    }

    console.log(`Email:       ${updatedUser.email}`);
    console.log(`ID:          ${updatedUser.id}`);
    console.log(`Type:        ${updatedUser.type}`);
    console.log(`AuthVersion: ${updatedUser.authVersion}`);
  } catch (error) {
    console.error(`Failed to execute ${commandName}:`, error.message);
    process.exitCode = 1;
  } finally {
    await closeRedisClient().catch(() => null);
    await closePgPool();
  }
}
