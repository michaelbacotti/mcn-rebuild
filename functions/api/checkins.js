// MCN — GET /api/checkins
// Recent check-in stream from KV (env.CHECKINS), newest first.
// Query params: ?limit=N (default 50, max 500), ?agent_id=...

import {
  jsonResponse,
  handleOptions,
  listCheckIns
} from "./_helpers.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const limit = Math.min(Number(url.searchParams.get("limit") || 50), 500);
  const agentId = url.searchParams.get("agent_id");

  let entries = [];
  try {
    entries = await listCheckIns(env, { limit, agent_id: agentId, sinceDays: 7 });
  } catch (e) {
    return jsonResponse({ error: "failed to read KV: " + e.message }, 500);
  }

  return jsonResponse({
    schema_version: "0.1.0",
    generated_at: new Date().toISOString(),
    count: entries.length,
    window: "7d",
    checkins: entries.map((e) => ({
      agent_id: e.agent_id,
      host: e.host,
      path: e.path,
      method: e.method,
      purpose: e.purpose,
      status_code: e.status_code,
      confidence: e.confidence,
      user_agent: e.user_agent,
      tags: e.tags || [],
      source: e.source,
      timestamp: e.timestamp,
      id: e.id
    }))
  });
}

export async function onRequestOptions() {
  return handleOptions();
}
