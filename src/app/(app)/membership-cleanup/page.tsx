import { AppShell } from "@/components/AppShell";
import { Card } from "@/components/ui";
import { requireOrg } from "@/lib/auth";
import { getCleanupSummary } from "@/lib/membership-cleanup";
import { CleanupBoard } from "./cleanup-board";

export default async function MembershipCleanupPage() {
  const session = await requireOrg();
  const summary = getCleanupSummary(session.orgId);
  const isAdmin = session.role === "admin";

  return (
    <AppShell active="Membership cleanup" breadcrumb="Membership cleanup">
      <div className="px-5 md:px-7 py-7 space-y-5">
        <div>
          <div className="text-[10px] uppercase tracking-[.11em] text-subtle">
            Audit
          </div>
          <h1 className="text-2xl font-semibold tracking-tight mt-1">
            Membership cleanup
          </h1>
          <p className="text-muted text-sm mt-1.5 max-w-3xl leading-relaxed">
            Where the printed audit comes back. Upload the OCR&apos;d CSV of
            the sheet staff marked up — Here, Gone, and any handwritten
            note — and we reconcile it against the current roster so you
            can see who to inactivate, who to follow up on, and where the
            PCO record is wrong.
          </p>
        </div>

        {summary.rows.length === 0 ? (
          <Card className="p-8">
            <p className="text-sm text-muted">
              Nothing uploaded yet.{" "}
              {isAdmin
                ? "Pick a CSV below to get started."
                : "An admin needs to upload the sheet before this page fills in."}
            </p>
            {isAdmin ? (
              <div className="mt-5">
                <CleanupBoard summary={summary} isAdmin={isAdmin} />
              </div>
            ) : null}
          </Card>
        ) : (
          <CleanupBoard summary={summary} isAdmin={isAdmin} />
        )}
      </div>
    </AppShell>
  );
}
