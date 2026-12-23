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

function generateInternalAuthEmail() {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `u_${hex}@mathquizzer.app`;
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
    case "app/username-taken":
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
    case "permission-denied":
      return "Permission denied by Firestore rules. Please publish the updated rules in Firebase Console.";
    default:
      return (err && err.message) || "Unable to complete request. Please try again.";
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

async function lookupUsernameRecord(slug) {
  try {
    const snap = await sdk.getDoc(sdk.doc(db, "usernames", slug));
    return snap.exists() ? snap.data() : null;
  } catch {
    return null;
  }
}

export async function signInWithUsername(displayName, password) {
  if (!isCloudReady()) {
    throw new Error("Cloud sync is unavailable offline.");
  }

  const slug = usernameToSlug(displayName);
  const mapping = await lookupUsernameRecord(slug);
  const authEmail =
    mapping && mapping.authEmail ? mapping.authEmail : usernameToEmail(displayName);

  const cred = await sdk.signInWithEmailAndPassword(auth, authEmail, password);
  const user = cred.user;

  if (!mapping) {
    // Legacy account check: block sign-in with an old username if already renamed
    const profile = await fetchUserProfile(user.uid);
    if (profile && profile.usernameKey && profile.usernameKey !== slug) {
      await sdk.signOut(auth);
      const err = new Error("Incorrect username or password.");
      err.code = "auth/invalid-credential";
      throw err;
    }

    // Backfill username mapping for pre-existing accounts
    try {
      await sdk.setDoc(sdk.doc(db, "usernames", slug), {
        uid: user.uid,
        authEmail: user.email || authEmail,
        displayName: (profile && profile.displayName) || user.displayName || displayName,
        updatedAt: Date.now(),
      });
    } catch {
      // Non-fatal if rules have not been updated yet
    }
  }

  return user;
}

export async function createAccountWithUsername(displayName, password) {
  if (!isCloudReady()) {
    throw new Error("Cloud sync is unavailable offline.");
  }

  const slug = usernameToSlug(displayName);
  const existing = await lookupUsernameRecord(slug);
  if (existing) {
    const err = new Error("That username is already taken.");
    err.code = "app/username-taken";
    throw err;
  }

  const authEmail = generateInternalAuthEmail();
  const cred = await sdk.createUserWithEmailAndPassword(auth, authEmail, password);
  const user = cred.user;

  try {
    await sdk.setDoc(sdk.doc(db, "usernames", slug), {
      uid: user.uid,
      authEmail,
      displayName,
      updatedAt: Date.now(),
    });
  } catch {
    // Non-fatal if rules have not been updated yet
  }

  try {
    await sdk.updateProfile(user, { displayName });
  } catch {
    // Non-fatal; displayName is also stored in Firestore user profile
  }

  return user;
}

export async function renameCloudUsername(uid, oldDisplayName, newDisplayName) {
  if (!isCloudReady()) {
    throw new Error("Cloud sync is unavailable offline.");
  }

  const user = auth.currentUser;
  if (!user || user.uid !== uid) {
    throw new Error("Please sign in again before changing your username.");
  }

  const oldSlug = usernameToSlug(oldDisplayName);
  const newSlug = usernameToSlug(newDisplayName);

  if (newSlug !== oldSlug) {
    const existingSnap = await sdk.getDoc(sdk.doc(db, "usernames", newSlug));
    if (existingSnap.exists() && existingSnap.data().uid !== uid) {
      const err = new Error("That username is already taken.");
      err.code = "app/username-taken";
      throw err;
    }
  }

  // 1. Register the new login username mapping
  await sdk.setDoc(sdk.doc(db, "usernames", newSlug), {
    uid,
    authEmail: user.email,
    displayName: newDisplayName,
    updatedAt: Date.now(),
  });

  // 2. Release the old username mapping if the slug changed
  if (oldSlug && newSlug !== oldSlug) {
    try {
      const oldSnap = await sdk.getDoc(sdk.doc(db, "usernames", oldSlug));
      if (oldSnap.exists() && oldSnap.data().uid === uid) {
        await sdk.deleteDoc(sdk.doc(db, "usernames", oldSlug));
      }
    } catch {
      // Non-fatal if legacy account had no mapping yet
    }
  }

  // 3. Update Auth profile and Firestore user document
  try {
    await sdk.updateProfile(user, { displayName: newDisplayName });
  } catch {
    // Non-fatal
  }

  await saveUserProfile(uid, {
    displayName: newDisplayName,
    usernameKey: newSlug,
  });

  // 4. Update player name on all existing leaderboard score entries for this user
  const scoresQuery = sdk.query(sdk.collection(db, "scores"), sdk.where("uid", "==", uid));
  const scoresSnap = await sdk.getDocs(scoresQuery);
  const docs = scoresSnap.docs;

  for (let i = 0; i < docs.length; i += 400) {
    const batch = sdk.writeBatch(db);
    docs.slice(i, i + 400).forEach((d) => {
      batch.update(d.ref, { player: newDisplayName });
    });
    await batch.commit();
  }

  return {
    displayName: newDisplayName,
    slug: newSlug,
    updatedScoresCount: docs.length,
  };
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

export async function fetchLeaderboard(maxItems = 15, problemCount = "all") {
  if (!isCloudReady()) return [];
  if (typeof problemCount === "number" && Number.isInteger(problemCount) && problemCount > 0) {
    const q = sdk.query(
      sdk.collection(db, "scores"),
      sdk.where("total", "==", problemCount)
    );
    const snap = await sdk.getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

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
