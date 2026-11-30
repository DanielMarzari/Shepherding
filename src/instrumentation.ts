/** Server-startup hook. Next.js calls register() once when the Node
 *  server comes up. Used to kick off the one-time Shepherd-team sync so
 *  a fresh deploy ends with real accounts in place without an admin
 *  having to click a button.
 *
 *  Idempotent — the sync only runs when there are no non-leadership
 *  users yet, so a routine pm2 restart on an org that's already seeded
 *  does nothing. Safe to run on every boot. */
export async function register() {
  // instrumentation.ts also loads on the Edge runtime; the sync uses
  // better-sqlite3 and bcryptjs, both Node-only.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { maybeInitialShepherdSync } = await import("./lib/users");
  // Fire-and-forget. A PCO blip at boot should not block the server
  // from accepting requests.
  maybeInitialShepherdSync().catch((e) => {
    console.error("[instrumentation] initial Shepherd-team sync failed:", e);
  });
}
