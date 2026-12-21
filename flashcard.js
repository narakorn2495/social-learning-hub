/**
 * โมดูลแท็บ Flashcard ในหน้าบท
 * - แสดงการ์ดทีละใบ แตะหรือกด Space เพื่อพลิก
 * - ปัดซ้าย/ขวาบนมือถือ (Pointer Events ธรณีประตู 50px), ปุ่มลูกศรซ้าย/ขวาบน PC, ปุ่มก่อนหน้า/ถัดไป สำรองเสมอ
 * - ปุ่ม "ยังไม่แน่ใจ" / "จำได้" บันทึกลง store และไปใบถัดไปอัตโนมัติ
 * - แถบควบคุมด้านบนยุบเป็นบรรทัดเดียว + ปุ่ม "ตัวกรอง" และหน้าสรุปเมื่อจบรอบ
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
    filtersExpanded: false,
    isFinished: false,
    theme: null,
    pointerId: null,
    pointerStartX: 0,
    pointerStartY: 0,
    pointerStartTime: 0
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

  function renderRich(text) {
    if (typeof global.renderRich === "function") {
      return global.renderRich(text);
    }
    const escaped = safeEscape(text);
    const withKeywords = escaped.replace(/\*\*([^*\n]+?)\*\*/g, '<mark class="kt">$1</mark>');
    return withKeywords.replace(/\r?\n/g, "<br>");
  }

  function isCoarsePointerDevice() {
    try {
      return Boolean(global.matchMedia && global.matchMedia("(pointer: coarse)").matches);
    } catch {
      return false;
    }
  }

  function getCardId(card, idx) {
    if (card && card.id != null && String(card.id).trim() !== "") {
      return String(card.id).trim();
    }
    return `${sessionState.chapterKey || "chapter"}:card:${idx}`;
  }

  function getStoredStatusMap() {
    if (typeof global.store === "undefined") return {};
    const map = global.store.get("flashcards", {});
    return map && typeof map === "object" ? map : {};
  }

  function syncChapterKnownIdsToStore(nextStatusMap) {
    if (!sessionState.chapterKey || typeof global.store === "undefined") return;
    if (typeof global.store.setChapterKnownCardIds === "function") {
      const knownIds = [];
      sessionState.allCards.forEach((card, idx) => {
        const cid = getCardId(card, idx);
        if (nextStatusMap[cid] === "known") {
          knownIds.push(cid);
        }
      });
      global.store.setChapterKnownCardIds(sessionState.chapterKey, knownIds);
    }
  }

  function setCardStatus(cardId, status) {
    if (!cardId || typeof global.store === "undefined") return;
    global.store.set(`flashcards.${cardId}`, status);
    const updatedMap = { ...getStoredStatusMap(), [cardId]: status };
    syncChapterKnownIdsToStore(updatedMap);
  }

  function clearChapterCardStatuses() {
    if (typeof global.store === "undefined") return;
    const currentMap = { ...getStoredStatusMap() };
    sessionState.allCards.forEach((card, idx) => {
      const cid = getCardId(card, idx);
      delete currentMap[cid];
    });
    global.store.set("flashcards", currentMap);
    syncChapterKnownIdsToStore(currentMap);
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
    const focusedId = document.activeElement?.id;
    const restoreId = ["fcFlipButton", "fcPrevBtn", "fcNextBtn", "fcUnsureBtn", "fcKnownBtn"].includes(focusedId)
      ? focusedId
      : "";

    const restoreFocus = () => {
      const target = restoreId ? document.getElementById(restoreId) : null;
      if (target) target.focus();
      else if (sessionState.isFinished) {
        (document.getElementById("fcReviewUnsureBtn") || document.getElementById("fcGoQuizBtn") || document.getElementById("fcRestartAllBtn"))?.focus();
      }
    };

    sessionState.isFlipped = false;

    if (sessionState.currentIndex + 1 < len) {
      sessionState.currentIndex += 1;
      render();
      restoreFocus();
    } else if (autoAdvanceFromAnswer) {
      sessionState.isFinished = true;
      render();
      restoreFocus();
    } else {
      sessionState.currentIndex = 0;
      render();
      restoreFocus();
    }
  }

  function goToPrevCard() {
    const len = sessionState.deckCards.length;
    if (len === 0) return;
    const focusedId = document.activeElement?.id;
    const restoreId = ["fcFlipButton", "fcPrevBtn", "fcNextBtn"].includes(focusedId) ? focusedId : "";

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
    if (restoreId) document.getElementById(restoreId)?.focus();
  }

  function toggleFlipCard() {
    if (sessionState.isFinished || sessionState.deckCards.length === 0) return;
    const restoreFlipFocus = document.activeElement?.id === "fcFlipButton";
    sessionState.isFlipped = !sessionState.isFlipped;
    render();
    if (restoreFlipFocus) document.getElementById("fcFlipButton")?.focus();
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
    const theme = sessionState.theme || (typeof global.getCourseTheme === "function" ? global.getCourseTheme(sessionState.courseKey) : {
      accentBg: "bg-blue-600 hover:bg-blue-700 text-white",
      accentSoftBg: "bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200 border-blue-200 dark:border-blue-800"
    });
    const quizHref = `#/course/${encodeURIComponent(sessionState.courseKey)}/chapter/${sessionState.chapterIndex}/quiz`;

    return `
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-5">
        <div class="space-y-1.5">
          <span class="inline-block text-xs font-semibold px-3 py-1 rounded-full border ${theme.accentSoftBg}">
            จบรอบทบทวนแล้ว
          </span>
          <h3 class="font-heading text-xl font-bold text-slate-900 dark:text-slate-100">
            จำได้ ${stats.knownCount} / ยังไม่แน่ใจ ${stats.unsureCount}
          </h3>
          <p class="text-sm text-slate-600 dark:text-slate-400">
            บทเรียน: ${safeEscape(sessionState.chapterTitle)} • จำได้รวม ${stats.knownCount}/${stats.total} ใบ (${pctKnown}%)
          </p>
        </div>

        <div class="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-1">
          ${stats.unsureCount > 0 ? `
            <button id="fcReviewUnsureBtn" type="button"
                    class="min-h-[48px] px-5 py-2.5 rounded-xl text-sm font-bold ${theme.accentBg} transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
              ทบทวนเฉพาะที่ยังไม่แน่ใจ (${stats.unsureCount})
            </button>
          ` : ""}

          <a id="fcGoQuizBtn" href="${quizHref}"
             class="inline-flex items-center justify-center min-h-[48px] px-5 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            ไปทำควิซ
          </a>

          <button id="fcRestartAllBtn" type="button"
                  class="min-h-[48px] px-5 py-2.5 rounded-xl text-sm font-medium border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            เริ่มใหม่ทั้งหมด
          </button>
        </div>
      </div>
    `;
  }

  function render() {
    if (!mountEl) return;

    const theme = sessionState.theme || (typeof global.getCourseTheme === "function" ? global.getCourseTheme(sessionState.courseKey) : {
      accentBg: "bg-blue-600 hover:bg-blue-700 text-white",
      accentText: "text-blue-700 dark:text-blue-300",
      accentBorder: "border-blue-500/50",
      ring: "ring-blue-500"
    });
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
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <p class="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
            ${progressCurrent}/${totalInDeck} • จำได้ ${stats.knownCount} • ยังไม่แน่ใจ ${stats.unsureCount}
          </p>
          <button id="fcToggleFiltersBtn" type="button"
                  aria-expanded="${String(sessionState.filtersExpanded)}"
                  aria-controls="fcCollapsibleFilters"
                  class="shrink-0 min-h-[44px] px-3 rounded-xl text-sm font-semibold border transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
                    sessionState.filtersExpanded || sessionState.filterMode !== "all" || sessionState.isShuffled
                      ? "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800"
                      : "border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }">
            ตัวกรอง
          </button>
        </div>

        <div class="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden" role="progressbar" aria-label="ความคืบหน้าการทบทวนการ์ด" aria-valuemin="0" aria-valuemax="${Math.max(totalInDeck, 1)}" aria-valuenow="${progressCurrent}" aria-valuetext="ใบที่ ${progressCurrent} จาก ${totalInDeck}">
          <div class="h-full ${theme.accentBg} transition-all duration-200" style="width: ${progressPercent}%"></div>
        </div>

        <div id="fcCollapsibleFilters" class="${sessionState.filtersExpanded ? "flex flex-wrap items-center justify-between gap-2 pt-1" : "hidden"}">
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="ตัวกรองการ์ดทบทวน">
            ${filterButtons.map((fb) => {
              const active = sessionState.filterMode === fb.key;
              return `
                <button type="button" data-fc-filter="${fb.key}" aria-pressed="${String(active)}"
                        class="sh-control min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-medium focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
                  ${safeEscape(fb.label)}
                </button>
              `;
            }).join("")}
          </div>

          <button id="fcShuffleToggleBtn" type="button" aria-pressed="${sessionState.isShuffled}"
                  class="min-h-[44px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold border transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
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
      mountEl.innerHTML = `<div class="space-y-3.5">${controlsBarHtml}${renderSummaryView(stats)}</div>`;
      bindEvents();
      return;
    }

    if (totalInDeck === 0) {
      const emptyMsg = sessionState.filterMode === "unsure"
        ? "ยังไม่มีการ์ดที่ทำเครื่องหมาย ‘ยังไม่แน่ใจ’"
        : sessionState.filterMode === "unanswered"
          ? "ตอบการ์ดในบทนี้ครบทุกใบแล้ว"
          : "ยังไม่มีการ์ดทบทวนในบทนี้";
      const emptyDescription = sessionState.filterMode === "all"
        ? "บทนี้ยังไม่มีการ์ดทบทวนให้แสดง"
        : "เปลี่ยนตัวกรองด้านบนเป็น ‘ทั้งหมด’ เพื่อดูการ์ดในบทนี้อีกครั้ง";

      mountEl.innerHTML = `
        <div class="space-y-3.5">
          ${controlsBarHtml}
          ${typeof global.renderEmptyState === "function" ? global.renderEmptyState({
            title: emptyMsg,
            description: emptyDescription,
            showAction: false
          }) : `<div class="p-4 text-center">${safeEscape(emptyMsg)}</div>`}
        </div>
      `;
      bindEvents();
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

    const hintText = isCoarsePointerDevice()
      ? "แตะการ์ดเพื่อพลิก • ปัดซ้าย/ขวาเพื่อเปลี่ยนใบ"
      : "คลิกหรือกด Space เพื่อพลิก";

    const cardAriaLabel = `แฟลชการ์ดใบที่ ${progressCurrent} จาก ${totalInDeck} กำลังแสดง${sessionState.isFlipped ? "ด้านหลัง" : "ด้านหน้า"} ${hintText}`;

    mountEl.innerHTML = `
      <div class="space-y-3">
        ${controlsBarHtml}

        <div id="fcSwipeArea" class="space-y-2.5">
          <button id="fcFlipButton" type="button"
                  aria-label="${safeEscape(cardAriaLabel)}"
                  aria-pressed="${sessionState.isFlipped}"
                  class="w-full text-left rounded-2xl border-2 ${
                    sessionState.isFlipped
                      ? "border-emerald-500/70 dark:border-emerald-400/70 bg-emerald-50/40 dark:bg-slate-900"
                      : `${theme.accentBorder} bg-white dark:bg-slate-900`
                  } p-4 sm:p-6 min-h-[220px] max-h-[52dvh] flex flex-col justify-between gap-3 shadow-sm transition duration-200 focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
            <div class="flex items-center justify-between gap-2 w-full shrink-0">
              <span class="text-xs font-bold uppercase tracking-wide ${sessionState.isFlipped ? "text-emerald-700 dark:text-emerald-300" : theme.accentText}">
                ${safeEscape(sideLabel)}
              </span>
              ${statusBadge}
            </div>

            <div class="flex-1 w-full min-h-0 overflow-y-auto overscroll-contain pr-1 flex items-center justify-center my-auto">
              <div aria-live="polite" aria-atomic="true" class="w-full text-center font-heading text-lg sm:text-2xl font-bold text-slate-900 dark:text-slate-100 leading-relaxed break-words">
                ${renderRich(textToShow || "")}
              </div>
            </div>

            <div class="w-full pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 shrink-0">
              <span>${safeEscape(hintText)}</span>
              <span class="font-medium">${progressCurrent}/${totalInDeck}</span>
            </div>
          </button>

          <div class="flex items-center justify-between gap-2">
            <button id="fcPrevBtn" type="button"
                    class="min-h-[44px] px-3.5 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
              ← ก่อนหน้า
            </button>
            <button id="fcNextBtn" type="button"
                    class="min-h-[44px] px-3.5 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
              ถัดไป →
            </button>
          </div>

          <!-- ปุ่มโซนนิ้วโป้ง สูง >= 48px คอนทราสต์สูง -->
          <div class="grid grid-cols-2 gap-3 pt-0.5">
            <button id="fcUnsureBtn" type="button"
                    class="min-h-[48px] py-3 px-4 rounded-2xl text-base font-bold bg-amber-600 hover:bg-amber-700 active:scale-[0.99] text-white shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
              ยังไม่แน่ใจ
            </button>
            <button id="fcKnownBtn" type="button"
                    class="min-h-[48px] py-3 px-4 rounded-2xl text-base font-bold bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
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

    const toggleFiltersBtn = document.getElementById("fcToggleFiltersBtn");
    if (toggleFiltersBtn) {
      toggleFiltersBtn.addEventListener("click", () => {
        sessionState.filtersExpanded = !sessionState.filtersExpanded;
        render();
        document.getElementById("fcToggleFiltersBtn")?.focus();
      });
    }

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
        document.getElementById("fcShuffleToggleBtn")?.focus();
      });
    }

    mountEl.querySelectorAll("[data-fc-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextFilter = btn.getAttribute("data-fc-filter") || "all";
        sessionState.filterMode = nextFilter;
        buildDeck({ resetIndex: true });
        render();
        [...mountEl.querySelectorAll("[data-fc-filter]")].find((item) => item.getAttribute("data-fc-filter") === nextFilter)?.focus();
      });
    });

    const reviewUnsureBtn = document.getElementById("fcReviewUnsureBtn");
    if (reviewUnsureBtn) {
      reviewUnsureBtn.addEventListener("click", () => {
        sessionState.isFinished = false;
        buildDeck({ resetIndex: true, forceUnsureOnly: true });
        render();
        document.getElementById("fcFlipButton")?.focus();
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
        document.getElementById("fcFlipButton")?.focus();
      });
    }

    // ปัดซ้าย/ขวาด้วย Pointer Events ธรณีประตู 50px ไม่ชนกับการเลื่อนแนวตั้ง
    const swipeArea = document.getElementById("fcSwipeArea");
    if (swipeArea) {
      swipeArea.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        sessionState.pointerId = e.pointerId;
        sessionState.pointerStartX = e.clientX;
        sessionState.pointerStartY = e.clientY;
        sessionState.pointerStartTime = Date.now();
      }, { passive: true });

      swipeArea.addEventListener("pointerup", (e) => {
        if (sessionState.pointerId !== e.pointerId) return;
        const dx = e.clientX - sessionState.pointerStartX;
        const dy = e.clientY - sessionState.pointerStartY;
        const elapsed = Date.now() - sessionState.pointerStartTime;
        sessionState.pointerId = null;

        if (elapsed < 800 && Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy)) {
          if (dx < 0) {
            goToNextCard(false);
          } else {
            goToPrevCard();
          }
        }
      }, { passive: true });

      swipeArea.addEventListener("pointercancel", () => {
        sessionState.pointerId = null;
      }, { passive: true });
    }
  }

  function handleKeyDown(e) {
    if (!mountEl || sessionState.isFinished) return;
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
      filtersExpanded: false,
      isFinished: false,
      theme,
      pointerId: null,
      pointerStartX: 0,
      pointerStartY: 0,
      pointerStartTime: 0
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
