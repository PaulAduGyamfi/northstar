import { z } from "zod";
import { packageSkillNames } from "./github-dependencies.js";
import { knownSkillNames } from "./skill-mentions.js";

export const GitHubUsername = z
  .string()
  .trim()
  .regex(/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i);
const RepositoryName = /^[a-z\d_.-]{1,100}$/i;
export function githubRepository(raw: string): { owner: string; repo: string; url: string } | null {
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "github.com" ||
      url.port ||
      url.username ||
      url.password
    )
      return null;
    const [owner, rawRepo] = url.pathname.split("/").filter(Boolean);
    const repo = rawRepo?.replace(/\.git$/i, "");
    if (
      !owner ||
      !GitHubUsername.safeParse(owner).success ||
      !repo ||
      !RepositoryName.test(repo) ||
      repo === "." ||
      repo === ".."
    )
      return null;
    return {
      owner: owner.toLowerCase(),
      repo: repo.toLowerCase(),
      url: `https://github.com/${owner.toLowerCase()}/${repo.toLowerCase()}`,
    };
  } catch {
    return null;
  }
}

const CleanName = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
// Derive snapshot allowlists from the detectors. GitHub-supplied strings never become tool names.
const languageByExtension = new Map(
  Object.entries({
    ts: "TypeScript",
    tsx: "TypeScript",
    mts: "TypeScript",
    cts: "TypeScript",
    js: "JavaScript",
    jsx: "JavaScript",
    mjs: "JavaScript",
    cjs: "JavaScript",
    coffee: "CoffeeScript",
    html: "HTML",
    htm: "HTML",
    xhtml: "XHTML",
    css: "CSS",
    sass: "Sass",
    scss: "Sass",
    less: "Less",
    styl: "Stylus",
    pug: "Pug",
    hbs: "Handlebars",
    handlebars: "Handlebars",
    liquid: "Liquid",
    ejs: "EJS",
    erb: "ERB",
    twig: "Twig",
    jinja: "Jinja",
    jinja2: "Jinja",
    njk: "Nunjucks",
    jsp: "JavaServer Pages",
    razor: "Razor",
    cshtml: "Razor",
    xaml: "XAML",
    py: "Python",
    pyw: "Python",
    pyi: "Python",
    pyx: "Cython",
    pxd: "Cython",
    go: "Go",
    rs: "Rust",
    java: "Java",
    groovy: "Groovy",
    clj: "Clojure",
    cljc: "Clojure",
    cljs: "ClojureScript",
    cs: "C#",
    csx: "C#",
    vb: "Visual Basic .NET",
    fs: "F#",
    fsx: "F#",
    fsi: "F#",
    c: "C",
    cpp: "C++",
    cc: "C++",
    cxx: "C++",
    hpp: "C++",
    hxx: "C++",
    cu: "CUDA",
    cuh: "CUDA",
    zig: "Zig",
    nim: "Nim",
    asm: "Assembly",
    vhd: "VHDL",
    vhdl: "VHDL",
    sv: "SystemVerilog",
    svh: "SystemVerilog",
    glsl: "GLSL",
    wgsl: "WGSL",
    hlsl: "HLSL",
    wat: "WebAssembly",
    sol: "Solidity",
    rb: "Ruby",
    rake: "Ruby",
    php: "PHP",
    phtml: "PHP",
    perl: "Perl",
    pm: "Perl",
    swift: "Swift",
    aidl: "AIDL",
    kt: "Kotlin",
    kts: "Kotlin",
    dart: "Dart",
    scala: "Scala",
    ex: "Elixir",
    exs: "Elixir",
    erl: "Erlang",
    hrl: "Erlang",
    hs: "Haskell",
    lhs: "Haskell",
    ml: "OCaml",
    mli: "OCaml",
    elm: "Elm",
    lisp: "Common Lisp",
    el: "Emacs Lisp",
    rkt: "Racket",
    lua: "Lua",
    gd: "GDScript",
    r: "R",
    rmd: "R Markdown",
    jl: "Julia",
    sas: "SAS",
    f90: "Fortran",
    f95: "Fortran",
    f03: "Fortran",
    f08: "Fortran",
    sql: "SQL",
    ddl: "SQL",
    dml: "SQL",
    plsql: "PL/SQL",
    plpgsql: "PL/pgSQL",
    cypher: "Cypher",
    sparql: "SPARQL",
    graphql: "GraphQL",
    gql: "GraphQL",
    proto: "Protocol Buffers",
    thrift: "Apache Thrift",
    sh: "Shell",
    zsh: "Shell",
    fish: "Fish",
    bash: "Bash",
    bat: "Batch",
    ps1: "PowerShell",
    psm1: "PowerShell",
    psd1: "PowerShell",
    hcl: "HCL",
    tf: "HCL",
    bicep: "Bicep",
    nix: "Nix",
    rego: "Rego",
    jsonnet: "Jsonnet",
    libsonnet: "Jsonnet",
    cmake: "CMake",
    bzl: "Starlark",
    vim: "Vim Script",
  } as const),
);
const CodeLanguage = z.enum([...new Set(languageByExtension.values())]);

