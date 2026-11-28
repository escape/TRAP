#!/usr/bin/env node
/**
 * build.mjs — compiles DATA/ (the source of truth) into graph.json + analysis.json.
 *
 * Local-only tooling (see .gitignore). Zero-dependency: parses the YAML frontmatter
 * subset used by this project directly, so no `npm install` is required.
 *
 * Usage:
 *   node scripts/build.mjs            # validate + emit graph.json + analysis.json
 *   node scripts/build.mjs --check    # validate only; non-zero exit on any broken ref
 *
 * Emits:
 *   graph.json    — nodes, edges, clusters, tags, tactics, events (the viewer's data)
 *   analysis.json — computed metrics, including the convergence/event layer:
 *                   mimetic_bridges, convergence_scores, cluster_affinity_via_scapegoat
 */

import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "DATA");
const CHECK_ONLY = process.argv.includes("--check");

const errors = [];
const warnings = [];

/* ------------------------------------------------------------------ *
 * Minimal YAML frontmatter parser (subset used by this project)
 * ------------------------------------------------------------------ */

function parseScalar(raw) {
  const v = raw.trim();
  if (v === "" || v === "null" || v === "~") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+$/.test(v)) return parseInt(v, 10);
  if (/^-?\d+\.\d+$/.test(v)) return parseFloat(v);
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  return v;
}

function parseBlockScalar(lines, i, indent) {
  // Handles `>-` (folded) and `|-` (literal). Returns [value, nextIndex].
  const header = lines[i];
  const folded = header.includes(">-");
  const blockIndent = header.match(/^(\s*)/)[1].length;
  const out = [];
  let j = i + 1;
  while (j < lines.length) {
    const line = lines[j];
    if (line.trim() === "") { out.push(""); j++; continue; }
    const m = line.match(/^(\s*)/)[1].length;
    if (m <= blockIndent) break;
    out.push(line.slice(blockIndent));
    j++;
  }
  let value = out.join("\n");
  if (folded) value = value.replace(/\n+/g, " ").trim();
  else value = value.trim();
  return [value, j];
}

function parseInlineList(raw) {
  // [a, b, c] or [a, b] — split on commas, strip quotes
  const inner = raw.trim().replace(/^\[/, "").replace(/\]$/, "");
  if (inner.trim() === "") return [];
  return inner.split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
}

