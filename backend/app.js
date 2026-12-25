import env, { parseAllowedOrigins } from "./config/env.js";
import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import { APP_NAME, getBranding } from "./config/branding.js";
import { getPgPool } from "./db/index.js";
import { createAppLimiters, createConcurrencyGuard } from "./infrastructure/redis/rateLimiter.js";
import { getRedisClient } from "./infrastructure/redis/redisClient.js";
import { SessionStore } from "./infrastructure/redis/sessionStore.js";
import defaultUserRepository from "./repositories/userRepository.js";
import { AuthSessionRepository } from "./repositories/authSessionRepository.js";
import { createSessionAuthService } from "./services/sessionAuthService.js";
import {
  AI_DEFAULT_MAX_CONCURRENT,
  parseAiConfig,
} from "./config/aiConfig.js";
import {
  createAiProvider,
  createAiService,
  createContextAssembler,
  createUserConsentResolver,
} from "./services/ai/index.js";
import { createAiController } from "./controllers/aiController.js";
import {
  createSessionAuthMiddleware,
  hasForbiddenBrowserHeaders,
} from "./middlewares/sessionAuthMiddleware.js";
import {
  createCsrfMiddleware,
  createGroupCsrfMiddleware,
} from "./middlewares/csrfMiddleware.js";
import { createSessionAuthController } from "./controllers/sessionAuthController.js";
import defaultPresenceService, { PresenceService } from "./services/presenceService.js";

// Routers
import { createAuthRouter } from "./routes/authRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import { createAdminRouter } from "./routes/adminRoutes.js";
import { createSessionRouter } from "./routes/sessionRoutes.js";
import generalRoutes from "./routes/generalRoutes.js";
import streakRoutes from "./routes/streakRoutes.js";
import notesRoutes from "./routes/notesRoute.js";
import plannerRoutes from "./routes/plannerRoute.js";
import goalRoutes from "./routes/goalRoutes.js";
import taskRoutes from "./routes/taskRoutes.js";
import scheduleRoutes from "./routes/scheduleRoutes.js";
import taskOccurrenceRoutes from "./routes/taskOccurrenceRoutes.js";
import routineRoutes from "./routes/routineRoutes.js";
import advisoryRoutes from "./routes/advisoryRoutes.js";
import { createAiRouter } from "./routes/aiRoutes.js";

export const ALLOWED_CORS_HEADERS = [
  "Content-Type",
  "Authorization",
  "X-CSRF-Token",
  "x-timezone",
  "x-account-id",
  "x-client-platform",
  "Idempotency-Key",
];

export function createCorsOptions(envObj = env) {
  const allowedOrigins = new Set(parseAllowedOrigins(envObj));

  return {
    origin(origin, callback) {
      // Allow requests with no Origin header (e.g. curl, health checks, server-to-server)
      if (!origin) {
        return callback(null, true);
      }

      const normalized = String(origin).trim().replace(/\/+$/, "");
      if (normalized !== "null" && allowedOrigins.has(normalized)) {
        return callback(null, true);
      }

      const err = new Error("Origin not allowed by CORS");
      err.statusCode = 403;
      return callback(err);
    },
    allowedHeaders: ALLOWED_CORS_HEADERS,
    credentials: true,
  };
}

export function createErrorHandler(envObj = env) {
  const isDevelopment = envObj?.NODE_ENV === "development";

  return (err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }

    if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
      return res.status(400).json({
        success: false,
        message: "Invalid JSON request body.",
      });
    }

    const statusCode = err.statusCode || err.status || 500;
    if (statusCode >= 500) {
      console.error("[Express Error]", err.message);
    }

    if (isDevelopment) {
      return res.status(statusCode).json({
        success: false,
        message: err.message || "Something went wrong!",
      });
    }

    // PostgreSQL Error Translation (production/non-dev)
    if (err.code === "23505") {
      return res.status(409).json({
        success: false,
        message: "A resource with this identifier or unique property already exists.",
      });
    }
    if (err.code === "23503") {
      return res.status(400).json({
        success: false,
        message: "Referenced related resource does not exist or cannot be modified.",
      });
    }
    if (err.code === "23514") {
      return res.status(400).json({
        success: false,
        message: "Data validation error.",
      });
    }
    if (err.code === "22P02") {
      return res.status(400).json({
        success: false,
        message: "Invalid ID or input format.",
      });
    }

    return res.status(statusCode).json({
      success: false,
      message:
        statusCode >= 500
          ? "Something went wrong!"
          : err.message || "Something went wrong!",
    });
  };
}

