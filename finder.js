// finder.js : retrouve le quiz joué dans une partie live quand on n'a pas son ID.
//
// Principe : en live, Kahoot n'envoie pas le titre aux joueurs, mais il envoie à QuizStart
// `quizQuestionAnswers` = nombre de choix de chaque bloc (ex. [4,4,2,0,4]) : c'est l'« empreinte ».
//   1. Pendant le lobby : recherche publique avec les mots-clés (titre lu sur l'écran de l'hôte)
//      et préchargement du détail des meilleurs résultats.
//   2. À QuizStart : comparaison des empreintes, classement instantané (tout est déjà en mémoire).
//   3. Pendant la partie, bot.js élimine les ex aequo grâce aux bonnes réponses révélées (QuestionEnd).
//
// API publiques utilisées (sans compte, vérifiées le 15/12/2026) :
//   GET https://create.kahoot.it/rest/kahoots/?query=…&limit=100&cursor=N
//   GET https://create.kahoot.it/rest/kahoots/<uuid>/card/?includeKahoot=true
"use strict";

const BASE = "https://create.kahoot.it/rest/kahoots";
const PRELOAD_DETAILS = 60; // détails préchargés pendant le lobby
const EXTRA_DETAILS = 40; // détails supplémentaires si aucun bon candidat à QuizStart
const CONCURRENCY = 6;

const norm = (s) =>
  String(s || "").replace(/<[^>]*>/g, " ").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

async function getJson(url, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" }, signal: ctrl.signal });
    if (!res.ok) {
      const e = new Error("HTTP " + res.status);
      e.status = res.status;
      throw e;
    }
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

async function search(query, pages = 2) {
  const out = [];
  for (let p = 0; p < pages; p++) {
    const data = await getJson(BASE + "/?query=" + encodeURIComponent(query) + "&limit=100&cursor=" + p * 100);
    const ents = data.entities || [];
    ents.forEach((e, i) => e.card && out.push({
      uuid: e.card.uuid,
      title: e.card.title,
      blocks: e.card.number_of_questions,
      plays: e.card.number_of_plays || 0,
      rank: p * 100 + i,
    }));
    if (ents.length < 100) break;
  }
  return out;
}

async function details(uuid) {
  try {
    const data = await getJson(BASE + "/" + uuid + "/card/?includeKahoot=true");
    return data.kahoot || null;
  } catch (e) {
    return null; // privé, supprimé ou erreur réseau : on ignore ce candidat
  }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

// Empreinte d'un kahoot : nombre de choix de chaque bloc.
const countsOf = (kahoot) => (kahoot.questions || []).map((q) => (Array.isArray(q.choices) ? q.choices.length : 0));

// Part des positions identiques, pénalisée par l'écart de longueur.
function similarity(a, b) {
  const len = Math.max(a.length, b.length);
  if (!len) return 0;
  let same = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] === b[i]) same++;
  return same / len;
}

// Score 0..100. On compare aussi sans les blocs à 0 choix (slides d'info, questions ouvertes),
// au cas où Kahoot ne les compterait pas de la même façon côté live.
function fingerprintScore(observed, kahoot) {
  const obs = (observed || []).map((n) => Number(n) || 0);
  const cand = countsOf(kahoot);
  const nz = (a) => a.filter((n) => n > 0);
  return Math.round(Math.max(similarity(obs, cand), similarity(nz(obs), nz(cand)) * 0.95) * 100);
}

function keywordScore(keywords, kahoot) {
  const words = norm(keywords).split(" ").filter((w) => w.length > 2);
  if (!words.length) return 0;
  const hay = norm(kahoot.title) + " " + (kahoot.questions || []).map((q) => norm(q.question)).join(" ");
  return words.filter((w) => hay.includes(w)).length / words.length;
}

// Une empreinte uniforme ([4,4,4,…]) départage mal : utile pour prévenir l'utilisateur.
function isBland(counts) {
  const c = (counts || []).map(Number);
  return c.length > 0 && c.every((n) => n === c[0]);
}

/**
 * @param {object} opts
 * @param {string} opts.keywords  titre (ou 1re question) lu sur l'écran de l'hôte
 * @param {(msg:string)=>void} [opts.log]
 */
function createFinder(opts) {
  const keywords = String(opts.keywords || "").trim();
  const log = opts.log || (() => {});
  let cards = [];
  const loaded = new Map(); // uuid -> kahoot détaillé

  async function loadMany(list) {
    const todo = list.filter((c) => !loaded.has(c.uuid));
    const res = await mapLimit(todo, CONCURRENCY, (c) => details(c.uuid));
    todo.forEach((c, i) => res[i] && loaded.set(c.uuid, res[i]));
  }

  // Phase lobby : recherche + préchargement.
  async function preload() {
    if (keywords.length < 3) throw new Error("Titre du quiz trop court pour lancer la recherche.");
    cards = await search(keywords);
    log(cards.length + " quiz publics trouvés pour « " + keywords + " ».");
    await loadMany(cards.slice(0, PRELOAD_DETAILS));
    log(loaded.size + " quiz préchargés.");
    return cards.length;
  }

  function scoreAll(counts) {
    return cards.filter((c) => loaded.has(c.uuid)).map((c) => {
      const kahoot = loaded.get(c.uuid);
      return {
        uuid: c.uuid,
        title: c.title,
        url: "https://create.kahoot.it/details/" + c.uuid,
        plays: c.plays,
        score: fingerprintScore(counts, kahoot),
        keyword: keywordScore(keywords, kahoot),
        kahoot,
      };
    }).sort((a, b) => b.score - a.score || b.keyword - a.keyword || b.plays - a.plays);
  }

  // Phase QuizStart : classement par empreinte. Va chercher plus loin si rien ne colle.
  async function rank(counts, minScore) {
    let ranked = scoreAll(counts);
    if ((!ranked.length || ranked[0].score < minScore) && cards.length > loaded.size) {
      const n = (counts || []).length;
      const more = cards.filter((c) => !loaded.has(c.uuid) && c.blocks >= n - 1).slice(0, EXTRA_DETAILS);
      if (more.length) {
        log("Aucun candidat sûr, recherche élargie (" + more.length + " quiz de plus)…");
        await loadMany(more);
        ranked = scoreAll(counts);
      }
    }
    return ranked;
  }

  return { preload, rank };
}

module.exports = { createFinder, fingerprintScore, keywordScore, countsOf, isBland, norm };
