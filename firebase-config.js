/*
 * Firebase-Konfiguration
 * ----------------------
 * 1. Firebase-Projekt anlegen (https://console.firebase.google.com)
 * 2. Web-App hinzufügen und die angezeigte Konfiguration hier eintragen.
 * 3. In Firebase: Authentication -> Anmeldemethode -> "E-Mail/Passwort" aktivieren.
 * 4. In Firebase: Firestore Database anlegen und die Regeln aus firestore.rules veröffentlichen.
 *
 * Hinweis: Diese Werte sind nicht geheim. Der Schutz der Daten kommt aus den Firestore-Regeln.
 */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCNkR7BGdgpN_x2pplbsDtjRlNYwffBP_E",
  authDomain: "taekwondo-f9867.firebaseapp.com",
  projectId: "taekwondo-f9867",
  storageBucket: "taekwondo-f9867.firebasestorage.app",
  messagingSenderId: "946145387924",
  appId: "1:946145387924:web:99fdb9d87df45471e71b81"
};

/*
 * App-Einstellungen
 * -----------------
 * emailDomain: Firebase braucht für die Anmeldung eine E-Mail-Adresse.
 *   Aus dem Benutzernamen "lena" wird intern "lena@taekwondo.local".
 *   Der Wert muss nicht echt sein, sollte aber nach dem ersten Anlegen
 *   nicht mehr geändert werden.
 *
 * bootstrapTrainer: Benutzername des ersten Trainer-Kontos.
 *   Dieses Konto legst du einmal in der Firebase-Konsole an
 *   (E-Mail: <bootstrapTrainer>@<emailDomain>). Beim ersten Login
 *   bekommt es automatisch die Trainer-Rolle.
 */
window.APP_CONFIG = {
  emailDomain: "taekwondo.local",
  bootstrapTrainer: "trainer"
};
