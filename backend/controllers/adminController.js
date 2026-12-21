import userRepository, { parseAdminUsersPagination } from "../repositories/userRepository.js";
import streakRepository from "../repositories/streakRepository.js";
import authSessionRepository, { normalizeSessionUuid } from "../repositories/authSessionRepository.js";
import sessionStore from "../infrastructure/redis/sessionStore.js";
import presenceService, { computePresenceStatus } from "../services/presenceService.js";
import { getDrizzleDb } from "../db/index.js";
import { sessions } from "../db/schema/sessions.js";
import { authSessions } from "../db/schema/authSessions.js";
import { users } from "../db/schema/users.js";
import { tasks } from "../db/schema/tasks.js";
import { goals } from "../db/schema/goals.js";
import { scheduleBlocks } from "../db/schema/scheduleBlocks.js";
import { sessionFeedback } from "../db/schema/sessionFeedback.js";
import { dailyStats } from "../db/schema/dailyStats.js";
import { taskOccurrences } from "../db/schema/taskOccurrences.js";
import { and, count, desc, eq, gte, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { validationResult } from "express-validator";
import DeveloperDataService from "../services/developerDataService.js";
import { sendSafeError } from "../utils/httpError.js";

class adminController {
  static async getUsers(req, res) {
    try {
      const { page, limit } = parseAdminUsersPagination(req.query || {});
      const { users: usersList, pagination } = await userRepository.findPaginated({
        page,
        limit,
      });
      res.json({
        success: true,
        users: usersList,
        pagination,
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.getUsers",
        fallbackMessage: "Failed to fetch users.",
      });
    }
  }

  static async removeUsers(req, res) {
    const errors = [];
    async function deleteAccount(id) {
      const user = await userRepository.delete(id);
      if (!user) {
        errors.push({
          id,
          message: "User not found.",
        });
        return;
      }
      await sessionStore.revokeAllForUser(user.id).catch((err) => {
        console.error("[AdminController] Non-fatal Redis cleanup error during removeUsers:", err?.message);
      });
    }
    try {
      const list = req.body?.data;
      if (Array.isArray(list) && list.length > 0) {
        for (const element of list) {
          await deleteAccount(element);
        }
      }
      if (errors.length > 0) {
        const errorDetails = errors.map((err) => `${err.id}: ${err.message}`).join(", ");
        return res.status(400).json({
          success: false,
          message: `Failed users: ${errorDetails}`,
          errors,
        });
      }
      res.json({
        success: true,
        message: "Users removed successfully.",
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.removeUsers",
        fallbackMessage: "Failed to remove users.",
      });
    }
  }

  static async addUsers(req, res) {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const { username, fullName, email, password, type } = req.body || {};

      const existingEmail = await userRepository.findByEmail(email);
      const existingUser = await userRepository.findByUsername(username);
      if (existingUser) {
        return res.status(400).json({
          success: false,
          message: "Username already exists.",
        });
      }

      if (existingEmail) {
        return res.status(400).json({
          success: false,
          message: "Email already used.",
        });
      }

      const db = getDrizzleDb();
      const user = await db.transaction(async (tx) => {
        const createdUser = await userRepository.create(
          {
            username,
            fullName,
            email,
            password,
            accountType: type || "user",
            isEmailVerified: true,
          },
          tx
        );

        await streakRepository.createForUser(createdUser.id, {}, tx);
        return createdUser;
      });

      const { password: _p, passwordHash: _ph, ...userObj } = user;

      res.status(201).json({
        success: true,
        message: "User created successfully.",
        user: userObj,
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.addUsers",
        fallbackMessage: "Failed to create user.",
      });
    }
  }

  static async updateUser(req, res) {
    try {
      const { id, user } = req.body || {};
      if (!id || !user || typeof user !== "object") {
        return res.status(400).json({
          success: false,
          message: "Invalid user update payload.",
        });
      }

      const existingUser = await userRepository.findById(id);
      if (!existingUser) {
        return res.status(404).json({
          success: false,
          message: "User not found.",
        });
      }

      const updateData = {};
      if (user.username !== undefined) updateData.username = user.username;
      if (user.fullName !== undefined) updateData.fullName = user.fullName;
      if (user.email !== undefined) updateData.email = user.email;
      if (user.type !== undefined) updateData.accountType = user.type;
      if (user.isActive !== undefined) updateData.isActive = Boolean(user.isActive);
      if (user.isEmailVerified !== undefined) updateData.isEmailVerified = Boolean(user.isEmailVerified);
      if (user.password) updateData.password = user.password;

      const roleChanged =
        updateData.accountType !== undefined &&
        updateData.accountType !== existingUser.accountType;
      const deactivated = updateData.isActive === false;
      const passwordChanged = Boolean(updateData.password);
      const shouldInvalidateSessions = roleChanged || deactivated || passwordChanged;

      const db = getDrizzleDb();
      const updated = await db.transaction(async (tx) => {
        const updatedRow = await userRepository.update(
          id,
          shouldInvalidateSessions
            ? { ...updateData, incrementAuthVersion: true }
            : updateData,
          tx
        );

        if (shouldInvalidateSessions) {
          const revokeReason = deactivated
            ? "admin_deactivated"
            : roleChanged
            ? "role_change"
            : "admin_password_reset";
          await authSessionRepository.markAllRevokedForUser(id, revokeReason, {}, tx);
        }

        return updatedRow;
      });

      if (shouldInvalidateSessions) {
        await sessionStore.revokeAllForUser(id).catch((err) => {
          console.error("[AdminController] Non-fatal Redis cleanup error during updateUser:", err?.message);
        });
        if (deactivated) {
          await presenceService.markOffline(id).catch(() => null);
        }
      }

      const { password: _p, passwordHash: _ph, ...userObj } = updated;

      res.json({
        success: true,
        message: "User updated successfully.",
        updateUser: userObj,
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.updateUser",
        fallbackMessage: "Failed to update user.",
      });
    }
  }

  static async getUserDetails(req, res) {
    try {
      const { id } = req.params;
      const user = await userRepository.findById(id);
      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found.",
        });
      }

      const db = getDrizzleDb();
      const [streak, sessionsStats, tasksStats, goalsStats, recentSessions, recentTasks] = await Promise.all([
        streakRepository.findByUserId(user.id),
        db
          .select({
            count: count(),
            totalMinutes: sql`coalesce(sum(${sessions.totalFocusMinutes}), 0)`,
          })
          .from(sessions)
          .where(eq(sessions.userId, user.id)),
        db
          .select({
            count: count(),
            completedCount: sql`coalesce(count(case when ${tasks.status} = 'completed' then 1 end), 0)`,
          })
          .from(tasks)
          .where(eq(tasks.userId, user.id)),
        db
          .select({ count: count() })
          .from(goals)
          .where(eq(goals.userId, user.id)),
        db
          .select()
          .from(sessions)
          .where(eq(sessions.userId, user.id))
          .orderBy(desc(sessions.createdAt))
          .limit(8),
        db
          .select()
          .from(tasks)
          .where(eq(tasks.userId, user.id))
          .orderBy(desc(tasks.createdAt))
          .limit(8),
      ]);

      const { password, passwordHash, ...sanitizedUser } = user;

      res.status(200).json({
        success: true,
        user: sanitizedUser,
        streak: streak || null,
        stats: {
          totalSessions: Number(sessionsStats[0]?.count || 0),
          totalFocusMinutes: Number(sessionsStats[0]?.totalMinutes || 0),
          totalTasks: Number(tasksStats[0]?.count || 0),
          completedTasks: Number(tasksStats[0]?.completedCount || 0),
          totalGoals: Number(goalsStats[0]?.count || 0),
        },
        recentSessions: recentSessions || [],
        recentTasks: recentTasks || [],
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.getUserDetails",
        fallbackMessage: "Failed to fetch user details.",
      });
    }
  }

  static async getSessions(req, res) {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
      const skip = (page - 1) * limit;
      const { userId } = req.query;

      const db = getDrizzleDb();
      const whereClause = userId ? eq(sessions.userId, userId) : undefined;

      const [countResult, rows, aggregateRows, feedbackAvgRows, recentDayRows] = await Promise.all([
        whereClause
          ? db.select({ count: count() }).from(sessions).where(whereClause)
          : db.select({ count: count() }).from(sessions),
        db
          .select({
            session: sessions,
            userFullName: users.fullName,
            username: users.username,
            userEmail: users.email,
          })
          .from(sessions)
          .leftJoin(users, eq(sessions.userId, users.id))
          .where(whereClause)
          .orderBy(desc(sessions.createdAt))
          .offset(skip)
          .limit(limit),
        db
          .select({
            totalSessions: count(),
            activeSessions: sql`coalesce(count(case when ${sessions.status} = 'active' then 1 end), 0)`,
            abandonedSessions: sql`coalesce(count(case when ${sessions.status} != 'active' and ${sessions.completionType} = 'abandoned' then 1 end), 0)`,
            completedSessions: sql`coalesce(count(case when ${sessions.status} != 'active' and coalesce(${sessions.completionType}::text, 'completed') != 'abandoned' then 1 end), 0)`,
            totalFocusSeconds: sql`coalesce(sum(coalesce(nullif(${sessions.durationSeconds}, 0), ${sessions.totalFocusMinutes} * 60, 0)), 0)`,
          })
          .from(sessions)
          .where(whereClause),
        db
          .select({
            avgFocus: sql`avg(${sessionFeedback.focusRating})`,
          })
          .from(sessionFeedback)
          .innerJoin(sessions, eq(sessionFeedback.sessionId, sessions.id))
          .where(whereClause),
        db
          .select({
            day: sql`to_char(${sessions.startedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
            count: count(),
            totalSeconds: sql`coalesce(sum(coalesce(nullif(${sessions.durationSeconds}, 0), ${sessions.totalFocusMinutes} * 60, 0)), 0)`,
          })
          .from(sessions)
          .where(
            whereClause
              ? and(whereClause, gte(sessions.startedAt, sql`now() - interval '14 days'`))
              : gte(sessions.startedAt, sql`now() - interval '14 days'`)
          )
          .groupBy(sql`to_char(${sessions.startedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`),
      ]);

      const total = Number(countResult[0]?.count || 0);
      const agg = aggregateRows[0] || {};
      const avgFocusRaw = Number(feedbackAvgRows[0]?.avgFocus);
      const avgFocusRating =
        Number.isFinite(avgFocusRaw) && avgFocusRaw > 0
          ? Number(avgFocusRaw.toFixed(1))
          : null;

      const formatted = rows.map(({ session, userFullName, username, userEmail }) => ({
        ...session,
        userName: userFullName || username || "Unknown User",
        userEmail: userEmail || "",
      }));

      res.status(200).json({
        success: true,
        sessions: formatted,
        summary: {
          totalSessions: Number(agg.totalSessions || total),
          activeSessions: Number(agg.activeSessions || 0),
          completedSessions: Number(agg.completedSessions || 0),
          abandonedSessions: Number(agg.abandonedSessions || 0),
          totalFocusSeconds: Number(agg.totalFocusSeconds || 0),
          avgFocusRating,
          dailyCounts: recentDayRows.map((r) => ({
            day: r.day,
            count: Number(r.count || 0),
            minutes: Math.round(Number(r.totalSeconds || 0) / 60),
          })),
        },
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.getSessions",
        fallbackMessage: "Failed to fetch admin sessions.",
      });
    }
  }

  static async getUserFullData(req, res) {
    try {
      const { id } = req.params;
      const user = await userRepository.findById(id);
      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found.",
        });
      }

      const db = getDrizzleDb();
      const [
        streak,
        allSessions,
        allTasks,
        allGoals,
        allScheduleBlocks,
        recentDailyStats,
        feedbackRows,
        taskOccurrencesList,
      ] = await Promise.all([
        streakRepository.findByUserId(user.id),
        db
          .select()
          .from(sessions)
          .where(eq(sessions.userId, user.id))
          .orderBy(desc(sessions.createdAt)),
        db
          .select()
          .from(tasks)
          .where(eq(tasks.userId, user.id))
          .orderBy(desc(tasks.createdAt)),
        db
          .select()
          .from(goals)
          .where(eq(goals.userId, user.id))
          .orderBy(desc(goals.createdAt)),
        db
          .select()
          .from(scheduleBlocks)
          .where(eq(scheduleBlocks.userId, user.id))
          .orderBy(desc(scheduleBlocks.productDate)),
        db
          .select()
          .from(dailyStats)
          .where(eq(dailyStats.userId, user.id))
          .orderBy(desc(dailyStats.productDate))
          .limit(14),
        db
          .select({
            sessionId: sessionFeedback.sessionId,
            moodRating: sessionFeedback.moodRating,
            focusRating: sessionFeedback.focusRating,
            distractionsNotes: sessionFeedback.distractionsNotes,
            submittedAt: sessionFeedback.submittedAt,
          })
          .from(sessionFeedback)
          .innerJoin(sessions, eq(sessionFeedback.sessionId, sessions.id))
          .where(eq(sessions.userId, user.id)),
        db
          .select({
            taskId: taskOccurrences.taskId,
            outcome: taskOccurrences.outcome,
          })
          .from(taskOccurrences)
          .where(eq(taskOccurrences.userId, user.id)),
      ]);

      const feedbackMap = new Map();
      feedbackRows.forEach((fb) => feedbackMap.set(fb.sessionId, fb));

      const enrichedSessions = allSessions.map((s) => ({
        ...s,
        feedback: feedbackMap.get(s.id) || null,
        durationMinutes: Math.round(
          (s.durationSeconds || s.totalFocusMinutes * 60 || 0) / 60
        ),
      }));

      const rescheduleCounts = {};
      taskOccurrencesList.forEach((occ) => {
        if (occ.outcome === "rescheduled") {
          rescheduleCounts[occ.taskId] = (rescheduleCounts[occ.taskId] || 0) + 1;
        }
      });

      const enrichedTasks = allTasks.map((t) => ({
        ...t,
        rescheduleCount: rescheduleCounts[t.id] || 0,
      }));

      const { password, passwordHash, ...sanitizedUser } = user;

      const totalFocusMinutes = enrichedSessions.reduce(
        (sum, s) =>
          sum + (s.totalFocusMinutes || Math.round((s.durationSeconds || 0) / 60)),
        0
      );

      res.status(200).json({
        success: true,
        user: sanitizedUser,
        streak: streak || null,
        stats: {
          totalSessions: enrichedSessions.length,
          completedSessions: enrichedSessions.filter(
            (s) => s.status === "completed" || s.completionType === "completed"
          ).length,
          activeSessions: enrichedSessions.filter((s) => s.status === "active").length,
          totalFocusMinutes,
          totalTasks: enrichedTasks.length,
          completedTasks: enrichedTasks.filter((t) => t.status === "completed").length,
          todoTasks: enrichedTasks.filter((t) => t.status === "todo").length,
          inProgressTasks: enrichedTasks.filter((t) => t.status === "in_progress").length,
          totalGoals: allGoals.length,
          totalScheduleBlocks: allScheduleBlocks.length,
        },
        sessions: enrichedSessions,
        tasks: enrichedTasks,
        goals: allGoals,
        scheduleBlocks: allScheduleBlocks,
        dailyStats: recentDailyStats,
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.getUserFullData",
        fallbackMessage: "Failed to fetch user data.",
      });
    }
  }

  static async getActivity(req, res) {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 40));
      const skip = (page - 1) * limit;
      const statusFilter = String(req.query.status || "all").toLowerCase();
      const clientFilter = String(req.query.clientType || "all").toLowerCase();
      const userIdFilter = req.query.userId ? String(req.query.userId).trim() : null;

      const now = new Date();
      const nowMs = now.getTime();
      const startOfToday = new Date(now);
      startOfToday.setUTCHours(0, 0, 0, 0);

      const db = getDrizzleDb();

      // Build filter conditions for sign-in history (auth_sessions)
      const historyConds = [];
      if (userIdFilter) {
        historyConds.push(eq(authSessions.userId, userIdFilter));
      }
      if (clientFilter === "web" || clientFilter === "electron") {
        historyConds.push(eq(authSessions.clientType, clientFilter));
      }
      if (statusFilter === "active") {
        historyConds.push(isNull(authSessions.revokedAt));
        historyConds.push(gte(authSessions.expiresAt, now));
      } else if (statusFilter === "signed_out") {
        historyConds.push(eq(authSessions.revokeReason, "logout"));
      } else if (statusFilter === "revoked") {
        historyConds.push(isNotNull(authSessions.revokedAt));
      } else if (statusFilter === "expired") {
        historyConds.push(
          or(
            lte(authSessions.expiresAt, now),
            eq(authSessions.revokeReason, "expired")
          )
        );
      }

      const historyWhere = historyConds.length > 0 ? and(...historyConds) : undefined;

      const [
        allUsers,
        activeFocusRows,
        activeAuthRows,
        historyCountRows,
        historyRows,
        signInsTodayRows,
      ] = await Promise.all([
        userRepository.findAll(),
        db
          .select({
            userId: sessions.userId,
            sessionId: sessions.id,
            title: sessions.title,
            startedAt: sessions.startedAt,
            plannedDurationSeconds: sessions.plannedDurationSeconds,
            durationSeconds: sessions.durationSeconds,
          })
          .from(sessions)
          .where(eq(sessions.status, "active")),
        db
          .select({
            userId: authSessions.userId,
            id: authSessions.id,
            clientType: authSessions.clientType,
            deviceLabel: authSessions.deviceLabel,
            createdAt: authSessions.createdAt,
            lastActiveAt: authSessions.lastActiveAt,
          })
          .from(authSessions)
          .where(and(isNull(authSessions.revokedAt), gte(authSessions.expiresAt, now)))
          .orderBy(desc(authSessions.lastActiveAt)),
        historyWhere
          ? db.select({ count: count() }).from(authSessions).where(historyWhere)
          : db.select({ count: count() }).from(authSessions),
        db
          .select({
            session: authSessions,
            userFullName: users.fullName,
            username: users.username,
            userEmail: users.email,
            accountType: users.accountType,
          })
          .from(authSessions)
          .leftJoin(users, eq(authSessions.userId, users.id))
          .where(historyWhere)
          .orderBy(desc(authSessions.createdAt))
          .offset(skip)
          .limit(limit),
        db
          .select({ count: count() })
          .from(authSessions)
          .where(gte(authSessions.createdAt, startOfToday)),
      ]);

      const heartbeats = await presenceService.getAllHeartbeats(allUsers.map((u) => u.id));

      const focusByUser = new Map();
      for (const row of activeFocusRows) {
        if (!focusByUser.has(row.userId)) {
          focusByUser.set(row.userId, row);
        }
      }

      const authByUser = new Map();
      for (const row of activeAuthRows) {
        const list = authByUser.get(row.userId) || [];
        list.push(row);
        authByUser.set(row.userId, list);
      }

      const summary = {
        working: 0,
        online: 0,
        idle: 0,
        offline: 0,
        activeDevices: activeAuthRows.length,
        signInsToday: Number(signInsTodayRows[0]?.count || 0),
      };

      const STATUS_ORDER = { working: 0, online: 1, idle: 2, offline: 3 };

      const enrichedUsers = allUsers
        .map((u) => {
          const hb = heartbeats.get(u.id) || null;
          const activeFocus = focusByUser.get(u.id) || null;
          const userAuths = authByUser.get(u.id) || [];
          const latestAuth = userAuths[0] || null;

          const presenceStatus = computePresenceStatus({
            heartbeat: hb,
            hasActiveFocusSession: Boolean(activeFocus),
            lastAuthActiveAt: latestAuth?.lastActiveAt || null,
            nowMs,
          });

          summary[presenceStatus] += 1;

          const lastSeenCandidates = [
            hb?.lastHeartbeatAt ? new Date(hb.lastHeartbeatAt).getTime() : 0,
            latestAuth?.lastActiveAt ? new Date(latestAuth.lastActiveAt).getTime() : 0,
            u.lastLogin ? new Date(u.lastLogin).getTime() : 0,
          ].filter((ts) => Number.isFinite(ts) && ts > 0);
          const lastSeenAt =
            lastSeenCandidates.length > 0
              ? new Date(Math.max(...lastSeenCandidates)).toISOString()
              : null;

          return {
            ...u,
            presenceStatus,
            currentRoute: hb?.route || (activeFocus ? "/focus-page" : ""),
            routeLabel: hb?.routeLabel || (activeFocus ? "Focus" : ""),
            activeTaskTitle: activeFocus?.title || hb?.activeTaskTitle || "",
            hasActiveFocusSession: Boolean(activeFocus),
            activeFocusStartedAt: activeFocus?.startedAt || null,
            clientType: hb?.clientType || latestAuth?.clientType || null,
            deviceLabel: hb?.deviceLabel || latestAuth?.deviceLabel || "",
            activeDeviceCount: userAuths.length,
            lastSeenAt,
          };
        })
        .sort((a, b) => {
          const rankDiff = (STATUS_ORDER[a.presenceStatus] ?? 3) - (STATUS_ORDER[b.presenceStatus] ?? 3);
          if (rankDiff !== 0) return rankDiff;
          const aTs = a.lastSeenAt ? new Date(a.lastSeenAt).getTime() : 0;
          const bTs = b.lastSeenAt ? new Date(b.lastSeenAt).getTime() : 0;
          return bTs - aTs;
        });

      const totalHistory = Number(historyCountRows[0]?.count || 0);
      const signInHistory = historyRows.map(
        ({ session, userFullName, username, userEmail, accountType }) => {
          let sessionState = "active";
          if (session.revokedAt) {
            sessionState =
              session.revokeReason === "logout" || session.revokeReason === "logout_all"
                ? "signed_out"
                : session.revokeReason === "expired"
                ? "expired"
                : "revoked";
          } else if (session.expiresAt && new Date(session.expiresAt).getTime() <= nowMs) {
            sessionState = "expired";
          }

          return {
            id: session.id,
            userId: session.userId,
            userName: userFullName || username || "Unknown User",
            username: username || "",
            userEmail: userEmail || "",
            accountType: accountType || "user",
            clientType: session.clientType,
            deviceLabel: session.deviceLabel,
            rememberMe: Boolean(session.rememberMe),
            createdAt: session.createdAt,
            lastActiveAt: session.lastActiveAt,
            expiresAt: session.expiresAt,
            revokedAt: session.revokedAt || null,
            revokeReason: session.revokeReason || null,
            state: sessionState,
          };
        }
      );

      res.status(200).json({
        success: true,
        presenceSummary: summary,
        users: enrichedUsers,
        signInHistory,
        pagination: {
          page,
          limit,
          total: totalHistory,
          totalPages: Math.max(1, Math.ceil(totalHistory / limit)),
          hasNextPage: skip + limit < totalHistory,
          hasPrevPage: page > 1,
        },
        generatedAt: now.toISOString(),
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.getActivity",
        fallbackMessage: "Failed to fetch user activity.",
      });
    }
  }

  static async revokeAuthSession(req, res) {
    try {
      const cleanSessionId = normalizeSessionUuid(req.params?.sessionId);
      if (!cleanSessionId) {
        return res.status(400).json({
          success: false,
          message: "Invalid session ID format.",
        });
      }

      const existing = await authSessionRepository.findById(cleanSessionId);
      if (!existing) {
        return res.status(404).json({
          success: false,
          message: "Auth session not found.",
        });
      }

      if (existing.revokedAt) {
        return res.status(200).json({
          success: true,
          message: "Session was already revoked.",
          sessionId: cleanSessionId,
        });
      }

      await sessionStore.revokeBySessionId(cleanSessionId, existing.userId).catch((err) => {
        console.error("[AdminController] Non-fatal Redis revoke error:", err?.message);
      });
      await authSessionRepository.markRevoked(
        cleanSessionId,
        existing.userId,
        "admin_revoked",
        new Date()
      );

      // Clear live presence if the user has no remaining active sessions
      const remaining = await authSessionRepository.listByUser(existing.userId, {
        page: 1,
        limit: 1,
        includeRevoked: false,
      });
      if (!remaining?.sessions || remaining.sessions.length === 0) {
        await presenceService.markOffline(existing.userId).catch(() => null);
      }

      res.status(200).json({
        success: true,
        message: "Device session revoked.",
        sessionId: cleanSessionId,
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.revokeAuthSession",
        fallbackMessage: "Failed to revoke auth session.",
      });
    }
  }

  static async getDeveloperDatasets(req, res) {
    try {
      const datasets = await DeveloperDataService.getDatasets();
      res.status(200).json({ success: true, datasets });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.developerData",
        fallbackMessage: "Failed to process developer data request.",
      });
    }
  }

  static async previewDeveloperData(req, res) {
    try {
      const preview = await DeveloperDataService.preview(req.body);
      res.status(200).json({ success: true, preview });
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.developerData",
        fallbackMessage: "Failed to process developer data request.",
      });
    }
  }

  static async generateDeveloperData(req, res) {
    try {
      const result = await DeveloperDataService.generate(req.body);
      res.status(200).json(result);
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.developerData",
        fallbackMessage: "Failed to process developer data request.",
      });
    }
  }

  static async addDataToUser(req, res) {
    try {
      const result = await DeveloperDataService.addDataToUser(req.body);
      res.status(200).json(result);
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.developerData",
        fallbackMessage: "Failed to process developer data request.",
      });
    }
  }

  static async deleteDeveloperDataset(req, res) {
    try {
      const result = await DeveloperDataService.deleteDataset(req.params.id);
      res.status(200).json(result);
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.developerData",
        fallbackMessage: "Failed to process developer data request.",
      });
    }
  }

  static async validateDeveloperData(req, res) {
    try {
      const { userId } = req.body;
      const result = await DeveloperDataService.validateUserData(userId);
      res.status(200).json(result);
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.developerData",
        fallbackMessage: "Failed to process developer data request.",
      });
    }
  }

  static async cleanupDeveloperData(req, res) {
    try {
      const { userId } = req.body;
      const result = await DeveloperDataService.cleanupUserData(userId);
      res.status(200).json(result);
    } catch (error) {
      sendSafeError(res, error, {
        context: "AdminController.developerData",
        fallbackMessage: "Failed to process developer data request.",
      });
    }
  }
}

export default adminController;
