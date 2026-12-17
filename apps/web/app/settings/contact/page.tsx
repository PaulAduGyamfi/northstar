import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AddressBody } from "../../../src/address-settings";
import { AppShell } from "../../../src/app-shell";
import { CantReach, Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { ContactBody } from "../../../src/contact-settings";
import { Icon } from "../../../src/icons";
import { PLAIN_EMAIL_WORDS, PlainEmailBody } from "../../../src/plain-email";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import styles from "../profile-settings.module.css";
import { AddressForm } from "./address-form";
import { ContactForm } from "./contact-form";
import { PlainEmailSwitch } from "./plain-email-switch";

// Asked for on every request: it needs Paul's session, and a save must show at once.
export const dynamic = "force-dynamic";

// "Your contact details" on Settings (NS-298 slice 1, APPLY-001): the name, email and phone that
// go into each application form, saved through the same checks as `profile contact set`.
// Signed out redirects to sign-in.
export default async function ContactSettingsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [contact, plainEmail, address, health] = await Promise.all([
    readApi(deps, "/settings/contact", ContactBody),
    readApi(deps, "/settings/plain-email", PlainEmailBody),
    readApi(deps, "/settings/address", AddressBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (contact.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/settings/contact" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="user" />
            </span>
            <h1>Your contact details</h1>
          </div>
          {contact.kind === "unreachable" ? (
            // The API is down: say so and show nothing else (web.md).
            <CantReach />
          ) : contact.kind !== "ok" ? (
            <Unreadable what="Your contact details" />
          ) : (
            <p className="muted">
              These go into every application form. They stay in Northstar and go only into the
              applications it prepares for you.
            </p>
          )}
        </div>
        {contact.kind !== "ok" ? null : (
          <div className={`card ${styles.panel} ${styles.contact}`}>
            <ContactForm contact={contact.body.contact} suggestion={contact.body.suggestion} />
          </div>
        )}
        {contact.kind !== "ok" ? null : (
          // NS-479: whether forms get the saved email as it is or tagged per application. Read
          // apart, so a failed read here leaves the details above usable.
          <div className={`card ${styles.panel} ${styles.contact}`} id="plain-email">
            <h2>{PLAIN_EMAIL_WORDS.title}</h2>
            {plainEmail.kind === "ok" ? (
              <PlainEmailSwitch on={plainEmail.body.on} />
            ) : (
              <Unreadable what={PLAIN_EMAIL_WORDS.title} />
            )}
          </div>
        )}
        {contact.kind !== "ok" ? null : (
          // NS-391: some job sites' forms ask for a postal address. Kept apart from the contact
          // details, so a failed read here leaves the form above usable.
          <div className={`card ${styles.panel} ${styles.contact}`} id="address">
            <h2>Your postal address</h2>
            {address.kind === "ok" ? (
              <>
                <p className="muted">
                  Some job sites ask for your address. Northstar will fill it in only where a form
                  asks.
                </p>
                <AddressForm address={address.body.address} />
              </>
            ) : (
              <Unreadable what="Your postal address" />
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
