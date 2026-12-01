# Zablon Chat

A private, real-time one-to-one chat web app built with **React + Vite**, **Express**, and **Firebase Cloud Firestore**.

## Folder Structure

```
├── .env.example                 # Template for your secret passwords (never commit .env!)
├── .gitignore                   # Keeps .env, .data/, and node_modules out of Git
├── firebase-applet-config.json  # Firebase project settings
├── firebase-blueprint.json      # Data model blueprint for Firestore
├── firebase.json                # Firebase Hosting & Firestore Rules deployment config
├── firestore.rules              # Security rules isolating each friend's chat
├── firestore.rules.test.ts      # Adversarial test cases for Firestore rules
├── index.html                   # HTML entry point & fonts
├── package.json                 # Project scripts and dependencies
├── server.ts                    # Small Express server that verifies passwords from .env
└── src/
    ├── App.tsx                  # Main app router (Login vs Friend Chat vs Admin Inbox)
    ├── firebase.ts              # Firebase initialization and error helper
    ├── index.css                # Tailwind CSS & typography settings
    ├── main.tsx                 # React mount point
    ├── types.ts                 # TypeScript data shapes
    └── components/
        ├── AdminDashboard.tsx   # Zablon's friend list + chat view
        ├── ChatRoom.tsx         # Real-time private chat pane
        ├── ErrorBoundary.tsx    # Friendly error recovery screen
        └── LoginScreen.tsx      # Friend & Admin login screen
```

## 1. Set Up Passwords in `.env`

1. Copy `.env.example` to a new file named `.env`:
   ```bash
   cp .env.example .env
   ```
2. Open `.env` and fill in your two passwords:
   ```env
   FRIEND_PASSWORD=Zablon2026
   ADMIN_PASSWORD=your-private-admin-password
   ```
   *(`.gitignore` already ignores `.env*`, so your passwords will never be uploaded to GitHub.)*
   If `.env` is empty when you first open the app, Zablon Chat will show a one-time setup screen where you can enter both passwords right in the browser.

## 2. Run Locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

- **Friends** choose **Friend Login**, enter their name and the shared friend password (`FRIEND_PASSWORD`), and jump straight into their private chat with Zablon (no Google account needed).
- **Zablon (Owner)** chooses **Zablon (Admin)**, enters `ADMIN_PASSWORD`, and signs in with the owner Google account (`kirimisavlon@gmail.com`) to see every friend's conversation.

## 2b. Enable Anonymous Sign-In in Firebase Console (One-Time Step)

Because friends only enter their name and the shared password (without needing a Google account), turn on **Anonymous** sign-in once in your Firebase Console:

1. Open [Firebase Console](https://console.firebase.google.com/) and select your project.
2. Go to **Authentication** -> **Sign-in method**.
3. Click **Add new provider** -> **Anonymous** -> toggle **Enable** -> **Save**.

## 3. Deploy Firestore Security Rules

1. Install the Firebase CLI if you do not have it yet:
   ```bash
   npm install -g firebase-tools
   ```
2. Log in and select your Firebase project:
   ```bash
   firebase login
   firebase use <your-firebase-project-id>
   ```
3. Deploy your security rules:
   ```bash
   firebase deploy --only firestore:rules
   ```

## 4. Deploy for Free Using Firebase Hosting

1. Build the frontend bundle:
   ```bash
   npm run build
   ```
2. Deploy to Firebase Hosting (free Spark plan):
   ```bash
   firebase deploy --only hosting
   ```

> **Note about password verification on static hosting:** Firebase Hosting's free Spark plan serves static files (`dist/`) without running `server.ts`. To verify `FRIEND_PASSWORD` and `ADMIN_PASSWORD` on a server in production, run `npm run build && npm start` on a Node.js host (or move the `/api/auth/*` routes into a Firebase Cloud Function).
