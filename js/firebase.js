
/* =========================================
   WORD SWITCH - FIREBASE ENGINE
   VERSION 2.0
========================================= */

import { initializeApp } from
"https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";

import {
  getAuth,
  signInAnonymously
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

import {
  getDatabase,
  ref,
  get,
  set,
  update,
  runTransaction,
  onValue
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";

/* =========================================
   FIREBASE CONFIGURATION
========================================= */

const firebaseConfig = {
  apiKey: "AIzaSyAV1vyRg1N8a7uSm3YsAeXkUTD7Ykc1-QY",
  authDomain: "word-switch-e6aca.firebaseapp.com",
  databaseURL: "https://word-switch-e6aca-default-rtdb.firebaseio.com",
  projectId: "word-switch-e6aca",
  storageBucket: "word-switch-e6aca.firebasestorage.app",
  messagingSenderId: "59782498384",
  appId: "1:59782498384:web:ab362349063cca6fcde955"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
window.firebaseLoadingStarted = true;
window.clearTimeout(window.firebaseBootstrapTimer);

/* =========================================
   GLOBAL STATE
========================================= */

let currentRoom = null;
let currentRole = null;
let roomListener = null;

const SESSION_KEY = "wordSwitchRoomSession";
const FRIEND_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
let signedInUser = null;
let currentProfile = null;
let firebaseReady;
let firebaseInitializationError = null;

function emptyStats() {
  return { wins: 0, draws: 0, losses: 0, points: 0 };
}

function createFriendCode() {
  const values = new Uint8Array(8);
  crypto.getRandomValues(values);
  return Array.from(values, value =>
    FRIEND_CODE_ALPHABET[value % FRIEND_CODE_ALPHABET.length]
  ).join("");
}

function getLocalProfile() {
  try {
    const profile = JSON.parse(localStorage.getItem("wordSwitchProfile"));
    if (profile && typeof profile.username === "string") return profile;
  } catch (error) {
    console.warn("Could not read the local profile:", error);
  }
  return { username: "Player" };
}

function normalizeUsername(value, fallback = "Player") {
  const username = typeof value === "string"
    ? value.trim().slice(0, 20)
    : "";
  return username.length >= 2 ? username : fallback;
}

function getLocalStats() {
  try {
    const stats = JSON.parse(localStorage.getItem("wordSwitchStats"));
    if (stats && typeof stats === "object") {
      const processedMatches = {};
      if (Array.isArray(stats.recordedMatches)) {
        stats.recordedMatches.forEach(matchId => {
          if (typeof matchId === "string" &&
              /^[A-Za-z0-9_-]{1,80}$/.test(matchId)) {
            processedMatches[matchId] = true;
          }
        });
      }
      return {
        wins: Number(stats.wins) || 0,
        draws: Number(stats.draws) || 0,
        losses: Number(stats.losses) || 0,
        points: Number(stats.points) || 0,
        processedMatches
      };
    }
  } catch (error) {
    console.warn("Could not read local statistics:", error);
  }
  return emptyStats();
}

function publicProfileData(profile, uid) {
  const data = {
    uid,
    username: profile.username,
    friendCode: profile.friendCode,
    stats: {
      wins: Number(profile.stats?.wins) || 0,
      draws: Number(profile.stats?.draws) || 0,
      losses: Number(profile.stats?.losses) || 0,
      points: Number(profile.stats?.points) || 0
    }
  };
  if (profile.photo) data.photo = profile.photo;
  return data;
}

/**
 * A compact copy of a player's public profile, stored on a room so both
 * players can show names and photos during a match.
 */
function roomPlayerProfile(profile) {
  const safeProfile =
    profile && typeof profile === "object" ? profile : {};
  const data = { username: normalizeUsername(safeProfile.username) };
  if (typeof safeProfile.photo === "string" && safeProfile.photo) {
    data.photo = safeProfile.photo;
  }
  return data;
}

async function reserveFriendCode(profile, uid) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = createFriendCode();
    const result = await runTransaction(
      ref(db, "publicProfiles/" + code),
      existing => existing === null
        ? publicProfileData({ ...profile, friendCode: code }, uid)
        : undefined
    );
    if (result.committed) return code;
  }
  throw new Error("Could not create a unique friend code. Please try again.");
}

async function initializePlayerProfile(user) {
  const profileRef = ref(db, "profiles/" + user.uid);
  const snapshot = await get(profileRef);
  const localProfile = getLocalProfile();
  const localUsername = normalizeUsername(localProfile.username);

  if (snapshot.exists()) {
    const storedProfile = snapshot.val();
    const profile = storedProfile &&
      typeof storedProfile === "object" &&
      !Array.isArray(storedProfile)
      ? { ...storedProfile }
      : {};
    let needsSave = false;

    if (profile.username !== normalizeUsername(profile.username, localUsername)) {
      profile.username = normalizeUsername(profile.username, localUsername);
      needsSave = true;
    }

    const storedStats = profile.stats &&
      typeof profile.stats === "object" &&
      !Array.isArray(profile.stats)
      ? profile.stats
      : {};
    const stats = {
      wins: Number(storedStats.wins) || 0,
      draws: Number(storedStats.draws) || 0,
      losses: Number(storedStats.losses) || 0,
      points: Number(storedStats.points) || 0
    };
    if (
      storedStats.processedMatches &&
      typeof storedStats.processedMatches === "object" &&
      !Array.isArray(storedStats.processedMatches)
    ) {
      stats.processedMatches = storedStats.processedMatches;
    }
    if (JSON.stringify(profile.stats) !== JSON.stringify(stats)) {
      profile.stats = stats;
      needsSave = true;
    }

    if (!/^[A-Z2-9]{8}$/.test(profile.friendCode || "")) {
      profile.friendCode = await reserveFriendCode(profile, user.uid);
      needsSave = true;
    }

    if (needsSave) {
      await set(profileRef, profile);
    }

    const publicRef = ref(db, "publicProfiles/" + profile.friendCode);
    const publicResult = await runTransaction(publicRef, existing => {
      if (existing && existing.uid !== user.uid) return;
      return publicProfileData(profile, user.uid);
    });
    if (!publicResult.committed) {
      throw new Error("Your friend code is already assigned to another player.");
    }
    return profile;
  }

  const profile = {
    username: localUsername,
    stats: getLocalStats()
  };
  profile.friendCode = await reserveFriendCode(profile, user.uid);
  await set(profileRef, profile);
  return profile;
}

async function requireFirebaseProfile() {
  const profile = await firebaseReady;
  if (!profile || !signedInUser) {
    if (firebaseInitializationError) {
      throw new Error(
        "Firebase setup failed: " +
        describeSyncError(firebaseInitializationError)
      );
    }
    throw new Error(
      "Sign-in failed. Check your internet connection, or make sure " +
      "Anonymous sign-in is enabled in Firebase console > Authentication."
    );
  }
  if (typeof profile.username !== "string" || !profile.username.trim()) {
    throw new Error("Your player profile is unavailable. Please reload and try again.");
  }
  return { profile, uid: signedInUser.uid };
}

// Turns an opaque SDK error into something a player (or you) can act on.
function describeSyncError(error) {
  const message = error?.message || String(error);
  if (message.includes("PERMISSION_DENIED")) {
    return "Your database rules rejected this change. Deploy the latest " +
      "database.rules.json (firebase deploy --only database).";
  }
  if (message.includes("permission_denied")) {
    return "Your database rules rejected this change. Deploy the latest " +
      "database.rules.json (firebase deploy --only database).";
  }
  return message;
}

/* =========================================
   DISPLAY MESSAGES
========================================= */

function setConnectionStatus(message) {
  const element = document.getElementById("connectionStatus");
  if (element) element.textContent = message;
}

function setFirebaseLoading(progress, message, phase = "loading") {
  const loader = document.getElementById("firebaseLoading");
  const label = document.getElementById("firebaseLoadingText");
  const percent = document.getElementById("firebaseLoadingPercent");
  const bar = document.getElementById("firebaseProgressBar");
  if (!loader || !label || !percent || !bar) return;

  const value = Math.max(0, Math.min(100, Math.round(progress)));
  loader.classList.remove("hidden");
  loader.classList.toggle("error", phase === "error");
  loader.setAttribute("aria-valuenow", String(value));
  loader.setAttribute("aria-valuetext", message + ": " + value + "%");
  label.textContent = message;
  percent.textContent = value + "%";
  bar.style.width = value + "%";

  if (phase === "ready") {
    window.setTimeout(() => {
      if (loader.dataset.phase === "ready") {
        loader.classList.add("hidden");
      }
    }, 900);
  }
  loader.dataset.phase = phase;
}

function showRoomStatus(message) {
  const element = document.getElementById("roomMessage");
  if (element) element.textContent = message;
}

function saveSession(code, role) {
  localStorage.setItem(
    SESSION_KEY,
    JSON.stringify({ code, role })
  );
}

function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

function stopRoomListener() {
  if (roomListener) {
    roomListener();
    roomListener = null;
  }
}

/* =========================================
   AUTHENTICATION
========================================= */

// Reuse the existing anonymous user when available.
// Only create a new anonymous account when necessary.

setFirebaseLoading(12, "Connecting to Firebase...");
const authReady = auth.currentUser
  ? Promise.resolve({ user: auth.currentUser })
  : signInAnonymously(auth);

onValue(ref(db, ".info/connected"), snapshot => {
  setConnectionStatus(snapshot.val() ? "Firebase connected" : "Firebase offline");
});

firebaseReady = authReady.then(async result => {
  setFirebaseLoading(48, "Signed in. Loading your player profile...");
  signedInUser = result.user;
  console.log("Firebase user ready:", signedInUser.uid);
  currentProfile = await initializePlayerProfile(signedInUser);
  setFirebaseLoading(82, "Restoring your game session...");
  if (typeof window.onFirebaseReady === "function") {
    window.onFirebaseReady(currentProfile);
  }
  await restoreSession();
  setFirebaseLoading(100, "Firebase is ready.", "ready");
  return currentProfile;
}).catch(error => {
  firebaseInitializationError = error;
  console.error("Firebase initialization error:", error);
  setConnectionStatus("Firebase connection failed");
  const message = describeSyncError(error);
  showRoomStatus("Firebase setup failed: " + message);
  setFirebaseLoading(100, "Firebase setup failed: " + message, "error");
  if (typeof window.onFirebaseError === "function") {
    window.onFirebaseError(error);
  }
  return null;
});

window.saveFirebaseProfile = async function(username) {
  const { profile, uid } = await requireFirebaseProfile();
  const updatedProfile = { ...profile, username };

  // "photo" with a data URL sets the picture; removing it deletes the field.
  const localProfile = getLocalProfile();
  const photo = localProfile.photo || null;
  if (photo) {
    updatedProfile.photo = photo;
  } else {
    delete updatedProfile.photo;
  }

  await update(ref(db), {
    ["profiles/" + uid + "/username"]: username,
    ["profiles/" + uid + "/photo"]: photo,
    ["publicProfiles/" + profile.friendCode + "/username"]: username,
    ["publicProfiles/" + profile.friendCode + "/photo"]: photo
  }).catch(error => {
    throw new Error(describeSyncError(error));
  });
  currentProfile = updatedProfile;
  return updatedProfile;
};

window.sendFirebaseFriendRequest = async function(friendCode) {
  const { profile, uid } = await requireFirebaseProfile();
  const code = friendCode.trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) {
    throw new Error("Friend codes contain 8 letters or numbers.");
  }
  if (code === profile.friendCode) {
    throw new Error("You cannot add yourself as a friend.");
  }

  const targetSnapshot = await get(ref(db, "publicProfiles/" + code));
  if (!targetSnapshot.exists()) {
    throw new Error("No player was found with that friend code.");
  }
  const target = targetSnapshot.val();
  if (target.uid === uid) {
    throw new Error("You cannot add yourself as a friend.");
  }

  const friendship = await get(ref(db, "friends/" + uid + "/" + target.uid));
  if (friendship.exists()) {
    throw new Error("You are already friends with this player.");
  }

  const request = {
    fromUid: uid,
    fromName: profile.username,
    status: "pending",
    createdAt: Date.now()
  };
  if (profile.photo) request.fromPhoto = profile.photo;
  const result = await runTransaction(
    ref(db, "friendRequests/" + target.uid + "/" + uid),
    existing => existing === null ? request : undefined
  );
  if (!result.committed) {
    throw new Error("A friend request to this player already exists.");
  }
  return target.username;
};

