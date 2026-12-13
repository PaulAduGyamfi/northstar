import { z } from "zod";

// Udemy course progress and skill extraction (GRW-005, GRW-009): pure schemas, completion math,
// track key derivation, and deterministic rule-based skill extraction from course sections.

export const UDEMY_COURSE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,140}$/;
export const MAX_UDEMY_SECTIONS = 100;
export const MAX_UDEMY_LECTURES_PER_SECTION = 60;
export const MAX_SECTION_SKILLS = 8;

const CleanTitle = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((s) => !/[\p{Cc}\p{Cf}]/u.test(s), "no control characters");

export const UdemyLectureSnapshot = z.object({
  title: CleanTitle,
  completed: z.boolean(),
});
export type UdemyLectureSnapshot = z.infer<typeof UdemyLectureSnapshot>;

export const UdemySectionSnapshot = z.object({
  position: z
    .number()
    .int()
    .min(0)
    .max(MAX_UDEMY_SECTIONS - 1),
  title: CleanTitle,
  completedLectures: z.number().int().min(0).max(500),
  totalLectures: z.number().int().min(0).max(500),
  durationMinutes: z.number().int().min(0).max(60_000).nullable().optional(),
  lectures: z.array(UdemyLectureSnapshot).max(MAX_UDEMY_LECTURES_PER_SECTION).optional(),
});
export type UdemySectionSnapshot = z.infer<typeof UdemySectionSnapshot>;

export const UdemyCourseSnapshot = z.object({
  courseSlug: z.string().regex(UDEMY_COURSE_SLUG_RE),
  courseUrl: z
    .string()
    .url()
    .max(500)
    .refine((u) => {
      try {
        const parsed = new URL(u);
        return (
          parsed.protocol === "https:" &&
          (parsed.hostname === "www.udemy.com" || parsed.hostname === "udemy.com") &&
          parsed.pathname.startsWith("/course/")
        );
      } catch {
        return false;
      }
    }, "must be a Udemy course URL"),
  title: CleanTitle,
  completedLectures: z.number().int().min(0).max(5_000),
  totalLectures: z.number().int().min(0).max(5_000),
  watchedMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
  totalMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
  sections: z.array(UdemySectionSnapshot).max(MAX_UDEMY_SECTIONS),
});
export type UdemyCourseSnapshot = z.infer<typeof UdemyCourseSnapshot>;

// Derives a stable growth_track key (<= 40 chars, lowercase alphanumeric + hyphen) for a Udemy
// course slug, avoiding collisions with `usedKeys`.
export function courseTrackKey(slug: string, usedKeys: ReadonlySet<string> = new Set()): string {
  const clean = slug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const base = `udemy-${clean || "course"}`.slice(0, 40).replace(/-+$/, "") || "udemy-course";
  if (!usedKeys.has(base)) return base;
  for (let n = 2; n < 100; n++) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, 40 - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!usedKeys.has(candidate)) return candidate;
  }
  return base;
}

// Accurate 0..100 completion percentage from course lecture counts, falling back to summing
// sections if overall lecture totals weren't visible in the DOM.
export function udemyCompletion(snapshot: {
  completedLectures: number;
  totalLectures: number;
  sections: readonly Pick<UdemySectionSnapshot, "completedLectures" | "totalLectures">[];
}): { completedLectures: number; totalLectures: number; percent: number } {
  const sectionCompleted = snapshot.sections.reduce(
    (n, s) => n + Math.max(0, s.completedLectures),
    0,
  );
  const sectionTotal = snapshot.sections.reduce((n, s) => n + Math.max(0, s.totalLectures), 0);
  const totalLectures = Math.max(snapshot.totalLectures, sectionTotal);
  const completedLectures = Math.min(
    totalLectures,
    Math.max(snapshot.completedLectures, sectionCompleted),
  );
  const percent =
    totalLectures <= 0
      ? 0
      : Math.min(100, Math.max(0, Math.round((completedLectures / totalLectures) * 100)));
  return { completedLectures, totalLectures, percent };
}

export function isSectionCompleted(
  section: Pick<UdemySectionSnapshot, "completedLectures" | "totalLectures">,
): boolean {
  return section.totalLectures > 0 && section.completedLectures >= section.totalLectures;
}

export function normalizeSkillName(raw: string): string | null {
  const trimmed = raw
    .trim()
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ");
  if (trimmed.length < 2 || trimmed.length > 60) return null;
  if (!/[A-Za-z0-9]/.test(trimmed)) return null;
  return trimmed;
}

