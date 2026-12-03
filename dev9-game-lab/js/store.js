// Sign-in (Google through Firebase Auth) and shared data (Firestore).
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, reauthenticateWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, setDoc, deleteDoc, addDoc, onSnapshot, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { firebaseConfig, ownerEmails } from "./config.js";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
const db = getFirestore(app);

const BQ_SCOPE = "https://www.googleapis.com/auth/bigquery";
const CLOUD_SCOPE = "https://www.googleapis.com/auth/cloud-platform";
let tok = null; // {value, exp, cloud}
try { tok = JSON.parse(sessionStorage.getItem("gl.tok") || "null"); } catch (e) { tok = null; }

function provider(cloud) {
  const p = new GoogleAuthProvider();
  p.addScope(BQ_SCOPE);
  if (cloud) p.addScope(CLOUD_SCOPE);
  if (auth.currentUser) p.setCustomParameters({ login_hint: auth.currentUser.email });
  return p;
}
function keep(res, cloud) {
  const c = GoogleAuthProvider.credentialFromResult(res);
  if (c && c.accessToken) {
    tok = { value: c.accessToken, exp: Date.now() + 55 * 60 * 1000, cloud };
    try { sessionStorage.setItem("gl.tok", JSON.stringify(tok)); } catch (e) {}
  }
}

export async function signIn() { keep(await signInWithPopup(auth, provider(false)), false); }
export async function signOutNow() { tok = null; try { sessionStorage.removeItem("gl.tok"); } catch (e) {} await signOut(auth); }
export function onUser(fn) { return onAuthStateChanged(auth, fn); }

// A Google access token for BigQuery (and, for sharing, Cloud IAM). Opens a short Google popup when it has expired.
export async function googleToken(cloud = false) {
  if (tok && tok.value && Date.now() < tok.exp && (!cloud || tok.cloud)) return tok.value;
  if (!auth.currentUser) throw new Error("Sign in first.");
  keep(await reauthenticateWithPopup(auth.currentUser, provider(cloud)), cloud);
  return tok.value;
}
export function dropToken() { tok = null; try { sessionStorage.removeItem("gl.tok"); } catch (e) {} }

export const isOwnerEmail = e => ownerEmails.map(x => x.toLowerCase()).includes((e || "").toLowerCase());

// ---- members ----
export async function myRole(email) {
  if (isOwnerEmail(email)) return "owner";
  const d = await getDoc(doc(db, "members", email.toLowerCase()));
  return d.exists() ? (d.data().role || "member") : null;
}
export const watchMembers = (fn, err) => onSnapshot(collection(db, "members"), q => fn(q.docs.map(d => ({ email: d.id, ...d.data() }))), err);
export const addMember = (email, role, by) => setDoc(doc(db, "members", email.toLowerCase()), { role, addedBy: by, added: Date.now() });
export const removeMember = email => deleteDoc(doc(db, "members", email.toLowerCase()));

// ---- games, snapshots, reports ----
export const watchGames = (fn, err) => onSnapshot(query(collection(db, "games"), orderBy("created")), q => fn(q.docs.map(d => ({ id: d.id, ...d.data() }))), err);
export const saveGame = (id, data) => setDoc(doc(db, "games", id), data);
export const deleteGame = async id => { await deleteDoc(doc(db, "games", id)); await deleteDoc(doc(db, "snaps", id)); };
export const watchSnap = (id, fn, err) => onSnapshot(doc(db, "snaps", id), d => fn(d.exists() ? d.data() : null), err);
export const saveSnap = (id, data) => setDoc(doc(db, "snaps", id), JSON.parse(JSON.stringify(data)));
export const watchReports = (id, fn, err) => onSnapshot(query(collection(db, "games", id, "reports"), orderBy("created", "desc"), limit(30)), q => fn(q.docs.map(d => ({ id: d.id, ...d.data() }))), err);
export const addReport = (id, rep) => addDoc(collection(db, "games", id, "reports"), JSON.parse(JSON.stringify(rep)));

// ---- team Claude key (optional, admins set it; members can read it) ----
export async function teamKey() { try { const d = await getDoc(doc(db, "settings", "claude")); return d.exists() ? d.data().apiKey || "" : ""; } catch (e) { return ""; } }
export const setTeamKey = k => setDoc(doc(db, "settings", "claude"), { apiKey: k, updated: Date.now() });