window.getFirebaseFriendData = async function() {
  const { uid } = await requireFirebaseProfile();
  const [requestsSnapshot, friendsSnapshot] = await Promise.all([
    get(ref(db, "friendRequests/" + uid)),
    get(ref(db, "friends/" + uid))
  ]);
  const requests = requestsSnapshot.exists()
    ? Object.entries(requestsSnapshot.val())
    : [];
  const acceptedRequests = requests.filter(([, request]) =>
    request.status === "accepted"
  );
  if (acceptedRequests.length > 0) {
    const repairs = {};
    acceptedRequests.forEach(([fromUid, request]) => {
      if (!request.fromUid) return;
      const createdAt = request.createdAt || Date.now();
      repairs["friends/" + uid + "/" + fromUid] = { createdAt };
      repairs["friends/" + fromUid + "/" + uid] = { createdAt };
    });
    if (Object.keys(repairs).length > 0) await update(ref(db), repairs);
  }
  const pendingRequests = requests
    .map(([, request]) => request)
    .filter(request => request.status === "pending");
  const friendIds = new Set(friendsSnapshot.exists()
    ? Object.keys(friendsSnapshot.val())
    : []);
  acceptedRequests.forEach(([fromUid]) => friendIds.add(fromUid));
  const friends = await Promise.all(Array.from(friendIds, async friendUid => {
    const snapshot = await get(ref(db, "profiles/" + friendUid));
    if (!snapshot.exists()) return null;
    return { uid: friendUid, ...snapshot.val() };
  }));
  return {
    requests: pendingRequests,
    friends: friends.filter(Boolean)
  };
};

