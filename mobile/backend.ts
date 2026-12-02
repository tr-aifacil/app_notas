import "react-native-url-polyfill/auto";
import { createClient } from "@supabase/supabase-js";

const appUrl = process.env.EXPO_PUBLIC_APP_URL?.trim();
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

function isHttpsOrigin(value?: string) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      && url.pathname === "/" && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function isPublicKey(key?: string) {
  if (key?.startsWith("sb_publishable_")) return true;
  try {
    return !!key && JSON.parse(atob(key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role === "anon";
  } catch {
    return false;
  }
}

export const backend = appUrl && supabaseUrl && publishableKey
  && isHttpsOrigin(appUrl) && isHttpsOrigin(supabaseUrl) && isPublicKey(publishableKey)
  ? {
    appOrigin: new URL(appUrl).origin,
    supabase: createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: true },
    }),
  }
  : null;
