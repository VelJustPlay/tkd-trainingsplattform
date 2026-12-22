# TKD Trainingsplattform

Kleine, private Trainingsplattform für einen Taekwondo-Verein (ein Trainer, ca. 5 Sportler).
Statische Website (HTML/CSS/JS) für **GitHub Pages**. Login und Datenbank laufen über **Firebase** (Authentication + Firestore).

## Rollen

- **Admin** – höchste Rolle. Hat alle Rechte eines Trainers und zusätzlich: sieht alle Konten, setzt für jeden Sportler und Trainer die Rolle *Sportler* oder *Trainer*, legt Trainer-Konten an, ändert Passwörter und löscht Trainer-Konten. Admin-Konten selbst sind geschützt.
- **Trainer** – verwaltet Übungen, Wochenpläne, Ausdauer, Kontrolle und Sportler-Konten.
- **Sportler** – sieht nur die eigenen Aufgaben, die eigene Ausdauer und das eigene Profil.

Festes Admin-Konto: Benutzername `Admin1` (Groß-/Kleinschreibung egal), Passwort `Admin!`. Die App legt es beim Laden der Seite automatisch an, falls es fehlt.

## Funktionen

**Admin und Trainer**
- Übersicht über alle Sportler: Fortschritt der Woche, Status der Aufgaben, eingereichte Berichte, Ausdauereinheiten
- Wochenkalender je Sportler: Aufgaben direkt im Kalender anlegen (auch für mehrere Wochen), bearbeiten, verschieben (Datum ändern), löschen, Vorwoche übernehmen
- Übungskatalog: Name, Kategorie (Taekwondo, Kraft, Technik, Beweglichkeit, Kondition, Sonstiges), Beschreibung, Wiederholungen, Dauer, Ausführung
- Kontrolle: eingereichte Aufgaben ansehen (Sportler, Übung, Bericht) und bestätigen, ablehnen oder mit Kommentar zurückschicken. Abgelehnte Aufgaben kann der Sportler erneut einreichen.
- Ausdauer: Einheiten zuweisen (Art, Datum, Ziel, Hinweis), zugewiesene und selbst eingetragene Einheiten aller Sportler sehen
- Konten: Konten für Sportler/Trainer anlegen, Passwort ändern, Konto samt Daten löschen (nicht das eigene). Der Admin legt auch Trainer an und setzt für jedes Konto die Rolle Sportler oder Trainer.

**Sportler**
- Persönlicher Wochenkalender Montag bis Sonntag mit den eigenen Aufgaben und Status
- Aufgabe öffnen, Bericht schreiben, „Erledigt“ anhaken und an den Trainer senden; nach einer Ablehnung überarbeiten und erneut einreichen
- Ausdauer: eigene Einheiten dokumentieren (Trainingsart, Datum, Dauer, Distanz, Kommentar), zugewiesene Einheiten abhaken

**Status einer Aufgabe:** Geplant, Offen, Eingereicht, Bestätigt, Abgelehnt.
„Geplant“ ist eine offene Aufgabe mit Datum in der Zukunft; „Offen“ ist sie ab dem Tag selbst.

**Keine öffentliche Registrierung:** Der Admin oder Trainer legt alle Konten an.

## Einrichtung (einmalig)

### 1. Firebase-Projekt
1. Auf <https://console.firebase.google.com> ein Projekt anlegen.
2. **Web-App** hinzufügen (Projektübersicht → `</>`).
3. Die angezeigte Konfiguration in `firebase-config.js` bei `window.FIREBASE_CONFIG` eintragen.

### 2. Anmeldung aktivieren
Firebase-Konsole → **Authentication** → **Sign-in method** → **E-Mail/Passwort** aktivieren.

Benutzernamen werden intern als E-Mail behandelt: `lena` → `lena@taekwondo.local`.
Die Domain ist in `firebase-config.js` unter `APP_CONFIG.emailDomain` einstellbar (nach dem ersten Konto nicht mehr ändern).

### 3. Firestore anlegen und Regeln veröffentlichen
Firebase-Konsole → **Firestore Database** → Datenbank erstellen (Produktionsmodus).
Dann **Regeln** öffnen, den kompletten Inhalt von `firestore.rules` einfügen und **Veröffentlichen**.