window.respondToFirebaseFriendRequest = async function(fromUid, accept) {
  const { uid } = await requireFirebaseProfile();
  const requestRef = ref(db, "friendRequests/" + uid + "/" + fromUid);
  const requestSnapshot = await get(requestRef);
  if (!requestSnapshot.exists() || requestSnapshot.val().status !== "pending") {
    throw new Error("That friend request is no longer pending.");
  }

  await update(ref(db), {
    ["friendRequests/" + uid + "/" + fromUid + "/status"]:
      accept ? "accepted" : "declined"
  });
  if (accept) {
    const createdAt = Date.now();
    await update(ref(db), {
      ["friends/" + uid + "/" + fromUid]: { createdAt },
      ["friends/" + fromUid + "/" + uid]: { createdAt }
    });
  }
};

window.getFirebaseFriendLeaderboard = async function() {
  const { uid, profile } = await requireFirebaseProfile();
  const friendData = await window.getFirebaseFriendData();
  return [
    { uid, ...profile, isSelf: true },
    ...friendData.friends.map(friend => ({ ...friend, isSelf: false }))
  ].sort((a, b) =>
    (Number(b.stats?.points) || 0) - (Number(a.stats?.points) || 0) ||
    a.username.localeCompare(b.username)
  );
};

window.recordFirebaseResult = async function(matchId, result) {
  const { uid, profile } = await requireFirebaseProfile();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(matchId)) {
    throw new Error("Invalid match identifier.");
  }
  if (!["win", "draw", "loss"].includes(result)) {
    throw new Error("Invalid match result.");
  }

  const matchRef = ref(db, "playerMatches/" + uid + "/" + matchId);
  await runTransaction(matchRef, existing =>
    existing === null ? { result, createdAt: Date.now() } : undefined
  );

  const statsRef = ref(db, "profiles/" + uid + "/stats");
  const statsResult = await runTransaction(statsRef, existing => {
    const stats = existing || emptyStats();
    const processedMatches = stats.processedMatches || {};
    if (processedMatches[matchId]) return;

    stats.wins = Number(stats.wins) || 0;
    stats.draws = Number(stats.draws) || 0;
    stats.losses = Number(stats.losses) || 0;
    stats.points = Number(stats.points) || 0;
    if (result === "win") {
      stats.wins++;
      stats.points += 3;
    } else if (result === "draw") {
      stats.draws++;
      stats.points += 2;
    } else {
      stats.losses++;
      stats.points++;
    }
    processedMatches[matchId] = true;
    stats.processedMatches = processedMatches;
    return stats;
  });
  const stats = statsResult.committed
    ? statsResult.snapshot.val()
    : (await get(statsRef)).val();

  const publicRef = ref(db, "publicProfiles/" + profile.friendCode);
  const publicResult = await runTransaction(publicRef, existing => {
    if (!existing || existing.uid !== uid) return;
    const publicStats = existing.stats || emptyStats();
    return {
      ...existing,
      stats: {
        wins: Math.max(Number(publicStats.wins) || 0, Number(stats.wins) || 0),
        draws: Math.max(Number(publicStats.draws) || 0, Number(stats.draws) || 0),
        losses: Math.max(Number(publicStats.losses) || 0, Number(stats.losses) || 0),
        points: Math.max(Number(publicStats.points) || 0, Number(stats.points) || 0)
      }
    };
  });
  if (!publicResult.committed) {
    throw new Error("Could not update your public leaderboard profile.");
  }
  currentProfile = { ...profile, stats };
  return stats;
};

