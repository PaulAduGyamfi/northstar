import { afterAll } from "vitest";
import { closeSharedTestDb, shareTestDbPerFile } from "./pglite.js";

// packages/db's Vitest setup file (NS-368): every test file shares one database, emptied before
// each createTestDb call, and closes it after its last test.
shareTestDbPerFile();
afterAll(() => closeSharedTestDb());