### 4. Anmelden
- Admin: Benutzername `Admin1`, Passwort `Admin!` (wird beim ersten Laden der Seite automatisch angelegt).
- Trainer: zuerst in Firebase unter **Authentication → Users** anlegen: E-Mail `trainer@taekwondo.local`, beliebiges Passwort. Dann auf der Website mit Benutzername `trainer` und diesem Passwort anmelden. Beim ersten Login entsteht automatisch das Trainer-Profil.
- Weitere Trainer und Sportler legst du danach auf der Website unter **Konten** an.

### 5. Auf GitHub Pages veröffentlichen
1. Dateien in ein GitHub-Repository legen (Branch `main`).
2. Repository → **Settings → Pages** → Source: *Deploy from a branch*, Branch `main`, Ordner `/ (root)`.
3. Die Seite ist erreichbar unter `https://<benutzername>.github.io/<repo>/`.

`firebase-config.js` enthält keine Geheimnisse. Die Firebase-Web-Konfiguration ist öffentlich; die Daten schützen die Firestore-Regeln.

## Lokal starten

Die Seite braucht einen kleinen Webserver (wegen ES-Modulen), z. B.:

```bash
python -m http.server 8000
```

Dann <http://localhost:8000> öffnen.

## Dateien

| Datei | Zweck |
| --- | --- |
| `index.html` | Einstieg, lädt Firebase-SDK und App |
| `styles.css` | Schwarz-Weiß-Design |
| `firebase-config.js` | Firebase-Zugangsdaten und App-Einstellungen |
| `js/firebase.js` | Login, Konten, Datenzugriff |
| `js/app.js` | Oberfläche (Ansichten für Admin, Trainer und Sportler) |
| `firestore.rules` | Zugriffsregeln für Firestore (veröffentlichen!) |
| `assets/logo.png` | Vereinslogo (Kopfzeile, Anmeldung, Favicon) |

## Datenmodell (Firestore)

- `users/{uid}`: `name`, `username`, `role` (`admin` | `trainer` | `athlet`), `email`, `deleted`
- `exercises/{id}`: `title`, `category`, `description`, `reps`, `duration`, `execution`
- `assignments/{id}`: `athleteId`, `exerciseId`, `title`, `category`, `date` (YYYY-MM-DD), `sets`, `reps`, `duration`, `note` (Hinweis Trainer), `status`, `athleteNote` (Bericht Sportler), `submittedAt`, `reviewedAt`, `reviewNote` (Kommentar Trainer)
- `cardioTasks/{id}`: zugewiesene Ausdauereinheiten – `athleteId`, `date`, `type`, `target`, `note`, `done`, `doneAt`
- `cardio/{id}`: selbst dokumentierte Ausdauereinheiten – `athleteId`, `date`, `type`, `durationMin`, `distanceKm`, `note`

## Hinweise

- **Konto löschen:** „Konto löschen“ fragt nach dem Geheimnis (`Admin!`, in `js/app.js` als `ADMIN_SECRET`). Danach sind alle Aufgaben und Ausdauereinträge des Kontos weg, das Profil ist als gelöscht markiert, und der Login zeigt „Konto gelöscht“. Den Login-Eintrag selbst kann eine Browser-App nicht für andere Personen entfernen: Der Admin/Trainer löscht ihn in der Firebase-Konsole unter *Authentication* und klickt danach unter *Konten → Gelöschte Konten* auf „Endgültig entfernen“. Beim Löschen des eigenen Kontos entfernt die App den Login direkt.
- **Schutz:** Sportler können nur ihre eigenen Daten lesen und nur ihre eigenen offenen oder abgelehnten Aufgaben einreichen. Nur Admin/Trainer dürfen Übungen, Aufgaben, Ausdauer-Zuweisungen und Konten verwalten. Nur der Admin darf Rollen ändern und Trainer-Konten verwalten. Admin-Konten sind geschützt.
- **Kosten:** Bei 5 Personen bleibt das Projekt in der Regel im kostenlosen Firebase-Kontingent.
