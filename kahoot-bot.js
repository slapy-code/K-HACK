// kahoot-bot.js
// Usage : node kahoot-bot.js <PIN> <NOM_DU_BOT> <QUIZ_ID>
//
// Le QUIZ_ID est l'identifiant (UUID) du quiz, visible dans l'URL du quiz :
//   https://create.kahoot.it/details/<QUIZ_ID>
// Le quiz doit être accessible (le tien, ou un quiz public).

const Kahoot = require("kahoot.js-latest");

const [pin, name, quizId] = process.argv.slice(2);

if (!pin || !name || !quizId) {
  console.log("Usage : node kahoot-bot.js <PIN> <NOM_DU_BOT> <QUIZ_ID>");
  process.exit(1);
}

// Récupère les questions du quiz et repère les bonnes réponses.
async function loadAnswers(id) {
  const res = await fetch(`https://create.kahoot.it/rest/kahoots/${id}`);
  if (!res.ok) {
    throw new Error(
      `Impossible de charger le quiz (HTTP ${res.status}). Vérifie l'ID et que le quiz est accessible.`
    );
  }
  const data = await res.json();
  return data.questions.map((q) => ({
    type: q.type,
    correct: (q.choices || [])
      .map((c, i) => (c.correct ? i : -1))
      .filter((i) => i >= 0),
  }));
}

(async () => {
  let answers;
  try {
    answers = await loadAnswers(quizId);
    console.log(`Quiz chargé : ${answers.length} questions.`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  const client = new Kahoot();
  let counter = -1; // secours si l'index de la question n'est pas fourni

  client.on("Joined", () => {
    console.log(`✅ "${name}" a rejoint la partie ${pin}`);
  });

  client.on("QuestionStart", (question) => {
    counter++;
    const idx = Number.isInteger(question.index) ? question.index : counter;
    const a = answers[idx];

    if (!a || a.correct.length === 0) {
      console.log(`Question ${idx + 1} : type "${a ? a.type : "?"}" non géré, je passe.`);
      return;
    }

    try {
      if (a.type === "multiple_select_quiz") {
        question.answer(a.correct); // plusieurs bonnes réponses
      } else {
        question.answer(a.correct[0]);
      }
      console.log(`Question ${idx + 1} : réponse envoyée.`);
    } catch (err) {
      console.error(`Question ${idx + 1} : erreur d'envoi`, err.message);
    }
  });

  client.on("QuestionEnd", (q) => {
    console.log(q.correct ? "  ✔ Bonne réponse" : "  ✘ Mauvaise réponse");
  });

  client.on("Disconnect", (reason) => {
    console.log("Déconnecté :", reason);
    process.exit(0);
  });

  client.join(pin, name).catch((err) => {
    console.error("Impossible de rejoindre la partie :", err);
    process.exit(1);
  });
})();
