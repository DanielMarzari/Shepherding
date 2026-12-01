"use client";

import { useMemo, useState, useTransition } from "react";
import { Card, Pill } from "@/components/ui";
import { uploadFeedbackAction, type UploadResponse } from "./actions";
import type { CleanupSummary, FeedbackRow } from "@/lib/membership-cleanup";

type Filter = "all" | "here" | "gone" | "note" | "unmatched" | "conflict";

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
      if (filter === "here" && !r.isHere) return false;
      if (filter === "gone" && !r.isGone) return false;
      if (filter === "note" && !(r.note && r.note.length > 0)) return false;
      if (filter === "unmatched" && r.personId !== null) return false;
      if (filter === "conflict" && !isConflict(r)) return false;
      if (q && !r.fullName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [summary.rows, filter, search]);

  const conflictCount = useMemo(
    () => summary.rows.filter(isConflict).length,
    [summary.rows],
  );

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

      {summary.rows.length > 0 ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <StatCard
              label="Marked here"
              value={summary.totals.here}
              tone="good"
            />
            <StatCard
              label="Marked gone"
              value={summary.totals.gone}
              tone="warn"
            />
            <StatCard label="With note" value={summary.totals.withNote} />
            <StatCard
              label="Conflicts"
              value={conflictCount}
              tone="bad"
              hint="Staff said one thing, the system says another"
            />
            <StatCard
              label="Unmatched"
              value={summary.totals.unmatched}
              tone="muted"
              hint="Rows on the sheet with no PCO match"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <FilterChip current={filter} value="all" set={setFilter}>
              All <span className="text-subtle">· {summary.totals.rows}</span>
            </FilterChip>
            <FilterChip current={filter} value="here" set={setFilter}>
              Here <span className="text-subtle">· {summary.totals.here}</span>
            </FilterChip>
            <FilterChip current={filter} value="gone" set={setFilter}>
              Gone <span className="text-subtle">· {summary.totals.gone}</span>
            </FilterChip>
            <FilterChip current={filter} value="note" set={setFilter}>
              With note{" "}
              <span className="text-subtle">· {summary.totals.withNote}</span>
            </FilterChip>
            <FilterChip current={filter} value="conflict" set={setFilter}>
              Conflicts <span className="text-subtle">· {conflictCount}</span>
            </FilterChip>
            <FilterChip current={filter} value="unmatched" set={setFilter}>
              Unmatched{" "}
              <span className="text-subtle">· {summary.totals.unmatched}</span>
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
                  <th className="text-left font-medium px-3 py-2">Membership</th>
                  <th className="text-left font-medium px-3 py-2">Last activity</th>
                  <th className="text-left font-medium px-3 py-2">Staff said</th>
                  <th className="text-left font-medium px-3 py-2">Note</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-muted text-sm">
                      Nothing matches that filter.
                    </td>
                  </tr>
                ) : (
                  filtered.map((r, i) => <Row key={i} r={r} />)
                )}
              </tbody>
            </table>
          </Card>
          {summary.latestUploadAt ? (
            <p className="text-xs text-subtle">
              Uploaded {new Date(summary.latestUploadAt).toLocaleString()}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Row({ r }: { r: FeedbackRow }) {
  const conflict = isConflict(r);
  return (
    <tr className="border-t border-border-softer">
      <td className="px-3 py-2">
        <div className="flex items-center gap-2">
          {r.personId ? (
            <a
              href={`/people/${r.personId}`}
              className="text-fg hover:underline"
            >
              {r.fullName}
            </a>
          ) : (
            <span className="text-muted italic">{r.fullName}</span>
          )}
          {r.personId === null ? <Pill tone="muted">unmatched</Pill> : null}
        </div>
      </td>
      <td className="px-3 py-2 text-muted">{r.membershipType ?? "—"}</td>
      <td className="px-3 py-2 text-muted">
        {r.lastActivityAt ? <LastActivity at={r.lastActivityAt} /> : "—"}
      </td>
      <td className="px-3 py-2">
        <StaffSaid r={r} conflict={conflict} />
      </td>
      <td className="px-3 py-2 text-muted">{r.note ?? ""}</td>
    </tr>
  );
}

function StaffSaid({ r, conflict }: { r: FeedbackRow; conflict: boolean }) {
  if (r.isHere && r.isGone) {
    return <Pill tone="bad">Both ticked (sheet error)</Pill>;
  }
  if (r.isHere) {
    return (
      <span className="inline-flex items-center gap-1">
        <Pill tone="good">Here</Pill>
        {conflict ? <Pill tone="warn">roster says inactive</Pill> : null}
      </span>
    );
  }
  if (r.isGone) {
    return (
      <span className="inline-flex items-center gap-1">
        <Pill tone="warn">Gone</Pill>
        {conflict ? <Pill tone="warn">roster still active</Pill> : null}
      </span>
    );
  }
  return <span className="text-subtle">no mark</span>;
}

function LastActivity({ at }: { at: string }) {
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return <>{at}</>;
  const days = Math.round((Date.now() - d.getTime()) / 86_400_000);
  const when = d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  return (
    <>
      {when}
      {Number.isFinite(days) ? (
        <span className="text-subtle"> · {days}d ago</span>
      ) : null}
    </>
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
  tone?: "good" | "warn" | "bad" | "muted";
  hint?: string;
}) {
  const color =
    tone === "good"
      ? "text-good-soft-fg"
      : tone === "warn"
        ? "text-warn-soft-fg"
        : tone === "bad"
          ? "text-bad-soft-fg"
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
        Saved {r.totalParsed} rows — {r.matched} matched, {r.unmatched} unmatched.
      </div>
      {r.ambiguous.length > 0 ? (
        <div className="text-xs text-muted">
          {r.ambiguous.length} name
          {r.ambiguous.length === 1 ? " matched" : "s matched"} more than one
          person and went to the unmatched list:
          <ul className="list-disc ml-5 mt-1">
            {r.ambiguous.slice(0, 20).map((a) => (
              <li key={a.rawName}>
                {a.rawName} <span className="text-subtle">· {a.count} candidates</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Staff said "Gone" but the system still has them as an active, engaged
 *  member — or "Here" but the system has written them off. Either way,
 *  worth a second look before touching the roster. */
function isConflict(r: FeedbackRow): boolean {
  if (r.personId === null) return false;
  const classification = (r.classification ?? "").toLowerCase();
  const active =
    classification === "shepherded" ||
    classification === "known" ||
    classification === "present";
  if (r.isGone && active) return true;
  if (r.isHere && classification === "unknown") return true;
  return false;
}
