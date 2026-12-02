"use client";

import { useMemo, useState, useTransition } from "react";
import { Card, Pill } from "@/components/ui";
import { uploadFeedbackAction, type UploadResponse } from "./actions";
import type {
  CleanupRow,
  CleanupSummary,
  NonMemberFeedbackRow,
  UnmatchedFeedbackRow,
} from "@/lib/membership-cleanup";

type Filter =
  | "all"
  | "feedback"
  | "no-feedback"
  | "here"
  | "gone"
  | "flagged"
  | "conflicts";

export function CleanupBoard({
  summary,
  isAdmin,
}: {
  summary: CleanupSummary;
  isAdmin: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [response, setResponse] = useState<UploadResponse | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");

  function handleUpload(form: HTMLFormElement) {
    const data = new FormData(form);
    setResponse(null);
    startTransition(async () => {
      const r = await uploadFeedbackAction(data);
      setResponse(r);
      if (r.ok) form.reset();
    });
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return summary.rows.filter((r) => {
      if (filter === "feedback" && r.staff === null) return false;
      if (filter === "no-feedback" && r.staff !== null) return false;
      if (filter === "here" && !r.staff?.isHere) return false;
      if (filter === "gone" && !r.staff?.isGone) return false;
      if (filter === "flagged" && r.flags.length === 0) return false;
      if (filter === "conflicts" && !isConflictClient(r)) return false;
      if (q && !r.fullName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [summary.rows, filter, search]);

  return (
    <div className="space-y-5">
      {isAdmin ? (
        <Card className="p-5">
          <h2 className="text-sm font-semibold">Upload the printed sheet</h2>
          <p className="text-xs text-muted mt-1 max-w-2xl">
            CSV with four columns: Name (&ldquo;Last, First&rdquo;), Here, Gone,
            Handwritten Marks. Uploading replaces whatever&apos;s stored —
            the sheet is a snapshot, not a log.
          </p>
          <form
            className="mt-3 flex flex-wrap items-center gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              handleUpload(e.currentTarget);
            }}
          >
            <input
              type="file"
              name="file"
              accept=".csv,text/csv"
              required
              className="text-sm file:mr-3 file:px-3 file:py-1.5 file:rounded file:border file:border-border-soft file:bg-bg-elev-2 file:text-sm file:cursor-pointer"
            />
            <button
              type="submit"
              disabled={pending}
              className="px-3 py-1.5 rounded bg-accent text-[var(--accent-fg)] text-sm font-medium disabled:opacity-50"
            >
              {pending ? "Uploading…" : "Upload"}
            </button>
          </form>
          {response ? <UploadFeedback response={response} /> : null}
        </Card>
      ) : null}

      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <StatCard label="Members" value={summary.totals.members} />
        <StatCard label="Flagged by audit" value={summary.totals.flagged} tone="warn" />
        <StatCard label="With staff feedback" value={summary.totals.withFeedback} tone="accent" />
        <StatCard label="Marked here" value={summary.totals.here} tone="good" />
        <StatCard label="Marked gone" value={summary.totals.gone} tone="warn" />
        <StatCard
          label="Conflicts"
          value={summary.totals.conflicts}
          tone="bad"
          hint="Staff and audit disagree"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FilterChip current={filter} value="all" set={setFilter}>
          All <span className="text-subtle">· {summary.totals.members}</span>
        </FilterChip>
        <FilterChip current={filter} value="feedback" set={setFilter}>
          With feedback{" "}
          <span className="text-subtle">· {summary.totals.withFeedback}</span>
        </FilterChip>
        <FilterChip current={filter} value="no-feedback" set={setFilter}>
          No feedback{" "}
          <span className="text-subtle">
            · {summary.totals.members - summary.totals.withFeedback}
          </span>
        </FilterChip>
        <FilterChip current={filter} value="here" set={setFilter}>
          Here <span className="text-subtle">· {summary.totals.here}</span>
        </FilterChip>
        <FilterChip current={filter} value="gone" set={setFilter}>
          Gone <span className="text-subtle">· {summary.totals.gone}</span>
        </FilterChip>
        <FilterChip current={filter} value="flagged" set={setFilter}>
          Flagged <span className="text-subtle">· {summary.totals.flagged}</span>
        </FilterChip>
        <FilterChip current={filter} value="conflicts" set={setFilter}>
          Conflicts{" "}
          <span className="text-subtle">· {summary.totals.conflicts}</span>
        </FilterChip>
        <div className="flex-1 min-w-[180px]">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name…"
            className="w-full bg-transparent border border-border-soft rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
        </div>
      </div>

      <Card className="p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-bg-elev-2 text-xs text-muted">
            <tr>
              <th className="text-left font-medium px-3 py-2">Name</th>
              <th className="text-left font-medium px-3 py-2">Audit flags</th>
              <th className="text-left font-medium px-3 py-2">Lanes</th>
              <th className="text-left font-medium px-3 py-2">Last activity</th>
              <th className="text-left font-medium px-3 py-2">Staff said</th>
              <th className="text-left font-medium px-3 py-2">Note</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-3 py-6 text-center text-muted text-sm"
                >
                  Nothing matches that filter.
                </td>
              </tr>
            ) : (
              filtered.map((r) => <Row key={r.pcoId} r={r} />)
            )}
          </tbody>
        </table>
      </Card>

      {summary.nonMember.length > 0 ? (
        <NonMemberSection rows={summary.nonMember} />
      ) : null}
      {summary.unmatched.length > 0 ? (
        <UnmatchedSection rows={summary.unmatched} />
      ) : null}

      <p className="text-xs text-subtle">
        {summary.totals.members.toLocaleString()} {summary.membershipType} rows ·
        audit from the snapshot
        {summary.refreshedAt
          ? ` refreshed ${new Date(summary.refreshedAt).toLocaleString()}`
          : " (never refreshed)"}
        {summary.latestUploadAt
          ? ` · sheet uploaded ${new Date(summary.latestUploadAt).toLocaleString()}`
          : " · no sheet uploaded yet"}
      </p>
    </div>
  );
}

