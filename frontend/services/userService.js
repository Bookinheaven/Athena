import RequestService from "./requestService";

class UserService extends RequestService {
  async getSettings(type = null) {
    return this.request(`/user/settings${type ? `/${type}` : ""}`, {
      method: "GET"
    });
  }

  async updateSettings(data, type = null) {
    return this.request(`/user/settings${type ? `/${type}` : ""}`, {
      method: "PATCH",
      body: data
    });
  }

  async getProfile() {
    return this.request("/user/profile", {
      method: "GET"
    });
  }

  async updateProfile(data) {
    return this.request("/user/profile", {
      method: "PATCH",
      body: data
    });
  }

  async resetSettings(type = null) {
    return this.request(`/user/settings${type ? `/${type}` : ""}/reset`, {
      method: "POST"
    });
  }

  async updatePresence({ state = "online", route = "", activeTaskTitle = "" } = {}) {
    return this.request("/user/presence", {
      method: "POST",
      body: { state, route, activeTaskTitle }
    });
  }

  async getWorkspace(workspaceKey = "focus_custom", options = {}) {
    return this.request(`/user/workspaces/${encodeURIComponent(workspaceKey)}`, {
      method: "GET",
      ...options,
    });
  }

  async saveWorkspace(
    workspaceKey = "focus_custom",
    { expectedRevision = 0, workspace } = {},
    options = {}
  ) {
    return this.request(
      `/user/workspaces/${encodeURIComponent(workspaceKey)}`,
      {
        method: "PUT",
        body: { expectedRevision, workspace },
        ...options,
      },
      { retries: 0 }
    );
  }

  async resetWorkspace(
    workspaceKey = "focus_custom",
    { expectedRevision = 0 } = {},
    options = {}
  ) {
    return this.request(
      `/user/workspaces/${encodeURIComponent(workspaceKey)}/reset`,
      {
        method: "POST",
        body: { expectedRevision },
        ...options,
      },
      { retries: 0 }
    );
  }
}

export default new UserService();
