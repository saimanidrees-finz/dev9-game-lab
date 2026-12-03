// dev9 Game Lab settings.
// The Firebase web config is not a secret: access is protected by sign-in and firestore.rules.
export const firebaseConfig = {
  apiKey: "AIzaSyBAC8ZwaIYVZ9Yo8Ix6pEQ35TlCZSPgljA",
  authDomain: "fir-sim-cookingexpert.firebaseapp.com",
  projectId: "fir-sim-cookingexpert",
  storageBucket: "fir-sim-cookingexpert.firebasestorage.app",
  messagingSenderId: "461585929496",
  appId: "1:461585929496:web:03b25af535fc25ea3cfa6d"
};

// The people who can always get in and manage the team. Must match the list in firestore.rules.
export const ownerEmails = ["saiman.idrees@finz.io"];

// Claude models people can pick in Settings. The first one is the default.
export const models = ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"];

export const appName = "dev9 Game Lab";
