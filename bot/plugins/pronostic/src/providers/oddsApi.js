import { requestJson } from "../utils.js";

export class OddsApiProvider {
  constructor(config, timeoutMs = 12000) {
    this.config = config;
    this.timeoutMs = timeoutMs;
  }

  async soccerOdds(sportKey = "soccer_epl", regions = "uk", markets = "h2h") {
    if (!this.config.enabled || !this.config.key) return [];
    const url = new URL(`${this.config.baseUrl}/sports/${encodeURIComponent(sportKey)}/odds/`);
    url.search = new URLSearchParams({
      apiKey: this.config.key, regions, markets, oddsFormat: "decimal"
    }).toString();
    return requestJson(url, { timeoutMs: this.timeoutMs });
  }
}
