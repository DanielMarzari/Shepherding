import { AppShell } from "@/components/AppShell";
import { requireOrg } from "@/lib/auth";
import { listVolunteerShepherds } from "@/lib/volunteer-shepherds-read";

export default async function VolunteerShepherdsPage() {
  const session = await requireOrg();
  const rows = listVolunteerShepherds(session.orgId);

  // Group by membership type for the mini-breakdown.
  const byMembership = new Map<string, number>();
  for (const r of rows) {
    const key = r.membershipType ?? "—";
    byMembership.set(key, (byMembership.get(key) ?? 0) + 1);
  }
  const membershipBreakdown = [...byMembership.entries()].sort(
    (a, b) => b[1] - a[1],
  );

  // How many ministries each person is tagged in, so you can skim the
  // single-ministry folks apart from the multi-ministry ones.
  const unassigned = rows.filter((r) => r.ministries.length === 0).length;
  const multi = rows.filter((r) => r.ministries.length > 1).length;

  return (
    <AppShell
      active="Volunteer shepherds"
      breadcrumb="Leadership › Shepherding › Volunteer shepherds"
    >
      <div className="px-5 md:px-7 py-7 space-y-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Volunteer shepherds
          </h1>
          <p className="text-muted text-sm mt-1.5 max-w-3xl leading-relaxed">
            Everyone tagged <span className="text-fg">Volunteer Shepherd</span>{" "}
            in PCO (under the <span className="text-fg">Shepherding</span> tag
            group). Lay shepherds alongside the paid Shepherd Team — who you can
            ask to carry people when the team is at capacity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-sm">
          <Stat n={rows.length} label="volunteer shepherds" />
          <Stat n={multi} label="in multiple ministries" tone="muted" />
          <Stat
            n={unassigned}
            label="no other ministry tags"
            tone={unassigned > 0 ? undefined : "muted"}
          />
          <span className="text-subtle text-xs">·</span>
          {membershipBreakdown.map(([k, n]) => (
            <Stat key={k} n={n} label={k} tone="muted" />
          ))}
        </div>

        <div className="rounded-xl border border-border-soft overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-bg-elev-2/40 text-left text-xs uppercase tracking-wide text-subtle">
              <tr>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Ministries</th>
                <th className="px-3 py-2 font-medium">Membership</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Last activity</th>
                <th className="px-3 py-2 font-medium">PCO</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-subtle">
                    No volunteer shepherds synced yet.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr
                    key={r.pcoId}
                    className="border-t border-border-soft align-top hover:bg-bg-elev-2/30"
                  >
                    <td className="px-3 py-2 font-medium whitespace-nowrap">
                      {r.fullName}
                    </td>
                    <td className="px-3 py-2">
                      {r.ministries.length === 0 ? (
                        <span className="text-xs text-warn-soft-fg">—</span>
                      ) : (
                        <div className="flex flex-wrap gap-1 max-w-md">
                          {r.ministries.map((m) => (
                            <span
                              key={m}
                              className="px-1.5 py-0.5 rounded bg-bg-elev-2 text-xs text-muted"
                            >
                              {m}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-muted whitespace-nowrap">
                      {r.membershipType ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-muted whitespace-nowrap">
                      {r.status ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-xs text-subtle tabular-nums whitespace-nowrap">
                      {formatDate(r.lastActivityAt)}
                    </td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap">
                      <a
                        href={`https://people.planningcenteronline.com/people/${r.pcoId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent hover:underline"
                      >
                        open ↗
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}

function Stat({
  n,
  label,
  tone,
}: {
  n: number;
  label: string;
  tone?: "muted";
}) {
  return (
    <div className="flex items-baseline gap-1.5">
      <span className="font-semibold tabular-nums">{n}</span>
      <span className={tone === "muted" ? "text-subtle" : "text-muted"}>
        {label}
      </span>
    </div>
  );
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toISOString().slice(0, 10);
}
