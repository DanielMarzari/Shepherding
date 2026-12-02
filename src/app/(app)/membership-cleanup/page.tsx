import { AppShell } from "@/components/AppShell";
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
            The inactive membership audit beside what staff said on the
            printed sheet. Only Members with no activity in the past
            year are here — anyone who has been seen since is off the
            list. Upload the OCR&apos;d CSV to drop Here, Gone and the
            handwritten note into the last three columns, then filter
            for conflicts and names to look at.
          </p>
        </div>

        <CleanupBoard summary={summary} isAdmin={isAdmin} />
      </div>
    </AppShell>
  );
}
