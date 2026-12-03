"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import type {
  ConnectionPerson,
  ShepherdWithVolunteerConnections,
  VolunteerConnection,
} from "@/lib/shepherd-volunteer-connections";
import type { TargetKind, TargetOption } from "@/lib/assignments-types";
import { AddConnection } from "../[personId]/add-connection";
import { BandwidthField } from "../[personId]/bandwidth-field";
import {
  removeConnectionAction,
  type OversightState,
} from "../[personId]/actions";

/** The assign-page table, repurposed for volunteer-shepherd oversight. */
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
  const [openId, setOpenId] = useState<string | null>(null);

  if (shepherds.length === 0) {
    return (
      <div className="rounded-xl border border-border-soft p-8 text-center text-sm text-muted">
        No shepherd team synced yet — pull the{" "}
        <span className="text-fg">REFERENCE - Shepherd Team</span> list.
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border-soft bg-bg-elev overflow-hidden">
      <div className="px-5 py-3 bg-bg-elev-2 border-b border-border-soft flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold">Coverage by shepherd</h2>
        <span className="text-xs text-subtle">
          click a name to open what they oversee, and set their bandwidth there
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-[13px]">
          <thead>
            <tr className="bg-bg-elev-2">
              <Th>Shepherd</Th>
              <Th w="w-[240px]">Load</Th>
              <Th w="w-[120px]" right>Volunteers</Th>
              <Th w="w-[120px]" right>Connections</Th>
              <Th w="w-[140px]" right>Bandwidth</Th>
              <Th w="w-[110px]" right>Room</Th>
            </tr>
          </thead>
          <tbody>
            {shepherds.map((s) => (
              <Row
                key={s.personId}
                s={s}
                kindLabels={kindLabels}
                targetsByKind={targetsByKind}
                counts={counts}
                isAdmin={isAdmin}
                open={openId === s.personId}
                onToggle={() =>
                  setOpenId((cur) => (cur === s.personId ? null : s.personId))
                }
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Row({
  s,
  kindLabels,
  targetsByKind,
  counts,
  isAdmin,
  open,
  onToggle,
}: {
  s: ShepherdWithVolunteerConnections;
  kindLabels: Record<TargetKind, string>;
  targetsByKind: Record<TargetKind, TargetOption[]>;
  counts: Record<string, number>;
  isAdmin: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const used = s.volunteerCount;
  const max = s.bandwidth;
  const room = max - used;
  const denom = Math.max(max, 1);
  const pUsed = Math.min(100, (used / denom) * 100);

  return (
    <>
      <tr
        onClick={onToggle}
        className={`border-b border-border-softer cursor-pointer ${
          open ? "bg-bg-elev-2/60" : "hover:bg-bg-elev-2/50"
        }`}
      >
        <td className="px-4 py-2.5">
          <span className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="w-7 h-7 rounded-full bg-bg-elev-2 border border-border-soft flex items-center justify-center text-[10px] font-semibold text-muted shrink-0"
            >
              {s.initials}
            </span>
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? "Close" : "Open"} what ${s.name} oversees`}
              className="font-medium text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
            >
              {s.name}
            </button>
          </span>
        </td>
        <td className="px-4 py-2.5">
          <span className="flex h-3.5 w-[210px] rounded overflow-hidden border border-border-soft">
            <span style={{ width: `${pUsed}%`, background: "var(--accent)" }} />
            <span
              style={{ width: `${Math.max(0, 100 - pUsed)}%` }}
              className="bg-bg-elev-2"
            />
          </span>
        </td>
        <td className="px-4 py-2.5 text-right tnum font-semibold">
          {used || <span className="text-subtle">—</span>}
        </td>
        <td className="px-4 py-2.5 text-right tnum">{s.connections.length}</td>
        <td className="px-4 py-2.5 text-right">
          <span className="tnum">
            {used} / {max}
          </span>
        </td>
        <td className="px-4 py-2.5 text-right">
          {room <= 0 ? (
            <span className="text-bad-soft-fg text-xs font-medium">full</span>
          ) : (
            <span
              className={`text-xs tnum ${
                room < 10 ? "text-warn-soft-fg" : "text-subtle"
              }`}
            >
              {room} free
            </span>
          )}
        </td>
      </tr>
      {open && (
        <tr className="border-b border-border-soft bg-bg">
          <td colSpan={6} className="p-0">
            <Detail
              s={s}
              kindLabels={kindLabels}
              targetsByKind={targetsByKind}
              counts={counts}
              isAdmin={isAdmin}
            />
          </td>
        </tr>
      )}
    </>
  );
}

function Detail({
  s,
  kindLabels,
  targetsByKind,
  counts,
  isAdmin,
}: {
  s: ShepherdWithVolunteerConnections;
  kindLabels: Record<TargetKind, string>;
  targetsByKind: Record<TargetKind, TargetOption[]>;
  counts: Record<string, number>;
  isAdmin: boolean;
}) {
  // Deduped volunteer shepherds across all connections — the table below
  // the tiles.
  const peopleById = new Map<string, ConnectionPerson>();
  for (const c of s.connections)
    for (const p of c.people) if (!peopleById.has(p.personId)) peopleById.set(p.personId, p);
  const people = [...peopleById.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  const connectedKeys = s.connections.map(
    (c) => `${c.targetKind}:${c.targetId}`,
  );

  return (
    <div
      className="px-5 py-5 space-y-5 border-l-2 border-accent"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-wrap gap-7">
          <Bucket n={s.volunteerCount} label="volunteer shepherds reached" />
          <Bucket n={s.connections.length} label="connections" />
        </div>
        <div className="flex items-start gap-5">
          <BandwidthField
            shepherdPersonId={s.personId}
            bandwidth={s.bandwidth}
            bandwidthSet={s.bandwidthSet}
            isAdmin={isAdmin}
          />
          <Link
            href={`/shepherd-team/${s.personId}`}
            className="text-xs text-accent hover:underline whitespace-nowrap mt-1.5"
          >
            Open as a page &rarr;
          </Link>
        </div>
      </div>

      <div>
        <div className="flex items-baseline justify-between gap-3 flex-wrap mb-2.5">
          <h3 className="text-[13px] font-semibold">What they oversee</h3>
          <p className="text-[11px] text-subtle max-w-md">
            Each tile counts the volunteer shepherds reached through it. The
            tiles can add up to more than {s.volunteerCount.toLocaleString()}{" "}
            — somebody in two of them is still one person.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {s.connections.map((c) => (
            <Tile
              key={c.assignmentId}
              connection={c}
              kindLabel={kindLabels[c.targetKind]}
              tone={toneFor(c.targetKind)}
              shepherdPersonId={s.personId}
              isAdmin={isAdmin}
            />
          ))}
          {isAdmin && (
            <AddConnection
              shepherdPersonId={s.personId}
              shepherdName={s.name}
              targetsByKind={targetsByKind}
              counts={counts}
              connectedKeys={connectedKeys}
              assignedPersonIds={[]}
              load={s.volunteerCount}
              bandwidth={s.bandwidth}
            />
          )}
        </div>
        {s.connections.length === 0 && (
          <p className="text-xs text-subtle mt-3 max-w-xl leading-relaxed">
            Start with a roster — a group, a group type or a team. Whoever is
            tagged Volunteer Shepherd in that roster becomes {s.name.split(" ")[0]}&rsquo;s
            automatically.
          </p>
        )}
      </div>

      {people.length > 0 && (
        <div>
          <div className="flex items-baseline justify-between gap-3 flex-wrap mb-2.5">
            <h3 className="text-[13px] font-semibold">
              Volunteer shepherds reached
            </h3>
            <p className="text-[11px] text-subtle max-w-md">
              {people.length.toLocaleString()} distinct{" "}
              {people.length === 1 ? "person" : "people"} across the tiles
              above.
            </p>
          </div>
          <div className="rounded-lg border border-border-soft overflow-hidden">
            <table className="w-full text-[13px]">
              <thead className="bg-bg-elev-2/60 text-left text-[10px] uppercase tracking-wider text-subtle">
                <tr>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Membership</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Last activity</th>
                  <th className="px-3 py-2 font-medium">PCO</th>
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <tr
                    key={p.personId}
                    className="border-t border-border-softer hover:bg-bg-elev-2/40"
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
          </div>
        </div>
      )}
    </div>
  );
}

const KIND_TONE: Record<TargetKind, string> = {
  group: "text-accent border-accent/40",
  group_type: "text-accent border-accent/40",
  group_leaders: "text-accent border-accent/40",
  group_type_leaders: "text-accent border-accent/40",
  team: "text-warn-soft-fg border-warn-soft-fg/40",
  service_type: "text-warn-soft-fg border-warn-soft-fg/40",
  team_position: "text-warn-soft-fg border-warn-soft-fg/40",
  person: "text-muted border-border-soft",
  membership_type: "text-accent border-accent/40",
  shepherd_team: "text-muted border-border-soft",
  reference_list: "text-muted border-border-soft",
};
function toneFor(k: TargetKind) {
  return KIND_TONE[k];
}

function Tile({
  connection: c,
  kindLabel,
  tone,
  shepherdPersonId,
  isAdmin,
}: {
  connection: VolunteerConnection;
  kindLabel: string;
  tone: string;
  shepherdPersonId: string;
  isAdmin: boolean;
}) {
  return (
    <div className="group relative rounded-lg border border-border-soft bg-bg-elev p-3.5 min-h-[104px] flex flex-col">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span
          className={`px-1.5 py-0.5 rounded border text-[10px] uppercase tracking-wider font-medium ${tone}`}
        >
          {kindLabel}
        </span>
        <span className="tnum text-base font-semibold">
          {c.people.length.toLocaleString()}
        </span>
      </div>
      <div className="font-medium text-[13px] leading-snug pr-5">
        {c.targetName}
      </div>
      <div className="text-[11px] text-subtle mt-auto pt-1.5 pr-7">
        {c.note
          ? `${c.people.length === 1 ? "volunteer shepherd" : "volunteer shepherds"} · ${c.note}`
          : c.people.length === 1
            ? "volunteer shepherd"
            : "volunteer shepherds"}
      </div>
      {isAdmin && (
        <div className="absolute bottom-2.5 right-2.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <RemoveConnection
            assignmentId={c.assignmentId}
            shepherdPersonId={shepherdPersonId}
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
    <form action={action}>
      <input type="hidden" name="id" value={assignmentId} />
      <input type="hidden" name="shepherdPersonId" value={shepherdPersonId} />
      <button
        type="submit"
        disabled={pending}
        aria-label="Remove this connection"
        title="Remove this connection"
        className="w-6 h-6 rounded border border-border-soft bg-bg flex items-center justify-center text-muted hover:text-bad-soft-fg hover:border-bad-soft-fg cursor-pointer disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {pending ? (
          <span className="text-[11px] leading-none">·</span>
        ) : (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
            <path d="M10 11v6M14 11v6" />
            <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" />
          </svg>
        )}
      </button>
    </form>
  );
}

function Bucket({ n, label }: { n: number; label: string }) {
  return (
    <div>
      <div className="text-xl font-semibold tnum">
        {n ? n.toLocaleString() : <span className="text-subtle">—</span>}
      </div>
      <div className="text-[11px] text-subtle leading-snug">{label}</div>
    </div>
  );
}

function Th({
  children,
  w = "",
  right,
}: {
  children: React.ReactNode;
  w?: string;
  right?: boolean;
}) {
  return (
    <th
      className={`${right ? "text-right" : "text-left"} px-4 py-2.5 border-b border-border-soft text-[10px] uppercase tracking-wider text-subtle font-medium ${w}`}
    >
      {children}
    </th>
  );
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toISOString().slice(0, 10);
}
