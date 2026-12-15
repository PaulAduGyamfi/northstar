// Small offline hints, not a list of supported careers or verified geographic boundaries.
// Values stay literal: never turn one city choice into separate city/state/country matches.
export type PreferenceSuggestion = { value: string; detail: string };
const roles = (detail: string, values: string[]): PreferenceSuggestion[] =>
  values.map((value) => ({ value, detail }));
export const TITLE_SUGGESTIONS: PreferenceSuggestion[] = [
  ...roles("Healthcare", [
    "Registered Nurse",
    "Physician",
    "Medical Assistant",
    "Pharmacist",
    "Physical Therapist",
    "Social Worker",
    "Dental Hygienist",
  ]),
  ...roles("Education", [
    "Teacher",
    "School Counselor",
    "Instructional Designer",
    "Librarian",
    "Academic Advisor",
  ]),
  ...roles("Finance and business", [
    "Accountant",
    "Financial Analyst",
    "Auditor",
    "Bookkeeper",
    "Business Analyst",
    "Insurance Underwriter",
  ]),
  ...roles("Operations and people", [
    "Operations Manager",
    "Project Manager",
    "Human Resources Manager",
    "Recruiter",
    "Administrative Assistant",
    "Supply Chain Analyst",
    "Logistics Coordinator",
  ]),
  ...roles("Sales and service", [
    "Sales Representative",
    "Account Manager",
    "Customer Service Representative",
    "Retail Manager",
    "Customer Success Manager",
  ]),
  ...roles("Creative and marketing", [
    "Graphic Designer",
    "Marketing Manager",
    "Copywriter",
    "Editor",
    "Photographer",
    "Interior Designer",
  ]),
  ...roles("Legal and public service", [
    "Paralegal",
    "Attorney",
    "Policy Analyst",
    "Urban Planner",
    "Firefighter",
  ]),
  ...roles("Hospitality and food", [
    "Chef",
    "Restaurant Manager",
    "Hotel Manager",
    "Event Planner",
    "Travel Consultant",
  ]),
  ...roles("Trades and manufacturing", [
    "Electrician",
    "Plumber",
    "Carpenter",
    "Welder",
    "HVAC Technician",
    "Machinist",
    "Quality Inspector",
    "Construction Manager",
  ]),
  ...roles("Science and environment", [
    "Research Scientist",
    "Lab Technician",
    "Environmental Scientist",
    "Agronomist",
    "Veterinarian",
  ]),
  ...roles("Technology and engineering", [
    "Software Engineer",
    "Data Analyst",
    "IT Support Specialist",
    "Civil Engineer",
    "Mechanical Engineer",
    "Electrical Engineer",
    "Product Manager",
    "UX Designer",
  ]),
];
export const LOCATION_SUGGESTIONS: PreferenceSuggestion[] = [
  { value: "New York, NY", detail: "City · United States" },
  { value: "Austin, TX", detail: "City · United States" },
  { value: "San Francisco, CA", detail: "City · United States" },
  { value: "Chicago, IL", detail: "City · United States" },
  { value: "Portland, OR", detail: "City · United States" },
  { value: "Portland, ME", detail: "City · United States" },
  { value: "London, UK", detail: "City · United Kingdom" },
  { value: "London, Ontario", detail: "City · Canada" },
  { value: "Toronto, Ontario", detail: "City · Canada" },
  { value: "Berlin, Germany", detail: "City · Germany" },
  { value: "Accra, Ghana", detail: "City · Ghana" },
  { value: "Lagos, Nigeria", detail: "City · Nigeria" },
  { value: "Mumbai, India", detail: "City · India" },
  { value: "Sydney, NSW", detail: "City · Australia" },
  ...roles("Region", ["California", "Ontario", "Scotland"]),
  ...roles("Country", [
    "United States",
    "Canada",
    "United Kingdom",
    "Germany",
    "Ghana",
    "Nigeria",
    "India",
    "Australia",
  ]),
];
export const preferenceKey = (value: string): string =>
  value.trim().replace(/\s+/gu, " ").toLowerCase();
export const preferenceItems = (value: string): string[] =>
  value.split("\n").filter((item) => item.trim() !== "");
export function preferenceProblem(value: string, selected: readonly string[]): string | null {
  if (!value.trim()) return "Type a choice first.";
  if (
    value.trim() === "-" ||
    [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
    value.trim().length > 100
  )
    return "Use up to 100 characters on one line.";
  if (
    selected.length >= 50 &&
    !selected.some((item) => preferenceKey(item) === preferenceKey(value))
  )
    return "You can add up to 50 choices.";
  return null;
}
export function addPreference(selected: readonly string[], value: string): string[] {
  return selected.some((item) => preferenceKey(item) === preferenceKey(value))
    ? [...selected]
    : [...selected, value.trim()];
}
export function preferenceSuggestions(
  catalog: readonly PreferenceSuggestion[],
  query: string,
  selected: readonly string[],
): PreferenceSuggestion[] {
  const words = preferenceKey(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  const keys = new Set(selected.map(preferenceKey));
  const rank = (item: PreferenceSuggestion): number => {
    const title = preferenceKey(item.value);
    return title === preferenceKey(query)
      ? 3
      : title.startsWith(preferenceKey(query))
        ? 2
        : words.every((word) => title.includes(word))
          ? 1
          : 0;
  };
  return catalog
    .filter(
      (item) =>
        !keys.has(preferenceKey(item.value)) &&
        words.every((word) => preferenceKey(`${item.value} ${item.detail}`).includes(word)),
    )
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, 7);
}
