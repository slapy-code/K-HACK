// kahoot-app.js : mini appli web pour lancer le bot Kahoot
// Lancement : node kahoot-app.js   (puis ouvre la page sur le port 3000)
// Installation : npm install kahoot.js-latest

const http = require("http");
const Kahoot = require("kahoot.js-latest");

const PORT = process.env.PORT || 3000;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const quizCache = new Map();
let client = null;
let state = { status: "idle", logs: [] };

function log(msg) {
  const time = new Date().toLocaleTimeString("fr-FR");
  state.logs.push(time + "  " + msg);
  if (state.logs.length > 60) state.logs.shift();
  console.log(msg);
}

function errText(err) {
  if (!err) return "erreur inconnue";
  return err.description || err.message || JSON.stringify(err);
}

// Télécharge les questions du quiz et repère les bonnes réponses.
async function loadAnswers(id) {
  if (quizCache.has(id)) return quizCache.get(id);
  const res = await fetch("https://create.kahoot.it/rest/kahoots/" + id);
  if (!res.ok) {
    throw new Error("Quiz introuvable (HTTP " + res.status + "). Vérifie l'ID et que le quiz est accessible.");
  }
  const data = await res.json();
  const answers = data.questions.map((q) => ({
    type: q.type,
    correct: (q.choices || []).map((c, i) => (c.correct ? i : -1)).filter((i) => i >= 0),
  }));
  quizCache.set(id, answers);
  return answers;
}

async function startBot(pin, name, quizId) {
  const c = new Kahoot();
  client = c;
  state = { status: "connecting", logs: [] };
  let counter = -1;

  try {
    const answers = await loadAnswers(quizId);
    if (client !== c) return; // arrêté pendant le chargement
    log("Quiz chargé : " + answers.length + " questions.");

    c.on("Joined", () => {
      state.status = "joined";
      log('"' + name + '" a rejoint la partie ' + pin + ".");
    });

    c.on("QuestionStart", (question) => {
      counter++;
      state.status = "playing";
      const idx = Number.isInteger(question.index) ? question.index : counter;
      const a = answers[idx];
      if (!a || a.correct.length === 0) {
        log("Question " + (idx + 1) + " : type non géré, je passe.");
        return;
      }
      try {
        question.answer(a.type === "multiple_select_quiz" ? a.correct : a.correct[0]);
        log("Question " + (idx + 1) + " : réponse envoyée.");
      } catch (err) {
        log("Question " + (idx + 1) + " : erreur d'envoi (" + errText(err) + ").");
      }
    });

    c.on("QuestionEnd", (q) => {
      log(q && q.correct ? "  Bonne réponse" : "  Mauvaise réponse");
    });

    c.on("Disconnect", (reason) => {
      log("Déconnecté" + (reason ? " : " + reason : "") + ".");
      if (client === c) client = null;
      state.status = "idle";
    });

    await c.join(pin, name);
  } catch (err) {
    if (client === c) client = null;
    state.status = "error";
    log("Erreur : " + errText(err));
  }
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1e5) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(data || "{}"));
      } catch (e) {
        resolve({});
      }
    });
  });
}

