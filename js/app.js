// Oberfläche und Ablauf der Trainingsplattform.
import * as fb from "./firebase.js";

const appEl = document.getElementById("app");

const WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const WEEKDAYS_SHORT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const CARDIO_TYPES = ["Laufen", "Fahrradfahren", "Konditionstraining", "Schwimmen", "Sonstiges"];

// Geheimes Passwort für das Löschen von Konten. Nur eine einfache Abfrage im Browser;
// wirklich schützen die Firestore-Regeln (nur Trainer dürfen löschen).
const ADMIN_SECRET = "Admin!";

const state = {
  profile: null,
  view: "woche",
  weekStart: startOfWeek(new Date()),
  users: [],
  exercises: [],
  assignments: [],
  cardio: [],
  athleteId: null,
  cardioFilter: "all",
  editExerciseId: null,
  flash: null,
  loginError: "",
  loginUsername: "",
  loginNotice: "",
  authMode: "login",
  registerError: "",
  registerName: "",
  registerUsername: ""
};

/* ---------- Helfer ---------- */

const pad2 = (n) => String(n).padStart(2, "0");
const toDateStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

function fromDateStr(s) {
  const [y, m, d] = String(s).split("-").map(Number);
  return new Date(y, m - 1, d);
}

function startOfWeek(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

const weekdayIndex = (d) => (d.getDay() + 6) % 7;
const fmtDay = (d) => `${d.getDate()}.${d.getMonth() + 1}.`;

function fmtWeek(monday) {
  const sunday = addDays(monday, 6);
  const a = monday.toLocaleDateString("de-DE", { day: "numeric", month: "short" });
  const b = sunday.toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" });
  return `${a} – ${b}`;
}

function fmtDateLong(dateStr) {
  if (!dateStr) return "";
  return fromDateStr(dateStr).toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "long" });
}

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const tsSeconds = (t) => (t && typeof t === "object" && "seconds" in t ? t.seconds : 0);

function compareTasks(a, b) {
  const da = a.date || "";
  const db = b.date || "";
  if (da !== db) return da < db ? -1 : 1;
  const diff = tsSeconds(a.createdAt) - tsSeconds(b.createdAt);
  if (diff !== 0) return diff;
  return String(a.exerciseTitle || "").localeCompare(String(b.exerciseTitle || ""), "de");
}

function sortCardio(list) {
  return [...list].sort((a, b) => {
    const d = String(b.date || "").localeCompare(String(a.date || ""));
    return d !== 0 ? d : tsSeconds(b.createdAt) - tsSeconds(a.createdAt);
  });
}

function taskMeta(t) {
  let main = "";
  if (t.sets && t.reps) main = `${t.sets} × ${t.reps}`;
  else if (t.sets) main = `${t.sets} Sätze`;
  else if (t.reps) main = t.reps;
  return [main, t.category].filter(Boolean).join(" · ");
}

const isAdmin = () => state.profile && state.profile.role === "admin";
const isTrainer = () => state.profile && state.profile.role === "trainer";
const isDeleted = (u) => u && u.deleted === true;
const roleLabel = (role) => (role === "admin" ? "Admin" : role === "trainer" ? "Trainer" : "Sportler");
const athletesOnly = () => state.users.filter((u) => u.role === "athlet" && !isDeleted(u));

function authErrorMessage(err) {
  const code = (err && err.code) || "";
  if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "auth/invalid-email", "auth/invalid-login-credentials"].includes(code)) {
    return "Benutzername oder Passwort ist falsch.";
  }
  if (code === "auth/email-already-in-use") return "Dieser Benutzername ist bereits vergeben.";
  if (code === "auth/weak-password") return "Das Passwort muss mindestens 6 Zeichen haben.";
  if (code === "auth/too-many-requests") return "Zu viele Versuche. Bitte warte kurz und versuche es erneut.";
  if (code === "auth/network-request-failed") return "Keine Verbindung. Prüfe deine Internetverbindung.";
  if (code === "auth/operation-not-allowed") return "Die Anmeldung ist in Firebase noch nicht aktiviert. Bitte wende dich an deinen Trainer.";
  return "Etwas ist schiefgelaufen. Bitte versuche es erneut.";
}

function actionErrorMessage(err) {
  const code = (err && err.code) || "";
  if (code === "permission-denied") return "Keine Berechtigung für diese Aktion. Prüfe die Firestore-Regeln.";
  if (code === "unavailable" || code === "auth/network-request-failed") return "Keine Verbindung. Bitte versuche es erneut.";
  return "Aktion fehlgeschlagen. Bitte versuche es erneut.";
}

/* ---------- Start ---------- */

init();

function init() {
  if (!fb.isConfigured) {
    renderSetup();
    return;
  }
  appEl.addEventListener("click", onClick);
  appEl.addEventListener("change", onChange);
  appEl.addEventListener("submit", onSubmit);

  // Festes Admin-Konto (Benutzername "Admin1", Passwort "Admin!") anlegen, falls es noch fehlt.
  fb.ensureAdminAccount().catch((err) => console.warn("Admin-Konto konnte nicht geprüft werden:", err));

  fb.onAuthChange(async (user) => {
    if (!user) {
      state.profile = null;
      state.authMode = "login";
      state.registerError = "";
      const notice = state.loginNotice || "";
      state.loginNotice = "";
      renderLogin(notice);
      return;
    }
    try {
      state.profile = await fb.ensureProfile(user);
    } catch (err) {
      console.error(err);
      renderLogin("Profil konnte nicht geladen werden. Prüfe die Firestore-Regeln.");
      return;
    }
    if (state.profile.deleted) {
      // Gelöschtes Konto: sofort abmelden und Hinweis zeigen.
      state.profile = null;
      state.loginNotice = "Dieses Konto wurde gelöscht. Bitte wende dich an deinen Trainer.";
      await fb.logout();
      return;
    }
    state.loginError = "";
    state.loginUsername = "";
    state.registerError = "";
    state.registerName = "";
    state.registerUsername = "";
    state.authMode = "login";
    await enterApp();
  });
}

function resetData() {
  state.users = [];
  state.exercises = [];
  state.assignments = [];
  state.cardio = [];
  state.athleteId = null;
  state.editExerciseId = null;
  state.flash = null;
  state.cardioFilter = "all";
}

async function enterApp() {
  resetData();
  state.weekStart = startOfWeek(new Date());
  state.view = isAdmin() ? "benutzer" : isTrainer() ? "uebersicht" : "woche";
  renderShell();
  await loadView();
  renderView();
}

async function navigate(view, opts = {}) {
  state.view = view;
  state.flash = null;
  if (opts.athleteId !== undefined) state.athleteId = opts.athleteId;
  renderShell();
  await loadView();
  renderView();
}

