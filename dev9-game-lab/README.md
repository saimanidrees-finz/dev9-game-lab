# dev9 Game Lab

A web dashboard for the dev9 team's games. You add a game and connect its Firebase Analytics data (exported to BigQuery). The dashboard then:

- shows daily players, installs, uninstalls, play time and ad revenue;
- compares every build: day 1/3/7 return rate, uninstalls, ads, revenue;
- lists which events changed most in the newest build;
- checks data health (Firebase's 500-event-name limit, test devices, logging errors, stale exports);
- shows crashes per build (if the Crashlytics export is on);
- has **Claude write a report**: verdict, major issues in the latest build, fixes, suggested updates. Claude can run its own read-only queries while it writes;
- lets you **ask Claude questions** about a game;
- **shares by email**: admins add teammates on the Team page, and can give them BigQuery read access in the same step.

It is a static site: no server. It runs on **GitHub Pages** (free), keeps the team's games, reports and members in **Firebase** (free Spark plan), reads data from **BigQuery** with each person's own Google sign-in, and calls the **Claude API** from the browser.

```
Browser (GitHub Pages)
 ├─ Google sign-in (Firebase Auth) ─ who you are, and a token for BigQuery
 ├─ Firestore ─ team members, games, saved data, reports   (rules in firestore.rules)
 ├─ BigQuery REST API ─ each game's Firebase Analytics export
 └─ Claude API ─ reports and answers
```

## Set up (about 20 minutes, once)

### 1. Create the dashboard's Firebase project
1. Go to https://console.firebase.google.com → **Add project** → name it e.g. `dev9-game-lab`. Analytics isn't needed. Stay on the free Spark plan.
2. **Build → Authentication → Get started → Google → Enable.** Set a support email and save.
3. **Build → Firestore Database → Create database** (production mode, any region).
4. **Firestore → Rules**: paste `firestore.rules` from this repo, change `you@example.com` to your email (lowercase), **Publish**.

### 2. Connect the code to it
1. Firebase → **Project settings → General → Your apps → Web app (</>)**, register it (no hosting needed), and copy the `firebaseConfig` object.
2. Paste it into `js/config.js`, and put your email in `ownerEmails` (same as in the rules).

### 3. Allow Google sign-in with BigQuery access
The dashboard asks Google for permission to run BigQuery queries as the signed-in person.
1. Open https://console.cloud.google.com and pick the **same project** as step 1.
2. **APIs & Services → Library**: enable **BigQuery API** and **Cloud Resource Manager API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform → Audience / Data access):
   - If your team uses Google Workspace, choose **Internal**: everyone in your domain can sign in, no review.
   - Otherwise choose **External** and leave it in **Testing**. Add each teammate's email under **Test users** (up to 100). Google shows them an "unverified app" notice the first time; that's expected for an internal tool.
   - Under **Data access / Scopes**, add `.../auth/bigquery` and `.../auth/cloud-platform` (the second is only used by admins to share BigQuery access).

### 4. Put it on GitHub Pages
1. Create a GitHub repo (it can be private if your plan allows Pages on private repos), and push these files to `main`.
2. Repo → **Settings → Pages → Build and deployment → Deploy from a branch → main / (root)**. After a minute your link is `https://<user-or-org>.github.io/<repo>/`.
3. Firebase → **Authentication → Settings → Authorized domains → Add domain**: `<user-or-org>.github.io`.

### 5. First run
1. Open the link, **Sign in with Google**.
2. **Settings**: paste a Claude API key from https://console.anthropic.com (saved in your browser only). As an admin you can also **Share this key with the team**, so others don't need their own.
3. **+ Add game**: name, the game's Firebase project ID, then **Find** to pick its `analytics_…` dataset. Add the Crashlytics table if you export it.
4. **Fetch data**, then **Analyze with Claude**.

## Sharing with your team
**Team** page → enter an email → pick Member or Admin → tick the game projects they should be able to query → **Add to team**. The dashboard:
- adds them to the team list (Firestore rules let them in);
- gives them `BigQuery Data Viewer` + `BigQuery Job User` on the ticked Google Cloud projects (you need to be an owner of those projects; Google asks you once for permission).

Then send them the link. If your sign-in screen is in Testing (step 3), add them as a Test user too. **Remove** takes them off the team and removes the BigQuery roles again.

| | Member | Admin | Owner (config.js) |
|---|---|---|---|
| View games, fetch data, run Claude, ask questions | ✓ | ✓ | ✓ |
| Add and edit games | ✓ | ✓ | ✓ |
| Delete games, add/remove people, share the Claude key | | ✓ | ✓ |

## Costs
- GitHub Pages, Firebase Spark and Firestore: free at this size.
- BigQuery: each fetch reads roughly 100 MB per game; 1 TB a month is free. Queries always filter by date to stay cheap.
- Claude API: billed to the key used, typically a few cents per report.

## Security notes
- Data access is enforced by Google: someone can only query a game's BigQuery data if they have IAM access to that project, and only open the dashboard if they are on the team list (Firestore rules).
- A Claude key typed in Settings stays in that browser (localStorage). A key shared with the team is stored in Firestore and readable by every team member. Use a key with a spending limit.
- The `firebaseConfig` in `js/config.js` is not a secret; Firebase web keys are meant to be public.

## Files
| File | What it does |
|---|---|
| `index.html`, `css/app.css` | The page |
| `js/app.js` | Views, rendering, actions |
| `js/queries.js` | All the SQL (works with any Firebase Analytics export) |
| `js/bq.js` | BigQuery and IAM calls |
| `js/claude.js` | Claude API calls, report format, the `run_sql` tool |
| `js/store.js` | Google sign-in and Firestore |
| `js/config.js` | Your Firebase config, owners, Claude models |
| `firestore.rules` | Who can read and write what |

## Adding features
- **A new chart or table**: add its SQL in `js/queries.js`, run it in `fetchAll()` in `js/app.js`, and add a `render…()` function plus a section in `index.html`.
- **A new kind of check in reports**: put the numbers into the snapshot (they're sent to Claude automatically) and describe what to look for in `systemPrompt()` in `js/claude.js`.
- **Scheduled reports**: a GitHub Action on a cron can run the same queries with a service account and save a report to Firestore. This needs a service-account key stored as a GitHub secret.