const PAGE = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bot Kahoot</title>
<style>
  :root { --bg:#f6f4ff; --card:#ffffff; --text:#1d1b2e; --muted:#6b6880; --line:#e3e0f0; --accent:#6b3fd4; --ok:#1f9d55; --warn:#d9822b; --err:#d23a4a; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#14121f; --card:#1e1b2e; --text:#f1eff9; --muted:#a19dbb; --line:#322e48; --accent:#8c6bf0; }
  }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font-family: system-ui, -apple-system, "Segoe UI", sans-serif; padding: 20px 16px 40px; }
  main { max-width: 440px; margin: 0 auto; }
  h1 { font-size: 22px; margin: 4px 0 16px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:16px; padding:18px; }
  label { display:block; font-size:13px; color:var(--muted); margin: 14px 0 6px; }
  label:first-of-type { margin-top: 0; }
  input { width:100%; font-size:17px; padding:12px 14px; border-radius:12px; border:1px solid var(--line); background:var(--bg); color:var(--text); }
  input:focus { outline: 2px solid var(--accent); border-color: transparent; }
  .row { display:flex; gap:10px; margin-top:18px; }
  button { flex:1; font-size:17px; font-weight:600; padding:13px; border-radius:12px; border:0; cursor:pointer; }
  #go { background:var(--accent); color:#fff; }
  #stop { background:transparent; color:var(--text); border:1px solid var(--line); }
  button:disabled { opacity:.4; cursor:default; }
  #msg { color:var(--err); font-size:14px; min-height:20px; margin-top:12px; }
  .status { display:flex; align-items:center; gap:10px; margin: 20px 0 8px; font-size:14px; color:var(--muted); }
  .chip { padding:4px 12px; border-radius:999px; font-weight:600; font-size:13px; color:#fff; background:var(--muted); }
  .chip.connecting { background:var(--warn); }
  .chip.joined, .chip.playing { background:var(--ok); }
  .chip.error { background:var(--err); }
  #log { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:10px 12px; font-family: ui-monospace, Menlo, monospace; font-size:12.5px; max-height:260px; overflow:auto; min-height:48px; }
  #log div { padding:2px 0; white-space:pre-wrap; }
  .hint { font-size:12px; color:var(--muted); margin-top:6px; }
</style>
</head>
<body>
<main>
  <h1>Bot Kahoot</h1>
  <div class="card">
    <label for="pin">PIN de la partie</label>
    <input id="pin" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="1234567">

    <label for="name">Nom du bot</label>
    <input id="name" maxlength="15" autocomplete="off" autocapitalize="off" autocorrect="off" placeholder="MonBot">

    <label for="quiz">Quiz (lien ou ID)</label>
    <input id="quiz" autocomplete="off" autocapitalize="off" autocorrect="off" placeholder="https://create.kahoot.it/details/...">
    <div class="hint">Le nom et le quiz sont mémorisés pour la prochaine fois.</div>

    <div class="row">
      <button id="go">Lancer</button>
      <button id="stop" disabled>Arrêter</button>
    </div>
    <div id="msg"></div>
  </div>

  <div class="status"><span>État :</span><span id="chip" class="chip">Inactif</span></div>
  <div id="log"></div>
</main>

<script>
  var $ = function (id) { return document.getElementById(id); };
  var store = {
    get: function (k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  $("name").value = store.get("kb_name");
  $("quiz").value = store.get("kb_quiz");

  var labels = { idle: "Inactif", connecting: "Connexion…", joined: "Dans la partie", playing: "En jeu", error: "Erreur" };

  function post(path, body) {
    return fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    }).then(function (r) { return r.json(); });
  }

  function refresh() {
    fetch("/status").then(function (r) { return r.json(); }).then(function (s) {
      $("chip").textContent = labels[s.status] || s.status;
      $("chip").className = "chip " + s.status;
      var active = s.status === "connecting" || s.status === "joined" || s.status === "playing";
      $("go").disabled = active;
      $("stop").disabled = !active;
      var box = $("log");
      box.textContent = "";
      s.logs.slice().reverse().forEach(function (line) {
        var d = document.createElement("div");
        d.textContent = line;
        box.appendChild(d);
      });
    }).catch(function () {});
  }

  $("go").onclick = function () {
    var pin = $("pin").value.trim();
    var name = $("name").value.trim();
    var quiz = $("quiz").value.trim();
    if (!pin || !name || !quiz) { $("msg").textContent = "Remplis les trois champs."; return; }
    store.set("kb_name", name);
    store.set("kb_quiz", quiz);
    $("msg").textContent = "";
    post("/start", { pin: pin, name: name, quiz: quiz }).then(function (r) {
      if (r.error) $("msg").textContent = r.error;
      refresh();
    });
  };

  $("stop").onclick = function () { post("/stop").then(refresh); };

  refresh();
  setInterval(refresh, 1500);
</script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };

  if (req.method === "GET" && req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(PAGE);
  }

  if (req.method === "GET" && req.url === "/status") {
    return send(200, { status: state.status, logs: state.logs });
  }

  if (req.method === "POST" && req.url === "/start") {
    const body = await readBody(req);
    const pin = String(body.pin || "").replace(/\D/g, "");
    const name = String(body.name || "").trim();
    const match = String(body.quiz || "").match(UUID_RE);

    if (client) return send(409, { error: "Un bot est déjà actif. Arrête-le d'abord." });
    if (!pin) return send(400, { error: "PIN invalide." });
    if (!name) return send(400, { error: "Il faut un nom pour le bot." });
    if (!match) return send(400, { error: "ID du quiz introuvable. Colle le lien du quiz ou son ID." });

    startBot(pin, name, match[0].toLowerCase()); // tourne en arrière-plan
    return send(200, { ok: true });
  }

  if (req.method === "POST" && req.url === "/stop") {
    if (client) {
      try {
        client.leave();
      } catch (e) {}
      client = null;
    }
    state.status = "idle";
    log("Bot arrêté.");
    return send(200, { ok: true });
  }

  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("Appli prête : http://localhost:" + PORT);
});
