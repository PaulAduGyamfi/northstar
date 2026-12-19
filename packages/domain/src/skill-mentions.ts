// Only names in this vocabulary can leave unstructured text. A mention is useful
// for finding evidence, never a proficiency level or permission to make a claim.
// Aliases name the same technology. No inferences from adjacent skills.
const names = [
  "TypeScript",
  "JavaScript",
  "Python",
  "Rust",
  "Java",
  "C++",
  "C#",
  "F#",
  "PHP",
  "Ruby",
  "Swift",
  "Kotlin",
  "Scala",
  "Dart",
  "Elixir",
  "Haskell",
  "Objective-C",
  "Bash",
  "PowerShell",
  "SQL",
  "HTML",
  "CSS",
  "Sass",
  "GraphQL",
  "gRPC",
  "WebSockets",
  "React Native",
  "Angular",
  "Svelte",
  "Flutter",
  "Redux",
  "Webpack",
  "Vite",
  "Django",
  "Flask",
  "FastAPI",
  "Spring Boot",
  "Spring Framework",
  "Laravel",
  "Ruby on Rails",
  "ASP.NET Core",
  "ASP.NET",
  ".NET",
  "Blazor",
  "MySQL",
  "SQLite",
  "Redis",
  "MongoDB",
  "DynamoDB",
  "Elasticsearch",
  "BigQuery",
  "Snowflake",
  "Cassandra",
  "RabbitMQ",
  "Docker",
  "Terraform",
  "Ansible",
  "Helm charts",
  "Jenkins",
  "GitHub Actions",
  "GitLab CI",
  "CI/CD",
  "Linux",
  "Git",
  "Prometheus",
  "Grafana",
  "Datadog",
  "OpenTelemetry",
  "AWS Lambda",
  "Amazon S3",
  "Amazon EC2",
  "Amazon RDS",
  "Amazon EKS",
  "Azure DevOps",
  "Firebase",
  "Supabase",
  "Playwright",
  "Cypress",
  "Jest",
  "JUnit",
  "pytest",
  "Vitest",
  "Selenium",
  "Postman",
  "Apache Spark",
  "PySpark",
  "PyTorch",
  "TensorFlow",
  "scikit-learn",
  "pandas",
  "NumPy",
  "LangChain",
  "LangGraph",
  "machine learning",
  "deep learning",
  "data analysis",
  "data engineering",
  "system design",
  "distributed systems",
  "microservices",
  "prompt engineering",
  "computer vision",
  "technical writing",
  "project management",
  "product management",
  "user research",
  "data visualization",
  "stakeholder management",
  "public speaking",
  "mentoring",
  "financial modeling",
  "financial analysis",
  "budgeting",
  "forecasting",
  "risk management",
  "process improvement",
  "customer support",
  "customer success",
  "conflict resolution",
  "contract negotiation",
  "quality assurance",
  "product strategy",
  "A/B testing",
  "wireframing",
  "prototyping",
  "usability testing",
  "graphic design",
  "content strategy",
  "copywriting",
  "email marketing",
  "Google Analytics",
  "HubSpot",
  "PowerPoint",
  "Google Sheets",
  "SharePoint",
  "ServiceNow",
  "QuickBooks",
  "Maven",
  "Gradle",
  "Grafana Loki",
  "Erlang",
  "Julia",
  "Lua",
  "incident response",
  "code review",
  "unit testing",
  "integration testing",
  "Scrum",
  "Figma",
  "Jira",
  "Tableau",
  "Power BI",
  "Excel",
  "Salesforce",
  "OAuth",
  "OpenAPI",
];
const aliases = new Map<string, string>();
for (const name of names) aliases.set(name.toLowerCase(), name);
for (const [name, variants] of Object.entries({
  PostgreSQL: ["Postgres"],
  Kubernetes: ["K8s"],
  "Node.js": ["NodeJS"],
  "Next.js": ["NextJS"],
  "Express.js": ["ExpressJS"],
  NestJS: ["Nest.js"],
  "Vue.js": ["VueJS", "Vue"],
  React: ["React.js", "ReactJS"],
  Go: ["Golang"],
  "Tailwind CSS": ["TailwindCSS"],
  AWS: ["Amazon Web Services"],
  Azure: ["Microsoft Azure"],
  "Google Cloud": ["Google Cloud Platform", "GCP"],
  "Apache Kafka": ["Kafka"],

  "REST APIs": ["REST API", "RESTful APIs", "RESTful API"],
  NLP: ["natural language processing"],
  RAG: ["retrieval-augmented generation"],
  LLMs: ["large language models", "LLM"],
  "UX design": ["user experience design"],
})) {
  for (const variant of [name, ...variants]) aliases.set(variant.toLowerCase(), name);
}

export const knownSkillNames = Object.freeze([...new Set(aliases.values())]);

export function skillName(name: string): string {
  const clean = name.trim().replace(/\s+/g, " ");
  return aliases.get(clean.toLowerCase()) ?? clean;
}

const words = [...aliases.keys()]
  .sort((a, b) => b.length - a.length)
  .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "[ \\t]+"));
const mention = new RegExp(
  `(?<![\\p{L}\\p{N}_+#])(?:${words.join("|")})(?![\\p{L}\\p{N}_+#])`,
  "giu",
);
const negative =
  /\b(?:no|never|without|not|lack(?:ing)?|unfamiliar|want to learn|interested in|planning to learn)\b[^.!?;\n]{0,55}$/i;

// Preserve the exact spelling for a source's provenance check. Drop links and
// addresses, including their paths, before looking for whole names.
export function skillMentions(text: string): { name: string; literal: string }[] {
  const clean = text.replace(/\S+/g, (token) => {
    if (/@|:\/\/|\bwww\./i.test(token)) return " ";
    if (
      /\b[\w-]+\.(?:com|org|io|dev|net|edu|app)\b/i.test(token) &&
      !/^asp\.net[.,;:]?$/i.test(token)
    )
      return " ";
    return token;
  });
  const found = new Map<string, string>();
  for (const m of clean.matchAll(mention)) {
    const literal = m[0];
    const name = skillName(literal);
    if (found.has(name)) continue;
    const before = clean.slice(Math.max(0, m.index - 80), m.index);
    if (negative.test(before)) continue;
    if (
      name === "Go" &&
      /^go$/i.test(literal) &&
      (literal !== "Go" ||
        /^\s+(?:to|out|for|through|back|live|ahead|beyond|from|into)\b/i.test(
          clean.slice(m.index + 2, m.index + 19),
        ))
    )
      continue;
    if ((name === "React" || name === "Excel") && literal === name.toLowerCase()) continue;
    found.set(name, literal);
  }
  return Array.from(found, ([name, literal]) => ({ name, literal }));
}

export const detectSkills = (text: string): string[] => skillMentions(text).map((m) => m.name);
