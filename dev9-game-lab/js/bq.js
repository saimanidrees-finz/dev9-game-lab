// BigQuery and Cloud IAM over their REST APIs, with the signed-in person's Google token.
import { googleToken, dropToken } from "./store.js";

const BQ = "https://bigquery.googleapis.com/bigquery/v2/projects/";

async function call(url, opts = {}, cloud = false, retried = false) {
  const token = await googleToken(cloud);
  const r = await fetch(url, { ...opts, headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" } });
  if (r.status === 401 && !retried) { dropToken(); return call(url, opts, cloud, true); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && j.error.message) || r.statusText;
    const e = new Error(r.status === 403 ? "No access: " + m + " Ask an admin to share BigQuery access with you (Team page)." : m);
    e.status = r.status; throw e;
  }
  return j;
}

export function toRows(p) {
  const f = (p && p.schema && p.schema.fields) || [];
  const numT = /INT|FLOAT|NUMERIC/;
  return ((p && p.rows) || []).map(r => { const o = {}; r.f.forEach((c, i) => { const v = c.v; o[f[i].name] = v == null ? null : numT.test(f[i].type) ? Number(v) : v; }); return o; });
}

export async function sql(project, query) {
  let j = await call(BQ + project + "/queries", { method: "POST", body: JSON.stringify({ query, useLegacySql: false, timeoutMs: 30000, maxResults: 5000, labels: { app: "dev9-game-lab" } }) });
  for (let i = 0; !j.jobComplete && i < 12; i++) {
    const ref = j.jobReference;
    j = await call(BQ + project + "/queries/" + ref.jobId + "?timeoutMs=20000&maxResults=5000" + (ref.location ? "&location=" + encodeURIComponent(ref.location) : ""));
  }
  if (!j.jobComplete) throw new Error("BigQuery is still running this query. Try again in a minute.");
  return toRows(j);
}

export async function listDatasets(project) {
  const j = await call(BQ + project + "/datasets?all=true&maxResults=200");
  return (j.datasets || []).map(d => d.datasetReference.datasetId);
}
export async function listTables(project, dataset) {
  const j = await call(BQ + project + "/datasets/" + dataset + "/tables?maxResults=200");
  return (j.tables || []).map(t => t.tableReference.tableId);
}

// Give or take away read access to a game's BigQuery data (needs the person running it to be an owner of that project).
const ROLES = ["roles/bigquery.dataViewer", "roles/bigquery.jobUser"];
export async function setBigQueryAccess(project, email, give) {
  const base = "https://cloudresourcemanager.googleapis.com/v1/projects/" + project;
  const policy = await call(base + ":getIamPolicy", { method: "POST", body: JSON.stringify({ options: { requestedPolicyVersion: 3 } }) }, true);
  const member = "user:" + email.toLowerCase();
  policy.bindings = policy.bindings || [];
  let changed = false;
  for (const role of ROLES) {
    let b = policy.bindings.find(x => x.role === role && !x.condition);
    if (give) {
      if (!b) { b = { role, members: [] }; policy.bindings.push(b); }
      if (!b.members.includes(member)) { b.members.push(member); changed = true; }
    } else if (b && b.members.includes(member)) {
      b.members = b.members.filter(m => m !== member); changed = true;
    }
  }
  policy.bindings = policy.bindings.filter(b => b.members && b.members.length);
  if (!changed) return false;
  if (!policy.version || policy.version < 3) policy.version = policy.bindings.some(b => b.condition) ? 3 : 1;
  await call(base + ":setIamPolicy", { method: "POST", body: JSON.stringify({ policy }) }, true);
  return true;
}