function Row({ r }: { r: CleanupRow }) {
  const conflict = isConflictClient(r);
  return (
    <tr className="border-t border-border-softer">
      <td className="px-3 py-2">
        <a href={`/people/${r.pcoId}`} className="text-fg hover:underline">
          {r.fullName}
        </a>
      </td>
      <td className="px-3 py-2">
        {r.flags.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {r.flags.map((f) => (
              <Pill key={f} tone={flagTone(f)}>
                {f}
              </Pill>
            ))}
          </div>
        ) : (
          <span className="text-subtle">—</span>
        )}
      </td>
      <td className="px-3 py-2 tnum">
        {r.laneCount > 0 ? r.laneCount : <span className="text-subtle">0</span>}
      </td>
      <td className="px-3 py-2 text-muted">
        {r.lastActivityAt ? (
          <LastActivity at={r.lastActivityAt} daysSince={r.daysSince} />
        ) : (
          <span className="text-subtle">never</span>
        )}
      </td>
      <td className="px-3 py-2">
        <StaffSaid r={r} conflict={conflict} />
      </td>
      <td className="px-3 py-2 text-muted">{r.staff?.note ?? ""}</td>
    </tr>
  );
}

function StaffSaid({ r, conflict }: { r: CleanupRow; conflict: boolean }) {
  if (!r.staff) return <span className="text-subtle">no mark</span>;
  if (r.staff.isHere && r.staff.isGone) {
    return <Pill tone="bad">Both ticked</Pill>;
  }
  if (r.staff.isHere) {
    return (
      <span className="inline-flex items-center gap-1 flex-wrap">
        <Pill tone="good">Here</Pill>
        {conflict ? <Pill tone="warn">audit flagged</Pill> : null}
      </span>
    );
  }
  if (r.staff.isGone) {
    return (
      <span className="inline-flex items-center gap-1 flex-wrap">
        <Pill tone="warn">Gone</Pill>
        {conflict ? <Pill tone="warn">still engaged</Pill> : null}
      </span>
    );
  }
  return <span className="text-subtle">seen, no mark</span>;
}

function LastActivity({
  at,
  daysSince,
}: {
  at: string;
  daysSince: number | null;
}) {
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return <>{at}</>;
  const when = d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  return (
    <>
      {when}
      {daysSince !== null ? (
        <span className="text-subtle"> · {daysSince}d ago</span>
      ) : null}
    </>
  );
}

