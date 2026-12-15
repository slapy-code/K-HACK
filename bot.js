// bot.js : exécuté par GitHub Actions (voir .github/workflows/bot.yml)
// Usage : node bot.js <PIN> <NOM> <QUIZ_ID>

const Kahoot = require("kahoot.js-latest");

const [pin, name, quizId] = process.argv.slice(2);
if (!pin || !name || !quizId) {
  console.log("Usage : node bot.js <PIN> <NOM> <QUIZ_ID>");
  process.exit(1);
}

async function loadAnswers(id) {
  const res = await fetch("https://create.kahoot.it/rest/kahoots/" + id);
  if (!res.ok) throw new Error("Quiz introuvable (HTTP " + res.status + ")");
  const data = await res.json();
  return data.questions.map((q) => ({
    type: q.type,
    correct: (q.choices || []).map((c, i) => (c.correct ? i : -1)).filter((i) => i >= 0),
  }));
}

(async () => {
  let answers;
  try {
    answers = await loadAnswers(quizId);
    console.log("Quiz chargé : " + answers.length + " questions.");
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  const client = new Kahoot();
  let counter = -1;

  client.on("Joined", () => console.log('"' + name + '" a rejoint la partie ' + pin));

  client.on("QuestionStart", (question) => {
    counter++;
    const idx = Number.isInteger(question.index) ? question.index : counter;
    const a = answers[idx];
    if (!a || a.correct.length === 0) {
      console.log("Question " + (idx + 1) + " : type non géré, je passe.");
      return;
    }
    try {
      question.answer(a.type === "multiple_select_quiz" ? a.correct : a.correct[0]);
      console.log("Question " + (idx + 1) + " : réponse envoyée.");
    } catch (err) {
      console.error("Question " + (idx + 1) + " : erreur d'envoi", err.message);
    }
  });

  client.on("QuestionEnd", (q) => console.log(q && q.correct ? "  Bonne réponse" : "  Mauvaise réponse"));

  client.on("Disconnect", (reason) => {
    console.log("Déconnecté :", reason || "fin de partie");
    process.exit(0);
  });

  client.join(pin, name).catch((err) => {
    console.error("Impossible de rejoindre :", (err && (err.description || err.message)) || err);
    process.exit(1);
  });
})();
