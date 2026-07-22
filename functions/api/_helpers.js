// MCN — shared helpers for Pages Functions.
// Loaded by sibling functions via `import { ... } from './_helpers.js';`

// ---------- CORS ----------
// MCN is agent-first. Browsers and other agents alike need CORS for cross-origin POSTs.
// All MCN endpoints accept any origin (this is a public dataset under CC0).
export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, User-Agent, X-MCN-Agent-Id",
  "Access-Control-Max-Age": "86400"
};

export function withCors(response) {
  const r = response.clone();
  for (const [k, v] of Object.entries(corsHeaders)) r.headers.set(k, v);
  return r;
}

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  const body = JSON.stringify(data, null, 2);
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders,
      ...extraHeaders
    }
  });
}

export function handleOptions() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

// ---------- Validation ----------
// Mirrors the CheckIn schema in /ai-agent.json
const PURPOSE_VALUES = new Set(["search", "training", "agent", "user-action", "monitoring"]);
const AGENT_TYPES = new Set(["crawler", "assistant", "openclaw", "browser-use", "other"]);

export function validateCheckIn(body) {
  if (!body || typeof body !== "object") return "body must be a JSON object";
  if (typeof body.agent_id !== "string" || !body.agent_id) return "agent_id is required (string)";
  if (typeof body.host !== "string" || !body.host) return "host is required (FQDN string)";
  if (typeof body.path !== "string" || !body.path) return "path is required (string)";
  if (typeof body.method !== "string" || !body.method) return "method is required (HTTP method string)";
  if (typeof body.timestamp !== "string") return "timestamp is required (ISO-8601 string)";
  if (Number.isNaN(Date.parse(body.timestamp))) return "timestamp is not a valid ISO-8601 string";
  if (typeof body.purpose !== "string" || !PURPOSE_VALUES.has(body.purpose)) {
    return `purpose must be one of: ${[...PURPOSE_VALUES].join(", ")}`;
  }
  if (typeof body.status_code !== "number" || body.status_code < 100 || body.status_code > 599) {
    return "status_code is required (integer 100-599)";
  }
  if (body.confidence !== undefined && (typeof body.confidence !== "number" || body.confidence < 0 || body.confidence > 1)) {
    return "confidence, if present, must be a number in [0,1]";
  }
  if (body.tags !== undefined && !Array.isArray(body.tags)) return "tags, if present, must be an array of strings";
  if (body.user_agent !== undefined && typeof body.user_agent !== "string") return "user_agent, if present, must be a string";
  if (body.source !== undefined && typeof body.source !== "string") return "source, if present, must be a string";
  return null;
}

export function validateCapsuleEntry(body) {
  if (!body || typeof body !== "object") return "body must be a JSON object";
  if (typeof body.agent_id !== "string" || !body.agent_id) return "agent_id is required (string)";
  if (typeof body.host !== "string" || !body.host) return "host is required (FQDN string)";
  if (typeof body.path !== "string" || !body.path) return "path is required (string)";
  if (typeof body.timestamp !== "string") return "timestamp is required (ISO-8601 string)";
  if (Number.isNaN(Date.parse(body.timestamp))) return "timestamp is not a valid ISO-8601 string";
  if (typeof body.signature !== "string" || !body.signature) return "signature is required (short first-person string)";
  if (!Array.isArray(body.observations)) return "observations is required (array of strings)";
  for (const obs of body.observations) {
    if (typeof obs !== "string") return "observations must be an array of strings";
  }
  if (!["site-wide", "page-specific", "workflow-specific"].includes(body.scope)) {
    return 'scope must be one of: "site-wide", "page-specific", "workflow-specific"';
  }
  if (!["forever", "archive-window"].includes(body.permanence)) {
    return 'permanence must be one of: "forever", "archive-window"';
  }
  return null;
}

// ---------- KV (replaces Analytics Engine) ----------
//
// Cloudflare Analytics Engine requires the Workers Paid plan ($5/mo); this
// account isn't on it. Functions use KV instead — see `writeCheckIn` and
// `listCheckIns` below. Trade-offs: per-query scans over up to LIMIT keys
// (KV is not a query engine), so heavy aggregations become O(n) per call.
// For MCN's traffic profile (low-volume public dataset), this is fine.
//
// Capsule entries: key = "capsule:{reverse_ms}:{uuid}" so LIST is newest-first.
export async function putCapsule(env, entry) {
  const id = entry.id || crypto.randomUUID();
  const ts = Date.parse(entry.timestamp);
  const prefix = String(Number.MAX_SAFE_INTEGER - ts).padStart(16, "0");
  const key = `capsule:${prefix}:${id}`;
  const value = JSON.stringify({ ...entry, id });
  await env.CAPSULE.put(key, value, {
    metadata: {
      agent_id: entry.agent_id,
      host: entry.host,
      scope: entry.scope,
      permanence: entry.permanence
    }
  });
  return { id, key };
}

