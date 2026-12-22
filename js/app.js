// Oberfläche und Ablauf der Trainingsplattform (Firebase).
import * as fb from "./firebase.js?v=4";

const appEl = document.getElementById("app");

const WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const WEEKDAYS_SHORT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const CATEGORIES = ["Taekwondo", "Kraft", "Technik", "Beweglichkeit", "Kondition", "Sonstiges"];
const CARDIO_TYPES = ["Laufen", "Fahrradfahren", "Konditionstraining", "Schwimmen", "Sonstiges"];

const STATUS_LABEL = {
  geplant: "Geplant",
  offen: "Offen",
  eingereicht: "Eingereicht",
  bestaetigt: "Bestätigt",
  abgelehnt: "Abgelehnt"
};

const state = {
  profile: null,
  view: "woche",
  weekStart: startOfWeek(new Date()),
  users: [],
  exercises: [],
  assignments: [],
  cardioTasks: [],
  cardioEntries: [],
  athleteId: null,
  cardioFilter: "all",
  reviewFilter: "offen",
  editExerciseId: null,
  editTaskId: null,
  flash: null,
  loginError: "",
  loginUsername: "",
  loginNotice: ""
};

// Geheimes Passwort fuer das Loeschen von Konten (nur eine einfache Abfrage im Browser;
// wirklich schuetzen die Firestore-Regeln).
const ADMIN_SECRET = "Admin!";

/* ---------- Helfer ---------- */

const pad2 = (n) => String(n).padStart(2, "0");
const toDateStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const todayStr = () => toDateStr(new Date());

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

function fmtDateTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString("de-DE", { day: "numeric", month: "numeric" })}., ${d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}`;
}

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const isAdmin = () => Boolean(state.profile && state.profile.role === "admin");
const isTrainer = () => Boolean(state.profile && state.profile.role === "trainer");
// Admin und Trainer duerfen alles verwalten; der Admin zusaetzlich Rollen und Trainer-Konten.
const isStaff = () => isAdmin() || isTrainer();
const roleLabel = (role) => (role === "admin" ? "Admin" : role === "trainer" ? "Trainer" : "Sportler");
const athletesOnly = () => state.users.filter((u) => u.role === "athlet" && u.deleted !== true);
const userById = (id) => state.users.find((u) => u.id === id) || null;
const userName = (id) => (userById(id)?.name || "Sportler");
const exerciseOf = (task) => state.exercises.find((e) => e.id === task.exerciseId) || null;

function sortTasks(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const ca = a.createdAt || "";
  const cb = b.createdAt || "";
  if (ca !== cb) return ca < cb ? -1 : 1;
  return String(a.title || "").localeCompare(String(b.title || ""), "de");
}

function sortCardio(list) {
  return [...list].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  });
}

function taskMeta(t) {
  let main = "";
  if (t.sets && t.reps) main = `${t.sets} × ${t.reps}`;
  else if (t.sets) main = `${t.sets} Sätze`;
  else if (t.reps) main = t.reps;
  return [main, t.duration, t.category].filter(Boolean).join(" · ");
}

// "Geplant" = offene Aufgabe, deren Tag noch in der Zukunft liegt.
function displayStatus(t) {
  if (t.status === "offen" && t.date > todayStr()) return "geplant";
  return t.status;
}

function loginErrorMessage(err) {
  const code = (err && err.code) || "";
  if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "auth/invalid-email", "auth/invalid-login-credentials"].includes(code)) {
    return "Benutzername oder Passwort ist falsch.";
  }
  if (code === "auth/too-many-requests") return "Zu viele Versuche. Bitte warte kurz und versuche es erneut.";
  if (code === "auth/network-request-failed") return "Keine Verbindung. Prüfe deine Internetverbindung.";
  if (code === "auth/operation-not-allowed") return "Die Anmeldung ist in Firebase noch nicht aktiviert. Bitte wende dich an deinen Trainer.";
  return "Anmeldung fehlgeschlagen. Bitte versuche es erneut.";
}

function actionErrorMessage(err) {
  const code = (err && err.code) || "";
  if (code === "permission-denied") return "Keine Berechtigung für diese Aktion. Prüfe die Firestore-Regeln.";
  if (["auth/email-already-in-use", "auth/credential-already-in-use"].includes(code)) return "Dieser Benutzername ist bereits vergeben.";
  if (code === "auth/wrong-password" || code === "auth/invalid-credential") return "Das aktuelle Passwort ist falsch.";
  if (code === "auth/weak-password") return "Das Passwort muss mindestens 6 Zeichen haben.";
  if (["unavailable", "auth/network-request-failed", "deadline-exceeded"].includes(code)) return "Keine Verbindung. Bitte versuche es erneut.";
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

  // Festes Admin-Konto (admin1 / Admin!) anlegen, falls es noch fehlt.
  fb.ensureAdminAccount().catch((err) => console.warn("Admin-Konto konnte nicht geprüft werden:", err));

  fb.onAuthChange(async (user) => {
    if (!user) {
      state.profile = null;
      const notice = state.loginNotice || "";
      state.loginNotice = "";
      renderLogin("", notice);
      return;
    }
    try {
      state.profile = await fb.ensureProfile(user);
    } catch (err) {
      console.error(err);
      renderLogin("Profil konnte nicht geladen werden. Prüfe deine Internetverbindung.");
      return;
    }
    if (!state.profile) {
      await fb.logout();
      renderLogin("Für dieses Konto gibt es kein Profil. Bitte wende dich an deinen Trainer.");
      return;
    }
    if (state.profile.deleted === true) {
      state.profile = null;
      await fb.logout();
      return;
    }
    state.loginError = "";
    state.loginUsername = "";
    state.loginNotice = "";
    await enterApp();
  });
}

function resetData() {
  state.users = [];
  state.exercises = [];
  state.assignments = [];
  state.cardioTasks = [];
  state.cardioEntries = [];
  state.athleteId = null;
  state.cardioFilter = "all";
  state.reviewFilter = "offen";
  state.editExerciseId = null;
  state.editTaskId = null;
  state.flash = null;
}

async function enterApp() {
  resetData();
  state.weekStart = startOfWeek(new Date());
  state.view = isStaff() ? "uebersicht" : "woche";
  renderShell();
  await load();
  renderView();
}

async function navigate(view, opts = {}) {
  state.view = view;
  state.flash = null;
  state.editTaskId = null;
  if (opts.athleteId !== undefined) state.athleteId = opts.athleteId;
  if (opts.cardioFilter !== undefined) state.cardioFilter = opts.cardioFilter;
  renderShell();
  await load();
  renderView();
}

async function refresh() {
  await load();
  renderView();
}

async function load() {
  try {
    state.exercises = await fb.listExercises();
    if (isStaff()) {
      state.users = await fb.listUsers();
      state.assignments = await fb.listAllAssignments();
      state.cardioTasks = await fb.listAllCardioTasks();
      state.cardioEntries = await fb.listAllCardio();
      const athletes = athletesOnly();
      if (!state.athleteId || !athletes.some((a) => a.id === state.athleteId)) {
        state.athleteId = athletes.length ? athletes[0].id : null;
      }
    } else {
      const uid = state.profile.id;
      state.assignments = await fb.listAssignmentsByAthlete(uid);
      state.cardioTasks = await fb.listCardioTasksByAthlete(uid);
      state.cardioEntries = await fb.listCardioByAthlete(uid);
    }
  } catch (err) {
    console.error(err);
    state.flash = { type: "error", text: "Daten konnten nicht geladen werden. Prüfe die Verbindung." };
  }
}

async function runAction(fn) {
  try {
    await fn();
  } catch (err) {
    console.error(err);
    state.flash = { type: "error", text: actionErrorMessage(err) };
    renderView();
  }
}

/* ---------- Ereignisse ---------- */

async function onClick(e) {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  const id = el.dataset.id;

  if (action === "logout") { await fb.logout(); return; }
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
  if (action === "open-cardio") { await navigate("ausdauer", { athleteId: el.dataset.athleteId, cardioFilter: el.dataset.athleteId }); return; }
  if (action === "open-review") { state.reviewFilter = "offen"; await navigate("kontrolle"); return; }

  if (action === "plan-copy-prev") { await copyPreviousWeek(); return; }
  if (action === "plan-edit") {
    state.editTaskId = state.editTaskId === id ? null : id;
    state.flash = null;
    renderView();
    return;
  }
  if (action === "plan-delete") {
    if (!confirm("Aufgabe entfernen?")) return;
    await runAction(async () => {
      await fb.deleteAssignment(id);
      await refresh();
    });
    return;
  }

  if (action === "task-submit") {
    const noteEl = document.querySelector(`[data-task-note="${id}"]`);
    const chk = document.querySelector(`[data-task-check="${id}"]`);
    const note = (noteEl ? noteEl.value : "").trim();
    if (!chk || !chk.checked) {
      state.flash = { type: "error", text: "Bitte zuerst „Erledigt“ anhaken." };
      renderView();
      return;
    }
    if (!note) {
      state.flash = { type: "error", text: "Bitte beschreibe kurz, wie das Training gelaufen ist." };
      renderView();
      return;
    }
    await runAction(async () => {
      await fb.submitAssignment(id, note);
      state.flash = { type: "ok", text: "An den Trainer gesendet." };
      await refresh();
    });
    return;
  }

  if (action === "review-ok" || action === "review-reject") {
    const form = el.closest(".review-form");
    const comment = (form?.querySelector('input[name="comment"]')?.value || "").trim();
    const ok = action === "review-ok";
    await runAction(async () => {
      await fb.reviewAssignment(id, ok ? "bestaetigt" : "abgelehnt", comment);
      state.flash = { type: "ok", text: ok ? "Training bestätigt." : "Training abgelehnt. Der Sportler kann es erneut einreichen." };
      await refresh();
    });
    return;
  }

  if (action === "exercise-edit") { state.editExerciseId = id; state.flash = null; renderView(); return; }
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

  if (action === "cardio-task-done") {
    await runAction(async () => {
      await fb.setCardioTaskDone(id, true);
      await refresh();
    });
    return;
  }
  if (action === "cardio-task-delete") {
    if (!confirm("Zugewiesene Ausdauereinheit entfernen?")) return;
    await runAction(async () => {
      await fb.deleteCardioTask(id);
      await refresh();
    });
    return;
  }
  if (action === "cardio-entry-delete") {
    if (!confirm("Eintrag löschen?")) return;
    await runAction(async () => {
      await fb.deleteCardio(id);
      await refresh();
    });
    return;
  }

  if (action === "toggle-pw") {
    const form = document.querySelector(`.pw-form[data-target="${id}"]`);
    if (form) {
      form.hidden = !form.hidden;
      if (!form.hidden) form.querySelector("input")?.focus();
    }
    return;
  }
  if (action === "account-delete") {
    const name = el.dataset.name || "Konto";
    const secret = prompt(`Konto „${name}“ löschen.\nGib das Geheimnis ein:`);
    if (secret === null) return;
    if (secret !== ADMIN_SECRET) {
      state.flash = { type: "error", text: "Falsches Geheimnis. Das Konto wurde nicht gelöscht." };
      renderView();
      return;
    }
    if (id === state.profile.id) {
      // Eigenes Konto: Daten löschen, Login entfernen, abmelden.
      await runAction(async () => {
        await fb.deleteAccountData(id);
        state.loginNotice = "Dein Konto wurde gelöscht.";
        const removed = await fb.deleteOwnLogin();
        if (!removed) await fb.logout();
      });
    } else {
      const login = (userById(id) || {}).username || "";
      await runAction(async () => {
        await fb.deleteAccountData(id);
        state.flash = { type: "ok", text: `Konto „${name}“ (@${login}) wurde gelöscht und gesperrt. Den Login in der Firebase-Konsole unter „Authentication“ entfernen. Danach unten bei „Gelöschte Konten“ auf „Endgültig entfernen“.` };
        await refresh();
      });
    }
    return;
  }
  if (action === "purge-account") {
    const secret = prompt("Profil endgültig entfernen.\nGib das Geheimnis ein:");
    if (secret === null) return;
    if (secret !== ADMIN_SECRET) {
      state.flash = { type: "error", text: "Falsches Geheimnis. Das Profil wurde nicht entfernt." };
      renderView();
      return;
    }
    await runAction(async () => {
      await fb.removeDeletedProfile(id);
      state.flash = { type: "ok", text: "Profil endgültig entfernt. Der Benutzername ist frei, sobald der Login in Firebase gelöscht ist." };
      await refresh();
    });
    return;
  }
}

async function onChange(e) {
  const t = e.target;
  if (t.matches("select[data-change]")) {
    if (t.dataset.change === "plan-athlete") {
      state.athleteId = t.value;
      state.editTaskId = null;
      renderView();
    } else if (t.dataset.change === "cardio-filter") {
      state.cardioFilter = t.value;
      renderView();
    } else if (t.dataset.change === "review-filter") {
      state.reviewFilter = t.value;
      renderView();
    } else if (t.dataset.change === "user-role") {
      const role = t.value === "trainer" ? "trainer" : "athlet";
      const name = t.dataset.name || "Konto";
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
    const weeks = Math.min(12, Math.max(1, parseInt(fd.get("weeks"), 10) || 1));
    const base = fromDateStr(form.dataset.date);
    const rows = Array.from({ length: weeks }, (_, i) => ({
      athleteId: state.athleteId,
      exerciseId: ex.id,
      title: ex.title,
      category: ex.category || "",
      date: toDateStr(addDays(base, i * 7)),
      sets: Number.isFinite(sets) && sets > 0 ? sets : null,
      reps: String(fd.get("reps") || "").trim(),
      duration: String(fd.get("duration") || "").trim(),
      note: String(fd.get("note") || "").trim()
    }));
    await runAction(async () => {
      await fb.addAssignments(rows);
      await refresh();
    });
  } else if (kind === "plan-edit") {
    const sets = parseInt(fd.get("sets"), 10);
    const patch = {
      date: String(fd.get("date") || ""),
      sets: Number.isFinite(sets) && sets > 0 ? sets : null,
      reps: String(fd.get("reps") || "").trim(),
      duration: String(fd.get("duration") || "").trim(),
      note: String(fd.get("note") || "").trim()
    };
    if (!patch.date) { release(); return; }
    await runAction(async () => {
      await fb.updateAssignment(form.dataset.id, patch);
      state.editTaskId = null;
      state.flash = { type: "ok", text: "Aufgabe gespeichert." };
      await refresh();
    });
  } else if (kind === "exercise") {
    const data = {
      title: String(fd.get("title") || "").trim(),
      category: String(fd.get("category") || "Sonstiges"),
      description: String(fd.get("description") || "").trim(),
      reps: String(fd.get("reps") || "").trim(),
      duration: String(fd.get("duration") || "").trim(),
      execution: String(fd.get("execution") || "").trim()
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
  } else if (kind === "cardio-task") {
    const athleteId = String(fd.get("athleteId") || "");
    const type = String(fd.get("type") || "Sonstiges");
    const date = String(fd.get("date") || "");
    if (!athleteId || !date) { release(); return; }
    await runAction(async () => {
      await fb.addCardioTask({
        athleteId: athleteId,
        date,
        type,
        target: String(fd.get("target") || "").trim(),
        note: String(fd.get("note") || "").trim()
      });
      state.flash = { type: "ok", text: "Ausdauereinheit zugewiesen." };
      await refresh();
    });
  } else if (kind === "cardio-entry") {
    const own = form.dataset.own === "1";
    const athleteId = own ? state.profile.id : String(fd.get("athleteId") || "");
    const durationMin = parseInt(fd.get("duration"), 10);
    const distanceRaw = String(fd.get("distance") || "").trim().replace(",", ".");
    const distanceKm = distanceRaw === "" ? null : Number(distanceRaw);
    if (!athleteId || !Number.isFinite(durationMin) || durationMin <= 0 || durationMin > 600) {
      release();
      state.flash = { type: "error", text: "Bitte eine Dauer zwischen 1 und 600 Minuten eingeben." };
      renderView();
      return;
    }
    await runAction(async () => {
      await fb.addCardio({
        athleteId: athleteId,
        date: String(fd.get("date") || todayStr()),
        type: String(fd.get("type") || "Sonstiges"),
        durationMin: durationMin,
        distanceKm: distanceKm !== null && Number.isFinite(distanceKm) && distanceKm >= 0 ? Math.round(distanceKm * 10) / 10 : null,
        note: String(fd.get("note") || "").trim()
      });
      state.flash = { type: "ok", text: "Ausdauereinheit gespeichert." };
      await refresh();
    });
  } else if (kind === "account") {
    const name = String(fd.get("name") || "").trim();
    const username = fb.normalizeUsername(fd.get("username"));
    const password = String(fd.get("password") || "");
    const roleRaw = String(fd.get("role") || "athlet");
    const role = ["trainer", "admin"].includes(roleRaw) ? roleRaw : "athlet";
    if (!name || !fb.isValidUsername(username)) {
      release();
      state.flash = { type: "error", text: "Benutzername: 3 bis 30 Zeichen, nur Kleinbuchstaben, Zahlen, Punkt, Bindestrich oder Unterstrich." };
      renderView();
      return;
    }
    if (password.length < 6) {
      release();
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
    const current = String(fd.get("current") || "");
    const next = String(fd.get("next") || "");
    const username = form.dataset.username || "";
    if (!current) {
      release();
      state.flash = { type: "error", text: "Bitte das aktuelle Passwort eingeben." };
      renderView();
      return;
    }
    if (next.length < 6) {
      release();
      state.flash = { type: "error", text: "Das neue Passwort muss mindestens 6 Zeichen haben." };
      renderView();
      return;
    }
    await runAction(async () => {
      await fb.changePassword(username, current, next);
      const target = userById(form.dataset.target);
      state.flash = { type: "ok", text: target ? `Neues Passwort für ${target.name} gespeichert.` : "Passwort gespeichert." };
      await refresh();
    });
  } else {
    release();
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
    state.loginError = loginErrorMessage(err);
    renderLogin();
  }
}

async function copyPreviousWeek() {
  if (!state.athleteId) return;
  const prevStart = addDays(state.weekStart, -7);
  const from = toDateStr(prevStart);
  const to = toDateStr(addDays(prevStart, 6));
  const curFrom = toDateStr(state.weekStart);
  const curTo = toDateStr(addDays(state.weekStart, 6));
  const mine = state.assignments.filter((a) => a.athleteId === state.athleteId);
  const src = mine.filter((a) => a.date >= from && a.date <= to);
  if (!src.length) {
    state.flash = { type: "error", text: "Die Vorwoche enthält keine Aufgaben zum Übernehmen." };
    renderView();
    return;
  }
  const existing = new Set(
    mine.filter((a) => a.date >= curFrom && a.date <= curTo).map((a) => `${a.date}|${a.exerciseId || a.title}`)
  );
  const rows = [];
  for (const t of src) {
    const nd = toDateStr(addDays(fromDateStr(t.date), 7));
    const key = `${nd}|${t.exerciseId || t.title}`;
    if (existing.has(key) || nd > curTo) continue;
    existing.add(key);
    rows.push({
      athleteId: t.athleteId,
      exerciseId: t.exerciseId,
      title: t.title,
      category: t.category || "",
      date: nd,
      sets: t.sets ?? null,
      reps: t.reps || "",
      duration: t.duration || "",
      note: t.note || ""
    });
  }
  if (!rows.length) {
    state.flash = { type: "ok", text: "Alle Aufgaben der Vorwoche sind bereits im Plan." };
    renderView();
    return;
  }
  await runAction(async () => {
    await fb.addAssignments(rows);
    state.flash = { type: "ok", text: `${rows.length} ${rows.length === 1 ? "Aufgabe" : "Aufgaben"} aus der Vorwoche übernommen.` };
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
          <li>Auf der Website mit Admin <strong>Admin1</strong> / <strong>Admin!</strong> anmelden (wird automatisch angelegt).</li>
        </ol>
      </div>
    </div>`;
}

