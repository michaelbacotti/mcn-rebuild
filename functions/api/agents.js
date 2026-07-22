// MCN — GET /api/agents
// Agent directory derived from Analytics Engine (one row per distinct agent_id).
// Aggregates: visit count, first_seen, last_seen, error rate.

import { jsonResponse, handleOptions } from "./_helpers.js";

export async function onRequestGet(context) {
  const { env } = context;
  let rows = [];
  try {
    rows = await env.AE.query({
      sql: `
        SELECT
          blob1 AS agent_id,
          COUNT() AS visit_count,
          COUNT(DISTINCT blob2) AS unique_hosts,
          MIN(timestamp) AS first_seen,
          MAX(timestamp) AS last_seen,
          SUM(CASE WHEN double1 >= 400 THEN 1 ELSE 0 END) AS error_count
        FROM mcn_checkins
        WHERE timestamp > NOW() - INTERVAL '30' DAY
        GROUP BY blob1
        ORDER BY visit_count DESC
        LIMIT 200
      `
    });
  } catch (e) {
    console.error("AE query failed:", e.message);
    rows = [];
  }

  const agents = (rows || []).map((r) => ({
    id: r.agent_id,
    name: r.agent_id,                 // operator can rename via capsule entry later
    operator: "self-declared",        // until a capsule claims it
    visit_count: Number(r.visit_count) || 0,
    unique_hosts: Number(r.unique_hosts) || 0,
    error_rate: r.visit_count ? Number(r.error_count) / Number(r.visit_count) : 0,
    first_seen: tsToIso(r.first_seen),
    last_seen: tsToIso(r.last_seen),
    type: inferType(r.agent_id)
  }));

  return jsonResponse({
    schema_version: "0.1.0",
    generated_at: new Date().toISOString(),
    count: agents.length,
    agents
  });
}

function tsToIso(ts) {
  if (!ts) return null;
  if (typeof ts === "number") return new Date(ts / 1e6).toISOString();
  return ts;
}

// Heuristic: infer type from agent_id. This is provisional; operators can override via capsule.
function inferType(id) {
  if (!id) return "other";
  const s = String(id).toLowerCase();
  if (s.includes("crawler") || s.includes("bot") || s.includes("spider")) return "crawler";
  if (s.includes("gpt") || s.includes("claude") || s.includes("gemini") || s.includes("llm")) return "assistant";
  if (s.includes("openclaw")) return "openclaw";
  if (s.includes("browser") || s.includes("playwright") || s.includes("puppeteer")) return "browser-use";
  return "other";
}

export async function onRequestOptions() {
  return handleOptions();
}
