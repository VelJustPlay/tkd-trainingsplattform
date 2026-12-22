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

// Festes Admin-Konto (höchste Rolle). Wird beim Laden der Seite automatisch angelegt,
// falls es noch fehlt. Der Benutzername muss zu firestore.rules passen ("admin1").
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

// Legt beim ersten Login (Startkonten) automatisch ein Profil an.
// Das feste Admin-Konto "admin1" ist immer Admin, auch wenn das Profil früher
// einmal mit einer anderen Rolle angelegt wurde (wird hier automatisch korrigiert).
export async function ensureProfile(user) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    const data = snap.data();
    if (normalizeUsername(data.username) === ADMIN_USERNAME && data.role !== "admin") {
      try {
        await updateDoc(ref, { role: "admin" });
        data.role = "admin";
      } catch (err) {
        console.warn("Admin-Rolle konnte nicht korrigiert werden:", err);
      }
    }
    return { id: snap.id, ...data };
  }

  const username = normalizeUsername((user.email || "").split("@")[0]);
  const isAdminUser = username === ADMIN_USERNAME;
  const isTrainerUser = username === BOOTSTRAP_TRAINER;
  const profile = {
    username,
    name: isAdminUser ? "Admin" : isTrainerUser ? "Trainer" : username,
    role: isAdminUser ? "admin" : isTrainerUser ? "trainer" : "athlet",
    email: user.email || "",
    createdAt: serverTimestamp()
  };
  await setDoc(ref, profile);
  return { id: user.uid, ...profile };
}

/*
 * Zweite, getrennte Firebase-Instanz.
 * Damit können Trainer/Admin Konten anlegen oder Passwörter ändern,
 * ohne dass sie selbst abgemeldet werden.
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

// Konto anlegen. Trainer: Sportler/Trainer. Admin: zusätzlich Admin-Konten.
export async function createAccount({ name, username, password, role }) {
  const u = normalizeUsername(username);
  const r = ["admin", "trainer", "athlet"].includes(role) ? role : "athlet";
  return withSecondaryAuth(async (sa) => {
    const cred = await createUserWithEmailAndPassword(sa, usernameToEmail(u), password);
    const uid = cred.user.uid;
    await signOut(sa);
    await setDoc(doc(db, "users", uid), {
      username: u,
      name: name.trim(),
      role: r,
      email: usernameToEmail(u),
      createdAt: serverTimestamp()
    });
    return uid;
  });
}

/*
 * Admin-Konto sicherstellen:
 * Legt "admin1" mit dem Passwort "Admin!" an, falls es in Firebase Authentication fehlt,
 * und schreibt das Profil mit der Rolle "admin". Lässt das Konto sonst unverändert.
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
    } else if (snap.data().role !== "admin") {
      // Altes Profil mit falscher Rolle: wieder zum Admin machen.
      await updateDoc(ref, { role: "admin" });
    }
    return true;
  });
}

// Rolle eines Kontos ändern (nur Admin; die Firestore-Regeln erlauben nur "trainer" oder "athlet").
export function updateUserRole(userId, role) {
  return updateDoc(doc(db, "users", userId), { role });
}

// Passwort eines Kontos ändern: meldet sich mit dem aktuellen Passwort an und setzt das neue.
export function changePassword(username, currentPassword, newPassword) {
  const u = normalizeUsername(username);
  return withSecondaryAuth(async (sa) => {
    const cred = await signInWithEmailAndPassword(sa, usernameToEmail(u), currentPassword);
    await updatePassword(cred.user, newPassword);
  });
}

/*
 * Konto löschen:
 * 1. Alle Aufgaben, Ausdauer-Zuweisungen und Ausdauereinheiten des Kontos löschen.
 * 2. Das Profil als gelöscht markieren (deleted = true). Dadurch sperren die
 *    Firestore-Regeln den Zugriff und der Login zeigt nur den Hinweis
 *    "Konto gelöscht".
 * Den Login-Eintrag in Firebase Authentication kann nur die Konsole entfernen.
 * Danach entfernt "Endgültig entfernen" das Profil. Beim eigenen Konto geht
 * das Löschen des Logins direkt.
 */
export async function deleteAccountData(userId) {
  const [aSnap, tSnap, cSnap] = await Promise.all([
    getDocs(query(collection(db, "assignments"), where("athleteId", "==", userId))),
    getDocs(query(collection(db, "cardioTasks"), where("athleteId", "==", userId))),
    getDocs(query(collection(db, "cardio"), where("athleteId", "==", userId)))
  ]);
  const batch = writeBatch(db);
  aSnap.docs.forEach((d) => batch.delete(d.ref));
  tSnap.docs.forEach((d) => batch.delete(d.ref));
  cSnap.docs.forEach((d) => batch.delete(d.ref));
  batch.update(doc(db, "users", userId), { deleted: true, deletedAt: serverTimestamp() });
  await batch.commit();
}

