import { requestJson } from "../utils.js";

export class FootballDataProvider {
  constructor(config, timeoutMs = 12000) {
    this.config = config;
    this.timeoutMs = timeoutMs;
  }

  async get(path, params = {}) {
    if (!this.config.enabled || !this.config.key) return null;
    const query = new URLSearchParams(params);
    return requestJson(`${this.config.baseUrl}${path}${query.size ? `?${query}` : ""}`, {
      headers: { "X-Auth-Token": this.config.key },
      timeoutMs: this.timeoutMs
    });
  }

  async matches(dateFrom, dateTo) {
    return this.get("/matches", { dateFrom, dateTo });
  }
}
