import { roles } from "./roles";
// The normal app can ask a logo service for unknown companies. The demo only uses local icons.
export function CompanyMark({ name, size = "md" }) {
  const job = roles.find((j) => j.company === name);
  return (
    <span className="monogram monogram-logo" data-size={size} aria-hidden="true">
      {job ? <img className="monogram-img" src={job.logo} alt="" /> : name[0]}
    </span>
  );
}
export const monogramLetter = (name) => name[0];
