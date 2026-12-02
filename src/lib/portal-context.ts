import "server-only";
import { cookies } from "next/headers";
import { resolveNavConfig } from "./nav-config-db";
import type { NavItemRef, Portal } from "./nav-registry";

/** The portal system — a cookie-scoped context for the app that swaps
 *  the home-hub rail for one portal's own tabs. The user visits
 *  /portals, picks a portal (defined in the Nav Builder), and lands on
 *  that portal's landing page with its own rail.
 *
 *  Reader-only. Writes live in src/app/(app)/portals/actions.ts so the
 *  auth / nav chunk stays free of cookie mutations. */

export const PORTAL_COOKIE = "portal_context";
export const PORTAL_COOKIE_MAX_AGE = 24 * 60 * 60; // 24 hours

export async function readPortalCookie(): Promise<string | null> {
  const store = await cookies();
  const v = store.get(PORTAL_COOKIE)?.value;
  return v && v.length > 0 ? v : null;
}

/** The portal the user has open, or null when they haven't opened one.
 *  Stale cookies — pointing at a portal the admin has since deleted —
 *  are treated as if the cookie weren't set. */
export async function resolveCurrentPortal(orgId: number): Promise<Portal | null> {
  const id = await readPortalCookie();
  if (!id) return null;
  const { config } = resolveNavConfig(orgId);
  const p = (config.portals ?? []).find((pp) => pp.id === id);
  return p ?? null;
}

export function listPortals(orgId: number): Portal[] {
  const { config } = resolveNavConfig(orgId);
  return (config.portals ?? []).slice().sort((a, b) =>
    a.label.localeCompare(b.label),
  );
}

/** URL to send a visitor to when they open a portal. The portal's
 *  explicit landing page wins; otherwise fall back to /, where
 *  AppShell will render the portal's own rail as its hub. */
export function landingHref(portal: Portal): string {
  const landing: NavItemRef | undefined = portal.landing;
  if (!landing) return "/";
  if (landing.kind === "page") return pageKeyToHref(landing.pageKey);
  return `/builder/${landing.slug}`;
}

import { PAGE_REGISTRY } from "./nav-registry";
function pageKeyToHref(pageKey: string): string {
  return PAGE_REGISTRY[pageKey]?.href ?? "/";
}
