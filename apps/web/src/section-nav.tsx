import Link from "next/link";
import styles from "./section-nav.module.css";

const inbox = [
  { href: "/inbox", label: "Messages" },
  { href: "/interviews", label: "Interviews" },
] as const;
const career = [
  { href: "/career-dna", label: "Career DNA" },
  { href: "/grow", label: "Growth plan" },
] as const;
type SectionPage = (typeof inbox | typeof career)[number]["href"];

// Each destination keeps its own URL and can load even if its sibling's data is unavailable.
export function SectionNav({ current }: { current: SectionPage }) {
  const mail = inbox.some(({ href }) => href === current);
  return (
    <nav aria-label={mail ? "Inbox" : "Career development"} className={styles.links}>
      {(mail ? inbox : career).map(({ href, label }) => (
        <Link key={href} href={href} aria-current={current === href ? "page" : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
