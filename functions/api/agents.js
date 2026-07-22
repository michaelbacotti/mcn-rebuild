// MCN — GET /api/agents
// Agent directory derived from KV (env.CHECKINS).
// Aggregates: visit count, first_seen, last_seen, error rate.

import {
  jsonResponse,
  handleOptions,
  listCheckIns
} from "./_helpers.js";

export async function onRequestGet(context) {
  const { env } = context;

  let entries = [];
  try {
    entries = await listCheckIns(env, { sinceDays: 30, limit: 1000 });
  } catch (e) {
    return jsonResponse({ error: "failed to read KV: " + e.message }, 500);
  }

  // JS-side GROUP BY agent_id
  const byAgent = new Map();
  for (const e of entries) {
    const a = byAgent.get(e.agent_id) || {
      agent_id: e.agent_id,
      visit_count: 0,
      unique_hosts: new Set(),
      error_count: 0,
      first_seen: null,
      last_seen: null
    };
    a.visit_count++;
    if (e.host) a.unique_hosts.add(e.host);
    if (typeof e.status_code === "number" && e.status_code >= 400) a.error_count++;
    const ts = Date.parse(e.timestamp);
    if (!Number.isNaN(ts)) {
      if (!a.first_seen || ts < a.first_seen) a.first_seen = ts;
      if (!a.last_seen || ts > a.last_seen) a.last_seen = ts;
    }
    byAgent.set(e.agent_id, a);
  }

  const agents = [...byAgent.values()].map((a) => ({
    id: a.agent_id,
    name: a.agent_id,                  // operator can rename via capsule entry later
    operator: "self-declared",          // until a capsule claims it
    visit_count: a.visit_count,
    unique_hosts: a.unique_hosts.size,
    error_rate: a.visit_count ? Number((a.error_count / a.visit_count).toFixed(4)) : 0,
    first_seen: a.first_seen ? new Date(a.first_seen).toISOString() : null,
    last_seen: a.last_seen ? new Date(a.last_seen).toISOString() : null,
    type: inferType(a.agent_id)
  }));

  agents.sort((a, b) => b.visit_count - a.visit_count);

  return jsonResponse({
    schema_version: "0.1.0",
    generated_at: new Date().toISOString(),
    count: agents.length,
    window: "30d",
    agents: agents.slice(0, 200)
  });
}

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
