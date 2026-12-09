import { createGmailClient, GmailAccess } from "@northstar/inbox";

// A real Google refusal for tests (NS-357): the Gmail reader's own error for a 404, marked by the
// shared GET, from a fake fetch. No network.
export async function googleRefusal(status = 404): Promise<unknown> {
  const client = createGmailClient({
    access: new GmailAccess("ya29.test-access-token"),
    fetch: (async () => new Response("{}", { status })) as typeof fetch,
    sleep: async () => {},
    random: () => 0,
  });
  return client.profileAddress().then(
    () => null,
    (e: unknown) => e,
  );
}
