
/* =========================================
   WORD SWITCH - MAIN GAME ENGINE
========================================= */

import "./firebase.js";

/* =========================================
   GAME STATE
========================================= */

const state = {
  mode: "offline",
  currentWord: "FOOD",
  wordLength: 4,
  words: ["FOOD"],
  currentPlayer: 1,
  challenger: null,
  challengeActive: false,
  checking: false,
  onlineRole: null,
  room: null,
  finished: false
};

const STARTING_WORDS = Object.freeze({
  3: "CAT",
  4: "FOOD",
  5: "APPLE",
  6: "PLANET",
  7: "TEACHER"
});

const PROFILE_KEY = "wordSwitchProfile";
const STATS_KEY = "wordSwitchStats";
const THEME_KEY = "wordSwitchTheme";
const WORD_LENGTH_KEY = "wordSwitchWordLength";

const $ = id => document.getElementById(id);
let recordedOnlineMatch = null;

function firebaseErrorMessage(error) {
  return typeof window.describeFirebaseError === "function"
    ? window.describeFirebaseError(error)
    : error?.message || String(error);
}

/* =========================================
   PROFILE PHOTO HELPERS
========================================= */

// Photos are downscaled to this square size and kept as small JPEG data
// URLs, so they stay well inside Firebase's per-value size limits.
const AVATAR_SIZE = 256;
const AVATAR_OUTPUT_LIMIT = 60 * 1024;
const AVATAR_QUALITIES = [0.8, 0.65, 0.5, 0.38];

function initialsFor(name) {
  return String(name || "?").trim().charAt(0).toUpperCase() || "?";
}

/**
 * Draws a photo through an object-fit: cover square crop onto a canvas,
 * so portrait and landscape photos both look right.
 */
function readAvatarImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement("canvas");
      canvas.width = AVATAR_SIZE;
      canvas.height = AVATAR_SIZE;
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);

      const scale = Math.max(
        AVATAR_SIZE / image.width,
        AVATAR_SIZE / image.height
      );
      const width = image.width * scale;
      const height = image.height * scale;
      context.drawImage(
        image,
        (AVATAR_SIZE - width) / 2,
        (AVATAR_SIZE - height) / 2,
        width,
        height
      );
      resolve(canvas);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file could not be read as an image."));
    };
    image.src = url;
  });
}

async function prepareAvatar(file) {
  const canvas = await readAvatarImage(file);

  for (const quality of AVATAR_QUALITIES) {
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length <= AVATAR_OUTPUT_LIMIT) return dataUrl;
  }

  // A flat or nearly-flat picture may not shrink enough at low quality;
  // convert to PNG as a last resort (still size-limited).
  const png = canvas.toDataURL("image/png");
  if (png.length <= AVATAR_OUTPUT_LIMIT) return png;

  throw new Error("That image is too detailed to use. Try a different photo.");
}

/**
 * Renders a profile photo (data URL) or a fallback initial inside an
 * element holding the .avatar class.
 */
function renderAvatar(element, name, photo, size = "entry") {
  if (!element) return;
  const fallback = initialsFor(name);
  element.textContent = "";
  element.className = "avatar avatar-" + size;
  element.classList.toggle("avatar-photo", Boolean(photo));
  if (photo) {
    const image = document.createElement("img");
    image.src = photo;
    image.alt = "";
    image.loading = "lazy";
    element.appendChild(image);
  } else {
    element.textContent = fallback;
  }
}

function renderProfilePhoto() {
  const profile = loadProfile();
  const name = $("usernameInput").value.trim() || profile.username;
  renderAvatar($("profileAvatar"), name, profile.photo, "large");
  $("removePhotoButton").disabled = !profile.photo;
}

function applyTheme(theme, persist = false) {
  const activeTheme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = activeTheme;
  $("themeToggle").setAttribute("aria-pressed", String(activeTheme === "dark"));
  $("themeToggle").setAttribute(
    "aria-label",
    activeTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"
  );
  $("themeIcon").textContent = activeTheme === "dark" ? "☀" : "☾";
  $("themeLabel").textContent = activeTheme === "dark" ? "Light" : "Dark";
  document.querySelector('meta[name="theme-color"]')
    .setAttribute("content", activeTheme === "dark" ? "#111a14" : "#13a653");

  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, activeTheme);
    } catch (error) {
      console.error("Could not save the selected theme:", error);
    }
  }
}

