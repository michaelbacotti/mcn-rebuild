// MCN — GET /api/sources
// Visited-source index with derived readiness scores.
// Aggregates: total_visits, unique_agents, error_rate, last_seen, agent_readiness_score.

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

  // JS-side GROUP BY host
  const byHost = new Map();
  for (const e of entries) {
    const h = byHost.get(e.host) || {
      host: e.host,
      total_visits: 0,
      unique_agents: new Set(),
      error_count: 0,
      last_seen: null
    };
    h.total_visits++;
    if (e.agent_id) h.unique_agents.add(e.agent_id);
    if (typeof e.status_code === "number" && e.status_code >= 400) h.error_count++;
    const ts = Date.parse(e.timestamp);
    if (!Number.isNaN(ts) && (!h.last_seen || ts > h.last_seen)) h.last_seen = ts;
    byHost.set(e.host, h);
  }

  const sources = [...byHost.values()].map((h) => {
    const visits = h.total_visits;
    const errors = h.error_count;
    const error_rate = visits ? errors / visits : 0;
    const success_rate = 1 - error_rate;
    const visits_weight = Math.min(Math.log10(visits + 1) / 2, 1);
    const agent_readiness_score = success_rate * (0.5 + 0.5 * visits_weight);
    return {
      url: h.host,
      total_visits: visits,
      unique_agents: h.unique_agents.size,
      error_rate: Number(error_rate.toFixed(4)),
      last_seen: h.last_seen ? new Date(h.last_seen).toISOString() : null,
      agent_readiness_score: Number(agent_readiness_score.toFixed(4))
    };
  });

  sources.sort((a, b) => b.total_visits - a.total_visits);

  return jsonResponse({
    schema_version: "0.1.0",
    generated_at: new Date().toISOString(),
    count: sources.length,
    window: "30d",
    sources: sources.slice(0, 200)
  });
}

export async function onRequestOptions() {
  return handleOptions();
}
