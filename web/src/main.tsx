import { startAutoTranslate } from "./lib/auto-translate";
import { isDocsHost, isLandingHost } from "./lib/site";

if (isLandingHost() || isDocsHost()) void import("./boot-public");
else void import("./boot-app");

// Every UI string follows the chosen language (dictionary in lib/i18n-dict.ts).
startAutoTranslate();
