// The SQL behind every section. Works on any Firebase Analytics export (events_YYYYMMDD tables).
export const ok = {
  project: /^[a-z][a-z0-9-]{4,62}$/,
  dataset: /^[A-Za-z0-9_]{1,200}$/,
  table: /^[A-Za-z0-9_]{1,200}\.[A-Za-z0-9_]{1,300}$/
};
const lit = s => "'" + String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";

export function queries(g, N) {
  const T = "`" + g.project + "." + g.dataset + ".events_*`";
  const F = `_TABLE_SUFFIX BETWEEN FORMAT_DATE('%Y%m%d',DATE_SUB(CURRENT_DATE(),INTERVAL ${N} DAY)) AND FORMAT_DATE('%Y%m%d',CURRENT_DATE())`;
  const DBG = `NOT EXISTS(SELECT 1 FROM UNNEST(event_params) WHERE key='debug_event')`;
  const VAL = k => `(SELECT COALESCE(value.double_value,value.float_value,CAST(value.int_value AS FLOAT64)) FROM UNNEST(event_params) WHERE key='${k}')`;
  const C = g.crash ? "`" + g.project + "." + g.crash + "`" : "";
  return {
    T, F,
    daily: `SELECT event_date d, COUNT(DISTINCT user_pseudo_id) dau, COUNT(DISTINCT IF(event_name='first_open',user_pseudo_id,NULL)) installs, COUNT(DISTINCT IF(event_name='app_remove',user_pseudo_id,NULL)) removes, COUNTIF(event_name='session_start') sessions, ROUND(SUM(IF(event_name='user_engagement',${VAL('engagement_time_msec')},0))/60000,1) minutes, ROUND(SUM(IF(event_name='ad_impression',${VAL('value')},0)),4) ad_rev, COUNT(*) events FROM ${T} WHERE ${F} AND ${DBG} GROUP BY 1 ORDER BY 1`,
    builds: `WITH ev AS (SELECT user_pseudo_id u, PARSE_DATE('%Y%m%d',event_date) d, event_name n, app_info.version v, IF(event_name='user_engagement',${VAL('engagement_time_msec')},0) ms, IF(event_name='ad_impression',${VAL('value')},0) rev FROM ${T} WHERE ${F} AND ${DBG}),
mx AS (SELECT MAX(d) m FROM ev),
act AS (SELECT v, COUNT(DISTINCT u) users, MIN(d) fs, MAX(d) ls FROM ev GROUP BY v),
fo AS (SELECT u, MIN(d) d0, ARRAY_AGG(v ORDER BY d LIMIT 1)[OFFSET(0)] ver FROM ev WHERE n='first_open' GROUP BY u),
ret AS (SELECT fo.u, MAX(IF(ev.d=DATE_ADD(fo.d0,INTERVAL 1 DAY),1,0)) r1, MAX(IF(ev.d=DATE_ADD(fo.d0,INTERVAL 3 DAY),1,0)) r3, MAX(IF(ev.d=DATE_ADD(fo.d0,INTERVAL 7 DAY),1,0)) r7, SUM(ev.ms)/60000 mins, COUNTIF(ev.n='ad_impression') ads, SUM(ev.rev) rev, MAX(IF(ev.n='app_remove',1,0)) rm FROM fo JOIN ev ON ev.u=fo.u GROUP BY fo.u),
coh AS (SELECT ver, COUNT(*) installs, COUNTIF(d0<=DATE_SUB(m,INTERVAL 1 DAY)) n1, SUM(IF(d0<=DATE_SUB(m,INTERVAL 1 DAY),r1,0)) k1, COUNTIF(d0<=DATE_SUB(m,INTERVAL 3 DAY)) n3, SUM(IF(d0<=DATE_SUB(m,INTERVAL 3 DAY),r3,0)) k3, COUNTIF(d0<=DATE_SUB(m,INTERVAL 7 DAY)) n7, SUM(IF(d0<=DATE_SUB(m,INTERVAL 7 DAY),r7,0)) k7, AVG(rm) uninstall, APPROX_QUANTILES(mins,2)[OFFSET(1)] med_min, AVG(ads) ads, SUM(rev)/COUNT(*) rev_install FROM fo JOIN ret USING(u) CROSS JOIN mx GROUP BY ver)
SELECT act.v, act.users, FORMAT_DATE('%Y-%m-%d',fs) first_seen, FORMAT_DATE('%Y-%m-%d',ls) last_seen, IFNULL(installs,0) installs, SAFE_DIVIDE(k1,n1) d1, n1, SAFE_DIVIDE(k3,n3) d3, n3, SAFE_DIVIDE(k7,n7) d7, n7, uninstall, med_min, ads, rev_install FROM act LEFT JOIN coh ON coh.ver=act.v ORDER BY fs DESC, users DESC LIMIT 12`,
    health: `SELECT * FROM (SELECT COUNT(DISTINCT event_name) names, MIN(event_date) first_day, MAX(event_date) last_day, COUNTIF(EXISTS(SELECT 1 FROM UNNEST(event_params) WHERE key='debug_event')) debug_events, COUNTIF(EXISTS(SELECT 1 FROM UNNEST(event_params) WHERE key='firebase_error')) error_events, COUNTIF(app_info.version IS NULL) no_version, COUNT(*) events, COUNT(DISTINCT user_pseudo_id) users, STRING_AGG(DISTINCT platform) platforms FROM ${T} WHERE ${F}) CROSS JOIN (SELECT MAX(k) max_names_player, COUNTIF(k>=400) near_limit FROM (SELECT COUNT(DISTINCT event_name) k FROM ${T} WHERE ${F} GROUP BY user_pseudo_id))`,
    top: `SELECT event_name name, COUNT(*) n, COUNT(DISTINCT user_pseudo_id) users FROM ${T} WHERE ${F} AND ${DBG} GROUP BY 1 ORDER BY users DESC LIMIT 40`,
    shifts: (a, b) => `WITH ev AS (SELECT user_pseudo_id u, event_name n, app_info.version v FROM ${T} WHERE ${F} AND ${DBG} AND app_info.version IN (${lit(a)},${lit(b)})), us AS (SELECT v, COUNT(DISTINCT u) users FROM ev GROUP BY v), en AS (SELECT n, v, COUNT(*) c, COUNT(DISTINCT u) uu FROM ev GROUP BY n, v) SELECT n name, SUM(IF(v=${lit(a)},uu,0)) ua, SUM(IF(v=${lit(b)},uu,0)) ub, SUM(IF(v=${lit(a)},c,0)) ca, SUM(IF(v=${lit(b)},c,0)) cb, ANY_VALUE((SELECT users FROM us WHERE v=${lit(a)})) na, ANY_VALUE((SELECT users FROM us WHERE v=${lit(b)})) nb FROM en GROUP BY n`,
    crashBy: `SELECT application.display_version v, COUNTIF(is_fatal) crashes, COUNT(DISTINCT IF(is_fatal,installation_uuid,NULL)) crash_users, COUNTIF(NOT is_fatal) nonfatal FROM ${C} WHERE event_timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL ${N} DAY) GROUP BY 1 ORDER BY 2 DESC LIMIT 12`,
    crashTop: `SELECT issue_title title, application.display_version v, COUNT(*) n, COUNT(DISTINCT installation_uuid) users FROM ${C} WHERE event_timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL ${N} DAY) AND is_fatal GROUP BY 1,2 ORDER BY users DESC LIMIT 10`
  };
}

// Turn per-build event counts into the "what changed" list.
export function shiftRows(rows) {
  const out = rows.map(r => {
    const na = r.na || 0, nb = r.nb || 0, sa = na ? r.ua / na : 0, sb = nb ? r.ub / nb : 0;
    return { name: r.name, sa, sb, d: sa - sb, pa: r.ua ? r.ca / r.ua : 0, pb: r.ub ? r.cb / r.ub : 0, ua: r.ua, ub: r.ub, na, nb, kind: r.ub === 0 ? "new" : r.ua === 0 ? "gone" : "" };
  }).filter(r => Math.max(r.ua, r.ub) >= 5);
  const moved = out.filter(r => !r.kind).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 25);
  const fresh = out.filter(r => r.kind === "new").sort((x, y) => y.ua - x.ua).slice(0, 8);
  const gone = out.filter(r => r.kind === "gone" && r.sb >= .05).sort((x, y) => y.ub - x.ub).slice(0, 8);
  return [...moved, ...fresh, ...gone];
}

// Newest build, and the build to compare it with (the newest older one with at least 30 players).
export function pickVersions(b) {
  const a = b[0] && b[0].v; const other = b.slice(1); const big = other.find(x => x.users >= 30) || other[0];
  return [a, big && big.v];
}
