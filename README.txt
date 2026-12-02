ICICI DIRECT TRADING TRACKER — PERSONAL PHONE APP

FEATURES
- Mobile-friendly installable PWA
- Workbook historical trades and Target Price Finder
- New Buy/Sell trade entry and estimated P&L
- Offline local saving in the browser
- Firestore IndexedDB persistence; pending writes sync when internet returns
- Private Firebase Email/Password sign-in
- JSON backup/restore and CSV export

SETUP ALREADY APPLIED
- Firebase project config is included in firebase-config.js
- Sign in on your phone using the Email/Password account you created in Firebase Authentication.
- The Firestore rules must allow only your authenticated UID. The UID-specific rule previously published by you is compatible with this app's authenticated writes.
- Host this folder over HTTPS (Firebase Hosting or GitHub Pages) to install it as a PWA.

OFFLINE NOTES
- Sign in once while connected to the internet.
- Firestore data is cached locally by IndexedDB. New trade entries are stored locally and Firestore queues writes while offline; they upload when connectivity returns.
- Do not clear browser/site data or uninstall the PWA before a successful backup. Keep using Export JSON as an additional manual backup.
- Offline first-time sign-in is not possible; authentication needs internet at least once.

CALCULATION NOTES
- Historical P&L values explicitly present in the workbook are preserved.
- New trades use estimated charge formulas based on workbook assumptions; verify with ICICI Direct contract notes.
- Target Sell Price Finder estimates a price using the same workbook-style charge assumptions; it is not investment advice.
