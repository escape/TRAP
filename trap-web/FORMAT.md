# `graph.json` — the data contract

The viewer (`TRAP Graph.dc.html`) loads **one file at runtime: `./graph.json`**, sitting
next to it. To update the live graph you regenerate that single file and drop it in —
no code changes, no rebuild. Produce it from Drupal (or a CI script over the `DATA/*`
markdown). This document is the exact shape it must emit.

```
TRAP Graph.dc.html   ← the viewer (don't touch to update data)
graph.json           ← regenerate this from Drupal / markdown
support.js           ← runtime, leave as-is
```

The whole file is one JSON object with seven keys:

```json
{
  "meta":     { ... },        // optional, informational only
  "clusters": [ ... ],        // required
  "tags":     [ ... ],        // required (drives the Tags filter)
  "tactics":  [ ... ],        // required (drives the Tactics filter)
  "nodes":    [ ... ],        // required
  "edges":    [ ... ],        // required
  "events":   [ ... ]         // optional — convergence / scapegoat layer
}
```


Field names map 1:1 to `SCHEMA.md` in the repo. Anything the viewer doesn't recognise is
ignored, so you can add fields freely without breaking it.

---

## `clusters[]`
```json
{
  "id":         "manosphere",                 // slug, must match node.cluster
  "name":       "Manosphere",                 // display name
  "tagline":    "Promises … — delivers …",    // shown in tooltips/legend (optional)
  "color":      "#c0445b",                     // hex — THIS is the node colour on the graph
  "risk_theme": "Gendered grievance…"          // optional
}
```
`color` is the single most important UI field: every node is painted with its cluster's
colour, and the legend/filters use it. Keep the 7 hues visually distinct.

## `tags[]`  and  `tactics[]`
Vocabulary lists that populate the two filter sections. `id` is what nodes reference;
`label` is what the UI shows.
```json
{ "id": "masculinity",      "label": "Masculinity",      "description": "…" }   // tag
{ "id": "identity fusion",  "label": "Identity fusion",  "description": "…" }   // tactic
```
> ⚠️ A node's `tags` / `tactics` entries must be **exact `id` matches** against these lists,
> or the filter won't catch them. The current data uses the schema's literal tactic
> phrases as ids (e.g. `"us vs. them framing"`). Pick one convention and keep node values
> identical to the vocabulary `id`s.

## `nodes[]`
```json
{
  "id":            "red_piller",          // slug, unique — referenced by edges
  "name":          "Red Piller",          // display name (also the on-graph label)
  "aka":           "Redpill · TRP",       // aliases, searchable
  "cluster":       "manosphere",          // → clusters[].id  (sets colour)
  "tags":          ["masculinity","conspiracy"],     // → tags[].id
  "tactics":       ["us vs. them framing","identity fusion"],  // → tactics[].id
  "hook":          "What draws people in…",
  "cost":          "What it actually does…",
  "risk_level":    5,                      // int 1–10 → node SIZE + risk meter + risk filter
  "entry_point":   false,                  // true → ring drawn around node
  "terminal":      true,                   // true → node drawn as a SQUARE
  "trap_depth":    4,                       // 1–5, only meaningful when terminal
  "target_age":          "16-30",
  "target_gender":       "male_heavy",      // male_heavy | female_heavy | mixed
  "target_socioeconomic":"mixed",
  "target_psychology":   ["rejection","resentment"],
  "timeline_entry":      "weeks",
  "timeline_deepening":  "months",
  "timeline_terminal":   "N/A",
  "pipeline_to":         ["mgtow","black_pill"],   // informational; edges are authoritative
  "intervention_breaking":    "What might snap someone out…",
  "intervention_alternative": "Healthier path addressing the same need…",
  "intervention_resources":   ["Crisis line","Exit program"],
  "evidence_sources":         ["DOCS/sources.md#manosphere"]
}
```
Visual encodings the viewer derives automatically:
- **colour** ← `cluster` → `clusters[].color`
- **size** ← `risk_level`
- **ring** ← `entry_point: true`
- **square shape** ← `terminal: true`

