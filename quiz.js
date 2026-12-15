/**
 * โมดูลจัดการ Flashcards และ Quiz เบื้องต้น
 * อ่านข้อมูลผ่าน getFlashcards / getQuizzes และบันทึกความก้าวหน้าลง store
 */
let filteredCards = [];
let filteredQuizzes = [];
let currentCardIdx = 0;
let isCardFlipped = false;

function applyStudyFilters(chapterKey = "all", subject = "all") {
  const baseCards = typeof getFlashcards === "function"
    ? getFlashcards(chapterKey)
    : (currentBundle?.flashcards || []);

  const baseQuizzes = typeof getQuizzes === "function"
    ? getQuizzes(chapterKey)
    : (currentBundle?.quizzes || []);

  filteredCards = baseCards.filter((c) => subject === "all" || c.subject === subject);
  filteredQuizzes = baseQuizzes.filter((q) => subject === "all" || q.subject === subject);
  currentCardIdx = 0;
  isCardFlipped = false;
}

function markFlashcardStatus(cardId, status) {
  if (!cardId || typeof store === "undefined") return;
  store.set(`flashcards.${cardId}`, status);
}

function recordQuizScore(chapterKey, score, total) {
  if (!chapterKey || typeof store === "undefined") return;
  const prev = store.get(`quizBest.${chapterKey}`, null);
  if (!prev || score >= prev.score) {
    store.set(`quizBest.${chapterKey}`, {
      score,
      total,
      at: Date.now()
    });
  }
}

window.studyModule = {
  applyStudyFilters,
  markFlashcardStatus,
  recordQuizScore,
  getFilteredCards: () => filteredCards,
  getFilteredQuizzes: () => filteredQuizzes
};
