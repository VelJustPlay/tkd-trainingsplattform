// Firebase-Zugriff: Login, Konten und Daten.
import { initializeApp, deleteApp } from "firebase/app";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  createUserWithEmailAndPassword,
  updatePassword,
  deleteUser
} from "firebase/auth";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  serverTimestamp,
  writeBatch
} from "firebase/firestore";

const cfg = window.FIREBASE_CONFIG || {};
const appCfg = window.APP_CONFIG || {};

export const isConfigured = Boolean(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);
export const EMAIL_DOMAIN = appCfg.emailDomain || "taekwondo.local";
export const BOOTSTRAP_TRAINER = normalizeUsername(appCfg.bootstrapTrainer || "trainer");

// Festes Admin-Konto. Wird beim Laden der Seite automatisch angelegt, falls es noch nicht existiert.
// Der Benutzername muss zu firestore.rules passen (dort ist "admin1" fest eingetragen).
export const ADMIN_USERNAME = "admin1";
export const ADMIN_PASSWORD = "Admin!";

let app = null;
let auth = null;
let db = null;

if (isConfigured) {
  app = initializeApp(cfg);
  auth = getAuth(app);
  db = getFirestore(app);
}

/* ---------- Login-Helfer ---------- */

export function normalizeUsername(raw) {
  return String(raw || "").trim().toLowerCase();
}

export function usernameToEmail(username) {
  const u = normalizeUsername(username);
  if (u.includes("@")) return u;
  return `${u}@${EMAIL_DOMAIN}`;
}

export function isValidUsername(u) {
  return /^[a-z0-9._-]{3,30}$/.test(u);
}

export function onAuthChange(cb) {
  return onAuthStateChanged(auth, cb);
}

export function login(username, password) {
  return signInWithEmailAndPassword(auth, usernameToEmail(username), password);
}

export function logout() {
  return signOut(auth);
}

// Merkt sich Name und Benutzername einer Selbst-Registrierung, bis das Profil angelegt ist.
let pendingProfile = null;

// Selbst-Registrierung: Konto mit Benutzername und Passwort anlegen.
// Danach ist man direkt angemeldet und bekommt die Rolle "Sportler".
export async function register({ name, username, password }) {
  pendingProfile = { name, username: normalizeUsername(username) };
  try {
    return await createUserWithEmailAndPassword(auth, usernameToEmail(username), password);
  } catch (err) {
    pendingProfile = null;
    throw err;
  }
}

// Legt beim ersten Login automatisch ein Profil an.
export async function ensureProfile(user) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    pendingProfile = null;
    return { id: snap.id, ...snap.data() };
  }

  const reg = pendingProfile;
  const username = reg ? reg.username : normalizeUsername((user.email || "").split("@")[0]);
  const isTrainer = !reg && username === BOOTSTRAP_TRAINER;
  const profile = {
    username,
    name: reg && reg.name ? reg.name : isTrainer ? "Trainer" : username,
    role: isTrainer ? "trainer" : "athlet",
    email: user.email || "",
    createdAt: serverTimestamp()
  };
  pendingProfile = null;
  await setDoc(ref, profile);
  return { id: user.uid, ...profile };
}

/*
 * Zweite, getrennte Firebase-Instanz.
 * Damit kann der Trainer Konten anlegen oder Passwörter ändern,
 * ohne dass er selbst abgemeldet wird.
 */
async function withSecondaryAuth(fn) {
  const secondary = initializeApp(cfg, `secondary-${Date.now()}`);
  const secondaryAuth = getAuth(secondary);
  try {
    return await fn(secondaryAuth);
  } finally {
    try { await signOut(secondaryAuth); } catch (e) { /* egal */ }
    try { await deleteApp(secondary); } catch (e) { /* egal */ }
  }
}

export async function createAccount({ name, username, password, role }) {
  const u = normalizeUsername(username);
  return withSecondaryAuth(async (sa) => {
    const cred = await createUserWithEmailAndPassword(sa, usernameToEmail(u), password);
    const uid = cred.user.uid;
    await signOut(sa);
    await setDoc(doc(db, "users", uid), {
      username: u,
      name: name.trim(),
      role: role === "trainer" ? "trainer" : "athlet",
      email: usernameToEmail(u),
      createdAt: serverTimestamp()
    });
    return uid;
  });
}

/*
 * Admin-Konto sicherstellen:
 * Legt "admin1" mit dem Passwort "Admin!" an, falls es in Firebase Authentication noch fehlt,
 * und schreibt das Profil mit der Rolle "admin". Läßt das Konto sonst unverändert.
 */
export async function ensureAdminAccount() {
  const email = usernameToEmail(ADMIN_USERNAME);
  return withSecondaryAuth(async (sa) => {
    let uid = null;
    try {
      const cred = await createUserWithEmailAndPassword(sa, email, ADMIN_PASSWORD);
      uid = cred.user.uid;
    } catch (err) {
      if (!err || err.code !== "auth/email-already-in-use") return false;
      // Konto gibt es schon: mit dem Admin-Passwort anmelden, um die Benutzer-ID zu bekommen.
      try {
        const cred = await signInWithEmailAndPassword(sa, email, ADMIN_PASSWORD);
        uid = cred.user.uid;
      } catch (err2) {
        return false; // anderes Passwort gesetzt – nichts überschreiben
      }
    }
    const ref = doc(db, "users", uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        username: ADMIN_USERNAME,
        name: "Admin",
        role: "admin",
        email,
        createdAt: serverTimestamp()
      });
    }
    return true;
  });
}