async function refresh() {
  await loadView();
  renderView();
}

async function loadView() {
  const uid = state.profile.id;
  try {
    if (state.view === "woche") {
      state.assignments = await fb.listAssignmentsByAthlete(uid);
    } else if (state.view === "ausdauer") {
      if (isTrainer()) {
        state.users = await fb.listUsers();
        state.cardio = await fb.listAllCardio();
      } else {
        state.cardio = await fb.listCardioByAthlete(uid);
      }
    } else if (state.view === "uebersicht") {
      state.users = await fb.listUsers();
      state.assignments = await fb.listAllAssignments();
      state.cardio = await fb.listAllCardio();
    } else if (state.view === "plan") {
      state.users = await fb.listUsers();
      state.exercises = await fb.listExercises();
      const athletes = athletesOnly();
      if (!state.athleteId || !athletes.some((a) => a.id === state.athleteId)) {
        state.athleteId = athletes.length ? athletes[0].id : null;
      }
      state.assignments = state.athleteId ? await fb.listAssignmentsByAthlete(state.athleteId) : [];
    } else if (state.view === "uebungen") {
      state.exercises = await fb.listExercises();
    } else if (state.view === "sportler") {
      state.users = await fb.listUsers();
      state.assignments = await fb.listAllAssignments();
    } else if (state.view === "benutzer") {
      state.users = await fb.listUsers();
    }
  } catch (err) {
    console.error(err);
    state.flash = { type: "error", text: "Daten konnten nicht geladen werden. Prüfe die Verbindung und die Firestore-Regeln." };
  }
}

/* ---------- Ereignisse ---------- */

async function runAction(fn) {
  try {
    await fn();
  } catch (err) {
    console.error(err);
    state.flash = { type: "error", text: actionErrorMessage(err) };
    renderView();
  }
}

async function onClick(e) {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  const id = el.dataset.id;

  if (action === "logout") { await fb.logout(); return; }
  if (action === "auth-mode") {
    state.authMode = el.dataset.mode === "register" ? "register" : "login";
    state.loginError = "";
    state.registerError = "";
    renderLogin();
    return;
  }
  if (action === "flash-close") { state.flash = null; renderView(); return; }
  if (action === "nav") {
    const v = el.dataset.view;
    if (v === state.view) await refresh();
    else await navigate(v);
    return;
  }
  if (action === "week-prev") { state.weekStart = addDays(state.weekStart, -7); renderView(); return; }
  if (action === "week-next") { state.weekStart = addDays(state.weekStart, 7); renderView(); return; }
  if (action === "week-today") { state.weekStart = startOfWeek(new Date()); renderView(); return; }
  if (action === "open-plan") { await navigate("plan", { athleteId: el.dataset.athleteId }); return; }

  if (action === "plan-delete") {
    await runAction(async () => {
      await fb.deleteAssignment(id);
      await refresh();
    });
    return;
  }
  if (action === "plan-copy-prev") { await copyPreviousWeek(); return; }

  if (action === "exercise-edit") {
    state.editExerciseId = id;
    state.flash = null;
    renderView();
    return;
  }
  if (action === "exercise-cancel") { state.editExerciseId = null; renderView(); return; }
  if (action === "exercise-delete") {
    if (!confirm("Übung löschen? Bereits geplante Aufgaben bleiben erhalten.")) return;
    await runAction(async () => {
      await fb.deleteExercise(id);
      if (state.editExerciseId === id) state.editExerciseId = null;
      state.flash = { type: "ok", text: "Übung gelöscht." };
      await refresh();
    });
    return;
  }
  if (action === "cardio-delete") {
    if (!confirm("Eintrag löschen?")) return;
    await runAction(async () => {
      await fb.deleteCardio(id);
      state.flash = { type: "ok", text: "Eintrag gelöscht." };
      await refresh();
    });
    return;
  }
  if (action === "toggle-pw" || action === "toggle-del" || action === "toggle-purge") {
    const kind = action === "toggle-pw" ? "password" : action === "toggle-del" ? "delete-account" : "purge-account";
    const form = document.querySelector(`.pw-form[data-form="${kind}"][data-target="${id}"]`);
    if (form) {
      form.hidden = !form.hidden;
      if (!form.hidden) form.querySelector("input")?.focus();
    }
    return;
  }
}

async function onChange(e) {
  const t = e.target;

  if (t.matches("input[data-done-id]")) {
    const id = t.dataset.doneId;
    const done = t.checked;
    const task = state.assignments.find((a) => a.id === id);
    if (task) task.done = done;
    renderView();
    await runAction(async () => {
      await fb.setAssignmentDone(id, done);
      await refresh();
    });
    return;
  }

  if (t.matches("textarea[data-note-id]")) {
    const id = t.dataset.noteId;
    const text = t.value.trim();
    const task = state.assignments.find((a) => a.id === id);
    if (task && String(task.athleteNote || "") === text) return;
    const status = document.querySelector(`[data-note-status="${id}"]`);
    await runAction(async () => {
      await fb.setAssignmentNote(id, text);
      if (task) task.athleteNote = text;
      if (status) {
        status.textContent = "Notiz gespeichert";
        status.classList.add("is-visible");
        setTimeout(() => { if (status.isConnected) status.classList.remove("is-visible"); }, 2000);
      }
    });
    return;
  }

  if (t.matches("select[data-change]")) {
    if (t.dataset.change === "plan-athlete") {
      state.athleteId = t.value;
      await refresh();
    } else if (t.dataset.change === "cardio-filter") {
      state.cardioFilter = t.value;
      renderView();
    } else if (t.dataset.change === "user-role") {
      const role = t.value === "trainer" ? "trainer" : "athlet";
      const name = t.dataset.name || "";
      await runAction(async () => {
        await fb.updateUserRole(t.dataset.id, role);
        state.flash = { type: "ok", text: `${name} ist jetzt ${roleLabel(role)}.` };
        await refresh();
      });
    }
  }
}

