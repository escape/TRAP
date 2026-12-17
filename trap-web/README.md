# TRAP — Tribal Algorithms & Pipelines (web viewer)

An interactive directed-graph viewer for the [TRAP](https://github.com/escape/TRAP)
dataset: algorithmically promoted identities (nodes) and the escalation pathways
between them (edges). Built with [D3.js](https://d3js.org/). No framework, no build
step — three static files plus a data file.

![force / flow graph with filter rail and detail panel]

## What's here

```
trap-web/
├── index.html      ← markup shell
├── styles.css      ← all styling (clinical, neutral; cluster colours carry meaning)
├── app.js          ← the viewer logic (D3 force/flow, filters, detail panel, export)
├── graph.json      ← the data (THE file you regenerate to update the graph)
├── FORMAT.md       ← exact JSON contract for graph.json (e.g. from Drupal)
└── README.md
```

## Features

- **Force** layout (organic) and **Flow** layout (entry → terminal escalation columns)
- Node **colour = cluster**, **size = risk**, a **ring** for entry points, a **square** for terminal nodes
- Edge **thickness = transition strength**, directed arrows
- Filter by **cluster, tag, tactic, minimum risk, entry/terminal**; free-text **search**
- Click a node → **detail panel** (hook, cost, tactics, demographics, timeline, intervention,
  and clickable up/downstream connections); selecting highlights the pipeline path
- **Events · convergence** rail: click a convergence/scapegoat event → a **diamond glyph**
  appears at the centroid of its participant identities, dashed links show the crowd
  converging on the shared target, everything else dims, and a **dossier panel** opens
  (trigger, priming, dynamics, target, harm, mechanisms, detection signals, countermeasures).
  **Replay convergence ▸** animates the priming → trigger → convergence → expulsion cycle.
- **Export** the current filtered view, a single node, or a single event, as JSON
- Zoom / pan / Fit


## Run it locally

`app.js` loads `graph.json` with `fetch()`, which browsers block over `file://`.
So serve the folder over HTTP. From the repository root:

```bash
npm run build   # regenerate trap-web/graph.json from DATA/ (flat viewer schema)
npm run serve   # → http://localhost:8000/trap-web/  (opens your browser)
```

`npm run serve` is a zero-dependency Node static server (`scripts/serve.mjs`); pass a
port or `--no-open` to customise it, e.g. `node scripts/serve.mjs 3000 --no-open`.

Any other static server works too:

```bash
cd trap-web && python3 -m http.server 8000   # → http://localhost:8000
npx serve .                                   # …or Node
```

> **Note:** `trap-web/graph.json` is a build artifact — `npm run build` regenerates it
> from `DATA/` in the flat schema documented in FORMAT.md. Don't hand-edit it.

```bash
# Update remote (temp)
scp -i ~/.ssh/deployment_key.txt -r trap-web/* ubuntu@xxx.xxx.xxx.xxx:/var/www/xxx.xxx.org/
```

## Update the data

Replace `graph.json`. Nothing else changes — reload the page.
The file is fetched with `cache: "no-store"`, so a refresh always gets the latest.
The required shape is documented in **FORMAT.md** (seven top-level keys:
`meta, clusters, tags, tactics, nodes, edges, events`). Generate it from your Drupal
export or a CI script over the repo's `DATA/*` markdown.


To load data from a remote URL instead of the local file, change the one line in
`app.js`:

```js
const r = await fetch("./graph.json", { cache: "no-store" });
// → e.g. fetch("https://your-drupal-site/api/trap-graph", { cache: "no-store" })
```
(The remote endpoint must send CORS headers allowing the viewer's origin.)

## Deploy (free) on GitHub Pages

1. Create a repo and push these files (you can put them at the repo root, or keep the
   `trap-web/` folder).
2. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**,
   pick `main` and the folder (`/root` or `/docs`).
3. Your site is live at `https://<user>.github.io/<repo>/`.

> Tip for project pages: if you deploy from a subfolder, the relative paths here
> (`./graph.json`, `app.js`, `styles.css`) all keep working — no config needed.

Other one-click static hosts work the same way: **Netlify**, **Cloudflare Pages**,
**Vercel** — point them at the folder, no build command, output directory = the folder.

## Developing further

Everything is plain HTML/CSS/JS, so it's easy to extend or hand to an assistant:

- **`app.js`** is organized into clear sections: data indexing, sidebar, graph init,
  flow layout, filtering, selection/highlight, detail panel, export.
- The visual encodings live in the small helpers at the top
  (`radius`, `clusterColor`, `strokeFor`, `riskColor`).
- Filtering is centralized: `visibleSet()` computes which nodes pass; `applyFilters()`
  shows/hides and reframes; `refresh()` ties filters + chrome together.

Ideas for v2: cluster hull overlays, deep-linkable selected node (URL hash),
a legend for the risk colour scale, server-driven data, or a search-as-you-type
dropdown.

## License

Inherit the dataset's license (see the TRAP repository). Code here is yours to adapt.
