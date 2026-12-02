"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireOrg } from "@/lib/auth";
import {
  PORTAL_COOKIE,
  PORTAL_COOKIE_MAX_AGE,
  landingHref,
  listPortals,
} from "@/lib/portal-context";

/** Cookie writes live here — the page itself (server component) only
 *  reads. Next.js refuses cookies().set / cookies().delete from render
 *  paths; the shepherd-team login bug on 2026-11-30 was the same lesson.
 *  See src/lib/session-write.ts for the matching split. */

export async function enterPortalAction(formData: FormData): Promise<never> {
  const session = await requireOrg();
  const id = String(formData.get("id") ?? "");
  const match = listPortals(session.orgId).find((p) => p.id === id);
  if (!match) redirect("/portals");
  const store = await cookies();
  store.set(PORTAL_COOKIE, id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: PORTAL_COOKIE_MAX_AGE,
  });
  redirect(landingHref(match));
}

export async function leavePortalAction(): Promise<never> {
  await requireOrg();
  const store = await cookies();
  store.delete(PORTAL_COOKIE);
  redirect("/");
}
