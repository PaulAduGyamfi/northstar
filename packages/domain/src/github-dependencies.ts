import { skillName } from "./skill-mentions.js";

// GitHub evidence (NS-448). Only these reviewed package-to-skill mappings
// can leave the detector. A package in another ecosystem may be unrelated.
function packages(names: Record<string, string>) {
  const table = new Map<string, string>();
  for (const [skill, aliases] of Object.entries(names)) {
    for (const alias of aliases.split(" ")) table.set(alias, skillName(skill));
  }
  return table;
}
const npm = packages({
  React: "react react-dom",
  "React Native": "react-native",
  "Next.js": "next",
  "Vue.js": "vue",
  Nuxt: "nuxt",
  Angular: "@angular/core",
  Svelte: "svelte @sveltejs/kit",
  "Tailwind CSS": "tailwindcss @tailwindcss/postcss @tailwindcss/vite",
  Redux: "redux react-redux @reduxjs/toolkit",
  TypeScript: "typescript",
  Vite: "vite",
  Webpack: "webpack",
  "Express.js": "express",
  NestJS: "@nestjs/core @nestjs/common",
  Fastify: "fastify",
  GraphQL: "graphql @apollo/client @apollo/server",
  gRPC: "@grpc/grpc-js",
  "Drizzle ORM": "drizzle-orm drizzle-kit",
  Prisma: "prisma @prisma/client",
  TypeORM: "typeorm",
  PostgreSQL: "pg postgres",
  MySQL: "mysql mysql2",
  SQLite: "sqlite3 better-sqlite3",
  MongoDB: "mongodb mongoose",
  Redis: "redis ioredis",
  Supabase: "@supabase/supabase-js @supabase/ssr",
  Firebase: "firebase firebase-admin",
  AWS: "aws-sdk aws-cdk-lib @aws-sdk/client-s3 @aws-sdk/client-dynamodb @aws-sdk/lib-dynamodb @aws-sdk/client-lambda @aws-sdk/client-sqs @aws-sdk/client-sns @aws-sdk/client-cloudwatch",
  "Google Cloud": "@google-cloud/storage @google-cloud/pubsub",
  Azure: "@azure/identity @azure/storage-blob",
  Temporal:
    "@temporalio/client @temporalio/workflow @temporalio/worker @temporalio/activity @temporalio/common @temporalio/testing",
  OpenTelemetry: "@opentelemetry/api @opentelemetry/sdk-node",
  "Apache Kafka": "kafkajs",
  Playwright: "playwright playwright-core @playwright/test",
  Vitest: "vitest",
  Jest: "jest @jest/globals",
  Cypress: "cypress",
  Zod: "zod",
  LangChain: "langchain @langchain/core",
  LangGraph: "@langchain/langgraph",
});
const python = packages({
  Django: "django djangorestframework",
  Flask: "flask",
  FastAPI: "fastapi",
  Pydantic: "pydantic",
  SQLAlchemy: "sqlalchemy",
  PostgreSQL: "psycopg psycopg2 psycopg2-binary asyncpg",
  MySQL: "pymysql mysqlclient",
  MongoDB: "pymongo motor",
  Redis: "redis",
  AWS: "boto3 botocore",
  "Google Cloud": "google-cloud-storage",
  BigQuery: "google-cloud-bigquery",
  Temporal: "temporalio",
  OpenTelemetry: "opentelemetry-api opentelemetry-sdk",
  PyTorch: "torch torchvision",
  TensorFlow: "tensorflow",
  pandas: "pandas",
  NumPy: "numpy",
  "scikit-learn": "scikit-learn",
  PySpark: "pyspark",
  LangChain: "langchain langchain-core",
  LangGraph: "langgraph",
  pytest: "pytest",
  Playwright: "playwright",
  Selenium: "selenium",
});
const go = packages({
  Gin: "github.com/gin-gonic/gin",
  GORM: "gorm.io/gorm",
  PostgreSQL: "github.com/lib/pq github.com/jackc/pgx gorm.io/driver/postgres",
  MySQL: "github.com/go-sql-driver/mysql",
  Redis: "github.com/redis/go-redis github.com/go-redis/redis",
  MongoDB: "go.mongodb.org/mongo-driver",
  AWS: "github.com/aws/aws-sdk-go github.com/aws/aws-sdk-go-v2",
  Temporal: "go.temporal.io/sdk",
  gRPC: "google.golang.org/grpc",
  Kubernetes: "k8s.io/client-go",
  OpenTelemetry: "go.opentelemetry.io/otel",
});
const rust = packages({
  Tokio: "tokio",
  Axum: "axum",
  "Actix Web": "actix-web",
  Serde: "serde serde-json",
  SQLx: "sqlx",
  PostgreSQL: "postgres tokio-postgres",
  SQLite: "rusqlite",
  MongoDB: "mongodb",
  Redis: "redis",
  AWS: "aws-config aws-sdk-s3 aws-sdk-dynamodb",
});
const gems = packages({
  "Ruby on Rails": "rails",
  PostgreSQL: "pg",
  Redis: "redis",
  SQLite: "sqlite3",
  MySQL: "mysql2",
  AWS: "aws-sdk-s3 aws-sdk-core",
});
const composer = packages({
  Laravel: "laravel/framework",
  Symfony: "symfony/framework-bundle",
  AWS: "aws/aws-sdk-php",
});
const jvm = packages({
  "Spring Boot": "org.springframework.boot",
  "Spring Framework": "org.springframework",
  JUnit: "org.junit",
  AWS: "software.amazon.awssdk com.amazonaws",
  "Apache Kafka": "org.apache.kafka",
  Temporal: "io.temporal",
  "Apache Spark": "org.apache.spark",
  OpenTelemetry: "io.opentelemetry",
  gRPC: "io.grpc",
});
export const packageSkillNames: readonly string[] = [
  ...new Set([npm, python, go, rust, gems, composer, jvm].flatMap((table) => [...table.values()])),
].sort();

