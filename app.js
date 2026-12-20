(() => {
  "use strict";

  const SETTINGS_STORAGE_KEY = "mathquizzer_settings_v1";
  const SCORES_STORAGE_KEY = "mathquizzer_scores_v1";
  const PROBLEM_STATS_STORAGE_KEY = "mathquizzer_problem_stats_v1";
  const LAST_PLAYER_STORAGE_KEY = "mathquizzer_last_player_v1";

  const PERSONAL_TOP_LIMIT = 3;
  const LEADERBOARD_LIMIT = 10;
  const MISS_WEIGHT_BOOST = 4; // 0% missed => 1x weight; 100% missed => 5x weight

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
    settings: loadSettings(),
    scoreStore: loadScoreStore(),
    problemStatsStore: loadProblemStatsStore(),
    problems: [],
    currentIndex: 0,
    isRetryMode: false,
    customQuizLabel: "",
    activeReviewTab: "missed",
    activeScoresTab: "my-top",
    previousView: "setup",
    quizStartTime: 0,
    elapsedMs: 0,
    timerIntervalId: null,
  };

  // Views
  const nameView = document.getElementById("name-view");
  const setupView = document.getElementById("setup-view");
  const quizView = document.getElementById("quiz-view");
  const resultsView = document.getElementById("results-view");
  const scoresView = document.getElementById("scores-view");

  // Name view elements
  const nameForm = document.getElementById("name-form");
  const playerNameInput = document.getElementById("player-name-input");
  const nameError = document.getElementById("name-error");
  const recentPlayersWrap = document.getElementById("recent-players-wrap");
  const recentPlayersList = document.getElementById("recent-players-list");

  // Setup elements
  const playerAvatarEl = document.getElementById("player-avatar");
  const activePlayerNameEl = document.getElementById("active-player-name");
  const openLeaderboardBtn = document.getElementById("open-leaderboard-btn");
  const switchPlayerBtn = document.getElementById("switch-player-btn");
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

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw);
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

  function getPlayerFactStats(playerName, operation, a, b) {
    const pKey = normalizePlayerKey(playerName);
    const playerMap = state.problemStatsStore[pKey];
    if (!playerMap) {
      return { attempts: 0, wrong: 0, missRate: 0, missPercent: 0 };
    }
    const fKey = getProblemKey(operation, a, b);
    const rec = playerMap[fKey];
    if (!rec || !rec.attempts) {
      return { attempts: 0, wrong: 0, missRate: 0, missPercent: 0 };
    }
    const attempts = Number(rec.attempts) || 0;
    const wrong = Math.min(attempts, Number(rec.wrong) || 0);
    const missRate = attempts > 0 ? wrong / attempts : 0;
    return {
      attempts,
      wrong,
      missRate,
      missPercent: Math.round(missRate * 100),
    };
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
    };

    existing.attempts += 1;
    if (!problem.isCorrect) {
      existing.wrong += 1;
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
      .filter((rec) => rec && rec.attempts > 0 && rec.wrong > 0)
      .map((rec) => {
        const op = OPERATIONS[rec.operation] || OPERATIONS.multiply;
        const missRate = rec.wrong / rec.attempts;
        return {
          operation: op.id,
          symbol: op.symbol,
          ariaLabel: op.ariaLabel,
          a: rec.a,
          b: rec.b,
          answer: op.compute(rec.a, rec.b),
          attempts: rec.attempts,
          wrong: rec.wrong,
          missRate,
          missPercent: Math.round(missRate * 100),
        };
      })
      .sort((u, v) => {
        if (v.missRate !== u.missRate) return v.missRate - u.missRate;
        if (v.wrong !== u.wrong) return v.wrong - u.wrong;
        return v.attempts - u.attempts;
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

  function rememberPlayer(name) {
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
   */
  function calculateWeightedScore(correctCount, totalCount, elapsedMs) {
    if (correctCount <= 0 || totalCount <= 0) return 0;
    const accuracy = correctCount / totalCount;
    const elapsedSeconds = Math.max(elapsedMs / 1000, totalCount * 0.25);
    const avgSeconds = elapsedSeconds / totalCount;
    const basePoints = correctCount * 100 * accuracy;
    const volumeMultiplier = 1 + Math.min(totalCount - 1, 100) * 0.02;
    const speedMultiplier = 1 + 4 / (avgSeconds + 2);
    return Math.round(basePoints * volumeMultiplier * speedMultiplier);
  }

  function getPlayerTopScores(playerName, limit = PERSONAL_TOP_LIMIT) {
    const key = normalizePlayerKey(playerName);
    return state.scoreStore.entries
      .filter((entry) => normalizePlayerKey(entry.player) === key)
      .sort(compareScoreEntries)
      .slice(0, limit);
  }

  function getLeaderboard(limit = LEADERBOARD_LIMIT) {
    return state.scoreStore.entries.slice().sort(compareScoreEntries).slice(0, limit);
  }

  function pruneScoreEntries(entries) {
    const keepIds = new Set();

    // Keep top entries for overall leaderboard
    entries
      .slice()
      .sort(compareScoreEntries)
      .slice(0, Math.max(LEADERBOARD_LIMIT + 5, 15))
      .forEach((e) => keepIds.add(e.id));

    // Keep each player's top 3 scores
    const byPlayer = new Map();
    entries.forEach((e) => {
      const key = normalizePlayerKey(e.player);
      if (!byPlayer.has(key)) byPlayer.set(key, []);
      byPlayer.get(key).push(e);
    });

    byPlayer.forEach((list) => {
      list
        .sort(compareScoreEntries)
        .slice(0, PERSONAL_TOP_LIMIT)
        .forEach((e) => keepIds.add(e.id));
    });

    return entries.filter((e) => keepIds.has(e.id)).sort(compareScoreEntries);
  }

  function recordQuizScore({ score, correct, total, percent, elapsedMs, rangeLabel }) {
    const prevTopPersonal = getPlayerTopScores(state.playerName, PERSONAL_TOP_LIMIT);
    const prevBestPersonal = prevTopPersonal.length > 0 ? prevTopPersonal[0].score : -1;
    const prevLeaderboard = getLeaderboard(1);
    const prevTopOverall = prevLeaderboard.length > 0 ? prevLeaderboard[0].score : -1;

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

    // Update display capitalization for this player's existing entries
    const key = normalizePlayerKey(state.playerName);
    const updated = state.scoreStore.entries.map((e) =>
      normalizePlayerKey(e.player) === key ? { ...e, player: state.playerName } : e
    );
    updated.push(entry);

    state.scoreStore.entries = pruneScoreEntries(updated);
    saveScoreStore(state.scoreStore);

    if (score <= 0) return "";
    if (score > prevTopOverall) return "\u2605 New #1 Leaderboard Record!";
    if (score > prevBestPersonal) return "\u2605 New Personal Best!";

    const newTopPersonal = getPlayerTopScores(state.playerName, PERSONAL_TOP_LIMIT);
    if (newTopPersonal.some((e) => e.id === entry.id)) {
      return "\u2605 New Personal Top 3 Score!";
    }
    return "";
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
    // Any value in 3..9
    const midLow = Math.max(min, 3);
    if (midLow <= Math.min(max, 9)) reps.push(midLow);
    // 11 itself
    if (min <= 11 && max >= 11) reps.push(11);
    // Any value >= 12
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
        setActivePlayer(name);
      });
      fragment.append(btn);
    });
    recentPlayersList.append(fragment);
  }

  function setActivePlayer(name) {
    state.playerName = sanitizePlayerName(name);
    rememberPlayer(state.playerName);
    updatePlayerBar();
    populateSetupForm(state.settings);
    showView("setup");
  }

  function showView(viewName) {
    nameView.hidden = viewName !== "name";
    setupView.hidden = viewName !== "setup";
    quizView.hidden = viewName !== "quiz";
    resultsView.hidden = viewName !== "results";
    scoresView.hidden = viewName !== "scores";
  }

  function openNamePrompt() {
    stopTimer();
    nameError.hidden = true;
    const suggested = state.playerName || loadLastPlayer();
    playerNameInput.value = suggested;
    renderRecentPlayers();
    showView("name");
    playerNameInput.focus();
    playerNameInput.select();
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

    // Enumerate exact eligible pairs for normal-sized ranges (up to 25,000 combinations)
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
            if (stats.wrong > 0) {
              weight = 1 + stats.missRate * MISS_WEIGHT_BOOST;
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
    if (priorStats.wrong > 0) {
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
    const userVal = Number(raw);
    problem.userAnswer = userVal;
    problem.isCorrect = userVal === problem.answer;
    recordProblemOutcome(state.playerName, problem);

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

    const weightedScore = calculateWeightedScore(correctCount, total, state.elapsedMs);
    const avgSeconds = state.elapsedMs / 1000 / total;

    let badgeText = "";
    if (!state.isRetryMode) {
      badgeText = recordQuizScore({
        score: weightedScore,
        correct: correctCount,
        total,
        percent,
        elapsedMs: state.elapsedMs,
        rangeLabel,
      });
    }

    scorePointsEl.textContent = weightedScore.toLocaleString();
    scoreMessageEl.textContent = getScoreMessage(percent);

    if (badgeText) {
      recordBadgeEl.textContent = badgeText;
      recordBadgeEl.hidden = false;
    } else {
      recordBadgeEl.hidden = true;
    }

    if (state.isRetryMode) {
      const modeLabel = state.customQuizLabel || "Retry Missed";
      resultsSummaryEl.textContent = `${state.playerName} \u2022 ${modeLabel} (unranked)`;
    } else {
      resultsSummaryEl.textContent = `${state.playerName} \u2022 ${op.label} (${rangeLabel})`;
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
      if (histStats.wrong > 0) {
        const histSpan = document.createElement("span");
        histSpan.className = `review-history-tag${histStats.missPercent >= 50 ? " is-high-miss" : ""}`;
        histSpan.textContent = `Missed ${histStats.missPercent}% overall (${histStats.wrong}/${histStats.attempts})`;
        right.append(histSpan);
      }

      li.append(left, right);
      fragment.append(li);
    });

    reviewList.append(fragment);
  }

  function openScoresView(fromView, defaultTab = "my-top") {
    state.previousView = fromView;
    state.activeScoresTab = defaultTab;
    renderScoresView();
    showView("scores");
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

    scoresListEl.textContent = "";
    drillToughBtn.hidden = true;

    if (showToughSpots) {
      const spots = getPlayerToughSpots(state.playerName);
      scoresSubtitleEl.textContent = `${state.playerName}\u2019s Most Missed Problems`;
      scoresFooterNoteEl.textContent =
        "Facts missed more often appear more frequently when \u2018Focus on missed problems\u2019 is enabled.";

      if (spots.length === 0) {
        scoresEmptyEl.textContent = `No tough spots for ${state.playerName} yet \u2014 any missed problems will be tracked here!`;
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
        meta.textContent = `Missed ${spot.wrong} of ${spot.attempts} ${
          spot.attempts === 1 ? "try" : "tries"
        }`;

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

    scoresFooterNoteEl.textContent =
      "Scores are weighted by accuracy, speed per problem, and total problems completed.";

    const entries = showMyTop
      ? getPlayerTopScores(state.playerName, PERSONAL_TOP_LIMIT)
      : getLeaderboard(LEADERBOARD_LIMIT);

    scoresSubtitleEl.textContent = showMyTop
      ? `${state.playerName}\u2019s Top ${PERSONAL_TOP_LIMIT} Scores`
      : `Top ${LEADERBOARD_LIMIT} Scores Across All Players`;

    if (entries.length === 0) {
      scoresEmptyEl.textContent = showMyTop
        ? `No scores for ${state.playerName} yet \u2014 finish a quiz to set your top 3!`
        : "No scores on the leaderboard yet \u2014 finish a quiz to claim #1!";
      scoresEmptyEl.hidden = false;
      return;
    }

    scoresEmptyEl.hidden = true;
    const currentKey = normalizePlayerKey(state.playerName);
    const fragment = document.createDocumentFragment();

    entries.forEach((entry, index) => {
      const rank = index + 1;
      const isCurrent = normalizePlayerKey(entry.player) === currentKey;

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

  // Event listeners — Player Name
  nameForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const cleaned = sanitizePlayerName(playerNameInput.value);
    if (!cleaned) {
      nameError.textContent = "Please enter your name to get started.";
      nameError.hidden = false;
      playerNameInput.focus();
      return;
    }

    nameError.hidden = true;
    setActivePlayer(cleaned);
  });

  playerNameInput.addEventListener("input", () => {
    if (!nameError.hidden) nameError.hidden = true;
  });

  switchPlayerBtn.addEventListener("click", () => {
    openNamePrompt();
  });

  openLeaderboardBtn.addEventListener("click", () => {
    openScoresView("setup", "my-top");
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

  // Initialize — prompt for player name on startup
  populateSetupForm(state.settings);
  openNamePrompt();
})();
