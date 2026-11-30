"use server";

import { redirect } from "next/navigation";
import { destroySession } from "@/lib/session-write";

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}
