// Path defaults shared by local command entry points. No environment or file reads here.
export function commandPaths(env: Record<string, string | undefined>, cwd: string) {
  return { base: env.INIT_CWD ?? cwd, windows: env.SystemRoot ?? "C:\\Windows" };
}