function renderLogin(errorText, noticeText) {
  if (errorText) state.loginError = errorText;
  const notice = noticeText || "";
  appEl.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card">
        <div class="auth-brand"><img class="auth-logo" src="assets/logo.png" alt="Logo TKD Marchtrenk"></div>
        <h1 class="auth-title">Trainingsplattform</h1>
        <p class="auth-sub">Privater Bereich für Trainer und Sportler.</p>
        ${notice ? `<div class="alert" role="status">${esc(notice)}</div>` : ""}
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
        <p class="auth-foot">Zugangsdaten bekommst du von deinem Trainer.</p>
      </div>
    </div>`;

  const userInput = appEl.querySelector('input[name="username"]');
  const pwInput = appEl.querySelector('input[name="password"]');
  if (state.loginError) { if (pwInput) pwInput.focus(); }
  else if (userInput && !state.loginUsername) userInput.focus();
}

/* ---------- Rahmen ---------- */

function navItems() {
  if (isStaff()) {
    return [
      ["uebersicht", "Übersicht"],
      ["plan", "Kalender"],
      ["uebungen", "Übungen"],
      ["ausdauer", "Ausdauer"],
      ["kontrolle", "Kontrolle"],
      ["konten", "Konten"]
    ];
  }
  return [
    ["woche", "Woche"],
    ["ausdauer", "Ausdauer"]
  ];
}

function renderShell() {
  const home = isStaff() ? "uebersicht" : "woche";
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
  if (isStaff()) {
    if (state.view === "uebersicht") html = viewOverviewTrainer();
    else if (state.view === "plan") html = viewPlanTrainer();
    else if (state.view === "uebungen") html = viewExercisesTrainer();
    else if (state.view === "ausdauer") html = viewCardioTrainer();
    else if (state.view === "kontrolle") html = viewReviewTrainer();
    else if (state.view === "konten") html = viewAccountsTrainer();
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

function chipHtml(status) {
  return `<span class="chip chip-${status}">${STATUS_LABEL[status]}</span>`;
}

/* ---------- Sportler: Wochenkalender ---------- */

function tasksForDate(dateStr) {
  return state.assignments.filter((a) => a.date === dateStr).sort(sortTasks);
}

function viewWeekAthlete() {
  const [from, to] = weekRange();
  const weekTasks = state.assignments.filter((a) => a.date >= from && a.date <= to);
  const confirmed = weekTasks.filter((a) => a.status === "bestaetigt").length;
  const open = weekTasks.filter((a) => a.status === "offen" || a.status === "abgelehnt").length;
  const pct = weekTasks.length ? Math.round((confirmed / weekTasks.length) * 100) : 0;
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
        <span class="progress-label">Bestätigte Aufgaben · ${open} noch offen</span>
        <span class="progress-value">${confirmed} / ${weekTasks.length}</span>
      </div>
      <div class="bar"><div class="bar-fill" style="width:${pct}%"></div></div>
    </section>
    <section class="week-grid">
      ${weekDays().map((d) => dayCardAthlete(d)).join("")}
    </section>`;
}

