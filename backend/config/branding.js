import env from "./env.js";

export function getBranding(envObj = env) {
  const appName =
    typeof envObj?.APP_NAME === "string" && envObj.APP_NAME.trim()
      ? envObj.APP_NAME.trim()
      : "Focus Workspace";
  const companyName =
    typeof envObj?.COMPANY_NAME === "string" && envObj.COMPANY_NAME.trim()
      ? envObj.COMPANY_NAME.trim()
      : "Focus Productivity Labs";

  return {
    APP_NAME: appName,
    COMPANY_NAME: companyName,
  };
}

const resolved = getBranding(env);

export const APP_NAME = resolved.APP_NAME;
export const COMPANY_NAME = resolved.COMPANY_NAME;

export default {
  APP_NAME,
  COMPANY_NAME,
  getBranding,
};
