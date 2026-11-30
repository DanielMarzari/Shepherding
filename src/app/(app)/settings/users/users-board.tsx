"use client";

import { useState, useTransition } from "react";
import { Card, Pill } from "@/components/ui";
import { setUserRoleAction, syncShepherdTeamAction, type SyncResponse } from "./actions";
import type { UserRole } from "@/lib/users";

interface Row {
  id: number;
  email: string;
  name: string;
  role: UserRole | null;
  createdAt: string;
  archivedAt: string | null;
}

export function UsersBoard({ users }: { users: Row[] }) {
  const [pending, startTransition] = useTransition();
  const [report, setReport] = useState<SyncResponse | null>(null);
  const [rowError, setRowError] = useState<Record<number, string>>({});

  function runSync() {
    setReport(null);
    startTransition(async () => {
      const res = await syncShepherdTeamAction();
      setReport(res);
    });
  }

  function toggleRole(userId: number, next: UserRole) {
    setRowError((e) => {
      const copy = { ...e };
      delete copy[userId];
      return copy;
    });
    startTransition(async () => {
      const res = await setUserRoleAction(userId, next);
      if (!res.ok) {
        setRowError((e) => ({ ...e, [userId]: res.error }));
      }
    });
  }

  const active = users.filter((u) => u.archivedAt === null);
  const archived = users.filter((u) => u.archivedAt !== null);

  return (
    <div className="space-y-6">
      <Card className="p-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-sm font-semibold">Sync with Shepherd team</h2>
            <p className="text-xs text-muted mt-0.5 max-w-xl">
              Pulls every member of &ldquo;REFERENCE - Shepherd Team&rdquo; from
              PCO, creates an account for each @faithchurchpa.com email, and
              archives anyone who used to be on it and now isn&apos;t.
            </p>
          </div>
          <button
            type="button"
            onClick={runSync}
            disabled={pending}
            className="px-3 py-2 rounded bg-accent text-[var(--accent-fg)] text-sm font-medium disabled:opacity-50"
          >
            {pending ? "Syncing…" : "Sync now"}
          </button>
        </div>
        {report ? <SyncReport report={report} /> : null}
      </Card>

      <section>
        <h2 className="text-sm font-semibold mb-2">
          Active <span className="text-subtle font-normal">({active.length})</span>
        </h2>
        <UserTable rows={active} rowError={rowError} toggleRole={toggleRole} pending={pending} />
      </section>

      {archived.length > 0 ? (
        <section>
          <h2 className="text-sm font-semibold mb-2">
            Archived{" "}
            <span className="text-subtle font-normal">({archived.length})</span>
          </h2>
          <p className="text-xs text-muted mb-2">
            Can&apos;t sign in. They&apos;ll be restored automatically if a
            future sync puts them back on the Shepherd team.
          </p>
          <UserTable rows={archived} rowError={rowError} toggleRole={toggleRole} pending={pending} />
        </section>
      ) : null}
    </div>
  );
}

function UserTable({
  rows,
  rowError,
  toggleRole,
  pending,
}: {
  rows: Row[];
  rowError: Record<number, string>;
  toggleRole: (userId: number, next: UserRole) => void;
  pending: boolean;
}) {
  if (rows.length === 0) {
    return (
      <Card className="p-5">
        <p className="text-sm text-muted">Nobody yet. Click Sync now to pull the Shepherd team.</p>
      </Card>
    );
  }
  return (
    <Card className="p-0 overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-bg-elev-2 text-xs text-muted">
          <tr>
            <th className="text-left font-medium px-4 py-2">Name</th>
            <th className="text-left font-medium px-4 py-2">Email</th>
            <th className="text-left font-medium px-4 py-2">Role</th>
            <th className="text-left font-medium px-4 py-2"></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((u) => {
            const err = rowError[u.id];
            const isArchived = u.archivedAt !== null;
            return (
              <tr key={u.id} className="border-t border-border-softer">
                <td className="px-4 py-2.5">{u.name}</td>
                <td className="px-4 py-2.5 text-muted">{u.email}</td>
                <td className="px-4 py-2.5">
                  {u.role === "admin" ? (
                    <Pill tone="accent">Admin</Pill>
                  ) : u.role === "basic" ? (
                    <Pill tone="muted">Basic</Pill>
                  ) : (
                    <span className="text-subtle text-xs">— no membership —</span>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  {isArchived ? (
                    <span className="text-xs text-subtle">
                      archived {u.archivedAt?.slice(0, 10)}
                    </span>
                  ) : u.role === "admin" ? (
                    <button
                      type="button"
                      onClick={() => toggleRole(u.id, "basic")}
                      disabled={pending}
                      className="text-xs text-accent hover:underline disabled:opacity-50"
                    >
                      Demote to basic
                    </button>
                  ) : u.role === "basic" ? (
                    <button
                      type="button"
                      onClick={() => toggleRole(u.id, "admin")}
                      disabled={pending}
                      className="text-xs text-accent hover:underline disabled:opacity-50"
                    >
                      Promote to admin
                    </button>
                  ) : null}
                  {err ? <div className="text-xs text-bad-soft-fg mt-1">{err}</div> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

function SyncReport({ report }: { report: SyncResponse }) {
  if (!report.ok) {
    return (
      <div className="mt-4 text-sm text-bad-soft-fg bg-bad-soft-bg rounded px-3 py-2">
        {report.error}
      </div>
    );
  }
  const r = report.result;
  const summary = [
    ["Created", r.created.length],
    ["Restored", r.restored.length],
    ["Unchanged", r.unchanged.length],
    ["Archived", r.archived.length],
    ["Skipped (no church email)", r.skipped.length],
  ] as const;
  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {summary.map(([label, n]) => (
          <span key={label}>
            <span className="text-fg font-medium tnum">{n}</span>{" "}
            <span className="text-muted">{label}</span>
          </span>
        ))}
      </div>
      {r.created.length > 0 ? (
        <SyncList label="Created" items={r.created.map((x) => `${x.name} (${x.email}) — ${x.role}`)} />
      ) : null}
      {r.restored.length > 0 ? (
        <SyncList label="Restored" items={r.restored.map((x) => `${x.name} (${x.email})`)} />
      ) : null}
      {r.archived.length > 0 ? (
        <SyncList label="Archived" items={r.archived.map((x) => `${x.name} (${x.email})`)} />
      ) : null}
      {r.skipped.length > 0 ? (
        <SyncList
          label="Skipped"
          items={r.skipped.map((x) => `${x.name} — ${x.reason}`)}
        />
      ) : null}
    </div>
  );
}

function SyncList({ label, items }: { label: string; items: string[] }) {
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted">
        {label} <span className="text-subtle">({items.length})</span>
      </summary>
      <ul className="mt-1.5 ml-4 space-y-0.5 list-disc text-fg">
        {items.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
    </details>
  );
}
