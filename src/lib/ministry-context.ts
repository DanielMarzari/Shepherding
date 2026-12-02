import "server-only";
import { cookies } from "next/headers";
import { resolveNavConfig } from "./nav-config-db";
import type { Ministry, NavItemRef } from "./nav-registry";

/** The ministry portal — a cookie-scoped context for the app that swaps
 *  the home-hub rail for one ministry's own tabs. The user visits
 *  /ministries, picks a ministry (defined in the Nav Builder), and lands
 *  on that ministry's landing page with its own rail.
 *
 *  Reader-only. Writes live in src/app/(app)/ministries/actions.ts so
 *  the auth / nav chunk stays free of cookie mutations. */

export const MINISTRY_COOKIE = "ministry_context";
export const MINISTRY_COOKIE_MAX_AGE = 24 * 60 * 60; // 24 hours

export async function readMinistryCookie(): Promise<string | null> {
  const store = await cookies();
  const v = store.get(MINISTRY_COOKIE)?.value;
  return v && v.length > 0 ? v : null;
}

/** The ministry the user is "inside", or null when they aren't. Stale
 *  cookies — pointing at a ministry the admin has since deleted — are
 *  treated as if the cookie weren't set. */
export async function resolveCurrentMinistry(orgId: number): Promise<Ministry | null> {
  const id = await readMinistryCookie();
  if (!id) return null;
  const { config } = resolveNavConfig(orgId);
  const m = (config.ministries ?? []).find((mm) => mm.id === id);
  return m ?? null;
}

export function listMinistries(orgId: number): Ministry[] {
  const { config } = resolveNavConfig(orgId);
  return (config.ministries ?? []).slice().sort((a, b) =>
    a.label.localeCompare(b.label),
  );
}

/** URL to send a visitor to when they open a ministry. The ministry's
 *  explicit landing page wins; otherwise fall back to /, where AppShell
 *  will render the ministry's own rail as its hub. */
export function landingHref(ministry: Ministry): string {
  const landing: NavItemRef | undefined = ministry.landing;
  if (!landing) return "/";
  if (landing.kind === "page") {
    // PAGE_REGISTRY is imported at call sites where path resolution is
    // already happening. Keep this helper narrow to NavItemRef shape.
    return pageKeyToHref(landing.pageKey);
  }
  return `/builder/${landing.slug}`;
}

// Kept local to avoid a top-level PAGE_REGISTRY import that pulls more
// than the client-side callers need. The href mapping is small and we
// already know the pageKey exists (sanitizer verified it).
import { PAGE_REGISTRY } from "./nav-registry";
function pageKeyToHref(pageKey: string): string {
  return PAGE_REGISTRY[pageKey]?.href ?? "/";
}
