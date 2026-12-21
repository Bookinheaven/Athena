import defaultWorkspaceLayoutRepository from "../repositories/workspaceLayoutRepository.js";
import { createDefaultWorkspacePayload } from "../config/workspaceContract.js";
import {
  validatePutWorkspacePayload,
  validateResetWorkspacePayload,
  validateWorkspaceKey,
} from "../utils/workspaceValidation.js";
import { sendSafeError } from "../utils/httpError.js";

function toIsoTimestamp(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function createUserWorkspaceController(deps = {}) {
  const workspaceRepo = deps.workspaceRepo || defaultWorkspaceLayoutRepository;

  return {
    async getWorkspace(req, res) {
      try {
        const keyCheck = validateWorkspaceKey(req.params?.workspaceKey);
        if (!keyCheck.ok) {
          return res.status(keyCheck.status).json({
            success: false,
            code: keyCheck.code,
            message: keyCheck.message,
          });
        }

        const userId = req.user.id;
        const row = await workspaceRepo.findByUserAndKey(userId, keyCheck.workspaceKey);

        if (!row) {
          return res.status(200).json({
            success: true,
            workspace: null,
            revision: 0,
            updatedAt: null,
          });
        }

        return res.status(200).json({
          success: true,
          workspace: row.layoutJson,
          revision: row.revision,
          updatedAt: toIsoTimestamp(row.updatedAt),
        });
      } catch (err) {
        return sendSafeError(res, err, {
          defaultStatus: 500,
          context: "UserWorkspaceController.getWorkspace",
          fallbackMessage: "Failed to load workspace layout.",
        });
      }
    },

    async putWorkspace(req, res) {
      try {
        const keyCheck = validateWorkspaceKey(req.params?.workspaceKey);
        if (!keyCheck.ok) {
          return res.status(keyCheck.status).json({
            success: false,
            code: keyCheck.code,
            message: keyCheck.message,
          });
        }

        const bodyCheck = validatePutWorkspacePayload(req.body);
        if (!bodyCheck.ok) {
          return res.status(bodyCheck.status).json({
            success: false,
            code: bodyCheck.code,
            message: bodyCheck.message,
            ...(bodyCheck.issues ? { issues: bodyCheck.issues } : {}),
          });
        }

        const userId = req.user.id;
        const result = await workspaceRepo.upsertWithRevision({
          userId,
          workspaceKey: keyCheck.workspaceKey,
          schemaVersion: bodyCheck.workspace.schemaVersion,
          layoutJson: bodyCheck.workspace,
          expectedRevision: bodyCheck.expectedRevision,
        });

        if (!result.ok) {
          return res.status(409).json({
            success: false,
            code: "WORKSPACE_REVISION_CONFLICT",
            message: "Workspace was modified on another device or tab.",
            revision: result.current?.revision ?? 0,
            workspace: result.current?.layoutJson ?? null,
            updatedAt: toIsoTimestamp(result.current?.updatedAt),
          });
        }

        return res.status(200).json({
          success: true,
          workspace: result.row.layoutJson,
          revision: result.row.revision,
          updatedAt: toIsoTimestamp(result.row.updatedAt),
        });
      } catch (err) {
        return sendSafeError(res, err, {
          defaultStatus: 500,
          context: "UserWorkspaceController.putWorkspace",
          fallbackMessage: "Failed to save workspace layout.",
        });
      }
    },

    async resetWorkspace(req, res) {
      try {
        const keyCheck = validateWorkspaceKey(req.params?.workspaceKey);
        if (!keyCheck.ok) {
          return res.status(keyCheck.status).json({
            success: false,
            code: keyCheck.code,
            message: keyCheck.message,
          });
        }

        const bodyCheck = validateResetWorkspacePayload(req.body);
        if (!bodyCheck.ok) {
          return res.status(bodyCheck.status).json({
            success: false,
            code: bodyCheck.code,
            message: bodyCheck.message,
          });
        }

        const userId = req.user.id;
        const defaultWorkspace = createDefaultWorkspacePayload(keyCheck.workspaceKey);
        const result = await workspaceRepo.upsertWithRevision({
          userId,
          workspaceKey: keyCheck.workspaceKey,
          schemaVersion: defaultWorkspace.schemaVersion,
          layoutJson: defaultWorkspace,
          expectedRevision: bodyCheck.expectedRevision,
        });

        if (!result.ok) {
          return res.status(409).json({
            success: false,
            code: "WORKSPACE_REVISION_CONFLICT",
            message: "Workspace was modified on another device or tab.",
            revision: result.current?.revision ?? 0,
            workspace: result.current?.layoutJson ?? null,
            updatedAt: toIsoTimestamp(result.current?.updatedAt),
          });
        }

        return res.status(200).json({
          success: true,
          workspace: result.row.layoutJson,
          revision: result.row.revision,
          updatedAt: toIsoTimestamp(result.row.updatedAt),
        });
      } catch (err) {
        return sendSafeError(res, err, {
          defaultStatus: 500,
          context: "UserWorkspaceController.resetWorkspace",
          fallbackMessage: "Failed to reset workspace layout.",
        });
      }
    },
  };
}

export const userWorkspaceController = createUserWorkspaceController();
export default userWorkspaceController;