function selectWordLength(length, persist = true) {
  if (!Object.prototype.hasOwnProperty.call(STARTING_WORDS, length)) return;
  state.wordLength = Number(length);

  document.querySelectorAll(".length-option").forEach(button => {
    button.setAttribute(
      "aria-pressed",
      String(Number(button.dataset.wordLength) === state.wordLength)
    );
  });
  $("lengthDescription").textContent =
    state.wordLength + "-letter games start with " +
    STARTING_WORDS[state.wordLength] + ".";

  if (persist) {
    try {
      localStorage.setItem(WORD_LENGTH_KEY, String(state.wordLength));
    } catch (error) {
      console.error("Could not save the selected word length:", error);
    }
  }
}

/* =========================================
   SCREEN MANAGEMENT
========================================= */

function showScreen(screenId) {
  document.querySelectorAll(".screen").forEach(screen => {
    screen.classList.add("hidden");
  });

  const screen = $(screenId);

  if (screen) {
    screen.classList.remove("hidden");
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function goHome() {
  if (state.mode === "online" &&
      typeof window.leaveOnlineRoom === "function") {
    window.leaveOnlineRoom();
  }

  state.room = null;
  state.onlineRole = null;
  state.challengeActive = false;
  state.challenger = null;
  state.finished = false;

  showScreen("homeScreen");
}

function showInstructions() {
  showScreen("instructionsScreen");
}

/* =========================================
   PROFILE
========================================= */

function loadProfile() {
  try {
    return JSON.parse(localStorage.getItem(PROFILE_KEY)) || {
      username: "Player"
    };
  } catch {
    return { username: "Player" };
  }
}

function saveProfile() {
  const username = $("usernameInput").value.trim();

  if (username.length < 2 || username.length > 20) {
    $("profileMessage").textContent =
      "Username must contain 2–20 characters.";
    return;
  }

  const profile = { username };
  const storedProfile = loadProfile();
  if (storedProfile.photo) profile.photo = storedProfile.photo;

  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  $("profileMessage").textContent = "Saving your profile...";

  if (typeof window.saveFirebaseProfile !== "function") {
    $("profileMessage").textContent =
      "Saved on this device. Firebase is not ready, so this profile is not synced.";
    return;
  }

  window.saveFirebaseProfile(username).then(savedProfile => {
    window.currentFirebaseProfile = savedProfile;
    $("friendCodeDisplay").textContent = savedProfile.friendCode;
    $("profileMessage").textContent = "Profile saved and synced with Firebase.";
    renderProfilePhoto();
  }).catch(error => {
    console.error("Profile sync error:", error);
    $("profileMessage").textContent =
      "Saved on this device, but Firebase sync failed: " +
      firebaseErrorMessage(error);
  });
}

async function chooseProfilePhoto() {
  const input = $("photoInput");
  input.value = "";
  input.click();
}

async function handlePhotoPicked(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  if (!file.type.startsWith("image/")) {
    $("photoMessage").textContent = "Please choose an image file.";
    return;
  }

  $("photoMessage").textContent = "Preparing your photo...";

  try {
    const photo = await prepareAvatar(file);
    const profile = { ...loadProfile(), photo };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    renderProfilePhoto();

    $("photoMessage").textContent =
      "Photo saved on this device. Syncing with your profile...";

    try {
      if (typeof window.saveFirebaseProfile !== "function") {
        throw new Error("Firebase is not ready yet, so it is not synced.");
      }

      const savedProfile = await window.saveFirebaseProfile(profile.username);
      window.currentFirebaseProfile = savedProfile;
      $("photoMessage").textContent = "Photo saved to your profile.";
    } catch (syncError) {
      // The photo is safely stored on this device; only the sync failed.
      console.error("Profile photo sync error:", syncError);
      queueCloudSync();
      $("photoMessage").textContent =
        "Photo saved on this device, but profile sync failed: " +
        firebaseErrorMessage(syncError);
    }
  } catch (error) {
    console.error("Profile photo error:", error);
    $("photoMessage").textContent = firebaseErrorMessage(error);
  }
}

async function removeProfilePhoto() {
  const profile = { ...loadProfile() };
  delete profile.photo;
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  renderProfilePhoto();
  $("photoMessage").textContent = "";

  if (typeof window.saveFirebaseProfile !== "function") {
    queueCloudSync();
    return;
  }

  try {
    window.currentFirebaseProfile = await window.saveFirebaseProfile(profile.username);
    $("photoMessage").textContent = "Photo removed.";
  } catch (error) {
    console.error("Profile photo removal error:", error);
    queueCloudSync();
    $("photoMessage").textContent =
      "Removed on this device, but profile sync failed: " +
      firebaseErrorMessage(error);
  }
}

function openProfile() {
  $("usernameInput").value = loadProfile().username;
  $("profileMessage").textContent = "";
  $("photoMessage").textContent = "";
  renderProfilePhoto();
  showScreen("profileScreen");
}

/* =========================================
   DEFERRED CLOUD SYNC
   A photo is always saved locally first. If Firebase is not ready when it
   is chosen, its flow calls queueCloudSync() so the change is retried when
   Firebase comes online instead of being lost.
========================================= */

let cloudSyncQueued = false;

function syncProfileToCloud() {
  if (typeof window.saveFirebaseProfile !== "function") return;
  const localProfile = loadProfile();
  const slimProfile = window.currentFirebaseProfile || {};
  if (localProfile.photo === slimProfile.photo) return;

  window.saveFirebaseProfile(localProfile.username).then(savedProfile => {
    window.currentFirebaseProfile = savedProfile;
  }).catch(error => {
    console.error("Profile sync error:", firebaseErrorMessage(error));
  });
}

function queueCloudSync() {
  if (cloudSyncQueued) return;
  cloudSyncQueued = true;
  window.addEventListener("online", () => {
    cloudSyncQueued = false;
    syncProfileToCloud();
  }, { once: true });
}

/* =========================================
   STATISTICS
========================================= */

function loadStats() {
  try {
    return JSON.parse(localStorage.getItem(STATS_KEY)) || {
      wins: 0,
      draws: 0,
      losses: 0,
      points: 0,
      matches: []
    };
  } catch {
    return {
      wins: 0,
      draws: 0,
      losses: 0,
      points: 0,
      matches: []
    };
  }
}

function createMatchId() {
  return "offline-" + Date.now().toString(36) + "-" +
    Math.random().toString(36).slice(2, 10);
}

function recordResult(result, description, matchId = createMatchId()) {
  const stats = loadStats();
  const recordedMatches = Array.isArray(stats.recordedMatches)
    ? stats.recordedMatches
    : [];
  if (recordedMatches.includes(matchId)) return;

  if (result === "win") {
    stats.wins++;
    stats.points += 3;
  } else if (result === "draw") {
    stats.draws++;
    stats.points += 2;
  } else if (result === "loss") {
    stats.losses++;
    stats.points += 1;
  }

  stats.matches.unshift({
    result,
    description,
    date: new Date().toLocaleDateString()
  });

  stats.matches = stats.matches.slice(0, 30);
  stats.recordedMatches = [...recordedMatches, matchId].slice(-1000);

  localStorage.setItem(STATS_KEY, JSON.stringify(stats));

  if (typeof window.recordFirebaseResult === "function") {
    window.recordFirebaseResult(matchId, result).then(remoteStats => {
      if (window.currentFirebaseProfile) {
        window.currentFirebaseProfile.stats = remoteStats;
      }
      if (!$("leaderboardScreen").classList.contains("hidden")) {
        $("winsCount").textContent = remoteStats.wins || 0;
        $("drawsCount").textContent = remoteStats.draws || 0;
        $("lossesCount").textContent = remoteStats.losses || 0;
        $("totalPoints").textContent = remoteStats.points || 0;
      }
    }).catch(error => {
      console.error("Match result sync error:", error);
      $("gameMessage").textContent =
        "Result saved on this device; Firebase sync failed: " +
        firebaseErrorMessage(error);
    });
  }
}

/* =========================================
   LEADERBOARD SCREEN
========================================= */

async function openLeaderboard() {
  const stats = loadStats();

  $("winsCount").textContent = stats.wins;
  $("drawsCount").textContent = stats.draws;
  $("lossesCount").textContent = stats.losses;
  $("totalPoints").textContent = stats.points;

  const history = $("matchHistory");
  history.innerHTML = "";

  if (stats.matches.length === 0) {
    history.innerHTML = "<li>No matches played yet.</li>";
  } else {
    stats.matches.forEach(match => {
      const item = document.createElement("li");
      item.textContent =
        match.description + " — " + match.date;
      history.appendChild(item);
    });
  }

  showScreen("leaderboardScreen");
  $("leaderboardList").innerHTML = "<li>Loading friends leaderboard...</li>";
  $("friendRequestsList").innerHTML = "<li>Loading friend requests...</li>";

  try {
    const [friendData, leaderboard] = await Promise.all([
      window.getFirebaseFriendData(),
      window.getFirebaseFriendLeaderboard()
    ]);
    renderFriendRequests(friendData.requests);
    renderFriendLeaderboard(leaderboard);
    const myStats = leaderboard.find(player => player.isSelf)?.stats || stats;
    $("winsCount").textContent = myStats.wins || 0;
    $("drawsCount").textContent = myStats.draws || 0;
    $("lossesCount").textContent = myStats.losses || 0;
    $("totalPoints").textContent = myStats.points || 0;
  } catch (error) {
    console.error("Leaderboard load error:", error);
    const requestError = document.createElement("li");
    requestError.textContent =
      "Could not load friend requests: " + firebaseErrorMessage(error);
    $("friendRequestsList").replaceChildren(requestError);
    const leaderboardError = document.createElement("li");
    leaderboardError.textContent =
      "Could not load Firebase leaderboard: " + firebaseErrorMessage(error);
    $("leaderboardList").replaceChildren(leaderboardError);
  }
}

function renderFriendRequests(requests) {
  const list = $("friendRequestsList");
  list.replaceChildren();
  if (requests.length === 0) {
    const item = document.createElement("li");
    item.textContent = "No pending friend requests.";
    list.appendChild(item);
    return;
  }

  requests.forEach(request => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.className = "friend-entry";
    renderAvatar(name, request.fromName, request.fromPhoto);
    const label = document.createElement("span");
    label.className = "friend-name";
    label.textContent = request.fromName + " wants to be your friend";
    name.appendChild(label);
    const actions = document.createElement("span");
    actions.className = "friend-request-actions";
    [["Accept", true, ""], ["Decline", false, "decline-button"]]
      .forEach(([label, accept, className]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.className = className;
        button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            await window.respondToFirebaseFriendRequest(request.fromUid, accept);
            await openLeaderboard();
          } catch (error) {
            console.error("Friend request response error:", error);
            $("friendMessage").textContent = firebaseErrorMessage(error);
            button.disabled = false;
          }
        });
        actions.appendChild(button);
      });
    item.append(name, actions);
    list.appendChild(item);
  });
}

