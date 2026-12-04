import getQuotesAPI from "../utils/getQuotesAPI.js";
import { sendSafeError } from "../utils/httpError.js";

export const getQuotes = async (req, res) => {
  try {
    const data = await getQuotesAPI();
    res.status(200).json({ data });
  } catch (error) {
    sendSafeError(res, error, {
      context: "GeneralController.getQuotes",
      fallbackMessage: "Unable to fetch quote right now.",
    });
  }
};
