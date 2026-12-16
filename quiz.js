/**
 * โมดูลแท็บแบบทดสอบ (Quiz) ในหน้าบท
 *
 * [ข้อสังเกตสำคัญด้านความปลอดภัย]
 * เฉลยอยู่ใน bundle ที่เบราว์เซอร์ จึงเหมาะกับการทบทวนเท่านั้น ห้ามนำไปใช้เก็บคะแนนจริง
 */
(function initQuizModule(global) {
  const CHOICE_LABELS = ["ก", "ข", "ค", "ง", "จ", "ฉ"];
  const THAI_INDEX_MAP = { "ก": 0, "ข": 1, "ค": 2, "ง": 3, "จ": 4, "ฉ": 5 };
  const EN_INDEX_MAP = { "a": 0, "b": 1, "c": 2, "d": 3, "e": 4, "f": 5 };

  let mountEl = null;
  let bypassLeaveGuardOnce = false;

  let quizSession = {
    courseKey: "",
    chapterIndex: 0,
    chapterKey: "",
    chapterTitle: "",
    allQuestions: [],
    activeQuestions: [],
    preparedChoicesByIndex: [],
    answersByIndex: {},
    currentIndex: 0,
    isFinished: false,
    shuffleChoices: false,
    theme: null,
    onReviewMaterial: null
  };

  function safeEscape(str) {
    if (typeof global.escapeHtml === "function") {
      return global.escapeHtml(str);
    }
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeTheme(courseKey) {
    if (quizSession.theme && typeof quizSession.theme === "object") {
      return quizSession.theme;
    }
    if (typeof global.getCourseTheme === "function") {
      return global.getCourseTheme(courseKey);
    }
    return {
      accentBg: "bg-blue-600 hover:bg-blue-700 text-white",
      accentText: "text-blue-700 dark:text-blue-300",
      accentBorder: "border-blue-500/50",
      accentSoftBg: "bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200 border-blue-200 dark:border-blue-800",
      ring: "ring-blue-500"
    };
  }

  function getQuestionType(q) {
    const rawType = String(q?.type || "").trim().toLowerCase();
    if (!rawType) return "mcq";
    if (rawType === "tf" || rawType === "true_false" || rawType === "truefalse") return "tf";
    return rawType;
  }

  function getQuestionExplanation(q) {
    return String(
      q?.explanation ??
      q?.reason ??
      q?.rationale ??
      q?.note ??
      ""
    ).trim();
  }

  function getQuestionMaterialRef(q) {
    return String(
      q?.material_id ??
      q?.materialId ??
      q?.ref_material_id ??
      q?.media_id ??
      q?.drive_id ??
      ""
    ).trim();
  }

  function resolveCorrectIndex(question, choiceCount) {
    const maxIdx = Math.max(0, choiceCount - 1);

    if (Number.isInteger(question?.answerIndex) && question.answerIndex >= 0 && question.answerIndex <= maxIdx) {
      return question.answerIndex;
    }

    const raw = question?.correct_index;
    if (typeof raw === "number" && Number.isFinite(raw)) {
      const idx = Math.trunc(raw) - 1;
      if (idx >= 0 && idx <= maxIdx) return idx;
    }

    const str = String(raw ?? "").trim().toLowerCase();
    if (str !== "") {
      if (Object.prototype.hasOwnProperty.call(THAI_INDEX_MAP, str)) {
        const idx = THAI_INDEX_MAP[str];
        if (idx <= maxIdx) return idx;
      }
      if (Object.prototype.hasOwnProperty.call(EN_INDEX_MAP, str)) {
        const idx = EN_INDEX_MAP[str];
        if (idx <= maxIdx) return idx;
      }
      const num = Number(str);
      if (Number.isFinite(num) && num >= 1) {
        const idx = Math.trunc(num) - 1;
        if (idx >= 0 && idx <= maxIdx) return idx;
      }
    }

    return 0;
  }

  function shuffleArray(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function buildPreparedChoices(question, shuffleEnabled) {
    const rawChoices = Array.isArray(question?.choices) ? question.choices : [];
    const correctIdx = resolveCorrectIndex(question, rawChoices.length);

    const mapped = rawChoices.map((text, origIdx) => ({
      text: String(text ?? ""),
      origIdx,
      isCorrect: origIdx === correctIdx
    }));

    return shuffleEnabled ? shuffleArray(mapped) : mapped;
  }

  function prepareAllChoices() {
    quizSession.preparedChoicesByIndex = quizSession.activeQuestions.map((q) =>
      buildPreparedChoices(q, quizSession.shuffleChoices)
    );
  }

  function hasInProgressAttempt() {
    if (quizSession.isFinished || quizSession.activeQuestions.length === 0) return false;
    return Object.keys(quizSession.answersByIndex).length > 0;
  }

  function confirmLeaveIfInProgress(onProceed) {
    if (!hasInProgressAttempt() || bypassLeaveGuardOnce) {
      bypassLeaveGuardOnce = false;
      onProceed();
      return;
    }

    const ok = global.confirm("คุณกำลังทำแบบทดสอบค้างอยู่ หากออกตอนนี้คำตอบในรอบนี้จะหายไป ยืนยันที่จะออกหรือไม่?");
    if (ok) {
      bypassLeaveGuardOnce = true;
      onProceed();
    }
  }

  function readBestMap() {
    try {
      if (typeof global.store !== "undefined" && typeof global.store.get === "function") {
        const map = global.store.get("quizBest", {});
        return map && typeof map === "object" ? map : {};
      }
    } catch {
      // ข้าม
    }
    return {};
  }

  function saveQuizScoreToStore(score, total) {
    if (!quizSession.chapterKey) return;
    try {
      if (typeof global.store !== "undefined" && typeof global.store.set === "function") {
        const allBest = { ...readBestMap() };
        const prev = allBest[quizSession.chapterKey] || null;
        const prevBest = prev && typeof prev.score === "number" ? prev.score : 0;
        const bestScore = Math.max(prevBest, score);
        const now = Date.now();

        allBest[quizSession.chapterKey] = {
          score: bestScore,
          bestScore,
          latestScore: score,
          total,
          at: now,
          latestAt: now
        };
        global.store.set("quizBest", allBest);
      }
    } catch (err) {
      console.warn("บันทึกคะแนน Quiz ลง store ไม่สำเร็จ:", err);
    }
  }

  function finishQuizAndSave() {
    const total = quizSession.activeQuestions.length;
    let correctCount = 0;
    for (let i = 0; i < total; i++) {
      if (quizSession.answersByIndex[i]?.isCorrect) {
        correctCount += 1;
      }
    }
    saveQuizScoreToStore(correctCount, total);
    quizSession.isFinished = true;
    render();
  }

  function handleSelectChoice(choiceIdx) {
    const qIdx = quizSession.currentIndex;
    if (quizSession.answersByIndex[qIdx]) return;

    const choices = quizSession.preparedChoicesByIndex[qIdx] || [];
    const chosen = choices[choiceIdx];
    if (!chosen) return;

    quizSession.answersByIndex[qIdx] = {
      selectedChoiceIdx: choiceIdx,
      isCorrect: Boolean(chosen.isCorrect)
    };

    render();
  }

  function handleNextQuestion() {
    const total = quizSession.activeQuestions.length;
    if (total === 0) return;

    if (quizSession.currentIndex + 1 < total) {
      quizSession.currentIndex += 1;
      render();
    } else {
      finishQuizAndSave();
    }
  }

  function startFullQuiz(resetShuffle = false) {
    if (resetShuffle) quizSession.shuffleChoices = false;
    quizSession.activeQuestions = [...quizSession.allQuestions];
    quizSession.answersByIndex = {};
    quizSession.currentIndex = 0;
    quizSession.isFinished = false;
    prepareAllChoices();
    render();
  }

  function startWrongOnlyQuiz() {
    const wrongQuestions = quizSession.activeQuestions.filter(
      (_, idx) => !quizSession.answersByIndex[idx]?.isCorrect
    );
    if (!wrongQuestions.length) {
      startFullQuiz(false);
      return;
    }
    quizSession.activeQuestions = wrongQuestions;
    quizSession.answersByIndex = {};
    quizSession.currentIndex = 0;
    quizSession.isFinished = false;
    prepareAllChoices();
    render();
  }

  const questionRenderers = {
    mcq: function renderMcqQuestion(question, qIdx, theme) {
      const choices = quizSession.preparedChoicesByIndex[qIdx] || [];
      const answerRecord = quizSession.answersByIndex[qIdx] || null;
      const isAnswered = Boolean(answerRecord);
      const explanation = getQuestionExplanation(question);
      const isLastQuestion = qIdx + 1 >= quizSession.activeQuestions.length;

      const choicesHtml = choices.map((choice, cIdx) => {
        const labelChar = CHOICE_LABELS[cIdx] || String(cIdx + 1);
        const isSelected = isAnswered && answerRecord.selectedChoiceIdx === cIdx;
        const isCorrectChoice = Boolean(choice.isCorrect);

        let btnClass = `border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 ${theme.ring}`;
        let badgeClass = "bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700";
        let iconHtml = "";

        if (isAnswered) {
          if (isCorrectChoice) {
            btnClass = "border-emerald-600 dark:border-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-100 ring-2 ring-emerald-500/40";
            badgeClass = "bg-emerald-600 text-white border-emerald-600";
            iconHtml = `<span aria-label="คำตอบที่ถูกต้อง" class="ml-auto shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full bg-emerald-600 text-white text-sm font-bold">✓</span>`;
          } else if (isSelected) {
            btnClass = "border-rose-600 dark:border-rose-400 bg-rose-50 dark:bg-rose-950/60 text-rose-950 dark:text-rose-100 ring-2 ring-rose-500/40";
            badgeClass = "bg-rose-600 text-white border-rose-600";
            iconHtml = `<span aria-label="คำตอบที่เลือกผิด" class="ml-auto shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full bg-rose-600 text-white text-sm font-bold">✕</span>`;
          } else {
            btnClass = "border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 opacity-75";
          }
        }

        return `
          <button type="button"
                  data-quiz-choice="${cIdx}"
                  ${isAnswered ? "disabled aria-disabled=\"true\"" : ""}
                  class="w-full min-h-12 px-4 py-3 rounded-2xl border-2 text-left flex items-center gap-3 transition focus-visible:outline-none focus-visible:ring-2 ${btnClass} ${isAnswered ? "cursor-default" : "cursor-pointer"}">
            <span class="shrink-0 w-8 h-8 rounded-xl border font-heading text-sm font-bold flex items-center justify-center ${badgeClass}">
              ${safeEscape(labelChar)}
            </span>
            <span class="flex-1 text-base leading-snug break-words">
              ${safeEscape(choice.text)}
            </span>
            ${iconHtml}
          </button>
        `;
      }).join("");

      const feedbackBoxHtml = isAnswered ? `
        <div class="rounded-2xl border p-4 space-y-2 ${
          answerRecord.isCorrect
            ? "border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40"
            : "border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40"
        }">
          <div class="flex items-center gap-2 font-heading text-base font-bold ${
            answerRecord.isCorrect ? "text-emerald-800 dark:text-emerald-200" : "text-rose-800 dark:text-rose-200"
          }">
            <span>${answerRecord.isCorrect ? "✓ ตอบถูกต้อง" : "✕ ยังไม่ถูกต้อง"}</span>
          </div>
          ${explanation ? `
            <p class="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
              <strong class="font-semibold">คำอธิบายเฉลย:</strong> ${safeEscape(explanation)}
            </p>
          ` : `
            <p class="text-sm text-slate-600 dark:text-slate-400">
              ไม่มีคำอธิบายเพิ่มเติมสำหรับข้อนี้
            </p>
          `}
        </div>
      ` : "";

      return `
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
          <div class="space-y-1.5">
            <span class="text-xs font-semibold ${theme.accentText}">ปรนัย (เลือกคำตอบที่ถูกที่สุดเพียงข้อเดียว)</span>
            <h3 class="font-heading text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 leading-relaxed">
              ${qIdx + 1}. ${safeEscape(question.question || "")}
            </h3>
          </div>

          <div class="space-y-2.5" role="group" aria-label="ตัวเลือกคำตอบ">
            ${choicesHtml}
          </div>

          ${feedbackBoxHtml}

          <div class="pt-2 flex items-center justify-end">
            <button id="quizNextBtn" type="button"
                    ${!isAnswered ? "disabled aria-disabled=\"true\"" : ""}
                    class="w-full sm:w-auto min-h-12 px-6 py-3 rounded-xl text-base font-bold transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
                      isAnswered
                        ? `${theme.accentBg} cursor-pointer`
                        : "bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-600 cursor-not-allowed"
                    }">
              ${isLastQuestion ? "ดูผลสรุปคะแนน" : "ข้อถัดไป →"}
            </button>
          </div>
        </div>
      `;
    },

    // โครงสำหรับคำถามแบบถูก/ผิด (TF) ในอนาคต — เพิ่ม logic การเรนเดอร์ที่นี่ได้โดยไม่รื้อโครงสร้างหลัก
    tf: function renderTrueFalseQuestion(question, qIdx, theme) {
      return questionRenderers.mcq(question, qIdx, theme);
    }
  };

  function renderSummaryView(theme) {
    const questions = quizSession.activeQuestions;
    const total = questions.length;
    let score = 0;
    const wrongItems = [];

    questions.forEach((q, idx) => {
      const ans = quizSession.answersByIndex[idx];
      if (ans && ans.isCorrect) {
        score += 1;
      } else {
        const choices = quizSession.preparedChoicesByIndex[idx] || [];
        const correctChoice = choices.find((c) => c.isCorrect);
        const selectedChoice = ans && typeof ans.selectedChoiceIdx === "number"
          ? choices[ans.selectedChoiceIdx]
          : null;

        wrongItems.push({
          qIndex: idx,
          question: q,
          correctText: correctChoice ? correctChoice.text : "",
          selectedText: selectedChoice ? selectedChoice.text : "ไม่ได้ตอบ",
          explanation: getQuestionExplanation(q),
          materialRef: getQuestionMaterialRef(q)
        });
      }
    });

    const bestMap = readBestMap();
    const storedBest = bestMap[quizSession.chapterKey] || null;
    const bestScore = storedBest && typeof storedBest.score === "number" ? storedBest.score : score;

    const wrongListHtml = wrongItems.length === 0
      ? `
        <div class="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 p-5 text-center space-y-1">
          <p class="font-heading text-base font-bold text-emerald-800 dark:text-emerald-200">ยอดเยี่ยม! คุณตอบถูกครบทุกข้อในรอบนี้</p>
          <p class="text-sm text-emerald-700 dark:text-emerald-300">ไม่มีข้อผิดที่ต้องแก้ไข</p>
        </div>
      `
      : `
        <div class="space-y-3">
          <h4 class="font-heading text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
            ข้อที่ตอบผิด (${wrongItems.length} ข้อ)
          </h4>
          ${wrongItems.map((item) => `
            <article class="rounded-2xl border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-slate-900 p-4 space-y-2.5">
              <p class="font-heading text-base font-bold text-slate-900 dark:text-slate-100">
                ข้อที่ ${item.qIndex + 1}. ${safeEscape(item.question.question || "")}
              </p>
              <div class="text-sm space-y-1">
                <p class="text-rose-700 dark:text-rose-300">
                  <strong>คำตอบที่คุณเลือก:</strong> ${safeEscape(item.selectedText)}
                </p>
                <p class="text-emerald-700 dark:text-emerald-300">
                  <strong>เฉลยข้อที่ถูก:</strong> ${safeEscape(item.correctText)}
                </p>
              </div>
              ${item.explanation ? `
                <p class="text-sm text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 rounded-xl p-3 border border-slate-200 dark:border-slate-800 leading-relaxed">
                  <strong>คำอธิบาย:</strong> ${safeEscape(item.explanation)}
                </p>
              ` : ""}
              ${item.materialRef ? `
                <div class="pt-1">
                  <button type="button"
                          data-review-material="${safeEscape(item.materialRef)}"
                          class="inline-flex items-center justify-center min-h-11 px-4 rounded-xl text-sm font-semibold border ${theme.accentBorder} ${theme.accentText} hover:bg-slate-50 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
                    ทบทวนจากสื่อนี้ →
                  </button>
                </div>
              ` : ""}
            </article>
          `).join("")}
        </div>
      `;

    return `
      <div class="space-y-5">
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-4">
          <span class="inline-block text-xs font-semibold px-3 py-1 rounded-full border ${theme.accentSoftBg}">
            สรุปผลแบบทดสอบ
          </span>
          <div class="space-y-1">
            <div class="font-heading text-4xl sm:text-5xl font-bold text-slate-900 dark:text-slate-100">
              ${score}/${total}
            </div>
            <p class="text-sm text-slate-600 dark:text-slate-400">
              คะแนนสูงสุดของบทนี้: <strong class="text-slate-900 dark:text-slate-100">${bestScore}/${total}</strong>
            </p>
          </div>

          <div class="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-2">
            ${wrongItems.length > 0 ? `
              <button id="quizRetryWrongBtn" type="button"
                      class="min-h-12 px-5 py-2.5 rounded-xl text-sm font-bold bg-rose-600 hover:bg-rose-700 text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">
                ทำเฉพาะข้อที่ผิดอีกครั้ง (${wrongItems.length})
              </button>
            ` : ""}
            <button id="quizRestartAllBtn" type="button"
                    class="min-h-12 px-5 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
              ทำใหม่ทั้งหมด
            </button>
          </div>
        </div>

        ${wrongListHtml}
      </div>
    `;
  }

  function render() {
    const targetEl = mountEl || document.getElementById("quizMountHost");
    if (!targetEl) return;
    mountEl = targetEl;

    const theme = safeTheme(quizSession.courseKey);
    const total = quizSession.activeQuestions.length;

    if (total === 0) {
      mountEl.innerHTML = `
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-2">
          <p class="font-heading text-base font-bold">ยังไม่มีแบบทดสอบในบทนี้</p>
          <p class="text-sm text-slate-500">สามารถเพิ่มคำถามได้ที่แท็บ quizzes ใน Google Sheet</p>
        </div>
      `;
      return;
    }

    if (quizSession.isFinished) {
      mountEl.innerHTML = renderSummaryView(theme);
      bindSummaryEvents();
      return;
    }

    const qIdx = quizSession.currentIndex;
    const question = quizSession.activeQuestions[qIdx];
    const qType = getQuestionType(question);
    const renderer = questionRenderers[qType] || questionRenderers.mcq;

    const currentDisplayNum = qIdx + 1;
    const progressPct = Math.round((currentDisplayNum / total) * 100);

    const topBarHtml = `
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-2.5 mb-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-heading text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
            ข้อ ${currentDisplayNum}/${total}
          </span>

          <label class="inline-flex items-center gap-2 min-h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
            <input id="quizShuffleChoicesToggle" type="checkbox" ${quizSession.shuffleChoices ? "checked" : ""}
                   class="w-4 h-4 accent-blue-600 rounded" />
            <span>สุ่มลำดับตัวเลือก</span>
          </label>
        </div>

        <div class="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden" aria-hidden="true">
          <div class="h-full ${theme.accentBg} transition-all duration-200" style="width: ${progressPct}%"></div>
        </div>
      </div>
    `;

    mountEl.innerHTML = `${topBarHtml}${renderer(question, qIdx, theme)}`;
    bindQuestionEvents();
  }

  function bindQuestionEvents() {
    if (!mountEl) return;

    const shuffleToggle = document.getElementById("quizShuffleChoicesToggle");
    if (shuffleToggle) {
      shuffleToggle.addEventListener("change", () => {
        quizSession.shuffleChoices = Boolean(shuffleToggle.checked);
        prepareAllChoices();
        delete quizSession.answersByIndex[quizSession.currentIndex];
        render();
      });
    }

    mountEl.querySelectorAll("[data-quiz-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cIdx = Number.parseInt(btn.getAttribute("data-quiz-choice"), 10);
        if (!Number.isNaN(cIdx)) {
          handleSelectChoice(cIdx);
        }
      });
    });

    const nextBtn = document.getElementById("quizNextBtn");
    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        handleNextQuestion();
      });
    }
  }

  function bindSummaryEvents() {
    if (!mountEl) return;

    const retryWrongBtn = document.getElementById("quizRetryWrongBtn");
    if (retryWrongBtn) {
      retryWrongBtn.addEventListener("click", () => {
        startWrongOnlyQuiz();
      });
    }

    const restartAllBtn = document.getElementById("quizRestartAllBtn");
    if (restartAllBtn) {
      restartAllBtn.addEventListener("click", () => {
        startFullQuiz(false);
      });
    }

    mountEl.querySelectorAll("[data-review-material]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const matRef = btn.getAttribute("data-review-material") || "";
        if (typeof quizSession.onReviewMaterial === "function") {
          quizSession.onReviewMaterial(matRef);
        }
      });
    });
  }

  function mount(containerEl, {
    courseKey,
    chapterIndex,
    chapter,
    questions = [],
    theme = null,
    onReviewMaterial = null
  }) {
    unmount();
    mountEl = containerEl;
    if (!mountEl) return;

    bypassLeaveGuardOnce = false;
    quizSession = {
      courseKey,
      chapterIndex,
      chapterKey: chapter?.chapterKey || "",
      chapterTitle: chapter?.title || "",
      allQuestions: Array.isArray(questions) ? questions : [],
      activeQuestions: Array.isArray(questions) ? [...questions] : [],
      preparedChoicesByIndex: [],
      answersByIndex: {},
      currentIndex: 0,
      isFinished: false,
      shuffleChoices: false,
      theme,
      onReviewMaterial
    };

    prepareAllChoices();
    render();
  }

  function unmount() {
    if (mountEl) {
      mountEl.innerHTML = "";
    }
    mountEl = null;
    quizSession.answersByIndex = {};
    quizSession.isFinished = false;
  }

  global.quizController = {
    mount,
    unmount,
    hasInProgressAttempt,
    confirmLeaveIfInProgress
  };
})(window);