function dayCardAthlete(d) {
  const ds = toDateStr(d);
  const tasks = tasksForDate(ds);
  const isToday = ds === todayStr();
  return `<article class="day ${isToday ? "is-today" : ""}">
    <header class="day-head">
      <span class="day-name">${WEEKDAYS[weekdayIndex(d)]}</span>
      <span class="day-date">${fmtDay(d)}</span>
      ${isToday ? '<span class="day-tag">Heute</span>' : ""}
    </header>
    <div class="day-body">
      ${tasks.length ? tasks.map(taskCardAthlete).join("") : '<p class="muted small">Keine Aufgaben</p>'}
    </div>
  </article>`;
}

function taskCardAthlete(t) {
  const st = displayStatus(t);
  const ex = exerciseOf(t);
  const meta = taskMeta(t);
  const canSubmit = t.status === "offen" || t.status === "abgelehnt";
  const details = ex ? [ex.description, ex.execution].filter(Boolean) : [];
  return `<div class="task task-athlete task-${st}">
    <div class="task-main">
      <div class="task-head-row">
        <div class="task-title">${esc(t.title)}</div>
        ${chipHtml(st)}
      </div>
      ${meta ? `<div class="task-meta">${esc(meta)}</div>` : ""}
      ${t.note ? `<div class="task-note"><span class="note-label">Hinweis Trainer</span>${esc(t.note)}</div>` : ""}
      ${details.length ? `<details class="task-details"><summary>Übungsdetails</summary><div class="task-detail-body">${details.map((x) => `<p>${esc(x)}</p>`).join("")}</div></details>` : ""}
      ${t.status === "abgelehnt" ? `<div class="review-rejected"><span class="note-label">Abgelehnt vom Trainer</span>${esc(t.reviewNote || "Bitte erneut einreichen.")}</div>` : ""}
      ${t.status === "bestaetigt" && t.reviewNote ? `<div class="task-review-note">Kommentar Trainer: ${esc(t.reviewNote)}</div>` : ""}
      ${canSubmit ? `
        <label class="athlete-note">
          <span class="note-label">${t.status === "abgelehnt" ? "Bericht überarbeiten" : "Was hast du gemacht?"}</span>
          <textarea rows="2" maxlength="1000" placeholder="z. B. 3 Sätze gemacht, Technik war gut …" data-task-note="${t.id}">${esc(t.athleteNote || "")}</textarea>
        </label>
        <div class="submit-row">
          <label class="check"><input type="checkbox" data-task-check="${t.id}"><span>Erledigt</span></label>
          <button class="btn btn-primary btn-sm" data-action="task-submit" data-id="${t.id}">${t.status === "abgelehnt" ? "Erneut einreichen" : "An Trainer senden"}</button>
        </div>`
      : `<div class="task-report"><span class="note-label">Dein Bericht</span>${esc(t.athleteNote)}</div>
         <div class="task-status-line">${t.status === "eingereicht"
              ? `Eingereicht am ${esc(fmtDateTime(t.submittedAt))} – wartet auf den Trainer.`
              : `Vom Trainer bestätigt${t.reviewedAt ? ` am ${esc(fmtDateTime(t.reviewedAt))}` : ""}.`}</div>`}
    </div>
  </div>`;
}

/* ---------- Sportler: Ausdauer ---------- */

