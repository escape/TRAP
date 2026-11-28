# Changelog

All notable changes to this project are documented here.

## [Unreleased]

### Fixed — npm build workflow

- **Added `package.json`** (zero dependencies) exposing `npm run build` and `npm run check`,
  which wrap `node scripts/build.mjs`. Previously `npm run build` / `npm install` failed with
  `ENOENT: no such file or directory, open '.../package.json'` because no manifest existed.
- **Replaced the empty `package-lock.json`** stub with a valid lockfile matching the new manifest.
- **Docs** — `README.md` gained a "Building the graph" section documenting the build/check
  commands and the direct `node scripts/build.mjs` fallback.

### Added — Convergence events (the horizontal axis)


- **New entity type `DATA/events/`** — models the horizontal axis of the graph: moments
  when identities from different clusters, with no direct pipeline edge between them,
  converge on a single shared point (typically a scapegoat).
- **`DATA/events/template_scapegoat_convergence.md`** — a fully fictional synthetic
  archetype of the convergence mechanism, spanning five clusters (conspiracy_collapse,
  lifestyle_aesthetic, hustle_wealth, manosphere, political_machines) with no direct edges
  between the participants. Doubles as the copy-template for documenting real events later.
- **New vocabulary:**
  - Tags: `scapegoat`, `mimetic`, `convergence`, `moral_panic`
  - Tactic: `mimetic_convergence` — converts a breaking event into a shared enemy that
    temporarily fuses rival in-groups, using the victim as a discharge valve for accumulated
    grievance.
- **`DOCS/convergence_events.md`** — theory and reversal playbook: the five-stage lifecycle
  (priming → trigger → convergence → expulsion → recycling), the Girardian (scapegoat) and
  Schmittian (friend/enemy, pseudo-Katechon) readings, the algorithmic third term, detection
  signals, and countermeasures for individuals, platforms, and communities.
- **Schema** — `TMP/SCHEMA.md` extended with the event entity field definitions and the new
  tag/tactic vocabulary entries.
- **Docs** — `DATA/README.md` and root `README.md` updated with the events layer, the
  "two axes of the trap" framing, and updated counts (15 tactics, 1 convergence event).

### Added — Interactive viewer + local server

- **`trap-web/`** — the D3 identity-pipeline graph viewer (force/flow layouts, cluster/tag/
  tactic/risk filters, detail panel, convergence-event dossier, JSON export).
- **Flat viewer export** — `scripts/build.mjs` now also writes `trap-web/graph.json` in the
  flat schema the viewer expects (flattened `target_*` / `timeline_*` / `intervention_*`
  fields, derived `risk_level`, `label` on tags/tactics) whenever the `trap-web/` folder is
  present. The canonical nested `graph.json` + `analysis.json` are unchanged.
- **`scripts/serve.mjs`** — a zero-dependency static server (`npm run serve`) so the viewer's
  `fetch("./graph.json")` works over HTTP (browsers block it over `file://`). Defaults to
  port 8000 and opens `/trap-web/`.
- **Docs** — `README.md` gained a "Viewing the graph" section; `trap-web/README.md` "Run it
  locally" now uses `npm run build` + `npm run serve`.

### Notes

- The build tooling (`scripts/build.mjs`, `scripts/serve.mjs`) is now tracked so the
  documented `npm run build` / `npm run serve` commands work on a fresh clone. It ingests
  `DATA/` including the `events/` directory, validates references, and emits `graph.json` +
  `analysis.json`, deriving mimetic bridges, convergence scores, and the
  cluster-affinity-via-scapegoat matrix.
