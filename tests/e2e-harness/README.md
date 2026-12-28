# Scripted E2E harness

Runner scripts over an isolated Compose stack: esa-dono-ui backend + frontend, RabbitMQ, the
esa-layouts-v2 overlay and, optionally, Kollekt. [`docs/integration-testing.md`](../../docs/integration-testing.md)
is the acceptance checklist; [`tests/e2e/`](../e2e/README.md) is the manual, unscripted form of
the same stack.

## Layout

`E2E_ROOT` is this directory: the scripts live in `scripts/`, the three Compose files beside
them.

```
esa/                     sibling checkouts, outside this repository
├── esa-dono-ui/         this checkout; build context `../..`
├── kollekt/             `KOLLEKT_BUILD_CONTEXT`, default `../../../kollekt`
└── esa-layouts-v2/      `E2E_LAYOUTS_CONTEXT`, default `../../../esa-layouts-v2`
```

Pin the sibling revisions you are testing ([`docs/integration-testing.md`](../../docs/integration-testing.md)).

## Run

From the repository root:

```bash
tests/e2e-harness/scripts/start-e2e.sh --with-kollekt   # UI :18080, overlay :19090, Kollekt :18081, broker :15673
tests/e2e-harness/scripts/test-e2e.sh                   # health, routes, admin auth, overlay driver
tests/e2e-harness/scripts/test-incentives.sh            # incentive matrix
tests/e2e-harness/scripts/test-incentives.sh --browser  # adds real UI evidence (containerised Playwright)
tests/e2e-harness/scripts/stop-e2e.sh --volumes         # tear down this project only
```

`E2E_ENGINE=docker` selects Docker instead of the default rootless Podman. `start-e2e.sh`
resumes this project's recorded overlay and Kollekt choice; `--reuse-overlay CONTAINER`
attaches an existing NodeCG instance instead of a fresh one. Engine socket, overlay record
and browser evidence live in `${XDG_CACHE_HOME:-~/.cache}/esa-dono-e2e/$E2E_PROJECT`.

Matrix report: the overlay container serves it at
`/bundles/esa-layouts-v2/shared/test-reports/latest.html`; browser evidence at
`/bundles/esa-layouts-v2/shared/test-reports/browser/index.html`. `test-incentives.sh` exits 1
when any path fails or is blocked, so read the report, not the exit code alone.

## Credentials

Every value is a synthetic default for a disposable stack and matches the Compose defaults:
`E2E_ADMIN_KEY` (`e2e-local-admin-key`, sent as `key_admin_<key>`), RabbitMQ
`e2e`/`e2e-local-password`, Kollekt's bootstrap `admin`/`admin`. Override them per run. Never
point these scripts at a deployed stack: the matrix and the staging probe inject settlements
through `POST /admin/simulate-donation` and refuse a project label they do not own.

## Checks

`python3 scripts/check-e2e-callers.py` (repository root) verifies the syntax and the extracted
assertions of these callers without network, browser or containers.
