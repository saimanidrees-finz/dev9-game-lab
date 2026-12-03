// Claude API from the browser, with a read-only SQL tool so Claude can check the data itself.
import { sql } from "./bq.js";
import { queries } from "./queries.js";

export async function ask({ key, model, system, messages, game, onStep, maxQueries = 6 }) {
  if (!key) throw new Error("Add a Claude API key in Settings first.");
  const tools = [{
    name: "run_sql",
    description: "Run one read-only BigQuery GoogleSQL SELECT on this game's Firebase Analytics export and get up to 100 rows back.",
    input_schema: { type: "object", properties: { sql: { type: "string", description: "GoogleSQL SELECT or WITH query" } }, required: ["sql"] }
  }];
  let calls = 0;
  const run = async q => {
    if (++calls > maxQueries) throw new Error("Query limit reached. Answer with what you have.");
    if (!/^\s*(with|select)\b/i.test(q || "")) throw new Error("Only SELECT or WITH queries are allowed.");
    if (/events_\*/.test(q) && !/_TABLE_SUFFIX/i.test(q)) throw new Error("Add a _TABLE_SUFFIX filter to limit cost.");
    onStep && onStep("Running query " + calls + "…");
    const rows = await sql(game.project, q);
    return { rows: rows.slice(0, 100), total_rows: rows.length };
  };
  const msgs = messages.map(m => ({ role: m.role, content: m.content }));
  for (let turn = 0; turn < 12; turn++) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 8000, system, messages: msgs, tools })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error("Claude API: " + ((j.error && j.error.message) || r.status));
    msgs.push({ role: "assistant", content: j.content });
    const uses = (j.content || []).filter(b => b.type === "tool_use");
    if (j.stop_reason !== "tool_use" || !uses.length) return (j.content || []).filter(b => b.type === "text").map(b => b.text).join("\n").trim();
    const results = [];
    for (const u of uses) {
      try { results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(await run(u.input && u.input.sql)) }); }
      catch (e) { results.push({ type: "tool_result", tool_use_id: u.id, content: String(e.message || e), is_error: true }); }
    }
    msgs.push({ role: "user", content: results });
    onStep && onStep("Thinking…");
  }
  throw new Error("Claude took too many steps. Try a narrower question.");
}

export function systemPrompt(game, snap) {
  const Q = queries(game, snap ? snap.days : 14);
  return `You are a senior mobile game analyst for team dev9.
Game: ${game.name}. Team notes about its events: ${game.notes || "(none)"}
Data source: Firebase Analytics export in BigQuery, table ${Q.T}. Events with a debug_event parameter are test devices: leave them out.
Schema: event_date STRING 'YYYYMMDD', event_timestamp INT64 micros, event_name, event_params ARRAY<STRUCT<key STRING, value STRUCT<string_value, int_value, float_value, double_value>>>, user_pseudo_id, app_info.version, platform, geo.country, device.mobile_model_name. Ad revenue is the 'value' param of ad_impression.${game.crash ? `\nCrashlytics table: \`${game.project}.${game.crash}\` (event_timestamp, is_fatal, issue_id, issue_title, application.display_version, installation_uuid).` : ""}
You can call run_sql with one read-only GoogleSQL query. Every query on events_* MUST filter _TABLE_SUFFIX (e.g. ${Q.F}). Aggregate and LIMIT 50; never select raw rows. Use queries only when they settle a question.
Build metrics are measured on players who installed on that build; d1/d3/d7 only count installs old enough (n1/n3/n7). Treat builds with under 100 installs as too small to judge, and say so.
Snapshot of the last ${snap ? snap.days : "?"} days:
${JSON.stringify(snap || {}).slice(0, 60000)}`;
}

export const REPORT_SHAPE = `Write the build health report. Reply with ONLY one JSON object, no prose around it:
{"verdict":"healthy|watch|problem","headline":"one sentence, the main finding with a number","latest_build":{"version":"","summary":"2-3 sentences: is it better or worse than the previous build and why"},"issues":[{"severity":"major|minor","title":"","evidence":"the numbers","fix":"what to change in the game"}],"suggestions":[{"title":"","why":"","how":""}],"good_news":[""],"data_fixes":["changes to analytics events that would make the next report better"]}
Be concrete: cite numbers, builds, days, levels and event names. No generic advice. At most 6 issues and 5 suggestions.`;

export function parseReport(text) {
  const m = (text || "").match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : ""); } catch (e) { return { verdict: "watch", headline: "Claude replied in free text", raw: text }; }
}
