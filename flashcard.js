/**
 * โมดูลแท็บ Flashcard ในหน้าบท
 * - แสดงการ์ดทีละใบ แตะหรือกด Space เพื่อพลิก
 * - ปัดซ้าย/ขวาบนมือถือ, ปุ่มลูกศรซ้าย/ขวาบน PC, ปุ่มก่อนหน้า/ถัดไป สำรองเสมอ
 * - ปุ่ม "ยังไม่แน่ใจ" / "จำได้" บันทึกลง store.flashcards[cardId] และไปใบถัดไปอัตโนมัติ
 * - แถบความก้าวหน้า สัดส่วนจำได้/ยังไม่แน่ใจ ปุ่มสุ่มลำดับ ตัวกรอง และหน้าสรุปเมื่อจบรอบ
 */
(function initFlashcardModule(global) {
  let mountEl = null;
  let sessionState = {
    courseKey: "",
    chapterIndex: 0,
    chapterKey: "",
    chapterTitle: "",
    allCards: [],
    deckCards: [],
    currentIndex: 0,
    isFlipped: false,
    isShuffled: false,
    filterMode: "all", // "all" | "unsure" | "unanswered"
    isFinished: false,
    theme: null,
    touchStartX: 0,
    touchStartY: 0,
    touchStartTime: 0
  };

  function getCardId(card, idx) {
    if (card && card.id != null && String(card.id).trim() !== "") {
      return String(card.id).trim();
    }
    return `${sessionState.chapterKey || "chapter"}:card:${idx}`;
  }

  function getStoredStatusMap() {
    if (typeof store === "undefined") return {};
    const map = store.get("flashcards", {});
    return map && typeof map === "object" ? map : {};
  }

  function setCardStatus(cardId, status) {
    if (!cardId || typeof store === "undefined") return;
    store.set(`flashcards.${cardId}`, status);
  }

  function clearChapterCardStatuses() {
    if (typeof store === "undefined") return;
    const currentMap = { ...getStoredStatusMap() };
    sessionState.allCards.forEach((card, idx) => {
      const cid = getCardId(card, idx);
      delete currentMap[cid];
    });
    store.set("flashcards", currentMap);
  }

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function buildDeck({ resetIndex = true, forceUnsureOnly = false } = {}) {
    const statusMap = getStoredStatusMap();
    const indexed = sessionState.allCards.map((card, rawIdx) => ({
      card,
      cardId: getCardId(card, rawIdx),
      status: statusMap[getCardId(card, rawIdx)] || null
    }));

    let filtered = indexed;
    if (forceUnsureOnly) {
      sessionState.filterMode = "unsure";
      filtered = indexed.filter((item) => item.status === "unsure");
    } else if (sessionState.filterMode === "unsure") {
      filtered = indexed.filter((item) => item.status === "unsure");
    } else if (sessionState.filterMode === "unanswered") {
      filtered = indexed.filter((item) => !item.status);
    }

    sessionState.deckCards = sessionState.isShuffled ? shuffleArray(filtered) : filtered;
    if (resetIndex) {
      sessionState.currentIndex = 0;
      sessionState.isFlipped = false;
      sessionState.isFinished = false;
    } else if (sessionState.currentIndex >= sessionState.deckCards.length) {
      sessionState.currentIndex = Math.max(0, sessionState.deckCards.length - 1);
    }
  }

  function computeStats() {
    const statusMap = getStoredStatusMap();
    const total = sessionState.allCards.length;
    let knownCount = 0;
    let unsureCount = 0;

    sessionState.allCards.forEach((card, idx) => {
      const st = statusMap[getCardId(card, idx)];
      if (st === "known") knownCount += 1;
      else if (st === "unsure") unsureCount += 1;
    });

    const unansweredCount = Math.max(0, total - knownCount - unsureCount);
    return { total, knownCount, unsureCount, unansweredCount };
  }

  function goToNextCard(autoAdvanceFromAnswer = false) {
    const len = sessionState.deckCards.length;
    if (len === 0) return;

    sessionState.isFlipped = false;

    if (sessionState.currentIndex + 1 < len) {
      sessionState.currentIndex += 1;
      render();
    } else if (autoAdvanceFromAnswer) {
      sessionState.isFinished = true;
      render();
    } else {
      // ปุ่ม "ถัดไป" เมื่ออยู่ใบสุดท้ายให้วนกลับไปใบแรก
      sessionState.currentIndex = 0;
      render();
    }
  }

  function goToPrevCard() {
    const len = sessionState.deckCards.length;
    if (len === 0) return;

    sessionState.isFlipped = false;
    if (sessionState.isFinished) {
      sessionState.isFinished = false;
      sessionState.currentIndex = Math.max(0, len - 1);
    } else if (sessionState.currentIndex > 0) {
      sessionState.currentIndex -= 1;
    } else {
      sessionState.currentIndex = len - 1;
    }
    render();
  }

  function toggleFlipCard() {
    if (sessionState.isFinished || sessionState.deckCards.length === 0) return;
    sessionState.isFlipped = !sessionState.isFlipped;
    render();
  }

  function handleAnswer(status) {
    if (sessionState.isFinished || sessionState.deckCards.length === 0) return;
    const currentItem = sessionState.deckCards[sessionState.currentIndex];
    if (!currentItem) return;

    setCardStatus(currentItem.cardId, status);
    currentItem.status = status;
    goToNextCard(true);
  }

  function renderSummaryView(stats) {
    const pctKnown = stats.total > 0 ? Math.round((stats.knownCount / stats.total) * 100) : 0;
    const theme = sessionState.theme || getCourseTheme(sessionState.courseKey);

    return `
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-5">
        <div class="space-y-1.5">
          <span class="inline-block text-xs font-semibold px-3 py-1 rounded-full border ${theme.accentSoftBg}">
            จบรอบทบทวนแล้ว
          </span>
          <h3 class="font-heading text-xl font-bold text-slate-900 dark:text-slate-100">
            สรุปผลการทบทวน Flashcard
          </h3>
          <p class="text-sm text-slate-600 dark:text-slate-400">
            บทเรียน: ${escapeHtml(sessionState.chapterTitle)}
          </p>
        </div>

        <div class="grid grid-cols-3 gap-2.5 max-w-md mx-auto text-center">
          <div class="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-3">
            <div class="font-heading text-xl font-bold text-emerald-700 dark:text-emerald-300">${stats.knownCount}</div>
            <div class="text-xs text-emerald-800 dark:text-emerald-200">จำได้</div>
          </div>
          <div class="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 p-3">
            <div class="font-heading text-xl font-bold text-amber-700 dark:text-amber-300">${stats.unsureCount}</div>
            <div class="text-xs text-amber-800 dark:text-amber-200">ยังไม่แน่ใจ</div>
          </div>
          <div class="rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-3">
            <div class="font-heading text-xl font-bold text-slate-800 dark:text-slate-200">${stats.unansweredCount}</div>
            <div class="text-xs text-slate-600 dark:text-slate-400">ยังไม่ตอบ</div>
          </div>
        </div>

        <p class="text-sm font-medium text-slate-700 dark:text-slate-300">
          ความก้าวหน้ารวมในบทนี้: จำได้ ${stats.knownCount}/${stats.total} ใบ (${pctKnown}%)
        </p>

        <div class="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-1">
          <button id="fcReviewUnsureBtn" type="button"
                  ${stats.unsureCount === 0 ? "disabled" : ""}
                  class="min-h-11 px-5 py-2.5 rounded-xl text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    stats.unsureCount === 0
                      ? "bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-600 cursor-not-allowed"
                      : "bg-amber-500 hover:bg-amber-600 text-white"
                  }">
            ทบทวนเฉพาะที่ยังไม่แน่ใจ (${stats.unsureCount})
          </button>

          <button id="fcRestartAllBtn" type="button"
                  class="min-h-11 px-5 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            เริ่มใหม่ทั้งหมด
          </button>
        </div>
      </div>
    `;
  }

  function render() {
    if (!mountEl) return;

    const theme = sessionState.theme || getCourseTheme(sessionState.courseKey);
    const stats = computeStats();
    const deck = sessionState.deckCards;
    const totalInDeck = deck.length;
    const progressCurrent = totalInDeck > 0 ? Math.min(sessionState.currentIndex + 1, totalInDeck) : 0;
    const progressPercent = totalInDeck > 0 ? Math.round((progressCurrent / totalInDeck) * 100) : 0;

    const filterButtons = [
      { key: "all", label: "ทั้งหมด" },
      { key: "unsure", label: "เฉพาะที่ยังไม่แน่ใจ" },
      { key: "unanswered", label: "ยังไม่เคยตอบ" }
    ];

    const controlsBarHtml = `
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3">
        <!-- แถบความก้าวหน้าและสัดส่วนจำได้/ยังไม่แน่ใจ -->
        <div class="space-y-1.5">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <span class="font-bold text-slate-900 dark:text-slate-100">
              ความก้าวหน้าชุดนี้: ${progressCurrent}/${totalInDeck}
            </span>
            <span class="text-slate-600 dark:text-slate-400">
              จำได้ <strong class="text-emerald-700 dark:text-emerald-300">${stats.knownCount}</strong> •
              ยังไม่แน่ใจ <strong class="text-amber-700 dark:text-amber-300">${stats.unsureCount}</strong> •
              ทั้งหมด ${stats.total} ใบ
            </span>
          </div>
          <div class="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden" aria-hidden="true">
            <div class="h-full ${theme.accentBg} transition-all duration-200" style="width: ${progressPercent}%"></div>
          </div>
        </div>

        <!-- ตัวกรองสถานะ + ปุ่มสลับสุ่มลำดับ -->
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="ตัวกรองการ์ดทบทวน">
            ${filterButtons.map((fb) => {
              const active = sessionState.filterMode === fb.key;
              return `
                <button type="button" data-fc-filter="${fb.key}"
                        class="min-h-11 px-3 rounded-xl text-xs sm:text-sm font-medium border transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
                          active
                            ? `${theme.accentBg} border-transparent`
                            : "border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }">
                  ${escapeHtml(fb.label)}
                </button>
              `;
            }).join("")}
          </div>

          <button id="fcShuffleToggleBtn" type="button" aria-pressed="${sessionState.isShuffled}"
                  class="min-h-11 px-3.5 rounded-xl text-xs sm:text-sm font-semibold border transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
                    sessionState.isShuffled
                      ? "bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700"
                      : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }">
            ${sessionState.isShuffled ? "สุ่มลำดับ: เปิดอยู่" : "สุ่มลำดับ"}
          </button>
        </div>
      </div>
    `;

    if (sessionState.isFinished) {
      mountEl.innerHTML = `<div class="space-y-4">${controlsBarHtml}${renderSummaryView(stats)}</div>`;
      bindEvents();
      return;
    }

    if (totalInDeck === 0) {
      const emptyMsg = sessionState.filterMode === "unsure"
        ? "ไม่มีการ์ดที่ทำเครื่องหมาย 'ยังไม่แน่ใจ' ในตัวกรองนี้"
        : sessionState.filterMode === "unanswered"
          ? "ตอบการ์ดในบทนี้ครบทุกใบแล้ว"
          : "ยังไม่มีการ์ดทบทวนในบทนี้";

      mountEl.innerHTML = `
        <div class="space-y-4">
          ${controlsBarHtml}
          ${renderEmptyState({
            title: emptyMsg,
            description: "ลองเปลี่ยนตัวกรองเป็น 'ทั้งหมด' หรือกดเริ่มทบทวนใหม่",
            actionLabel: "ดูการ์ดทั้งหมด",
            actionHref: `#/course/${encodeURIComponent(sessionState.courseKey)}/chapter/${sessionState.chapterIndex}/flashcards`
          })}
        </div>
      `;
      bindEvents();
      const showAllBtn = mountEl.querySelector('[data-fc-filter="all"]');
      if (showAllBtn && sessionState.filterMode !== "all") {
        showAllBtn.click();
      }
      return;
    }

    const activeItem = deck[sessionState.currentIndex];
    const card = activeItem.card;
    const sideLabel = sessionState.isFlipped ? "ด้านหลัง (คำเฉลย)" : "ด้านหน้า (คำถาม)";
    const textToShow = sessionState.isFlipped ? card.back : card.front;
    const statusBadge = activeItem.status === "known"
      ? `<span class="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200">จำได้แล้ว</span>`
      : activeItem.status === "unsure"
        ? `<span class="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200">ยังไม่แน่ใจ</span>`
        : `<span class="text-xs font-medium px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">ยังไม่เคยตอบ</span>`;

    const cardAriaLabel = `แฟลชการ์ดใบที่ ${progressCurrent} จาก ${totalInDeck} กำลังแสดง${sessionState.isFlipped ? "ด้านหลัง" : "ด้านหน้า"} แตะหรือกด Space เพื่อพลิกการ์ด`;

    mountEl.innerHTML = `
      <div class="space-y-4">
        ${controlsBarHtml}

        <!-- การ์ดใบเดียวต่อหน้าจอ (เป็นปุ่ม button เพื่อการเข้าถึงและคีย์บอร์ด + scroll ได้เมื่อข้อความยาว) -->
        <div id="fcSwipeArea" class="space-y-3">
          <button id="fcFlipButton" type="button"
                  aria-label="${escapeHtml(cardAriaLabel)}"
                  aria-pressed="${sessionState.isFlipped}"
                  class="w-full text-left rounded-2xl border-2 ${
                    sessionState.isFlipped
                      ? "border-emerald-500/70 dark:border-emerald-400/70 bg-emerald-50/40 dark:bg-slate-900"
                      : `${theme.accentBorder} bg-white dark:bg-slate-900`
                  } p-5 sm:p-7 min-h-[240px] max-h-[55vh] flex flex-col justify-between gap-4 shadow-sm transition duration-200 focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
            <div class="flex items-center justify-between gap-2 w-full shrink-0">
              <span class="text-xs font-bold uppercase tracking-wide ${sessionState.isFlipped ? "text-emerald-700 dark:text-emerald-300" : theme.accentText}">
                ${escapeHtml(sideLabel)}
              </span>
              ${statusBadge}
            </div>

            <!-- ส่วนเนื้อหาการ์ดที่ scroll ภายในได้หากข้อความยาว ไม่ล้นจอ -->
            <div class="flex-1 w-full overflow-y-auto pr-1 flex items-center justify-center my-auto">
              <p class="w-full text-center font-heading text-lg sm:text-2xl font-bold text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-line break-words">
                ${escapeHtml(textToShow || "")}
              </p>
            </div>

            <div class="w-full pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 shrink-0">
              <span>แตะการ์ดหรือกด Space เพื่อพลิก</span>
              <span class="hidden sm:inline">ใช้ปุ่ม ← / → เปลี่ยนใบ • ปัดซ้าย/ขวาบนมือถือ</span>
            </div>
          </button>

          <!-- ปุ่มสำรอง ก่อนหน้า / ถัดไป เสมอ -->
          <div class="flex items-center justify-between gap-3">
            <button id="fcPrevBtn" type="button"
                    class="min-h-11 px-4 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
              ← ก่อนหน้า
            </button>
            <span class="text-xs font-medium text-slate-500 dark:text-slate-400">
              ใบที่ ${progressCurrent} / ${totalInDeck}
            </span>
            <button id="fcNextBtn" type="button"
                    class="min-h-11 px-4 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
              ถัดไป →
            </button>
          </div>

          <!-- ปุ่มล่าง 2 ปุ่มใหญ่: "ยังไม่แน่ใจ" / "จำได้" -->
          <div class="grid grid-cols-2 gap-3 pt-1">
            <button id="fcUnsureBtn" type="button"
                    class="min-h-12 py-3 px-4 rounded-2xl text-base font-bold bg-amber-500 hover:bg-amber-600 active:scale-[0.99] text-white shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
              ยังไม่แน่ใจ
            </button>
            <button id="fcKnownBtn" type="button"
                    class="min-h-12 py-3 px-4 rounded-2xl text-base font-bold bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
              จำได้
            </button>
          </div>
        </div>
      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    if (!mountEl) return;

    const flipBtn = document.getElementById("fcFlipButton");
    if (flipBtn) {
      flipBtn.addEventListener("click", () => {
        toggleFlipCard();
      });
    }

    const prevBtn = document.getElementById("fcPrevBtn");
    if (prevBtn) {
      prevBtn.addEventListener("click", () => {
        goToPrevCard();
      });
    }

    const nextBtn = document.getElementById("fcNextBtn");
    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        goToNextCard(false);
      });
    }

    const unsureBtn = document.getElementById("fcUnsureBtn");
    if (unsureBtn) {
      unsureBtn.addEventListener("click", () => {
        handleAnswer("unsure");
      });
    }

    const knownBtn = document.getElementById("fcKnownBtn");
    if (knownBtn) {
      knownBtn.addEventListener("click", () => {
        handleAnswer("known");
      });
    }

    const shuffleBtn = document.getElementById("fcShuffleToggleBtn");
    if (shuffleBtn) {
      shuffleBtn.addEventListener("click", () => {
        sessionState.isShuffled = !sessionState.isShuffled;
        buildDeck({ resetIndex: true });
        render();
      });
    }

    mountEl.querySelectorAll("[data-fc-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextFilter = btn.getAttribute("data-fc-filter") || "all";
        sessionState.filterMode = nextFilter;
        buildDeck({ resetIndex: true });
        render();
      });
    });

    const reviewUnsureBtn = document.getElementById("fcReviewUnsureBtn");
    if (reviewUnsureBtn) {
      reviewUnsureBtn.addEventListener("click", () => {
        sessionState.isFinished = false;
        buildDeck({ resetIndex: true, forceUnsureOnly: true });
        render();
      });
    }

    const restartAllBtn = document.getElementById("fcRestartAllBtn");
    if (restartAllBtn) {
      restartAllBtn.addEventListener("click", () => {
        clearChapterCardStatuses();
        sessionState.filterMode = "all";
        sessionState.isFinished = false;
        buildDeck({ resetIndex: true });
        render();
      });
    }

    // รองรับการปัดซ้าย/ขวาบนมือถือ
    const swipeArea = document.getElementById("fcSwipeArea");
    if (swipeArea) {
      swipeArea.addEventListener("touchstart", (e) => {
        if (!e.touches || e.touches.length === 0) return;
        sessionState.touchStartX = e.touches[0].clientX;
        sessionState.touchStartY = e.touches[0].clientY;
        sessionState.touchStartTime = Date.now();
      }, { passive: true });

      swipeArea.addEventListener("touchend", (e) => {
        if (!e.changedTouches || e.changedTouches.length === 0) return;
        const dx = e.changedTouches[0].clientX - sessionState.touchStartX;
        const dy = e.changedTouches[0].clientY - sessionState.touchStartY;
        const elapsed = Date.now() - sessionState.touchStartTime;

        // ปัดแนวนอนชัดเจน (>= 60px) และไม่ใช่มุมเลื่อนแนวตั้งหรือช้าเกินไป
        if (elapsed < 700 && Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          if (dx < 0) {
            goToNextCard(false);
          } else {
            goToPrevCard();
          }
        }
      }, { passive: true });
    }
  }

  function handleKeyDown(e) {
    if (!mountEl || sessionState.isFinished) return;
    // ไม่ดักคีย์บอร์ดหากกำลังพิมพ์ในช่องค้นหาหรือ input
    const activeTag = document.activeElement?.tagName?.toLowerCase();
    if (activeTag === "input" || activeTag === "textarea" || activeTag === "select") return;
    if (window.mediaPreview && typeof window.mediaPreview.isOpen === "function" && window.mediaPreview.isOpen()) return;

    if (e.key === "ArrowLeft") {
      e.preventDefault();
      goToPrevCard();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      goToNextCard(false);
    } else if (e.key === " " || e.code === "Space") {
      // หากโฟกัสอยู่ที่ปุ่มอื่น (เช่น ปุ่มจำได้/ยังไม่แน่ใจ) ให้ปุ่มนั้นทำงานตามปกติ
      if (activeTag === "button" && document.activeElement?.id !== "fcFlipButton") {
        return;
      }
      e.preventDefault();
      toggleFlipCard();
    }
  }

  function mount(containerEl, { courseKey, chapterIndex, chapter, cards = [], theme = null }) {
    unmount();
    mountEl = containerEl;
    if (!mountEl) return;

    sessionState = {
      courseKey,
      chapterIndex,
      chapterKey: chapter?.chapterKey || "",
      chapterTitle: chapter?.title || "",
      allCards: Array.isArray(cards) ? cards : [],
      deckCards: [],
      currentIndex: 0,
      isFlipped: false,
      isShuffled: false,
      filterMode: "all",
      isFinished: false,
      theme,
      touchStartX: 0,
      touchStartY: 0,
      touchStartTime: 0
    };

    buildDeck({ resetIndex: true });
    render();
    global.addEventListener("keydown", handleKeyDown);
  }

  function unmount() {
    global.removeEventListener("keydown", handleKeyDown);
    if (mountEl) {
      mountEl.innerHTML = "";
    }
    mountEl = null;
  }

  global.flashcardController = {
    mount,
    unmount
  };
})(window);
