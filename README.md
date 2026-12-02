# Event Kitchen App

Web-App (PWA) für die Stände der Frank & Lamerdin Event Kitchen GbR:
Bestand zählen, Vorbereitung, Entsorgtes, Einkaufsliste mit Freigabe, Abendabschluss (Umsatz + Stunden).

- `index.html` – die komplette App (eine Datei, keine Abhängigkeiten)
- `sw.js`, `manifest.webmanifest`, Icons – Installation auf dem Handy und Offline-Betrieb
- `supabase/schema.sql` – Datenbank (Tabellen + Zugriffsregeln je Stand)
- `supabase/functions/erinnerung` – 23-Uhr-Erinnerung per Push

Geschäftszahlen, Rezepte, Mitarbeiter und Zugangsdaten liegen nur in der Datenbank, nicht in diesem Repository.
