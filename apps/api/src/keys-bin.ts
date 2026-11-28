import { keysText, newKeys } from "./keys.js";

// Entry point for `pnpm keys` (NS-295). Reads no settings and writes no file: it only prints.
console.log(keysText(newKeys()));
