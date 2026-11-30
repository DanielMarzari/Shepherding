import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { Card } from "@/components/ui";
import { requireOrg } from "@/lib/auth";
import {
  SHEPHERD_TEAM_LIST_NAME,
  initialShepherdPassword,
  listUsers,
} from "@/lib/users";
import { UsersBoard } from "./users-board";

export default async function UsersPage() {
  const session = await requireOrg();
  if (session.role !== "admin") {
    // Non-admins get sent home rather than a cold 403 — the page is
    // listed in the Settings hub and a basic user landing here has
    // probably clicked the wrong card.
    redirect("/");
  }
  const users = listUsers(session.orgId);
  const activeCount = users.filter((u) => u.archivedAt === null).length;
  const adminCount = users.filter((u) => u.role === "admin" && u.archivedAt === null).length;
  const initial = initialShepherdPassword();

  return (
    <AppShell active="Users" breadcrumb="Settings & Integration › Users">
      <div className="px-5 md:px-7 py-7 space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
          <p className="text-muted text-sm mt-1 max-w-3xl">
            Who can sign in. Accounts are created by syncing the{" "}
            <span className="text-fg">&ldquo;{SHEPHERD_TEAM_LIST_NAME}&rdquo;</span>{" "}
            list from PCO — only people on that list with a{" "}
            <span className="text-fg">@faithchurchpa.com</span> email get an
            account. A shepherd who leaves the team is archived, not deleted;
            they keep their password and role if they come back.
          </p>
        </div>

        <Card className="p-5">
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <span>
              <span className="text-fg font-medium tnum">{activeCount}</span>{" "}
              <span className="text-muted">active</span>
            </span>
            <span>
              <span className="text-fg font-medium tnum">{adminCount}</span>{" "}
              <span className="text-muted">admin{adminCount === 1 ? "" : "s"}</span>
            </span>
            <span>
              <span className="text-fg font-medium tnum">
                {users.length - activeCount}
              </span>{" "}
              <span className="text-muted">archived</span>
            </span>
          </div>
          <p className="text-xs text-muted mt-3 max-w-2xl">
            {initial ? (
              <>
                New accounts start with the shared initial password{" "}
                <code className="font-mono text-fg bg-bg-elev-2 rounded px-1.5 py-0.5">
                  {initial}
                </code>
                . Tell your team to sign in and change it on their profile menu.
              </>
            ) : (
              <>
                Set{" "}
                <code className="font-mono text-fg bg-bg-elev-2 rounded px-1.5 py-0.5">
                  SHEPHERD_INITIAL_PASSWORD
                </code>{" "}
                in the server environment (at least 12 characters) before
                syncing — new accounts are seeded with that password.
              </>
            )}
          </p>
        </Card>

        <UsersBoard users={users} />
      </div>
    </AppShell>
  );
}
