import { describe, expect, it } from "vitest";
import {
  attributedSource,
  changedLanguage,
  changedTools,
  GitHubSnapshot,
  GitHubUsername,
  githubRepository,
  repositoryFileSkills,
} from "./github-project.js";

describe("public GitHub project identity", () => {
  it("normalizes active repository subpages and drops queries without accepting other hosts", () => {
    expect(
      githubRepository("https://github.com/Example/Project/tree/main?token=discard#readme"),
    ).toEqual({ owner: "example", repo: "project", url: "https://github.com/example/project" });
    // Build synthetic URL authority fields directly; no real address or credential fixture.
    const withCredentials = new URL("https://github.com/a/b");
    withCredentials.username = "test-user";
    withCredentials.password = "test-password";
    expect(githubRepository(withCredentials.href)).toBeNull();
    for (const value of [
      "http://github.com/a/b",
      "https://github.com.evil.example/a/b",
      "https://github.com/a",
      "https://github.com:444/a/b",
    ])
      expect(githubRepository(value)).toBeNull();
  });
  it("maps only changed source files, not language shares or generated dependencies", () => {
    expect(changedLanguage("src/main.ts", 3)).toBe("TypeScript");
    for (const path of [
      "node_modules/x/index.ts",
      "vendor/a.go",
      "vendored/next.config.js",
      "web/third_party/ui/button.vue",
      "infra/.terraform/modules/main.tf",
      "dist/app.js",
      "web/.next/next.config.js",
      "build/Dockerfile",
      "src/__generated__/api.ts",
      "src/generated-sources/model.java",
      "src/table.generated.tsx",
      "web/button.gen.svelte",
      "src/a.pb.go",
      "src/service_pb2_grpc.py",
      "src/output.g.cs",
      "next-env.d.ts",
      "web/app.min.js",
      "ts",
      "src.v2/py",
      "src/.ts",
      "main.constructor",
      "README.md",
    ]) {
      expect(changedLanguage(path, 3)).toBeNull();
      expect(changedTools(path, 3)).toEqual([]);
    }
    expect(changedLanguage("src/main.py", 0)).toBeNull();
    expect(changedTools("src/main.tf", 0)).toEqual([]);
    expect(GitHubUsername.safeParse("bad/name").success).toBe(false);
  });
  it("recognizes module, web, infrastructure and engineering extensions", () => {
    for (const [extension, name] of Object.entries({
      mts: "TypeScript",
      cts: "TypeScript",
      mjs: "JavaScript",
      cjs: "JavaScript",
      html: "HTML",
      css: "CSS",
      scss: "Sass",
      graphql: "GraphQL",
      tf: "HCL",
      hcl: "HCL",
      ps1: "PowerShell",
      bash: "Bash",
      kts: "Kotlin",
      hpp: "C++",
      fsx: "F#",
      dart: "Dart",
      exs: "Elixir",
      R: "R",
      Rmd: "R Markdown",
      pyx: "Cython",
      f90: "Fortran",
      cu: "CUDA",
      sv: "SystemVerilog",
      zig: "Zig",
      sol: "Solidity",
      cljs: "ClojureScript",
      cshtml: "Razor",
      xaml: "XAML",
      aidl: "AIDL",
      pug: "Pug",
      hbs: "Handlebars",
      liquid: "Liquid",
      proto: "Protocol Buffers",
      plpgsql: "PL/pgSQL",
      sparql: "SPARQL",
      bicep: "Bicep",
      rego: "Rego",
      nix: "Nix",
    }))
      expect(changedLanguage(`src/main.${extension}`, 2)).toBe(name);
  });
  it("recognizes distinctive tool files without guessing frameworks from generic formats", () => {
    for (const [path, name] of Object.entries({
      "web/Dockerfile": "Docker",
      "docker-compose.yaml": "Docker",
      ".github/workflows/ci.yml": "GitHub Actions",
      ".gitlab-ci.yml": "GitLab CI",
      "infra/main.tf": "Terraform",
      "services/pom.xml": "Maven",
      "build.gradle.kts": "Gradle",
      "src/App.vue": "Vue.js",
      "web/App.svelte": "Svelte",
      "web/angular.json": "Angular",
      "web/next.config.mjs": "Next.js",
      "playwright.config.ts": "Playwright",
      "vite.config.ts": "Vite",
      ".circleci/config.yml": "CircleCI",
      "service/Dockerfile.dev": "Docker",
      "docker-compose.override.yml": "Docker",
      "infra/Pulumi.yaml": "Pulumi",
      "infra/Chart.yaml": "Helm charts",
      "infra/k8s/deployment.yml": "Kubernetes",
      "ops/terragrunt.hcl": "Terragrunt",
      "ops/nginx.conf": "Nginx",
      "cli/Makefile": "Make",
      "native/CMakeLists.txt": "CMake",
      "web/BUILD.bazel": "Bazel",
      "cli/Cargo.toml": "Cargo",
      "server/go.mod": "Go Modules",
      "app/App.csproj": ".NET",
      "android/app/src/main/AndroidManifest.xml": "Android",
      "mobile/App.xcodeproj/project.pbxproj": "Xcode",
      "ios/Podfile": "CocoaPods",
      "mobile/react-native.config.js": "React Native",
      "web/nuxt.config.ts": "Nuxt",
      "web/layout.astro": "Astro",
      "project/eslint.config.mjs": "ESLint",
      "web/tsconfig.app.json": "TypeScript",
      "api/openapi.yaml": "OpenAPI",
      "server/model.prisma": "Prisma",
      "analysis/dbt_project.yml": "dbt",
      "analysis/model.ipynb": "Jupyter Notebook",
      "analysis/model.Rproj": "RStudio",
    }))
      expect(changedTools(path, 2)).toEqual([name]);
    expect(changedLanguage("Dockerfile", 1)).toBeNull();
    expect(changedLanguage("app.tsx", 1)).toBe("TypeScript");
    for (const path of [
      "app.tsx",
      "react.jsx",
      "package.json",
      "infra/config.hcl",
      "apps/next.config.mjs.example",
      "not-angular.json",
      "docs/.github/workflows/ci.yml",
      ".github/workflows/test.yml.bak",
      "workflows/ci.yaml",
      "notes/Dockerfile.md",
      "android/Manifest.xml",
      "assets/Makefile.txt",
      "pubspec.yaml",
      "service.yaml",
      "templates/deployment.yaml",
      "docs/.circleci/config.yml",
      "model.ipynb.bak",
    ])
      expect(changedTools(path, 1)).toEqual([]);
  });
  it("separates repository formats from attributed skills and never guesses a notebook kernel", () => {
    for (const ext of ["yaml", "json", "xml", "toml", "csv"]) {
      const path = `project/example.${ext}`;
      expect(repositoryFileSkills(path)).toEqual([ext.toUpperCase()]);
      expect(changedLanguage(path, 1)).toBeNull();
      expect(changedTools(path, 1)).toEqual([]);
    }
    expect(repositoryFileSkills("model.ipynb")).toEqual(["Jupyter Notebook"]);
    expect(repositoryFileSkills("ui/next.config.ts")).toEqual(["TypeScript", "Next.js"]);
    expect(repositoryFileSkills("spec/schema.proto")).toEqual(["Protocol Buffers"]);
    for (const path of ["hello.txt", "photo.png", "logo.jpg", "demo.mov", "bundle.zip"]) {
      expect(repositoryFileSkills(path)).toEqual([]);
    }
  });
  it("excludes generated, cached and vendored files from both scans", () => {
    for (const path of [
      ".ipynb_checkpoints/draft-checkpoint.ipynb",
      "venv/lib/site-packages/pkg/main.py",
      "web/bower_components/pkg/index.js",
      "ios/Pods/Library/Helpers.swift",
      "ios/DerivedData/App/Generated.swift",
      "android/GeneratedPluginRegistrant.java",
      ".dart_tool/model.dart",
      "cdk.out/stack.json",
      "cmake-build-debug/CMakeLists.txt",
      "app/package-lock.json",
      "app/pnpm-lock.yaml",
    ]) {
      expect(attributedSource(path, 1)).toBe(false);
      expect(repositoryFileSkills(path)).toEqual([]);
      expect(changedLanguage(path, 1)).toBeNull();
      expect(changedTools(path, 1)).toEqual([]);
    }
  });
  it("preserves old snapshots and bounds the new tool vocabulary", () => {
    const commit = { sha: "a".repeat(40), languages: ["Go"] };
    const snapshot = {
      repositoryUrl: "https://github.com/example/project",
      username: "coder",
      fork: false,
      stars: 0,
      forks: 0,
      pushedAt: null,
      languages: [],
      commits: [commit],
      attribution: "matched",
    };
    expect(GitHubSnapshot.parse(snapshot)).toEqual(snapshot);
    for (const tools of [["arbitrary name"], Array(21).fill("Docker")]) {
      expect(
        GitHubSnapshot.safeParse({ ...snapshot, commits: [{ ...commit, tools }] }).success,
      ).toBe(false);
    }
  });
});
