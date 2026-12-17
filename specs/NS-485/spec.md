# NS-485: make the oversized-archive readiness test fast

Status: in progress (agent 7, autonomous lane). Parent: #1191. Issue: #1225.

## Why

main's CI run 50096952753 failed `packages/profile/src/document-readiness.test.ts` > "refuses an
oversized expanded archive before reading XML" at the 5 s test timeout. The merged PR touched
nothing near it.

## Cause

The test built its 21 MiB fixture with JSZip, whose deflate runs in JavaScript: 351 ms on a quiet
machine, past 5 s on a loaded CI runner. The guard itself (`zipWithinLimit`) inflates with Node's
native zlib under a hard output cap and was never the slow part. The file's other tests zip a few
bytes and take milliseconds.

## Behaviour

- The oversized fixture is a one-entry zip built in the test with Node's native `deflateRawSync`
  and `crc32` (the way `zip-limit.test.ts` builds its zip bomb). The assertion is unchanged:
  `checked` is false.
- A new control shows the same builder's archive, holding a small document, is read and checked,
  so the size is what refuses the large one.
- `document-readiness.ts` and `zip-limit.ts` are unchanged.

## Acceptance criteria

- The oversized test passes 20 times in a row under full CPU load.
- No assertion removed or loosened, no timeout raised.
- `/verify` passes in `packages/profile`.
