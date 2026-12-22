// Firebase Auth & Firestore sync module for MathQuizzer
// Loaded dynamically over HTTPS; gracefully degrades to local-only mode if offline.

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyByNS1b1pBX__Gl07xgEF6hl7f9IPceuc8",
  authDomain: "mathquizzer.firebaseapp.com",
  projectId: "mathquizzer",
  storageBucket: "mathquizzer.firebasestorage.app",
  messagingSenderId: "639470109489",
  appId: "1:639470109489:web:94a8be456dabd22c532610",
};

const SDK_VERSION = "11.0.2";
const CDN_BASE = `https://www.gstatic.com/firebasejs/${SDK_VERSION}`;

let initialized = false;
let initPromise = null;
let sdk = null;
let auth = null;
let db = null;

export function usernameToSlug(rawName) {
  return String(rawName || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export function usernameToEmail(rawName) {
  const slug = usernameToSlug(rawName);
  return `${slug}@mathquizzer.app`;
}

export function validateUsername(rawName) {
  const cleaned = String(rawName || "").trim().replace(/\s+/g, " ").slice(0, 24);
  const slug = usernameToSlug(cleaned);
  if (cleaned.length < 2 || slug.length < 3) {
    return { error: "Username needs at least 3 letters or numbers." };
  }
  return { displayName: cleaned, slug };
}

export function formatAuthError(err) {
  const code = err && err.code ? err.code : "";
  switch (code) {
    case "auth/email-already-in-use":
      return "That username is already taken. Try signing in or pick another username.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Incorrect username or password.";
    case "auth/weak-password":
      return "Password must be at least 6 characters.";
    case "auth/invalid-email":
      return "Please enter a valid username (letters and numbers).";
    case "auth/too-many-requests":
      return "Too many attempts \u2014 please wait a moment and try again.";
    case "auth/network-request-failed":
      return "Could not reach the server. Check your connection or use Play Offline.";
    default:
      return (err && err.message) || "Unable to complete sign-in. Please try again.";
  }
}

export async function initCloud() {
  if (initialized) return true;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const [appMod, authMod, fsMod] = await Promise.all([
        import(`${CDN_BASE}/firebase-app.js`),
        import(`${CDN_BASE}/firebase-auth.js`),
        import(`${CDN_BASE}/firebase-firestore.js`),
      ]);

      const app = appMod.initializeApp(FIREBASE_CONFIG);
      auth = authMod.getAuth(app);
      db = fsMod.getFirestore(app);
      sdk = { ...authMod, ...fsMod };

      try {
        await authMod.setPersistence(auth, authMod.browserLocalPersistence);
      } catch {
        // Persistence may be restricted in some private browsing modes
      }

      initialized = true;
      return true;
    } catch {
      return false;
    }
  })();

  return initPromise;
}

export function isCloudReady() {
  return initialized && Boolean(auth) && Boolean(db);
}

export function subscribeAuthState(callback) {
  if (!isCloudReady()) return () => {};
  return sdk.onAuthStateChanged(auth, callback);
}

export async function signInWithUsername(displayName, password) {
  if (!isCloudReady()) {
    throw new Error("Cloud sync is unavailable offline.");
  }
  const email = usernameToEmail(displayName);
  const cred = await sdk.signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function createAccountWithUsername(displayName, password) {
  if (!isCloudReady()) {
    throw new Error("Cloud sync is unavailable offline.");
  }
  const email = usernameToEmail(displayName);
  const cred = await sdk.createUserWithEmailAndPassword(auth, email, password);
  try {
    await sdk.updateProfile(cred.user, { displayName });
  } catch {
    // Non-fatal; displayName is also stored in Firestore user profile
  }
  return cred.user;
}

export async function signOutCloud() {
  if (!isCloudReady()) return;
  await sdk.signOut(auth);
}

export async function fetchUserProfile(uid) {
  if (!isCloudReady()) return null;
  const ref = sdk.doc(db, "users", uid);
  const snap = await sdk.getDoc(ref);
  return snap.exists() ? snap.data() : null;
}

export async function saveUserProfile(uid, profileData) {
  if (!isCloudReady()) return;
  const ref = sdk.doc(db, "users", uid);
  await sdk.setDoc(
    ref,
    {
      ...profileData,
      updatedAt: Date.now(),
    },
    { merge: true }
  );
}

export async function addCloudScore(uid, entry) {
  if (!isCloudReady()) return null;
  const total = Math.max(1, Math.min(200, Math.round(Number(entry.total) || 1)));
  const correct = Math.max(0, Math.min(total, Math.round(Number(entry.correct) || 0)));
  const score = Math.max(0, Math.min(500000, Math.round(Number(entry.score) || 0)));

  const payload = {
    uid,
    player: String(entry.player || "Player").slice(0, 24),
    score,
    correct,
    total,
    percent: Math.max(0, Math.min(100, Math.round(Number(entry.percent) || 0))),
    elapsedMs: Math.max(0, Math.round(Number(entry.elapsedMs) || 0)),
    rangeLabel: String(entry.rangeLabel || "").slice(0, 60),
    createdAt: Number(entry.createdAt) || Date.now(),
  };

  const docRef = await sdk.addDoc(sdk.collection(db, "scores"), payload);
  return { id: docRef.id, ...payload };
}

export async function fetchLeaderboard(maxItems = 15) {
  if (!isCloudReady()) return [];
  const q = sdk.query(
    sdk.collection(db, "scores"),
    sdk.orderBy("score", "desc"),
    sdk.limit(maxItems)
  );
  const snap = await sdk.getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function fetchPlayerScores(uid) {
  if (!isCloudReady()) return [];
  const q = sdk.query(sdk.collection(db, "scores"), sdk.where("uid", "==", uid));
  const snap = await sdk.getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function fetchScorePlacement(score) {
  if (!isCloudReady()) return null;
  const scoresRef = sdk.collection(db, "scores");
  const higherQuery = sdk.query(scoresRef, sdk.where("score", ">", score));
  const [higherSnap, totalSnap] = await Promise.all([
    sdk.getCountFromServer(higherQuery),
    sdk.getCountFromServer(scoresRef),
  ]);
  return {
    rank: higherSnap.data().count + 1,
    total: totalSnap.data().count,
  };
}