// Only distinctive source formats, configuration names and workflow paths count.
// A .tsx file alone cannot tell us which framework was used.
const toolFiles = [
  [
    "Docker",
    /(?:^|\/)(?:(?:[^/]+\.)?Dockerfile(?:\.(?:dev|prod|test|ci|local))?|\.dockerignore|(?:docker-)?compose(?:\.(?:dev|prod|test|override|local))?\.ya?ml)$/,
  ],
  ["GitHub Actions", /^\.github\/workflows\/[^/]+\.ya?ml$/],
  ["GitLab CI", /^\.gitlab-ci\.yml$/],
  ["Jenkins", /(?:^|\/)Jenkinsfile$/],
  ["CircleCI", /^\.circleci\/config\.yml$/],
  ["Travis CI", /^\.travis\.yml$/],
  ["Azure DevOps", /(?:^|\/)azure-pipelines\.ya?ml$/],
  ["Ansible", /(?:^|\/)ansible\.cfg$/],
  ["Terraform", /(?:^|\/)[^/]+\.(?:tf|tfvars)(?:\.json)?$/],
  ["Terragrunt", /(?:^|\/)terragrunt\.hcl$/],
  ["Pulumi", /(?:^|\/)Pulumi\.ya?ml$/],
  ["Helm charts", /(?:^|\/)Chart\.yaml$/],
  ["Kustomize", /(?:^|\/)(?:Kustomization|kustomization\.ya?ml)$/],
  [
    "Kubernetes",
    /(?:^|\/)(?:k8s|kubernetes)\/(?:deployment|service|ingress|statefulset|configmap)\.ya?ml$/,
  ],
  ["AWS CDK", /(?:^|\/)cdk\.json$/],
  ["Firebase", /(?:^|\/)firebase\.json$/],
  ["Supabase", /(?:^|\/)supabase\/config\.toml$/],
  ["Vercel", /(?:^|\/)vercel\.json$/],
  ["Netlify", /(?:^|\/)netlify\.toml$/],
  ["Cloudflare Workers", /(?:^|\/)wrangler\.(?:toml|jsonc?)$/],
  ["Nginx", /(?:^|\/)nginx\.conf$/],
  ["Caddy", /(?:^|\/)Caddyfile$/],
  ["Prometheus", /(?:^|\/)prometheus\.ya?ml$/],

  // Build systems and mobile projects. A manifest does not establish the language used.
  ["Make", /(?:^|\/)(?:GNUmakefile|[Mm]akefile|[^/]+\.mk)$/],
  ["CMake", /(?:^|\/)CMakeLists\.txt$/],
  ["Meson", /(?:^|\/)meson\.build$/],
  ["Bazel", /(?:^|\/)(?:BUILD|WORKSPACE|MODULE)\.bazel$/],
  ["Maven", /(?:^|\/)pom\.xml$/],
  ["Gradle", /(?:^|\/)(?:build|settings)\.gradle(?:\.kts)?$/],
  ["Cargo", /(?:^|\/)Cargo\.toml$/],
  ["Go Modules", /(?:^|\/)go\.(?:mod|work)$/],
  ["Bundler", /(?:^|\/)Gemfile$/],
  ["Composer", /(?:^|\/)composer\.json$/],
  ["pnpm", /(?:^|\/)pnpm-workspace\.yaml$/],
  ["Bun", /(?:^|\/)bunfig\.toml$/],
  ["Deno", /(?:^|\/)deno\.jsonc?$/],
  [".NET", /(?:^|\/)[^/]+\.(?:cs|fs|vb)proj$/],
  ["Android", /(?:^|\/)AndroidManifest\.xml$/],
  ["Xcode", /(?:^|\/)[^/]+\.(?:xcodeproj\/project\.pbxproj|xcconfig|storyboard|xib)$/],
  ["CocoaPods", /(?:^|\/)(?:Podfile|[^/]+\.podspec)$/],
  ["Swift Package Manager", /(?:^|\/)Package\.swift$/],
  ["Fastlane", /(?:^|\/)fastlane\/Fastfile$/],
  ["Flutter", /(?:^|\/)flutter_test_config\.dart$/],
  ["React Native", /(?:^|\/)react-native\.config\.js$/],

  // Frontend, API and data tooling. A notebook alone does not identify its kernel.
  ["Vue.js", /(?:^|\/)(?:[^/]+\.vue|vue\.config\.js)$/],
  ["Svelte", /(?:^|\/)(?:[^/]+\.svelte|svelte\.config\.js)$/],
  ["Angular", /(?:^|\/)angular\.json$/],
  ["Next.js", /(?:^|\/)next\.config\.(?:m?js|ts)$/],
  ["Nuxt", /(?:^|\/)nuxt\.config\.[mc]?[jt]s$/],
  ["Astro", /(?:^|\/)(?:[^/]+\.astro|astro\.config\.[mc]?[jt]s)$/],
  ["Gatsby", /(?:^|\/)gatsby-config\.[mc]?[jt]s$/],
  ["NestJS", /(?:^|\/)nest-cli\.json$/],
  ["TypeScript", /(?:^|\/)tsconfig(?:\.[\w-]+)?\.json$/],
  ["Vite", /(?:^|\/)vite\.config\.[mc]?[jt]s$/],
  ["Webpack", /(?:^|\/)webpack\.config\.[mc]?[jt]s$/],
  ["Rollup", /(?:^|\/)rollup\.config\.[mc]?[jt]s$/],
  ["Babel", /(?:^|\/)(?:\.babelrc|babel\.config\.(?:[mc]?js|json))$/],
  ["PostCSS", /(?:^|\/)postcss\.config\.[mc]?[jt]s$/],
  ["Tailwind CSS", /(?:^|\/)tailwind\.config\.[mc]?[jt]s$/],
  ["Prisma", /(?:^|\/)[^/]+\.prisma$/],
  ["Drizzle ORM", /(?:^|\/)drizzle\.config\.[mc]?[jt]s$/],
  ["OpenAPI", /(?:^|\/)(?:openapi|swagger)\.(?:ya?ml|json)$/],
  ["Postman", /(?:^|\/)[^/]+\.postman_collection\.json$/],
  ["Jupyter Notebook", /(?:^|\/)[^/]+\.ipynb$/i],
  ["RStudio", /(?:^|\/)[^/]+\.Rproj$/i],
  ["Quarto", /(?:^|\/)(?:_quarto\.ya?ml|[^/]+\.qmd)$/],
  ["dbt", /(?:^|\/)dbt_project\.yml$/],
  ["Apache Airflow", /(?:^|\/)airflow\.cfg$/],
  ["Apache Avro", /(?:^|\/)[^/]+\.avsc$/],
  ["MLflow", /(?:^|\/)MLproject$/],

  // Linters and test runners.
  ["ESLint", /(?:^|\/)(?:\.eslintrc(?:\.(?:c?js|json|ya?ml))?|eslint\.config\.[mc]?[jt]s)$/],
  [
    "Prettier",
    /(?:^|\/)(?:\.prettierrc(?:\.(?:[mc]?js|json|ya?ml|toml))?|prettier\.config\.[mc]?[jt]s)$/,
  ],
  ["Biome", /(?:^|\/)biome\.jsonc?$/],
  ["Ruff", /(?:^|\/)\.?ruff\.toml$/],
  ["mypy", /(?:^|\/)\.?mypy\.ini$/],
  ["Playwright", /(?:^|\/)playwright\.config\.[mc]?[jt]s$/],
  ["Jest", /(?:^|\/)jest\.config\.(?:[mc]?[jt]s|json)$/],
  ["Vitest", /(?:^|\/)vitest\.config\.[mc]?[jt]s$/],
  ["Cypress", /(?:^|\/)cypress\.config\.[mc]?[jt]s$/],
  ["pytest", /(?:^|\/)\.?pytest\.ini$/],
  ["tox", /(?:^|\/)tox\.ini$/],
  ["JUnit", /(?:^|\/)junit-platform\.properties$/],
  ["PHPUnit", /(?:^|\/)phpunit\.xml(?:\.dist)?$/],
] as const;
const ProjectTool = z.enum([...toolFiles.map(([name]) => name), ...packageSkillNames]);