// Entfernt das Profil eines gelöschten Kontos endgültig (nachdem der Login in der Konsole weg ist).
export function removeDeletedProfile(userId) {
  return deleteDoc(doc(db, "users", userId));
}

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

/* ---------- Profile ---------- */

const ROLE_ORDER = { admin: 0, trainer: 1, athlet: 2 };

function cleanData(data) {
  const out = {};
  for (const [k, v] of Object.entries(data || {})) {
    out[k] = v && typeof v.toDate === "function" ? v.toDate().toISOString() : v;
  }
  return out;
}

function mapDocs(snap) {
  return snap.docs.map((d) => ({ id: d.id, ...cleanData(d.data()) }));
}

export async function listUsers() {
  const snap = await getDocs(collection(db, "users"));
  return mapDocs(snap).sort((a, b) => {
    const ra = ROLE_ORDER[a.role] ?? 3;
    const rb = ROLE_ORDER[b.role] ?? 3;
    if (ra !== rb) return ra - rb;
    return String(a.name || "").localeCompare(String(b.name || ""), "de");
  });
}

/* ---------- Übungen ---------- */

export async function listExercises() {
  const snap = await getDocs(collection(db, "exercises"));
  return mapDocs(snap).sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "de"));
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

export async function listAssignmentsByAthlete(athleteId) {
  const snap = await getDocs(query(collection(db, "assignments"), where("athleteId", "==", athleteId)));
  return mapDocs(snap);
}

export async function listAllAssignments() {
  const snap = await getDocs(collection(db, "assignments"));
  return mapDocs(snap);
}

function assignmentRow(data) {
  return {
    sets: null,
    reps: "",
    duration: "",
    note: "",
    status: "offen",
    athleteNote: "",
    submittedAt: null,
    reviewedAt: null,
    reviewNote: "",
    ...data,
    createdAt: serverTimestamp()
  };
}

export async function addAssignments(rows) {
  const batch = writeBatch(db);
  rows.forEach((row) => batch.set(doc(collection(db, "assignments")), assignmentRow(row)));
  await batch.commit();
}

export async function updateAssignment(id, data) {
  return updateDoc(doc(db, "assignments", id), data);
}

export async function deleteAssignment(id) {
  return deleteDoc(doc(db, "assignments", id));
}

// Sportler reicht Aufgabe ein (Bericht + fertig). Erlaubt bei "offen" und "abgelehnt".
export function submitAssignment(id, note) {
  return updateDoc(doc(db, "assignments", id), {
    athleteNote: note,
    status: "eingereicht",
    submittedAt: serverTimestamp(),
    reviewedAt: null,
    reviewNote: ""
  });
}

// Trainer/Admin bestätigt oder lehnt ab, mit Kommentar.
export function reviewAssignment(id, status, comment) {
  return updateDoc(doc(db, "assignments", id), {
    status,
    reviewedAt: serverTimestamp(),
    reviewNote: comment || ""
  });
}

/* ---------- Ausdauer ---------- */

export async function listCardioTasksByAthlete(athleteId) {
  const snap = await getDocs(query(collection(db, "cardioTasks"), where("athleteId", "==", athleteId)));
  return mapDocs(snap);
}

export async function listAllCardioTasks() {
  const snap = await getDocs(collection(db, "cardioTasks"));
  return mapDocs(snap);
}

export async function addCardioTask(data) {
  return addDoc(collection(db, "cardioTasks"), {
    target: "",
    note: "",
    done: false,
    doneAt: null,
    ...data,
    createdAt: serverTimestamp()
  });
}

export async function deleteCardioTask(id) {
  return deleteDoc(doc(db, "cardioTasks", id));
}

export function setCardioTaskDone(id, done) {
  return updateDoc(doc(db, "cardioTasks", id), { done, doneAt: done ? serverTimestamp() : null });
}

export async function listCardioByAthlete(athleteId) {
  const snap = await getDocs(query(collection(db, "cardio"), where("athleteId", "==", athleteId)));
  return mapDocs(snap);
}

export async function listAllCardio() {
  const snap = await getDocs(collection(db, "cardio"));
  return mapDocs(snap);
}

export async function addCardio(data) {
  return addDoc(collection(db, "cardio"), { note: "", distanceKm: null, ...data, createdAt: serverTimestamp() });
}

export async function deleteCardio(id) {
  return deleteDoc(doc(db, "cardio", id));
}