async function onSubmit(e) {
  const form = e.target.closest("form[data-form]");
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.form;
  const fd = new FormData(form);

  if (kind === "login") {
    await handleLogin(fd);
    return;
  }
  if (kind === "register") {
    await handleRegister(fd);
    return;
  }

  const btn = form.querySelector('button[type="submit"]');
  if (btn) {
    if (btn.disabled) return;
    btn.disabled = true;
  }
  const release = () => { if (btn && btn.isConnected) btn.disabled = false; };

  if (kind === "plan-add") {
    const ex = state.exercises.find((x) => x.id === fd.get("exerciseId"));
    if (!ex || !state.athleteId) { release(); return; }
    const sets = parseInt(fd.get("sets"), 10);
    const data = {
      athleteId: state.athleteId,
      exerciseId: ex.id,
      exerciseTitle: ex.title,
      category: ex.category || "",
      date: form.dataset.date,
      sets: Number.isFinite(sets) && sets > 0 ? sets : null,
      reps: String(fd.get("reps") || "").trim(),
      note: String(fd.get("note") || "").trim()
    };
    await runAction(async () => {
      await fb.addAssignment(data);
      await refresh();
    });
  } else if (kind === "exercise") {
    const data = {
      title: String(fd.get("title") || "").trim(),
      category: String(fd.get("category") || "").trim(),
      description: String(fd.get("description") || "").trim()
    };
    if (!data.title) { release(); return; }
    await runAction(async () => {
      if (state.editExerciseId) {
        await fb.updateExercise(state.editExerciseId, data);
        state.editExerciseId = null;
        state.flash = { type: "ok", text: "Übung aktualisiert." };
      } else {
        await fb.addExercise(data);
        state.flash = { type: "ok", text: `Übung „${data.title}“ erstellt.` };
      }
      await refresh();
    });
  } else if (kind === "cardio") {
    const own = form.dataset.own === "1";
    const athleteId = own ? state.profile.id : String(fd.get("athleteId") || "");
    const athleteName = own ? state.profile.name : (athletesOnly().find((a) => a.id === athleteId)?.name || "");
    const durationMin = parseInt(fd.get("duration"), 10);
    const distanceRaw = String(fd.get("distance") || "").trim().replace(",", ".");
    const distanceKm = distanceRaw === "" ? null : Number(distanceRaw);
    if (!athleteId || !Number.isFinite(durationMin) || durationMin <= 0 || durationMin > 600) { release(); return; }
    const data = {
      athleteId,
      athleteName,
      date: String(fd.get("date") || toDateStr(new Date())),
      type: String(fd.get("type") || "Sonstiges"),
      durationMin,
      distanceKm: distanceKm !== null && Number.isFinite(distanceKm) && distanceKm >= 0 ? Math.round(distanceKm * 10) / 10 : null,
      note: String(fd.get("note") || "").trim()
    };
    await runAction(async () => {
      await fb.addCardio(data);
      state.flash = { type: "ok", text: "Ausdauereinheit gespeichert." };
      await refresh();
    });
  } else if (kind === "account") {
    const name = String(fd.get("name") || "").trim();
    const username = fb.normalizeUsername(fd.get("username"));
    const password = String(fd.get("password") || "");
    const role = fd.get("role") === "trainer" ? "trainer" : "athlet";
    if (!name || !fb.isValidUsername(username)) {
      state.flash = { type: "error", text: "Benutzername: 3–30 Zeichen, nur Kleinbuchstaben, Zahlen, Punkt, Bindestrich oder Unterstrich." };
      renderView();
      return;
    }
    if (password.length < 6) {
      state.flash = { type: "error", text: "Das Passwort muss mindestens 6 Zeichen haben." };
      renderView();
      return;
    }
    await runAction(async () => {
      await fb.createAccount({ name, username, password, role });
      state.flash = { type: "ok", text: `Konto für ${name} angelegt. Benutzername: ${username}` };
      await refresh();
    });
  } else if (kind === "password") {
    const username = form.dataset.username;
    const current = String(fd.get("current") || "");
    const next = String(fd.get("next") || "");
    if (next.length < 6) {
      state.flash = { type: "error", text: "Das neue Passwort muss mindestens 6 Zeichen haben." };
      renderView();
      return;
    }
    await runAction(async () => {
      await fb.changePassword(username, current, next);
      state.flash = { type: "ok", text: `Passwort für @${username} geändert.` };
      renderView();
    });
  } else if (kind === "delete-account") {
    const secret = String(fd.get("secret") || "");
    const targetId = form.dataset.target;
    const targetName = form.dataset.name || "";
    if (secret !== ADMIN_SECRET) {
      state.flash = { type: "error", text: "Falsches Passwort. Das Konto wurde nicht gelöscht." };
      renderView();
      return;
    }
    if (targetId === state.profile.id) {
      // Eigenes Konto: Daten löschen, Login entfernen, abmelden.
      await runAction(async () => {
        await fb.deleteAccountData(targetId);
        state.loginNotice = "Dein Konto wurde gelöscht.";
        const removed = await fb.deleteOwnLogin();
        if (!removed) await fb.logout();
      });
    } else {
      const login = (state.users.find((u) => u.id === targetId) || {}).username || "";
      await runAction(async () => {
        await fb.deleteAccountData(targetId);
        state.flash = { type: "ok", text: `Konto „${targetName}“ (@${login}) wurde gelöscht und gesperrt. Den Login in der Firebase-Konsole unter „Authentication“ entfernen.` };
        await refresh();
      });
    }
  } else if (kind === "purge-account") {
    const secret = String(fd.get("secret") || "");
    if (secret !== ADMIN_SECRET) {
      state.flash = { type: "error", text: "Falsches Passwort. Das Konto wurde nicht entfernt." };
      renderView();
      return;
    }
    await runAction(async () => {
      await fb.removeDeletedProfile(form.dataset.target);
      state.flash = { type: "ok", text: "Konto endgültig entfernt. Der Benutzername ist wieder frei, sobald der Login in Firebase gelöscht ist." };
      await refresh();
    });
  } else {
    release();
  }
}

async function handleRegister(fd) {
  const name = String(fd.get("name") || "").trim();
  const username = fb.normalizeUsername(fd.get("username"));
  const password = String(fd.get("password") || "");
  state.registerName = name;
  state.registerUsername = username;
  state.registerError = "";
  if (!name) {
    state.registerError = "Bitte gib deinen Namen ein.";
    renderLogin();
    return;
  }
  if (!fb.isValidUsername(username)) {
    state.registerError = "Benutzername: 3–30 Zeichen, nur Kleinbuchstaben, Zahlen, Punkt, Bindestrich oder Unterstrich.";
    renderLogin();
    return;
  }
  if (password.length < 6) {
    state.registerError = "Das Passwort muss mindestens 6 Zeichen haben.";
    renderLogin();
    return;
  }
  try {
    await fb.register({ name, username, password });
    // Danach meldet Firebase automatisch an; onAuthChange übernimmt den Rest.
  } catch (err) {
    console.error(err);
    state.registerError = authErrorMessage(err);
    renderLogin();
  }
}

async function handleLogin(fd) {
  const username = String(fd.get("username") || "").trim();
  const password = String(fd.get("password") || "");
  state.loginUsername = username;
  state.loginError = "";
  if (!username || !password) {
    state.loginError = "Bitte Benutzername und Passwort eingeben.";
    renderLogin();
    return;
  }
  try {
    await fb.login(username, password);
  } catch (err) {
    console.error(err);
    state.loginError = authErrorMessage(err);
    renderLogin();
  }
}