// Rolle eines Kontos ändern (nur Admin; die Firestore-Regeln erlauben nur "trainer" oder "athlet").
export function updateUserRole(userId, role) {
  return updateDoc(doc(db, "users", userId), { role });
}

export function changePassword(username, currentPassword, newPassword) {
  const u = normalizeUsername(username);
  return withSecondaryAuth(async (sa) => {
    const cred = await signInWithEmailAndPassword(sa, usernameToEmail(u), currentPassword);
    await updatePassword(cred.user, newPassword);
  });
}

/*
 * Konto löschen:
 * 1. Alle Aufgaben und Ausdauereinheiten des Kontos löschen.
 * 2. Das Profil als gelöscht markieren (deleted = true).
 *    Dadurch sperren die Firestore-Regeln den Zugriff und der Login
 *    zeigt nur noch den Hinweis "Konto gelöscht".
 * Den eigentlichen Login-Eintrag in Firebase Authentication kann nur die
 * Konsole (oder der Admin-SDK) entfernen. Beim eigenen Konto geht es direkt.
 */
export async function deleteAccountData(userId) {
  const [assignmentsSnap, cardioSnap] = await Promise.all([
    getDocs(query(collection(db, "assignments"), where("athleteId", "==", userId))),
    getDocs(query(collection(db, "cardio"), where("athleteId", "==", userId)))
  ]);
  const batch = writeBatch(db);
  assignmentsSnap.docs.forEach((d) => batch.delete(d.ref));
  cardioSnap.docs.forEach((d) => batch.delete(d.ref));
  batch.update(doc(db, "users", userId), { deleted: true, deletedAt: serverTimestamp() });
  await batch.commit();
}

// Entfernt das Profil eines gelöschten Kontos endgültig (nachdem der Login in der Konsole entfernt wurde).
export function removeDeletedProfile(userId) {
  return deleteDoc(doc(db, "users", userId));
}

// Löscht den Login des aktuell angemeldeten Kontos (eigenes Konto).
export function currentUid() {
  return auth && auth.currentUser ? auth.currentUser.uid : null;
}

export async function deleteOwnLogin() {
  if (!auth || !auth.currentUser) return false;
  try {
    await deleteUser(auth.currentUser);
    return true;
  } catch (err) {
    console.warn("Login konnte nicht direkt gelöscht werden:", err);
    return false;
  }
}

/* ---------- Konten / Profile ---------- */

export async function listUsers() {
  const snap = await getDocs(collection(db, "users"));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === "trainer" ? -1 : 1;
      return String(a.name || "").localeCompare(String(b.name || ""), "de");
    });
}

/* ---------- Übungen ---------- */

export async function listExercises() {
  const snap = await getDocs(collection(db, "exercises"));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "de"));
}

export async function addExercise(data) {
  return addDoc(collection(db, "exercises"), { ...data, createdAt: serverTimestamp() });
}

export async function updateExercise(id, data) {
  return updateDoc(doc(db, "exercises", id), data);
}

export async function deleteExercise(id) {
  return deleteDoc(doc(db, "exercises", id));
}

/* ---------- Aufgaben (Wochenplan) ---------- */

function mapDocs(snap) {
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function listAssignmentsByAthlete(athleteId) {
  const snap = await getDocs(query(collection(db, "assignments"), where("athleteId", "==", athleteId)));
  return mapDocs(snap);
}

export async function listAllAssignments() {
  const snap = await getDocs(collection(db, "assignments"));
  return mapDocs(snap);
}

export async function addAssignment(data) {
  return addDoc(collection(db, "assignments"), {
    sets: null,
    reps: "",
    note: "",
    done: false,
    doneAt: null,
    athleteNote: "",
    ...data,
    createdAt: serverTimestamp()
  });
}

export async function deleteAssignment(id) {
  return deleteDoc(doc(db, "assignments", id));
}

export async function setAssignmentDone(id, done) {
  return updateDoc(doc(db, "assignments", id), { done, doneAt: done ? serverTimestamp() : null });
}

export async function setAssignmentNote(id, athleteNote) {
  return updateDoc(doc(db, "assignments", id), { athleteNote });
}

/* ---------- Ausdauer ---------- */

export async function listCardioByAthlete(athleteId) {
  const snap = await getDocs(query(collection(db, "cardio"), where("athleteId", "==", athleteId)));
  return mapDocs(snap);
}

export async function listAllCardio() {
  const snap = await getDocs(collection(db, "cardio"));
  return mapDocs(snap);
}

export async function addCardio(data) {
  return addDoc(collection(db, "cardio"), { ...data, createdAt: serverTimestamp() });
}

export async function deleteCardio(id) {
  return deleteDoc(doc(db, "cardio", id));
}
