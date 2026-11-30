import { AppShell } from "@/components/AppShell";
import { Card } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { LEADERSHIP_LOGIN } from "@/lib/church-auth";
import { ChangePasswordForm } from "./form";

export default async function ChangePasswordPage() {
  const session = await requireSession();
  // The leadership login isn't a real user account — its password lives in
  // the server's environment, so there's nothing to change here.
  const isLeadership = session.user.email === LEADERSHIP_LOGIN;

  return (
    <AppShell active="Change password" breadcrumb="Change password">
      <div className="px-5 md:px-7 py-7 max-w-lg">
        <h1 className="text-2xl font-semibold tracking-tight">Change password</h1>
        <p className="text-muted text-sm mt-1">
          Signed in as <span className="text-fg">{session.user.email}</span>.
        </p>

        <Card className="p-5 mt-5">
          {isLeadership ? (
            <p className="text-sm text-muted">
              You&apos;re signed in with the shared leadership login. Its
              password lives in the server&apos;s environment —{" "}
              <span className="text-fg">LEADERSHIP_PASSWORD</span> — and
              changing it means editing ecosystem config and redeploying.
            </p>
          ) : (
            <ChangePasswordForm />
          )}
        </Card>
      </div>
    </AppShell>
  );
}