function renderFriendLeaderboard(players) {
  const list = $("leaderboardList");
  list.replaceChildren();
  if (players.length === 1) {
    const item = document.createElement("li");
    item.textContent = "No friends yet. Add a friend to compare points.";
    list.appendChild(item);
    return;
  }

  players.forEach((player, index) => {
    const item = document.createElement("li");
    const entry = document.createElement("span");
    entry.className = "friend-entry";
    renderAvatar(entry, player.username, player.photo);
    const details = document.createElement("span");
    details.className = "friend-details";
    const name = document.createElement("strong");
    name.textContent = (index + 1) + ". " + player.username +
      (player.isSelf ? " (you)" : "");
    const record = document.createElement("small");
    const playerStats = player.stats || {};
    record.textContent =
      (playerStats.wins || 0) + " wins · " +
      (playerStats.draws || 0) + " draws · " +
      (playerStats.losses || 0) + " losses";
    details.append(name, record);
    entry.appendChild(details);
    const points = document.createElement("span");
    points.className = "friend-score";
    points.textContent = (playerStats.points || 0) + " pts";
    item.append(entry, points);
    list.appendChild(item);
  });
}

/* =========================================
   START GAME
========================================= */

function resetGame() {
  state.currentWord = STARTING_WORDS[state.wordLength];
  state.words = [state.currentWord];
  state.currentPlayer = 1;
  state.challenger = null;
  state.challengeActive = false;
  state.checking = false;
  state.finished = false;

  $("wordInput").value = "";
  $("proofWordInput").value = "";
  $("gameMessage").textContent = "";

  $("challengePanel").classList.add("hidden");
  $("resultPanel").classList.add("hidden");

  $("wordInput").disabled = false;
  $("submitWordButton").disabled = false;
  $("stuckButton").disabled = false;
  $("proofWordInput").disabled = false;
  $("proveWordButton").disabled = false;
  $("cannotProveButton").disabled = false;

  updateGame();
}

