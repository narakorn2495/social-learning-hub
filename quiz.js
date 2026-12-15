const STUDY_CACHE_KEY = "social_hub_study_bundle_v1";
const STUDY_CACHE_TTL_MS = 15 * 60 * 1000;

let studyFlashcards = [];
let studyQuizzes = [];
let filteredCards = [];
let filteredQuizzes = [];
let currentCardIdx = 0;
let isCardFlipped = false;

function readStudyCache() {
  try {
    const raw = localStorage.getItem(STUDY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.savedAt > STUDY_CACHE_TTL_MS) {
      localStorage.removeItem(STUDY_CACHE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStudyCache(payload) {
  try {
    localStorage.setItem(STUDY_CACHE_KEY, JSON.stringify({
      savedAt: Date.now(),
      flashcards: payload.flashcards || [],
      quizzes: payload.quizzes || []
    }));
  } catch {
    // ข้ามหากพื้นที่เต็ม
  }
}

async function loadStudyData(forceRefresh = false) {
  if (!forceRefresh) {
    const cached = readStudyCache();
    if (cached) {
      studyFlashcards = cached.flashcards;
      studyQuizzes = cached.quizzes;
      applyStudyFilters();
      return;
    }
  }

  const res = await fetch(`${GAS_WEB_APP_URL}?action=all`);
  if (!res.ok) return;
  const json = await res.json();
  studyFlashcards = Array.isArray(json.flashcards) ? json.flashcards : [];
  studyQuizzes = Array.isArray(json.quizzes) ? json.quizzes : [];
  writeStudyCache({ flashcards: studyFlashcards, quizzes: studyQuizzes });
  applyStudyFilters();
}

function applyStudyFilters() {
  const selectedSubject = document.getElementById("subjectFilter")?.value || "all";
  const selectedChapter = document.getElementById("chapterFilter")?.value || "all";

  filteredCards = studyFlashcards.filter((c) =>
    (selectedSubject === "all" || c.subject === selectedSubject) &&
    (selectedChapter === "all" || c.chapter === selectedChapter)
  );

  filteredQuizzes = studyQuizzes.filter((q) =>
    (selectedSubject === "all" || q.subject === selectedSubject) &&
    (selectedChapter === "all" || q.chapter === selectedChapter)
  );

  currentCardIdx = 0;
  isCardFlipped = false;
}

function renderFlashcardView() {
  const body = document.getElementById("studyBody");
  if (!filteredCards.length) {
    body.innerHTML = `<div class="p-6 text-center text-sm text-slate-500">ยังไม่มีการ์ดทบทวนในหมวดที่เลือก (เพิ่มได้ที่แท็บ flashcards ใน Google Sheet)</div>`;
    return;
  }

  const card = filteredCards[currentCardIdx];
  body.innerHTML = `
    <div class="text-xs font-semibold text-indigo-600">
      ${card.subject || ""} ${card.grade ? `(${card.grade})` : ""} • ${card.chapter || ""} • การ์ดที่ ${currentCardIdx + 1}/${filteredCards.length}
    </div>
    <div onclick="toggleCardFlip()" class="cursor-pointer min-h-[180px] p-6 rounded-2xl bg-slate-50 border-2 border-dashed border-indigo-200 flex flex-col justify-center items-center text-center space-y-3">
      <p class="text-base sm:text-lg font-bold text-slate-900 whitespace-pre-line">${isCardFlipped ? card.back : card.front}</p>
      <span class="text-xs text-slate-400">${isCardFlipped ? "แตะเพื่อดูด้านหน้า" : "แตะเพื่อดูคำเฉลย"}</span>
    </div>
    <div class="flex justify-between gap-2">
      <button onclick="prevFlashcard()" class="px-4 py-2 text-sm rounded-xl border border-slate-300 hover:bg-slate-50">ก่อนหน้า</button>
      <button onclick="nextFlashcard()" class="px-4 py-2 text-sm rounded-xl bg-indigo-600 text-white hover:bg-indigo-700">การ์ดถัดไป</button>
    </div>
  `;
}

function toggleCardFlip() {
  isCardFlipped = !isCardFlipped;
  renderFlashcardView();
}

function nextFlashcard() {
  if (!filteredCards.length) return;
  currentCardIdx = (currentCardIdx + 1) % filteredCards.length;
  isCardFlipped = false;
  renderFlashcardView();
}

function prevFlashcard() {
  if (!filteredCards.length) return;
  currentCardIdx = (currentCardIdx - 1 + filteredCards.length) % filteredCards.length;
  isCardFlipped = false;
  renderFlashcardView();
}

function renderQuizView() {
  const body = document.getElementById("studyBody");
  if (!filteredQuizzes.length) {
    body.innerHTML = `<div class="p-6 text-center text-sm text-slate-500">ยังไม่มีแบบทดสอบในหมวดที่เลือก (เพิ่มได้ที่แท็บ quizzes ใน Google Sheet)</div>`;
    return;
  }

  body.innerHTML = filteredQuizzes.map((q, qIdx) => `
    <div class="p-4 rounded-xl border border-slate-200 space-y-2">
      <div class="text-xs font-semibold text-indigo-600">${q.subject || ""} • ${q.chapter || ""}</div>
      <p class="text-sm font-bold text-slate-900">${qIdx + 1}. ${q.question}</p>
      <div class="space-y-1.5">
        ${(q.choices || []).map((choice, cIdx) => `
          <button onclick="gradeQuizQuestion(${qIdx}, ${cIdx}, this)" class="w-full text-left px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 hover:bg-slate-50 transition">
            ${choice}
          </button>
        `).join("")}
      </div>
      <p id="quizResult-${qIdx}" class="text-xs font-medium text-slate-600 pt-1"></p>
    </div>
  `).join("");
}

function gradeQuizQuestion(qIdx, selectedIdx, btnEl) {
  const q = filteredQuizzes[qIdx];
  const resultEl = document.getElementById(`quizResult-${qIdx}`);
  if (selectedIdx === q.answerIndex) {
    btnEl.classList.add("bg-emerald-50", "border-emerald-400", "text-emerald-900");
    resultEl.textContent = "ถูกต้องครับ";
  } else {
    btnEl.classList.add("bg-rose-50", "border-rose-400", "text-rose-900");
    resultEl.textContent = `ยังไม่ตรงนะครับ คำตอบที่ถูกต้องคือ: ${q.choices[q.answerIndex]}`;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  loadStudyData(false);

  const studyModal = document.getElementById("studyModal");
  const tabFlash = document.getElementById("tabFlashcard");
  const tabQuiz = document.getElementById("tabQuiz");

  document.getElementById("btnOpenStudy").addEventListener("click", async () => {
    await loadStudyData(false);
    studyModal.classList.remove("hidden");
    studyModal.classList.add("flex");
    renderFlashcardView();
  });

  document.getElementById("closeStudy").addEventListener("click", () => {
    studyModal.classList.add("hidden");
    studyModal.classList.remove("flex");
  });

  tabFlash.addEventListener("click", () => {
    tabFlash.className = "px-3 py-1.5 text-xs sm:text-sm rounded-lg bg-indigo-600 text-white";
    tabQuiz.className = "px-3 py-1.5 text-xs sm:text-sm rounded-lg bg-slate-100 text-slate-700";
    renderFlashcardView();
  });

  tabQuiz.addEventListener("click", () => {
    tabQuiz.className = "px-3 py-1.5 text-xs sm:text-sm rounded-lg bg-indigo-600 text-white";
    tabFlash.className = "px-3 py-1.5 text-xs sm:text-sm rounded-lg bg-slate-100 text-slate-700";
    renderQuizView();
  });

  ["subjectFilter", "chapterFilter"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", applyStudyFilters);
  });

  document.getElementById("btnRefresh")?.addEventListener("click", async () => {
    localStorage.removeItem(STUDY_CACHE_KEY);
    await loadStudyData(true);
  });
});