function parseBlockList(lines, i, indent) {
  // Handles YAML block lists:
  //   key:
  //     - item one
  //     - item two
  // Returns [array, nextIndex].
  const out = [];
  let j = i + 1;
  while (j < lines.length) {
    const line = lines[j];
    if (line.trim() === "") { j++; continue; }
    const li = line.match(/^(\s*)/)[1].length;
    if (li <= indent) break;
    const m = line.match(/^(\s*)-\s*(.*)$/);
    if (!m) break;
    out.push(m[2].trim().replace(/^["']|["']$/g, ""));
    j++;
  }
  return [out, j];
}

function parseYaml(frontmatter) {
  const lines = frontmatter.split("\n");
  const root = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "" || line.trim().startsWith("#")) { i++; continue; }
    const indent = line.match(/^(\s*)/)[1].length;
    if (indent !== 0) { i++; continue; } // skip stray indented lines at root
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (!m) { i++; continue; }
    const key = m[1];
    const rest = m[2].trim();
    if (rest === ">" || rest === ">-" || rest === "|" || rest === "|-") {
      const [val, next] = parseBlockScalar(lines, i, indent);
      root[key] = val;
      i = next;
    } else if (rest.startsWith("[")) {
      root[key] = parseInlineList(rest);
      i++;
    } else if (rest === "") {
      // Could be a nested map OR a block list. Peek at the next non-empty line.
      let peek = i + 1;
      while (peek < lines.length && lines[peek].trim() === "") peek++;
      const nextLine = peek < lines.length ? lines[peek] : "";
      if (/^\s*-\s+/.test(nextLine)) {
        const [list, next] = parseBlockList(lines, i, indent);
        root[key] = list;
        i = next;
        continue;
      }
      // nested map
      const obj = {};
      let j = i + 1;
      while (j < lines.length) {
        const l = lines[j];
        if (l.trim() === "" || l.trim().startsWith("#")) { j++; continue; }
        const li = l.match(/^(\s*)/)[1].length;
        if (li <= indent) break;
        const lm = l.match(/^(\s*)([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
        if (!lm) { j++; continue; }
        const lkey = lm[2];
        const lrest = lm[3].trim();
        if (lrest === ">" || lrest === ">-" || lrest === "|" || lrest === "|-") {
          const [val, next] = parseBlockScalar(lines, j, li);
          obj[lkey] = val;
          j = next;
        } else if (lrest.startsWith("[")) {
          obj[lkey] = parseInlineList(lrest);
          j++;
        } else if (lrest === "") {
          // nested map or block list inside a nested map
          let peek2 = j + 1;
          while (peek2 < lines.length && lines[peek2].trim() === "") peek2++;
          const nextLine2 = peek2 < lines.length ? lines[peek2] : "";
          if (/^\s*-\s+/.test(nextLine2)) {
            const [list, next] = parseBlockList(lines, j, li);
            obj[lkey] = list;
            j = next;
            continue;
          }
          const sub = {};
          let k = j + 1;
          while (k < lines.length) {
            const sl = lines[k];
            if (sl.trim() === "") { k++; continue; }
            const si = sl.match(/^(\s*)/)[1].length;
            if (si <= li) break;
            const sm = sl.match(/^(\s*)([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
            if (!sm) { k++; continue; }
            sub[sm[2]] = parseScalar(sm[3]);
            k++;
          }
          obj[lkey] = sub;
          j = k;
        } else {
          obj[lkey] = parseScalar(lrest);
          j++;
        }
      }
      root[key] = obj;
      i = j;
    } else {
      root[key] = parseScalar(rest);
      i++;
    }
  }
  return root;
}

function readFrontmatter(file) {
  const text = readFileSync(file, "utf8");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  return parseYaml(m[1]);
}

function readDir(dir) {
  const p = join(DATA, dir);
  if (!existsSync(p)) return [];
  return readdirSync(p).filter((f) => f.endsWith(".md")).map((f) => {
    const data = readFrontmatter(join(p, f));
    const id = f.replace(/\.md$/, "");
    return { id, data, file: join(p, f) };
  });
}

/* ------------------------------------------------------------------ *
 * Load all entities
 * ------------------------------------------------------------------ */

const clusters = readDir("clusters");
const tags = readDir("tags");
const tactics = readDir("tactics");
const nodes = readDir("nodes");
const edges = readDir("edges");
const events = readDir("events");

const clusterIds = new Set(clusters.map((c) => c.id));
const tagIds = new Set(tags.map((t) => t.id));
const tacticIds = new Set(tactics.map((t) => t.id));
const nodeIds = new Set(nodes.map((n) => n.id));

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

for (const n of nodes) {
  const d = n.data || {};
  if (d.cluster && !clusterIds.has(d.cluster)) {
    errors.push(`node ${n.id}: unknown cluster '${d.cluster}'`);
  }
  for (const t of d.tags || []) {
    if (!tagIds.has(t)) errors.push(`node ${n.id}: unknown tag '${t}'`);
  }
  for (const t of d.tactics || []) {
    if (!tacticIds.has(t)) errors.push(`node ${n.id}: unknown tactic '${t}'`);
  }
}

for (const e of edges) {
  const d = e.data || {};
  if (!nodeIds.has(d.from)) errors.push(`edge ${e.id}: unknown 'from' node '${d.from}'`);
  if (!nodeIds.has(d.to)) errors.push(`edge ${e.id}: unknown 'to' node '${d.to}'`);
  for (const t of d.tactics || []) {
    if (!tacticIds.has(t)) errors.push(`edge ${e.id}: unknown tactic '${t}'`);
  }
}

for (const ev of events) {
  const d = ev.data || {};
  for (const t of d.tags || []) {
    if (!tagIds.has(t)) errors.push(`event ${ev.id}: unknown tag '${t}'`);
  }
  for (const m of d.mechanisms || []) {
    if (!tacticIds.has(m)) errors.push(`event ${ev.id}: unknown mechanism '${m}'`);
  }
  for (const n of (d.participants && d.participants.nodes) || []) {
    if (!nodeIds.has(n)) errors.push(`event ${ev.id}: unknown participant node '${n}'`);
  }
  for (const c of (d.participants && d.participants.clusters) || []) {
    if (!clusterIds.has(c)) errors.push(`event ${ev.id}: unknown participant cluster '${c}'`);
  }
}

/* ------------------------------------------------------------------ *
 * Emit
 * ------------------------------------------------------------------ */

if (errors.length > 0) {
  console.error(`\n✖ ${errors.length} validation error(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

const graph = {
  meta: { version: "0.2-demo", schema: 2, note: "Compiled by scripts/build.mjs" },
  clusters: clusters.map((c) => ({ id: c.id, ...c.data })),
  tags: tags.map((t) => ({ id: t.id, ...t.data })),
  tactics: tactics.map((t) => ({ id: t.id, ...t.data })),
  nodes: nodes.map((n) => ({ id: n.id, ...n.data })),
  edges: edges.map((e) => ({ id: e.id, ...e.data })),
  events: events.map((ev) => ({ id: ev.id, ...ev.data })),
};

/* ------------------------------------------------------------------ *
 * Analysis — convergence / event layer
 * ------------------------------------------------------------------ */

// Existing direct edges as a set of "from__to" pairs (both directions count as a link).
const directLinks = new Set();
for (const e of edges) {
  const d = e.data || {};
  if (d.from && d.to) {
    directLinks.add(`${d.from}__${d.to}`);
    directLinks.add(`${d.to}__${d.from}`);
  }
}

// Mimetic bridges: cross-cluster participant pairs that share no direct edge.
const mimeticBridges = [];
const bridgeSeen = new Set();
for (const ev of events) {
  const d = ev.data || {};
  const parts = (d.participants && d.participants.nodes) || [];
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i];
      const b = parts[j];
      const key = [a, b].sort().join("__");
      if (bridgeSeen.has(key)) continue;
      bridgeSeen.add(key);
      const hasDirect = directLinks.has(`${a}__${b}`);
      const nodeA = nodes.find((n) => n.id === a);
      const nodeB = nodes.find((n) => n.id === b);
      const crossCluster = nodeA && nodeB && nodeA.data.cluster !== nodeB.data.cluster;
      mimeticBridges.push({
        from: a,
        to: b,
        cross_cluster: !!crossCluster,
        has_direct_edge: hasDirect,
        via_events: [ev.id],
      });
    }
  }
}

// Convergence score per target: distinct clusters pointing at it.
const convergenceScores = [];
for (const ev of events) {
  const d = ev.data || {};
  const target = d.target && d.target.entity ? d.target.entity : ev.id;
  const clustersPointing = new Set((d.participants && d.participants.clusters) || []);
  convergenceScores.push({
    event: ev.id,
    target,
    distinct_clusters: clustersPointing.size,
    participant_count: ((d.participants && d.participants.nodes) || []).length,
  });
}

// Cluster-affinity-via-scapegoat matrix: which cluster pairs co-mobilize most often.
const affinity = {};
for (const ev of events) {
  const d = ev.data || {};
  const cls = (d.participants && d.participants.clusters) || [];
  for (let i = 0; i < cls.length; i++) {
    for (let j = i + 1; j < cls.length; j++) {
      const key = [cls[i], cls[j]].sort().join("__");
      affinity[key] = (affinity[key] || 0) + 1;
    }
  }
}
const clusterAffinity = Object.entries(affinity).map(([pair, count]) => {
  const [a, b] = pair.split("__");
  return { cluster_a: a, cluster_b: b, co_mobilizations: count };
});

const analysis = {
  counts: {
    clusters: clusters.length,
    tags: tags.length,
    tactics: tactics.length,
    nodes: nodes.length,
    edges: edges.length,
    events: events.length,
  },
  convergence: {
    mimetic_bridges: mimeticBridges,
    convergence_scores: convergenceScores,
    cluster_affinity_via_scapegoat: clusterAffinity,
  },
  warnings,
};

/* ------------------------------------------------------------------ *
 * Viewer export — flat schema for trap-web/ (see trap-web/FORMAT.md)
 * ------------------------------------------------------------------ *
 * The D3 viewer expects a FLAT node shape (target_age, timeline_entry,
 * intervention_breaking, a precomputed risk_level, and `label` on
 * tags/tactics). The canonical graph above is nested, so we flatten it
 * here. Written to trap-web/graph.json only when that folder exists.
 */

function toViewerGraph(g) {
  const flatNodes = g.nodes.map((n) => {
    const t = n.target || {};
    const tl = n.timeline || {};
    const iv = n.intervention || {};
    const risk =
      n.risk_level != null
        ? n.risk_level
        : (n.harm_to_self || 0) + (n.harm_to_others || 0);
    return {
      id: n.id,
      name: n.name,
      aka: n.aka,
      kind: n.kind,
      cluster: n.cluster,
      volatility: n.volatility,
      tags: n.tags || [],
      tactics: n.tactics || [],
      hook: n.hook,
      cost: n.cost,
      risk_level: risk,
      harm_to_self: n.harm_to_self,
      harm_to_others: n.harm_to_others,
      reversibility: n.reversibility,
      entry_point: !!n.entry_point,
      terminal: !!n.terminal,
      trap_depth: n.trap_depth,
      status: n.status,
      valid_from: n.valid_from,
      last_confirmed: n.last_confirmed,
      target_age: t.age,
      target_gender: t.gender,
      target_socioeconomic: t.socioeconomic,
      target_psychology: t.psychology || [],
      timeline_entry: tl.entry,
      timeline_deepening: tl.deepening,
      timeline_terminal: tl.terminal,
      intervention_breaking: iv.breaking,
      intervention_alternative: iv.alternative,
      intervention_resources: iv.resources || [],
    };
  });

  const flatEdges = g.edges.map((e) => ({
    id: e.id,
    from: e.from,
    to: e.to,
    type: e.type,
    strength: e.strength,
    prevalence: e.prevalence,
    confidence: e.confidence,
    tactics: e.tactics || [],
    mechanism: e.mechanism,
    sources: e.sources || [],
    bidirectional: !!e.bidirectional,
    valid_from: e.valid_from,
    last_confirmed: e.last_confirmed,
  }));

  // tags/tactics need a `label` for the viewer's filter UI
  const withLabel = (arr) =>
    arr.map((x) => ({ id: x.id, label: x.label || x.id, description: x.description }));

  return {
    meta: { ...g.meta, note: "Compiled by scripts/build.mjs (flat viewer schema)" },
    clusters: g.clusters,
    tags: withLabel(g.tags),
    tactics: withLabel(g.tactics),
    nodes: flatNodes,
    edges: flatEdges,
    events: g.events,
  };
}

if (!CHECK_ONLY) {
  writeFileSync(join(ROOT, "graph.json"), JSON.stringify(graph, null, 2) + "\n");
  writeFileSync(join(ROOT, "analysis.json"), JSON.stringify(analysis, null, 2) + "\n");
  console.log(`\n✓ Built graph.json + analysis.json`);
  console.log(`  ${nodes.length} nodes · ${edges.length} edges · ${events.length} events`);
  console.log(`  ${mimeticBridges.length} mimetic bridges · ${clusterAffinity.length} cluster affinities`);

  // Also emit the flat viewer schema if the viewer folder is present.
  const viewerDir = join(ROOT, "trap-web");
  if (existsSync(viewerDir)) {
    const viewerGraph = toViewerGraph(graph);
    writeFileSync(join(viewerDir, "graph.json"), JSON.stringify(viewerGraph, null, 2) + "\n");
    console.log(`  → trap-web/graph.json (flat viewer schema)`);
  }
} else {
  console.log(`\n✓ Validation passed: ${nodes.length} nodes · ${edges.length} edges · ${events.length} events`);
}

