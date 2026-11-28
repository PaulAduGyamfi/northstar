import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { webConfig } from "../../../src/config";
import { ContactBody } from "../../../src/contact-settings";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { ContactForm } from "./contact-form";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// "Your contact details" on Settings (NS-298 slice 1, APPLY-001): the name, email and phone that
// go into each application form, saved through the same checks as `profile contact set`.
// Signed out redirects to sign-in.
export default async function ContactSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [contact, health] = await Promise.all([
    readApi(deps, "/settings/contact", ContactBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (contact.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/contact" health={dotStatus(health)}>
      <div className="card">
        <h1>Your contact details</h1>
        {contact.kind === "unreachable" ? (
          // The API is down: say so and show nothing else (web.md).
          <p className="muted">Northstar isn't answering right now. Try again in a moment.</p>
        ) : contact.kind !== "ok" ? (
          <p className="muted">Your contact details can't be read right now.</p>
        ) : (
          <>
            <p className="muted">
              These go into every application form. They stay in Northstar and go only into the
              applications it prepares for you.
            </p>
            <ContactForm contact={contact.body.contact} />
          </>
        )}
      </div>
    </AppShell>
  );
}
