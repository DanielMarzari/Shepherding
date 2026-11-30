"use server";

import { revalidatePath } from "next/cache";
import { requireOrg } from "@/lib/auth";
import {
  UserManagementError,
  setUserRole,
  syncShepherdTeamUsers,
  type SyncResult,
  type UserRole,
} from "@/lib/users";

export type SyncResponse =
  | { ok: true; result: SyncResult }
  | { ok: false; error: string };

export async function syncShepherdTeamAction(): Promise<SyncResponse> {
  const s = await requireOrg();
  if (s.role !== "admin") return { ok: false, error: "Admins only." };
  try {
    const result = await syncShepherdTeamUsers(s.orgId);
    revalidatePath("/settings/users");
    return { ok: true, result };
  } catch (e) {
    const msg =
      e instanceof UserManagementError
        ? e.message
        : e instanceof Error
          ? e.message
          : "Something went wrong running the sync.";
    return { ok: false, error: msg };
  }
}

export async function setUserRoleAction(
  userId: number,
  role: UserRole,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const s = await requireOrg();
  if (s.role !== "admin") return { ok: false, error: "Admins only." };
  try {
    setUserRole(s.orgId, userId, role);
    revalidatePath("/settings/users");
    return { ok: true };
  } catch (e) {
    const msg =
      e instanceof UserManagementError
        ? e.message
        : e instanceof Error
          ? e.message
          : "Couldn't change that role.";
    return { ok: false, error: msg };
  }
}
