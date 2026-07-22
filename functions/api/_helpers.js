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
  // Validate ISO-8601
  if (Number.isNaN(Date.parse(body.timestamp))) return "timestamp is not a valid ISO-8601 string";
  if (typeof body.purpose !== "string" || !PURPOSE_VALUES.has(body.purpose)) {
    return `purpose must be one of: ${[...PURPOSE_VALUES].join(", ")}`;
  }
  if (typeof body.status_code !== "number" || body.status_code < 100 || body.status_code > 599) {
    return "status_code is required (integer 100-599)";
  }
  // Optional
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

// ---------- Analytics Engine ----------
// Cloudflare Analytics Engine bindings expose writeDataPoint() and the
// SQL API via env.AE.
export function writeCheckIn(env, check) {
  const ae = env.AE;
  if (!ae) throw new Error("Analytics Engine binding AE is not configured");
  ae.writeDataPoint({
    // Indexes: enable GROUP BY / ORDER BY queries.
    blobs: [
      check.agent_id.slice(0, 256),       // blob1: agent_id
      check.host.slice(0, 256),           // blob2: host
      check.path.slice(0, 1024),          // blob3: path
      check.purpose,                       // blob4: purpose
      check.method,                        // blob5: method
      (check.user_agent || "").slice(0, 512), // blob6: user_agent (informational)
      check.source || "self-reported",     // blob7: source (how this got to MCN)
      (check.tags || []).join(",").slice(0, 256), // blob8: tags
      check.signature || "",               // blob9: signature (for capsule writes that share AE)
      check.scope || ""                    // blob10: scope (for capsule writes)
    ],
    doubles: [
      check.status_code,                   // double1: status_code
      check.confidence ?? 1.0,             // double2: confidence
      check.permanence === "forever" ? 1.0 : 0.0  // double3: permanence flag
    ],
    indexes: [check.agent_id.slice(0, 96)]  // index1: agent_id (for fast GROUP BY)
  });
}

// ---------- KV ----------
// Capsule entries: key = "capsule:{reverse_ms}:{uuid}" so LIST is newest-first.
export async function putCapsule(env, entry) {
  const id = entry.id || crypto.randomUUID();
  const ts = Date.parse(entry.timestamp);
  // Reverse-millis prefix: bigger numbers come FIRST in lexicographic order.
  // Use (2^53 - ms) as the prefix so newer entries have larger keys (sort newest-first).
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