async function copyPreviousWeek() {
  if (!state.athleteId) return;
  const prevStart = addDays(state.weekStart, -7);
  const from = toDateStr(prevStart);
  const to = toDateStr(addDays(prevStart, 6));
  const src = state.assignments.filter((a) => a.athleteId === state.athleteId && a.date >= from && a.date <= to);
  if (!src.length) {
    state.flash = { type: "error", text: "Die Vorwoche enthält keine Aufgaben zum Übernehmen." };
    renderView();
    return;
  }
  const curFrom = toDateStr(state.weekStart);
  const curTo = toDateStr(addDays(state.weekStart, 6));
  const existing = new Set(
    state.assignments
      .filter((a) => a.athleteId === state.athleteId && a.date >= curFrom && a.date <= curTo)
      .map((a) => `${a.date}|${a.exerciseId}`)
  );
  const copies = src
    .map((t) => ({ ...t, date: toDateStr(addDays(fromDateStr(t.date), 7)) }))
    .filter((t) => !existing.has(`${t.date}|${t.exerciseId}`));

  if (!copies.length) {
    state.flash = { type: "ok", text: "Alle Aufgaben der Vorwoche sind bereits im Plan." };
    renderView();
    return;
  }
  await runAction(async () => {
    for (const t of copies) {
      await fb.addAssignment({
        athleteId: t.athleteId,
        exerciseId: t.exerciseId,
        exerciseTitle: t.exerciseTitle,
        category: t.category || "",
        date: t.date,
        sets: t.sets ?? null,
        reps: t.reps || "",
        note: t.note || ""
      });
    }
    state.flash = { type: "ok", text: `${copies.length} ${copies.length === 1 ? "Aufgabe" : "Aufgaben"} aus der Vorwoche übernommen.` };
    await refresh();
  });
}

/* ---------- Anmeldung und Einrichtung ---------- */

function renderSetup() {
  appEl.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card auth-card-wide">
        <div class="auth-brand"><img class="auth-logo" src="assets/logo.png" alt="Logo TKD Marchtrenk"></div>
        <h1 class="auth-title">Einrichtung fehlt</h1>
        <p class="auth-sub">Trage zuerst deine Firebase-Zugangsdaten in <code>firebase-config.js</code> ein.</p>
        <ol class="setup-list">
          <li>Firebase-Projekt anlegen und eine Web-App hinzufügen.</li>
          <li>Die Konfiguration in <code>firebase-config.js</code> eintragen.</li>
          <li>In Firebase die Anmeldemethode <strong>E-Mail/Passwort</strong> aktivieren.</li>
          <li>Firestore anlegen und die Regeln aus <code>firestore.rules</code> veröffentlichen.</li>
          <li>Das Trainer-Konto in Firebase anlegen (Anleitung in <code>README.md</code>).</li>
        </ol>
      </div>
    </div>`;
}

function renderLogin(errorText) {
  if (errorText) state.loginError = errorText;
  const reg = state.authMode === "register";
  const error = reg ? state.registerError : state.loginError;

  const loginForm = `
    <form data-form="login" class="form-stack" novalidate>
      <label class="field"><span>Benutzername</span>
        <input name="username" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(state.loginUsername || "")}" required>
      </label>
      <label class="field"><span>Passwort</span>
        <input name="password" type="password" autocomplete="current-password" required>
      </label>
      ${state.loginError ? `<div class="alert" role="alert">${esc(state.loginError)}</div>` : ""}
      <button class="btn btn-primary btn-block" type="submit">Anmelden</button>
    </form>
    <p class="auth-foot">Noch kein Konto? <button class="link-btn" type="button" data-action="auth-mode" data-mode="register">Jetzt registrieren</button></p>`;

  const registerForm = `
    <form data-form="register" class="form-stack" novalidate>
      <label class="field"><span>Name</span>
        <input name="name" type="text" maxlength="60" autocomplete="name" value="${esc(state.registerName || "")}" placeholder="Vor- und Nachname" required>
      </label>
      <label class="field"><span>Benutzername</span>
        <input name="username" type="text" maxlength="30" autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(state.registerUsername || "")}" placeholder="z. B. lena" required>
        <small class="hint">3–30 Zeichen: Kleinbuchstaben, Zahlen, Punkt, Bindestrich, Unterstrich.</small>
      </label>
      <label class="field"><span>Passwort</span>
        <input name="password" type="password" autocomplete="new-password" placeholder="Mindestens 6 Zeichen" required>
      </label>
      ${state.registerError ? `<div class="alert" role="alert">${esc(state.registerError)}</div>` : ""}
      <p class="hint">Neue Konten starten als Sportler. Der Admin kann die Rolle später auf Trainer ändern.</p>
      <button class="btn btn-primary btn-block" type="submit">Konto erstellen</button>
    </form>
    <p class="auth-foot">Du hast schon ein Konto? <button class="link-btn" type="button" data-action="auth-mode" data-mode="login">Anmelden</button></p>`;

  appEl.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card">
        <div class="auth-brand"><img class="auth-logo" src="assets/logo.png" alt="Logo TKD Marchtrenk"></div>
        <h1 class="auth-title">${reg ? "Konto erstellen" : "Trainingsplattform"}</h1>
        <p class="auth-sub">${reg ? "Registriere dich mit Benutzername und Passwort." : "Privater Bereich für Trainer und Sportler."}</p>
        ${reg ? registerForm : loginForm}
      </div>
    </div>`;

  // Fokus sinnvoll setzen
  if (reg) {
    if (state.registerError) appEl.querySelector('input[name="password"]')?.focus();
    else if (!state.registerName) appEl.querySelector('input[name="name"]')?.focus();
  } else {
    const userInput = appEl.querySelector('input[name="username"]');
    const pwInput = appEl.querySelector('input[name="password"]');
    if (userInput && pwInput && !state.loginUsername && !error) userInput.focus();
    else if (pwInput && error) pwInput.focus();
  }
}

/* ---------- Rahmen ---------- */

function navItems() {
  if (isAdmin()) return [["benutzer", "Benutzer"]];
  if (isTrainer()) {
    return [
      ["uebersicht", "Übersicht"],
      ["plan", "Wochenplan"],
      ["uebungen", "Übungen"],
      ["ausdauer", "Ausdauer"],
      ["sportler", "Sportler"]
    ];
  }
  return [
    ["woche", "Woche"],
    ["ausdauer", "Ausdauer"]
  ];
}