const requirements =
  /(?:^|\/)requirements(?:[-_./](?:dev|development|test|base|prod|production|docs))?\.(?:txt|in)$/;
export function manifestFile(path: string): boolean {
  return (
    /(?:^|\/)(?:package\.json|composer\.json|pyproject\.toml|Pipfile|go\.mod|Cargo\.toml|Gemfile)$/.test(
      path,
    ) || requirements.test(path)
  );
}

type Match = (name: string | undefined) => void;
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonDependencies(file: string, text: string, add: Match) {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  if (!object(data)) return;
  const php = file === "composer.json";
  for (const key of php
    ? ["require", "require-dev"]
    : ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const deps = data[key];
    if (!object(deps)) continue;
    for (const [pkg, version] of Object.entries(deps)) {
      if (typeof version !== "string" || !version.trim()) continue;
      // A local workspace or renamed package need not be its public namesake.
      if (/^(?:file:|link:|workspace:|portal:|npm:|git|https?:|[./])/.test(version.trim()))
        continue;
      add((php ? composer : npm).get(pkg));
    }
  }
}

function requirement(value: string) {
  const name = /^([\w.-]+)(?:\[[\w., -]+\])?(?:\s*[<>=!~][^;#]*)?(?:\s*;.*)?$/.exec(
    value.trim(),
  )?.[1];
  return name && python.get(name.toLowerCase().replace(/[._-]+/g, "-"));
}

// Only conventional dependency tables and PEP 621 arrays. In particular,
// quoted words in descriptions, classifiers and tool settings are not packages.
function tomlDependencies(file: string, text: string, add: Match) {
  let section = "";
  let inArray = false;
  let quote = "";
  const cargo = file === "Cargo.toml";
  for (const raw of text.split("\n")) {
    const line = raw.split("#", 1)[0]?.trim();
    if (!line) continue;
    if (quote) {
      if (line.includes(quote)) quote = "";
      continue;
    }
    const multiline = /(?:^|=\s*)("{3}|'{3})/.exec(line)?.[1];
    if (multiline) {
      if (line.indexOf(multiline) === line.lastIndexOf(multiline)) quote = multiline;
      continue;
    }
    const header = /^\[([^\]]+)\]$/.exec(line)?.[1];
    if (header) {
      section = header;
      inArray = false;
      continue;
    }
    const pair = /^["']?([\w.-]+)["']?\s*=\s*(.+)$/.exec(line);
    const key = pair?.[1] ?? "",
      value = pair?.[2] ?? "";
    const pep621 =
      (section === "project" && key === "dependencies") ||
      section === "project.optional-dependencies" ||
      section === "dependency-groups";
    if (file === "pyproject.toml" && (inArray || (pep621 && value.startsWith("[")))) {
      const rest: string = inArray ? line : value.slice(1);
      for (const m of rest.matchAll(/(?:^|,)\s*(["'])(.*?)\1/g)) add(requirement(m[2] ?? ""));
      inArray = !/\]\s*$/.test(rest);
      continue;
    }
    if (!key || !/^["'{]/.test(value) || /\b(?:path|git)\s*=/.test(value)) continue;
    if (cargo && /^(?:target\..+\.)?(?:build-|dev-)?dependencies$/.test(section)) {
      const pkg = /\bpackage\s*=\s*["']([\w-]+)["']/.exec(value)?.[1] ?? key;
      add(rust.get(pkg.replaceAll("_", "-")));
    } else if (
      file === "Pipfile"
        ? /^(?:dev-)?packages$/.test(section)
        : file === "pyproject.toml" &&
          /^tool\.poetry\.(?:group\.[\w-]+\.|dev-)?dependencies$/.test(section)
    ) {
      add(requirement(key));
    }
  }
}

export function dependencySkills(path: string, text: string): string[] {
  if (!manifestFile(path)) return [];
  // pip-compile and uv can emit a transitive lock under the name requirements.txt.
  if (requirements.test(path) && /^# .*autogenerated by (?:pip-compile|uv)\b/im.test(text))
    return [];
  const file = path.split("/").at(-1) ?? "";
  const found = new Set<string>();
  const add: Match = (name) => {
    if (name) found.add(name);
  };
  if (file.endsWith(".json")) jsonDependencies(file, text, add);
  else if (file.endsWith(".toml") || file === "Pipfile") tomlDependencies(file, text, add);
  else {
    let block = false;
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (file === "go.mod") {
        if (/^require\s*\($/.test(line)) {
          block = true;
          continue;
        }
        if (line === ")") {
          block = false;
          continue;
        }
        if (/\/\/\s*indirect\b/.test(line) || (!block && !/^require\s/.test(line))) continue;
        const module = /^(\S+)\s+v\d+\./.exec(line.replace(/^require\s+/, ""))?.[1];
        if (module) add(go.get(module.replace(/\/v\d+$/, "")));
      } else if (file === "Gemfile") {
        const name = /^gem\s+["']([\w-]+)["']/.exec(line)?.[1];
        if (name) add(gems.get(name));
      } else add(requirement(line.split("#", 1)[0] ?? ""));
    }
  }
  return [...found].sort();
}

// Submodules must be within an approved package, never just a substring.
function qualified(table: Map<string, string>, path: string, separator: string) {
  for (const [key, skill] of table)
    if (path === key || path.startsWith(key + separator)) return skill;
  return undefined;
}
function jsImport(line: string) {
  const specifier =
    /^import\b(?:[\w$*,{}\s]*\bfrom)?\s*["']([^"']+)["']/.exec(line)?.[1] ??
    /^(?:(?:const|let|var)\s+[\w${,}][\w${},: ]*=\s*(?:await\s+)?)?(?:require|import)\(\s*["']([^"']+)["']\s*\)/.exec(
      line,
    )?.[1];
  if (specifier) return qualified(npm, specifier, "/");
}
function pyImport(line: string, add: Match) {
  const from = /^from\s+([\w.]+)\s+import\s+[\w*(]/.exec(line)?.[1];
  const modules = from
    ? [from]
    : /^import\s+/.test(line)
      ? (line.slice(7).split("#", 1)[0]?.split(",") ?? [])
      : [];
  for (const item of modules) {
    const root = /^([\w.]+)(?:\s+as\s+\w+)?\s*(?:#.*)?$/.exec(item.trim())?.[1]?.split(".")[0];
    if (!root) continue;
    if (root === "sqlite3") add("SQLite");
    else if (root === "sklearn") add("scikit-learn");
    else if (root === "rest_framework") add("Django");
    else if (root === "opentelemetry") add("OpenTelemetry");
    else add(python.get(root.replaceAll("_", "-")));
  }
}

// Only the added side of a GitHub file patch counts. Context can delimit
// a Go import block but never contribute a package name itself.
export function importedSkills(path: string, patch: string): string[] {
  const ext = path.split(".").at(-1) ?? "";
  const found = new Set<string>();
  const add: Match = (name) => {
    if (name) found.add(name);
  };
  const js = /^(?:[cm]?[jt]sx?|svelte|vue)$/.test(ext);
  const py = /^py[wi]?$/.test(ext);
  let goBlock = false;
  let jsBlock = false;
  let comment = "";
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("@@")) {
      goBlock = false;
      jsBlock = false;
      comment = "";
      continue;
    }
    if ((raw[0] !== "+" && raw[0] !== " ") || raw.startsWith("+++")) continue;
    const line = raw.slice(1).trim();
    if (comment) {
      if (line.includes(comment)) comment = "";
      continue;
    }
    const start = py
      ? /(?:^|=\s*)("""|''')/.exec(line)?.[1]
      : line.startsWith("/*")
        ? "/*"
        : js && /^[^`]*`[^`]*$/.test(line)
          ? "`"
          : undefined;
    if (start) {
      const end = start === "/*" ? "*/" : start;
      if (!line.slice(line.indexOf(start) + start.length).includes(end)) comment = end;
      continue;
    }
    if (ext === "go" && /^import\s*\($/.test(line)) {
      goBlock = true;
      continue;
    }
    if (line === ")") goBlock = false;
    if (jsBlock && line.includes("}")) {
      jsBlock = false;
      const pkg = /}\s*from\s*["']([^"']+)["']/.exec(line)?.[1];
      if (raw[0] === "+" && pkg) add(qualified(npm, pkg, "/"));
      continue;
    }
    if (raw[0] !== "+") continue;
    if (js) {
      if (/^import\s+(?:type\s+)?\{[^}]*$/.test(line)) jsBlock = true;
      else add(jsImport(line));
    } else if (py) pyImport(line, add);
    else if (ext === "go" && (goBlock || line.startsWith("import "))) {
      const name = /^(?:[.\w]+\s+)?"([^"]+)"/.exec(line.replace(/^import\s+/, ""))?.[1];
      if (name) add(qualified(go, name, "/"));
    } else if (ext === "rs") {
      const name = /^(?:pub\s+)?use\s+(?:::)?(\w+)\b/.exec(line)?.[1];
      if (name) add(rust.get(name.replaceAll("_", "-")));
    } else if (/^(?:java|kts?|scala)$/.test(ext)) {
      const name = /^import\s+(?:static\s+)?([\w.]+)/.exec(line)?.[1];
      if (name) add(qualified(jvm, name, "."));
    } else if (ext === "rb") {
      const name = /^require\s+["']([\w-]+)["']/.exec(line)?.[1];
      if (name) add(gems.get(name));
    } else if (
      /^(?:css|scss|sass)$/.test(ext) &&
      /^@import\s+["']tailwindcss(?:\/|["'])/.test(line)
    )
      add("Tailwind CSS");
  }
  return [...found].sort();
}