function viewCardioAthlete() {
  const tasks = sortCardio(state.cardioTasks);
  const entries = sortCardio(state.cardioEntries);
  const openTasks = tasks.filter((t) => !t.done).length;
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Ausdauer</div>
        <h1>Deine Ausdauereinheiten</h1>
      </div>
    </section>
    <div class="two-col">
      <section class="card">
        <h2 class="card-title">Einheit dokumentieren</h2>
        ${cardioEntryForm([], todayStr(), true)}
      </section>
      <div class="col-stack">
        <section class="card">
          <h2 class="card-title">Vom Trainer zugewiesen <span class="count">${openTasks} offen</span></h2>
          ${tasks.length
            ? tasks.map((t) => cardioTaskRowAthlete(t)).join("")
            : '<p class="muted small">Keine zugewiesenen Einheiten.</p>'}
        </section>
        <section class="card">
          <h2 class="card-title">Dein Verlauf <span class="count">${entries.length}</span></h2>
          ${entries.length
            ? entries.map((e) => cardioEntryRow(e, false)).join("")
            : '<p class="muted small">Noch keine Einheiten eingetragen.</p>'}
        </section>
      </div>
    </div>`;
}

function cardioTaskRowAthlete(t) {
  const overdue = !t.done && t.date < todayStr();
  return `<div class="log-row">
    <div class="log-main">
      <div class="log-title">${esc(t.type)}${overdue ? ' <span class="tag">überfällig</span>' : ""}</div>
      <div class="log-meta">${esc(fmtDateLong(t.date))}${t.target ? ` · ${esc(t.target)}` : ""}</div>
      ${t.note ? `<div class="log-note">${esc(t.note)}</div>` : ""}
      ${t.done ? `<div class="task-status-line">Erledigt am ${esc(fmtDateTime(t.doneAt))}</div>` : ""}
    </div>
    ${t.done
      ? `<span class="chip chip-bestaetigt">Erledigt</span>`
      : `<button class="btn btn-primary btn-sm" data-action="cardio-task-done" data-id="${t.id}">Erledigt</button>`}
  </div>`;
}

/* ---------- Trainer: Übersicht ---------- */

function viewOverviewTrainer() {
  const [from, to] = weekRange();
  const athletes = athletesOnly();
  const weekA = state.assignments.filter((a) => a.date >= from && a.date <= to);
  const weekC = state.cardioEntries.filter((c) => c.date >= from && c.date <= to);
  const pending = state.assignments.filter((a) => a.status === "eingereicht").length;
  const confirmed = weekA.filter((a) => a.status === "bestaetigt").length;
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Übersicht</div>
        <h1>${esc(fmtWeek(state.weekStart))}</h1>
      </div>
      ${weekBar()}
    </section>
    <section class="stats-row stats-row-4">
      <div class="stat"><div class="stat-value">${athletes.length}</div><div class="stat-label">Sportler</div></div>
      <div class="stat"><div class="stat-value">${confirmed} / ${weekA.length}</div><div class="stat-label">Bestätigt</div></div>
      <div class="stat"><div class="stat-value">${pending}</div><div class="stat-label">Zur Prüfung</div></div>
      <div class="stat"><div class="stat-value">${weekC.length}</div><div class="stat-label">Ausdauereinheiten</div></div>
    </section>
    ${pending ? `<div class="banner banner-error" role="status">
        <span>${pending} ${pending === 1 ? "eingereichte Aufgabe wartet" : "eingereichte Aufgaben warten"} auf deine Kontrolle.</span>
        <button class="btn btn-primary btn-sm" data-action="open-review">Zur Kontrolle</button>
      </div>` : ""}
    ${athletes.length
      ? `<section class="athlete-grid">${athletes.map((a) => athleteOverviewCard(a, weekA, weekC)).join("")}</section>`
      : `<div class="card empty">
          <p class="muted">Noch keine Sportler angelegt.</p>
          <button class="btn btn-primary" data-action="nav" data-view="konten">Konto anlegen</button>
        </div>`}`;
}

function athleteOverviewCard(a, weekA, weekC) {
  const tasks = weekA.filter((t) => t.athleteId === a.id).sort(sortTasks);
  const confirmed = tasks.filter((t) => t.status === "bestaetigt").length;
  const pct = tasks.length ? Math.round((confirmed / tasks.length) * 100) : 0;
  const cardio = weekC.filter((c) => c.athleteId === a.id);
  const cardioMin = cardio.reduce((s, c) => s + (Number(c.durationMin) || 0), 0);
  return `<article class="card athlete-card">
    <header class="athlete-head">
      <div>
        <h2 class="athlete-name">${esc(a.name)}</h2>
        <div class="muted small">@${esc(a.username)}</div>
      </div>
      <div class="row-actions">
        <button class="btn btn-ghost btn-sm" data-action="open-plan" data-athlete-id="${a.id}">Kalender</button>
        <button class="btn btn-ghost btn-sm" data-action="open-cardio" data-athlete-id="${a.id}">Ausdauer</button>
      </div>
    </header>
    <div class="progress-top">
      <span class="progress-label">Aufgaben diese Woche</span>
      <span class="progress-value">${confirmed} / ${tasks.length} bestätigt</span>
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
            const st = displayStatus(t);
            return `<div class="ov-task">
              <span class="ov-date">${WEEKDAYS_SHORT[weekdayIndex(d)]} ${fmtDay(d)}</span>
              <span class="ov-title">${esc(t.title)}</span>
              ${chipHtml(st)}
              ${t.athleteNote ? `<div class="ov-note">„${esc(t.athleteNote)}“</div>` : ""}
            </div>`;
          }).join("")
        : '<p class="muted small">Keine Aufgaben in dieser Woche.</p>'}
    </div>
  </article>`;
}

/* ---------- Trainer: Wochenkalender ---------- */

