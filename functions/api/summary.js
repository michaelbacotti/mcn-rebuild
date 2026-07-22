// MCN — GET /api/summary
// Aggregate counts (total check-ins, unique agents, total sources, total capsule entries).
// Reads from KV (env.CHECKINS) + KV (env.CAPSULE).

import {
  jsonResponse,
  handleOptions,
  listCheckIns,
  listCapsule,
  aggregateCheckIns
} from "./_helpers.js";

export async function onRequestGet(context) {
  return aggregate(context.env);
}

export async function onRequestOptions() {
  return handleOptions();
}

export async function onRequest() {
  return new Response("Method Not Allowed", { status: 405 });
}

async function aggregate(env) {
  const windowDays = 7;

  let entries = [];
  try {
    entries = await listCheckIns(env, { sinceDays: windowDays, limit: 1000 });
  } catch (e) {
    console.error("CHECKINS read failed:", e.message);
  }

  const agg = aggregateCheckIns(entries);

  // Capsule count via KV
  let total_capsule_entries = 0;
  try {
    const list = await env.CAPSULE.list({ prefix: "capsule:", limit: 1000 });
    total_capsule_entries = list.keys.length;
  } catch (e) { /* empty */ }

  return jsonResponse({
    schema_version: "0.1.0",
    generated_at: new Date().toISOString(),
    total_checkins: agg.total,
    unique_agents: agg.unique_agents,
    unique_sources: agg.unique_sources,
    total_capsule_entries,
    purpose_distribution: agg.purpose_distribution,
    window: {
      days: windowDays,
      since: new Date(Date.now() - windowDays * 86400_000).toISOString(),
      until: new Date().toISOString()
    },
    earliest_seen: agg.earliest ? new Date(agg.earliest).toISOString() : null,
    latest_seen: agg.latest ? new Date(agg.latest).toISOString() : null
  });
}
