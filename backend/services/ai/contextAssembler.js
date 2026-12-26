/**
 * Authenticated AI context assembly layer for Ask Athena.
 *
 * Security & accuracy invariants:
 * - Always resolves user identity and IANA timezone from authenticated server-side data.
 * - Executes only the 4 read-only, bounded domain tools (never accepts frontend context).
 * - Projects strictly onto `AI_CONTEXT_ALLOWLIST` and passes through `prepareAllowlistedContext()`.
 * - Preserves `source` and `timeWindow` metadata so answer generation separates facts from advice.
 * - Never includes credentials, cookies, tokens, emails, descriptions, or note contents.
 */

import defaultUserRepository from "../../repositories/userRepository.js";
import { getProductDate, getUserTimezone } from "../../utils/dateUtils.js";
import { AI_ERROR_CODES, AiProviderError } from "./aiErrors.js";
import { CONTEXT_LIMITS, prepareAllowlistedContext } from "./contextPreparation.js";
import { createDomainTools, TOOL_LIMITS } from "./domainTools.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const AI_CONTEXT_ALLOWLIST = Object.freeze({
  factsMeta: {
    allow: {
      source: true,
      factual: true,
      timezone: true,
      productDate: true,
      asOf: true,
      focusWindowStart: true,
      focusWindowEnd: true,
      focusRangeDays: true,
    },
  },
  todayOverview: {
    allow: {
      counts: {
        allow: {
          plannedTasksToday: true,
          completedTasksToday: true,
          unfinishedTasksToday: true,
          overdueTasks: true,
          totalUnfinishedTasks: true,
          scheduledBlocksToday: true,
          routinesPlannedToday: true,
          routinesCompletedToday: true,
        },
      },
      focusMinutesToday: true,
      dailyTargetMinutes: true,
      currentStreak: true,
      routinesTruncated: true,
      routines: {
        maxItems: TOOL_LIMITS.maxRoutines,
        items: {
          allow: {
            id: true,
            title: { maxLength: TOOL_LIMITS.maxTitleChars },
            status: true,
            completedSteps: true,
            totalSteps: true,
            estimatedMinutes: true,
            targetTime: true,
          },
        },
      },
    },
  },
  unfinishedTasks: {
    allow: {
      totalMatching: true,
      returnedCount: true,
      truncated: true,
      tasks: {
        maxItems: TOOL_LIMITS.defaultTasksLimit,
        items: {
          allow: {
            id: true,
            title: { maxLength: TOOL_LIMITS.maxTitleChars },
            status: true,
            priority: true,
            estimatedMinutes: true,
            dueDate: true,
            plannedDate: true,
            parentTaskId: true,
            isSubtask: true,
            isPlannedToday: true,
            isOverdue: true,
          },
        },
      },
    },
  },
  todaySchedule: {
    allow: {
      totalBlocks: true,
      returnedCount: true,
      remainingScheduledMinutes: true,
      truncated: true,
      blocks: {
        maxItems: TOOL_LIMITS.defaultScheduleLimit,
        items: {
          allow: {
            id: true,
            kind: true,
            title: { maxLength: TOOL_LIMITS.maxTitleChars },
            startTime: true,
            endTime: true,
            durationMinutes: true,
            status: true,
            taskId: true,
            routineOccurrenceId: true,
          },
        },
      },
    },
  },
  focusSummary: {
    allow: {
      truncated: true,
      totals: {
        allow: {
          sessionsCount: true,
          sessionsCompleted: true,
          sessionsAbandoned: true,
          actualFocusSeconds: true,
          actualBreakSeconds: true,
          plannedFocusSeconds: true,
          plannedBreakSeconds: true,
          avgMood: true,
          avgFocusQuality: true,
          productivityScore: true,
        },
      },
      dailyFocusMinutes: {
        maxItems: 7,
        items: {
          allow: {
            day: true,
            focusMinutes: true,
          },
        },
      },
      recentSessions: {
        maxItems: TOOL_LIMITS.defaultRecentSessionsLimit,
        items: {
          allow: {
            id: true,
            title: { maxLength: TOOL_LIMITS.maxTitleChars },
            productDate: true,
            status: true,
            completionType: true,
            actualFocusSeconds: true,
            actualBreakSeconds: true,
            plannedFocusSeconds: true,
            todosTotal: true,
            todosCompleted: true,
            todoCompletionStatus: true,
          },
        },
      },
    },
  },
});

// Nested allowlist depth for facts/tasks/blocks/sessions needs maxDepth: 4 (context -> section -> array -> item -> field)
export const ASSEMBLED_CONTEXT_LIMITS = Object.freeze({
  ...CONTEXT_LIMITS,
  maxDepth: 5,
  maxTotalBytes: CONTEXT_LIMITS.maxTotalBytes,
});

