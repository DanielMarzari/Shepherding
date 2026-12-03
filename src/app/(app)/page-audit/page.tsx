import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { requireOrg } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { resolveNavConfig } from "@/lib/nav-config-db";
import { PAGE_REGISTRY } from "@/lib/nav-registry";

type Row = {
  key: string;
  label: string;
  href: string;
  description: string;
  kind: "registry" | "builder";
  external?: boolean;
  placedIn: string[]; // tab labels that contain this page
};

export default async function PageAuditPage() {
  const session = await requireOrg();
  const { config } = resolveNavConfig(session.orgId);

  // Which tabs contain which pages/builders.
  const registryPlaced = new Map<string, string[]>();
  const builderPlaced = new Map<string, string[]>();
  for (const g of config.groups) {
    for (const it of g.items) {
      const map = it.kind === "page" ? registryPlaced : builderPlaced;
      const key = it.kind === "page" ? it.pageKey : it.slug;
      const list = map.get(key) ?? [];
      list.push(g.label);
      map.set(key, list);
    }
  }

  const rows: Row[] = [];
  for (const [key, def] of Object.entries(PAGE_REGISTRY)) {
    rows.push({
      key,
      label: def.defaultLabel,
      href: def.href,
      description: def.description ?? "",
      kind: "registry",
      external: def.external,
      placedIn: registryPlaced.get(key) ?? [],
    });
  }
  const builderRows = getDb()
    .prepare(
      `SELECT slug, title, description FROM builder_pages WHERE org_id = ? ORDER BY title`,
    )
    .all(session.orgId) as Array<{
    slug: string;
    title: string;
    description: string | null;
  }>;
  for (const b of builderRows) {
    rows.push({
      key: b.slug,
      label: b.title,
      href: `/builder/${b.slug}`,
      description: b.description ?? "",
      kind: "builder",
      placedIn: builderPlaced.get(b.slug) ?? [],
    });
  }

  rows.sort((a, b) => a.label.localeCompare(b.label));
  const unplaced = rows.filter((r) => r.placedIn.length === 0).length;
  const builderCount = rows.filter((r) => r.kind === "builder").length;

  return (
    <AppShell active="Page audit" breadcrumb="Administrator › Page audit">
      <div className="px-5 md:px-7 py-7 space-y-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Page audit</h1>
          <p className="text-muted text-sm mt-1.5 max-w-3xl leading-relaxed">
            Every page the app knows about — the hard-coded routes from the
            page registry, and the Page Builder pages saved for this org.
            Use this to spot pages that need fixing, pages worth deleting,
            and pages not yet placed on any tab.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-sm">
          <Stat n={rows.length} label="pages total" />
          <Stat n={rows.length - builderCount} label="registry" />
          <Stat n={builderCount} label="builder" />
          <Stat n={unplaced} label="not on any tab" tone="warn" />
        </div>

        <div className="rounded-xl border border-border-soft overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-bg-elev-2/40 text-left text-xs uppercase tracking-wide text-subtle">
              <tr>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Href</th>
                <th className="px-3 py-2 font-medium">Kind</th>
                <th className="px-3 py-2 font-medium">Placed in</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.kind + ":" + r.key}
                  className="border-t border-border-soft align-top hover:bg-bg-elev-2/30"
                >
                  <td className="px-3 py-2">
                    <div className="font-medium">{r.label}</div>
                    {r.description ? (
                      <div className="text-xs text-subtle mt-0.5 line-clamp-2 max-w-md">
                        {r.description}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {r.external ? (
                      <a
                        href={r.href}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent hover:underline"
                      >
                        {r.href} ↗
                      </a>
                    ) : (
                      <Link href={r.href} className="text-accent hover:underline">
                        {r.href}
                      </Link>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted">{r.kind}</td>
                  <td className="px-3 py-2 text-xs">
                    {r.placedIn.length === 0 ? (
                      <span className="text-warn-soft-fg">—</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {r.placedIn.map((t) => (
                          <span
                            key={t}
                            className="px-1.5 py-0.5 rounded bg-bg-elev-2 text-muted"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}

function Stat({ n, label, tone }: { n: number; label: string; tone?: "warn" }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <span
        className={`font-semibold tabular-nums ${tone === "warn" ? "text-warn-soft-fg" : ""}`}
      >
        {n}
      </span>
      <span className="text-muted">{label}</span>
    </div>
  );
}
