# Ritual: Daily Routine Tracker

A calm, dependency-free daily routine tracker, separate from the game above.

## Use

Open `routine-tracker.html` in any modern browser. No build step or install needed; data stays in this browser's LocalStorage.

## Highlights

- Time-block routines (Morning, Afternoon, Evening, plus custom blocks) with add, edit, delete, reorder, and drag-and-drop
- Daily progress ring, current and best streaks at an 80% goal, and a last-7-days chart with per-day detail
- Gentle reminders through in-app toasts and browser notifications (per-routine toggle, daily de-duplication)
- Automatic rollover at midnight that keeps every past day's log
- JSON export and import, starter routines on first run, and automatic light/dark theme

## Files

- `routine-tracker.html` — page structure, icon sprite, and dialogs
- `routine-style.css` — warm cream/forest theme, responsive layout, dark mode
- `routine-app.js` — state, storage, rendering, reminders, and analytics
