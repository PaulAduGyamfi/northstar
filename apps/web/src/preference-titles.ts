import occupations from "./occupation-titles.json";
import { indexCatalog, TITLE_SUGGESTIONS } from "./preference-suggestions";

// Keep common specialties and the terms people actually type near the top.
// O*NET covers the long tail across all 23 major occupation groups.
const specialties = [
  ["Nurse Practitioner", "NP advanced practice nursing"],
  ["Licensed Practical Nurse", "LPN LVN vocational nursing"],
  ["ICU Nurse", "critical care intensive care nursing"],
  ["Emergency Room Nurse", "ER ED emergency department nursing"],
  ["Pediatric Nurse", "pediatrics nursing"],
  ["Neonatal Nurse", "NICU nursing"],
  ["Travel Nurse", "travel nursing"],
  ["Labor and Delivery Nurse", "L&D nursing"],
  ["Oncology Nurse", "oncology nursing"],
  ["Certified Registered Nurse Anesthetist", "CRNA"],
  ["Certified Nursing Assistant", "CNA"],
  ["Physician Assistant", "PA"],
  ["Speech-Language Pathologist", "SLP speech therapist"],
  ["Occupational Therapist", "OT"],
  ["Radiologic Technologist", "radiology x-ray technician"],
  ["Paramedic", "EMS"],
] as const;

export const titles = indexCatalog([
  ...TITLE_SUGGESTIONS.map(({ item }) => item),
  ...specialties.map(([value, aliases]) => ({ value, aliases, detail: "Healthcare" })),
  ...Object.entries(occupations).flatMap(([detail, values]) =>
    values.map((value) => ({ value, detail })),
  ),
]);
