"use server";

import { requireSession } from "@/lib/auth";
import { LEADERSHIP_LOGIN } from "@/lib/church-auth";
import { UserManagementError, changeOwnPassword } from "@/lib/users";

export type ChangePasswordState = null | { ok: true } | { ok: false; error: string };

export async function changePasswordAction(
  _prev: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const s = await requireSession();
  if (s.user.email === LEADERSHIP_LOGIN) {
    return { ok: false, error: "The leadership login's password is set in server env, not here." };
  }
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (!current || !next || !confirm) {
    return { ok: false, error: "Fill in every field." };
  }
  if (next !== confirm) {
    return { ok: false, error: "The two new-password fields don't match." };
  }
  try {
    await changeOwnPassword(s.user.id, current, next);
    return { ok: true };
  } catch (e) {
    const msg =
      e instanceof UserManagementError
        ? e.message
        : "Couldn't change your password right now.";
    return { ok: false, error: msg };
  }
}
