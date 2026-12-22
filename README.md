# TKD Trainingsplattform

Kleine, private Trainingsplattform für einen Taekwondo-Verein (ca. 5 Sportler).
Statische Website (HTML/CSS/JS) für **GitHub Pages**, Login und Datenbank laufen über **Firebase** (Authentication + Firestore).

## Funktionen

**Trainer**
- Konten für Sportler und Trainer anlegen (Benutzername + Passwort, Rollen: Trainer/Sportler)
- Passwort eines Kontos ändern
- Konto löschen – für jedes Konto (auch das eigene). Dafür ist das geheime Passwort nötig (in `js/app.js` als `ADMIN_SECRET` hinterlegt)
- Übungen erstellen, bearbeiten, löschen (Titel, Kategorie, Beschreibung)
- Wochenplan je Sportler: Übungen auf Wochentage verteilen (Sätze, Wiederholungen, Hinweis), Vorwoche übernehmen
- Gesamtübersicht: Fortschritt aller Sportler pro Woche, erledigte/offene Aufgaben, Notizen der Sportler, Ausdauereinheiten
- Ausdauertraining für alle Sportler eintragen und einsehen

**Sportler**
- Eigenes Konto auf der Anmeldeseite registrieren (Name, Benutzername, Passwort)
- Persönlicher Wochenkalender (Mo–So) mit den eigenen Aufgaben
- Aufgaben abhaken und eigene Notizen hinterlassen
- Eigene Ausdauereinheiten eintragen (Laufen, Fahrradfahren, Kondition, Schwimmen, Sonstiges)

**Admin**
- Festes Konto: Benutzername `Admin1` (Groß-/Kleinschreibung egal), Passwort `Admin!`. Die App legt es beim ersten Laden der Seite automatisch in Firebase an, falls es fehlt (dazu muss in Firebase *E-Mail/Passwort* aktiv sein und `firestore.rules` muss veröffentlicht sein).
- Sieht unter *Benutzer* alle Konten und setzt für jedes Konto die Rolle *Sportler* oder *Trainer*.
- Admin-Konten selbst können nicht geändert oder gelöscht werden.

**Registrierung:** Auf der Anmeldeseite gibt es „Jetzt registrieren“. Neue Konten starten als *Sportler* und erscheinen danach automatisch in der Benutzerliste. Der Admin kann die Rolle auf *Trainer* ändern. Der Trainer kann Konten weiterhin selbst anlegen.

## Einrichtung (einmalig)

### 1. Firebase-Projekt
1. Auf <https://console.firebase.google.com> ein Projekt anlegen.
2. **Web-App** hinzufügen (Projektübersicht → `</>`).
3. Die angezeigte Konfiguration in `firebase-config.js` bei `window.FIREBASE_CONFIG` eintragen.

### 2. Anmeldung aktivieren
Firebase-Konsole → **Authentication** → **Sign-in method** → **E-Mail/Passwort** aktivieren.

Benutzernamen werden intern als E-Mail behandelt: `lena` → `lena@taekwondo.local`.
Die Domain ist in `firebase-config.js` unter `APP_CONFIG.emailDomain` einstellbar (nach dem ersten Konto nicht mehr ändern).

### 3. Firestore anlegen
Firebase-Konsole → **Firestore Database** → Datenbank erstellen (Produktionsmodus).
Dann **Regeln** öffnen, den Inhalt von `firestore.rules` einfügen und veröffentlichen.
(Alternativ mit Firebase CLI: `firebase deploy --only firestore:rules`.)

### 4. Erstes Trainer-Konto
1. Firebase-Konsole → Authentication → **Users** → **Add user**
2. E-Mail: `trainer@taekwondo.local`, Passwort: dein Wunschpasswort (mind. 6 Zeichen).
3. Auf der Website mit Benutzername `trainer` und diesem Passwort anmelden.
   Beim ersten Login entsteht automatisch das Trainer-Profil.

Weitere Konten legst du danach auf der Website unter **Sportler** an.

### 5. Auf GitHub Pages veröffentlichen
1. Dateien in ein GitHub-Repository legen (Branch `main`).
2. Repository → **Settings → Pages** → Source: *Deploy from a branch*, Branch `main`, Ordner `/ (root)`.
3. Die Seite ist dann unter `https://<benutzername>.github.io/<repo>/` erreichbar.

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
| `firebase-config.js` | Firebase-Zugangsdaten und App-Einstellungen (eintragen!) |
| `js/firebase.js` | Login, Konten, Datenzugriff |
| `js/app.js` | Oberfläche (Ansichten für Trainer und Sportler) |
| `firestore.rules` | Zugriffsregeln für Firestore |
| `assets/logo.png` | Vereinslogo (Kopfzeile, Anmeldung, Favicon) |

## Datenmodell (Firestore)

- `users/{uid}`: `name`, `username`, `role` (`trainer` | `athlet`), `email`
- `exercises/{id}`: `title`, `category`, `description`
- `assignments/{id}`: `athleteId`, `exerciseId`, `exerciseTitle`, `category`, `date` (YYYY-MM-DD), `sets`, `reps`, `note` (Trainer), `done`, `doneAt`, `athleteNote`
- `cardio/{id}`: `athleteId`, `athleteName`, `date`, `type`, `durationMin`, `distanceKm`, `note`

## Hinweise

- **Konto löschen:** „Konto löschen“ fragt nach dem geheimen Passwort. Danach sind alle Aufgaben und Ausdauereinheiten des Kontos weg, das Profil ist als gelöscht markiert und der Login wird mit dem Hinweis „Konto gelöscht“ abgewiesen. Den Login-Eintrag selbst kann eine Browser-App nicht für andere Personen entfernen: Der Trainer löscht ihn in der Firebase-Konsole unter *Authentication* und klickt danach unter *Sportler → Gelöschte Konten* auf „Endgültig entfernen“. Dann ist der Benutzername wieder frei. Beim Löschen des eigenen Kontos entfernt die App den Login direkt.
- **Geheimes Passwort:** Es steht im Browser-Code (`ADMIN_SECRET` in `js/app.js`). Es ist nur eine einfache Abfrage. Wer löschen darf, entscheiden die Firestore-Regeln: nur ein aktives Trainer-Konto.
- **Kosten:** Bei 5 Personen bleibt das Projekt in der Regel im kostenlosen Firebase-Kontingent.
- **Konto deaktivieren:** Ein Sportler sieht nur eigene Daten, weil die Firestore-Regeln jede Abfrage auf die eigene `uid` beschränken.