function viewPlanTrainer() {
  const athletes = athletesOnly();
  const selected = athletes.find((a) => a.id === state.athleteId);
  const [from, to] = weekRange();
  const mine = selected ? state.assignments.filter((a) => a.athleteId === selected.id) : [];
  const weekTasks = mine.filter((a) => a.date >= from && a.date <= to);
  const history = mine
    .filter((a) => a.date < from && a.status !== "offen")
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, 15);

  let body;
  if (!athletes.length) {
    body = `<div class="card empty">
      <p class="muted">Lege zuerst einen Sportler an, um einen Wochenplan zu erstellen.</p>
      <button class="btn btn-primary" data-action="nav" data-view="konten">Konto anlegen</button>
    </div>`;
  } else if (!state.exercises.length) {
    body = `<div class="card empty">
      <p class="muted">Es gibt noch keine Übungen. Erstelle zuerst deinen Übungskatalog.</p>
      <button class="btn btn-primary" data-action="nav" data-view="uebungen">Zu den Übungen</button>
    </div>`;
  } else {
    body = `<section class="week-grid">${weekDays().map((d) => dayCardPlan(d)).join("")}</section>`;
  }

  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Wochenkalender</div>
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
      <span class="toolbar-info">${selected ? `${weekTasks.length} ${weekTasks.length === 1 ? "Aufgabe" : "Aufgaben"} in dieser Woche` : ""}${isAdmin() ? " · Als Admin siehst und änderst du die Pläne aller." : ""}</span>
    </section>
    ${body}
    ${selected && history.length ? `
      <section class="card history-card">
        <h2 class="card-title">Bisherige Einträge <span class="count">${history.length}</span></h2>
        ${history.map((t) => {
          const st = displayStatus(t);
          return `<div class="log-row">
            <div class="log-main">
              <div class="log-title">${esc(t.title)} <span class="tag">${esc(fmtDateLong(t.date))}</span></div>
              ${t.athleteNote ? `<div class="log-note">„${esc(t.athleteNote)}“</div>` : ""}
              ${t.reviewNote ? `<div class="log-meta">Kommentar Trainer: ${esc(t.reviewNote)}</div>` : ""}
            </div>
            ${chipHtml(st)}
          </div>`;
        }).join("")}
      </section>` : ""}`;
}

function dayCardPlan(d) {
  const ds = toDateStr(d);
  const tasks = state.assignments.filter((a) => a.athleteId === state.athleteId && a.date === ds).sort(sortTasks);
  const isToday = ds === todayStr();
  return `<article class="day ${isToday ? "is-today" : ""}">
    <header class="day-head">
      <span class="day-name">${WEEKDAYS[weekdayIndex(d)]}</span>
      <span class="day-date">${fmtDay(d)}</span>
      ${isToday ? '<span class="day-tag">Heute</span>' : ""}
    </header>
    <div class="day-body">
      ${tasks.length ? tasks.map(planTaskRow).join("") : '<p class="muted small">Keine Aufgaben</p>'}
      ${addTaskForm(ds)}
    </div>
  </article>`;
}

function planTaskRow(t) {
  const st = displayStatus(t);
  if (state.editTaskId === t.id) {
    return `<div class="task task-compact">
      <form class="edit-task" data-form="plan-edit" data-id="${t.id}">
        <div class="add-task-row">
          <label class="field field-compact"><span>Datum</span><input type="date" name="date" value="${t.date}" required></label>
          <label class="field field-compact"><span>Sätze</span><input type="number" name="sets" min="1" max="99" value="${t.sets ?? ""}"></label>
        </div>
        <div class="add-task-row">
          <input type="text" name="reps" maxlength="30" placeholder="Wdh." value="${esc(t.reps)}" aria-label="Wiederholungen">
          <input type="text" name="duration" maxlength="30" placeholder="Dauer" value="${esc(t.duration)}" aria-label="Dauer">
        </div>
        <input type="text" name="note" maxlength="200" placeholder="Hinweis (optional)" value="${esc(t.note)}" aria-label="Hinweis">
        <div class="form-actions">
          <button class="btn btn-primary btn-sm" type="submit">Speichern</button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="plan-edit" data-id="${t.id}">Abbrechen</button>
        </div>
      </form>
    </div>`;
  }
  const meta = taskMeta(t);
  return `<div class="task task-compact">
    <div class="task-actions">
      <button class="btn btn-icon" data-action="plan-edit" data-id="${t.id}" aria-label="Aufgabe bearbeiten">✎</button>
      <button class="btn btn-icon btn-danger" data-action="plan-delete" data-id="${t.id}" aria-label="Aufgabe entfernen">×</button>
    </div>
    <div class="task-main">
      <div class="task-title">${esc(t.title)}</div>
      ${meta ? `<div class="task-meta">${esc(meta)}</div>` : ""}
      ${t.note ? `<div class="task-note">${esc(t.note)}</div>` : ""}
      <div class="task-status">${chipHtml(st)}</div>
      ${t.athleteNote ? `<div class="task-athlete-note">„${esc(t.athleteNote)}“</div>` : ""}
      ${t.reviewNote ? `<div class="task-review-note">Kommentar Trainer: ${esc(t.reviewNote)}</div>` : ""}
    </div>
  </div>`;
}

function addTaskForm(ds) {
  return `<form class="add-task" data-form="plan-add" data-date="${ds}">
    <select name="exerciseId" aria-label="Übung wählen" required>
      <option value="">Übung wählen …</option>
      ${state.exercises.map((ex) => `<option value="${ex.id}">${esc(ex.title)}${ex.category ? ` · ${esc(ex.category)}` : ""}</option>`).join("")}
    </select>
    <div class="add-task-row">
      <input type="number" name="sets" min="1" max="99" placeholder="Sätze" aria-label="Sätze">
      <input type="text" name="reps" maxlength="30" placeholder="Wdh." aria-label="Wiederholungen">
    </div>
    <div class="add-task-row">
      <input type="text" name="duration" maxlength="30" placeholder="Dauer" aria-label="Dauer">
      <select name="weeks" aria-label="Für wie viele Wochen">
        ${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}">${n === 1 ? "1 Woche" : n + " Wochen"}</option>`).join("")}
      </select>
    </div>
    <input type="text" name="note" maxlength="200" placeholder="Hinweis (optional)" aria-label="Hinweis">
    <button class="btn btn-primary btn-sm" type="submit">+ Aufgabe</button>
  </form>`;
}

/* ---------- Trainer: Übungen ---------- */

function viewExercisesTrainer() {
  const ed = state.exercises.find((e) => e.id === state.editExerciseId) || null;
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
          <label class="field"><span>Name</span>
            <input name="title" type="text" maxlength="80" required value="${esc(ed?.title || "")}" placeholder="z. B. Ap-Chagi Technik">
          </label>
          <label class="field"><span>Kategorie</span>
            <select name="category">
              ${CATEGORIES.map((c) => `<option value="${c}" ${ed && ed.category === c ? "selected" : ""}>${c}</option>`).join("")}
            </select>
          </label>
          <label class="field"><span>Beschreibung</span>
            <textarea name="description" rows="3" maxlength="600" placeholder="Ablauf, Fokus, Hinweise …">${esc(ed?.description || "")}</textarea>
          </label>
          <label class="field"><span>Wiederholungen</span>
            <input name="reps" type="text" maxlength="40" value="${esc(ed?.reps || "")}" placeholder="z. B. 10 pro Seite">
          </label>
          <label class="field"><span>Dauer</span>
            <input name="duration" type="text" maxlength="40" value="${esc(ed?.duration || "")}" placeholder="z. B. 3 × 2 Minuten">
          </label>
          <label class="field"><span>Ausführung</span>
            <textarea name="execution" rows="3" maxlength="600" placeholder="z. B. langsam starten, Hüfte drehen …">${esc(ed?.execution || "")}</textarea>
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
                <div class="log-title">${esc(ex.title)} <span class="tag">${esc(ex.category)}</span></div>
                ${ex.reps || ex.duration ? `<div class="log-meta">${esc([ex.reps, ex.duration].filter(Boolean).join(" · "))}</div>` : ""}
                ${ex.description ? `<div class="log-note">${esc(ex.description)}</div>` : ""}
                ${ex.execution ? `<div class="log-meta">Ausführung: ${esc(ex.execution)}</div>` : ""}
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

function cardioEntryForm(athletes, today, own) {
  return `<form class="form-stack" data-form="cardio-entry" ${own ? 'data-own="1"' : ""}>
    <div class="form-grid">
      ${own ? "" : `<label class="field field-wide"><span>Sportler</span>
        <select name="athleteId" required>${athletes.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select>
      </label>`}
      <label class="field"><span>Datum</span><input type="date" name="date" value="${today}" required></label>
      <label class="field"><span>Trainingsart</span>
        <select name="type">${CARDIO_TYPES.map((t) => `<option value="${t}">${t}</option>`).join("")}</select>
      </label>
      <label class="field"><span>Dauer (Min.)</span><input type="number" name="duration" min="1" max="600" step="1" required placeholder="45"></label>
      <label class="field"><span>Distanz (km)</span><input type="number" name="distance" min="0" max="500" step="0.1" placeholder="optional"></label>
      <label class="field field-wide"><span>Kommentar</span><input type="text" name="note" maxlength="300" placeholder="z. B. ruhiger Dauerlauf, Intervallläufe"></label>
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit">Einheit speichern</button></div>
  </form>`;
}

function cardioEntryRow(e, showAthlete) {
  return `<div class="log-row">
    <div class="log-main">
      <div class="log-title">${esc(e.type)}${showAthlete ? ` <span class="tag">${esc(userName(e.athleteId))}</span>` : ""}</div>
      <div class="log-meta">${esc(fmtDateLong(e.date))} · ${esc(e.durationMin)} Min.${e.distanceKm ? ` · ${esc(e.distanceKm)} km` : ""}</div>
      ${e.note ? `<div class="log-note">${esc(e.note)}</div>` : ""}
    </div>
    <button class="btn btn-icon btn-danger" data-action="cardio-entry-delete" data-id="${e.id}" aria-label="Eintrag löschen">×</button>
  </div>`;
}

function viewCardioTrainer() {
  const athletes = athletesOnly();
  const filter = athletes.some((a) => a.id === state.cardioFilter) ? state.cardioFilter : "all";
  const filterSelect = `<label class="field field-compact"><span>Sportler</span>
      <select data-change="cardio-filter">
        <option value="all" ${filter === "all" ? "selected" : ""}>Alle</option>
        ${athletes.map((a) => `<option value="${a.id}" ${filter === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
      </select>
    </label>`;
  const tasks = sortCardio(state.cardioTasks.filter((t) => filter === "all" || t.athleteId === filter));
  const entries = sortCardio(state.cardioEntries.filter((c) => filter === "all" || c.athleteId === filter));
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Ausdauer</div>
        <h1>Ausdauertraining</h1>
      </div>
    </section>
    <div class="two-col">
      <section class="card">
        <h2 class="card-title">Einheit zuweisen</h2>
        ${athletes.length
          ? `<form class="form-stack" data-form="cardio-task">
              <div class="form-grid">
                <label class="field field-wide"><span>Sportler</span>
                  <select name="athleteId" required>${athletes.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select>
                </label>
                <label class="field"><span>Datum</span><input type="date" name="date" value="${todayStr()}" required></label>
                <label class="field"><span>Trainingsart</span>
                  <select name="type">${CARDIO_TYPES.map((t) => `<option value="${t}">${t}</option>`).join("")}</select>
                </label>
                <label class="field field-wide"><span>Ziel</span><input type="text" name="target" maxlength="80" placeholder="z. B. 30 Min. locker / 5 km"></label>
                <label class="field field-wide"><span>Hinweis</span><input type="text" name="note" maxlength="200" placeholder="optional"></label>
              </div>
              <div class="form-actions"><button class="btn btn-primary" type="submit">Zuweisen</button></div>
            </form>`
          : '<p class="muted small">Lege zuerst unter „Konten“ einen Sportler an.</p>'}
      </section>
      <section class="card">
        <div class="card-head-row">
          <h2 class="card-title">Zugewiesene Einheiten <span class="count">${tasks.length}</span></h2>
          ${filterSelect}
        </div>
        ${tasks.length
          ? tasks.map((t) => `<div class="log-row">
              <div class="log-main">
                <div class="log-title">${esc(t.type)} <span class="tag">${esc(userName(t.athleteId))}</span></div>
                <div class="log-meta">${esc(fmtDateLong(t.date))}${t.target ? ` · Ziel: ${esc(t.target)}` : ""}</div>
                ${t.note ? `<div class="log-note">${esc(t.note)}</div>` : ""}
                ${t.done ? `<div class="task-status-line">Erledigt am ${esc(fmtDateTime(t.doneAt))}</div>` : ""}
              </div>
              <div class="row-actions">
                ${t.done ? '<span class="chip chip-bestaetigt">Erledigt</span>' : '<span class="chip">Offen</span>'}
                <button class="btn btn-icon btn-danger" data-action="cardio-task-delete" data-id="${t.id}" aria-label="Einheit entfernen">×</button>
              </div>
            </div>`).join("")
          : '<p class="muted small">Keine zugewiesenen Einheiten.</p>'}
      </section>
    </div>
    <section class="card cardio-log-card">
      <h2 class="card-title">Eingetragene Einheiten <span class="count">${entries.length}</span></h2>
      ${entries.length
        ? entries.map((e) => cardioEntryRow(e, true)).join("")
        : '<p class="muted small">Noch keine Einheiten eingetragen.</p>'}
    </section>`;
}

/* ---------- Trainer: Kontrolle ---------- */

function viewReviewTrainer() {
  const filter = state.reviewFilter;
  const reported = state.assignments.filter((a) => a.status !== "offen");
  const list = reported
    .filter((a) => filter === "alle" || (filter === "offen" ? a.status === "eingereicht" : a.status === filter))
    .sort((a, b) => String(b.submittedAt || "").localeCompare(String(a.submittedAt || "")));
  const pending = state.assignments.filter((a) => a.status === "eingereicht").length;
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Kontrolle</div>
        <h1>Eingereichte Trainings</h1>
      </div>
    </section>
    <section class="toolbar">
      <label class="field field-inline"><span>Anzeigen</span>
        <select data-change="review-filter">
          <option value="offen" ${filter === "offen" ? "selected" : ""}>Zur Prüfung (${pending})</option>
          <option value="bestaetigt" ${filter === "bestaetigt" ? "selected" : ""}>Bestätigt</option>
          <option value="abgelehnt" ${filter === "abgelehnt" ? "selected" : ""}>Abgelehnt</option>
          <option value="alle" ${filter === "alle" ? "selected" : ""}>Alle</option>
        </select>
      </label>
      <span class="toolbar-info">${list.length} ${list.length === 1 ? "Eintrag" : "Einträge"}</span>
    </section>
    ${list.length
      ? `<section class="card">${list.map(reviewRow).join("")}</section>`
      : `<div class="card empty"><p class="muted">Keine Einträge in dieser Ansicht.</p></div>`}`;
}

function reviewRow(t) {
  const st = displayStatus(t);
  return `<div class="review-row">
    <div class="review-head">
      <div>
        <div class="log-title">${esc(t.title)} <span class="tag">${esc(userName(t.athleteId))}</span></div>
        <div class="log-meta">${esc(fmtDateLong(t.date))} · eingereicht ${esc(fmtDateTime(t.submittedAt))}</div>
      </div>
      ${chipHtml(st)}
    </div>
    <div class="review-note">„${esc(t.athleteNote)}“</div>
    ${t.status === "eingereicht"
      ? `<div class="review-form">
          <input type="text" name="comment" maxlength="300" placeholder="Kommentar an den Sportler (optional)" aria-label="Kommentar">
          <div class="form-actions">
            <button class="btn btn-primary btn-sm" type="button" data-action="review-ok" data-id="${t.id}">Bestätigen</button>
            <button class="btn btn-ghost btn-sm" type="button" data-action="review-reject" data-id="${t.id}">Ablehnen</button>
          </div>
        </div>`
      : (t.reviewNote ? `<div class="task-review-note">Kommentar Trainer: ${esc(t.reviewNote)}</div>` : "")}
  </div>`;
}

/* ---------- Trainer: Konten ---------- */

function viewAccountsTrainer() {
  const [from, to] = weekRange();
  const sorted = state.users.filter((u) => u.deleted !== true);
  const deletedUsers = state.users.filter((u) => u.deleted === true);
  return `
    <section class="page-head">
      <div>
        <div class="eyebrow">Konten</div>
        <h1>${isAdmin() ? "Alle Konten" : "Trainer und Sportler"}</h1>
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
            <small class="hint">3 bis 30 Zeichen: Kleinbuchstaben, Zahlen, Punkt, Bindestrich oder Unterstrich.</small>
          </label>
          <label class="field"><span>Passwort</span>
            <input name="password" type="text" minlength="6" required placeholder="Mindestens 6 Zeichen">
          </label>
          <label class="field"><span>Rolle</span>
            <select name="role">
              <option value="athlet">Sportler</option>
              <option value="trainer">Trainer</option>
              ${isAdmin() ? '<option value="admin">Admin</option>' : ""}
            </select>
          </label>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Konto anlegen</button></div>
          <p class="muted small">Gib Benutzername und Passwort persönlich weiter.</p>
        </form>
      </section>
      <section class="card">
        <h2 class="card-title">Alle Konten <span class="count">${sorted.length}</span></h2>
        ${sorted.map((u) => {
          const own = u.id === state.profile.id;
          // Admin verwaltet alle Konten außer Admin-Konten. Trainer nur Sportler (und das eigene Konto).
          const canManage = own || (isAdmin() ? u.role !== "admin" : u.role === "athlet");
          const canDelete = !own && (isAdmin() ? u.role !== "admin" : u.role === "athlet");
          let meta = roleLabel(u.role);
          if (u.role === "athlet") {
            const tasks = state.assignments.filter((a) => a.athleteId === u.id && a.date >= from && a.date <= to);
            meta += ` · Diese Woche ${tasks.filter((a) => a.status === "bestaetigt").length}/${tasks.length} bestätigt`;
          }
          if (own) meta += " · das bist du";
          const roleSelect = isAdmin() && u.role !== "admin"
            ? `<label class="field field-compact role-field"><span>Rolle</span>
                <select data-change="user-role" data-id="${u.id}" data-name="${esc(u.name)}">
                  <option value="athlet" ${u.role === "athlet" ? "selected" : ""}>Sportler</option>
                  <option value="trainer" ${u.role === "trainer" ? "selected" : ""}>Trainer</option>
                </select>
              </label>`
            : "";
          return `<div class="account-row">
            <div class="account-head">
              <div>
                <div class="log-title">${esc(u.name)} <span class="tag">@${esc(u.username)}</span>${u.role === "admin" ? ' <span class="chip chip-bestaetigt">Admin</span>' : ""}</div>
                <div class="log-meta">${esc(meta)}</div>
              </div>
              <div class="row-actions">
                ${roleSelect}
                ${canManage ? `<button class="btn btn-ghost btn-sm" data-action="toggle-pw" data-id="${u.id}">Passwort ändern</button>` : ""}
                ${canDelete ? `<button class="btn btn-danger btn-sm" data-action="account-delete" data-id="${u.id}" data-name="${esc(u.name)}">Konto löschen</button>` : ""}
              </div>
            </div>
            <form class="pw-form" data-form="password" data-target="${u.id}" data-username="${esc(u.username)}" hidden autocomplete="off">
              <input type="password" name="current" placeholder="Aktuelles Passwort" aria-label="Aktuelles Passwort" required>
              <input type="password" name="next" minlength="6" placeholder="Neues Passwort (mind. 6 Zeichen)" aria-label="Neues Passwort" required>
              <button class="btn btn-primary btn-sm" type="submit">Speichern</button>
            </form>
          </div>`;
        }).join("")}
        ${deletedUsers.length ? `<div class="deleted-block">
          <div class="sub-title">Gelöschte Konten <span class="count">${deletedUsers.length}</span></div>
          <p class="muted small">Login in der Firebase-Konsole unter „Authentication“ entfernen, dann hier endgültig entfernen.</p>
          ${deletedUsers.map((u) => `<div class="account-row is-deleted">
            <div class="account-head">
              <div>
                <div class="log-title">${esc(u.name)} <span class="tag">@${esc(u.username)}</span></div>
                <div class="log-meta">${roleLabel(u.role)} · gelöscht</div>
              </div>
              <div class="row-actions">
                <button class="btn btn-danger btn-sm" data-action="purge-account" data-id="${u.id}">Endgültig entfernen</button>
              </div>
            </div>
          </div>`).join("")}
        </div>` : ""}
      </section>
    </div>`;
}