/* =========================================
   RESTORE PREVIOUS ROOM
========================================= */

async function restoreSession() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(SESSION_KEY)
    );

    if (
      !saved ||
      !/^[A-Z0-9]{3,12}$/.test(saved.code) ||
      !["player1", "player2"].includes(saved.role)
    ) {
      return;
    }

    const uid = auth.currentUser.uid;

    const snapshot = await get(
      ref(db, "rooms/" + saved.code)
    );

    if (!snapshot.exists()) {
      clearSession();
      return;
    }

    const room = snapshot.val();

    if (
      !room.players ||
      room.players[saved.role] !== uid
    ) {
      clearSession();
      return;
    }

    currentRoom = saved.code;
    currentRole = saved.role;

    showRoomStatus(
      "Reconnected to room " + saved.code
    );

    if (saved.role === "player1") {
      const panel = document.getElementById("createdRoomPanel");
      const codeDisplay = document.getElementById("displayRoomCode");

      if (panel) panel.classList.remove("hidden");
      if (codeDisplay) codeDisplay.textContent = saved.code;
    }

    listenToRoom(saved.code);

  } catch (error) {
    console.error("Session restoration error:", error);
    showRoomStatus("Could not restore your previous room.");
  }
}

/* =========================================
   ROOM LISTENER
========================================= */