function renderShell() {
  const home = isAdmin() ? "benutzer" : isTrainer() ? "uebersicht" : "woche";
  appEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <button class="brand" data-action="nav" data-view="${home}" aria-label="Startseite">
          <img class="brand-logo" src="assets/logo.png" alt="Logo TKD Marchtrenk">
          <span class="brand-name">Trainingsplattform</span>
        </button>
        <nav class="nav" aria-label="Hauptnavigation">
          ${navItems().map(([v, l]) => `<button class="nav-item ${state.view === v ? "is-active" : ""}" data-action="nav" data-view="${v}">${l}</button>`).join("")}
        </nav>
        <div class="userbox">
          <span class="user-role">${roleLabel(state.profile.role)}</span>
          <span class="user-name">${esc(state.profile.name)}</span>
          <button class="btn btn-ghost btn-sm" data-action="logout">Abmelden</button>
        </div>
      </div>
    </header>
    <main id="view" class="view"></main>`;
}

function renderView() {
  const el = document.getElementById("view");
  if (!el) return;
  let html = "";
  if (isAdmin()) {
    if (state.view === "benutzer") html = viewAdminUsers();
  } else if (isTrainer()) {
    if (state.view === "uebersicht") html = viewOverviewTrainer();
    else if (state.view === "plan") html = viewPlanTrainer();
    else if (state.view === "uebungen") html = viewExercisesTrainer();
    else if (state.view === "ausdauer") html = viewCardioTrainer();
    else if (state.view === "sportler") html = viewAccountsTrainer();
  } else if (state.view === "woche") {
    html = viewWeekAthlete();
  } else if (state.view === "ausdauer") {
    html = viewCardioAthlete();
  }
  el.innerHTML = bannerHtml() + html;
}

function bannerHtml() {
  if (!state.flash) return "";
  const f = state.flash;
  return `<div class="banner banner-${f.type === "ok" ? "ok" : "error"}" role="status">
    <span>${esc(f.text)}</span>
    <button class="banner-close" data-action="flash-close" aria-label="Hinweis schließen">×</button>
  </div>`;
}

function weekBar() {
  return `<div class="weeknav">
    <button class="btn btn-ghost btn-sm" data-action="week-today">Diese Woche</button>
    <button class="btn btn-icon" data-action="week-prev" aria-label="Vorherige Woche">‹</button>
    <button class="btn btn-icon" data-action="week-next" aria-label="Nächste Woche">›</button>
  </div>`;
}

function weekDays() {
  return Array.from({ length: 7 }, (_, i) => addDays(state.weekStart, i));
}

function weekRange() {
  const days = weekDays();
  return [toDateStr(days[0]), toDateStr(days[6])];
}

/* ---------- Sportler: Wochenkalender ---------- */

function tasksForDate(dateStr) {
  return state.assignments.filter((a) => a.date === dateStr).sort(compareTasks);
}

function viewWeekAthlete() {
  const todayStr = toDateStr(new Date());
  const [from, to] = weekRange();
  const weekTasks = state.assignments.filter((a) => a.date >= from && a.date <= to);
  const doneCount = weekTasks.filter((a) => a.done).length;
  const pct = weekTasks.length ? Math.round((doneCount / weekTasks.length) * 100) : 0;
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Deine Woche</div>
        <h1>${esc(fmtWeek(state.weekStart))}</h1>
      </div>
      ${weekBar()}
    </section>
    <section class="progress-card">
      <div class="progress-top">
        <span class="progress-label">Aufgaben erledigt</span>
        <span class="progress-value">${doneCount} / ${weekTasks.length}</span>
      </div>
      <div class="bar"><div class="bar-fill" style="width:${pct}%"></div></div>
    </section>
    <section class="week-grid">
      ${weekDays().map((d) => dayCardAthlete(d, todayStr)).join("")}
    </section>`;
}

function dayCardAthlete(d, todayStr) {
  const ds = toDateStr(d);
  const tasks = tasksForDate(ds);
  const isToday = ds === todayStr;
  return `<article class="day ${isToday ? "is-today" : ""}">
    <header class="day-head">
      <span class="day-name">${WEEKDAYS[weekdayIndex(d)]}</span>
      <span class="day-date">${fmtDay(d)}</span>
      ${isToday ? '<span class="day-tag">Heute</span>' : ""}
    </header>
    <div class="day-body">
      ${tasks.length ? tasks.map(taskRowAthlete).join("") : '<p class="muted small">Keine Aufgaben</p>'}
    </div>
  </article>`;
}

function taskRowAthlete(t) {
  const meta = taskMeta(t);
  return `<div class="task ${t.done ? "is-done" : ""}">
    <input type="checkbox" data-done-id="${t.id}" ${t.done ? "checked" : ""} aria-label="Aufgabe erledigt: ${esc(t.exerciseTitle)}">
    <div class="task-main">
      <div class="task-title">${esc(t.exerciseTitle || "Übung")}</div>
      ${meta ? `<div class="task-meta">${esc(meta)}</div>` : ""}
      ${t.note ? `<div class="task-note"><span class="note-label">Hinweis Trainer</span>${esc(t.note)}</div>` : ""}
      <label class="athlete-note">
        <span class="note-label">Eigene Notiz</span>
        <textarea rows="2" placeholder="Notiz zur Aufgabe …" data-note-id="${t.id}">${esc(t.athleteNote || "")}</textarea>
      </label>
      <div class="note-status" data-note-status="${t.id}" aria-live="polite"></div>
    </div>
  </div>`;
}

/* ---------- Sportler: Ausdauer ---------- */

