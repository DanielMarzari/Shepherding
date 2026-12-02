import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { Card } from "@/components/ui";
import { requireOrg } from "@/lib/auth";
import { listPortals, resolveCurrentPortal } from "@/lib/portal-context";
import { PAGE_REGISTRY, type NavItemRef } from "@/lib/nav-registry";
import { enterPortalAction } from "./actions";

export default async function PortalsPage() {
  const session = await requireOrg();
  const portals = listPortals(session.orgId);
  const current = await resolveCurrentPortal(session.orgId);
  const others = current ? portals.filter((p) => p.id !== current.id) : portals;

  return (
    <AppShell active="Portals" breadcrumb="Portals" rail={false}>
      <div className="px-5 md:px-7 py-7 space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Portals</h1>
          <p className="text-muted text-sm mt-1.5 max-w-3xl leading-relaxed">
            Open a portal to swap the left nav for the tabs and pages
            you&apos;ve assigned to it. Create and edit portals on{" "}
            <Link href="/settings/navigation" className="text-accent hover:underline">
              /settings/navigation
            </Link>
            .
          </p>
        </div>

        {current ? <CurrentlyInHero name={current.label} /> : null}

        {portals.length === 0 ? (
          <Card className="p-8 text-center">
            <p className="text-sm text-muted">
              No portals yet. Open{" "}
              <Link
                href="/settings/navigation"
                className="text-accent hover:underline"
              >
                /settings/navigation
              </Link>{" "}
              and create one in the Portals panel at the top.
            </p>
          </Card>
        ) : others.length === 0 ? (
          <p className="text-xs text-subtle">
            That&apos;s the only portal — there&apos;s nothing else to switch to.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {others.map((p) => (
              <PortalCard
                key={p.id}
                id={p.id}
                label={p.label}
                blurb={p.blurb}
                landingLabel={landingLabel(p.landing)}
              />
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

function CurrentlyInHero({ name }: { name: string }) {
  return (
    <div
      className="rounded-xl border border-border-soft p-5"
      style={{
        background:
          "linear-gradient(135deg, var(--accent-soft-bg), transparent 80%)",
      }}
    >
      <div className="text-[10px] uppercase tracking-[.11em] text-subtle">
        Currently in
      </div>
      <div className="text-2xl font-semibold tracking-tight mt-1">{name}</div>
    </div>
  );
}

function landingLabel(landing: NavItemRef | undefined): string | null {
  if (!landing) return null;
  if (landing.kind === "page") {
    return PAGE_REGISTRY[landing.pageKey]?.defaultLabel ?? landing.pageKey;
  }
  return landing.label;
}

function PortalCard({
  id,
  label,
  blurb,
  landingLabel,
}: {
  id: string;
  label: string;
  blurb?: string;
  landingLabel: string | null;
}) {
  return (
    <form action={enterPortalAction}>
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        className="w-full text-left rounded-xl border border-border-soft bg-bg-elev-2/40 p-4 hover:border-accent hover:bg-accent-soft-bg transition-colors cursor-pointer"
      >
        <div className="text-base font-semibold">{label}</div>
        {blurb ? (
          <div className="text-xs text-muted mt-1 leading-relaxed">{blurb}</div>
        ) : null}
        {landingLabel ? (
          <div className="text-[11px] text-subtle mt-2">
            Opens on <span className="text-fg">{landingLabel}</span>
          </div>
        ) : null}
      </button>
    </form>
  );
}