function NonMemberSection({ rows }: { rows: NonMemberFeedbackRow[] }) {
  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold">
        Marked on the sheet but not a Member
      </h2>
      <p className="text-xs text-muted mt-0.5 max-w-2xl">
        Names on the printout that resolved to a PCO record whose
        membership type isn&apos;t &ldquo;Member&rdquo;. Often harmless (a
        former Member who stayed as Contributor), sometimes a hint that
        PCO&apos;s type on them is wrong.
      </p>
      <ul className="mt-3 divide-y divide-border-softer text-sm">
        {rows.map((r) => (
          <li key={r.pcoId} className="py-2 flex items-center gap-3">
            <a
              href={`/people/${r.pcoId}`}
              className="text-fg hover:underline flex-1"
            >
              {r.fullName}
            </a>
            <span className="text-xs text-muted">
              {r.membershipType ?? "no type"}
            </span>
            <span>
              {r.staff.isHere ? (
                <Pill tone="good">Here</Pill>
              ) : r.staff.isGone ? (
                <Pill tone="warn">Gone</Pill>
              ) : (
                <span className="text-subtle text-xs">no mark</span>
              )}
            </span>
            {r.staff.note ? (
              <span className="text-xs text-muted">{r.staff.note}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function UnmatchedSection({ rows }: { rows: UnmatchedFeedbackRow[] }) {
  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold">
        Names on the sheet with no PCO match
      </h2>
      <p className="text-xs text-muted mt-0.5 max-w-2xl">
        These rows couldn&apos;t resolve by last+first name. OCR glitch,
        two people in one cell on the sheet, or a name that&apos;s spelled
        differently in PCO. Fix the sheet or the PCO record and re-upload
        to see them in the main table.
      </p>
      <ul className="mt-3 flex flex-wrap gap-2 text-sm">
        {rows.map((r) => (
          <li
            key={r.name}
            className="inline-flex items-center gap-2 border border-border-soft rounded px-2 py-1"
          >
            <span className="text-fg">{r.name}</span>
            {r.staff.isHere ? <Pill tone="good">Here</Pill> : null}
            {r.staff.isGone ? <Pill tone="warn">Gone</Pill> : null}
            {r.staff.note ? (
              <span className="text-xs text-muted">· {r.staff.note}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function FilterChip({
  current,
  value,
  set,
  children,
}: {
  current: Filter;
  value: Filter;
  set: (v: Filter) => void;
  children: React.ReactNode;
}) {
  const on = current === value;
  return (
    <button
      type="button"
      onClick={() => set(value)}
      className={`text-xs px-2.5 py-1 rounded border transition ${
        on
          ? "bg-accent text-[var(--accent-fg)] border-transparent"
          : "border-border-soft hover:bg-bg-elev-2"
      }`}
    >
      {children}
    </button>
  );
}

function StatCard({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: number;
  tone?: "good" | "warn" | "bad" | "accent" | "muted";
  hint?: string;
}) {
  const color =
    tone === "good"
      ? "text-good-soft-fg"
      : tone === "warn"
        ? "text-warn-soft-fg"
        : tone === "bad"
          ? "text-bad-soft-fg"
          : tone === "accent"
            ? "text-accent-soft-fg"
            : tone === "muted"
              ? "text-muted"
              : "text-fg";
  return (
    <Card className="p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`text-2xl font-semibold tnum mt-0.5 ${color}`}>
        {value.toLocaleString()}
      </div>
      {hint ? <div className="text-[11px] text-subtle mt-0.5">{hint}</div> : null}
    </Card>
  );
}

function UploadFeedback({ response }: { response: UploadResponse }) {
  if (!response.ok) {
    return (
      <div className="mt-3 text-sm text-bad-soft-fg bg-bad-soft-bg rounded px-3 py-2">
        {response.error}
      </div>
    );
  }
  const r = response.result;
  return (
    <div className="mt-3 space-y-2 text-sm">
      <div className="text-good-soft-fg bg-good-soft-bg rounded px-3 py-2">
        Saved {r.totalParsed} rows — {r.matched} matched, {r.unmatched}{" "}
        unmatched.
      </div>
      {r.ambiguous.length > 0 ? (
        <div className="text-xs text-muted">
          {r.ambiguous.length} name
          {r.ambiguous.length === 1 ? " matched" : "s matched"} more than one
          person and went to the unmatched list:
          <ul className="list-disc ml-5 mt-1">
            {r.ambiguous.slice(0, 20).map((a) => (
              <li key={a.rawName}>
                {a.rawName}{" "}
                <span className="text-subtle">· {a.count} candidates</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function flagTone(flag: string): "warn" | "bad" | "muted" {
  if (flag === "Deceased" || flag === "Moved out of area") return "bad";
  if (
    flag === "Inactive in PCO" ||
    flag === "Possible duplicate" ||
    flag === "No name on record"
  ) {
    return "warn";
  }
  return "muted";
}

/** Keep in sync with isConflictRow in src/lib/membership-cleanup.ts —
 *  can't import the server module here. */
function isConflictClient(r: CleanupRow): boolean {
  if (!r.staff) return false;
  if (r.staff.isHere && r.staff.isGone) return true;
  if (
    r.staff.isHere &&
    (r.flags.includes("Deceased") ||
      r.flags.includes("Moved out of area") ||
      r.flags.includes("Inactive in PCO"))
  ) {
    return true;
  }
  if (r.staff.isGone && r.laneCount > 0) return true;
  return false;
}
