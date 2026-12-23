import {
  addCloudScore,
  createAccountWithUsername,
  fetchLeaderboard,
  fetchPlayerScores,
  fetchScorePlacement,
  fetchUserProfile,
  formatAuthError,
  initCloud,
  isCloudReady,
  renameCloudUsername,
  saveUserProfile,
  signInWithUsername,
  signOutCloud,
  subscribeAuthState,
  usernameToSlug,
  validateUsername,
} from "./cloud.js";

(() => {
  "use strict";

  const SETTINGS_STORAGE_KEY = "mathquizzer_settings_v1";
  const SCORES_STORAGE_KEY = "mathquizzer_scores_v1";
  const PROBLEM_STATS_STORAGE_KEY = "mathquizzer_problem_stats_v1";
  const LAST_PLAYER_STORAGE_KEY = "mathquizzer_last_player_v1";

  const PERSONAL_TOP_LIMIT = 3;
  const LEADERBOARD_LIMIT = 10;
  const STANDARD_PROBLEM_COUNTS = [5, 10, 20, 25];
  const STATS_WINDOW_SIZE = 10; // Rolling window of last 10 attempts per fact
  const TOUGH_SPOT_MIN_MISSES = 2; // 2 misses in recent window promotes a fact to Tough Spots
  const TOUGH_SPOT_GRADUATE_STREAK = 5; // 5 correct in a row graduates a Tough Spot
  const SILENT_RECHECK_WEIGHT = 1.5; // Subtle weight bump on 1st miss without showing a badge
  const MISS_WEIGHT_BOOST = 4; // Active Tough Spot weight: 1 + missRate * 4 (up to 5x)
  const OMIT_TRIVIAL_MULTIPLIER = 1.25; // +25% bonus when trivial problems are omitted

  // Structured so +, -, and / can be added cleanly later
  const OPERATIONS = {
    multiply: {
      id: "multiply",
      label: "Multiplication",
      symbol: "\u00d7",
      ariaLabel: "times",
      commutative: true,
      compute: (a, b) => a * b,
    },
  };

  const DEFAULT_SETTINGS = {
    operation: "multiply",
    firstMin: 1,
    firstMax: 12,
    secondMin: 1,
    secondMax: 12,
    problemCount: 10,
    omitTrivial: false,
    focusMissed: true,
  };

  const state = {
    playerName: "",
    cloudUser: null, // { uid, displayName } when signed in
    cloudAvailable: false,
    isCreatingAccount: false,
    authMode: "signin", // "signin" | "signup"
    settings: loadSettings(),
    scoreStore: loadScoreStore(),
    problemStatsStore: loadProblemStatsStore(),
    cloudLeaderboardsByKey: {}, // keyed by "all" or stringified problem count ("5", "10", ...)
    cloudPersonalScores: [],
    problems: [],
    currentIndex: 0,
    isRetryMode: false,
    customQuizLabel: "",
    activeReviewTab: "missed",
    activeScoresTab: "my-top",
    activeCountFilter: 10, // number (e.g. 5, 10, 20, 25) or "all"
    previousView: "setup",
    quizStartTime: 0,
    elapsedMs: 0,
    timerIntervalId: null,
  };

  // Views
  const loadingView = document.getElementById("loading-view");
  const loadingText = document.getElementById("loading-text");
  const authView = document.getElementById("auth-view");
  const setupView = document.getElementById("setup-view");
  const quizView = document.getElementById("quiz-view");
  const resultsView = document.getElementById("results-view");
  const scoresView = document.getElementById("scores-view");

  // Auth view elements
  const tabSignInBtn = document.getElementById("tab-sign-in");
  const tabCreateAccountBtn = document.getElementById("tab-create-account");
  const authHelperEl = document.getElementById("auth-helper");
  const authForm = document.getElementById("auth-form");
  const authUsernameInput = document.getElementById("auth-username");
  const authPasswordInput = document.getElementById("auth-password");
  const importLocalWrap = document.getElementById("import-local-wrap");
  const importLocalCheckbox = document.getElementById("import-local-checkbox");
  const importLocalDesc = document.getElementById("import-local-desc");
  const authError = document.getElementById("auth-error");
  const authSubmitBtn = document.getElementById("auth-submit-btn");
  const offlineModeBtn = document.getElementById("offline-mode-btn");
  const recentPlayersWrap = document.getElementById("recent-players-wrap");
  const recentPlayersList = document.getElementById("recent-players-list");

  // Setup elements
  const playerAvatarEl = document.getElementById("player-avatar");
  const syncStatusPillEl = document.getElementById("sync-status-pill");
  const activePlayerNameEl = document.getElementById("active-player-name");
  const openLeaderboardBtn = document.getElementById("open-leaderboard-btn");
  const renamePlayerBtn = document.getElementById("rename-player-btn");
  const switchPlayerBtn = document.getElementById("switch-player-btn");
  const renameForm = document.getElementById("rename-form");
  const renameInput = document.getElementById("rename-input");
  const renameHelperEl = document.getElementById("rename-helper");
  const renameErrorEl = document.getElementById("rename-error");
  const renameSaveBtn = document.getElementById("rename-save-btn");
  const renameCancelBtn = document.getElementById("rename-cancel-btn");
  const syncNoticeEl = document.getElementById("sync-notice");
  const setupForm = document.getElementById("setup-form");
  const firstMinInput = document.getElementById("first-min");
  const firstMaxInput = document.getElementById("first-max");
  const secondMinInput = document.getElementById("second-min");
  const secondMaxInput = document.getElementById("second-max");
  const problemCountInput = document.getElementById("problem-count");
  const omitTrivialInput = document.getElementById("omit-trivial");
  const focusMissedInput = document.getElementById("focus-missed");
  const rangePreview = document.getElementById("range-preview");
  const setupError = document.getElementById("setup-error");
  const presetButtons = Array.from(document.querySelectorAll(".pill-btn"));

  // Quiz elements
  const progressText = document.getElementById("progress-text");
  const quizTimerEl = document.getElementById("quiz-timer");
  const progressFill = document.getElementById("progress-fill");
  const quitBtn = document.getElementById("quit-btn");
  const problemMissBadgeEl = document.getElementById("problem-miss-badge");
  const operandAEl = document.getElementById("operand-a");
  const operatorSymbolEl = document.getElementById("operator-symbol");
  const operandBEl = document.getElementById("operand-b");
  const answerForm = document.getElementById("answer-form");
  const answerInput = document.getElementById("answer-input");
  const answerHint = document.getElementById("answer-hint");
  const submitAnswerBtn = document.getElementById("submit-answer-btn");

  // Results elements
  const recordBadgeEl = document.getElementById("record-badge");
  const scorePointsEl = document.getElementById("score-points");
  const scoreMessageEl = document.getElementById("score-message");
  const resultsSummaryEl = document.getElementById("results-summary");
  const statAccuracyEl = document.getElementById("stat-accuracy");
  const statRankBoxEl = document.getElementById("stat-rank-box");
  const statRankLabelEl = document.getElementById("stat-rank-label");
  const statRankEl = document.getElementById("stat-rank");
  const statTimeEl = document.getElementById("stat-time");
  const statPaceEl = document.getElementById("stat-pace");
  const tabMissedBtn = document.getElementById("tab-missed");
  const tabAllBtn = document.getElementById("tab-all");
  const missedBadge = document.getElementById("missed-badge");
  const allBadge = document.getElementById("all-badge");
  const reviewList = document.getElementById("review-list");
  const reviewEmpty = document.getElementById("review-empty");
  const playAgainBtn = document.getElementById("play-again-btn");
  const retryMissedBtn = document.getElementById("retry-missed-btn");
  const resultsLeaderboardBtn = document.getElementById("results-leaderboard-btn");
  const changeSettingsBtn = document.getElementById("change-settings-btn");

  // Scores & Leaderboard elements
  const scoresBackBtn = document.getElementById("scores-back-btn");
  const tabMyTopBtn = document.getElementById("tab-my-top");
  const tabLeaderboardBtn = document.getElementById("tab-leaderboard");
  const tabToughSpotsBtn = document.getElementById("tab-tough-spots");
  const scoresFilterWrapEl = document.getElementById("scores-filter-wrap");
  const scoresCountFiltersEl = document.getElementById("scores-count-filters");
  const scoresSubtitleEl = document.getElementById("scores-subtitle");
  const scoresListEl = document.getElementById("scores-list");
  const scoresEmptyEl = document.getElementById("scores-empty");
  const drillToughBtn = document.getElementById("drill-tough-btn");
  const scoresFooterNoteEl = document.getElementById("scores-footer-note");

  function normalizePlayerKey(name) {
    return String(name || "").trim().toLowerCase();
  }

  function sanitizePlayerName(raw) {
    return String(raw || "").trim().replace(/\s+/g, " ").slice(0, 24);
  }

  function sanitizeSettings(raw) {
    const parsed = raw && typeof raw === "object" ? raw : {};
    return {
      ...DEFAULT_SETTINGS,
      firstMin: Number.isInteger(parsed.firstMin) ? parsed.firstMin : DEFAULT_SETTINGS.firstMin,
      firstMax: Number.isInteger(parsed.firstMax) ? parsed.firstMax : DEFAULT_SETTINGS.firstMax,
      secondMin: Number.isInteger(parsed.secondMin) ? parsed.secondMin : DEFAULT_SETTINGS.secondMin,
      secondMax: Number.isInteger(parsed.secondMax) ? parsed.secondMax : DEFAULT_SETTINGS.secondMax,
      problemCount: Number.isInteger(parsed.problemCount)
        ? parsed.problemCount
        : DEFAULT_SETTINGS.problemCount,
      omitTrivial: Boolean(parsed.omitTrivial),
      focusMissed:
        typeof parsed.focusMissed === "boolean"
          ? parsed.focusMissed
          : DEFAULT_SETTINGS.focusMissed,
    };
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      return sanitizeSettings(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings(settings) {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage errors
    }
  }

  function loadScoreStore() {
    try {
      const raw = localStorage.getItem(SCORES_STORAGE_KEY);
      if (!raw) return { players: [], entries: [] };
      const parsed = JSON.parse(raw);
      return {
        players: Array.isArray(parsed.players) ? parsed.players.filter((p) => typeof p === "string") : [],
        entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      };
    } catch {
      return { players: [], entries: [] };
    }
  }

  function saveScoreStore(store) {
    try {
      localStorage.setItem(SCORES_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Ignore storage errors
    }
  }

  function loadProblemStatsStore() {
    try {
      const raw = localStorage.getItem(PROBLEM_STATS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveProblemStatsStore(store) {
    try {
      localStorage.setItem(PROBLEM_STATS_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Ignore storage errors
    }
  }

  function getCanonicalOperands(operation, a, b) {
    const op = OPERATIONS[operation];
    if (op && op.commutative && a > b) {
      return [b, a];
    }
    return [a, b];
  }

  function getProblemKey(operation, a, b) {
    const [x, y] = getCanonicalOperands(operation, a, b);
    return `${operation}:${x}x${y}`;
  }

  function getRecentWindowFromRecord(rec) {
    if (!rec || typeof rec !== "object") return [];
    if (Array.isArray(rec.recent)) {
      return rec.recent
        .slice(-STATS_WINDOW_SIZE)
        .map((v) => (v ? 1 : 0));
    }
    // Migrate legacy { attempts, wrong } records into a recent sliding window
    const attempts = Math.max(0, Number(rec.attempts) || 0);
    const wrong = Math.min(attempts, Math.max(0, Number(rec.wrong) || 0));
    if (attempts === 0) return [];
    const len = Math.min(STATS_WINDOW_SIZE, attempts);
    const missCount =
      wrong > 0 ? Math.max(1, Math.min(len, Math.round((wrong / attempts) * len))) : 0;
    const recent = [];
    for (let i = 0; i < missCount; i += 1) recent.push(0);
    for (let i = missCount; i < len; i += 1) recent.push(1);
    return recent;
  }

  function countTrailingCorrect(recent) {
    let streak = 0;
    for (let i = recent.length - 1; i >= 0; i -= 1) {
      if (recent[i] === 1) streak += 1;
      else break;
    }
    return streak;
  }

  function evaluateFactRecord(rec) {
    const recent = getRecentWindowFromRecord(rec);
    const attempts = recent.length;
    if (attempts === 0) {
      return {
        recent,
        attempts: 0,
        wrong: 0,
        streak: 0,
        missRate: 0,
        missPercent: 0,
        isToughSpot: false,
        needsRecheck: false,
      };
    }

    const wrong = recent.reduce((sum, v) => sum + (v === 0 ? 1 : 0), 0);
    const streak = countTrailingCorrect(recent);
    const missRate = wrong / attempts;

    let isToughSpot;
    if (typeof rec.toughSpot === "boolean") {
      isToughSpot = rec.toughSpot && wrong > 0 && streak < TOUGH_SPOT_GRADUATE_STREAK;
    } else {
      // Seamless migration for older records saved before explicit toughSpot flag
      isToughSpot = wrong >= TOUGH_SPOT_MIN_MISSES && streak < TOUGH_SPOT_GRADUATE_STREAK;
    }

    let needsRecheck;
    if (typeof rec.needsRecheck === "boolean") {
      needsRecheck = !isToughSpot && rec.needsRecheck && streak === 0 && wrong > 0;
    } else {
      needsRecheck = !isToughSpot && wrong === 1 && streak === 0;
    }

    return {
      recent,
      attempts,
      wrong,
      streak,
      missRate,
      missPercent: Math.round(missRate * 100),
      isToughSpot,
      needsRecheck,
    };
  }

  function getPlayerFactStats(playerName, operation, a, b) {
    const pKey = normalizePlayerKey(playerName);
    const playerMap = state.problemStatsStore[pKey];
    if (!playerMap) {
      return evaluateFactRecord(null);
    }
    const fKey = getProblemKey(operation, a, b);
    return evaluateFactRecord(playerMap[fKey]);
  }

  function recordProblemOutcome(playerName, problem) {
    const pKey = normalizePlayerKey(playerName);
    if (!pKey) return;
    if (!state.problemStatsStore[pKey]) {
      state.problemStatsStore[pKey] = {};
    }

    const [x, y] = getCanonicalOperands(problem.operation, problem.a, problem.b);
    const fKey = `${problem.operation}:${x}x${y}`;
    const existing = state.problemStatsStore[pKey][fKey] || {
      operation: problem.operation,
      a: x,
      b: y,
      attempts: 0,
      wrong: 0,
      recent: [],
      toughSpot: false,
      needsRecheck: false,
    };

    const prevState = evaluateFactRecord(existing);
    const recent = prevState.recent.slice();
    recent.push(problem.isCorrect ? 1 : 0);
    if (recent.length > STATS_WINDOW_SIZE) {
      recent.splice(0, recent.length - STATS_WINDOW_SIZE);
    }

    const recentWrong = recent.reduce((sum, v) => sum + (v === 0 ? 1 : 0), 0);
    const streak = countTrailingCorrect(recent);

    let toughSpot = prevState.isToughSpot;
    let needsRecheck = prevState.needsRecheck;

    if (!problem.isCorrect) {
      if (toughSpot || recentWrong >= TOUGH_SPOT_MIN_MISSES) {
        toughSpot = true;
        needsRecheck = false;
      } else {
        // 1st miss: forgive visually, schedule a quiet 1.5x recheck
        toughSpot = false;
        needsRecheck = true;
      }
    } else {
      // Nailed the silent recheck (or regular problem)
      needsRecheck = false;
      if (toughSpot && streak >= TOUGH_SPOT_GRADUATE_STREAK) {
        // Graduate! Reset recent window to the 5 mastery corrects so a future single typo is forgiven
        toughSpot = false;
        recent.length = 0;
        for (let i = 0; i < TOUGH_SPOT_GRADUATE_STREAK; i += 1) {
          recent.push(1);
        }
      }
    }

    existing.operation = problem.operation;
    existing.a = x;
    existing.b = y;
    existing.recent = recent;
    existing.streak = countTrailingCorrect(recent);
    existing.toughSpot = toughSpot;
    existing.needsRecheck = needsRecheck;
    existing.attempts = (Number(existing.attempts) || 0) + 1;
    if (!problem.isCorrect) {
      existing.wrong = (Number(existing.wrong) || 0) + 1;
    }
    existing.lastSeen = Date.now();
    state.problemStatsStore[pKey][fKey] = existing;
    saveProblemStatsStore(state.problemStatsStore);
  }

  function getPlayerToughSpots(playerName) {
    const pKey = normalizePlayerKey(playerName);
    const playerMap = state.problemStatsStore[pKey];
    if (!playerMap) return [];

    return Object.values(playerMap)
      .map((rec) => {
        if (!rec || typeof rec !== "object") return null;
        const evalStats = evaluateFactRecord(rec);
        if (!evalStats.isToughSpot) return null;

        const op = OPERATIONS[rec.operation] || OPERATIONS.multiply;
        return {
          operation: op.id,
          symbol: op.symbol,
          ariaLabel: op.ariaLabel,
          a: rec.a,
          b: rec.b,
          answer: op.compute(rec.a, rec.b),
          attempts: evalStats.attempts,
          wrong: evalStats.wrong,
          streak: evalStats.streak,
          missRate: evalStats.missRate,
          missPercent: evalStats.missPercent,
        };
      })
      .filter(Boolean)
      .sort((u, v) => {
        if (v.missRate !== u.missRate) return v.missRate - u.missRate;
        if (v.wrong !== u.wrong) return v.wrong - u.wrong;
        return u.streak - v.streak;
      });
  }

  function loadLastPlayer() {
    try {
      return sanitizePlayerName(localStorage.getItem(LAST_PLAYER_STORAGE_KEY) || "");
    } catch {
      return "";
    }
  }

  function saveLastPlayer(name) {
    try {
      localStorage.setItem(LAST_PLAYER_STORAGE_KEY, name);
    } catch {
      // Ignore storage errors
    }
  }

  function rememberLocalPlayer(name) {
    const key = normalizePlayerKey(name);
    const others = state.scoreStore.players.filter((p) => normalizePlayerKey(p) !== key);
    state.scoreStore.players = [name, ...others].slice(0, 12);
    saveScoreStore(state.scoreStore);
    saveLastPlayer(name);
  }

  function compareScoreEntries(a, b) {
    if (b.score !== a.score) return b.score - a.score;
    if (b.percent !== a.percent) return b.percent - a.percent;
    if (a.elapsedMs !== b.elapsedMs) return a.elapsedMs - b.elapsedMs;
    return b.createdAt - a.createdAt;
  }

  /**
   * Weighted score formula:
   * - Accuracy & correct answers: basePoints = correct * 100 * (correct / total)
   * - Problem count weighting:    volumeMultiplier = 1 + min(total - 1, 100) * 0.02
   * - Speed weighting:            speedMultiplier  = 1 + 4 / (avgSecondsPerProblem + 2)
   * - Omit trivial difficulty:    difficultyMultiplier = omitTrivial ? 1.25 : 1.0 (+25%)
   */
  function calculateWeightedScore(correctCount, totalCount, elapsedMs, omitTrivial = false) {
    if (correctCount <= 0 || totalCount <= 0) return 0;
    const accuracy = correctCount / totalCount;
    const elapsedSeconds = Math.max(elapsedMs / 1000, totalCount * 0.25);
    const avgSeconds = elapsedSeconds / totalCount;
    const basePoints = correctCount * 100 * accuracy;
    const volumeMultiplier = 1 + Math.min(totalCount - 1, 100) * 0.02;
    const speedMultiplier = 1 + 4 / (avgSeconds + 2);
    const difficultyMultiplier = omitTrivial ? OMIT_TRIVIAL_MULTIPLIER : 1;
    return Math.round(basePoints * volumeMultiplier * speedMultiplier * difficultyMultiplier);
  }

  function countFilterKey(countFilter) {
    return typeof countFilter === "number" && Number.isInteger(countFilter) && countFilter > 0
      ? String(countFilter)
      : "all";
  }

  function matchesCountFilter(entry, countFilter) {
    if (countFilter === "all" || !countFilter) return true;
    return Number(entry.total) === Number(countFilter);
  }

  function getLocalPlayerTopScores(playerName, limit = PERSONAL_TOP_LIMIT, countFilter = "all") {
    const key = normalizePlayerKey(playerName);
    return state.scoreStore.entries
      .filter(
        (entry) =>
          normalizePlayerKey(entry.player) === key && matchesCountFilter(entry, countFilter)
      )
      .sort(compareScoreEntries)
      .slice(0, limit);
  }

  function getPlayerTopScores(playerName, limit = PERSONAL_TOP_LIMIT, countFilter = "all") {
    if (state.cloudUser) {
      return state.cloudPersonalScores
        .filter((entry) => matchesCountFilter(entry, countFilter))
        .sort(compareScoreEntries)
        .slice(0, limit);
    }
    return getLocalPlayerTopScores(playerName, limit, countFilter);
  }

  function getLeaderboard(limit = LEADERBOARD_LIMIT, countFilter = "all") {
    if (state.cloudUser) {
      const bucket = state.cloudLeaderboardsByKey[countFilterKey(countFilter)] || [];
      return bucket.slice().sort(compareScoreEntries).slice(0, limit);
    }
    return state.scoreStore.entries
      .filter((entry) => matchesCountFilter(entry, countFilter))
      .sort(compareScoreEntries)
      .slice(0, limit);
  }

  function pruneScoreEntries(entries) {
    const keepIds = new Set();

    // Keep top entries overall
    entries
      .slice()
      .sort(compareScoreEntries)
      .slice(0, Math.max(LEADERBOARD_LIMIT + 5, 15))
      .forEach((e) => keepIds.add(e.id));

    // Keep top entries per problem-count mode
    const byCount = new Map();
    entries.forEach((e) => {
      const cKey = String(Number(e.total) || 0);
      if (!byCount.has(cKey)) byCount.set(cKey, []);
      byCount.get(cKey).push(e);
    });
    byCount.forEach((list) => {
      list
        .sort(compareScoreEntries)
        .slice(0, Math.max(LEADERBOARD_LIMIT + 5, 15))
        .forEach((e) => keepIds.add(e.id));
    });

    // Keep each player's top 3 overall and top 3 per problem-count mode
    const byPlayer = new Map();
    const byPlayerCount = new Map();
    entries.forEach((e) => {
      const pKey = normalizePlayerKey(e.player);
      const pcKey = `${pKey}::${Number(e.total) || 0}`;
      if (!byPlayer.has(pKey)) byPlayer.set(pKey, []);
      byPlayer.get(pKey).push(e);
      if (!byPlayerCount.has(pcKey)) byPlayerCount.set(pcKey, []);
      byPlayerCount.get(pcKey).push(e);
    });

    byPlayer.forEach((list) => {
      list
        .sort(compareScoreEntries)
        .slice(0, PERSONAL_TOP_LIMIT)
        .forEach((e) => keepIds.add(e.id));
    });

    byPlayerCount.forEach((list) => {
      list
        .sort(compareScoreEntries)
        .slice(0, PERSONAL_TOP_LIMIT)
        .forEach((e) => keepIds.add(e.id));
    });

    return entries.filter((e) => keepIds.has(e.id)).sort(compareScoreEntries);
  }

  function evaluateRecordBadge(
    score,
    prevBestPersonal,
    prevTopOverall,
    updatedPersonalTop,
    entryId,
    problemCount
  ) {
    if (score <= 0) return "";
    const modeTag = problemCount ? ` (${problemCount} probs)` : "";
    if (score > prevTopOverall) return `\u2605 New #1 Record${modeTag}!`;
    if (score > prevBestPersonal) return `\u2605 New Personal Best${modeTag}!`;
    if (updatedPersonalTop.some((e) => e.id === entryId)) {
      return `\u2605 New Top 3 Score${modeTag}!`;
    }
    return "";
  }

  function formatRankLabel(rank, total) {
    if (!rank || rank < 1) return "\u2014";
    return total && total >= rank ? `#${rank} of ${total}` : `#${rank}`;
  }

  function updateRankStat(label, isTopRank = false, boxTitle = "Leaderboard") {
    statRankLabelEl.textContent = boxTitle;
    statRankEl.textContent = label;
    statRankBoxEl.classList.toggle("is-top-rank", Boolean(isTopRank));
  }

  function recordLocalScore({ score, correct, total, percent, elapsedMs, rangeLabel }) {
    const prevTopPersonal = getLocalPlayerTopScores(state.playerName, PERSONAL_TOP_LIMIT, total);
    const prevBestPersonal = prevTopPersonal.length > 0 ? prevTopPersonal[0].score : -1;
    const prevModeBoard = state.scoreStore.entries
      .filter((e) => matchesCountFilter(e, total))
      .sort(compareScoreEntries);
    const prevTopMode = prevModeBoard.length > 0 ? prevModeBoard[0].score : -1;

    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      player: state.playerName,
      score,
      correct,
      total,
      percent,
      elapsedMs,
      rangeLabel,
      createdAt: Date.now(),
    };

    const key = normalizePlayerKey(state.playerName);
    const updated = state.scoreStore.entries.map((e) =>
      normalizePlayerKey(e.player) === key ? { ...e, player: state.playerName } : e
    );
    updated.push(entry);

    const sortedMode = updated
      .filter((e) => matchesCountFilter(e, total))
      .sort(compareScoreEntries);
    const rankIndex = sortedMode.findIndex((e) => e.id === entry.id);
    const placement = {
      rank: rankIndex >= 0 ? rankIndex + 1 : sortedMode.length,
      total: sortedMode.length,
    };

    state.scoreStore.entries = pruneScoreEntries(updated);
    saveScoreStore(state.scoreStore);

    const newTopPersonal = getLocalPlayerTopScores(state.playerName, PERSONAL_TOP_LIMIT, total);
    return {
      badgeText: evaluateRecordBadge(
        score,
        prevBestPersonal,
        prevTopMode,
        newTopPersonal,
        entry.id,
        total
      ),
      placement,
    };
  }

  async function syncCloudAfterQuiz(scorePayload) {
    if (!state.cloudUser || !isCloudReady()) return null;

    const uid = state.cloudUser.uid;
    const pKey = normalizePlayerKey(state.playerName);

    // Always sync latest problemStats and settings to user's Firestore profile
    try {
      await saveUserProfile(uid, {
        displayName: state.playerName,
        usernameKey: usernameToSlug(state.playerName),
        settings: state.settings,
        problemStats: state.problemStatsStore[pKey] || {},
      });
    } catch {
      showSyncNotice("Offline \u2014 your progress was saved locally on this device.");
      return null;
    }

    if (!scorePayload) return { badgeText: "", placement: null };

    try {
      const modeCount = scorePayload.total;

      // Capture prior records for this problem-count mode before inserting the new score
      await refreshCloudScores(modeCount);
      const prevTopPersonal = getPlayerTopScores(state.playerName, PERSONAL_TOP_LIMIT, modeCount);
      const prevBestPersonal = prevTopPersonal.length > 0 ? prevTopPersonal[0].score : -1;
      const prevModeBoard = getLeaderboard(1, modeCount);
      const prevTopMode = prevModeBoard.length > 0 ? prevModeBoard[0].score : -1;

      const saved = await addCloudScore(uid, {
        player: state.playerName,
        ...scorePayload,
        createdAt: Date.now(),
      });

      await refreshCloudScores(modeCount);

      let placement = null;
      if (saved) {
        const modeBoard = state.cloudLeaderboardsByKey[countFilterKey(modeCount)] || [];
        const boardIndex = modeBoard.findIndex((e) => e.id === saved.id);
        if (boardIndex >= 0) {
          placement = {
            rank: boardIndex + 1,
            total: modeBoard.length,
          };
        } else {
          try {
            placement = await fetchScorePlacement(saved.score);
          } catch {
            // Non-fatal
          }
        }
      }

      const newTopPersonal = getPlayerTopScores(state.playerName, PERSONAL_TOP_LIMIT, modeCount);
      const badgeText = saved
        ? evaluateRecordBadge(
            scorePayload.score,
            prevBestPersonal,
            prevTopMode,
            newTopPersonal,
            saved.id,
            modeCount
          )
        : "";

      return { badgeText, placement };
    } catch {
      showSyncNotice("Offline \u2014 score saved locally on this device.");
      return null;
    }
  }

  async function refreshCloudScores(countFilter = state.activeCountFilter) {
    if (!state.cloudUser || !isCloudReady()) return;
    const key = countFilterKey(countFilter);
    try {
      const [board, mine] = await Promise.all([
        fetchLeaderboard(LEADERBOARD_LIMIT + 5, countFilter),
        fetchPlayerScores(state.cloudUser.uid),
      ]);
      state.cloudLeaderboardsByKey[key] = board.sort(compareScoreEntries);
      state.cloudPersonalScores = mine.sort(compareScoreEntries);
    } catch {
      // Keep previously loaded scores if temporarily offline
    }
  }

  function findLocalDataForImport(preferredName) {
    const candidateNames = [];
    const prefClean = sanitizePlayerName(preferredName);
    if (prefClean) candidateNames.push(prefClean);

    const lastPlayer = loadLastPlayer();
    if (lastPlayer && !candidateNames.some((n) => normalizePlayerKey(n) === normalizePlayerKey(lastPlayer))) {
      candidateNames.push(lastPlayer);
    }

    state.scoreStore.players.forEach((p) => {
      if (!candidateNames.some((n) => normalizePlayerKey(n) === normalizePlayerKey(p))) {
        candidateNames.push(p);
      }
    });

    Object.keys(state.problemStatsStore).forEach((k) => {
      if (!candidateNames.some((n) => normalizePlayerKey(n) === k)) {
        candidateNames.push(k);
      }
    });

    for (const candidate of candidateNames) {
      const key = normalizePlayerKey(candidate);
      const scores = state.scoreStore.entries
        .filter((e) => normalizePlayerKey(e.player) === key)
        .sort(compareScoreEntries);
      const statsMap = state.problemStatsStore[key] || {};
      const factKeys = Object.keys(statsMap).filter(
        (fk) => statsMap[fk] && Number(statsMap[fk].attempts) > 0
      );

      if (scores.length > 0 || factKeys.length > 0) {
        const displaySource =
          (scores[0] && scores[0].player) ||
          state.scoreStore.players.find((p) => normalizePlayerKey(p) === key) ||
          candidate;
        return {
          sourceName: displaySource,
          scores,
          problemStats: statsMap,
          scoreCount: scores.length,
          factCount: factKeys.length,
        };
      }
    }

    return {
      sourceName: "",
      scores: [],
      problemStats: {},
      scoreCount: 0,
      factCount: 0,
    };
  }

  function updateImportBanner() {
    if (state.authMode !== "signup") {
      importLocalWrap.hidden = true;
      return;
    }

    const found = findLocalDataForImport(authUsernameInput.value);
    if (found.scoreCount === 0 && found.factCount === 0) {
      importLocalWrap.hidden = true;
      return;
    }

    const parts = [];
    if (found.scoreCount > 0) {
      parts.push(`${found.scoreCount} ${found.scoreCount === 1 ? "score" : "scores"}`);
    }
    if (found.factCount > 0) {
      parts.push(`${found.factCount} tracked ${found.factCount === 1 ? "problem" : "problems"}`);
    }

    importLocalDesc.textContent = `Found ${parts.join(" & ")} for ${found.sourceName} on this device`;
    importLocalWrap.hidden = false;
  }

  async function hydrateCloudSession(user, fallbackDisplayName = "") {
    const profile = await fetchUserProfile(user.uid);
    const displayName = sanitizePlayerName(
      (profile && profile.displayName) || user.displayName || fallbackDisplayName || "Player"
    );

    state.cloudUser = { uid: user.uid, displayName };
    state.playerName = displayName;
    saveLastPlayer(displayName);

    if (profile && profile.settings) {
      state.settings = sanitizeSettings(profile.settings);
      saveSettings(state.settings);
    }

    const pKey = normalizePlayerKey(displayName);
    if (profile && profile.problemStats && typeof profile.problemStats === "object") {
      state.problemStatsStore[pKey] = profile.problemStats;
      saveProblemStatsStore(state.problemStatsStore);
    } else if (!state.problemStatsStore[pKey]) {
      state.problemStatsStore[pKey] = {};
    }

    state.activeCountFilter = state.settings.problemCount || 10;
    await refreshCloudScores(state.activeCountFilter);
    updatePlayerBar();
    populateSetupForm(state.settings);
    showView("setup");
  }

  function showSyncNotice(message) {
    if (!message) {
      syncNoticeEl.hidden = true;
      return;
    }
    syncNoticeEl.textContent = message;
    syncNoticeEl.hidden = false;
  }

  function formatTimerClock(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  function formatDurationPrecise(ms) {
    const seconds = Math.max(0, ms / 1000);
    if (seconds < 60) {
      return `${seconds.toFixed(1)}s`;
    }
    return formatTimerClock(ms);
  }

  function formatShortDate(timestamp) {
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
      }).format(new Date(timestamp));
    } catch {
      return "";
    }
  }

  function startTimer() {
    stopTimer();
    state.quizStartTime = performance.now();
    state.elapsedMs = 0;
    quizTimerEl.textContent = "0:00";

    state.timerIntervalId = window.setInterval(() => {
      state.elapsedMs = performance.now() - state.quizStartTime;
      quizTimerEl.textContent = formatTimerClock(state.elapsedMs);
    }, 250);
  }

  function stopTimer() {
    if (state.timerIntervalId !== null) {
      window.clearInterval(state.timerIntervalId);
      state.timerIntervalId = null;
    }
    if (state.quizStartTime > 0) {
      state.elapsedMs = performance.now() - state.quizStartTime;
    }
  }

  function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function shuffle(items) {
    const arr = items.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function parseNonNegativeInt(value) {
    const trimmed = String(value).trim();
    if (!/^\d+$/.test(trimmed)) return null;
    return Number(trimmed);
  }

  function formatRange(min, max) {
    return min === max ? String(min) : `${min}\u2013${max}`;
  }

  function isTrivialProblem(a, b, operation = "multiply") {
    if (operation !== "multiply") return false;
    if (a <= 2 || b <= 2) return true;
    if (a === 10 || b === 10) return true;
    if ((a === 11 && b <= 9) || (b === 11 && a <= 9)) return true;
    return false;
  }

  function getNonTrivialRepresentatives(min, max) {
    const reps = [];
    const midLow = Math.max(min, 3);
    if (midLow <= Math.min(max, 9)) reps.push(midLow);
    if (min <= 11 && max >= 11) reps.push(11);
    const high = Math.max(min, 12);
    if (high <= max) reps.push(high);
    return reps;
  }

  function hasAnyNonTrivialPair(firstMin, firstMax, secondMin, secondMax, operation = "multiply") {
    const repsA = getNonTrivialRepresentatives(firstMin, firstMax);
    const repsB = getNonTrivialRepresentatives(secondMin, secondMax);
    for (const a of repsA) {
      for (const b of repsB) {
        if (!isTrivialProblem(a, b, operation)) return true;
      }
    }
    return false;
  }

  function readAndValidateSetup() {
    const firstMin = parseNonNegativeInt(firstMinInput.value);
    const firstMax = parseNonNegativeInt(firstMaxInput.value);
    const secondMin = parseNonNegativeInt(secondMinInput.value);
    const secondMax = parseNonNegativeInt(secondMaxInput.value);
    const problemCount = parseNonNegativeInt(problemCountInput.value);
    const omitTrivial = Boolean(omitTrivialInput.checked);
    const focusMissed = Boolean(focusMissedInput.checked);

    if (firstMin === null || firstMax === null || secondMin === null || secondMax === null) {
      return { error: "Please enter whole numbers (0 or higher) for both ranges." };
    }

    if (firstMin > 999 || firstMax > 999 || secondMin > 999 || secondMax > 999) {
      return { error: "Range numbers must be 999 or less." };
    }

    if (firstMin > firstMax) {
      return { error: "First number minimum cannot be greater than its maximum." };
    }

    if (secondMin > secondMax) {
      return { error: "Second number minimum cannot be greater than its maximum." };
    }

    if (problemCount === null || problemCount < 1 || problemCount > 200) {
      return { error: "Please choose between 1 and 200 problems." };
    }

    if (omitTrivial && !hasAnyNonTrivialPair(firstMin, firstMax, secondMin, secondMax, "multiply")) {
      return {
        error:
          "No non-trivial problems exist in that range. Widen the range or uncheck 'Omit trivial problems'.",
      };
    }

    return {
      settings: {
        operation: "multiply",
        firstMin,
        firstMax,
        secondMin,
        secondMax,
        problemCount,
        omitTrivial,
        focusMissed,
      },
    };
  }

  function updateSetupUI() {
    const countVal = parseNonNegativeInt(problemCountInput.value);
    presetButtons.forEach((btn) => {
      const btnCount = Number(btn.dataset.count);
      btn.classList.toggle("is-active", countVal === btnCount);
    });

    const firstMin = parseNonNegativeInt(firstMinInput.value);
    const firstMax = parseNonNegativeInt(firstMaxInput.value);
    const secondMin = parseNonNegativeInt(secondMinInput.value);
    const secondMax = parseNonNegativeInt(secondMaxInput.value);
    const omitTrivial = Boolean(omitTrivialInput.checked);
    const op = OPERATIONS.multiply;

    if (
      firstMin === null ||
      firstMax === null ||
      secondMin === null ||
      secondMax === null ||
      firstMin > firstMax ||
      secondMin > secondMax
    ) {
      rangePreview.textContent = "Enter a valid min and max for each number.";
      return;
    }

    if (omitTrivial && !hasAnyNonTrivialPair(firstMin, firstMax, secondMin, secondMax, op.id)) {
      rangePreview.textContent = "All problems in this range are trivial \u2014 widen range or uncheck below.";
      return;
    }

    const suffix = omitTrivial ? " \u2022 no trivial" : "";
    if (firstMin === firstMax && secondMin !== secondMax) {
      rangePreview.textContent = `Drilling ${firstMin}s table: ${firstMin} ${op.symbol} (${secondMin} to ${secondMax})${suffix}`;
    } else if (secondMin === secondMax && firstMin !== firstMax) {
      rangePreview.textContent = `Drilling ${secondMin}s table: (${firstMin} to ${firstMax}) ${op.symbol} ${secondMin}${suffix}`;
    } else if (firstMin === firstMax && secondMin === secondMax) {
      rangePreview.textContent = `Fixed problem: ${firstMin} ${op.symbol} ${secondMin}${suffix}`;
    } else {
      rangePreview.textContent = `Problems: (${firstMin} to ${firstMax}) ${op.symbol} (${secondMin} to ${secondMax})${suffix}`;
    }
  }

  function populateSetupForm(settings) {
    firstMinInput.value = settings.firstMin;
    firstMaxInput.value = settings.firstMax;
    secondMinInput.value = settings.secondMin;
    secondMaxInput.value = settings.secondMax;
    problemCountInput.value = settings.problemCount;
    omitTrivialInput.checked = Boolean(settings.omitTrivial);
    focusMissedInput.checked =
      typeof settings.focusMissed === "boolean" ? settings.focusMissed : true;
    updateSetupUI();
  }

  function updatePlayerBar() {
    activePlayerNameEl.textContent = state.playerName;
    playerAvatarEl.textContent = (state.playerName.charAt(0) || "?").toUpperCase();

    if (state.cloudUser) {
      syncStatusPillEl.textContent = "Cloud";
      syncStatusPillEl.className = "sync-pill is-cloud";
      switchPlayerBtn.textContent = "Sign Out";
    } else {
      syncStatusPillEl.textContent = "Local";
      syncStatusPillEl.className = "sync-pill is-local";
      switchPlayerBtn.textContent = "Sign In";
    }
  }

  function renderRecentPlayers() {
    const players = state.scoreStore.players;
    recentPlayersList.textContent = "";

    if (players.length === 0) {
      recentPlayersWrap.hidden = true;
      return;
    }

    recentPlayersWrap.hidden = false;
    const fragment = document.createDocumentFragment();
    players.forEach((name) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "player-chip";
      btn.textContent = name;
      btn.addEventListener("click", () => {
        enterOfflinePlayer(name);
      });
      fragment.append(btn);
    });
    recentPlayersList.append(fragment);
  }

  function enterOfflinePlayer(name) {
    state.cloudUser = null;
    state.playerName = sanitizePlayerName(name) || "Player";
    rememberLocalPlayer(state.playerName);
    updatePlayerBar();
    populateSetupForm(state.settings);
    showSyncNotice("Playing offline \u2014 scores are saved on this device only.");
    showView("setup");
  }

  function showView(viewName) {
    if (viewName !== "setup") {
      closeRenamePanel();
    }
    loadingView.hidden = viewName !== "loading";
    authView.hidden = viewName !== "auth";
    setupView.hidden = viewName !== "setup";
    quizView.hidden = viewName !== "quiz";
    resultsView.hidden = viewName !== "results";
    scoresView.hidden = viewName !== "scores";
  }

  function openRenamePanel() {
    renameErrorEl.hidden = true;
    renameInput.value = state.playerName;
    renameHelperEl.textContent = state.cloudUser
      ? "Updates your login username, profile, and leaderboard name."
      : "Updates your local player name and scores on this device.";
    renameForm.hidden = false;
    renameInput.focus();
    renameInput.select();
  }

  function closeRenamePanel() {
    renameForm.hidden = true;
    renameErrorEl.hidden = true;
    renameSaveBtn.disabled = false;
    renameCancelBtn.disabled = false;
    renameSaveBtn.textContent = "Save";
  }

  function renameLocalPlayerData(oldName, newName) {
    const oldKey = normalizePlayerKey(oldName);
    const newKey = normalizePlayerKey(newName);

    const others = state.scoreStore.players.filter(
      (p) => normalizePlayerKey(p) !== oldKey && normalizePlayerKey(p) !== newKey
    );
    state.scoreStore.players = [newName, ...others].slice(0, 12);

    state.scoreStore.entries = state.scoreStore.entries.map((entry) =>
      normalizePlayerKey(entry.player) === oldKey ? { ...entry, player: newName } : entry
    );
    saveScoreStore(state.scoreStore);

    if (oldKey !== newKey && state.problemStatsStore[oldKey]) {
      state.problemStatsStore[newKey] = {
        ...(state.problemStatsStore[newKey] || {}),
        ...state.problemStatsStore[oldKey],
      };
      delete state.problemStatsStore[oldKey];
      saveProblemStatsStore(state.problemStatsStore);
    }

    saveLastPlayer(newName);
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    const isSignIn = mode === "signin";

    tabSignInBtn.classList.toggle("is-active", isSignIn);
    tabSignInBtn.setAttribute("aria-selected", String(isSignIn));
    tabCreateAccountBtn.classList.toggle("is-active", !isSignIn);
    tabCreateAccountBtn.setAttribute("aria-selected", String(!isSignIn));

    authHelperEl.textContent = isSignIn
      ? "Sign in to sync your scores and tough spots across devices and join the shared leaderboard."
      : "Pick a username and password to sync across devices and join the shared leaderboard.";

    authPasswordInput.setAttribute(
      "autocomplete",
      isSignIn ? "current-password" : "new-password"
    );
    authSubmitBtn.textContent = isSignIn ? "Sign In" : "Create Account";
    authError.hidden = true;
    updateImportBanner();
  }

  function setAuthBusy(isBusy, label = "") {
    authSubmitBtn.disabled = isBusy;
    offlineModeBtn.disabled = isBusy;
    if (isBusy && label) {
      authSubmitBtn.textContent = label;
    } else if (!isBusy) {
      authSubmitBtn.textContent = state.authMode === "signin" ? "Sign In" : "Create Account";
    }
  }

  function openAuthView(defaultMode = "signin") {
    stopTimer();
    authError.hidden = true;
    authPasswordInput.value = "";
    if (!authUsernameInput.value) {
      authUsernameInput.value = loadLastPlayer();
    }
    setAuthMode(defaultMode);
    renderRecentPlayers();

    if (!state.cloudAvailable) {
      authError.textContent = "Cloud server unavailable right now. You can still play offline below.";
      authError.hidden = false;
    }

    showView("auth");
    authUsernameInput.focus();
  }

  function pickWeightedIndex(cumWeights) {
    const total = cumWeights[cumWeights.length - 1];
    const target = Math.random() * total;
    let lo = 0;
    let hi = cumWeights.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (target < cumWeights[mid]) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    return lo;
  }

  function generateProblems(settings) {
    const op = OPERATIONS[settings.operation] || OPERATIONS.multiply;
    const firstCount = settings.firstMax - settings.firstMin + 1;
    const secondCount = settings.secondMax - settings.secondMin + 1;
    const totalGrid = firstCount * secondCount;
    const problems = [];

    if (totalGrid <= 25000) {
      const eligible = [];
      const cumWeights = [];
      let runningTotal = 0;

      for (let a = settings.firstMin; a <= settings.firstMax; a += 1) {
        for (let b = settings.secondMin; b <= settings.secondMax; b += 1) {
          if (settings.omitTrivial && isTrivialProblem(a, b, op.id)) continue;
          let weight = 1;
          if (settings.focusMissed && state.playerName) {
            const stats = getPlayerFactStats(state.playerName, op.id, a, b);
            if (stats.isToughSpot) {
              weight = 1 + stats.missRate * MISS_WEIGHT_BOOST;
            } else if (stats.needsRecheck) {
              weight = SILENT_RECHECK_WEIGHT;
            }
          }
          runningTotal += weight;
          eligible.push([a, b]);
          cumWeights.push(runningTotal);
        }
      }

      for (let i = 0; i < settings.problemCount; i += 1) {
        let pick = eligible[pickWeightedIndex(cumWeights)];
        if (eligible.length > 1 && i > 0) {
          const prev = problems[i - 1];
          let attempts = 0;
          while (pick[0] === prev.a && pick[1] === prev.b && attempts < 10) {
            pick = eligible[pickWeightedIndex(cumWeights)];
            attempts += 1;
          }
        }
        const [a, b] = pick;
        problems.push({
          a,
          b,
          operation: op.id,
          symbol: op.symbol,
          ariaLabel: op.ariaLabel,
          answer: op.compute(a, b),
          userAnswer: null,
          isCorrect: false,
        });
      }
      return problems;
    }

    // Large ranges (>25,000 combinations): sample randomly with an optional missed-fact boost pool
    const missedPool = [];
    const missedCumWeights = [];
    let missedWeightSum = 0;

    if (settings.focusMissed && state.playerName) {
      getPlayerToughSpots(state.playerName)
        .filter((spot) => spot.operation === op.id)
        .forEach((spot) => {
          const orientations = [];
          if (
            spot.a >= settings.firstMin &&
            spot.a <= settings.firstMax &&
            spot.b >= settings.secondMin &&
            spot.b <= settings.secondMax
          ) {
            orientations.push([spot.a, spot.b]);
          }
          if (
            op.commutative &&
            spot.a !== spot.b &&
            spot.b >= settings.firstMin &&
            spot.b <= settings.firstMax &&
            spot.a >= settings.secondMin &&
            spot.a <= settings.secondMax
          ) {
            orientations.push([spot.b, spot.a]);
          }
          orientations.forEach(([a, b]) => {
            if (settings.omitTrivial && isTrivialProblem(a, b, op.id)) return;
            missedWeightSum += spot.missRate * MISS_WEIGHT_BOOST;
            missedPool.push([a, b]);
            missedCumWeights.push(missedWeightSum);
          });
        });
    }

    const boostChance =
      missedPool.length > 0 ? Math.min(0.45, missedWeightSum / (missedWeightSum + 20)) : 0;

    for (let i = 0; i < settings.problemCount; i += 1) {
      const prev = i > 0 ? problems[i - 1] : null;
      let a;
      let b;

      if (boostChance > 0 && Math.random() < boostChance) {
        let pick = missedPool[pickWeightedIndex(missedCumWeights)];
        if (missedPool.length > 1 && prev) {
          let tries = 0;
          while (pick[0] === prev.a && pick[1] === prev.b && tries < 8) {
            pick = missedPool[pickWeightedIndex(missedCumWeights)];
            tries += 1;
          }
        }
        [a, b] = pick;
      } else {
        a = randomInt(settings.firstMin, settings.firstMax);
        b = randomInt(settings.secondMin, settings.secondMax);
        let attempts = 0;

        while (
          ((settings.omitTrivial && isTrivialProblem(a, b, op.id)) ||
            (prev && a === prev.a && b === prev.b)) &&
          attempts < 200
        ) {
          a = randomInt(settings.firstMin, settings.firstMax);
          b = randomInt(settings.secondMin, settings.secondMax);
          attempts += 1;
        }
      }

      problems.push({
        a,
        b,
        operation: op.id,
        symbol: op.symbol,
        ariaLabel: op.ariaLabel,
        answer: op.compute(a, b),
        userAnswer: null,
        isCorrect: false,
      });
    }

    return problems;
  }

  function startQuiz(settings, customProblems = null, customLabel = "") {
    state.settings = { ...settings };
    state.isRetryMode = Array.isArray(customProblems);
    state.customQuizLabel = customLabel;
    state.problems = customProblems ? customProblems : generateProblems(settings);
    state.currentIndex = 0;

    showView("quiz");
    startTimer();
    renderCurrentProblem();
  }

  function renderCurrentProblem() {
    const total = state.problems.length;
    const idx = state.currentIndex;
    const problem = state.problems[idx];
    const isLast = idx === total - 1;

    progressText.textContent = `Problem ${idx + 1} of ${total}`;
    progressFill.style.width = `${(idx / total) * 100}%`;

    const priorStats = getPlayerFactStats(state.playerName, problem.operation, problem.a, problem.b);
    if (priorStats.isToughSpot) {
      problemMissBadgeEl.textContent = `Missed ${priorStats.missPercent}% (${priorStats.wrong}/${priorStats.attempts})`;
      problemMissBadgeEl.classList.toggle("is-high-miss", priorStats.missPercent >= 50);
      problemMissBadgeEl.classList.toggle("is-mild-miss", priorStats.missPercent < 50);
      problemMissBadgeEl.hidden = false;
    } else {
      problemMissBadgeEl.hidden = true;
    }

    operandAEl.textContent = problem.a;
    operatorSymbolEl.textContent = problem.symbol;
    operatorSymbolEl.setAttribute("aria-label", problem.ariaLabel);
    operandBEl.textContent = problem.b;

    answerInput.value = "";
    answerInput.setAttribute("enterkeyhint", isLast ? "done" : "next");
    answerHint.hidden = true;
    answerInput.classList.remove("is-shaking");
    submitAnswerBtn.textContent = isLast ? "Finish Quiz" : "Next Problem";

    answerInput.focus();
  }

  function triggerAnswerHint(message) {
    answerHint.textContent = message;
    answerHint.hidden = false;
    answerInput.classList.remove("is-shaking");
    void answerInput.offsetWidth;
    answerInput.classList.add("is-shaking");
    answerInput.focus();
  }

  function handleAnswerSubmit(event) {
    event.preventDefault();

    const raw = answerInput.value.trim();
    if (!/^-?\d+$/.test(raw)) {
      triggerAnswerHint("Enter a number to continue.");
      return;
    }

    const problem = state.problems[state.currentIndex];
    const priorStats = getPlayerFactStats(state.playerName, problem.operation, problem.a, problem.b);
    const userVal = Number(raw);
    problem.userAnswer = userVal;
    problem.isCorrect = userVal === problem.answer;
    problem.wasToughBefore = priorStats.isToughSpot;
    recordProblemOutcome(state.playerName, problem);
    const updatedStats = getPlayerFactStats(state.playerName, problem.operation, problem.a, problem.b);
    problem.graduatedToughSpot =
      problem.wasToughBefore && problem.isCorrect && !updatedStats.isToughSpot;

    state.currentIndex += 1;

    if (state.currentIndex < state.problems.length) {
      renderCurrentProblem();
    } else {
      stopTimer();
      progressFill.style.width = "100%";
      showResults();
    }
  }

  function getScoreMessage(percent) {
    if (percent === 100) return "Perfect score!";
    if (percent >= 90) return "Outstanding work!";
    if (percent >= 75) return "Great job!";
    if (percent >= 50) return "Good effort \u2014 keep practicing!";
    return "Nice warmup \u2014 try reviewing the missed ones!";
  }

  function showResults() {
    const total = state.problems.length;
    const missed = state.problems.filter((p) => !p.isCorrect);
    const correctCount = total - missed.length;
    const percent = Math.round((correctCount / total) * 100);
    const op = OPERATIONS[state.settings.operation] || OPERATIONS.multiply;
    const baseRangeLabel = `${formatRange(state.settings.firstMin, state.settings.firstMax)} ${op.symbol} ${formatRange(
      state.settings.secondMin,
      state.settings.secondMax
    )}`;
    const rangeLabel = state.settings.omitTrivial
      ? `${baseRangeLabel} (no trivial)`
      : baseRangeLabel;

    const weightedScore = calculateWeightedScore(
      correctCount,
      total,
      state.elapsedMs,
      Boolean(state.settings.omitTrivial)
    );
    const avgSeconds = state.elapsedMs / 1000 / total;
    const scorePayload = !state.isRetryMode
      ? {
          score: weightedScore,
          correct: correctCount,
          total,
          percent,
          elapsedMs: state.elapsedMs,
          rangeLabel,
        }
      : null;

    // Always record locally as backup; if signed into cloud, also push to Firestore
    let localResult = null;
    if (scorePayload) {
      localResult = recordLocalScore(scorePayload);
    }

    scorePointsEl.textContent = weightedScore.toLocaleString();
    scoreMessageEl.textContent = getScoreMessage(percent);

    if (!state.cloudUser && localResult && localResult.badgeText) {
      recordBadgeEl.textContent = localResult.badgeText;
      recordBadgeEl.hidden = false;
    } else {
      recordBadgeEl.hidden = true;
    }

    const modeBoxTitle = `${total}-Prob Rank`;
    if (state.isRetryMode) {
      const modeLabel = state.customQuizLabel || "Retry Missed";
      resultsSummaryEl.textContent = `${state.playerName} \u2022 ${modeLabel} (unranked)`;
      updateRankStat("Unranked", false, "Leaderboard");
    } else {
      const bonusNote = state.settings.omitTrivial ? " \u2022 +25% bonus" : "";
      resultsSummaryEl.textContent = `${state.playerName} \u2022 ${op.label} (${rangeLabel}${bonusNote})`;
      if (state.cloudUser) {
        updateRankStat("Checking\u2026", false, modeBoxTitle);
      } else if (localResult && localResult.placement) {
        updateRankStat(
          formatRankLabel(localResult.placement.rank, localResult.placement.total),
          localResult.placement.rank <= 3,
          modeBoxTitle
        );
      } else {
        updateRankStat("\u2014", false, modeBoxTitle);
      }
    }

    statAccuracyEl.textContent = `${correctCount}/${total} (${percent}%)`;
    statTimeEl.textContent = formatDurationPrecise(state.elapsedMs);
    statPaceEl.textContent = `${avgSeconds.toFixed(1)}s / prob`;

    missedBadge.textContent = String(missed.length);
    allBadge.textContent = String(total);
    retryMissedBtn.hidden = missed.length === 0;

    state.activeReviewTab = "missed";
    renderReviewList();
    showView("results");

    if (state.cloudUser) {
      syncCloudAfterQuiz(scorePayload).then((cloudResult) => {
        if (!scorePayload) return;
        if (cloudResult && cloudResult.badgeText) {
          recordBadgeEl.textContent = cloudResult.badgeText;
          recordBadgeEl.hidden = false;
        }
        if (cloudResult && cloudResult.placement) {
          updateRankStat(
            formatRankLabel(cloudResult.placement.rank, cloudResult.placement.total),
            cloudResult.placement.rank <= 3,
            modeBoxTitle
          );
        } else if (localResult && localResult.placement) {
          updateRankStat(
            `Local ${formatRankLabel(localResult.placement.rank, localResult.placement.total)}`,
            false,
            modeBoxTitle
          );
        } else {
          updateRankStat("Offline", false, modeBoxTitle);
        }
      });
    }
  }

  function renderReviewList() {
    const showMissedOnly = state.activeReviewTab === "missed";

    tabMissedBtn.classList.toggle("is-active", showMissedOnly);
    tabMissedBtn.setAttribute("aria-selected", String(showMissedOnly));
    tabAllBtn.classList.toggle("is-active", !showMissedOnly);
    tabAllBtn.setAttribute("aria-selected", String(!showMissedOnly));

    const items = state.problems
      .map((problem, index) => ({ problem, number: index + 1 }))
      .filter(({ problem }) => (showMissedOnly ? !problem.isCorrect : true));

    reviewList.textContent = "";

    if (items.length === 0) {
      reviewEmpty.hidden = false;
      return;
    }

    reviewEmpty.hidden = true;
    const fragment = document.createDocumentFragment();

    items.forEach(({ problem, number }) => {
      const li = document.createElement("li");
      li.className = `review-item ${problem.isCorrect ? "is-correct" : "is-wrong"}`;

      const left = document.createElement("div");
      left.className = "review-left";

      const numSpan = document.createElement("span");
      numSpan.className = "review-num";
      numSpan.textContent = `#${number}`;

      const eqSpan = document.createElement("span");
      eqSpan.className = "review-eq";
      eqSpan.textContent = `${problem.a} ${problem.symbol} ${problem.b}`;

      left.append(numSpan, eqSpan);

      const right = document.createElement("div");
      right.className = "review-right";

      if (problem.isCorrect) {
        const okSpan = document.createElement("span");
        okSpan.className = "correct-ans-badge";
        okSpan.textContent = `\u2713 ${problem.answer}`;
        right.append(okSpan);
      } else {
        const wrongSpan = document.createElement("span");
        wrongSpan.className = "user-wrong-ans";
        wrongSpan.textContent = `Your answer: ${problem.userAnswer}`;

        const correctSpan = document.createElement("span");
        correctSpan.className = "correct-ans-badge";
        correctSpan.textContent = `Correct: ${problem.answer}`;

        right.append(wrongSpan, correctSpan);
      }

      const histStats = getPlayerFactStats(state.playerName, problem.operation, problem.a, problem.b);
      if (problem.graduatedToughSpot) {
        const gradSpan = document.createElement("span");
        gradSpan.className = "review-graduated-tag";
        gradSpan.textContent = `\u2605 Mastered (${TOUGH_SPOT_GRADUATE_STREAK} in a row!)`;
        right.append(gradSpan);
      } else if (histStats.isToughSpot) {
        const histSpan = document.createElement("span");
        histSpan.className = `review-history-tag${histStats.missPercent >= 50 ? " is-high-miss" : ""}`;
        histSpan.textContent = `Tough spot \u2022 ${histStats.missPercent}% missed (${histStats.streak}/${TOUGH_SPOT_GRADUATE_STREAK} streak)`;
        right.append(histSpan);
      }

      li.append(left, right);
      fragment.append(li);
    });

    reviewList.append(fragment);
  }

  function selectCountFilter(filterValue) {
    state.activeCountFilter = filterValue;
    renderScoresView();

    if (state.cloudUser && state.activeScoresTab !== "tough-spots") {
      refreshCloudScores(filterValue).then(() => {
        if (!scoresView.hidden && state.activeCountFilter === filterValue) {
          renderScoresView();
        }
      });
    }
  }

  function renderCountFilterPills() {
    const counts = [...STANDARD_PROBLEM_COUNTS];
    if (
      typeof state.activeCountFilter === "number" &&
      !counts.includes(state.activeCountFilter)
    ) {
      counts.push(state.activeCountFilter);
      counts.sort((a, b) => a - b);
    }

    scoresCountFiltersEl.textContent = "";
    const fragment = document.createDocumentFragment();

    counts.forEach((count) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `filter-pill${state.activeCountFilter === count ? " is-active" : ""}`;
      btn.textContent = String(count);
      btn.addEventListener("click", () => selectCountFilter(count));
      fragment.append(btn);
    });

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = `filter-pill${state.activeCountFilter === "all" ? " is-active" : ""}`;
    allBtn.textContent = "All";
    allBtn.addEventListener("click", () => selectCountFilter("all"));
    fragment.append(allBtn);

    scoresCountFiltersEl.append(fragment);
  }

  function openScoresView(fromView, defaultTab = "my-top", defaultCountFilter = null) {
    state.previousView = fromView;
    state.activeScoresTab = defaultTab;
    if (defaultCountFilter !== null) {
      state.activeCountFilter = defaultCountFilter;
    } else if (fromView === "results" && !state.isRetryMode && state.problems.length > 0) {
      state.activeCountFilter = state.problems.length;
    } else {
      state.activeCountFilter = state.settings.problemCount || 10;
    }

    renderScoresView();
    showView("scores");

    if (state.cloudUser) {
      refreshCloudScores(state.activeCountFilter).then(() => {
        if (!scoresView.hidden) {
          renderScoresView();
        }
      });
    }
  }

  function renderScoresView() {
    const showMyTop = state.activeScoresTab === "my-top";
    const showLeaderboard = state.activeScoresTab === "leaderboard";
    const showToughSpots = state.activeScoresTab === "tough-spots";

    tabMyTopBtn.classList.toggle("is-active", showMyTop);
    tabMyTopBtn.setAttribute("aria-selected", String(showMyTop));
    tabLeaderboardBtn.classList.toggle("is-active", showLeaderboard);
    tabLeaderboardBtn.setAttribute("aria-selected", String(showLeaderboard));
    tabToughSpotsBtn.classList.toggle("is-active", showToughSpots);
    tabToughSpotsBtn.setAttribute("aria-selected", String(showToughSpots));

    scoresFilterWrapEl.hidden = showToughSpots;
    if (!showToughSpots) {
      renderCountFilterPills();
    }

    scoresListEl.textContent = "";
    drillToughBtn.hidden = true;

    if (showToughSpots) {
      const spots = getPlayerToughSpots(state.playerName);
      scoresSubtitleEl.textContent = `${state.playerName}\u2019s Most Missed Problems`;
      scoresFooterNoteEl.textContent =
        `Facts enter Tough Spots after ${TOUGH_SPOT_MIN_MISSES} misses in ${STATS_WINDOW_SIZE} tries and graduate after ${TOUGH_SPOT_GRADUATE_STREAK} right in a row!`;

      if (spots.length === 0) {
        scoresEmptyEl.textContent = `No tough spots for ${state.playerName} yet \u2014 facts missed twice in ${STATS_WINDOW_SIZE} tries appear here!`;
        scoresEmptyEl.hidden = false;
        return;
      }

      scoresEmptyEl.hidden = true;
      drillToughBtn.hidden = false;
      const fragment = document.createDocumentFragment();

      spots.forEach((spot, index) => {
        const rank = index + 1;
        const li = document.createElement("li");
        li.className = "score-row";

        const left = document.createElement("div");
        left.className = "score-row-left";

        const rankSpan = document.createElement("span");
        rankSpan.className = "rank-badge";
        rankSpan.textContent = `#${rank}`;

        const info = document.createElement("div");
        info.className = "score-row-info";

        const title = document.createElement("span");
        title.className = "score-row-name";
        title.textContent = `${spot.a} ${spot.symbol} ${spot.b} = ${spot.answer}`;

        const meta = document.createElement("span");
        meta.className = "score-row-meta";
        meta.textContent = `Missed ${spot.wrong} of last ${spot.attempts} \u2022 ${spot.streak}/${TOUGH_SPOT_GRADUATE_STREAK} streak`;

        info.append(title, meta);
        left.append(rankSpan, info);

        const right = document.createElement("div");
        right.className = "score-row-right";

        const pctPill = document.createElement("span");
        pctPill.className = `tough-pct ${spot.missPercent >= 50 ? "is-high-miss" : "is-mild-miss"}`;
        pctPill.textContent = `${spot.missPercent}% missed`;

        right.append(pctPill);
        li.append(left, right);
        fragment.append(li);
      });

      scoresListEl.append(fragment);
      return;
    }

    const filter = state.activeCountFilter;
    const modeLabel = filter === "all" ? "All Modes" : `${filter}-Problem Mode`;

    scoresFooterNoteEl.textContent = state.cloudUser
      ? "Synced across devices \u2022 Weights accuracy, speed, problem count, and +25% for Omit Trivial."
      : "Local scores \u2022 Weights accuracy, speed, problem count, and +25% for Omit Trivial.";

    const entries = showMyTop
      ? getPlayerTopScores(state.playerName, PERSONAL_TOP_LIMIT, filter)
      : getLeaderboard(LEADERBOARD_LIMIT, filter);

    scoresSubtitleEl.textContent = showMyTop
      ? `${state.playerName}\u2019s Top ${PERSONAL_TOP_LIMIT} \u2022 ${modeLabel}`
      : state.cloudUser
      ? `Shared Leaderboard \u2022 ${modeLabel}`
      : `Local Leaderboard \u2022 ${modeLabel}`;

    if (entries.length === 0) {
      scoresEmptyEl.textContent = showMyTop
        ? `No ${filter === "all" ? "" : `${filter}-problem `}scores for ${state.playerName} yet \u2014 finish a quiz to set your top 3!`
        : `No ${filter === "all" ? "" : `${filter}-problem `}scores on the leaderboard yet \u2014 finish a quiz to claim #1!`;
      scoresEmptyEl.hidden = false;
      return;
    }

    scoresEmptyEl.hidden = true;
    const currentKey = normalizePlayerKey(state.playerName);
    const currentUid = state.cloudUser ? state.cloudUser.uid : null;
    const fragment = document.createDocumentFragment();

    entries.forEach((entry, index) => {
      const rank = index + 1;
      const isCurrent = currentUid
        ? entry.uid === currentUid
        : normalizePlayerKey(entry.player) === currentKey;

      const li = document.createElement("li");
      li.className = `score-row${!showMyTop && isCurrent ? " is-current-player" : ""}`;

      const left = document.createElement("div");
      left.className = "score-row-left";

      const rankSpan = document.createElement("span");
      rankSpan.className = `rank-badge${rank <= 3 ? ` rank-${rank}` : ""}`;
      rankSpan.textContent = `#${rank}`;

      const info = document.createElement("div");
      info.className = "score-row-info";

      const title = document.createElement("span");
      title.className = "score-row-name";
      title.textContent = showMyTop ? `${entry.rangeLabel} (${entry.total} probs)` : entry.player;

      const meta = document.createElement("span");
      meta.className = "score-row-meta";
      meta.textContent = showMyTop
        ? `${entry.correct}/${entry.total} (${entry.percent}%) \u2022 ${formatDurationPrecise(entry.elapsedMs)}`
        : `${entry.correct}/${entry.total} (${entry.percent}%) \u2022 ${formatDurationPrecise(
            entry.elapsedMs
          )} \u2022 ${entry.rangeLabel}`;

      info.append(title, meta);
      left.append(rankSpan, info);

      const right = document.createElement("div");
      right.className = "score-row-right";

      const pts = document.createElement("span");
      pts.className = "score-row-pts";
      pts.textContent = `${entry.score.toLocaleString()} pts`;

      const dateSpan = document.createElement("span");
      dateSpan.className = "score-row-date";
      dateSpan.textContent = formatShortDate(entry.createdAt);

      right.append(pts, dateSpan);
      li.append(left, right);
      fragment.append(li);
    });

    scoresListEl.append(fragment);
  }

  // Event listeners — Auth
  tabSignInBtn.addEventListener("click", () => setAuthMode("signin"));
  tabCreateAccountBtn.addEventListener("click", () => setAuthMode("signup"));

  authUsernameInput.addEventListener("input", () => {
    authError.hidden = true;
    updateImportBanner();
  });

  authPasswordInput.addEventListener("input", () => {
    authError.hidden = true;
  });

  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!state.cloudAvailable || !isCloudReady()) {
      authError.textContent = "Cannot reach the server right now. Use Play Offline below.";
      authError.hidden = false;
      return;
    }

    const nameCheck = validateUsername(authUsernameInput.value);
    if (nameCheck.error) {
      authError.textContent = nameCheck.error;
      authError.hidden = false;
      authUsernameInput.focus();
      return;
    }

    const password = authPasswordInput.value;
    if (!password || password.length < 6) {
      authError.textContent = "Password must be at least 6 characters.";
      authError.hidden = false;
      authPasswordInput.focus();
      return;
    }

    authError.hidden = true;

    if (state.authMode === "signin") {
      setAuthBusy(true, "Signing in\u2026");
      try {
        const user = await signInWithUsername(nameCheck.displayName, password);
        showSyncNotice("");
        await hydrateCloudSession(user, nameCheck.displayName);
      } catch (err) {
        authError.textContent = formatAuthError(err);
        authError.hidden = false;
      } finally {
        setAuthBusy(false);
      }
      return;
    }

    // Create Account flow + optional automatic import of existing local data
    setAuthBusy(true, "Creating account\u2026");
    state.isCreatingAccount = true;
    try {
      const user = await createAccountWithUsername(nameCheck.displayName, password);
      const shouldImport = !importLocalWrap.hidden && importLocalCheckbox.checked;
      const localData = shouldImport
        ? findLocalDataForImport(nameCheck.displayName)
        : { scores: [], problemStats: {}, scoreCount: 0, factCount: 0 };

      const pKey = normalizePlayerKey(nameCheck.displayName);
      const initialStats =
        localData.factCount > 0 ? { ...localData.problemStats } : {};

      state.problemStatsStore[pKey] = initialStats;
      saveProblemStatsStore(state.problemStatsStore);

      await saveUserProfile(user.uid, {
        displayName: nameCheck.displayName,
        usernameKey: nameCheck.slug,
        settings: state.settings,
        problemStats: initialStats,
      });

      let importedScoresCount = 0;
      if (localData.scoreCount > 0) {
        const toUpload = localData.scores.slice(0, 10);
        for (const entry of toUpload) {
          try {
            await addCloudScore(user.uid, {
              ...entry,
              player: nameCheck.displayName,
            });
            importedScoresCount += 1;
          } catch {
            // Skip any malformed legacy entry
          }
        }
      }

      await hydrateCloudSession(user, nameCheck.displayName);

      if (importedScoresCount > 0 || localData.factCount > 0) {
        const parts = [];
        if (importedScoresCount > 0) {
          parts.push(`${importedScoresCount} ${importedScoresCount === 1 ? "score" : "scores"}`);
        }
        if (localData.factCount > 0) {
          parts.push(
            `${localData.factCount} tracked ${localData.factCount === 1 ? "problem" : "problems"}`
          );
        }
        showSyncNotice(`Account created! Imported ${parts.join(" & ")} from this device.`);
      } else {
        showSyncNotice(`Welcome, ${nameCheck.displayName}! Cloud sync is active.`);
      }
    } catch (err) {
      authError.textContent = formatAuthError(err);
      authError.hidden = false;
    } finally {
      state.isCreatingAccount = false;
      setAuthBusy(false);
    }
  });

  offlineModeBtn.addEventListener("click", () => {
    const typed = sanitizePlayerName(authUsernameInput.value);
    const chosen = typed || loadLastPlayer() || "Player";
    enterOfflinePlayer(chosen);
  });

  renamePlayerBtn.addEventListener("click", () => {
    if (renameForm.hidden) {
      openRenamePanel();
    } else {
      closeRenamePanel();
    }
  });

  renameCancelBtn.addEventListener("click", () => {
    closeRenamePanel();
  });

  renameInput.addEventListener("input", () => {
    if (!renameErrorEl.hidden) renameErrorEl.hidden = true;
  });

  renameForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const check = validateUsername(renameInput.value);
    if (check.error) {
      renameErrorEl.textContent = check.error;
      renameErrorEl.hidden = false;
      renameInput.focus();
      return;
    }

    const oldName = state.playerName;
    const newName = check.displayName;
    if (newName === oldName) {
      closeRenamePanel();
      return;
    }

    if (!state.cloudUser) {
      renameLocalPlayerData(oldName, newName);
      state.playerName = newName;
      updatePlayerBar();
      closeRenamePanel();
      showSyncNotice(`Local player renamed to ${newName}.`);
      return;
    }

    if (!isCloudReady()) {
      renameErrorEl.textContent = "Cannot rename while offline. Please reconnect and try again.";
      renameErrorEl.hidden = false;
      return;
    }

    renameErrorEl.hidden = true;
    renameSaveBtn.disabled = true;
    renameCancelBtn.disabled = true;
    renameSaveBtn.textContent = "Saving\u2026";

    try {
      await renameCloudUsername(state.cloudUser.uid, oldName, newName);
      state.cloudUser.displayName = newName;
      state.cloudLeaderboardsByKey = {};
      renameLocalPlayerData(oldName, newName);
      state.playerName = newName;
      await refreshCloudScores(state.settings.problemCount || 10);
      updatePlayerBar();
      closeRenamePanel();
      showSyncNotice(`Username updated to ${newName}! Use this username next time you sign in.`);
    } catch (err) {
      renameErrorEl.textContent = formatAuthError(err);
      renameErrorEl.hidden = false;
      renameSaveBtn.disabled = false;
      renameCancelBtn.disabled = false;
      renameSaveBtn.textContent = "Save";
    }
  });

  switchPlayerBtn.addEventListener("click", async () => {
    if (state.cloudUser) {
      try {
        await signOutCloud();
      } catch {
        // Ignore sign-out errors
      }
      state.cloudUser = null;
      state.cloudLeaderboardsByKey = {};
      state.cloudPersonalScores = [];
    }
    showSyncNotice("");
    openAuthView("signin");
  });

  openLeaderboardBtn.addEventListener("click", () => {
    const countVal = parseNonNegativeInt(problemCountInput.value) || state.settings.problemCount || 10;
    openScoresView("setup", "my-top", countVal);
  });

  // Event listeners — Setup
  [firstMinInput, firstMaxInput, secondMinInput, secondMaxInput, problemCountInput].forEach(
    (input) => {
      input.addEventListener("input", () => {
        setupError.hidden = true;
        updateSetupUI();
      });
    }
  );

  omitTrivialInput.addEventListener("change", () => {
    setupError.hidden = true;
    updateSetupUI();
  });

  focusMissedInput.addEventListener("change", () => {
    setupError.hidden = true;
  });

  presetButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      problemCountInput.value = btn.dataset.count;
      setupError.hidden = true;
      updateSetupUI();
    });
  });

  setupForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const result = readAndValidateSetup();
    if (result.error) {
      setupError.textContent = result.error;
      setupError.hidden = false;
      return;
    }

    setupError.hidden = true;
    saveSettings(result.settings);
    if (state.cloudUser && isCloudReady()) {
      saveUserProfile(state.cloudUser.uid, { settings: result.settings }).catch(() => {});
    }
    startQuiz(result.settings);
  });

  // Event listeners — Quiz
  answerForm.addEventListener("submit", handleAnswerSubmit);

  answerInput.addEventListener("input", () => {
    if (!answerHint.hidden) {
      answerHint.hidden = true;
      answerInput.classList.remove("is-shaking");
    }
  });

  quitBtn.addEventListener("click", () => {
    stopTimer();
    showView("setup");
    updateSetupUI();
  });

  // Event listeners — Results & Review
  tabMissedBtn.addEventListener("click", () => {
    state.activeReviewTab = "missed";
    renderReviewList();
  });

  tabAllBtn.addEventListener("click", () => {
    state.activeReviewTab = "all";
    renderReviewList();
  });

  playAgainBtn.addEventListener("click", () => {
    startQuiz(state.settings);
  });

  retryMissedBtn.addEventListener("click", () => {
    const missedProblems = shuffle(
      state.problems
        .filter((p) => !p.isCorrect)
        .map((p) => ({
          ...p,
          userAnswer: null,
          isCorrect: false,
        }))
    );

    if (missedProblems.length > 0) {
      startQuiz(state.settings, missedProblems, "Retry Missed");
    }
  });

  resultsLeaderboardBtn.addEventListener("click", () => {
    openScoresView("results", "leaderboard");
  });

  changeSettingsBtn.addEventListener("click", () => {
    populateSetupForm(state.settings);
    showView("setup");
  });

  // Event listeners — Scores & Leaderboard
  scoresBackBtn.addEventListener("click", () => {
    showView(state.previousView || "setup");
  });

  tabMyTopBtn.addEventListener("click", () => {
    state.activeScoresTab = "my-top";
    renderScoresView();
  });

  tabLeaderboardBtn.addEventListener("click", () => {
    state.activeScoresTab = "leaderboard";
    renderScoresView();
  });

  tabToughSpotsBtn.addEventListener("click", () => {
    state.activeScoresTab = "tough-spots";
    renderScoresView();
  });

  drillToughBtn.addEventListener("click", () => {
    const spots = getPlayerToughSpots(state.playerName).slice(0, 10);
    if (spots.length === 0) return;

    const drillProblems = shuffle(spots).map((spot) => {
      const op = OPERATIONS[spot.operation] || OPERATIONS.multiply;
      const flip = op.commutative && spot.a !== spot.b && Math.random() < 0.5;
      const a = flip ? spot.b : spot.a;
      const b = flip ? spot.a : spot.b;
      return {
        a,
        b,
        operation: op.id,
        symbol: op.symbol,
        ariaLabel: op.ariaLabel,
        answer: op.compute(a, b),
        userAnswer: null,
        isCorrect: false,
      };
    });

    startQuiz(state.settings, drillProblems, "Tough Spots Drill");
  });

  // Register Service Worker for offline PWA support when served over HTTP(S)
  if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Non-fatal if service worker cannot register in current context
      });
    });
  }

  // Bootstrap app & check for existing Firebase session
  async function bootstrap() {
    populateSetupForm(state.settings);
    showView("loading");
    loadingText.textContent = "Connecting to MathQuizzer\u2026";

    const cloudOk = await initCloud();
    state.cloudAvailable = cloudOk;

    if (!cloudOk) {
      openAuthView("signin");
      return;
    }

    let initialAuthHandled = false;
    subscribeAuthState(async (user) => {
      if (state.isCreatingAccount) return;

      if (user) {
        if (!initialAuthHandled) {
          initialAuthHandled = true;
          try {
            showSyncNotice("");
            await hydrateCloudSession(user);
          } catch {
            openAuthView("signin");
          }
        }
      } else if (!initialAuthHandled) {
        initialAuthHandled = true;
        // If local data exists on this device, make it effortless to create an account & import it
        const localData = findLocalDataForImport(loadLastPlayer());
        const defaultTab =
          localData.scoreCount > 0 || localData.factCount > 0 ? "signup" : "signin";
        openAuthView(defaultTab);
      }
    });
  }

  bootstrap();
})();
