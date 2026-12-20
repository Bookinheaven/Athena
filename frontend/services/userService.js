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
}

export default new UserService();
