"use server";

import { revalidatePath } from "next/cache";
import { requireOrg } from "@/lib/auth";
import {
  CleanupExportError,
  CleanupUploadError,
  buildEmailExport,
  emailExportToCsv,
  replaceFeedbackFromCsv,
  type EmailScope,
  type UploadResult,
} from "@/lib/membership-cleanup";

export type UploadResponse =
  | { ok: true; result: UploadResult }
  | { ok: false; error: string };

export async function uploadFeedbackAction(formData: FormData): Promise<UploadResponse> {
  const session = await requireOrg();
  if (session.role !== "admin") {
    return { ok: false, error: "Admins only." };
  }
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, error: "Pick a CSV file to upload." };
  }
  if (file.size === 0) {
    return { ok: false, error: "That file is empty." };
  }
  if (file.size > 5 * 1024 * 1024) {
    return { ok: false, error: "The sheet should be well under 5 MB." };
  }
  const text = await file.text();
  try {
    const result = replaceFeedbackFromCsv(session.orgId, text);
    revalidatePath("/membership-cleanup");
    return { ok: true, result };
  } catch (e) {
    const msg =
      e instanceof CleanupUploadError
        ? e.message
        : e instanceof Error
          ? e.message
          : "Couldn't save that CSV.";
    return { ok: false, error: msg };
  }
}

export type EmailExportResponse =
  | {
      ok: true;
      scope: EmailScope;
      csv: string;
      rows: number;
      missing: Array<{ pcoId: string; fullName: string }>;
    }
  | { ok: false; error: string };

export async function exportEmailsAction(scope: EmailScope): Promise<EmailExportResponse> {
  const session = await requireOrg();
  if (session.role !== "admin") {
    return { ok: false, error: "Admins only." };
  }
  try {
    const ex = await buildEmailExport(session.orgId, scope);
    return {
      ok: true,
      scope: ex.scope,
      csv: emailExportToCsv(ex),
      rows: ex.rows.length,
      missing: ex.missing,
    };
  } catch (e) {
    const msg =
      e instanceof CleanupExportError
        ? e.message
        : e instanceof Error
          ? e.message
          : "Couldn't build the email list.";
    return { ok: false, error: msg };
  }
}
