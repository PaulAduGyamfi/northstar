# NS-473: remove the unused storage and telemetry services from compose

Status: in progress (agent 7, autonomous lane)
Parent: #1191 (issue #1194)
Requirements: NFR-OPS-001 (the local stack). ADR-0005 and ADR-0008 named these services; Phase 2
wires managed storage and telemetry instead.

## Why
`docker-compose.yml` starts SeaweedFS (`storage`, an S3 API on 8333) and Grafana LGTM (`lgtm`,
Grafana on 3000 with an OTLP collector on 4317 and 4318). No app writes to S3 or exports OTLP: the
OpenTelemetry packages in the apps are the in-process SDK their tests use, and no S3 client is a
dependency. The two containers cost memory on Paul's laptop, `pnpm start` waits for their health
checks, and they suggest features that don't exist.

## Search (done before any change)
- No S3 client (`@aws-sdk/*`, `client-s3`) and no `S3_*` setting read by any app.
- No OTLP exporter (`exporter-*`, `sdk-node`, `OTEL_EXPORTER_*`) and no code naming 4317, 4318,
  8333 or Grafana's 3000.
- The one tie: the first run (`apps/worker/src/launch/first-run.ts`) fills `S3_SECRET_KEY`'s
  placeholder in `.env`.

## Behavior
- `docker-compose.yml` runs Postgres and Temporal only; the `storage` and `lgtm` services and
  their volumes are gone.
- `.env.example` drops `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_PORT`, `GRAFANA_PORT`,
  `OTLP_GRPC_PORT` and `OTLP_HTTP_PORT`.
- The first run no longer fills `S3_SECRET_KEY`. A `.env` made before keeps its lines, which
  nothing reads.
- One-line mentions are updated: the AGENTS.md command row for the stack, the cost model, the
  roadmap and the system design's stack line. Accepted ADRs are left as written.

## Acceptance criteria
- [ ] `docker compose -f docker-compose.yml config` passes with the new example settings.
- [ ] The first-run tests pass, with no test expecting `S3_SECRET_KEY`.
- [ ] `/verify` passes in `apps/worker`.

## Failure modes
None at run time: nothing used them. A volume made by an earlier `pnpm start` stays on Paul's
machine until he removes it; `docker compose stop` no longer names it. So does a `storage` or
`lgtm` container an earlier start left (both were `restart: unless-stopped`, loopback only): the
runbook tells Paul to remove them once with `docker compose -f docker-compose.yml down
--remove-orphans` (never `-v`). The launcher is not changed to remove orphans by itself.

## Out of scope
- Phase 2's managed storage and telemetry.
- Editing ADR-0005 or ADR-0008 (accepted), or the architecture diagram.