// These formats describe the project. They do not establish a contributor's skills.
const formats = new Map(
  Object.entries({
    json: "JSON",
    json5: "JSON",
    jsonc: "JSON",
    jsonl: "JSON Lines",
    ndjson: "JSON Lines",
    yaml: "YAML",
    yml: "YAML",
    xml: "XML",
    toml: "TOML",
    ini: "INI",
    csv: "CSV",
    tsv: "TSV",
    md: "Markdown",
    markdown: "Markdown",
    mdx: "MDX",
    rst: "reStructuredText",
    tex: "LaTeX",
    adoc: "AsciiDoc",
    parquet: "Parquet",
    avro: "Avro",
    orc: "Apache ORC",
    geojson: "GeoJSON",
    svg: "SVG",
    xsl: "XSLT",
    xslt: "XSLT",
    xsd: "XML Schema",
    xlsx: "Excel",
    pbix: "Power BI",
    twb: "Tableau",
    twbx: "Tableau",
    fig: "Figma",
    blend: "Blender",
    psd: "Adobe Photoshop",
  }),
);
export function repositoryFileSkills(path: string) {
  if (!attributedSource(path, 1)) return [];
  const format = formats.get(/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "");
  const language = changedLanguage(path, 1);
  return [...(language ? [language] : []), ...changedTools(path, 1), ...(format ? [format] : [])];
}
export const repositorySkillNames = [
  ...new Set([
    ...knownSkillNames,
    ...CodeLanguage.options,
    ...ProjectTool.options,
    ...formats.values(),
  ]),
];
const RepositorySkill = z.object({
  name: z.enum(repositorySkillNames),
  sources: z
    .array(
      z.enum([
        "files",
        "languages",
        "dependencies",
        "imports",
        "readme",
        "description",
        "topics",
        "tags",
      ]),
    )
    .min(1)
    .max(8),
});
export const GitHubSnapshot = z
  .object({
    repositoryUrl: z.string().refine((s) => githubRepository(s)?.url === s),
    username: GitHubUsername.nullable(),
    fork: z.boolean(),
    stars: z.number().int().min(0).max(1_000_000_000),
    forks: z.number().int().min(0).max(1_000_000_000),
    pushedAt: z.string().datetime().nullable(),
    languages: z
      .array(
        z.object({
          name: CleanName,
          bytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        }),
      )
      .max(20),
    commits: z
      .array(
        z.object({
          sha: z.string().regex(/^[a-f\d]{40}$/),
          languages: z.array(CodeLanguage).max(20),
          tools: z.array(ProjectTool).max(20).optional(),
        }),
      )
      .max(2),
    attribution: z.enum(["matched", "none", "unavailable", "fork"]),
    repositorySkills: z.array(RepositorySkill).max(80).optional(),
    scanIncomplete: z.boolean().optional(),
  })
  .refine((s) => s.username !== null || (s.commits.length === 0 && s.attribution !== "matched"));
