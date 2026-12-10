import type { FirstRunPorts, SettingsFile } from "../launch/first-run.js";

// The first run's ports over files in memory (#794): no disk, no terminal, and random bytes that
// count up, so every value is known. `answer` is what Paul types when asked for the Claude key
// (null: no terminal).

export function memorySettings(
  files: Partial<Record<SettingsFile, string>> = {},
  options: { answer?: string | null; vaultKeyExists?: boolean; browser?: string | null } = {},
) {
  const store: Partial<Record<SettingsFile, string>> = { ...files };
  const printed: string[] = [];
  const asked: string[] = [];
  const vaultKeys: string[] = [];
  let n = 0;
  const ports: FirstRunPorts = {
    read: async (name) => store[name] ?? null,
    create: async (name, text) => {
      if (store[name] !== undefined) return false;
      store[name] = text;
      return true;
    },
    replace: async (name, text) => {
      store[name] = text;
    },
    vaultKeyFile: async (text) => {
      if (!options.vaultKeyExists) vaultKeys.push(text);
      return "/home/paul/.northstar/vault.key";
    },
    random: (bytes) => Buffer.alloc(bytes, ++n),
    findBrowser: async () => (options.browser === undefined ? null : options.browser),
    askSecret: async (prompt) => {
      asked.push(prompt);
      return options.answer === undefined ? "" : options.answer;
    },
    print: (text) => printed.push(text),
  };
  return { ports, store, printed, asked, vaultKeys };
}
