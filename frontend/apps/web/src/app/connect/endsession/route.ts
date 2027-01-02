import { server } from "@/server/bff";

/** Same-origin relay of an app's sign-out request to the cell (CR-214 A5; see server/bff.ts allowlist).
 * The cell ends the sign-in the ID token names, clears our cookie, and redirects. */
async function handle(req: Request) {
  return server().bff.passthrough(req, "/connect/endsession");
}

export const dynamic = "force-dynamic";
export { handle as GET };
