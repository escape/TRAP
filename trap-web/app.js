/* TRAP — Identity Pipeline Graph
   Vanilla D3 viewer. Loads ./graph.json at runtime; no build step, no framework.
   See FORMAT.md for the data contract. */

(function () {
  "use strict";

  // ---------- state ----------
  const state = {
    mode: "force",
    selectedId: null,
    filters: {
      q: "",
      clusters: new Set(),
      tags: new Set(),
      tactics: new Set(),
      minRisk: 1,
      entryOnly: false,
      terminalOnly: false,
    },
  };

  // data + derived indexes (filled on load)
  let data, nodes, edges, events;
  let clusterById = {}, tacticById = {}, tagById = {}, nodeById = {}, eventById = {};
  let outAdj = {}, inAdj = {}, edgeKey = {};
  let visible = null; // Set of visible node ids

  // event overlay state
  let activeEvent = null;   // id of the currently shown event, or null
  let eventSel = null;      // d3 selection of event glyphs
  let convSel = null;       // d3 selection of convergence links
  let eventG = null;        // <g> holding event glyphs + convergence links
  let eventCrowd = null;    // Set of participant node ids (for re-applying focus dimming)

  // d3 handles
  let svg, gRoot, zoom, sim, linkSel, nodeSel, W, H;
  let svgReady = false;


  // DOM refs
  const $ = (id) => document.getElementById(id);
  const els = {};

  // ---------- helpers ----------
  const radius = (d) => 7 + (d.risk_level || 1) * 1.05;
  const clusterColor = (d) => (clusterById[d.cluster] && clusterById[d.cluster].color) || "#9a988f";
  const strokeFor = (s) => (s === "high" ? 3 : s === "medium" ? 1.8 : 0.9);
  const riskColor = (r) => (r >= 8 ? "#b6453c" : r >= 5 ? "#c98a1d" : "#5a8a5a");
  const tacticLabel = (id) => (tacticById[id] ? tacticById[id].label : id);
  const genderLabel = (g) => ({ male_heavy: "Male-heavy", female_heavy: "Female-heavy", mixed: "Mixed" })[g] || g || "—";
  const edgeStrength = (a, b) => (edgeKey[a + ">" + b] ? edgeKey[a + ">" + b].strength : "—");
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // ---------- boot ----------
  async function boot() {
    cacheEls();
    let loaded = null;
    try {
      const r = await fetch("./graph.json", { cache: "no-store" });
      if (r.ok) loaded = await r.json();
    } catch (e) { /* shown below */ }
    if (!loaded || !loaded.nodes) {
      els.loading.textContent = "Could not load graph.json — serve this folder over HTTP (see README).";
      return;
    }
    data = loaded;
    indexData();
    els.loading.hidden = true;
    buildSidebar();
    wireChrome();
    initGraph();
    refresh();
    applyMode();
  }

  function cacheEls() {
    [
      "counts", "fitBtn", "exportViewBtn", "modeSeg", "search", "resetBtn",
      "clusterList", "tagList", "tacticList", "eventList", "riskSlider", "riskVal",
      "entryToggle", "terminalToggle", "graph", "status", "zoomInBtn",
      "zoomOutBtn", "empty", "clearEmptyBtn", "loading", "panel", "panelInner",
    ].forEach((id) => (els[id] = $(id)));
  }

  function indexData() {
    clusterById = {}; (data.clusters || []).forEach((c) => (clusterById[c.id] = c));
    tacticById = {}; (data.tactics || []).forEach((t) => (tacticById[t.id] = t));
    tagById = {}; (data.tags || []).forEach((t) => (tagById[t.id] = t));
    events = (data.events || []).map((e) => Object.assign({}, e));
    eventById = {}; events.forEach((e) => (eventById[e.id] = e));
    nodes = data.nodes.map((n) => Object.assign({}, n));
    nodeById = {}; nodes.forEach((n) => (nodeById[n.id] = n));

    edges = (data.edges || [])
      .filter((e) => nodeById[e.from] && nodeById[e.to])
      .map((e) => Object.assign({}, e, { source: e.from, target: e.to }));
    outAdj = {}; inAdj = {}; edgeKey = {};
    edges.forEach((e) => {
      (outAdj[e.from] = outAdj[e.from] || []).push(e.to);
      (inAdj[e.to] = inAdj[e.to] || []).push(e.from);
      edgeKey[e.from + ">" + e.to] = e;
    });
  }

  // ---------- sidebar ----------
  function buildSidebar() {
    // clusters
    els.clusterList.innerHTML = "";
    data.clusters.forEach((c) => {
      const count = data.nodes.filter((n) => n.cluster === c.id).length;
      const b = document.createElement("button");
      b.className = "cluster-row";
      b.innerHTML =
        '<span class="swatch" style="background:' + c.color + '"></span>' +
        '<span class="name">' + esc(c.name) + "</span>" +
        '<span class="count">' + count + "</span>";
      b.addEventListener("click", () => toggleSet("clusters", c.id, b));
      els.clusterList.appendChild(b);
    });

    // tags
    els.tagList.innerHTML = "";
    data.tags.forEach((t) => {
      const b = document.createElement("button");
      b.className = "chip";
      b.textContent = t.label;
      b.addEventListener("click", () => toggleSet("tags", t.id, b));
      els.tagList.appendChild(b);
    });

    // tactics
    els.tacticList.innerHTML = "";
    data.tactics.forEach((t) => {
      const b = document.createElement("button");
      b.className = "check-row";
      b.innerHTML = '<span class="box"></span><span class="label">' + esc(t.label) + "</span>";
      b.addEventListener("click", () => {
        toggleSet("tactics", t.id, b);
        b.querySelector(".box").textContent = state.filters.tactics.has(t.id) ? "✓" : "";
      });
      els.tacticList.appendChild(b);
    });

    // events (convergence / scapegoat layer)
    els.eventList.innerHTML = "";
    if (!events.length) {
      els.eventList.innerHTML = '<div class="event-row" style="cursor:default;color:#a09e96">none yet</div>';
    }
    events.forEach((ev) => {
      const b = document.createElement("button");
      b.className = "event-row";
      b.dataset.event = ev.id;
      const n = (ev.participants && ev.participants.nodes || []).length;
      b.innerHTML =
        '<span class="dia"></span>' +
        '<span class="name">' + esc(ev.name) + "</span>" +
        '<span class="count">' + n + " nodes</span>";
      b.addEventListener("click", () => toggleEvent(ev.id, b));
      els.eventList.appendChild(b);
    });
  }

  function toggleEvent(id, btn) {
    if (activeEvent === id) { clearEvent(); return; }
    clearEvent();
    activeEvent = id;
    btn.classList.add("active");
    els.eventList.querySelectorAll(".event-row").forEach((r) => r.classList.toggle("active", r.dataset.event === id));
    showEvent(id);
  }

  function clearEvent() {
    activeEvent = null;
    eventCrowd = null;
    if (eventG) eventG.style("display", "none");
    if (els.eventList) els.eventList.querySelectorAll(".event-row").forEach((r) => r.classList.remove("active"));
    if (state.selectedId) applyHighlight(); else applyFilters(false);
  }

  // ---------- event overlay (convergence / scapegoat) ----------
  function eventParticipants(ev) {
    return (ev.participants && ev.participants.nodes || []).filter((id) => nodeById[id]);
  }

  function showEvent(id) {
    const ev = eventById[id];
    if (!ev || !eventG) return;
    const parts = eventParticipants(ev);
    if (!parts.length) return;

    // opening an event takes over the panel + focus from any selected node
    if (state.selectedId) closePanel();

    // remember the participating crowd so the focus dimming can be re-applied
    eventCrowd = new Set(parts);

    // dim everything except the participating crowd (the "all against one" focus)
    nodeSel.attr("opacity", (d) => (eventCrowd.has(d.id) ? 1 : 0.08)).attr("pointer-events", "all");
    linkSel.attr("opacity", 0.05).attr("stroke", "#cecbc3").attr("marker-end", "url(#arrow)");

    // convergence links: participant -> event (dashed, animated, cluster-coloured)
    const convData = parts.map((pid) => ({ pid, ev }));
    convSel = eventG.selectAll("path.conv").data(convData, (d) => d.pid).join("path")
      .attr("class", "conv")
      .attr("stroke", (d) => clusterColor(nodeById[d.pid]))
      .attr("stroke-width", 1.6)
      .attr("stroke-dasharray", "5 4")
      .attr("fill", "none")
      .attr("opacity", 0.85);

    // event glyph: a diamond (not an identity), dark neutral, pulsing
    eventSel = eventG.selectAll("g.event-glyph").data([ev]).join("g")
      .attr("class", "event-glyph")
      .style("cursor", "pointer")
      .on("click", (evt, d) => { evt.stopPropagation(); renderEventPanel(d.id); });

    eventSel.selectAll("*").remove();
    eventSel.append("path")
      .attr("d", "M0,-13 L13,0 L0,13 L-13,0 Z")
      .attr("fill", "#1b1c1e").attr("stroke", "#fbfaf8").attr("stroke-width", 1.5);
    eventSel.append("circle")
      .attr("r", 20).attr("fill", "none").attr("stroke", "#1b1c1e")
      .attr("stroke-width", 1).attr("opacity", 0.35)
      .attr("class", "event-pulse");
    eventSel.append("text")
      .text((d) => (d.trigger && d.trigger.claim ? d.trigger.claim.slice(0, 60) : d.name))
      .attr("text-anchor", "middle").attr("dy", -20)
      .attr("font-family", 'monospace,monospace').attr("font-size", "9px")
      .attr("fill", "#1b1c1e").attr("pointer-events", "none")
      .attr("paint-order", "stroke").attr("stroke", "#f4f3f0").attr("stroke-width", "3px");

    eventG.style("display", null);
    positionEvent(ev, parts);
    renderEventPanel(id);
    setTimeout(fitView, 60);
  }

  function positionEvent(ev, parts) {
    // centroid of the participant nodes = the shared point the crowd converges on
    let sx = 0, sy = 0, n = 0;
    parts.forEach((pid) => { const d = nodeById[pid]; if (d.x != null) { sx += d.x; sy += d.y; n++; } });
    if (!n) return;
    const cx = sx / n, cy = sy / n;
    eventSel.attr("transform", "translate(" + cx + "," + cy + ")");
    convSel.attr("d", (d) => {
      const p = nodeById[d.pid];
      if (p.x == null) return "";
      const dr = Math.sqrt((cx - p.x) ** 2 + (cy - p.y) ** 2) * 1.6;
      return "M" + p.x + "," + p.y + "A" + dr + "," + dr + " 0 0,1 " + cx + "," + cy;
    });
  }

  function renderEventPanel(id) {
    const ev = eventById[id];
    if (!ev) return;
    const tr = ev.trigger || {}, dy = ev.dynamics || {}, tg = ev.target || {},
          hm = ev.harm || {}, iv = ev.intervention || {};
    const mechs = (ev.mechanisms || []).map((m) => '<span class="pill">' + esc(tacticLabel(m)) + "</span>").join("");
    const tags = (ev.tags || []).map((t) => '<span class="pill round">' + esc(tagById[t] ? tagById[t].label : t) + "</span>").join("");
    const signals = (iv.detection_signals || []).map((s) => '<div class="event-signal">' + esc(s) + "</div>").join("");
    const srcs = (ev.sources || []).map((s) => '<div class="event-src"><span class="kind">' + esc(s.kind || "") + "</span> · " + esc(s.ref) + "</div>").join("");
    const parts = eventParticipants(ev);
    const partRows = parts.map((pid) => {
      const m = nodeById[pid], cc = clusterById[m.cluster] || {};
      return (
        '<button class="event-participant" data-go="' + esc(pid) + '">' +
        '<span class="c-dot" style="background:' + (cc.color || "#9a988f") + '"></span>' +
        '<span class="c-name">' + esc(m.name) + "</span>" +
        '<span class="c-cluster">' + esc(cc.name || m.cluster) + "</span></button>"
      );
    }).join("");

    const dynSteps =
      (dy.ignition ? '<div class="step ignition"><span class="dot"></span><div><div class="t">Ignition</div><div class="v">' + esc(dy.ignition) + "</div></div></div>" : "") +
      (dy.convergence ? '<div class="step convergence"><span class="dot"></span><div><div class="t">Convergence</div><div class="v">' + esc(dy.convergence) + "</div></div></div>" : "") +
      (dy.resolution ? '<div class="step resolution"><span class="dot"></span><div><div class="t">Resolution</div><div class="v">' + esc(dy.resolution) + "</div></div></div>" : "");

    els.panelInner.innerHTML =
      '<div class="panel-body">' +
        '<div class="panel-top">' +
          '<span class="event-badge"><span class="b-dia"></span><span class="t">CONVERGENCE EVENT</span></span>' +
          '<button class="close" id="panelClose">✕</button>' +
        "</div>" +
        "<h2>" + esc(ev.name) + "</h2>" +
        '<div class="aka">' + esc(ev.status || "") + (ev.valid_from ? " · " + esc(ev.valid_from) : "") + "</div>" +
        '<div class="tag-row">' + tags + "</div>" +
        '<div class="section-label">Trigger</div>' +
        '<div class="event-trigger">' +
          (tr.date ? '<div class="row"><span class="k">Date</span><span class="v">' + esc(tr.date) + "</span></div>" : "") +
          (tr.source ? '<div class="row"><span class="k">Source</span><span class="v">' + esc(tr.source) + "</span></div>" : "") +
          (tr.catalyst ? '<div class="row"><span class="k">Catalyst</span><span class="v">' + esc(tr.catalyst) + "</span></div>" : "") +
          (tr.claim ? '<div class="row"><span class="k">Claim</span><span class="v claim">' + esc(tr.claim) + "</span></div>" : "") +
        "</div>" +
        (ev.priming ? '<div class="section-label">Priming</div><div class="field"><p>' + esc(ev.priming) + "</p></div>" : "") +
        (dynSteps ? '<div class="section-label">Dynamics</div><div class="event-dyn">' + dynSteps + "</div>" : "") +
        '<div class="section-label">Target</div>' +
        '<div class="event-target">' +
          '<span class="muted">Entity</span><span class="v">' + esc(tg.entity) + "</span>" +
          '<span class="muted">Kind</span><span class="v">' + esc(tg.kind) + "</span>" +
          '<span class="muted">Symbolic role</span><span class="v">' + esc(tg.symbolic_role) + "</span>" +
        "</div>" +
        '<div class="section-label">Harm</div>' +
        '<div class="event-harm">' +
          '<div class="cell"><div class="t">To target</div><div class="v red">' + (hm.to_target != null ? hm.to_target + "/5" : "—") + "</div></div>" +
          '<div class="cell"><div class="t">To audience</div><div class="v">' + (hm.to_audience != null ? hm.to_audience + "/5" : "—") + "</div></div>" +
          '<div class="cell"><div class="t">Reversibility</div><div class="v green">' + (hm.reversibility != null ? hm.reversibility + "/5" : "—") + "</div></div>" +
        "</div>" +
        '<div class="section-label">Mechanisms</div><div class="tag-row">' + mechs + "</div>" +
        '<div class="section-label red">Detection signals</div>' + signals +
        '<div class="section-label green">Countermeasures</div>' +
        (iv.countermeasures ? '<div class="event-counter">' + esc(iv.countermeasures) + "</div>" : "") +
        (parts.length ? '<div class="section-label">Converging identities</div><div>' + partRows + "</div>" : "") +
        '<button class="replay-btn" id="replayBtn">Replay convergence ▸</button>' +
        (srcs ? '<div class="section-label">Sources</div>' + srcs : "") +
        '<div class="divider"></div>' +
        '<button class="export-node" id="exportEventBtn">Export this event as JSON ↓</button>' +
      "</div>";

    els.panel.classList.add("open");
    els.panel.setAttribute("aria-hidden", "false");
    $("panelClose").addEventListener("click", closePanelAndClear);
    $("exportEventBtn").addEventListener("click", () => exportEvent(ev.id));
    const rb = $("replayBtn");
    if (rb) rb.addEventListener("click", () => replayEvent(ev.id));
    els.panelInner.querySelectorAll("[data-go]").forEach((b) =>
      b.addEventListener("click", () => selectNode(b.dataset.go))
    );
  }

  function replayEvent(id) {
    const ev = eventById[id];
    if (!ev || !eventSel || !convSel) return;
    const parts = eventParticipants(ev);
    // priming: crowd dims
    nodeSel.transition().duration(600).attr("opacity", (d) => (parts.includes(d.id) ? 0.35 : 0.08));
    // trigger: glyph ignites (pulse)
    eventSel.select(".event-pulse")
      .transition().duration(400).attr("r", 34).attr("opacity", 0.7)
      .transition().duration(400).attr("r", 20).attr("opacity", 0.35);
    // convergence: links draw in one by one
    convSel.attr("opacity", 0).transition().delay((d, i) => 700 + i * 220).duration(500).attr("opacity", 0.85);
    // peak + expulsion: crowd brightens, then disperses back to normal
    setTimeout(() => {
      nodeSel.transition().duration(500).attr("opacity", (d) => (parts.includes(d.id) ? 1 : 0.08));
    }, 700 + parts.length * 220 + 400);
    setTimeout(() => {
      convSel.transition().duration(700).attr("opacity", 0.15);
    }, 700 + parts.length * 220 + 900);
  }

  function exportEvent(id) {
    const ev = data.events.find((x) => x.id === id);
    if (ev) downloadJSON(ev, id + ".json");
  }

  function toggleSet(key, id, btn) {
    const set = state.filters[key];
    if (set.has(id)) { set.delete(id); btn.classList.remove("active"); }
    else { set.add(id); btn.classList.add("active"); }
    refresh();
  }

  // ---------- chrome wiring ----------
  function wireChrome() {
    els.search.addEventListener("input", (e) => { state.filters.q = e.target.value; refresh(); });
    els.riskSlider.addEventListener("input", (e) => {
      state.filters.minRisk = +e.target.value;
      els.riskVal.textContent = e.target.value;
      refresh();
    });
    els.entryToggle.addEventListener("click", () => {
      state.filters.entryOnly = !state.filters.entryOnly;
      els.entryToggle.classList.toggle("active", state.filters.entryOnly);
      refresh();
    });
    els.terminalToggle.addEventListener("click", () => {
      state.filters.terminalOnly = !state.filters.terminalOnly;
      els.terminalToggle.classList.toggle("active", state.filters.terminalOnly);
      refresh();
    });
    els.resetBtn.addEventListener("click", resetFilters);
    els.clearEmptyBtn.addEventListener("click", resetFilters);

    els.modeSeg.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => setMode(b.dataset.mode));
    });
    els.fitBtn.addEventListener("click", fitView);
    els.exportViewBtn.addEventListener("click", exportView);
    els.zoomInBtn.addEventListener("click", () => d3.select(els.graph).transition().duration(220).call(zoom.scaleBy, 1.4));
    els.zoomOutBtn.addEventListener("click", () => d3.select(els.graph).transition().duration(220).call(zoom.scaleBy, 0.71));
    window.addEventListener("resize", debounce(onResize, 200));
    els.modeSeg.querySelectorAll("button").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === state.mode);
    });
  }

  function resetFilters() {
    state.filters.q = "";
    state.filters.clusters.clear();
    state.filters.tags.clear();
    state.filters.tactics.clear();
    state.filters.minRisk = 1;
    state.filters.entryOnly = false;
    state.filters.terminalOnly = false;
    els.search.value = "";
    els.riskSlider.value = 1;
    els.riskVal.textContent = "1";
    els.entryToggle.classList.remove("active");
    els.terminalToggle.classList.remove("active");
    els.clusterList.querySelectorAll(".active").forEach((e) => e.classList.remove("active"));
    els.tagList.querySelectorAll(".active").forEach((e) => e.classList.remove("active"));
    els.tacticList.querySelectorAll(".active").forEach((e) => { e.classList.remove("active"); const box = e.querySelector(".box"); if (box) box.textContent = ""; });
    closePanel();
    refresh();
  }

  // ---------- graph ----------
  function initGraph() {
    const rect = els.graph.getBoundingClientRect();
    W = rect.width || 900; H = rect.height || 620;
    svg = d3.select(els.graph).attr("viewBox", "0 0 " + W + " " + H);
    svg.selectAll("*").remove();

    const defs = svg.append("defs");
    const mk = (id, color) =>
      defs.append("marker").attr("id", id).attr("viewBox", "0 -5 10 10")
        .attr("refX", 19).attr("refY", 0).attr("markerWidth", 5.5).attr("markerHeight", 5.5)
        .attr("orient", "auto").append("path").attr("d", "M0,-4.5L9,0L0,4.5").attr("fill", color);
    mk("arrow", "#c2c0b8"); mk("arrowHi", "#2a2b2d");

    gRoot = svg.append("g");
    const linkG = gRoot.append("g").attr("fill", "none");
    const nodeG = gRoot.append("g");
    eventG = gRoot.append("g").attr("class", "event-layer").style("display", "none");

    zoom = d3.zoom().scaleExtent([0.25, 4]).on("zoom", (ev) => gRoot.attr("transform", ev.transform));

    svg.call(zoom).on("dblclick.zoom", null);
    svg.on("click", closePanelAndClear);

    linkSel = linkG.selectAll("path").data(edges).join("path")
      .attr("stroke", "#cecbc3").attr("stroke-width", (d) => strokeFor(d.strength))
      .attr("stroke-linecap", "round").attr("marker-end", "url(#arrow)").attr("opacity", 0.85);

    nodeSel = nodeG.selectAll("g").data(nodes).join("g").style("cursor", "pointer").call(makeDrag());

    nodeSel.append(function (d) {
      return document.createElementNS("http://www.w3.org/2000/svg", d.terminal ? "rect" : "circle");
    }).each(function (d) {
      const s = d3.select(this), r = radius(d);
      if (d.terminal) { const w = r * 1.85; s.attr("x", -w / 2).attr("y", -w / 2).attr("width", w).attr("height", w).attr("rx", 3); }
      else { s.attr("r", r); }
      s.attr("fill", clusterColor(d)).attr("stroke", "#fbfaf8").attr("stroke-width", 1.5);
    });

    nodeSel.filter((d) => d.entry_point).append("circle")
      .attr("r", (d) => radius(d) + 4.5).attr("fill", "none")
      .attr("stroke", (d) => clusterColor(d)).attr("stroke-width", 1.5)
      .attr("opacity", 0.5).attr("pointer-events", "none");

    nodeSel.append("text").text((d) => d.name)
      .attr("text-anchor", "middle").attr("dy", (d) => radius(d) + 13)
      .attr("font-family", 'monospace,monospace').attr("font-size", "9.5px")
      .attr("fill", "#54524b").attr("pointer-events", "none")
      .attr("paint-order", "stroke").attr("stroke", "#f4f3f0").attr("stroke-width", "3.2px");

    nodeSel.on("click", (ev, d) => { ev.stopPropagation(); selectNode(d.id); })
      .on("mouseenter", (ev, d) => { if (!state.selectedId) hover(d.id); })
      .on("mouseleave", () => { if (!state.selectedId) hover(null); });

    sim = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(edges).id((d) => d.id).distance((d) => (d.strength === "high" ? 70 : 105)).strength(0.35))
      .force("charge", d3.forceManyBody().strength(-360))
      .force("center", d3.forceCenter(W / 2, H / 2))
      .force("collide", d3.forceCollide().radius((d) => radius(d) + 16))
      .on("tick", ticked);

    svgReady = true;
    setTimeout(fitView, 750);
  }

  function ticked() {
    if (!linkSel) return;
    linkSel.attr("d", (d) => {
      const sx = d.source.x, sy = d.source.y, tx = d.target.x, ty = d.target.y;
      const dr = Math.sqrt((tx - sx) ** 2 + (ty - sy) ** 2) * 2.4;
      return "M" + sx + "," + sy + "A" + dr + "," + dr + " 0 0,1 " + tx + "," + ty;
    });
    nodeSel.attr("transform", (d) => "translate(" + d.x + "," + d.y + ")");
    // keep the event glyph pinned to the moving participant centroid
    if (activeEvent && eventSel && convSel) {
      const ev = eventById[activeEvent];
      if (ev) positionEvent(ev, eventParticipants(ev));
    }
  }


  function makeDrag() {
    return d3.drag()
      .on("start", (ev, d) => { if (!ev.active) sim.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
      .on("drag", (ev, d) => { d.fx = ev.x; d.fy = ev.y; })
      .on("end", (ev, d) => { if (!ev.active) sim.alphaTarget(0); if (state.mode !== "flow") { d.fx = null; d.fy = null; } });
  }

  // ---------- flow mode ----------
  let layer = {}, maxLayer = 1;
  function computeLayers() {
    layer = {}; nodes.forEach((n) => (layer[n.id] = 0));
    for (let i = 0; i < nodes.length; i++) {
      let changed = false;
      edges.forEach((e) => { if (layer[e.to] < layer[e.from] + 1) { layer[e.to] = layer[e.from] + 1; changed = true; } });
      if (!changed) break;
    }
    maxLayer = Math.max(1, Math.max.apply(null, Object.values(layer)));
  }
  const layerX = (d) => { const m = 90; return m + (layer[d.id] / maxLayer) * (W - m * 2); };

  function setMode(mode) {
    if (state.mode === mode) return;
    state.mode = mode;
    els.modeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
    applyMode();
    updateStatus();
  }

  function applyMode() {
    if (!sim) return;
    if (state.mode === "flow") {
      computeLayers();
      nodes.forEach((d) => { d.fx = null; d.fy = null; });
      sim.force("center", null);
      sim.force("charge", d3.forceManyBody().strength(-140));
      sim.force("x", d3.forceX(layerX).strength(0.92));
      sim.force("y", d3.forceY(H / 2).strength(0.045));
      sim.force("link").strength(0.04);
    } else {
      sim.force("x", null); sim.force("y", null);
      sim.force("center", d3.forceCenter(W / 2, H / 2));
      sim.force("charge", d3.forceManyBody().strength(-360));
      sim.force("link").strength(0.35);
    }
    sim.alpha(0.9).restart();
    setTimeout(fitView, 850);
  }

  // ---------- filtering ----------
  function visibleSet() {
    const f = state.filters, q = f.q.trim().toLowerCase(), vis = new Set();
    nodes.forEach((n) => {
      let ok = true;
      if (q) ok = (n.name + " " + (n.aka || "") + " " + n.id).toLowerCase().indexOf(q) >= 0;
      if (ok && f.clusters.size) ok = f.clusters.has(n.cluster);
      if (ok && f.tags.size) ok = (n.tags || []).some((t) => f.tags.has(t));
      if (ok && f.tactics.size) ok = (n.tactics || []).some((t) => f.tactics.has(t));
      if (ok && (n.risk_level || 0) < f.minRisk) ok = false;
      if (ok && f.entryOnly && !n.entry_point) ok = false;
      if (ok && f.terminalOnly && !n.terminal) ok = false;
      if (ok) vis.add(n.id);
    });
    return vis;
  }

  function applyFilters(reframe) {
    if (!svgReady) return;
    const vis = visibleSet();
    visible = vis;
    nodeSel.style("display", (d) => (vis.has(d.id) ? null : "none")).attr("opacity", 1).attr("pointer-events", "all");
    linkSel.style("display", (d) => (vis.has(d.source.id) && vis.has(d.target.id) ? null : "none"))
      .attr("opacity", 0.85).attr("stroke", "#cecbc3").attr("marker-end", "url(#arrow)");
    // if an event is active, re-apply its focus dimming on top of the filter reset
    if (activeEvent && eventCrowd) {
      nodeSel.attr("opacity", (d) => (eventCrowd.has(d.id) ? 1 : 0.08));
      linkSel.attr("opacity", 0.05).attr("stroke", "#cecbc3").attr("marker-end", "url(#arrow)");
    }
    if (reframe && vis.size) setTimeout(fitView, 60);
  }

  // restore whichever persistent focus is active: selected node → active event → default full view
  function applyFocus() {
    if (!svgReady) return;
    if (state.selectedId) { applyHighlight(); return; }
    if (activeEvent && eventCrowd) {
      nodeSel.attr("opacity", (d) => (eventCrowd.has(d.id) ? 1 : 0.08)).attr("pointer-events", "all");
      linkSel.attr("opacity", 0.05).attr("stroke", "#cecbc3").attr("marker-end", "url(#arrow)");
      return;
    }
    applyFilters(false);
  }

  // master refresh: filters + chrome
  function refresh() {
    applyFilters(true);
    updateChrome();
    if (state.selectedId) applyHighlight();
  }

  function updateChrome() {
    const f = state.filters;
    const total = data.nodes.length;
    const vcount = visible ? visible.size : total;
    els.counts.innerHTML = "<b>" + vcount + "</b>/" + total + " identities · <b>" + data.edges.length + "</b> pipelines";
    const active =
      f.clusters.size + f.tags.size + f.tactics.size +
      (f.q.trim() ? 1 : 0) + (f.minRisk > 1 ? 1 : 0) + (f.entryOnly ? 1 : 0) + (f.terminalOnly ? 1 : 0);
    els.resetBtn.textContent = active ? "reset · " + active : "reset all";
    els.resetBtn.classList.toggle("active", active > 0);
    els.empty.hidden = !(visible && visible.size === 0);
    updateStatus();
  }

  function updateStatus() {
    const total = data.nodes.length;
    const vcount = visible ? visible.size : total;
    els.status.textContent =
      "showing " + vcount + " of " + total + " · " +
      (state.mode === "flow" ? "flow mode — entry → terminal" : "force mode — drag to explore");
  }

  // ---------- selection / highlight ----------
  function reach(id, dir) {
    const adj = dir === "out" ? outAdj : inAdj;
    const seen = new Set([id]), stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      (adj[cur] || []).forEach((nx) => { if (!seen.has(nx)) { seen.add(nx); stack.push(nx); } });
    }
    return seen;
  }

  function selectNode(id) { state.selectedId = id; renderPanel(id); applyHighlight(); }
  function closePanel() { state.selectedId = null; els.panel.classList.remove("open"); els.panel.setAttribute("aria-hidden", "true"); }
  function closePanelAndClear() { closePanel(); clearEvent(); applyFilters(false); updateChrome(); }

  function applyHighlight() {
    if (!svgReady) return;
    const id = state.selectedId;
    if (!id) { applyFilters(false); return; }
    const down = reach(id, "out"), up = reach(id, "in");
    const hot = new Set([...down, ...up]);
    nodeSel.attr("opacity", (d) => (hot.has(d.id) ? 1 : 0.08)).attr("pointer-events", "all");
    linkSel
      .attr("opacity", (d) => {
        const onDown = down.has(d.source.id) && down.has(d.target.id);
        const onUp = up.has(d.source.id) && up.has(d.target.id);
        return onDown || onUp ? 1 : 0.05;
      })
      .attr("stroke", (d) => (down.has(d.source.id) && down.has(d.target.id) ? "#2a2b2d" : "#cecbc3"))
      .attr("marker-end", (d) => (down.has(d.source.id) && down.has(d.target.id) ? "url(#arrowHi)" : "url(#arrow)"));
    nodeSel.filter((d) => d.id === id).raise();
  }

  function hover(id) {
    if (!svgReady) return;
    if (!id) { applyFocus(); return; }
    const nb = new Set([id, ...(outAdj[id] || []), ...(inAdj[id] || [])]);
    const vis = visible || visibleSet();
    nodeSel.attr("opacity", (d) => (!vis.has(d.id) ? 0.06 : nb.has(d.id) ? 1 : 0.22));
    linkSel.attr("opacity", (d) => (d.source.id === id || d.target.id === id ? 1 : 0.06))
      .attr("stroke", (d) => (d.source.id === id ? "#2a2b2d" : "#cecbc3"))
      .attr("marker-end", (d) => (d.source.id === id ? "url(#arrowHi)" : "url(#arrow)"));
  }

  // ---------- detail panel ----------
  function renderPanel(id) {
    const n = nodeById[id];
    if (!n) return;
    const c = clusterById[n.cluster] || {};
    const color = c.color || "#9a988f";

    const tactics = (n.tactics || []).map((t) => '<span class="pill">' + esc(tacticLabel(t)) + "</span>").join("");
    const psych = (n.target_psychology || []).map((p) => '<span class="pill round">' + esc(p) + "</span>").join("");
    const resources = (n.intervention_resources || []).map((r) => '<span class="resource">' + esc(r) + "</span>").join("");

    const connRow = (tid, strength) => {
      const m = nodeById[tid], cc = clusterById[m.cluster] || {};
      return (
        '<button class="conn" data-go="' + esc(tid) + '">' +
        '<span class="c-dot" style="background:' + (cc.color || "#9a988f") + '"></span>' +
        '<span class="c-name">' + esc(m.name) + "</span>" +
        '<span class="c-strength strength-' + strength + '">' + strength + "</span></button>"
      );
    };
    const down = (outAdj[n.id] || []).map((tid) => connRow(tid, edgeStrength(n.id, tid))).join("");
    const up = (inAdj[n.id] || []).map((sid) => connRow(sid, edgeStrength(sid, n.id))).join("");

    const entryBadge = n.entry_point ? '<span class="badge entry"><span class="g"></span>ENTRY POINT</span>' : "";
    const terminalBadge = n.terminal ? '<span class="badge terminal"><span class="g"></span>TERMINAL · depth ' + (n.trap_depth || "—") + "/5</span>" : "";

    els.panelInner.innerHTML =
      '<div class="panel-body">' +
        '<div class="panel-top">' +
          '<span class="cluster-badge" style="background:' + color + '14;border:1px solid ' + color + '">' +
            '<span class="b-dot" style="background:' + color + '"></span>' +
            '<span class="t">' + esc(c.name || n.cluster) + "</span></span>" +
          '<button class="close" id="panelClose">✕</button>' +
        "</div>" +
        "<h2>" + esc(n.name) + "</h2>" +
        '<div class="aka">' + esc(n.aka || "") + "</div>" +
        '<div class="badges">' + entryBadge + terminalBadge + "</div>" +
        '<div class="risk"><span class="lbl">Risk</span>' +
          '<div class="track"><div class="fill" style="width:' + (Math.max(1, Math.min(10, n.risk_level)) * 10) + "%;background:" + riskColor(n.risk_level) + '"></div></div>' +
          '<span class="val">' + n.risk_level + "/10</span></div>" +
        '<div class="field"><div class="k hook">↳ The hook</div><p>' + esc(n.hook) + "</p></div>" +
        '<div class="field"><div class="k cost">↳ The cost</div><p>' + esc(n.cost) + "</p></div>" +
        '<div class="divider"></div>' +
        '<div class="section-label">Deception tactics</div><div class="tag-row">' + tactics + "</div>" +
        '<div class="section-label">Targets</div>' +
        '<div class="targets">' +
          '<span class="muted">Age</span><span class="v">' + esc(n.target_age) + "</span>" +
          '<span class="muted">Gender</span><span class="v">' + esc(genderLabel(n.target_gender)) + "</span>" +
          '<span class="muted">Economic</span><span class="v">' + esc(n.target_socioeconomic) + "</span>" +
        "</div>" +
        '<div class="tag-row">' + psych + "</div>" +
        '<div class="section-label">Timeline</div>' +
        '<div class="timeline">' +
          '<div class="cell"><div class="t">Entry</div><div class="v">' + esc(n.timeline_entry) + "</div></div>" +
          '<div class="cell"><div class="t">Deepen</div><div class="v">' + esc(n.timeline_deepening) + "</div></div>" +
          '<div class="cell"><div class="t">Terminal</div><div class="v">' + esc(n.timeline_terminal) + "</div></div>" +
        "</div>" +
        '<div class="section-label green">⤿ Intervention</div>' +
        '<div class="interv"><span class="muted">Breaking point — </span><span class="v">' + esc(n.intervention_breaking) + "</span></div>" +
        '<div class="interv"><span class="muted">Healthier path — </span><span class="v">' + esc(n.intervention_alternative) + "</span></div>" +
        '<div class="resources">' + resources + "</div>" +
        '<div class="divider"></div>' +
        (up ? '<div class="section-label">↑ Reached from</div><div class="conn-list">' + up + "</div>" : "") +
        (down ? '<div class="section-label red">↓ Pipelines to</div><div class="conn-list">' + down + "</div>" : "") +
        '<button class="export-node" id="exportNodeBtn">Export this node as JSON ↓</button>' +
      "</div>";

    els.panel.classList.add("open");
    els.panel.setAttribute("aria-hidden", "false");
    $("panelClose").addEventListener("click", closePanelAndClear);
    $("exportNodeBtn").addEventListener("click", () => exportNode(n.id));
    els.panelInner.querySelectorAll("[data-go]").forEach((b) =>
      b.addEventListener("click", () => selectNode(b.dataset.go))
    );
  }

  // ---------- view ----------
  function fitView() {
    if (!svgReady || !nodes.length) return;
    const set = nodes.filter((d) => !visible || visible.has(d.id));
    const pts = set.length ? set : nodes;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    pts.forEach((d) => { if (d.x < x0) x0 = d.x; if (d.y < y0) y0 = d.y; if (d.x > x1) x1 = d.x; if (d.y > y1) y1 = d.y; });
    if (!isFinite(x0)) return;
    const pad = 70, bw = x1 - x0 + pad * 2, bh = y1 - y0 + pad * 2;
    const k = Math.min(2, Math.max(0.3, Math.min(W / bw, H / bh)));
    const tx = W / 2 - (k * (x0 + x1)) / 2, ty = H / 2 - (k * (y0 + y1)) / 2;
    d3.select(els.graph).transition().duration(550).call(zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(k));
  }

  function onResize() {
    if (!svgReady) return;
    const rect = els.graph.getBoundingClientRect();
    W = rect.width; H = rect.height;
    svg.attr("viewBox", "0 0 " + W + " " + H);
    if (state.mode === "force") sim.force("center", d3.forceCenter(W / 2, H / 2));
    sim.alpha(0.3).restart();
    setTimeout(fitView, 400);
  }

  // ---------- export ----------
  function downloadJSON(obj, name) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }
  function exportView() {
    const ids = visible || new Set(nodes.map((n) => n.id));
    downloadJSON({
      meta: { exported: new Date().toISOString(), of: "filtered view", count: ids.size },
      clusters: data.clusters,
      nodes: data.nodes.filter((n) => ids.has(n.id)),
      edges: data.edges.filter((e) => ids.has(e.from) && ids.has(e.to)),
    }, "trap-view.json");
  }
  function exportNode(id) {
    const n = data.nodes.find((x) => x.id === id);
    if (n) downloadJSON(n, id + ".json");
  }

  // ---------- util ----------
  function debounce(fn, ms) { let t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }

  document.addEventListener("DOMContentLoaded", boot);
})();