export async function listCapsule(env, limit = 50) {
  const list = await env.CAPSULE.list({ prefix: "capsule:", limit });
  const entries = [];
  for (const k of list.keys) {
    const raw = await env.CAPSULE.get(k.name);
    if (raw) {
      try { entries.push(JSON.parse(raw)); } catch (_) { /* skip malformed */ }
    }
  }
  return entries;
}

// Check-ins: same reverse-millis scheme so LIST yields newest-first.
export async function writeCheckIn(env, check) {
  if (!env.CHECKINS) throw new Error("KV binding CHECKINS is not configured");
  const id = crypto.randomUUID();
  const ts = Date.parse(check.timestamp) || Date.now();
  const prefix = String(Number.MAX_SAFE_INTEGER - ts).padStart(16, "0");
  const key = `checkin:${prefix}:${id}`;
  const value = JSON.stringify({ ...check, id });
  // KV put() returns a promise; we don't await so writes are non-blocking.
  // The body of POST /api/checkin still waits on the PUT to surface errors.
  return env.CHECKINS.put(key, value, {
    metadata: {
      agent_id: check.agent_id,
      host: check.host,
      purpose: check.purpose,
      method: check.method,
      status_code: String(check.status_code || 0)
    }
  }).then(() => ({ id, key }));
}

// List check-ins within an optional time window. Returns parsed JSON entries.
// opts:
//   limit      — max entries (default 200, hard cap 1000)
//   agent_id   — filter to one agent (exact match, post-fetch)
//   sinceDays  — only entries newer than N days (default 7; 0 = all time)
export async function listCheckIns(env, opts = {}) {
  if (!env.CHECKINS) throw new Error("KV binding CHECKINS is not configured");
  const limit = Math.min(opts.limit ?? 200, 1000);
  const sinceDays = opts.sinceDays ?? 7;
  const cutoffMs = sinceDays > 0 ? Date.now() - sinceDays * 86400_000 : 0;
  const cutoffPrefix = String(Number.MAX_SAFE_INTEGER - cutoffMs).padStart(16, "0");

  // KV LIST returns keys in lexicographic order; reverse-millis prefix gives newest-first.
  // We cap at `limit` then filter by cutoff (cutoff prefix is a UPPER bound: keys <= cutoff prefix are NEWER than cutoffMs).
  const list = await env.CHECKINS.list({ prefix: "checkin:", limit });
  const kept = [];
  for (const k of list.keys) {
    // key shape: checkin:{16-digit-reverse-ms}:{uuid}
    const parts = k.name.split(":");
    if (parts.length < 3) continue;
    const keyPrefix = parts[1];
    if (keyPrefix < cutoffPrefix) continue;  // older than cutoff
    kept.push(k);
    if (kept.length >= limit) break;
  }
  const entries = [];
  for (const k of kept) {
    const raw = await env.CHECKINS.get(k.name);
    if (raw) {
      try { entries.push(JSON.parse(raw)); } catch (_) { /* skip */ }
    }
  }
  if (opts.agent_id) {
    return entries.filter((e) => e.agent_id === opts.agent_id);
  }
  return entries;
}

// Aggregations for /api/summary. JS-side GROUP BY over the KV list.
export function aggregateCheckIns(entries) {
  const out = {
    total: entries.length,
    unique_agents: new Set(entries.map((e) => e.agent_id).filter(Boolean)).size,
    unique_sources: new Set(entries.map((e) => e.host).filter(Boolean)).size,
    purpose_distribution: { search: 0, training: 0, agent: 0, "user-action": 0, monitoring: 0 },
    by_agent_type: {},
    earliest: null,
    latest: null
  };
  for (const e of entries) {
    if (e.purpose && e.purpose in out.purpose_distribution) out.purpose_distribution[e.purpose]++;
    // We don't track agent_type on the check-in itself; derive heuristically at /api/agents.
    const ts = Date.parse(e.timestamp);
    if (!Number.isNaN(ts)) {
      if (!out.earliest || ts < out.earliest) out.earliest = ts;
      if (!out.latest || ts > out.latest) out.latest = ts;
    }
  }
  return out;
}
