import RequestService from "./requestService";
import { validateAskAthenaResponse } from "../src/features/ai/utils/askAthenaHelpers";

const AI_REQUEST_TIMEOUT_MS = 65000;

class AiService extends RequestService {
  async getStatus({ signal } = {}) {
    return this.request(
      "/ai/status",
      {
        method: "GET",
        signal,
      },
      { retries: 0 }
    );
  }

  async ask(question, { signal } = {}) {
    const response = await this.request(
      "/ai/ask",
      {
        method: "POST",
        body: { question },
        signal,
        timeoutMs: AI_REQUEST_TIMEOUT_MS,
      },
      { retries: 0, timeoutMs: AI_REQUEST_TIMEOUT_MS }
    );

    const validated = validateAskAthenaResponse(response);
    if (!validated.ok) {
      const err = new Error(validated.error);
      err.code = "AI_MALFORMED_OUTPUT";
      err.status = 502;
      err.isMalformed = true;
      if (validated.reason) {
        err.validationReason = validated.reason;
      }
      throw err;
    }

    return validated.data;
  }
}

export default new AiService();