// Curated technical skill catalog for deterministic, zero-cost extraction from Udemy section and
// lecture titles. Every pattern uses word/token boundaries so short names ("Go", "R", "S3")
// never false-match inside unrelated words.
const SKILL_RULES: readonly { name: string; re: RegExp }[] = [
  // Cloud & AWS
  { name: "AWS", re: /\b(aws|amazon web services)\b/i },
  { name: "Amazon EC2", re: /\b(ec2|elastic compute cloud)\b/i },
  { name: "Amazon S3", re: /\b(amazon s3|aws s3|\bs3\b)\b/i },
  { name: "AWS IAM", re: /\b(iam|identity and access management)\b/i },
  { name: "Amazon VPC", re: /\b(vpc|virtual private cloud)\b/i },
  { name: "AWS Lambda", re: /\b(aws lambda|\blambda\b)\b/i },
  { name: "Amazon RDS", re: /\b(rds|aurora|relational database service)\b/i },
  { name: "Amazon DynamoDB", re: /\bdynamodb\b/i },
  { name: "AWS CloudFormation", re: /\bcloudformation\b/i },
  { name: "AWS CDK", re: /\b(aws cdk|\bcdk\b)\b/i },
  { name: "Amazon ECS", re: /\b(ecs|fargate|elastic container service)\b/i },
  { name: "Amazon EKS", re: /\b(eks|elastic kubernetes service)\b/i },
  { name: "Amazon CloudWatch", re: /\bcloudwatch\b/i },
  { name: "Amazon CloudFront", re: /\bcloudfront\b/i },
  { name: "Amazon Route 53", re: /\broute\s*53\b/i },
  { name: "Amazon SQS", re: /\b(sqs|simple queue service)\b/i },
  { name: "Amazon SNS", re: /\b(sns|simple notification service)\b/i },
  { name: "AWS Step Functions", re: /\bstep functions\b/i },
  { name: "Amazon API Gateway", re: /\bapi gateway\b/i },
  { name: "Amazon ElastiCache", re: /\belasticache\b/i },
  { name: "Amazon Kinesis", re: /\bkinesis\b/i },
  { name: "Amazon Redshift", re: /\bredshift\b/i },
  { name: "AWS KMS", re: /\b(kms|key management service)\b/i },
  { name: "Elastic Load Balancing", re: /\b(elb|alb|nlb|elastic load balanc\w*)\b/i },
  { name: "Auto Scaling", re: /\bauto\s*scaling\b/i },
  { name: "Amazon EFS", re: /\b(efs|elastic file system)\b/i },
  { name: "Amazon EBS", re: /\b(ebs|elastic block store)\b/i },
  { name: "AWS CloudTrail", re: /\bcloudtrail\b/i },
  { name: "AWS Organizations", re: /\baws organizations\b/i },
  { name: "Amazon Cognito", re: /\bcognito\b/i },
  { name: "Amazon EventBridge", re: /\beventbridge\b/i },
  { name: "Amazon Bedrock", re: /\bbedrock\b/i },
  { name: "Amazon SageMaker", re: /\bsagemaker\b/i },
  { name: "Google Cloud (GCP)", re: /\b(gcp|google cloud)\b/i },
  { name: "Microsoft Azure", re: /\bazure\b/i },
  // DevOps, Containers & Infra
  { name: "Docker", re: /\b(docker|dockerfile|docker compose)\b/i },
  { name: "Kubernetes", re: /\b(kubernetes|k8s|kubectl|helm)\b/i },
  { name: "Terraform", re: /\bterraform\b/i },
  { name: "Ansible", re: /\bansible\b/i },
  { name: "CI/CD", re: /\b(ci\/cd|continuous integration|continuous deployment)\b/i },
  { name: "GitHub Actions", re: /\bgithub actions\b/i },
  { name: "Jenkins", re: /\bjenkins\b/i },
  { name: "Linux", re: /\b(linux|bash|shell scripting)\b/i },
  { name: "Networking", re: /\b(tcp\/ip|dns|http\/2|subnets?|cidr|vpn|direct connect)\b/i },
  { name: "Observability", re: /\b(prometheus|grafana|opentelemetry|datadog|observability)\b/i },
  { name: "Serverless Architecture", re: /\bserverless\b/i },
  { name: "Microservices", re: /\bmicroservices?\b/i },
  { name: "Disaster Recovery", re: /\b(disaster recovery|high availability|failover|multi-az)\b/i },
  // Languages
  { name: "TypeScript", re: /\btypescript\b/i },
  { name: "JavaScript", re: /\bjavascript\b/i },
  { name: "Python", re: /\bpython\b/i },
  {
    name: "Go",
    re: /\b(golang|go programming|\bgo\b(?=\s+(?:basics|concurrency|channels|goroutines|modules|web|api|microservices)))\b/i,
  },
  { name: "Rust", re: /\brust\b/i },
  { name: "Java", re: /\bjava\b(?!script)/i },
  { name: "C#", re: /(?:^|[\s(/,])c#(?=$|[\s)/,.;:])/i },
  { name: "C++", re: /(?:^|[\s(/,])c\+\+(?=$|[\s)/,.;:])/i },
  { name: "SQL", re: /\bsql\b/i },
  // Web & Backend
  { name: "React", re: /\b(react|react\.js|reactjs)\b/i },
  { name: "Next.js", re: /\bnext\.?js\b/i },
  { name: "Node.js", re: /\bnode\.?js\b/i },
  { name: "Express.js", re: /\bexpress\.?js\b/i },
  { name: "FastAPI", re: /\bfastapi\b/i },
  { name: "Django", re: /\bdjango\b/i },
  { name: "Spring Boot", re: /\bspring boot\b/i },
  { name: "GraphQL", re: /\bgraphql\b/i },
  { name: "REST APIs", re: /\b(rest api|restful|openapi)\b/i },
  { name: "gRPC", re: /\bgrpc\b/i },
  { name: "WebSockets", re: /\bwebsockets?\b/i },
  { name: "HTML & CSS", re: /\b(html5?|css3?|tailwind|flexbox|css grid)\b/i },
  // Data & Messaging
  { name: "PostgreSQL", re: /\b(postgresql|postgres)\b/i },
  { name: "MySQL", re: /\bmysql\b/i },
  { name: "MongoDB", re: /\bmongodb\b/i },
  { name: "Redis", re: /\bredis\b/i },
  { name: "Apache Kafka", re: /\bkafka\b/i },
  { name: "Elasticsearch", re: /\b(elasticsearch|opensearch)\b/i },
  { name: "Apache Spark", re: /\b(apache spark|pyspark)\b/i },
  { name: "dbt", re: /\bdbt\b/i },
  { name: "Snowflake", re: /\bsnowflake\b/i },
  // AI & ML
  { name: "Machine Learning", re: /\b(machine learning|supervised learning|scikit-learn)\b/i },
  { name: "Deep Learning", re: /\b(deep learning|neural networks?|transformers?)\b/i },
  { name: "PyTorch", re: /\bpytorch\b/i },
  { name: "TensorFlow", re: /\btensorflow\b/i },
  { name: "LLMs", re: /\b(llms?|large language models?|claude|openai|anthropic)\b/i },
  { name: "RAG", re: /\b(rag|retrieval[- ]augmented generation|vector database|embeddings?)\b/i },
  { name: "Prompt Engineering", re: /\bprompt engineering\b/i },
  { name: "AI Agents", re: /\b(ai agents?|agentic|tool use|mcp|model context protocol)\b/i },
  { name: "LangChain", re: /\b(langchain|langgraph)\b/i },
  // Security & Architecture
  {
    name: "Cloud Security",
    re: /\b(encryption|tls|ssl|oauth|oidc|jwt|zero trust|waf|shield|guardduty|security hub)\b/i,
  },
  {
    name: "System Design",
    re: /\b(system design|distributed systems?|caching|sharding|rate limiting|event[- ]driven)\b/i,
  },
  {
    name: "Testing",
    re: /\b(unit testing|integration testing|playwright|cypress|vitest|jest|pytest|tdd)\b/i,
  },
  {
    name: "Git",
    re: /\b(git workflow|git branching|\bgit\b(?=\s+(?:basics|commands|rebase|merge)))\b/i,
  },
];

// Deterministic skill extraction from a completed section (and its lecture titles).
export function extractSkillsFromSection(input: {
  courseTitle?: string;
  sectionTitle: string;
  lectureTitles?: readonly string[];
}): string[] {
  const corpus = [input.sectionTitle, ...(input.lectureTitles ?? [])].join("\n");
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    const lower = name.toLowerCase();
    if (seen.has(lower) || found.length >= MAX_SECTION_SKILLS) return;
    seen.add(lower);
    found.push(name);
  };
  for (const rule of SKILL_RULES) {
    if (rule.re.test(corpus)) add(rule.name);
  }
  // If the section mentions AWS services and the course is an AWS course, also tag AWS.
  if (
    input.courseTitle &&
    /\baws\b/i.test(input.courseTitle) &&
    found.some((s) => /aws|amazon/i.test(s))
  ) {
    add("AWS");
  }
  return found;
}
