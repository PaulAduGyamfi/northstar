import { afterAll } from "vitest";
import { closeSharedTestDb, shareTestDbPerFile, startSharedTestDb } from "./pglite.js";

// packages/db's Vitest setup file (NS-368): every test file shares one database, emptied before
// each createTestDb call, and closes it after its last test. The database starts here, while the
// setup file loads (NS-370): that is outside every test hook, so the file's first beforeEach only
// empties the tables instead of starting PGlite under Vitest's 10 s hook limit.
shareTestDbPerFile();
await startSharedTestDb();
afterAll(() => closeSharedTestDb());