export type GitHubSnapshot = z.infer<typeof GitHubSnapshot>;

// Filenames are transient metadata, not source code or a proficiency rating. Ignore generated,
// vendored and removed-only changes; a language share for the whole repo says nothing about its author.
const ignoredPaths = [
  /(?:^|\/)(?:node_modules|vendor(?:s|ed)?|third[_-]?party|\.venv|\.yarn|\.terraform)\//i,
  /(?:^|\/)(?:bower_components|site-packages|venv|\.tox|\.gradle|\.dart_tool|\.swiftpm)\//i,
  /(?:^|\/)(?:Pods|Carthage\/Checkouts|DerivedData|CMakeFiles|cmake-build-[^/]+)\//,
  /(?:^|\/)(?:\.ipynb_checkpoints|__pycache__|\.\w+_cache|\.cache|\.idea)\//i,
  /(?:^|\/)(?:dist|\.?build|out|obj|target|coverage|\.next|\.nuxt|\.svelte-kit)\//i,
  /(?:^|\/)(?:\.output|\.angular|\.expo|storybook-static|cdk\.out|\.aws-sam|\.serverless)\//i,
  /(?:^|\/)(?:gen|generated(?:-sources)?|__generated__)\//i,
  /(?:^|[._/-])(?:min|generated|gen|pb|pb2|pb2_grpc)\./i,
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|go\.sum|[^/]+\.lock)$/i,
  /(?:^|\/)(?:cmake_install\.cmake|compile_commands\.json|GeneratedPluginRegistrant\.\w+)$/i,
  /(?:\.g\.(?:cs|dart)|\.designer\.cs|\.freezed\.dart|\bnext-env\.d\.ts)$/i,
];
export function attributedSource(filename: string, additions: number): boolean {
  return (
    Number.isSafeInteger(additions) &&
    additions > 0 &&
    !ignoredPaths.some((pattern) => pattern.test(filename))
  );
}

export function changedLanguage(
  filename: string,
  additions: number,
): z.infer<typeof CodeLanguage> | null {
  if (!attributedSource(filename, additions)) return null;
  const basename = filename.split("/").at(-1) ?? "";
  const dot = basename.lastIndexOf(".");
  return dot > 0 ? (languageByExtension.get(basename.slice(dot + 1).toLowerCase()) ?? null) : null;
}

export function changedTools(filename: string, additions: number): z.infer<typeof ProjectTool>[] {
  if (!attributedSource(filename, additions)) return [];
  return toolFiles.flatMap(([name, pattern]) => (pattern.test(filename) ? [name] : []));
}
