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
            Pick a ministry to zoom into its pages. The left nav shows
            only that ministry&apos;s layer until you hit Leave in the
            top bar. Flag any nav layer as a ministry on{" "}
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
              No layers are flagged as ministries yet. Open{" "}
              <Link
                href="/settings/navigation"
                className="text-accent hover:underline"
              >
                /settings/navigation
              </Link>
              , edit a layer, and turn on &ldquo;Show on the Ministries
              portal&rdquo;.
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {ministries.map((g) => (
              <MinistryCard
                key={g.id}
                id={g.id}
                label={g.label}
                blurb={g.blurb}
                isCurrent={current?.id === g.id}
                pageTitles={pagesInLayer(g.items)}
              />
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

function pagesInLayer(
  items: Array<
    | { kind: "page"; pageKey: string }
    | { kind: "builder"; slug: string; label: string }
  >,
): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (it.kind === "page") {
      const def = PAGE_REGISTRY[it.pageKey];
      if (def) out.push(def.defaultLabel);
    } else {
      out.push(it.label);
    }
  }
  return out;
}

function MinistryCard({
  id,
  label,
  blurb,
  isCurrent,
  pageTitles,
}: {
  id: string;
  label: string;
  blurb?: string;
  isCurrent: boolean;
  pageTitles: string[];
}) {
  return (
    <Card className={`p-4 ${isCurrent ? "border-accent" : ""}`}>
      <div className="text-base font-semibold">{label}</div>
      {blurb ? (
        <p className="text-xs text-muted mt-1 leading-relaxed">{blurb}</p>
      ) : null}
      {pageTitles.length > 0 ? (
        <p className="text-[11px] text-subtle mt-2 leading-relaxed">
          {pageTitles.slice(0, 6).join(" · ")}
          {pageTitles.length > 6
            ? ` · +${pageTitles.length - 6} more`
            : ""}
        </p>
      ) : (
        <p className="text-[11px] text-subtle mt-2 italic">
          No pages in this layer yet.
        </p>
      )}
      <form action={enterMinistryAction} className="mt-3">
        <input type="hidden" name="id" value={id} />
        <button
          type="submit"
          className="text-xs px-3 py-1.5 rounded bg-accent text-[var(--accent-fg)] font-medium"
        >
          {isCurrent ? "Stay in " + label : "Zoom in"}
        </button>
      </form>
    </Card>
  );
}
