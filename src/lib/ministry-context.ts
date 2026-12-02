import "server-only";
import { cookies } from "next/headers";
import { resolveNavConfig } from "./nav-config-db";
import type { NavGroup } from "./nav-registry";

/** The ministry portal — a cookie-scoped "zoom" into one layer of the hub.
 *
 *  The user visits /ministries, picks a layer that the admin has flagged
 *  as a ministry, and lands back on the home hub with their view scoped
 *  to only that layer's pages. The cookie set here is read by AppShell
 *  to pick the rail and by resolveCurrentMinistry below so any page can
 *  know it is running "inside" a ministry.
 *
 *  Reader-only. Writes live in src/app/(app)/ministries/actions.ts so
 *  the auth chunk stays free of cookie mutations (same rule as auth.ts /
 *  session-write.ts). */

export const MINISTRY_COOKIE = "ministry_context";
export const MINISTRY_COOKIE_MAX_AGE = 24 * 60 * 60; // 24 hours

export async function readMinistryCookie(): Promise<string | null> {
  const store = await cookies();
  const v = store.get(MINISTRY_COOKIE)?.value;
  return v && v.length > 0 ? v : null;
}

/** The ministry the user is "inside", or null when they are not. Returns
 *  null (as if the cookie wasn't set) when the group it names no longer
 *  exists, is no longer flagged as a ministry, or belongs to another org
 *  than the one asking — a stale cookie must not scope another org's view. */
export async function resolveCurrentMinistry(orgId: number): Promise<NavGroup | null> {
  const id = await readMinistryCookie();
  if (!id) return null;
  const { config } = resolveNavConfig(orgId);
  const g = config.groups.find((gr) => gr.id === id);
  if (!g || !g.ministry) return null;
  return g;
}

export function listMinistries(orgId: number): NavGroup[] {
  const { config } = resolveNavConfig(orgId);
  return config.groups
    .filter((g) => g.ministry === true)
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label));
}
