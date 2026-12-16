import RequestService from "./requestService";

class TaskService extends RequestService {
  createTask(payload) {
    return this.request("/task", { method: "POST", body: payload });
  }

  getTasks() {
    return this.request("/task", { method: "GET"});
  }

  reOrderTasks(payload) {
    return this.request("/task/reorder", { method: "PATCH", body: payload});
  }

  updateTask(taskId, payload) {
    return this.request(`/task/${taskId}`, { method: "PATCH", body: payload});
  }
  
  deleteTask(taskId) {
    return this.request(`/task/${taskId}`, { method: "DELETE" });
  }

  getTaskFriction(taskId) {
    return this.request(`/task/${taskId}/friction`, { method: "GET" });
  }

  dismissTaskFriction(taskId) {
    return this.request(`/task/${taskId}/friction/dismiss`, { method: "POST" });
  }

  snoozeTaskFriction(taskId, payload = {}) {
    return this.request(`/task/${taskId}/friction/snooze`, {
      method: "POST",
      body: payload,
    });
  }

  getTaskHierarchy(taskId) {
    return this.request(`/task/${taskId}/hierarchy`, { method: "GET" });
  }

  createSubtask(parentTaskId, payload) {
    return this.request(`/task/${parentTaskId}/subtasks`, {
      method: "POST",
      body: payload,
    });
  }

  breakdownTask(parentTaskId, payload, idempotencyKey) {
    if (typeof idempotencyKey !== "string" || !idempotencyKey.trim()) {
      throw new Error("A non-empty Idempotency-Key is required for task breakdown.");
    }
    return this.request(`/task/${parentTaskId}/breakdown`, {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey.trim(),
      },
      body: payload,
    });
  }

  reparentTask(taskId, parentTaskId) {
    return this.updateTask(taskId, { parentTaskId: parentTaskId ?? null });
  }

  completeTask(taskId, { confirmCompleteChildren = false } = {}) {
    return this.updateTask(taskId, {
      status: "completed",
      ...(confirmCompleteChildren ? { confirmCompleteChildren: true } : {}),
    });
  }

  cancelTask(taskId, { cascadeCancel = false } = {}) {
    return this.updateTask(taskId, {
      status: "cancelled",
      ...(cascadeCancel ? { cascadeCancel: true } : {}),
    });
  }
}

export default new TaskService();