function listenToRoom(code) {
  stopRoomListener();

  const roomRef = ref(db, "rooms/" + code);

  roomListener = onValue(
    roomRef,

    async snapshot => {
      if (!snapshot.exists()) {
        showRoomStatus("This room no longer exists.");
        clearSession();
        return;
      }

      const room = snapshot.val();

      // Start only when both players are present.
      if (
        room.status === "waiting" &&
        room.players &&
        room.players.player1 &&
        room.players.player2
      ) {
        try {
          await runTransaction(roomRef, current => {
            if (
              !current ||
              current.status !== "waiting" ||
              !current.players ||
              !current.players.player1 ||
              !current.players.player2
            ) {
              return;
            }

            const startingWord =
              current.startingWord || current.currentWord || "FOOD";
            current.status = "playing";
            current.wordLength = Number(current.wordLength) || startingWord.length;
            current.startingWord = startingWord;
            current.currentWord = startingWord;
            current.words = [startingWord];
            current.currentPlayer = 1;
            current.challenge = null;
            current.result = null;

            return current;
          });

        } catch (error) {
          showRoomStatus(
            "Game start error: " + describeSyncError(error)
          );
        }

        return;
      }

      if (room.status === "waiting") {
        showRoomStatus(
          "Room " + code + " is waiting for Player 2."
        );
      }

      if (room.status === "playing") {
        showRoomStatus("Both players are connected!");
      }

      if (room.status === "finished") {
        showRoomStatus("Game finished.");
      }

      if (typeof window.applyOnlineRoomState === "function") {
        window.applyOnlineRoomState(room, currentRole);
      }
    },

    error => {
      console.error("Room listener error:", error);

      showRoomStatus(
        "Room connection error: " + describeSyncError(error)
      );
    }
  );
}

/* =========================================
   CREATE ROOM
========================================= */

