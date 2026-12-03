"use client";

import { Fragment, useActionState, useState } from "react";
import type { ShepherdWithVolunteerConnections } from "@/lib/shepherd-volunteer-connections";
import type {
  TargetKind,
  TargetOption,
} from "@/lib/assignments-types";
import { AddConnection } from "../[personId]/add-connection";
import {
  removeConnectionAction,
  type OversightState,
} from "../[personId]/actions";

export function ConnectionsTable({
  shepherds,
  kindLabels,
  targetsByKind,
  counts,
  isAdmin,
}: {
  shepherds: ShepherdWithVolunteerConnections[];
  kindLabels: Record<TargetKind, string>;
  targetsByKind: Record<TargetKind, TargetOption[]>;
  counts: Record<string, number>;
  isAdmin: boolean;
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
            const connectedKeys = s.connections.map(
              (c) => `${c.targetKind}:${c.targetId}`,
            );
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
                      <span className="font-medium">{s.name}</span>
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
                  <tr
                    className="border-t border-border-soft bg-bg-elev-2/20"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <td colSpan={4} className="px-3 py-4">
                      <ExpandedPanel
                        shepherd={s}
                        kindLabels={kindLabels}
                        targetsByKind={targetsByKind}
                        counts={counts}
                        connectedKeys={connectedKeys}
                        isAdmin={isAdmin}
                      />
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

function ExpandedPanel({
  shepherd,
  kindLabels,
  targetsByKind,
  counts,
  connectedKeys,
  isAdmin,
}: {
  shepherd: ShepherdWithVolunteerConnections;
  kindLabels: Record<TargetKind, string>;
  targetsByKind: Record<TargetKind, TargetOption[]>;
  counts: Record<string, number>;
  connectedKeys: string[];
  isAdmin: boolean;
}) {
  return (
    <div className="space-y-4">
      {shepherd.connections.length === 0 ? (
        <p className="text-sm text-subtle">
          {shepherd.name} isn&rsquo;t overseeing anything yet.
        </p>
      ) : (
        shepherd.connections.map((c) => (
          <div
            key={c.assignmentId}
            className="rounded-lg border border-border-soft bg-bg overflow-hidden"
          >
            <div className="flex items-center justify-between gap-3 px-3 py-2 bg-bg-elev-2/40 border-b border-border-soft">
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="font-medium text-sm truncate">
                  {c.targetName}
                </span>
                <span className="text-xs text-subtle shrink-0">
                  {kindLabels[c.targetKind]}
                </span>
                {c.note && (
                  <span className="text-xs text-muted italic truncate">
                    — {c.note}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs text-muted tabular-nums">
                  {c.people.length} volunteer
                  {c.people.length === 1 ? "" : "s"}
                </span>
                {isAdmin && (
                  <RemoveConnection
                    assignmentId={c.assignmentId}
                    shepherdPersonId={shepherd.personId}
                  />
                )}
              </div>
            </div>
            {c.people.length === 0 ? (
              <p className="px-3 py-3 text-xs text-subtle">
                No Volunteer Shepherds in this roster.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-subtle">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Name</th>
                    <th className="px-3 py-1.5 font-medium">Membership</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 font-medium">Last activity</th>
                    <th className="px-3 py-1.5 font-medium">PCO</th>
                  </tr>
                </thead>
                <tbody>
                  {c.people.map((p) => (
                    <tr
                      key={p.personId}
                      className="border-t border-border-soft/60 hover:bg-bg-elev-2/40"
                    >
                      <td className="px-3 py-1.5 font-medium">{p.name}</td>
                      <td className="px-3 py-1.5 text-muted">
                        {p.membershipType ?? "—"}
                      </td>
                      <td className="px-3 py-1.5 text-muted">
                        {p.status ?? "—"}
                      </td>
                      <td className="px-3 py-1.5 text-xs text-subtle tabular-nums">
                        {formatDate(p.lastActivityAt)}
                      </td>
                      <td className="px-3 py-1.5 text-xs">
                        <a
                          href={`https://people.planningcenteronline.com/people/${p.personId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-accent hover:underline"
                        >
                          open ↗
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))
      )}

      {isAdmin && (
        <div className="max-w-xs">
          <AddConnection
            shepherdPersonId={shepherd.personId}
            shepherdName={shepherd.name}
            targetsByKind={targetsByKind}
            counts={counts}
            connectedKeys={connectedKeys}
            assignedPersonIds={[]}
            load={shepherd.volunteerCount}
            bandwidth={shepherd.bandwidth}
          />
        </div>
      )}
    </div>
  );
}

function RemoveConnection({
  assignmentId,
  shepherdPersonId,
}: {
  assignmentId: number;
  shepherdPersonId: string;
}) {
  const [, action, pending] = useActionState<OversightState | null, FormData>(
    removeConnectionAction,
    null,
  );
  return (
    <form action={action} onClick={(e) => e.stopPropagation()}>
      <input type="hidden" name="id" value={assignmentId} />
      <input type="hidden" name="shepherdPersonId" value={shepherdPersonId} />
      <button
        type="submit"
        disabled={pending}
        aria-label="Remove this connection"
        title="Remove this connection"
        className="px-2 py-0.5 rounded border border-border-soft text-xs text-muted hover:text-bad-soft-fg hover:border-bad-soft-fg cursor-pointer disabled:opacity-50"
      >
        {pending ? "…" : "Remove"}
      </button>
    </form>
  );
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toISOString().slice(0, 10);
}
