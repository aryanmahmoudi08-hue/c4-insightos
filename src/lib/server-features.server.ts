import { aiConfigured } from "./ai.server";
import { resendConfig, sendblueConfig, twilioConfig } from "./comms/comms-config.server";

/** Which features this deployment has the server keys for. Yes/no only —
 *  never a key, never which key is missing (that's for the admin setup
 *  panels). Features without their keys say "not set up" up front instead
 *  of failing when someone clicks. */
export type ServerFeatures = {
  ai: boolean;
  calling: boolean;
  texting: boolean;
  email: boolean;
  metaAds: boolean;
};

export function serverFeatures(
  env: Record<string, string | undefined> = process.env,
): ServerFeatures {
  const has = (k: string) => !!env[k]?.trim();
  return {
    ai: aiConfigured(env),
    calling: twilioConfig().ok,
    texting: sendblueConfig().ok,
    email: resendConfig().ok,
    metaAds: has("META_APP_ID") && has("META_APP_SECRET"),
  };
}
