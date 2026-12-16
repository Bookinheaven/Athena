import env from "../config/env.js";

const SQLSTATE_REGEX = /^[0-9A-Z]{5}$/;

function isInternalRuntimeOrDbError(error) {
  if (!error) return true;
  if (
    error instanceof TypeError ||
    error instanceof ReferenceError ||
    error instanceof RangeError
  ) {
    return true;
  }
  if (error instanceof SyntaxError && error.status !== 400) {
    return true;
  }
  const code = typeof error.code === "string" ? error.code : "";
  if (SQLSTATE_REGEX.test(code)) {
    return true;
  }
  const msg = typeof error.message === "string" ? error.message : "";
  if (
    msg.includes("Failed query:") ||
    msg.includes("ECONNREFUSED") ||
    msg.includes("ETIMEDOUT") ||
    msg.includes("ENOTFOUND")
  ) {
    return true;
  }
  return false;
}

/**
 * Sends HTTP error JSON responses:
 * - In `NODE_ENV === "development"`, surfaces actual error messages for debugging.
 * - Outside development (e.g., `production`), hides internal database, runtime,
 *   and 5xx error details behind safe generic messages.
 *
 * @param {import("express").Response} res
 * @param {unknown} error
 * @param {object} [options]
 */
export function sendSafeError(res, error, options = {}) {
  const {
    defaultStatus = 500,
    fallbackMessage = "An unexpected server error occurred.",
    context = "API",
    foreignKeyStatus = 400,
    foreignKeyMessage = "Referenced related resource does not exist or cannot be modified.",
    preserveFields = null,
    envObj = env,
  } = options;

  const isDevelopment = envObj?.NODE_ENV === "development";

  const rawStatus =
    Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 600
      ? error.statusCode
      : Number.isInteger(error?.status) && error.status >= 400 && error.status < 600
        ? error.status
        : defaultStatus;

  if (isDevelopment) {
    const devStatus =
      error?.code === "REDIS_UNAVAILABLE"
        ? 503
        : isInternalRuntimeOrDbError(error) && rawStatus < 500
          ? 500
          : rawStatus;
    const devPayload = {
      success: false,
      message:
        typeof error?.message === "string" && error.message.trim()
          ? error.message
          : fallbackMessage,
    };
    if (preserveFields && typeof preserveFields === "object") {
      Object.assign(devPayload, preserveFields);
    }
    return res.status(devStatus).json(devPayload);
  }

  if (error?.code === "REDIS_UNAVAILABLE" || error?.statusCode === 503) {
    console.error(`[${context}] Service unavailable:`, error?.message || error);
    return res.status(503).json({
      success: false,
      code: "SERVICE_UNAVAILABLE",
      message: "Service is temporarily unavailable.",
    });
  }

  if (error?.code === "23505") {
    return res.status(409).json({
      success: false,
      message: "A resource with this identifier or unique value already exists.",
    });
  }

  if (error?.code === "23503") {
    return res.status(foreignKeyStatus).json({
      success: false,
      message: foreignKeyMessage,
    });
  }

  if (error?.code === "23514") {
    return res.status(400).json({
      success: false,
      message: "Data validation error.",
    });
  }

  if (error?.code === "22P02") {
    return res.status(400).json({
      success: false,
      message: "Invalid ID or input format.",
    });
  }

  if (rawStatus >= 500 || isInternalRuntimeOrDbError(error)) {
    const finalStatus = rawStatus >= 500 ? rawStatus : 500;
    console.error(`[${context}] Internal error:`, error?.message || error);
    return res.status(finalStatus).json({
      success: false,
      message: fallbackMessage,
    });
  }

  const payload = {
    success: false,
    message: typeof error?.message === "string" && error.message.trim() ? error.message : fallbackMessage,
  };

  if (preserveFields && typeof preserveFields === "object") {
    Object.assign(payload, preserveFields);
  }

  return res.status(rawStatus).json(payload);
}

export default sendSafeError;
