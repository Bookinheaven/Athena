import RequestService from "./requestService";

class AdminService extends RequestService {
  async getUsers({ page = 1, limit = 50 } = {}) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    return this.request(`/admin/users?${params.toString()}`, {
      method: "GET"
    });
  }

  async getUserDetails(id) {
    return this.request(`/admin/users/${id}`, {
      method: "GET"
    });
  }

  async getUserData(id) {
    return this.request(`/admin/users/${id}/data`, {
      method: "GET"
    });
  }

  async addUsers(data) {
    let response = await this.request("/admin/add", {
      method: "POST",
      body: data
    });
    return response;
  }
  async deleteUsers(data) {
    let response = await this.request("/admin/delete", {
      method: "POST",
      body: { data }
    });
    return response;
  }
  async updateUser(id, user) {
    let response = await this.request("/admin/update", {
      method: "POST",
      body: {id, user}
    });
    return response;
  }

  async getSessions(arg = null) {
    let userId = null;
    let page = 1;
    let limit = 100;
    if (typeof arg === "string") {
      userId = arg;
    } else if (arg && typeof arg === "object") {
      userId = arg.userId || null;
      page = arg.page || 1;
      limit = arg.limit || 100;
    }
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (userId) params.set("userId", userId);
    return this.request(`/admin/userSessions?${params.toString()}`, {
      method: "GET"
    });
  }

  async getActivity({ page = 1, limit = 40, status = "all", clientType = "all", userId = null } = {}) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      status: String(status),
      clientType: String(clientType),
    });
    if (userId) params.set("userId", userId);
    return this.request(`/admin/activity?${params.toString()}`, {
      method: "GET"
    });
  }

  async revokeAuthSession(sessionId) {
    return this.request(`/admin/activity/sessions/${encodeURIComponent(sessionId)}/revoke`, {
      method: "POST"
    });
  }

  async getDeveloperDatasets() {
    return this.request("/admin/developer-data/datasets", { method: "GET" });
  }

  async previewDeveloperData(payload) {
    return this.request("/admin/developer-data/preview", {
      method: "POST",
      body: payload
    });
  }

  async generateDeveloperData(payload) {
    return this.request("/admin/developer-data/generate", {
      method: "POST",
      body: payload
    });
  }

  async addDataToUser(payload) {
    return this.request("/admin/developer-data/add-to-user", {
      method: "POST",
      body: payload
    });
  }

  async validateDeveloperData(userId) {
    return this.request("/admin/developer-data/validate", {
      method: "POST",
      body: { userId }
    });
  }

  async cleanupDeveloperData(userId) {
    return this.request("/admin/developer-data/cleanup-user", {
      method: "POST",
      body: { userId }
    });
  }

  async deleteDeveloperDataset(datasetId) {
    return this.request(`/admin/developer-data/datasets/${datasetId}`, {
      method: "DELETE"
    });
  }
}

export default new AdminService();
