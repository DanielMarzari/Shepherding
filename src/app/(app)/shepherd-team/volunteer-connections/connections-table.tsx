"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import type { ShepherdWithVolunteerConnections } from "@/lib/shepherd-volunteer-connections";
import type { TargetKind } from "@/lib/assignments-types";

export function ConnectionsTable({
  shepherds,
  kindLabels,
}: {
  shepherds: ShepherdWithVolunteerConnections[];
  kindLabels: Record<TargetKind, string>;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  };

  if (shepherds.length === 0) {
    return (
      <div className="rounded-xl border border-border-soft p-8 text-center text-sm text-muted">
        No shepherd team synced yet — pull the{" "}
        <span className="text-fg">REFERENCE - Shepherd Team</span> list.
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border-soft overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-bg-elev-2/40 text-left text-xs uppercase tracking-wide text-subtle">
          <tr>
            <th className="px-3 py-2 font-medium">Staff shepherd</th>
            <th className="px-3 py-2 font-medium text-right">Volunteers under them</th>
            <th className="px-3 py-2 font-medium text-right">Bandwidth</th>
            <th className="px-3 py-2 font-medium">What they oversee</th>
          </tr>
        </thead>
        <tbody>
          {shepherds.map((s) => {
            const isOpen = expanded.has(s.personId);
            return (
              <Fragment key={s.personId}>
                <tr
                  className={`border-t border-border-soft hover:bg-bg-elev-2/30 cursor-pointer ${
                    isOpen ? "bg-bg-elev-2/40" : ""
                  }`}
                  onClick={() => toggle(s.personId)}
                >
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className="text-subtle text-xs w-3 inline-block"
                      >
                        {isOpen ? "▾" : "▸"}
                      </span>
                      <Link
                        href={`/shepherd-team/${s.personId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium hover:text-accent"
                      >
                        {s.name}
                      </Link>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-medium">
                    {s.volunteerCount}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-muted">
                    {s.bandwidth}
                    {!s.bandwidthSet && (
                      <span className="text-subtle text-xs ml-1">(default)</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {s.connections.length === 0 ? (
                      <span className="text-subtle text-xs">— nothing yet</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {s.connections.map((c) => (
                          <span
                            key={c.assignmentId}
                            className="px-1.5 py-0.5 rounded bg-bg-elev-2 text-xs text-muted"
                            title={kindLabels[c.targetKind]}
                          >
                            {c.targetName}
                            {c.people.length > 0 && (
                              <span className="ml-1 text-fg">
                                ({c.people.length})
                              </span>
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
                {isOpen && (
                  <tr className="border-t border-border-soft bg-bg-elev-2/20">
                    <td colSpan={4} className="px-3 py-3">
                      {s.connections.length === 0 ? (
                        <p className="text-sm text-subtle">
                          Nothing assigned yet.{" "}
                          <Link
                            href={`/shepherd-team/${s.personId}`}
                            className="text-accent hover:underline"
                          >
                            Set what {s.name.split(" ")[0]} oversees →
                          </Link>
                        </p>
                      ) : (
                        <div className="space-y-3">
                          {s.connections.map((c) => (
                            <div
                              key={c.assignmentId}
                              className="rounded-lg border border-border-soft p-3"
                            >
                              <div className="flex items-baseline justify-between gap-2 mb-2">
                                <div className="flex items-baseline gap-2">
                                  <span className="font-medium text-sm">
                                    {c.targetName}
                                  </span>
                                  <span className="text-xs text-subtle">
                                    {kindLabels[c.targetKind]}
                                  </span>
                                </div>
                                <span className="text-xs text-muted tabular-nums">
                                  {c.people.length} volunteer
                                  {c.people.length === 1 ? "" : "s"}
                                </span>
                              </div>
                              {c.people.length === 0 ? (
                                <p className="text-xs text-subtle">
                                  No Volunteer Shepherds in this group yet.
                                </p>
                              ) : (
                                <div className="flex flex-wrap gap-1.5">
                                  {c.people.map((p) => (
                                    <a
                                      key={p.personId}
                                      href={`https://people.planningcenteronline.com/people/${p.personId}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="px-2 py-0.5 rounded-full bg-bg-elev text-xs hover:bg-bg-elev-2 hover:text-accent"
                                    >
                                      {p.name}
                                    </a>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