function startGame(mode) {
  state.mode = mode;

  if (mode === "online") {
    showScreen("lobbyScreen");
    $("roomMessage").textContent =
      "Selected " + state.wordLength +
      "-letter section. Create a room or join a friend's room.";
    $("createdRoomPanel").classList.add("hidden");
    return;
  }

  state.onlineRole = null;
  state.room = null;

  resetGame();

  $("gameModeTitle").textContent =
    "OFFLINE GAME · " + state.wordLength + " LETTERS";

  const localProfile = loadProfile();
  $("playerOneLabel").textContent = localProfile.username;
  renderAvatar($("playerOneAvatar"), localProfile.username, localProfile.photo, "small");

  $("playerTwoLabel").textContent = "Player 2";
  renderAvatar($("playerTwoAvatar"), "2", null, "small");

  showScreen("gameScreen");

  $("gameMessage").textContent =
    "Player 1 begins. Change one letter!";
}

/* =========================================
   WORD VALIDATION
========================================= */

function normalizeWord(word) {
  return word.trim().toUpperCase();
}

function validWordFormat(word) {
  return /^[A-Z]+$/.test(word);
}

function changesOneLetter(oldWord, newWord) {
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

async function isEnglishWord(word) {
  try {
    const response = await fetch(
      "https://api.dictionaryapi.dev/api/v2/entries/en/" +
      encodeURIComponent(word.toLowerCase())
    );

    return response.ok;
  } catch (error) {
    throw new Error(
      "Could not check the dictionary. Check your internet connection."
    );
  }
}

/* =========================================
   UPDATE GAME DISPLAY
========================================= */

function updateGame() {
  $("currentWord").textContent = state.currentWord;

  if (state.mode === "offline") {
    $("turnMessage").textContent =
      "Player " + state.currentPlayer + "'s turn";
  }

  const history = $("wordHistory");
  history.innerHTML = "";

  state.words.forEach(word => {
    const item = document.createElement("li");
    item.textContent = word;
    history.appendChild(item);
  });
}

/* =========================================
   SUBMIT WORD
========================================= */

async function submitWord() {
  if (state.checking || state.finished) return;
  let onlineMoveAccepted = false;

  if (state.mode === "online") {
    if (state.challengeActive) return;

    if (!state.room ||
        state.room.status !== "playing") {
      $("gameMessage").textContent =
        "The online game is not ready.";
      return;
    }

    const myPlayer =
      state.onlineRole === "player1" ? 1 : 2;

    if (state.currentPlayer !== myPlayer) {
      $("gameMessage").textContent =
        "Wait for your turn.";
      return;
    }
  }

  const newWord = normalizeWord($("wordInput").value);

  if (!validWordFormat(newWord)) {
    $("gameMessage").textContent =
      "Enter a word using English letters only.";
    return;
  }

  if (newWord.length !== state.currentWord.length) {
    $("gameMessage").textContent =
      "Your new word must have the same length.";
    return;
  }

  if (!changesOneLetter(state.currentWord, newWord)) {
    $("gameMessage").textContent =
      "You must change exactly one letter.";
    return;
  }

  if (state.words.includes(newWord)) {
    $("gameMessage").textContent =
      "That word has already been used.";
    return;
  }

  state.checking = true;
  $("submitWordButton").disabled = true;
  $("gameMessage").textContent =
    "Checking your word...";

  try {
    const valid = await isEnglishWord(newWord);

    if (!valid) {
      $("gameMessage").textContent =
        "That word was not found in the dictionary.";
      return;
    }

    if (state.mode === "online") {
      const accepted =
        await window.sendOnlineMove(newWord);
      onlineMoveAccepted = accepted;

      if (!accepted) {
        $("gameMessage").textContent =
          "Move rejected. Please try again.";
      }

      $("wordInput").value = "";
      return;
    }

    state.currentWord = newWord;
    state.words.push(newWord);
    state.currentPlayer =
      state.currentPlayer === 1 ? 2 : 1;

    $("wordInput").value = "";

    updateGame();

    $("gameMessage").textContent =
      "Valid word! Your opponent's turn.";

  } catch (error) {
    $("gameMessage").textContent = error.message;
  } finally {
    state.checking = false;

    if (!state.finished &&
        !state.challengeActive &&
        state.mode === "offline") {
      $("submitWordButton").disabled = false;
    }

    if (state.mode === "online") {
      const myPlayer = state.onlineRole === "player1" ? 1 : 2;
      const canMove = !state.finished &&
        !state.challengeActive &&
        state.currentPlayer === myPlayer;
      $("wordInput").disabled = !canMove;
      $("submitWordButton").disabled = !canMove || onlineMoveAccepted;
    }
  }
}

/* =========================================
   DECLARE STUCK
========================================= */

async function declareStuck() {
  if (state.finished || state.challengeActive) return;

  if (state.mode === "online") {
    const myPlayer =
      state.onlineRole === "player1" ? 1 : 2;

    if (state.currentPlayer !== myPlayer) {
      $("gameMessage").textContent =
        "Only the player whose turn it is can declare stuck.";
      return;
    }

    const accepted =
      await window.sendOnlineChallenge();

    if (!accepted) {
      $("gameMessage").textContent =
        "Could not start the challenge.";
    }

    return;
  }

  state.challengeActive = true;
  state.challenger = state.currentPlayer;

  $("challengePanel").classList.remove("hidden");

  $("challengeMessage").textContent =
    "Player " +
    (state.challenger === 1 ? 2 : 1) +
    ", prove another valid word from " +
    state.currentWord + ".";

  $("wordInput").disabled = true;
  $("submitWordButton").disabled = true;
  $("stuckButton").disabled = true;

  $("gameMessage").textContent =
    "Challenge started!";
}

/* =========================================
   PROVE ANOTHER WORD
========================================= */

async function proveWord() {
  if (!state.challengeActive ||
      state.checking ||
      state.finished) return;

  const newWord =
    normalizeWord($("proofWordInput").value);

  if (!validWordFormat(newWord)) {
    $("challengeMessage").textContent =
      "Enter a valid word using English letters.";
    return;
  }

  if (newWord.length !== state.currentWord.length) {
    $("challengeMessage").textContent =
      "The word must have the same length.";
    return;
  }

  if (!changesOneLetter(state.currentWord, newWord)) {
    $("challengeMessage").textContent =
      "Change exactly one letter.";
    return;
  }

  if (state.words.includes(newWord)) {
    $("challengeMessage").textContent =
      "That word has already been used.";
    return;
  }

  state.checking = true;
  $("proveWordButton").disabled = true;

  $("challengeMessage").textContent =
    "Checking your proof...";

  try {
    const valid = await isEnglishWord(newWord);

    if (!valid) {
      $("challengeMessage").textContent =
        "That word was not found in the dictionary.";
      return;
    }

    if (state.mode === "online") {
      const accepted =
        await window.sendOnlineProof(newWord);

      if (!accepted) {
        $("challengeMessage").textContent =
          "The proof was rejected.";
      }

      return;
    }

    const winner =
      state.challenger === 1 ? 2 : 1;

    state.currentWord = newWord;
    state.words.push(newWord);

    finishGame(
      "PLAYER " + winner + " WINS!",
      "Player " + winner +
      " proved another valid word: " + newWord,
      winner
    );

  } catch (error) {
    $("challengeMessage").textContent =
      error.message;
  } finally {
    state.checking = false;
    $("proveWordButton").disabled = false;
  }
}

/* =========================================
   CANNOT PROVE
========================================= */

async function cannotProve() {
  if (!state.challengeActive || state.finished) return;

  if (state.mode === "online") {
    const accepted =
      await window.sendOnlineCannotProve();

    if (!accepted) {
      $("challengeMessage").textContent =
        "Could not complete this action.";
    }

    return;
  }

  finishGame(
    "DRAW!",
    "The opponent could not demonstrate another valid word.",
    0
  );
}

/* =========================================
   FINISH GAME
========================================= */

function finishGame(title, message, winner) {
  state.finished = true;

  $("resultTitle").textContent = title;
  $("resultMessage").textContent = message;

  $("resultPanel").classList.remove("hidden");
  $("challengePanel").classList.add("hidden");

  $("wordInput").disabled = true;
  $("submitWordButton").disabled = true;
  $("stuckButton").disabled = true;

  if (state.mode === "offline") {
    if (winner === 0) {
      recordResult("draw", "Draw");
    } else if (winner === 1) {
      recordResult("win", "Player 1 won");
    } else {
      recordResult("loss", "Player 2 won");
    }
  }

  $("gameMessage").textContent = "Game finished.";
}

/* =========================================
   RECEIVE ONLINE GAME UPDATES
========================================= */

window.applyOnlineRoomState = function(room, role) {
  state.room = room;
  state.onlineRole = role;
  state.mode = "online";

  if (!room) return;

  if (room.status === "waiting") {
    showScreen("lobbyScreen");
    return;
  }

  showScreen("gameScreen");

  state.currentWord = room.currentWord || room.startingWord || "FOOD";
  state.wordLength = Object.prototype.hasOwnProperty.call(
    STARTING_WORDS,
    Number(room.wordLength)
  )
    ? Number(room.wordLength)
    : state.currentWord.length;
  state.words = room.words || [state.currentWord];
  state.currentPlayer = room.currentPlayer || 1;

  $("gameModeTitle").textContent =
    "ONLINE GAME · " + state.wordLength + " LETTERS";

  // Avatars and names come from the profiles stored on the room.
  const players = room.playerProfiles || {};
  const myProfile = players[role] || {};
  const opponentRole = role === "player1" ? "player2" : "player1";
  const opponentProfile = players[opponentRole] || {};
  const myLabel = role === "player1" ? "playerOne" : "playerTwo";
  const opponentLabel = opponentRole === "player1" ? "playerOne" : "playerTwo";

  $(myLabel + "Label").textContent = myProfile.username || "You";
  renderAvatar($(myLabel + "Avatar"), myProfile.username, myProfile.photo, "small");

  $(opponentLabel + "Label").textContent = opponentProfile.username || "Opponent";
  renderAvatar(
    $(opponentLabel + "Avatar"),
    opponentProfile.username,
    opponentProfile.photo,
    "small"
  );

  updateGame();

  const myPlayer = role === "player1" ? 1 : 2;

  if (room.status === "finished") {
    state.finished = true;

    $("resultTitle").textContent =
      room.result?.title || "GAME FINISHED";

    $("resultMessage").textContent =
      room.result?.message || "";

    $("resultPanel").classList.remove("hidden");
    $("challengePanel").classList.add("hidden");

    $("wordInput").disabled = true;
    $("submitWordButton").disabled = true;
    $("stuckButton").disabled = true;

    const matchId = room.roomCode ? "online-" + room.roomCode : null;
    if (matchId && recordedOnlineMatch !== matchId && room.result) {
      recordedOnlineMatch = matchId;
      if (room.result.type === "draw") {
        recordResult("draw", "Online match drawn", matchId);
      } else if (room.result.winner === myPlayer) {
        recordResult("win", "Won online against a friend", matchId);
      } else if (room.result.winner) {
        recordResult("loss", "Lost online against a friend", matchId);
      }
    }

    return;
  }

  state.finished = false;

  $("resultPanel").classList.add("hidden");

  const isMyTurn = state.currentPlayer === myPlayer;

  $("turnMessage").textContent = isMyTurn
    ? "YOUR TURN"
    : "OPPONENT'S TURN";

  state.challengeActive = !!room.challenge;

  if (room.challenge) {
    $("challengePanel").classList.remove("hidden");

    const opponent = room.challenge.opponent;

    $("challengeMessage").textContent =
      opponent === myPlayer
        ? "You must prove another valid word!"
        : "Your opponent must prove another word.";

    const canProve = opponent === myPlayer;

    $("proofWordInput").disabled = !canProve;
    $("proveWordButton").disabled = !canProve;
    $("cannotProveButton").disabled = !canProve;

  } else {
    $("challengePanel").classList.add("hidden");
  }

  $("wordInput").disabled =
    !isMyTurn || state.challengeActive;

  $("submitWordButton").disabled =
    !isMyTurn || state.challengeActive;

  $("stuckButton").disabled =
    !isMyTurn || state.challengeActive;

  $("gameMessage").textContent =
    isMyTurn ? "Make your move." : "Waiting for opponent.";
};

/* =========================================
   REACTIONS
========================================= */

function sendReaction(emoji) {
  $("reactionMessage").textContent =
    "You reacted: " + emoji;
}

/* =========================================
   BUTTON EVENTS
========================================= */

$("offlineButton").addEventListener("click", () => {
  startGame("offline");
});

$("onlineButton").addEventListener("click", () => {
  startGame("online");
});

$("profileButton").addEventListener("click", openProfile);

$("choosePhotoButton").addEventListener("click", chooseProfilePhoto);

$("photoInput").addEventListener("change", handlePhotoPicked);

$("removePhotoButton").addEventListener("click", removeProfilePhoto);

$("usernameInput").addEventListener("input", () => {
  if (!loadProfile().photo) renderProfilePhoto();
});

$("leaderboardButton").addEventListener(
  "click",
  openLeaderboard
);

$("sendFriendRequestButton").addEventListener("click", async () => {
  const button = $("sendFriendRequestButton");
  button.disabled = true;
  $("friendMessage").textContent = "Looking up player...";
  try {
    const username = await window.sendFirebaseFriendRequest(
      $("friendCodeInput").value
    );
    $("friendCodeInput").value = "";
    $("friendMessage").textContent =
      "Friend request sent to " + username + ".";
  } catch (error) {
    console.error("Friend request error:", error);
    $("friendMessage").textContent = firebaseErrorMessage(error);
  } finally {
    button.disabled = false;
  }
});

$("friendCodeInput").addEventListener("input", event => {
  event.target.value = event.target.value
    .toUpperCase()
    .replace(/[^A-HJ-NP-Z2-9]/g, "");
});

$("copyFriendCodeButton").addEventListener("click", async () => {
  const code = $("friendCodeDisplay").textContent;
  if (!code || code === "--------") return;
  try {
    await navigator.clipboard.writeText(code);
    $("profileMessage").textContent = "Friend code copied.";
  } catch (error) {
    console.error("Copy friend code error:", error);
    $("profileMessage").textContent =
      "Could not copy automatically. Your friend code is " + code + ".";
  }
});

$("instructionsButton").addEventListener(
  "click",
  showInstructions
);

$("themeToggle").addEventListener("click", () => {
  const nextTheme =
    document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(nextTheme, true);
});

let savedTheme = "light";
try {
  savedTheme = localStorage.getItem(THEME_KEY) || "light";
} catch (error) {
  console.error("Could not load the saved theme:", error);
}
applyTheme(savedTheme);

document.querySelectorAll(".length-option").forEach(button => {
  button.addEventListener("click", () => {
    selectWordLength(Number(button.dataset.wordLength));
  });
});

let savedWordLength = 4;
try {
  const storedLength = Number(localStorage.getItem(WORD_LENGTH_KEY));
  if (Object.prototype.hasOwnProperty.call(STARTING_WORDS, storedLength)) {
    savedWordLength = storedLength;
  }
} catch (error) {
  console.error("Could not load the saved word length:", error);
}
selectWordLength(savedWordLength, false);

$("saveProfileButton").addEventListener(
  "click",
  saveProfile
);

$("createRoomButton").addEventListener("click", async () => {
  $("roomMessage").textContent = "Creating room...";
  $("createdRoomPanel").classList.add("hidden");

  try {
    await window.createRoom({
      wordLength: state.wordLength,
      startingWord: STARTING_WORDS[state.wordLength]
    });
  } catch (error) {
    $("roomMessage").textContent = error.message;
  }
});

$("joinRoomButton").addEventListener("click", async () => {
  $("roomMessage").textContent = "Joining room...";

  try {
    await window.joinRoom();
  } catch (error) {
    $("roomMessage").textContent = error.message;
  }
});

$("submitWordButton").addEventListener("click", submitWord);

$("stuckButton").addEventListener("click", declareStuck);

$("proveWordButton").addEventListener("click", proveWord);

$("cannotProveButton").addEventListener(
  "click",
  cannotProve
);

$("returnHomeButton").addEventListener("click", goHome);

$("leaveGameButton").addEventListener("click", goHome);

document.querySelectorAll(".backButton").forEach(button => {
  button.addEventListener("click", goHome);
});

document.querySelectorAll(".reactionButton").forEach(button => {
  button.addEventListener("click", () => {
    sendReaction(button.dataset.emoji);
  });
});

$("copyRoomCodeButton").addEventListener("click", async () => {
  const code = $("displayRoomCode").textContent;

  try {
    await navigator.clipboard.writeText(code);
    $("waitingMessage").textContent =
      "Room code copied: " + code;
  } catch {
    $("waitingMessage").textContent =
      "Your room code is: " + code;
  }
});

/* =========================================
   KEYBOARD SUPPORT
========================================= */

$("wordInput").addEventListener("keydown", event => {
  if (event.key === "Enter") submitWord();
});

$("proofWordInput").addEventListener("keydown", event => {
  if (event.key === "Enter") proveWord();
});

/* =========================================
   ROOM CODE INPUT
========================================= */

$("createRoomCode").addEventListener("input", event => {
  event.target.value = event.target.value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
});

$("joinRoomCode").addEventListener("input", event => {
  event.target.value = event.target.value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
});

$("wordInput").addEventListener("input", event => {
  event.target.value = event.target.value
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
});

$("proofWordInput").addEventListener("input", event => {
  event.target.value = event.target.value
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
});

/* =========================================
   INITIALIZE APPLICATION
========================================= */

$("connectionStatus").textContent =
  "Checking connection...";

$("usernameInput").value =
  loadProfile().username;

window.onFirebaseReady = profile => {
  window.currentFirebaseProfile = profile;
  $("usernameInput").value = profile.username;
  $("friendCodeDisplay").textContent = profile.friendCode;
  const localProfile = loadProfile();
  localStorage.setItem(PROFILE_KEY, JSON.stringify({
    username: profile.username,
    // Keep whichever photo this device has; the cloud copy fills it in
    // when this device has none yet (e.g. after a fresh install).
    ...(localProfile.photo ? { photo: localProfile.photo } : {}),
    ...(!localProfile.photo && profile.photo ? { photo: profile.photo } : {})
  }));
  renderProfilePhoto();
  syncProfileToCloud();
};

window.onFirebaseError = error => {
  $("friendCodeDisplay").textContent = "Unavailable";
  $("profileMessage").textContent =
    "Firebase profile could not load: " + error.message;
};

console.log("WORD SWITCH game engine initialized.");