window.createRoom = async function(options = {}) {
  try {
    const { profile, uid } = await requireFirebaseProfile();
    const myProfile = roomPlayerProfile(profile);
    const wordLength = Number(options.wordLength || 4);
    const startingWord = options.startingWord || "FOOD";

    if (
      ![3, 4, 5, 6, 7].includes(wordLength) ||
      !/^[A-Z]+$/.test(startingWord) ||
      startingWord.length !== wordLength
    ) {
      showRoomStatus("Choose a valid 3–7 letter game section.");
      return false;
    }

    const input = document.getElementById("createRoomCode");

    const code = input.value.trim().toUpperCase();

    if (!/^[A-Z0-9]{3,12}$/.test(code)) {
      showRoomStatus(
        "Use 3–12 letters or numbers. Example: YABASA."
      );
      return false;
    }

    showRoomStatus("Creating room...");

    const roomRef = ref(db, "rooms/" + code);

    const transaction = await runTransaction(
      roomRef,
      room => {
        if (room !== null) return;

        return {
          roomCode: code,
          status: "waiting",
          wordLength,
          startingWord,
          currentWord: startingWord,
          words: [startingWord],
          currentPlayer: 1,

          players: {
            player1: uid,
            player2: null
          },

          playerProfiles: {
            player1: myProfile
          },

          challenge: null,
          result: null,
          createdAt: Date.now()
        };
      }
    );

    if (!transaction.committed) {
      showRoomStatus(
        "Room code already exists. Choose another."
      );
      return false;
    }

    stopRoomListener();

    currentRoom = code;
    currentRole = "player1";

    saveSession(code, "player1");

    document.getElementById(
      "displayRoomCode"
    ).textContent = code;

    document.getElementById(
      "createdRoomPanel"
    ).classList.remove("hidden");

    showRoomStatus(
      "Room created! Share the code with your opponent."
    );

    listenToRoom(code);

    return true;

  } catch (error) {
    console.error("Create room error:", error);

    showRoomStatus(
      "Room creation failed: " + describeSyncError(error)
    );

    return false;
  }
};

/* =========================================
   JOIN ROOM - IMPROVED
========================================= */

window.joinRoom = async function() {
  try {
    const { profile, uid } = await requireFirebaseProfile();
    const myProfile = roomPlayerProfile(profile);

    const input = document.getElementById("joinRoomCode");

    const code = input.value.trim().toUpperCase();

    if (!/^[A-Z0-9]{3,12}$/.test(code)) {
      showRoomStatus("Enter a valid room code.");
      return false;
    }

    showRoomStatus("Checking room " + code + "...");

    const roomRef = ref(db, "rooms/" + code);

    // First inspect the room to provide a useful reason.
    const snapshot = await get(roomRef);

    if (!snapshot.exists()) {
      showRoomStatus("Room " + code + " does not exist.");
      return false;
    }

    const existing = snapshot.val();

    if (existing.status !== "waiting") {
      showRoomStatus(
        "This room is not waiting for players."
      );
      return false;
    }

    if (
      !existing.players ||
      !existing.players.player1
    ) {
      showRoomStatus("The room host is missing.");
      return false;
    }

    if (existing.players.player1 === uid) {
      showRoomStatus(
        "This browser is already Player 1. Use your opponent's device to join."
      );
      return false;
    }

    if (
      existing.players.player2 &&
      existing.players.player2 !== uid
    ) {
      showRoomStatus(
        "This room already has Player 2."
      );
      return false;
    }

    // Reserve Player 2 atomically.
    const transaction = await runTransaction(
      roomRef,
      room => {
        if (!room || room.status !== "waiting") {
          return;
        }

        if (
          !room.players ||
          !room.players.player1
        ) {
          return;
        }

        if (room.players.player1 === uid) {
          return;
        }

        if (
          room.players.player2 &&
          room.players.player2 !== uid
        ) {
          return;
        }

        room.players.player2 = uid;

        room.playerProfiles = {
          ...(room.playerProfiles || {}),
          player2: myProfile
        };

        return room;
      }
    );

    if (!transaction.committed) {
      // Inspect again to explain the rejection.
      const latest = await get(roomRef);

      if (!latest.exists()) {
        showRoomStatus("The room was removed.");
      } else {
        const latestRoom = latest.val();

        if (latestRoom.status !== "waiting") {
          showRoomStatus("The game has already started.");
        } else if (
          latestRoom.players &&
          latestRoom.players.player2
        ) {
          showRoomStatus("Player 2's place is occupied.");
        } else {
          showRoomStatus(
            "Could not reserve Player 2. Please try again."
          );
        }
      }

      return false;
    }

    stopRoomListener();

    currentRoom = code;
    currentRole = "player2";

    saveSession(code, "player2");

    showRoomStatus(
      "Successfully joined room " + code + "!"
    );

    listenToRoom(code);

    return true;

  } catch (error) {
    console.error("Join room error:", error);

    showRoomStatus(
      "JOIN ERROR: " + describeSyncError(error)
    );

    return false;
  }
};

/* =========================================
   ROOM UPDATE HELPER
========================================= */