export function createApp(options = {}) {
  const envObj = options.env || env;
  const resolvePool = options.getPool || getPgPool;
  const resolveRedis = options.getRedisClient || getRedisClient;

  const app = express();

  // Trust exactly 1 reverse-proxy hop (Vercel edge proxy) so req.ip and rate-limiters
  // extract the client IP accurately without trusting spoofed multi-hop headers.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  // Distributed rate limiters (Upstash in production; node-redis locally; bypassed in test unless enabled)
  const limiters =
    options.limiters ||
    createAppLimiters({
      enableInTest: Boolean(options.enableRateLimitInTest),
      getClient: resolveRedis,
      envObj,
      keyPrefix: options.redisKeyPrefix || envObj.REDIS_KEY_PREFIX,
    });

  // App-scoped opaque session dependencies (shares Redis & config per createApp instance)
  const hmacSecret = envObj.SESSION_HMAC_SECRET || env.SESSION_HMAC_SECRET;
  const appSessionStore = new SessionStore({
    getClient: resolveRedis,
    keyPrefix: options.redisKeyPrefix || envObj.REDIS_KEY_PREFIX,
  });
  const appAuthSessionRepo = options.authSessionRepository || new AuthSessionRepository();
  const appSessionAuthService =
    options.sessionAuthService ||
    createSessionAuthService({
      sessionStore: appSessionStore,
      authSessionRepository: appAuthSessionRepo,
      hmacSecret,
      renewalIntervalSeconds: envObj.SESSION_RENEWAL_INTERVAL_SECONDS,
      nowFn: options.nowFn,
    });
  const appSessionMiddleware = createSessionAuthMiddleware({
    sessionAuthService: appSessionAuthService,
    userRepository: options.userRepository,
    envObj,
    hmacSecret,
  });
  const appCsrfProtection = createCsrfMiddleware({ envObj, hmacSecret });
  const appGroupCsrfProtection = createGroupCsrfMiddleware({
    envObj,
    hmacSecret,
    sessionAuthService: appSessionAuthService,
  });
  const appPresenceService =
    options.presenceService ||
    (options.getRedisClient
      ? new PresenceService({ getRedis: resolveRedis })
      : defaultPresenceService);
  const appSessionAuthController = createSessionAuthController({
    sessionAuthService: appSessionAuthService,
    userRepository: options.userRepository,
    authSessionRepository: appAuthSessionRepo,
    sessionStore: appSessionStore,
    presenceService: appPresenceService,
    getDb: options.getDb,
    envObj,
    hmacSecret,
  });

  // Application-level AI service (created once per app instance; disabled by default)
  const resolvedUserRepo = options.userRepository || defaultUserRepository;
  const resolvedAiConfig = options.aiConfig || envObj.AI || parseAiConfig(envObj);
  const aiKeyPrefix = options.redisKeyPrefix || envObj.REDIS_KEY_PREFIX;
  let appAiService = options.aiService || null;

  if (!appAiService) {
    const aiProvider = options.aiProvider || createAiProvider(resolvedAiConfig);
    const aiEnabled =
      Boolean(resolvedAiConfig?.enabled) && resolvedAiConfig?.provider !== "disabled";

    if (aiEnabled) {
      const aiConcurrencyGuard =
        options.aiConcurrencyGuard ||
        createConcurrencyGuard({
          name: "ai",
          maxConcurrent: AI_DEFAULT_MAX_CONCURRENT,
          keyPrefix: aiKeyPrefix,
          getClient: resolveRedis,
        });
      const aiConsentResolver =
        options.aiConsentResolver ||
        createUserConsentResolver({ userRepository: resolvedUserRepo });
      const aiContextAssembler =
        options.aiContextAssembler ||
        createContextAssembler({ userRepository: resolvedUserRepo });

      appAiService = createAiService({
        aiConfig: resolvedAiConfig,
        provider: aiProvider,
        consentResolver: aiConsentResolver,
        contextAssembler: aiContextAssembler,
        rateLimiter: options.aiRateLimiter || limiters.aiLimiter,
        concurrencyGuard: aiConcurrencyGuard,
        telemetrySink: options.aiTelemetrySink,
      });
    } else {
      appAiService = createAiService({
        aiConfig: resolvedAiConfig,
        provider: aiProvider,
        telemetrySink: options.aiTelemetrySink,
      });
    }
  }

  const appAiController = createAiController({
    aiService: appAiService,
    aiConfig: resolvedAiConfig,
    userRepository: resolvedUserRepo,
  });

  // Expose per-app opaque middlewares cleanly for modular route mounting & integration tests
  app.locals.sessionAuth = appSessionMiddleware;
  app.locals.csrfProtection = appCsrfProtection;
  app.locals.groupCsrfProtection = appGroupCsrfProtection;

  // Enforce non-browser barrier before global CORS on desktop endpoints (never emits CORS allow headers)
  app.use("/api/auth/desktop", (req, res, next) => {
    if (req.method === "OPTIONS" || hasForbiddenBrowserHeaders(req.headers)) {
      return res.status(403).json({
        success: false,
        code: "DESKTOP_BROWSER_ORIGIN_FORBIDDEN",
        message: "Desktop login endpoint does not accept browser-origin requests.",
      });
    }
    return next();
  });

  app.use(cors(createCorsOptions(envObj)));
  app.use(express.json());
  app.use(cookieParser());

  // Liveness endpoint (safe, zero credential/internal exposure)
  const { APP_NAME: appDisplayName } = getBranding(envObj);
  app.get("/health", (req, res) => {
    res.status(200).json({
      success: true,
      status: "ok",
      message: `${appDisplayName || APP_NAME} API is running!`,
      timestamp: new Date().toISOString(),
    });
  });

  // Readiness endpoint checking database connectivity without leaking credentials or stack traces
  app.get("/health/ready", async (req, res) => {
    try {
      const pool = resolvePool();
      await pool.query("SELECT 1;");
      res.status(200).json({
        success: true,
        status: "ready",
        database: "connected",
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        success: false,
        status: "degraded",
        database: "unavailable",
        timestamp: new Date().toISOString(),
      });
    }
  });

  // Mount Routes
  app.use(
    "/api/auth",
    limiters.authLimiter,
    createAuthRouter(limiters, {
      sessionAuth: appSessionMiddleware.sessionAuth,
      csrfProtection: appCsrfProtection,
      groupCsrfProtection: appGroupCsrfProtection,
      sessionAuthController: appSessionAuthController,
    })
  );
  app.use("/api/session", createSessionRouter(limiters));
  app.use("/api/user", limiters.apiLimiter, userRoutes);
  app.use("/api/admin", limiters.apiLimiter, createAdminRouter(limiters));
  app.use("/api/general", limiters.apiLimiter, generalRoutes);
  app.use("/api/streak", limiters.apiLimiter, streakRoutes);
  app.use("/api/notes", limiters.apiLimiter, notesRoutes);
  app.use("/api/goal", limiters.apiLimiter, goalRoutes);
  app.use("/api/task", limiters.apiLimiter, taskRoutes);
  app.use("/api/planner", limiters.apiLimiter, plannerRoutes);
  app.use("/api/schedule-block", limiters.apiLimiter, scheduleRoutes);
  app.use("/api/schedule-blocks", limiters.apiLimiter, scheduleRoutes);
  app.use("/api/task-occurrences", limiters.apiLimiter, taskOccurrenceRoutes);
  app.use("/api/routines", limiters.apiLimiter, routineRoutes);
  app.use("/api/routine", limiters.apiLimiter, routineRoutes);
  app.use("/api/advisories", limiters.apiLimiter, advisoryRoutes);
  // Note: /api/ai delegates rate limiting & concurrency directly to aiService (exact 1x counting)
  app.use(
    "/api/ai",
    createAiRouter({
      sessionAuth: appSessionMiddleware.sessionAuth,
      csrfProtection: appCsrfProtection,
      aiController: appAiController,
    })
  );

  if (typeof options.registerExtraRoutes === "function") {
    options.registerExtraRoutes(app, {
      sessionAuth: appSessionMiddleware,
      csrfProtection: appCsrfProtection,
    });
  }

  // 404 handler for unmatched routes
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      message: "Route not found.",
    });
  });

  app.use(createErrorHandler(envObj));

  return app;
}

const app = createApp();
export default app;
