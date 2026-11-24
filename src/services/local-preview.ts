/** Local Analyst preview must never activate in a production runtime. */
export function localAnalystPreviewEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== "production" && env.MOPAO_ANALYST_PREVIEW === "true";
}
