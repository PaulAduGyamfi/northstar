import { type Support, skillKey } from "./weight.js";
export const competencyVersion = 1;
// Apply the same transferable competencies to each family. No family inference
// from names, institution or course history.
export const families = {
  healthcare: [
    "Patient assessment",
    "Wound care",
    "Clinical documentation",
    "Patient safety",
    "Care planning",
    "Public health",
  ],
  finance: [
    "Financial analysis",
    "Forecasting",
    "Financial modeling",
    "Accounting",
    "Auditing",
    "Tax preparation",
    "Risk management",
  ],
  education: [
    "Lesson planning",
    "Curriculum design",
    "Student assessment",
    "Classroom management",
    "Instructional design",
  ],
  operations: [
    "Supply chain",
    "Inventory management",
    "Process improvement",
    "Quality assurance",
    "Procurement",
    "Project management",
  ],
  sales: ["Negotiation", "Salesforce", "Account management", "Lead generation", "Customer success"],
  design: [
    "Figma",
    "User research",
    "Prototyping",
    "Graphic design",
    "Accessibility",
    "Visual design",
  ],
  research: [
    "Experimental design",
    "Literature review",
    "Statistical analysis",
    "Data collection",
    "Research methods",
  ],
  legal: ["Legal research", "Contract review", "Compliance", "Litigation", "Legal writing"],
  technology: [
    "SQL",
    "Python",
    "JavaScript",
    "TypeScript",
    "AWS",
    "Azure",
    "Java",
    "React",
    "Machine learning",
    "Cybersecurity",
    "Data analysis",
    "Cloud computing",
    "Kubernetes",
    "Git",
  ],
  shared: [
    "Communication",
    "Leadership",
    "Problem solving",
    "Teamwork",
    "Public speaking",
    "Excel",
    "Power BI",
    "Tableau",
    "Data visualization",
    "Technical writing",
    "Budgeting",
    "Strategic planning",
  ],
} as const;
export type Family = keyof typeof families;
export function skillsIn(text: string): string[] {
  const normalized = " " + skillKey(text).replace(/[^\p{L}\p{N}+#]+/gu, " ") + " ";
  return [...new Set(Object.values(families).flat())]
    .filter((s) => normalized.includes(" " + skillKey(s) + " "))
    .slice(0, 40);
}
export function familyCoverage(family: Family, proof: readonly Support[]) {
  const byName = new Map(proof.map((p) => [skillKey(p.skill), p]));
  const terms = family === "shared" ? families.shared : [...families[family], ...families.shared];
  return terms.map((skill) => ({ skill, support: byName.get(skillKey(skill)) ?? null }));
}
