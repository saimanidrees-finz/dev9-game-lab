// dev9 Game Lab settings. Fill these in once (see README.md, step 2).
// The Firebase web config is not a secret: access is protected by sign-in and firestore.rules.
export const firebaseConfig = {
  apiKey: "PASTE_FROM_FIREBASE",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project",
  storageBucket: "your-project.firebasestorage.app",
  messagingSenderId: "000000000000",
  appId: "1:000000000000:web:0000000000000000"
};

// The people who can always get in and manage the team. Must match the list in firestore.rules.
export const ownerEmails = ["you@example.com"];

// Claude models people can pick in Settings. The first one is the default.
export const models = ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"];

export const appName = "dev9 Game Lab";