/**
 * Creates a server-side authenticated context assembler for Ask Athena.
 *
 * @param {{
 *   userRepository?: { findById: (id: string) => Promise<object|null> },
 *   domainTools?: ReturnType<typeof createDomainTools>,
 *   nowFn?: () => Date
 * }} [deps]
 */
export function createContextAssembler(deps = {}) {
  const userRepository = deps.userRepository || defaultUserRepository;
  const domainTools = deps.domainTools || createDomainTools(deps);
  const nowFn =
    typeof deps.nowFn === "function" ? deps.nowFn : () => new Date();

  async function assembleAskAthenaContext({
    userId,
    now,
    focusRangeDays = TOOL_LIMITS.defaultFocusRangeDays,
    tasksLimit = TOOL_LIMITS.defaultTasksLimit,
    scheduleLimit = TOOL_LIMITS.defaultScheduleLimit,
    recentSessionsLimit = TOOL_LIMITS.defaultRecentSessionsLimit,
  } = {}) {
    const cleanUserId = typeof userId === "string" ? userId.trim() : "";
    if (!cleanUserId || !UUID_REGEX.test(cleanUserId)) {
      throw new AiProviderError(
        AI_ERROR_CODES.AI_INVALID_REQUEST,
        "A valid authenticated userId is required to assemble AI context."
      );
    }

    const user = await userRepository.findById(cleanUserId);
    if (!user) {
      throw new AiProviderError(
        AI_ERROR_CODES.AI_INVALID_REQUEST,
        "Authenticated user record was not found."
      );
    }

    const timezone = getUserTimezone(user);
    const effectiveNow =
      now instanceof Date && !Number.isNaN(now.getTime()) ? now : nowFn();
    const productDate = getProductDate(effectiveNow, timezone);

    const authCtx = {
      userId: cleanUserId,
      timezone,
      todayProductDate: productDate,
      now: effectiveNow,
    };

    const [todayOverview, unfinishedTasks, todaySchedule, focusSummary] =
      await Promise.all([
        domainTools.getTodayOverview(authCtx, {}),
        domainTools.getUnfinishedTasks(authCtx, { limit: tasksLimit }),
        domainTools.getTodaySchedule(authCtx, { limit: scheduleLimit }),
        domainTools.getFocusSummary(authCtx, {
          rangeDays: focusRangeDays,
          recentLimit: recentSessionsLimit,
        }),
      ]);

    const rawAssembled = {
      factsMeta: {
        source: "athena_authenticated_context",
        factual: true,
        timezone,
        productDate,
        asOf: effectiveNow.toISOString(),
        focusWindowStart: focusSummary.queryWindow.startDate,
        focusWindowEnd: focusSummary.queryWindow.endDate,
        focusRangeDays: focusSummary.queryWindow.rangeDays,
      },
      todayOverview: {
        counts: todayOverview.counts,
        focusMinutesToday: todayOverview.focusMinutesToday,
        dailyTargetMinutes: todayOverview.dailyTargetMinutes,
        currentStreak: todayOverview.currentStreak,
        routinesTruncated: todayOverview.routinesTruncated,
        routines: todayOverview.routines,
      },
      unfinishedTasks: {
        totalMatching: unfinishedTasks.totalMatching,
        returnedCount: unfinishedTasks.returnedCount,
        truncated: unfinishedTasks.truncated,
        tasks: unfinishedTasks.tasks,
      },
      todaySchedule: {
        totalBlocks: todaySchedule.totalBlocks,
        returnedCount: todaySchedule.returnedCount,
        remainingScheduledMinutes: todaySchedule.remainingScheduledMinutes,
        truncated: todaySchedule.truncated,
        blocks: todaySchedule.blocks,
      },
      focusSummary: {
        truncated: focusSummary.truncated,
        totals: focusSummary.totals,
        dailyFocusMinutes: focusSummary.dailyFocusMinutes,
        recentSessions: focusSummary.recentSessions,
      },
    };

    const { context, meta } = prepareAllowlistedContext(
      rawAssembled,
      AI_CONTEXT_ALLOWLIST,
      ASSEMBLED_CONTEXT_LIMITS
    );

    return {
      context,
      allowlist: AI_CONTEXT_ALLOWLIST,
      limits: ASSEMBLED_CONTEXT_LIMITS,
      meta: {
        ...meta,
        source: "athena_authenticated_context",
        factual: true,
        timezone,
        productDate,
        asOf: effectiveNow.toISOString(),
        focusWindow: focusSummary.queryWindow,
        anyToolTruncated: Boolean(
          meta.truncated ||
            todayOverview.routinesTruncated ||
            unfinishedTasks.truncated ||
            todaySchedule.truncated ||
            focusSummary.truncated
        ),
      },
    };
  }

  return Object.freeze({
    assembleAskAthenaContext,
  });
}