function viewCardioAthlete() {
  const entries = sortCardio(state.cardio);
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Ausdauer</div>
        <h1>Deine Ausdauereinheiten</h1>
      </div>
    </section>
    <div class="two-col">
      <section class="card">
        <h2 class="card-title">Einheit eintragen</h2>
        ${cardioForm([], toDateStr(new Date()), true)}
      </section>
      <section class="card">
        <h2 class="card-title">Verlauf <span class="count">${entries.length}</span></h2>
        ${entries.length ? entries.map((e) => cardioRow(e, false)).join("") : '<p class="muted small">Noch keine Einheiten eingetragen.</p>'}
      </section>
    </div>`;
}

function cardioForm(athletes, today, own) {
  return `<form class="form-stack" data-form="cardio" ${own ? 'data-own="1"' : ""}>
    <div class="form-grid">
      ${own ? "" : `<label class="field field-wide"><span>Sportler</span>
        <select name="athleteId" required>${athletes.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select>
      </label>`}
      <label class="field"><span>Datum</span><input type="date" name="date" value="${today}" required></label>
      <label class="field"><span>Art</span>
        <select name="type">${CARDIO_TYPES.map((t) => `<option value="${t}">${t}</option>`).join("")}</select>
      </label>
      <label class="field"><span>Dauer (Min.)</span><input type="number" name="duration" min="1" max="600" step="1" required placeholder="45"></label>
      <label class="field"><span>Distanz (km)</span><input type="number" name="distance" min="0" max="500" step="0.1" placeholder="optional"></label>
      <label class="field field-wide"><span>Notiz</span><input type="text" name="note" maxlength="300" placeholder="z. B. ruhiger Dauerlauf, Intervallläufe"></label>
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit">Einheit speichern</button></div>
  </form>`;
}

function cardioRow(e, showAthlete) {
  return `<div class="log-row">
    <div class="log-main">
      <div class="log-title">${esc(e.type)}${showAthlete ? ` <span class="tag">${esc(e.athleteName || "")}</span>` : ""}</div>
      <div class="log-meta">${esc(fmtDateLong(e.date))} · ${esc(e.durationMin)} Min.${e.distanceKm ? ` · ${esc(e.distanceKm)} km` : ""}</div>
      ${e.note ? `<div class="log-note">${esc(e.note)}</div>` : ""}
    </div>
    <button class="btn btn-icon btn-danger" data-action="cardio-delete" data-id="${e.id}" aria-label="Eintrag löschen">×</button>
  </div>`;
}

/* ---------- Trainer: Übersicht ---------- */

function viewOverviewTrainer() {
  const athletes = athletesOnly();
  const [from, to] = weekRange();
  const weekA = state.assignments.filter((a) => a.date >= from && a.date <= to);
  const weekC = state.cardio.filter((c) => c.date >= from && c.date <= to);
  const done = weekA.filter((a) => a.done).length;
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Übersicht</div>
        <h1>${esc(fmtWeek(state.weekStart))}</h1>
      </div>
      ${weekBar()}
    </section>
    <section class="stats-row">
      <div class="stat"><div class="stat-value">${athletes.length}</div><div class="stat-label">Sportler</div></div>
      <div class="stat"><div class="stat-value">${done} / ${weekA.length}</div><div class="stat-label">Aufgaben erledigt</div></div>
      <div class="stat"><div class="stat-value">${weekC.length}</div><div class="stat-label">Ausdauereinheiten</div></div>
    </section>
    ${athletes.length
      ? `<section class="athlete-grid">${athletes.map((a) => athleteOverviewCard(a, weekA, weekC)).join("")}</section>`
      : `<div class="card empty">
          <p class="muted">Noch keine Sportler angelegt.</p>
          <button class="btn btn-primary" data-action="nav" data-view="sportler">Konto anlegen</button>
        </div>`}`;
}

function athleteOverviewCard(a, weekA, weekC) {
  const tasks = weekA.filter((t) => t.athleteId === a.id).sort(compareTasks);
  const done = tasks.filter((t) => t.done).length;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const cardio = weekC.filter((c) => c.athleteId === a.id);
  const cardioMin = cardio.reduce((s, c) => s + (Number(c.durationMin) || 0), 0);
  return `<article class="card athlete-card">
    <header class="athlete-head">
      <div>
        <h2 class="athlete-name">${esc(a.name)}</h2>
        <div class="muted small">@${esc(a.username)}</div>
      </div>
      <button class="btn btn-ghost btn-sm" data-action="open-plan" data-athlete-id="${a.id}">Wochenplan</button>
    </header>
    <div class="progress-top">
      <span class="progress-label">Aufgaben</span>
      <span class="progress-value">${done} / ${tasks.length}</span>
    </div>
    <div class="bar"><div class="bar-fill" style="width:${pct}%"></div></div>
    <div class="athlete-stats">
      <span><strong>${cardio.length}</strong> ${cardio.length === 1 ? "Ausdauereinheit" : "Ausdauereinheiten"}</span>
      <span><strong>${cardioMin}</strong> Min.</span>
    </div>
    <div class="athlete-tasks">
      ${tasks.length
        ? tasks.map((t) => {
            const d = fromDateStr(t.date);
            return `<div class="ov-task ${t.done ? "is-done" : ""}">
              <span class="ov-date">${WEEKDAYS_SHORT[weekdayIndex(d)]} ${fmtDay(d)}</span>
              <span class="ov-title">${esc(t.exerciseTitle)}</span>
              <span class="chip ${t.done ? "chip-done" : ""}">${t.done ? "Erledigt" : "Offen"}</span>
              ${t.athleteNote ? `<div class="ov-note">Notiz: ${esc(t.athleteNote)}</div>` : ""}
            </div>`;
          }).join("")
        : '<p class="muted small">Keine Aufgaben in dieser Woche.</p>'}
    </div>
  </article>`;
}

/* ---------- Trainer: Wochenplan ---------- */

