(function () {
  "use strict";

  const STORAGE_KEY = "ivos_szamtipp_state_v1";
  const QUESTIONS = window.SZAMTIPP_QUESTIONS || [];

  let state = loadState();
  let undoStack = [];
  let audioCtx = null;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  function defaultState() {
    return {
      teamA: "A csapat",
      teamB: "B csapat",
      totalRounds: 10,
      nsfwMode: "off",
      muted: false,
      usedIds: [],
      game: null
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const p = JSON.parse(raw);
      return {
        teamA: typeof p.teamA === "string" && p.teamA.trim() ? p.teamA.trim().slice(0, 16) : "A csapat",
        teamB: typeof p.teamB === "string" && p.teamB.trim() ? p.teamB.trim().slice(0, 16) : "B csapat",
        totalRounds: [5, 10, 15].includes(p.totalRounds) ? p.totalRounds : 10,
        nsfwMode: ["off", "mixed", "only"].includes(p.nsfwMode) ? p.nsfwMode : "off",
        muted: Boolean(p.muted),
        usedIds: Array.isArray(p.usedIds) ? p.usedIds : [],
        game: null
      };
    } catch (_) {
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        teamA: state.teamA,
        teamB: state.teamB,
        totalRounds: state.totalRounds,
        nsfwMode: state.nsfwMode,
        muted: state.muted,
        usedIds: state.usedIds
      }));
    } catch (_) {}
  }

  function haptic(type) {
    try {
      if (window.AndroidBridge && typeof window.AndroidBridge.vibrate === "function") {
        window.AndroidBridge.vibrate(type || "light");
      }
    } catch (_) {}
  }

  function ensureAudio() {
    if (state.muted) return null;
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) audioCtx = new Ctx();
      }
      if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch (_) {
      return null;
    }
  }

  function tone(freq, dur, type, vol, delay) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(vol || 0.08, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(now); osc.stop(now + dur + 0.02);
    } catch (_) {}
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2000);
  }

  function showScreen(name) {
    ["screen-home", "screen-game", "screen-result"].forEach((id) => {
      $(id).classList.toggle("active", id === "screen-" + name);
    });
  }

  function getPool() {
    return QUESTIONS.filter((q) => {
      if (state.nsfwMode === "off") return !q.nsfw;
      if (state.nsfwMode === "only") return Boolean(q.nsfw);
      return true;
    });
  }

  function drawQuestion(excludeId) {
    const pool = getPool();
    const used = new Set(state.usedIds);
    let avail = pool.filter((q) => !used.has(q.id) && q.id !== excludeId);
    if (!avail.length) {
      const poolIds = new Set(pool.map((q) => q.id));
      state.usedIds = state.usedIds.filter((id) => !poolIds.has(id));
      avail = pool.filter((q) => q.id !== excludeId);
      showToast("Összes kérdés lement — újraindítva!");
    }
    return avail[Math.floor(Math.random() * avail.length)] || pool[0];
  }

  function formatNum(n) {
    return n.toLocaleString("hu-HU", { maximumFractionDigits: 2 });
  }

  function getUnitMultiplier(u) {
    if (!u) return 1;
    const s = u.toLowerCase();
    if (s.includes("mrd") || s.includes("milliárd")) return 1e9;
    if (s.includes("millió") || s === "m $" || s === "m") return 1e6;
    return 1;
  }

  function parseGuess(raw, unit) {
    if (typeof raw !== "string") return null;
    const cleaned = raw.trim().toLowerCase().replace(/\s+/g, "").replace(",", ".");
    if (!cleaned) return null;
    const m = cleaned.match(/^(-?\d+(?:\.\d+)?)(mrd|milliárd|millio|millió|mil|m|k|e)?$/);
    if (!m) return null;
    let val = Number(m[1]);
    if (!Number.isFinite(val)) return null;
    const suffix = m[2] || "";
    const mult = getUnitMultiplier(unit);
    if (suffix) {
      let typedMult = 1;
      if (suffix === "mrd" || suffix === "milliárd") typedMult = 1e9;
      else if (suffix.startsWith("m")) typedMult = 1e6;
      else if (suffix === "k" || suffix === "e") typedMult = 1e3;
      return mult > 1 ? (val * typedMult) / mult : val * typedMult;
    }
    // Auto-scale raw numbers when players type full millions/billions into a "millió" / "Mrd" field
    if (mult === 1e6 && Math.abs(val) >= 1e5) return val / 1e6;
    if (mult === 1e9 && Math.abs(val) >= 1e6) return val / 1e9;
    return val;
  }

  function syncTeams() {
    const a = $("input-team-a").value.trim();
    const b = $("input-team-b").value.trim();
    state.teamA = a ? a.slice(0, 16) : "A csapat";
    state.teamB = b ? b.slice(0, 16) : "B csapat";
    saveState();
  }

  function renderHome() {
    $("input-team-a").value = state.teamA;
    $("input-team-b").value = state.teamB;
    document.querySelectorAll("#rounds-picker .seg-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.rounds) === state.totalRounds);
    });
    document.querySelectorAll("#nsfw-picker .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.nsfw === state.nsfwMode);
    });
    const hint = $("nsfw-hint");
    hint.classList.toggle("is-nsfw", state.nsfwMode !== "off");
    hint.textContent = state.nsfwMode === "off" ? "Csak általános" : state.nsfwMode === "mixed" ? "Általános + 18+" : "Csak 18+ rekordok";
    const pool = getPool();
    const used = new Set(state.usedIds);
    const left = pool.filter((q) => !used.has(q.id)).length;
    $("bank-summary").textContent = pool.length + " kérdés · " + left + " új";
  }

  function snapshot() {
    if (!state.game) return;
    undoStack.push({
      game: JSON.parse(JSON.stringify(state.game)),
      usedIds: state.usedIds.slice()
    });
    if (undoStack.length > 20) undoStack.shift();
  }

  function startGame() {
    syncTeams();
    undoStack = [];
    const first = drawQuestion(null);
    state.game = {
      round: 1,
      totalRounds: state.totalRounds,
      scoreA: 0,
      scoreB: 0,
      suddenDeath: false,
      revealed: false,
      awarded: false,
      autoWinner: null,
      current: first,
      history: []
    };
    showScreen("game");
    renderGame();
    haptic("medium");
  }

  function renderGame() {
    const g = state.game;
    if (!g) return;
    $("icon-snd-on").classList.toggle("hidden", state.muted);
    $("icon-snd-off").classList.toggle("hidden", !state.muted);
    $("btn-undo").disabled = undoStack.length === 0;

    const pill = $("round-pill");
    pill.textContent = g.suddenDeath ? "DÖNTŐ KÖR" : "KÖR " + g.round + " / " + g.totalRounds;
    pill.classList.toggle("sudden", g.suddenDeath);

    $("lbl-team-a").textContent = state.teamA;
    $("lbl-team-b").textContent = state.teamB;
    $("guess-lbl-a").textContent = state.teamA + " tippje";
    $("guess-lbl-b").textContent = state.teamB + " tippje";
    $("win-lbl-a").textContent = state.teamA;
    $("win-lbl-b").textContent = state.teamB;
    $("score-a").textContent = String(g.scoreA);
    $("score-b").textContent = String(g.scoreB);

    $("card-cat").textContent = g.current.cat;
    $("card-nsfw").classList.toggle("hidden", !g.current.nsfw);
    $("card-unit").textContent = g.current.u;
    $("guess-unit-a").textContent = g.current.u;
    $("guess-unit-b").textContent = g.current.u;
    $("card-question").textContent = g.current.q;

    if (!g.revealed) {
      $("guess-box").classList.remove("hidden");
      $("answer-box").classList.add("hidden");
      $("delta-row").classList.add("hidden");
      $("verdict-text").classList.add("hidden");
      $("btn-reveal").classList.remove("hidden");
      $("award-row").classList.add("hidden");
      $("btn-next").classList.add("hidden");
      $("btn-skip").classList.remove("hidden");
      const mult = getUnitMultiplier(g.current.u);
      $("card-tip").textContent =
        mult === 1e6
          ? "Elég a számot beírni (pl. 500 → 500 millió), vagy üresen hagyva szóban!"
          : mult === 1e9
            ? "Elég a számot beírni (pl. 10 → 10 Mrd), vagy üresen hagyva szóban!"
            : "Írjátok be a tippeket, vagy hagyjátok üresen és mondjátok szóban!";
    } else {
      $("guess-box").classList.add("hidden");
      $("answer-box").classList.remove("hidden");
      $("answer-val").textContent = formatNum(g.current.a) + " " + g.current.u;
      $("answer-note").textContent = g.current.note || "";
      $("btn-reveal").classList.add("hidden");
      $("btn-skip").classList.add("hidden");
      $("card-tip").textContent = g.awarded ? "Pont jóváírva — mehet a következő kör!" : "Kinek jár a +1 pont (a távolabbi iszik)?";
      $("award-row").classList.toggle("hidden", g.awarded);
      $("btn-next").classList.toggle("hidden", !g.awarded);
    }
  }

  function reveal() {
    const g = state.game;
    if (!g || g.revealed) return;
    const unit = g.current.u;
    const ga = parseGuess($("guess-a").value, unit);
    const gb = parseGuess($("guess-b").value, unit);
    g.revealed = true;

    const deltaRow = $("delta-row");
    const verdict = $("verdict-text");

    if (ga !== null && gb !== null) {
      const da = Math.abs(ga - g.current.a);
      const db = Math.abs(gb - g.current.a);
      $("delta-a").textContent = state.teamA + ": " + formatNum(Number(ga.toFixed(2))) + " " + unit + " (±" + formatNum(Number(da.toFixed(2))) + ")";
      $("delta-b").textContent = state.teamB + ": " + formatNum(Number(gb.toFixed(2))) + " " + unit + " (±" + formatNum(Number(db.toFixed(2))) + ")";
      $("delta-a").classList.toggle("win", da < db);
      $("delta-b").classList.toggle("win", db < da);
      deltaRow.classList.remove("hidden");
      verdict.classList.remove("hidden");

      if (da < db) {
        snapshot();
        g.scoreA += 1;
        g.awarded = true;
        g.history.push({ q: g.current.q, winner: "a" });
        verdict.textContent = (da === 0 ? "TELITALÁLAT! " : "") + state.teamA + " volt közelebb (+1) · " + state.teamB + " iszik!";
        tone(523, 0.12, "triangle", 0.1, 0);
        tone(784, 0.2, "triangle", 0.11, 0.09);
        haptic("medium");
      } else if (db < da) {
        snapshot();
        g.scoreB += 1;
        g.awarded = true;
        g.history.push({ q: g.current.q, winner: "b" });
        verdict.textContent = (db === 0 ? "TELITALÁLAT! " : "") + state.teamB + " volt közelebb (+1) · " + state.teamA + " iszik!";
        tone(523, 0.12, "triangle", 0.1, 0);
        tone(784, 0.2, "triangle", 0.11, 0.09);
        haptic("medium");
      } else {
        verdict.textContent = "Egyforma távolság! Mindketten isztok — válasszátok ki, vagy lépjetek tovább!";
        tone(440, 0.14, "sine", 0.08, 0);
      }
    } else {
      deltaRow.classList.add("hidden");
      verdict.classList.add("hidden");
      tone(494, 0.1, "triangle", 0.08, 0);
      haptic("light");
    }

    markUsed(g.current.id);
    renderGame();
  }

  function markUsed(id) {
    if (!state.usedIds.includes(id)) {
      state.usedIds.push(id);
      saveState();
    }
  }

  function awardManual(team) {
    const g = state.game;
    if (!g || g.awarded) return;
    snapshot();
    if (team === "a") g.scoreA += 1; else g.scoreB += 1;
    g.awarded = true;
    g.history.push({ q: g.current.q, winner: team });
    tone(587, 0.12, "triangle", 0.09, 0);
    haptic("medium");
    advanceRound();
  }

  function advanceRound() {
    const g = state.game;
    if (!g) return;
    $("guess-a").value = "";
    $("guess-b").value = "";
    if (g.suddenDeath) {
      if (g.scoreA !== g.scoreB) { showResult(); return; }
      g.current = drawQuestion(g.current.id);
      g.revealed = false;
      g.awarded = false;
      renderGame();
      return;
    }
    if (g.round >= g.totalRounds) {
      showResult();
      return;
    }
    g.round += 1;
    g.current = drawQuestion(g.current.id);
    g.revealed = false;
    g.awarded = false;
    renderGame();
  }

  function skipQuestion() {
    const g = state.game;
    if (!g || g.revealed) return;
    markUsed(g.current.id);
    g.current = drawQuestion(g.current.id);
    $("guess-a").value = "";
    $("guess-b").value = "";
    tone(360, 0.08, "sine", 0.05, 0);
    haptic("skip");
    renderGame();
    showToast("Átugorva — nincs pont");
  }

  function undo() {
    if (!undoStack.length) return;
    const snap = undoStack.pop();
    state.game = snap.game;
    state.usedIds = snap.usedIds;
    saveState();
    renderGame();
    showToast("Előző lépés visszaállítva");
  }

  function showResult() {
    const g = state.game;
    const title = $("winner-title");
    title.classList.remove("a", "b", "tie");
    $("final-a").classList.remove("winner-a");
    $("final-b").classList.remove("winner-b");
    $("f-name-a").textContent = state.teamA;
    $("f-name-b").textContent = state.teamB;
    $("f-score-a").textContent = String(g.scoreA);
    $("f-score-b").textContent = String(g.scoreB);

    const tie = g.scoreA === g.scoreB;
    $("btn-sudden").classList.toggle("hidden", !tie);
    if (tie) {
      title.textContent = "Döntetlen!";
      title.classList.add("tie");
    } else if (g.scoreA > g.scoreB) {
      title.textContent = state.teamA + " nyert!";
      title.classList.add("a");
      $("final-a").classList.add("winner-a");
      spawnConfetti();
    } else {
      title.textContent = state.teamB + " nyert!";
      title.classList.add("b");
      $("final-b").classList.add("winner-b");
      spawnConfetti();
    }

    const ul = $("recap-list");
    ul.innerHTML = "";
    g.history.forEach((h, i) => {
      const li = document.createElement("li");
      li.className = "recap-row";
      li.innerHTML = '<span class="recap-q"></span><span class="recap-tag"></span>';
      li.children[0].textContent = (i + 1) + ". " + h.q;
      li.children[1].textContent = h.winner === "a" ? state.teamA : state.teamB;
      li.children[1].classList.add(h.winner);
      ul.appendChild(li);
    });

    tone(523, 0.14, "triangle", 0.1, 0);
    tone(659, 0.14, "triangle", 0.1, 0.09);
    tone(784, 0.24, "triangle", 0.12, 0.18);
    haptic("win");
    showScreen("result");
  }

  function startSuddenDeath() {
    const g = state.game;
    if (!g) return;
    g.suddenDeath = true;
    g.revealed = false;
    g.awarded = false;
    g.current = drawQuestion(g.current.id);
    $("guess-a").value = "";
    $("guess-b").value = "";
    showScreen("game");
    renderGame();
  }

  function spawnConfetti() {
    const layer = $("confetti");
    layer.innerHTML = "";
    const colors = ["#8B5CF6", "#38BDF8", "#FB7185", "#F59E0B", "#34D399", "#F8FAFC"];
    for (let i = 0; i < 36; i++) {
      const d = document.createElement("div");
      d.className = "confetti-piece";
      d.style.left = Math.random() * 100 + "%";
      d.style.background = colors[i % colors.length];
      d.style.animationDuration = (1.8 + Math.random() * 1.4) + "s";
      d.style.animationDelay = (Math.random() * 0.45) + "s";
      layer.appendChild(d);
    }
  }

  // Events
  $("input-team-a").addEventListener("input", syncTeams);
  $("input-team-b").addEventListener("input", syncTeams);

  document.querySelectorAll("#rounds-picker .seg-btn").forEach((b) => {
    b.addEventListener("click", () => { state.totalRounds = Number(b.dataset.rounds); saveState(); renderHome(); });
  });
  document.querySelectorAll("#nsfw-picker .seg-btn").forEach((b) => {
    b.addEventListener("click", () => { state.nsfwMode = b.dataset.nsfw; saveState(); renderHome(); });
  });

  $("btn-reset-used").addEventListener("click", () => {
    state.usedIds = [];
    saveState();
    renderHome();
    showToast("Összes kérdés újra elérhető!");
  });

  $("btn-start").addEventListener("click", startGame);
  $("btn-reveal").addEventListener("click", reveal);
  $("btn-win-a").addEventListener("click", () => awardManual("a"));
  $("btn-win-b").addEventListener("click", () => awardManual("b"));
  $("btn-next").addEventListener("click", advanceRound);
  $("btn-skip").addEventListener("click", skipQuestion);
  $("btn-undo").addEventListener("click", undo);
  $("btn-sudden").addEventListener("click", startSuddenDeath);
  $("btn-again").addEventListener("click", startGame);
  $("btn-result-menu").addEventListener("click", () => { showScreen("home"); renderHome(); });
  $("btn-game-menu").addEventListener("click", () => { showScreen("home"); renderHome(); });

  $("btn-sound").addEventListener("click", () => {
    state.muted = !state.muted;
    saveState();
    $("icon-snd-on").classList.toggle("hidden", state.muted);
    $("icon-snd-off").classList.toggle("hidden", !state.muted);
  });

  $("btn-open-rules").addEventListener("click", () => $("modal-rules").classList.remove("hidden"));
  $("modal-rules").querySelector(".sheet-close").addEventListener("click", () => $("modal-rules").classList.add("hidden"));
  $("modal-rules").addEventListener("click", (e) => { if (e.target === $("modal-rules")) $("modal-rules").classList.add("hidden"); });

  window.__handleBack = function () {
    if (!$("modal-rules").classList.contains("hidden")) { $("modal-rules").classList.add("hidden"); return true; }
    if (!$("screen-home").classList.contains("active")) { showScreen("home"); renderHome(); return true; }
    window.location.href = "../../index.html";
    return true;
  };

  renderHome();
})();
