"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireOrg } from "@/lib/auth";
import { MINISTRY_COOKIE, MINISTRY_COOKIE_MAX_AGE, listMinistries } from "@/lib/ministry-context";

/** Cookie writes live here — the page itself (server component) only
 *  reads. Next.js refuses cookies().set / cookies().delete from render
 *  paths; the shepherd team login bug on 2026-11-30 was that same
 *  lesson. See src/lib/session-write.ts for the matching pattern. */

export async function enterMinistryAction(formData: FormData): Promise<never> {
  const session = await requireOrg();
  const id = String(formData.get("id") ?? "");
  // Verify the id names a real ministry group for this org — a crafted
  // form post shouldn't be able to scope the rail to a layer the admin
  // didn't flag.
  const valid = listMinistries(session.orgId).some((g) => g.id === id);
  if (!valid) redirect("/ministries");
  const store = await cookies();
  store.set(MINISTRY_COOKIE, id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MINISTRY_COOKIE_MAX_AGE,
  });
  redirect("/");
}

export async function leaveMinistryAction(): Promise<never> {
  await requireOrg();
  const store = await cookies();
  store.delete(MINISTRY_COOKIE);
  redirect("/");
}