function viewPlanTrainer() {
  const athletes = athletesOnly();
  const selected = athletes.find((a) => a.id === state.athleteId);
  const [from, to] = weekRange();
  const count = state.assignments.filter((a) => a.athleteId === state.athleteId && a.date >= from && a.date <= to).length;
  let body;
  if (!athletes.length) {
    body = `<div class="card empty">
      <p class="muted">Lege zuerst einen Sportler an, um einen Wochenplan zu erstellen.</p>
      <button class="btn btn-primary" data-action="nav" data-view="sportler">Konto anlegen</button>
    </div>`;
  } else if (!state.exercises.length) {
    body = `<div class="card empty">
      <p class="muted">Es gibt noch keine Übungen. Erstelle zuerst deinen Übungskatalog.</p>
      <button class="btn btn-primary" data-action="nav" data-view="uebungen">Zu den Übungen</button>
    </div>`;
  } else {
    body = `<section class="week-grid">${weekDays().map(dayCardPlan).join("")}</section>`;
  }
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Wochenplan</div>
        <h1>${esc(fmtWeek(state.weekStart))}</h1>
      </div>
      ${weekBar()}
    </section>
    <section class="toolbar">
      <label class="field field-inline"><span>Sportler</span>
        <select data-change="plan-athlete" ${athletes.length ? "" : "disabled"}>
          ${athletes.map((a) => `<option value="${a.id}" ${a.id === state.athleteId ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
        </select>
      </label>
      <button class="btn btn-ghost" data-action="plan-copy-prev" ${selected ? "" : "disabled"}>Vorwoche übernehmen</button>
      <span class="toolbar-info">${selected ? `${count} ${count === 1 ? "Aufgabe" : "Aufgaben"} in dieser Woche` : ""}</span>
    </section>
    ${body}`;
}

function dayCardPlan(d) {
  const ds = toDateStr(d);
  const tasks = tasksForDate(ds);
  const isToday = ds === toDateStr(new Date());
  return `<article class="day ${isToday ? "is-today" : ""}">
    <header class="day-head">
      <span class="day-name">${WEEKDAYS[weekdayIndex(d)]}</span>
      <span class="day-date">${fmtDay(d)}</span>
      ${isToday ? '<span class="day-tag">Heute</span>' : ""}
    </header>
    <div class="day-body">
      ${tasks.length ? tasks.map((t) => planTaskRow(t)).join("") : '<p class="muted small">Keine Aufgaben</p>'}
      <form class="add-task" data-form="plan-add" data-date="${ds}">
        <select name="exerciseId" aria-label="Übung wählen" required>
          <option value="">Übung wählen …</option>
          ${state.exercises.map((ex) => `<option value="${ex.id}">${esc(ex.title)}${ex.category ? ` · ${esc(ex.category)}` : ""}</option>`).join("")}
        </select>
        <div class="add-task-row">
          <input type="number" name="sets" min="1" max="99" placeholder="Sätze" aria-label="Sätze">
          <input type="text" name="reps" maxlength="30" placeholder="Wdh." aria-label="Wiederholungen">
        </div>
        <input type="text" name="note" maxlength="200" placeholder="Hinweis (optional)" aria-label="Hinweis">
        <button class="btn btn-primary btn-sm" type="submit">+ Aufgabe</button>
      </form>
    </div>
  </article>`;
}

function planTaskRow(t) {
  const meta = taskMeta(t);
  return `<div class="task task-compact ${t.done ? "is-done" : ""}">
    <button class="btn btn-icon btn-danger" data-action="plan-delete" data-id="${t.id}" aria-label="Aufgabe entfernen">×</button>
    <div class="task-main">
      <div class="task-title">${esc(t.exerciseTitle)}</div>
      ${meta ? `<div class="task-meta">${esc(meta)}</div>` : ""}
      ${t.note ? `<div class="task-note">${esc(t.note)}</div>` : ""}
      <div class="task-status">
        <span class="chip ${t.done ? "chip-done" : ""}">${t.done ? "Erledigt" : "Offen"}</span>
      </div>
      ${t.athleteNote ? `<div class="task-athlete-note">„${esc(t.athleteNote)}“</div>` : ""}
    </div>
  </div>`;
}

/* ---------- Trainer: Übungen ---------- */

function viewExercisesTrainer() {
  const ed = state.exercises.find((e) => e.id === state.editExerciseId) || null;
  const categories = [...new Set(state.exercises.map((e) => e.category).filter(Boolean))];
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Übungen</div>
        <h1>Übungskatalog</h1>
      </div>
    </section>
    <div class="two-col two-col-narrow">
      <section class="card">
        <h2 class="card-title">${ed ? "Übung bearbeiten" : "Neue Übung"}</h2>
        <form data-form="exercise" class="form-stack">
          <label class="field"><span>Titel</span>
            <input name="title" type="text" maxlength="80" required value="${esc(ed?.title || "")}" placeholder="z. B. Ap-Chagi Technik">
          </label>
          <label class="field"><span>Kategorie</span>
            <input name="category" type="text" maxlength="40" list="categoryList" value="${esc(ed?.category || "")}" placeholder="z. B. Technik, Kraft, Dehnen">
            <datalist id="categoryList">${categories.map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
          </label>
          <label class="field"><span>Beschreibung</span>
            <textarea name="description" rows="4" maxlength="600" placeholder="Ablauf, Fokus, Hinweise …">${esc(ed?.description || "")}</textarea>
          </label>
          <div class="form-actions">
            <button class="btn btn-primary" type="submit">${ed ? "Änderungen speichern" : "Übung erstellen"}</button>
            ${ed ? '<button class="btn btn-ghost" type="button" data-action="exercise-cancel">Abbrechen</button>' : ""}
          </div>
        </form>
      </section>
      <section class="card">
        <h2 class="card-title">Alle Übungen <span class="count">${state.exercises.length}</span></h2>
        ${state.exercises.length
          ? state.exercises.map((ex) => `<div class="log-row">
              <div class="log-main">
                <div class="log-title">${esc(ex.title)}${ex.category ? ` <span class="tag">${esc(ex.category)}</span>` : ""}</div>
                ${ex.description ? `<div class="log-note">${esc(ex.description)}</div>` : ""}
              </div>
              <div class="row-actions">
                <button class="btn btn-ghost btn-sm" data-action="exercise-edit" data-id="${ex.id}">Bearbeiten</button>
                <button class="btn btn-icon btn-danger" data-action="exercise-delete" data-id="${ex.id}" aria-label="Übung löschen">×</button>
              </div>
            </div>`).join("")
          : '<p class="muted small">Noch keine Übungen. Erstelle die erste Übung.</p>'}
      </section>
    </div>`;
}

/* ---------- Trainer: Ausdauer ---------- */

function viewCardioTrainer() {
  const athletes = athletesOnly();
  const filter = athletes.some((a) => a.id === state.cardioFilter) ? state.cardioFilter : "all";
  const entries = sortCardio(state.cardio.filter((c) => filter === "all" || c.athleteId === filter));
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Ausdauer</div>
        <h1>Ausdauertraining</h1>
      </div>
    </section>
    <div class="two-col">
      <section class="card">
        <h2 class="card-title">Einheit eintragen</h2>
        ${athletes.length
          ? cardioForm(athletes, toDateStr(new Date()), false)
          : '<p class="muted small">Lege zuerst unter „Sportler“ ein Konto an.</p>'}
      </section>
      <section class="card">
        <div class="card-head-row">
          <h2 class="card-title">Verlauf <span class="count">${entries.length}</span></h2>
          <label class="field field-compact"><span>Sportler</span>
            <select data-change="cardio-filter">
              <option value="all" ${filter === "all" ? "selected" : ""}>Alle</option>
              ${athletes.map((a) => `<option value="${a.id}" ${filter === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
            </select>
          </label>
        </div>
        ${entries.length ? entries.map((e) => cardioRow(e, true)).join("") : '<p class="muted small">Noch keine Einheiten eingetragen.</p>'}
      </section>
    </div>`;
}

/* ---------- Trainer: Konten ---------- */

function fmtDeletedAt(u) {
  const t = u.deletedAt;
  if (t && typeof t === "object" && "seconds" in t) {
    return ` · Gelöscht am ${new Date(t.seconds * 1000).toLocaleDateString("de-DE")}`;
  }
  return " · Gelöscht";
}

function viewAccountsTrainer() {
  const accounts = state.users.filter((u) => !isDeleted(u));
  const deleted = state.users.filter(isDeleted);
  const [from, to] = weekRange();
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Sportler</div>
        <h1>Konten</h1>
      </div>
    </section>
    <div class="two-col two-col-narrow">
      <section class="card">
        <h2 class="card-title">Neues Konto anlegen</h2>
        <form class="form-stack" data-form="account" autocomplete="off">
          <label class="field"><span>Name</span>
            <input name="name" type="text" maxlength="60" required placeholder="Vor- und Nachname">
          </label>
          <label class="field"><span>Benutzername</span>
            <input name="username" type="text" maxlength="30" required pattern="[a-z0-9._\\-]{3,30}" autocapitalize="none" spellcheck="false" placeholder="z. B. lena">
            <small class="hint">3–30 Zeichen: Kleinbuchstaben, Zahlen, Punkt, Bindestrich, Unterstrich.</small>
          </label>
          <label class="field"><span>Passwort</span>
            <input name="password" type="text" minlength="6" required placeholder="Mindestens 6 Zeichen">
          </label>
          <label class="field"><span>Rolle</span>
            <select name="role">
              <option value="athlet">Sportler</option>
              <option value="trainer">Trainer</option>
            </select>
          </label>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Konto anlegen</button></div>
          <p class="muted small">Gib Benutzername und Passwort persönlich weiter, oder der Sportler registriert sich selbst auf der Anmeldeseite.</p>
        </form>
      </section>
      <section class="card">
        <h2 class="card-title">Alle Konten <span class="count">${accounts.length}</span></h2>
        ${accounts.length
          ? accounts.map((u) => {
              let progressText = "";
              if (u.role === "athlet") {
                const tasks = state.assignments.filter((a) => a.athleteId === u.id && a.date >= from && a.date <= to);
                progressText = ` · Diese Woche ${tasks.filter((a) => a.done).length}/${tasks.length} Aufgaben`;
              }
              if (u.role === "admin") {
                return `<div class="account-row">
                  <div class="account-head">
                    <div>
                      <div class="log-title">${esc(u.name)} <span class="tag">@${esc(u.username)}</span></div>
                      <div class="log-meta">Admin-Konto · wird vom Admin verwaltet</div>
                    </div>
                  </div>
                </div>`;
              }
              const own = u.id === state.profile.id;
              return `<div class="account-row">
                <div class="account-head">
                  <div>
                    <div class="log-title">${esc(u.name)} <span class="tag">@${esc(u.username)}</span></div>
                    <div class="log-meta">${u.role === "trainer" ? "Trainer" : "Sportler"}${progressText}</div>
                  </div>
                  <div class="row-actions">
                    <button class="btn btn-ghost btn-sm" data-action="toggle-pw" data-id="${u.id}">Passwort ändern</button>
                    <button class="btn btn-danger btn-sm" data-action="toggle-del" data-id="${u.id}">Konto löschen</button>
                  </div>
                </div>
                <form class="pw-form" data-form="password" data-username="${esc(u.username)}" data-target="${u.id}" hidden autocomplete="off">
                  <input type="text" name="current" placeholder="Aktuelles Passwort" required autocomplete="off">
                  <input type="text" name="next" placeholder="Neues Passwort (min. 6)" minlength="6" required autocomplete="off">
                  <button class="btn btn-primary btn-sm" type="submit">Speichern</button>
                </form>
                <form class="pw-form" data-form="delete-account" data-target="${u.id}" data-name="${esc(u.name)}" hidden autocomplete="off">
                  <input type="password" name="secret" placeholder="Geheimes Passwort" required autocomplete="off">
                  <button class="btn btn-primary btn-sm" type="submit">Endgültig löschen</button>
                  <span class="hint">Löscht das Konto und alle Trainingsdaten unwiderruflich${own ? ". Du wirst danach abgemeldet" : ""}.</span>
                </form>
              </div>`;
            }).join("")
          : '<p class="muted small">Noch keine Konten.</p>'}
        ${deleted.length ? `<div class="deleted-block">
          <h3 class="sub-title">Gelöschte Konten <span class="count">${deleted.length}</span></h3>
          <p class="muted small">Der Login ist gesperrt. Entferne den Benutzer in der Firebase-Konsole unter „Authentication“. Danach hier endgültig entfernen, damit der Benutzername wieder frei wird.</p>
          ${deleted.map((u) => `<div class="account-row is-deleted">
            <div class="account-head">
              <div>
                <div class="log-title">${esc(u.name)} <span class="tag">@${esc(u.username)}</span></div>
                <div class="log-meta">${u.role === "trainer" ? "Trainer" : "Sportler"}${fmtDeletedAt(u)}</div>
              </div>
              <button class="btn btn-ghost btn-sm" data-action="toggle-purge" data-id="${u.id}">Endgültig entfernen</button>
            </div>
            <form class="pw-form" data-form="purge-account" data-target="${u.id}" hidden autocomplete="off">
              <input type="password" name="secret" placeholder="Geheimes Passwort" required autocomplete="off">
              <button class="btn btn-primary btn-sm" type="submit">Endgültig entfernen</button>
              <span class="hint">Nur ausführen, wenn der Login in Firebase schon gelöscht ist. Sonst kann sich das Konto beim nächsten Login neu anlegen.</span>
            </form>
          </div>`).join("")}
        </div>` : ""}
      </section>
    </div>`;
}

/* ---------- Admin: Benutzer und Rollen ---------- */

function viewAdminUsers() {
  const accounts = state.users.filter((u) => !isDeleted(u));
  const trainerCount = accounts.filter((u) => u.role === "trainer").length;
  const athleteCount = accounts.filter((u) => u.role === "athlet").length;
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Admin</div>
        <h1>Benutzer</h1>
      </div>
    </section>
    <section class="stats-row">
      <div class="stat"><div class="stat-value">${accounts.length}</div><div class="stat-label">Konten</div></div>
      <div class="stat"><div class="stat-value">${trainerCount}</div><div class="stat-label">Trainer</div></div>
      <div class="stat"><div class="stat-value">${athleteCount}</div><div class="stat-label">Sportler</div></div>
    </section>
    <section class="card">
      <h2 class="card-title">Alle Benutzer <span class="count">${accounts.length}</span></h2>
      ${accounts.length
        ? accounts.map(adminUserRow).join("")
        : '<p class="muted small">Noch keine Konten.</p>'}
      <p class="muted small" style="margin-top:16px">Die Rolle wird sofort gespeichert. Ein bereits angemeldeter Benutzer muss die Seite neu laden, damit er die neue Ansicht sieht.</p>
    </section>`;
}

function adminUserRow(u) {
  const isAdminRow = u.role === "admin";
  const own = u.id === state.profile.id;
  return `<div class="account-row role-row">
    <div class="role-row-info">
      <div class="log-title">${esc(u.name)} <span class="tag">@${esc(u.username)}</span></div>
      <div class="log-meta">${isAdminRow ? "Admin-Konto" : "Rolle wählen"}${own ? " · das bist du" : ""}</div>
    </div>
    ${isAdminRow
      ? '<span class="chip chip-done">Admin</span>'
      : `<select class="role-select" data-change="user-role" data-id="${u.id}" data-name="${esc(u.name)}" aria-label="Rolle für ${esc(u.name)}">
          <option value="athlet" ${u.role === "athlet" ? "selected" : ""}>Sportler</option>
          <option value="trainer" ${u.role === "trainer" ? "selected" : ""}>Trainer</option>
        </select>`}
  </div>`;
}
