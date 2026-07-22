// MCN — GET /api/sources
// Visited-source index with derived readiness scores.
// Aggregates: total_visits, unique_agents, error_rate, last_seen, agent_readiness_score.

import { jsonResponse, handleOptions } from "./_helpers.js";

export async function onRequestGet(context) {
  const { env } = context;
  let rows = [];
  try {
    rows = await env.AE.query({
      sql: `
        SELECT
          blob2 AS host,
          COUNT() AS total_visits,
          COUNT(DISTINCT blob1) AS unique_agents,
          SUM(CASE WHEN double1 >= 400 THEN 1 ELSE 0 END) AS error_count,
          MAX(timestamp) AS last_seen
        FROM mcn_checkins
        WHERE timestamp > NOW() - INTERVAL '30' DAY
        GROUP BY blob2
        ORDER BY total_visits DESC
        LIMIT 200
      `
    });
  } catch (e) {
    console.error("AE query failed:", e.message);
    rows = [];
  }

  const sources = (rows || []).map((r) => {
    const visits = Number(r.total_visits) || 0;
    const errors = Number(r.error_count) || 0;
    const error_rate = visits ? errors / visits : 0;
    // Readiness = success rate, weighted by log(visits) to discount single-visit sources.
    const success_rate = 1 - error_rate;
    const visits_weight = Math.min(Math.log10(visits + 1) / 2, 1);  // 0..1
    const agent_readiness_score = success_rate * (0.5 + 0.5 * visits_weight);
    return {
      url: r.host,
      total_visits: visits,
      unique_agents: Number(r.unique_agents) || 0,
      error_rate: Number(error_rate.toFixed(4)),
      last_seen: tsToIso(r.last_seen),
      agent_readiness_score: Number(agent_readiness_score.toFixed(4))
    };
  });

  return jsonResponse({
    schema_version: "0.1.0",
    generated_at: new Date().toISOString(),
    count: sources.length,
    sources
  });
}

function tsToIso(ts) {
  if (!ts) return null;
  if (typeof ts === "number") return new Date(ts / 1e6).toISOString();
  return ts;
}

export async function onRequestOptions() {
  return handleOptions();
}
