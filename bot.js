// bot.js : exécuté par GitHub Actions (voir .github/workflows/bot.yml).
// Lance un ou plusieurs bots dans une partie Kahoot et publie leur état en direct
// dans un « check run » GitHub, que index.html relit toutes les 4 secondes.
//
// Variables d'environnement :
//   PIN      PIN de la partie
//   QUIZ     ID (UUID) du quiz public
//   BOTS     JSON : [{ "name": "Alex", "delay": "instant", "err": 0 }, ...]
//   SESSION  identifiant généré par la page (sert à retrouver le statut)
//   GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID : fournis par Actions
"use strict";

const Kahoot = require(process.env.KAHOOT_MODULE || "kahoot.js-latest");

const PIN = String(process.env.PIN || "").replace(/\D/g, "");
const QUIZ = String(process.env.QUIZ || "").trim().toLowerCase();
const SESSION = String(process.env.SESSION || "manuel");

// Temps de réaction (en ms) : [minimum, maximum], tiré au hasard à chaque question.
const DELAYS = {
  instant: [0, 0],
  rapide: [400, 1200],
  humain: [1500, 4000],
  lent: [4000, 8000],
};
const MAX_BOTS = 20;
const JOIN_STAGGER_MS = 400; // écart entre deux connexions, pour ne pas se faire limiter
const PUSH_EVERY_MS = 2500; // fréquence max des mises à jour du statut

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (k) => Math.floor(Math.random() * k);
const stripHtml = (s) => String(s || "").replace(/<[^>]*>/g, "").trim();
// Texte normalisé pour comparer (minuscules, sans accents ni ponctuation).
const norm = (s) =>
  stripHtml(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
// Copie « propre » d'un événement (sans fonctions ni getters).
const plain = (o) => { try { return JSON.parse(JSON.stringify(o || {})); } catch (e) { return {}; } };

// Toutes les chaînes d'un objet (profondeur limitée).
function strings(o, out, depth) {
  out = out || [];
  if (depth > 5 || o == null) return out;
  if (typeof o === "string") out.push(o);
  else if (typeof o === "object") for (const k of Object.keys(o)) strings(o[k], out, (depth || 0) + 1);
  return out;
}
// Premier entier trouvé sous l'une des clés données (profondeur limitée).
function findInt(o, keys, depth) {
  if (!o || typeof o !== "object" || depth > 4) return undefined;
  for (const k of keys) if (Number.isInteger(o[k])) return o[k];
  for (const k of Object.keys(o)) {
    const v = findInt(o[k], keys, (depth || 0) + 1);
    if (v !== undefined) return v;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Statut partagé (lu par la page)
// ---------------------------------------------------------------------------
const status = {
  v: 3,
  debug: {},
  session: SESSION,
  runId: process.env.GITHUB_RUN_ID || null,
  phase: "chargement", // chargement | en_jeu | termine | erreur
  quiz: null,
  warnings: [],
  error: null,
  bots: [],
  updatedAt: 0,
};

function warn(text) {
  if (!status.warnings.includes(text)) {
    status.warnings.push(text);
    console.warn("⚠️ " + text);
    touch();
  }
}

// ---------------------------------------------------------------------------
// Publication du statut dans un check run GitHub
// ---------------------------------------------------------------------------
const GH = {
  token: process.env.GITHUB_TOKEN,
  repo: process.env.GITHUB_REPOSITORY,
  sha: process.env.GITHUB_SHA,
};
let checkId = null;
let lastPush = 0;
let pushTimer = null;
let pushChain = Promise.resolve();

async function gh(method, path, body) {
  const res = await fetch("https://api.github.com/repos/" + GH.repo + path, {
    method,
    headers: {
      Authorization: "Bearer " + GH.token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(method + " " + path + " → HTTP " + res.status + " " + (await res.text()).slice(0, 200));
  return res.status === 204 ? null : res.json();
}

function snapshot() {
  status.updatedAt = Date.now();
  const live = status.bots.filter((b) => b.state === "connecte").length;
  return {
    title: live + "/" + status.bots.length + " bot(s) connecté(s)",
    summary: JSON.stringify(status),
  };
}

function push(final) {
  pushChain = pushChain.then(async () => {
    lastPush = Date.now();
    if (process.env.STATUS_STDOUT) console.log("STATUS " + JSON.stringify(status));
    if (!GH.token || !GH.repo || !GH.sha) return;
    try {
      if (checkId == null) {
        const c = await gh("POST", "/check-runs", {
          name: "bots-" + SESSION,
          head_sha: GH.sha,
          status: "in_progress",
          output: snapshot(),
        });
        checkId = c.id;
      }
      const body = { output: snapshot() };
      if (final) Object.assign(body, { status: "completed", conclusion: status.phase === "erreur" ? "failure" : "neutral" });
      await gh("PATCH", "/check-runs/" + checkId, body);
    } catch (err) {
      console.error("Statut non publié :", err.message);
    }
  });
  return pushChain;
}

function touch() {
  if (pushTimer) return;
  const wait = Math.max(0, PUSH_EVERY_MS - (Date.now() - lastPush));
  pushTimer = setTimeout(() => {
    pushTimer = null;
    push(false);
  }, wait);
}

let finishing = false;
async function finish(code) {
  if (finishing) return;
  finishing = true;
  if (status.phase !== "erreur") status.phase = "termine";
  clearTimeout(pushTimer);
  pushTimer = null;
  await push(true);
  process.exit(code || 0);
}
process.on("SIGINT", () => finish(0));
process.on("SIGTERM", () => finish(0));

// ---------------------------------------------------------------------------
// Quiz : récupération des bonnes réponses
// ---------------------------------------------------------------------------
async function loadQuiz(id) {
  let data;
  if (process.env.QUIZ_FILE) {
    data = JSON.parse(require("fs").readFileSync(process.env.QUIZ_FILE, "utf8"));
  } else {
    const res = await fetch("https://create.kahoot.it/rest/kahoots/" + id);
    if (!res.ok) throw new Error("Quiz introuvable (HTTP " + res.status + ") : vérifie l'ID et que le quiz est public.");
    data = await res.json();
  }
  const questions = (data.questions || []).map((q) => {
    const choices = q.choices || [];
    const correct = choices.map((c, i) => (c.correct ? i : -1)).filter((i) => i >= 0);
    const range = q.choiceRange || null;
    return {
      type: q.type,
      n: choices.length,
      correct,
      title: norm(q.question),
      answers: choices.map((c) => norm(c.answer)),
      text: stripHtml((choices.find((c) => c.correct) || {}).answer),
      range: range ? { start: range.start, end: range.end, correct: range.correct } : null,
    };
  });
  return { title: data.title || "", questions };
}

// Retrouve la question en cours dans le quiz, quel que soit le format envoyé par Kahoot :
// 1) un numéro de question explicite, 2) le texte de la question, 3) un compteur qui saute les diapos d'info.
const INDEX_KEYS = ["questionIndex", "gameBlockIndex", "blockIndex", "currentQuestionIndex"];
function resolveQuestion(raw, quiz, tracker) {
  const explicit = findInt(raw, INDEX_KEYS, 0);
  if (explicit !== undefined && explicit >= 0 && explicit < quiz.questions.length) return { idx: explicit, how: "numéro" };

  const texts = new Set(strings(raw).map(norm).filter((s) => s.length > 3));
  const hits = quiz.questions.map((q, i) => (q.title && texts.has(q.title) ? i : -1)).filter((i) => i >= 0);
  if (hits.length) return { idx: hits.find((i) => i >= tracker.next) ?? hits[0], how: "texte" };

  let i = tracker.next;
  while (i < quiz.questions.length - 1 && quiz.questions[i].type === "content") i++;
  return { idx: Math.min(i, quiz.questions.length - 1), how: "compteur" };
}

// Si Kahoot envoie les réponses dans l'ordre affiché (réponses mélangées), renvoie
// order[position affichée] = index d'origine. Sinon null.
function displayOrder(raw, info) {
  if (!info || info.answers.length < 2 || info.answers.some((a) => !a)) return null;
  let found = null;
  (function walk(o, depth) {
    if (found || !o || typeof o !== "object" || depth > 5) return;
    if (Array.isArray(o) && o.length === info.answers.length) {
      const labels = o.map((x) => norm(typeof x === "string" ? x : x && (x.answer || x.text || x.title || x.label)));
      const order = labels.map((l) => info.answers.indexOf(l));
      if (order.every((v) => v >= 0) && new Set(order).size === order.length) { found = order; return; }
    }
    for (const k of Object.keys(o)) walk(o[k], depth + 1);
  })(raw, 0);
  return found;
}

// Choisit la réponse à envoyer (indices d'origine). Renvoie { value, scored, wrong } ou null.
function pickAnswer(info, type, n, cfg) {
  const makeError = Math.random() < cfg.err;
  const others = (correct) => [...Array(n).keys()].filter((i) => !correct.includes(i));

  switch (type) {
    case "quiz": {
      if (!info || !info.correct.length) return { value: rand(n), scored: true, guess: true };
      const wrong = others(info.correct);
      if (makeError && wrong.length) return { value: wrong[rand(wrong.length)], scored: true, wrong: true };
      return { value: info.correct[0], scored: true };
    }
    case "multiple_select_quiz": {
      if (!info || !info.correct.length) return { value: [rand(n)], scored: true, guess: true };
      const wrong = others(info.correct);
      if (makeError && wrong.length) return { value: [wrong[rand(wrong.length)]], scored: true, wrong: true };
      return { value: info.correct.slice(), scored: true };
    }
    case "open_ended": {
      if (!info || !info.text) return null;
      if (makeError) return { value: info.text.split("").reverse().join("") + "x", scored: true, wrong: true };
      return { value: info.text, scored: true };
    }
    case "slider": {
      if (!info || !info.range || typeof info.range.correct !== "number") return null;
      const { start, end, correct } = info.range;
      if (makeError && typeof start === "number" && typeof end === "number" && start !== end) {
        const far = Math.abs(correct - start) > Math.abs(end - correct) ? start : end;
        return { value: far, scored: true, wrong: true };
      }
      return { value: correct, scored: true };
    }
    case "jumble":
      // L'ordre des cartes est mélangé sur l'écran du joueur : impossible de garantir la bonne réponse.
      return { value: [0, 1, 2, 3], scored: true, guess: true };
    case "survey":
      return { value: rand(n), scored: false };
    case "multiple_select_poll":
      return { value: [rand(n)], scored: false };
    default:
      return null; // content, word_cloud, drop_pin, brainstorming… : pas de réponse
  }
}

// ---------------------------------------------------------------------------
// Un bot
// ---------------------------------------------------------------------------
let rawLogged = false;

function startBot(cfg, quiz) {
  const st = { name: cfg.name, delay: cfg.delayKey, err: cfg.err, state: "connexion", detail: "Connexion…", score: 0, rank: null, ok: 0, ko: 0, q: null, final: false };
  status.bots.push(st);

  const client = new Kahoot();
  let reconnecting = false;
  let stopped = false;
  let current = null; // { seq, choice, sent }
  let questionSeq = 0;
  const tracker = { next: 0 }; // prochaine question attendue (pour le compteur de secours)
  let misses = 0; // réponses « sûres » comptées fausses

  const set = (state, detail) => {
    if (state) st.state = state;
    if (detail !== undefined) st.detail = detail;
    console.log("[" + st.name + "] " + st.state + " · " + st.detail);
    touch();
  };
  const done = (state, detail) => {
    if (st.final) return;
    stopped = true;
    st.final = true;
    set(state, detail);
    if (status.bots.every((b) => b.final)) finish(0);
  };

  client.on("Joined", () => set("connecte", st.q ? "Reconnecté" : "Dans le lobby"));
  client.on("TwoFactorReset", () => {
    warn("La partie demande une connexion en 2 étapes : désactive-la dans les options du jeu.");
    set("connexion", "Bloqué par la connexion en 2 étapes");
  });

  client.on("QuizStart", (e) => {
    const counts = e && e.quizQuestionAnswers;
    if (Array.isArray(counts) && counts.length !== quiz.questions.length) {
      warn("La partie a " + counts.length + " questions, le quiz configuré en a " + quiz.questions.length + " : ce n'est sans doute pas le même quiz.");
    }
    set("connecte", "La partie commence");
  });

  client.on("QuestionStart", (q) => {
    const raw = plain(q);
    if (!rawLogged) {
      rawLogged = true;
      console.log("QuestionStart (brut) :", JSON.stringify(raw));
      status.debug.questionStart = JSON.stringify(raw).slice(0, 1500);
    }
    const { idx, how } = resolveQuestion(raw, quiz, tracker);
    tracker.next = idx + 1;
    const seq = ++questionSeq;
    const label = "Q" + (idx + 1);
    st.q = idx + 1;
    status.debug.index = how;
    const info = quiz.questions[idx];
    const type = raw.gameBlockType || raw.questionType || (info && info.type) || raw.type || "quiz";
    const counts = Array.isArray(raw.quizQuestionAnswers) ? raw.quizQuestionAnswers : [];
    const n = (info && info.n) || counts[idx] || 4;
    const choice = pickAnswer(info, type, n, cfg);
    current = { seq, choice, sent: false };
    if (!choice) return set("connecte", label + " : type non géré (" + type + ")");

    // Réponses mélangées : on convertit les indices d'origine en positions affichées.
    const order = displayOrder(raw, info);
    const toShown = (i) => (order ? order.indexOf(i) : i);
    let value = choice.value;
    if (["quiz", "survey"].includes(type) && typeof value === "number") value = toShown(value);
    if (Array.isArray(value) && type !== "jumble") value = value.map(toShown);

    const [min, max] = cfg.delay;
    const available = Number(raw.timeAvailable) > 0 ? Number(raw.timeAvailable) : 20000;
    const wait = Math.max(0, Math.min(min + Math.random() * (max - min), available - 1500));
    set("connecte", label + (wait ? " : réponse dans " + (wait / 1000).toFixed(1) + " s" : " : réponse immédiate"));

    setTimeout(() => {
      if (stopped || !current || current.seq !== seq) return;
      // La librairie lit le numéro et le type de question ici pour construire la réponse.
      client.quiz = client.quiz || {};
      client.quiz.currentQuestion = Object.assign(client.quiz.currentQuestion || {}, { questionIndex: idx, gameBlockType: type });
      client
        .answer(value)
        .then(() => {
          current.sent = true;
          set(null, label + " : répondu" + (choice.wrong ? " (erreur volontaire)" : ""));
        })
        .catch(() => set(null, label + " : échec de l'envoi"));
    }, wait);
  });

  client.on("QuestionEnd", (e) => {
    if (!e) return;
    const raw = plain(e);
    if (!status.debug.questionEnd) status.debug.questionEnd = JSON.stringify(raw).slice(0, 1500);
    const last = findInt(raw, ["lastGameBlockIndex"], 0);
    if (Number.isInteger(last) && last >= 0) tracker.next = last + 1;
    const label = "Q" + (st.q || "?");
    if (typeof raw.totalScore === "number") st.score = raw.totalScore;
    if (typeof raw.rank === "number") st.rank = raw.rank;
    const choice = current && current.choice;
    if (!choice) return set(null, label + " : pas de réponse (question non gérée)");
    if (raw.hasAnswer === false) {
      return set(null, label + (current.sent ? " : réponse envoyée mais refusée par Kahoot" : " : pas de réponse"));
    }
    if (!choice.scored) return set(null, label + " : sondage");
    if (raw.isCorrect) st.ok++;
    else st.ko++;
    set(null, label + " : " + (raw.isCorrect ? "bonne réponse" : "mauvaise réponse"));
    if (!raw.isCorrect && !choice.wrong && !choice.guess && ++misses >= 2) {
      warn("Des réponses sûres sont comptées fausses : désactive « mélanger les questions » et « mélanger les réponses » dans les options de la partie, et vérifie l'ID du quiz.");
    }
  });

  client.on("QuizEnd", (e) => {
    if (e && typeof e.rank === "number") st.rank = e.rank;
    if (e && typeof e.totalScore === "number") st.score = e.totalScore;
    set("connecte", "Partie finie" + (st.rank ? " · " + st.rank + "e" : ""));
  });

  client.on("Disconnect", (reason) => {
    if (stopped || reconnecting) return;
    if (reason === "Lost Connection" && st.state !== "connexion") return reconnect();
    const labels = {
      Kicked: ["exclu", "Exclu par l'hôte"],
      "Session Ended": ["termine", "Partie fermée par l'hôte"],
      "Quiz Locked": ["erreur", "Partie verrouillée"],
      "Client Left": ["termine", "Bot arrêté"],
    };
    const [state, detail] = labels[reason] || ["deconnecte", "Déconnecté (" + (reason || "inconnu") + ")"];
    done(state, detail);
  });

  async function reconnect() {
    reconnecting = true;
    for (let attempt = 1; attempt <= 5 && !stopped; attempt++) {
      set("reconnexion", "Connexion perdue, tentative " + attempt + "/5");
      await sleep(1000 * attempt);
      try {
        await Promise.race([client.reconnect(), sleep(15000).then(() => Promise.reject(new Error("délai dépassé")))]);
        reconnecting = false;
        return;
      } catch (err) {
        try { if (client.socket && client.socket.readyState === 1) client.socket.close(); } catch (e) {}
      }
    }
    reconnecting = false;
    done("deconnecte", "Reconnexion impossible");
  }

  async function join() {
    let name = cfg.name;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await client.join(PIN, name);
        st.name = name;
        return;
      } catch (err) {
        const d = String((err && (err.description || err.message)) || err);
        if (/duplicate/i.test(d)) {
          name = cfg.name.slice(0, 12) + (10 + rand(90));
          set("connexion", "Nom déjà pris, essai avec " + name);
          continue;
        }
        if (/locked/i.test(d)) return done("erreur", "Partie verrouillée");
        if (/handshake/i.test(d) || /404|not found|invalid/i.test(d)) return done("erreur", "PIN invalide ou partie introuvable");
        return done("erreur", "Connexion impossible : " + d);
      }
    }
    done("erreur", "Nom refusé plusieurs fois");
  }

  return join();
}

// ---------------------------------------------------------------------------
// Lancement
// ---------------------------------------------------------------------------
function parseBots(raw) {
  let list;
  try { list = JSON.parse(raw || "[]"); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  const seen = new Set();
  return list.slice(0, MAX_BOTS).map((b, i) => {
    let name = String((b && b.name) || "Bot" + (i + 1)).trim().slice(0, 15) || "Bot" + (i + 1);
    while (seen.has(name.toLowerCase())) name = name.slice(0, 12) + (i + 1);
    seen.add(name.toLowerCase());
    const delayKey = DELAYS[b && b.delay] ? b.delay : "instant";
    const err = Math.min(0.9, Math.max(0, Number(b && b.err) || 0));
    return { name, delayKey, delay: DELAYS[delayKey], err };
  });
}

(async () => {
  const bots = parseBots(process.env.BOTS);
  if (!PIN || !QUIZ || !bots.length) {
    status.phase = "erreur";
    status.error = "Paramètres manquants (PIN, quiz ou liste de bots).";
    console.error(status.error);
    return finish(1);
  }
  push(false); // premier signe de vie pour la page

  let quiz;
  try {
    quiz = await loadQuiz(QUIZ);
  } catch (err) {
    status.phase = "erreur";
    status.error = err.message;
    console.error(err.message);
    return finish(1);
  }
  status.quiz = { title: quiz.title, questions: quiz.questions.length };
  status.phase = "en_jeu";
  console.log("Quiz chargé : « " + quiz.title + " », " + quiz.questions.length + " questions. " + bots.length + " bot(s).");
  const unsupported = quiz.questions.filter((q) => q.type === "jumble").length;
  if (unsupported) warn(unsupported + " question(s) « remettre dans l'ordre » : le bot ne peut pas garantir la bonne réponse.");
  touch();

  for (let i = 0; i < bots.length; i++) {
    if (i) await sleep(JOIN_STAGGER_MS);
    startBot(bots[i], quiz);
  }
})();

module.exports = { pickAnswer, parseBots };
