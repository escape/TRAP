#!/usr/bin/env node
/**
 * serve.mjs — zero-dependency static file server for the TRAP viewer.
 *
 * The D3 viewer (trap-web/) loads ./graph.json with fetch(), which browsers
 * block over file://. This serves the repo root over HTTP so you can open it.
 *
 * Usage:
 *   node scripts/serve.mjs            # serve on :8000, open /trap-web/
 *   node scripts/serve.mjs 3000       # custom port
 *   node scripts/serve.mjs 3000 --no-open
 *
 * Local-only tooling (see .gitignore). No dependencies.
 */

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { join, extname, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const portArg = args.find((a) => /^\d+$/.test(a));
const PORT = portArg ? parseInt(portArg, 10) : 8000;
const OPEN = !args.includes("--no-open");
const VIEWER_PATH = "/trap-web/";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function safeJoin(root, urlPath) {
  // Strip query/hash, decode, normalize, and prevent path traversal.
  const clean = decodeURIComponent(urlPath.split("?")[0].split("#")[0]);
  const rel = normalize(clean).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
  const full = join(root, rel);
  return full.startsWith(root) ? full : root;
}

const server = createServer(async (req, res) => {
  try {
    let filePath = safeJoin(ROOT, req.url === "/" ? VIEWER_PATH : req.url);

    let info = await stat(filePath).catch(() => null);
    if (info && info.isDirectory()) {
      filePath = join(filePath, "index.html");
      info = await stat(filePath).catch(() => null);
    }
    if (!info) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 Not Found");
      return;
    }

    const body = await readFile(filePath);
    const type = MIME[extname(filePath).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    res.end(body);
  } catch (err) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("500 Internal Server Error\n" + (err && err.message ? err.message : ""));
  }
});

server.listen(PORT, () => {
  const url = `http://localhost:${PORT}${VIEWER_PATH}`;
  console.log(`\n  TRAP viewer → ${url}`);
  console.log(`  serving ${ROOT}`);
  console.log(`  (Ctrl+C to stop)\n`);
  if (OPEN) {
    const cmd =
      process.platform === "darwin" ? "open" :
      process.platform === "win32" ? "cmd" : "xdg-open";
    const cmdArgs = process.platform === "win32" ? ["/c", "start", "", url] : [url];
    try {
      spawn(cmd, cmdArgs, { stdio: "ignore", detached: true }).unref();
    } catch {
      /* opening the browser is best-effort */
    }
  }
});
