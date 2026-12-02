"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireOrg } from "@/lib/auth";
import {
  MINISTRY_COOKIE,
  MINISTRY_COOKIE_MAX_AGE,
  landingHref,
  listMinistries,
} from "@/lib/ministry-context";

/** Cookie writes live here — the page itself (server component) only
 *  reads. Next.js refuses cookies().set / cookies().delete from render
 *  paths; the shepherd-team login bug on 2026-11-30 was the same lesson.
 *  See src/lib/session-write.ts for the matching split. */

export async function enterMinistryAction(formData: FormData): Promise<never> {
  const session = await requireOrg();
  const id = String(formData.get("id") ?? "");
  const match = listMinistries(session.orgId).find((m) => m.id === id);
  if (!match) redirect("/ministries");
  const store = await cookies();
  store.set(MINISTRY_COOKIE, id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MINISTRY_COOKIE_MAX_AGE,
  });
  redirect(landingHref(match));
}

export async function leaveMinistryAction(): Promise<never> {
  await requireOrg();
  const store = await cookies();
  store.delete(MINISTRY_COOKIE);
  redirect("/");
}