## `edges[]`
```json
{
  "id":            "red_piller__mgtow",   // "{from}__{to}", double underscore
  "from":          "red_piller",          // → nodes[].id
  "to":            "mgtow",                // → nodes[].id
  "strength":      "high",                 // high | medium | low → edge THICKNESS
  "mechanism":     "What drives the move…",
  "bidirectional": false                   // optional
}
```
- Edges are directed: the arrowhead points `from → to`.
- `strength` sets line thickness (`high` thickest).
- Edges whose `from` or `to` is missing from `nodes[]` are silently dropped — safe, but
  means a typo'd slug just disappears. Validate slugs on export.

## `events[]`  (convergence / scapegoat layer)
The horizontal axis of the graph: news items / manufactured panics that make otherwise
unconnected identities from different clusters **converge on a shared target** (Girard's
scapegoat). Each event is drawn as a **diamond glyph** at the centroid of its participant
nodes, with dashed convergence links from each participant to the glyph. Clicking an event
in the sidebar (or the glyph) opens a dossier panel and dims everything except the crowd.

```json
{
  "id":            "template_convergence",   // slug, unique
  "name":          "The Template Convergence (synthetic archetype)",
  "type":          "scapegoat_convergence",  // enum: scapegoat_convergence
  "status":        "draft",                  // draft | confirmed | …
  "valid_from":    "2026-06-15",
  "last_confirmed":"2026-06-20",
  "tags":          ["scapegoat","mimetic","convergence"],   // → tags[].id
  "mechanisms":    ["mimetic_convergence","dehumanization"], // → tactics[].id
  "priming":       "What had already been seeded before the trigger…",
  "trigger": {
    "date":    "2026-06-15",
    "source":  "Where the claim first surfaced",
    "claim":   "The claim that ignited the crowd",
    "catalyst":"mixed"                       // mixed | real | fabricated | amplified
  },
  "dynamics": {
    "ignition":     "How it first caught fire…",
    "convergence":  "How the different clusters locked onto the same target…",
    "escalation":   "hours",
    "peak_lifespan":"3-7 days",
    "resolution":   "How it burned out / recycled…"
  },
  "participants": {
    "nodes":   ["wellness_conspiracy","crypto_bro","red_piller"],  // → nodes[].id
    "clusters":["conspiracy_collapse","hustle_wealth","manosphere"] // → clusters[].id
  },
  "target": {
    "entity":        "A named person / group / institution",
    "kind":          "person",               // person | group | institution | symbol
    "symbolic_role": "What it stands for in the crowd's story"
  },
  "harm": {
    "to_target":   5,                        // int 1–5
    "to_audience": 3,                        // int 1–5
    "reversibility":2                        // int 1–5 (5 = easily reversible)
  },
  "intervention": {
    "detection_signals": ["Early warning sign…"],
    "countermeasures":   "What disrupts the convergence…"
  },
  "sources": [ { "kind": "report", "ref": "DOCS/sources.md#…" } ]
}
```
- `participants.nodes` must resolve to `nodes[].id`; any that don't are ignored.
- The glyph is **not** part of the force simulation — it sits at the participant centroid,
  so it never disturbs the identity-graph layout.
- `mechanisms` reuse the `tactics[]` vocabulary ids (rendered as pills in the dossier).

---

## Drupal export checklist
1. Emit the seven top-level keys above; UTF-8; arrays may be empty but must exist.
2. Every `node.cluster` resolves to a `clusters[].id`.
3. Every value in `node.tags` / `node.tactics` resolves to a `tags[].id` / `tactics[].id`.
4. Every `edge.from` / `edge.to` resolves to a `nodes[].id`.
5. `risk_level` is an integer 1–10; `entry_point` / `terminal` are booleans.
6. Every `event.participants.nodes` resolves to a `nodes[].id`.
7. Write the result to `graph.json` next to the viewer. Done — reload shows new data.

The viewer fetches with `cache: 'no-store'`, so a hard refresh always gets the latest file.

For a CDN/Drupal-hosted JSON, change the one `fetch('./graph.json'…)` call in
`TRAP Graph.dc.html` to your endpoint URL (CORS must allow the viewer's origin).
