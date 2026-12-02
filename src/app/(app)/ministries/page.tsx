import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { Card } from "@/components/ui";
import { requireOrg } from "@/lib/auth";
import { listMinistries, resolveCurrentMinistry } from "@/lib/ministry-context";
import { PAGE_REGISTRY } from "@/lib/nav-registry";
import { enterMinistryAction, leaveMinistryAction } from "./actions";

export default async function MinistriesPage() {
  const session = await requireOrg();
  const ministries = listMinistries(session.orgId);
  const current = await resolveCurrentMinistry(session.orgId);

  return (
    <AppShell active="Ministries" breadcrumb="Ministries" rail={false}>
      <div className="px-5 md:px-7 py-7 space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Ministries</h1>
          <p className="text-muted text-sm mt-1.5 max-w-3xl leading-relaxed">
            Open a ministry to swap the left nav for the tabs and pages
            you&apos;ve assigned to it. Create and edit ministries, and
            decide which layers belong to each, on{" "}
            <Link href="/settings/navigation" className="text-accent hover:underline">
              /settings/navigation
            </Link>
            .
          </p>
        </div>

        {current ? (
          <Card className="p-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <div className="text-xs uppercase tracking-wider text-subtle">
                  Currently in
                </div>
                <div className="text-base font-medium">{current.label}</div>
              </div>
              <form action={leaveMinistryAction}>
                <button
                  type="submit"
                  className="text-xs px-3 py-1.5 rounded border border-border-soft hover:border-accent hover:text-accent"
                >
                  Leave {current.label}
                </button>
              </form>
            </div>
          </Card>
        ) : null}

        {ministries.length === 0 ? (
          <Card className="p-8 text-center">
            <p className="text-sm text-muted">
              No ministries yet. Open{" "}
              <Link
                href="/settings/navigation"
                className="text-accent hover:underline"
              >
                /settings/navigation
              </Link>{" "}
              and create one in the Ministries panel at the top.
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {ministries.map((m) => (
              <MinistryCard
                key={m.id}
                id={m.id}
                label={m.label}
                blurb={m.blurb}
                landingLabel={landingLabel(m.landing)}
                isCurrent={current?.id === m.id}
              />
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

function landingLabel(
  landing:
    | { kind: "page"; pageKey: string }
    | { kind: "builder"; slug: string; label: string }
    | undefined,
): string | null {
  if (!landing) return null;
  if (landing.kind === "page") {
    return PAGE_REGISTRY[landing.pageKey]?.defaultLabel ?? landing.pageKey;
  }
  return landing.label;
}

function MinistryCard({
  id,
  label,
  blurb,
  landingLabel,
  isCurrent,
}: {
  id: string;
  label: string;
  blurb?: string;
  landingLabel: string | null;
  isCurrent: boolean;
}) {
  return (
    <Card className={`p-4 ${isCurrent ? "border-accent" : ""}`}>
      <div className="text-base font-semibold">{label}</div>
      {blurb ? (
        <p className="text-xs text-muted mt-1 leading-relaxed">{blurb}</p>
      ) : null}
      {landingLabel ? (
        <p className="text-[11px] text-subtle mt-2">
          Opens on <span className="text-fg">{landingLabel}</span>
        </p>
      ) : null}
      <form action={enterMinistryAction} className="mt-3">
        <input type="hidden" name="id" value={id} />
        <button
          type="submit"
          className="text-xs px-3 py-1.5 rounded bg-accent text-[var(--accent-fg)] font-medium"
        >
          {isCurrent ? "Open" : "Open"}
        </button>
      </form>
    </Card>
  );
}
