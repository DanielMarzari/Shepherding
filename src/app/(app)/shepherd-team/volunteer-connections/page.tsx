import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { requireOrg } from "@/lib/auth";
import { listShepherdVolunteerConnections } from "@/lib/shepherd-volunteer-connections";
import {
  TARGET_KIND_LABELS,
  type TargetKind,
  type TargetOption,
  listTargetOptions,
} from "@/lib/assignments-read";
import { optionReachCounts } from "@/lib/shepherd-oversight";
import { ConnectionsTable } from "./connections-table";

/** For each staff shepherd, what they oversee and the volunteer shepherds
 *  reached through each of those connections. Companion to /assign — this
 *  one is for shaping oversight; /assign is for assigning Known people
 *  evenly against capacity. */
export default async function VolunteerConnectionsPage() {
  const session = await requireOrg();
  const isAdmin = session.role === "admin";
  const shepherds = listShepherdVolunteerConnections(session.orgId);

  // Picker data for the inline Add-connection modal. These are the same
  // reads the per-shepherd page does — fetched once here and reused by
  // every row's modal instead of refetching per shepherd.
  const targetsByKind = Object.fromEntries(
    (Object.keys(TARGET_KIND_LABELS) as TargetKind[]).map((k) => [
      k,
      listTargetOptions(session.orgId, k),
    ]),
  ) as Record<TargetKind, TargetOption[]>;
  const counts = optionReachCounts(session.orgId);

  const totalVolunteers = new Set<string>();
  for (const s of shepherds) {
    for (const c of s.connections) for (const p of c.people) totalVolunteers.add(p.personId);
  }
  const shepherdsWithAny = shepherds.filter((s) => s.volunteerCount > 0).length;

  return (
    <AppShell
      active="Volunteer connections"
      breadcrumb="Shepherd team › Volunteer connections"
    >
      <div className="px-5 md:px-7 py-7 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-[10px] uppercase tracking-[.11em] text-subtle">
              Shepherd team
            </div>
            <h1 className="text-2xl font-semibold tracking-tight mt-1">
              Volunteer connections
            </h1>
            <p className="text-muted text-sm mt-1.5 max-w-2xl leading-relaxed">
              Who each staff shepherd oversees — filtered to people tagged{" "}
              <span className="text-fg">Volunteer Shepherd</span> in PCO. Click
              a shepherd&rsquo;s name to edit what they oversee. Once the
              connections look right, move to{" "}
              <Link
                href="/shepherd-team/assign"
                className="text-accent hover:underline"
              >
                Assignment
              </Link>{" "}
              to spread the Known congregation across the team&rsquo;s
              bandwidth.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/shepherd-team/bandwidth"
              className="shrink-0 px-3.5 py-2 rounded border border-border-soft text-[13px] hover:bg-bg-elev-2"
            >
              Set bandwidths &rarr;
            </Link>
          </div>
        </div>

        <div className="rounded-xl border border-border-soft bg-bg-elev p-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
            <Stat n={shepherds.length} label="staff shepherds" />
            <Stat
              n={shepherdsWithAny}
              label="connected to a volunteer"
            />
            <Stat n={totalVolunteers.size} label="distinct volunteer shepherds reached" />
            <Stat
              n={127 - totalVolunteers.size}
              label="volunteer shepherds not yet reached"
              tone={127 - totalVolunteers.size > 0 ? "warn" : undefined}
            />
          </div>
        </div>

        <ConnectionsTable
          shepherds={shepherds}
          kindLabels={TARGET_KIND_LABELS}
          targetsByKind={targetsByKind}
          counts={counts}
          isAdmin={isAdmin}
        />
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
  tone?: "warn";
}) {
  return (
    <div className="flex flex-col">
      <span
        className={`text-2xl font-semibold tabular-nums ${
          tone === "warn" ? "text-warn-soft-fg" : ""
        }`}
      >
        {n}
      </span>
      <span className="text-xs text-muted mt-0.5">{label}</span>
    </div>
  );
}