async function changeRoom(changeFunction) {
  if (!currentRoom || !currentRole) {
    showRoomStatus("You are not connected to a room.");
    return false;
  }

  const roomRef = ref(db, "rooms/" + currentRoom);

  const playerNumber =
    currentRole === "player1" ? 1 : 2;

  const transaction = await runTransaction(
    roomRef,
    room => {
      if (!room || room.status !== "playing") {
        return;
      }

      const accepted = changeFunction(
        room,
        playerNumber
      );

      if (accepted === false) return;

      return room;
    }
  );

  return transaction.committed;
}

/* =========================================
   WORD VALIDATION
========================================= */

function oneLetterChanged(oldWord, newWord) {
  if (
    !oldWord ||
    !newWord ||
    oldWord.length !== newWord.length
  ) {
    return false;
  }

  let differences = 0;

  for (let i = 0; i < oldWord.length; i++) {
    if (oldWord[i] !== newWord[i]) {
      differences++;
    }
  }

  return differences === 1;
}

/* =========================================
   ONLINE WORD MOVE
========================================= */

window.sendOnlineMove = async function(newWord) {
  try {
    const accepted = await changeRoom(
      (room, playerNumber) => {
        if (room.currentPlayer !== playerNumber) return false;
        if (room.challenge) return false;
        if (!Array.isArray(room.words)) return false;
        if (room.words.includes(newWord)) return false;

        if (!oneLetterChanged(room.currentWord, newWord)) {
          return false;
        }

        room.currentWord = newWord;
        room.words.push(newWord);

        room.currentPlayer =
          playerNumber === 1 ? 2 : 1;

        room.lastAction =
          "Player " + playerNumber + " played " + newWord;
      }
    );

    if (!accepted) showRoomStatus("Move rejected.");

    return accepted;

  } catch (error) {
    showRoomStatus("Move error: " + describeSyncError(error));
    return false;
  }
};

/* =========================================
   ONLINE CHALLENGE
========================================= */

window.sendOnlineChallenge = async function() {
  try {
    return await changeRoom(
      (room, playerNumber) => {
        if (room.currentPlayer !== playerNumber) return false;
        if (room.challenge) return false;

        room.challenge = {
          challenger: playerNumber,
          opponent: playerNumber === 1 ? 2 : 1
        };

        room.lastAction =
          "Player " + playerNumber + " declared stuck.";
      }
    );

  } catch (error) {
    showRoomStatus("Challenge error: " + describeSyncError(error));
    return false;
  }
};

/* =========================================
   ONLINE PROOF
========================================= */

window.sendOnlineProof = async function(newWord) {
  try {
    return await changeRoom(
      (room, playerNumber) => {
        if (!room.challenge) return false;

        if (room.challenge.opponent !== playerNumber) {
          return false;
        }

        if (!oneLetterChanged(room.currentWord, newWord)) {
          return false;
        }

        if (room.words.includes(newWord)) return false;

        room.words.push(newWord);
        room.currentWord = newWord;
        room.status = "finished";

        room.result = {
          title: "PLAYER " + playerNumber + " WINS!",
          message:
            "Player " + playerNumber +
            " proved another valid word: " + newWord,
          winner: playerNumber,
          type: "win"
        };

        room.challenge = null;
      }
    );

  } catch (error) {
    showRoomStatus("Proof error: " + describeSyncError(error));
    return false;
  }
};

/* =========================================
   ONLINE DRAW
========================================= */

window.sendOnlineCannotProve = async function() {
  try {
    return await changeRoom(
      (room, playerNumber) => {
        if (!room.challenge) return false;

        if (room.challenge.opponent !== playerNumber) {
          return false;
        }

        room.status = "finished";

        room.result = {
          title: "DRAW!",
          message:
            "The opponent could not demonstrate another valid word.",
          type: "draw"
        };

        room.challenge = null;
      }
    );

  } catch (error) {
    showRoomStatus("Result error: " + describeSyncError(error));
    return false;
  }
};

/* =========================================
   LEAVE ROOM LISTENER
========================================= */

window.leaveOnlineRoom = function() {
  stopRoomListener();

  // Keep the Firebase room and saved session.
  // This allows the player to reconnect later.

  currentRoom = null;
  currentRole = null;
};

/* =========================================
   MODULE READY
========================================= */

console.log("WORD SWITCH Firebase Engine 2.0 loaded.");
