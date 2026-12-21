/**
 * Data Layer (loadBundle + Cache-First + Grouping Helpers)
 * และ App Shell Orchestrator (หน้าแรก, หน้าวิชา, หน้าบท, หน้าบันทึก, หน้าค้นหา, Progress Tracking)
 */
const GAS_WEB_APP_URL = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.gasWebAppUrl)
  || "https://script.google.com/macros/s/AKfycbxikPSxFQLDFLEYYp2lOA41CGheNEv5iGTYIosUDJVY81tKzBAVf26px9CnlsBtMcUJ/exec";

const BUNDLE_CACHE_KEY = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.bundleCacheKey)
  || "socialhub:v1:bundle";
const BUNDLE_TTL_MS = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.bundleTtlMs)
  || 30 * 60 * 1000;
const SEARCH_DEBOUNCE_MS = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.searchDebounceMs)
  || 200;

const FLASHCARD_SEC_PER_CARD = (typeof APP_CONFIG !== "undefined" && Number(APP_CONFIG.flashcardSecondsPerCard))
  || 20;
const QUIZ_SEC_PER_QUESTION = (typeof APP_CONFIG !== "undefined" && Number(APP_CONFIG.quizSecondsPerQuestion))
  || 40;

let currentBundle = null;
let inflightBundlePromise = null;
let isBundleLoaded = false;
let consumedInitialPrefetch = false;

const filterState = {
  courseCategory: "all",
  courseFileType: "all",
  courseKeyword: "",
  courseFiltersExpanded: false,
  homeSearchTimer: null,
  courseSearchTimer: null,
  searchPageTimer: null
};

// ==========================================
// 1. Dark Mode Management (System First + Persist)
// ==========================================
const THEME_KEY = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.themeStorageKey)
  || "socialhub:v1:theme";

function getSystemPrefersDark() {
  try {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

function getSavedTheme() {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

function applyTheme(mode) {
  const isDark = mode === "dark";
  document.documentElement.classList.toggle("dark", isDark);
  try {
    localStorage.setItem(THEME_KEY, isDark ? "dark" : "light");
  } catch {
    // ข้ามหากบันทึกไม่ได้
  }
  const btn = document.getElementById("btnToggleTheme");
  if (btn) {
    const label = isDark ? "เปลี่ยนเป็นโหมดสว่าง" : "เปลี่ยนเป็นโหมดมืด";
    btn.setAttribute("aria-pressed", String(isDark));
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
  }
}

function initTheme() {
  const saved = getSavedTheme();
  const initialMode = saved === "dark" || saved === "light"
    ? saved
    : (getSystemPrefersDark() ? "dark" : "light");
  applyTheme(initialMode);

  const btn = document.getElementById("btnToggleTheme");
  if (btn) {
    btn.addEventListener("click", () => {
      const currentlyDark = document.documentElement.classList.contains("dark");
      applyTheme(currentlyDark ? "light" : "dark");
    });
  }
}

// ==========================================
// 2. Data Layer: Cache-First (Stale-While-Revalidate + No-Store Bust)
// ==========================================
function readBundleCache() {
  try {
    const raw = localStorage.getItem(BUNDLE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.data) return null;
    return parsed;
  } catch (err) {
    console.warn("อ่านแคช Bundle ไม่สำเร็จ:", err);
    return null;
  }
}

function writeBundleCache(data) {
  try {
    localStorage.setItem(BUNDLE_CACHE_KEY, JSON.stringify({
      data,
      savedAt: Date.now()
    }));
  } catch (err) {
    console.warn("บันทึกแคช Bundle ไม่สำเร็จ:", err);
  }
}

function isUserActivelyReadingOrQuizzing() {
  if (window.quizController && typeof window.quizController.hasInProgressAttempt === "function" && window.quizController.hasInProgressAttempt()) {
    return true;
  }
  if (window.mediaPreview && typeof window.mediaPreview.isOpen === "function" && window.mediaPreview.isOpen()) {
    return true;
  }
  const route = typeof router !== "undefined" && router && typeof router.getCurrentRoute === "function"
    ? router.getCurrentRoute()
    : null;
  return Boolean(route && route.name === "chapter");
}

function showBundleUpdateToast(freshData) {
  if (typeof toastManager === "undefined" || !toastManager || typeof toastManager.show !== "function") {
    return;
  }
  toastManager.show({
    message: "มีเนื้อหาอัปเดตใหม่ · แตะเพื่อรีเฟรช",
    actionLabel: "รีเฟรช",
    durationMs: 10000,
    onAction: () => {
      if (freshData) {
        currentBundle = freshData;
        isBundleLoaded = true;
      }
      executeRouteRender();
    }
  });
}

async function fetchBundleFromServer(usePrefetchIfAvailable = false) {
  if (inflightBundlePromise) {
    return inflightBundlePromise;
  }

  inflightBundlePromise = (async () => {
    try {
      if (usePrefetchIfAvailable && !consumedInitialPrefetch && window.__SH_INITIAL_BUNDLE_PROMISE__) {
        consumedInitialPrefetch = true;
        try {
          return await window.__SH_INITIAL_BUNDLE_PROMISE__;
        } catch {
          // หาก initial prefetch พลาด ให้ลอง fetch ใหม่อีกครั้งด้านล่าง
        }
      }

      const separator = GAS_WEB_APP_URL.includes("?") ? "&" : "?";
      const bustUrl = `${GAS_WEB_APP_URL}${separator}_t=${Date.now()}`;
      const res = await fetch(bustUrl, {
        method: "GET",
        cache: "no-store"
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json || json.ok === false) {
        throw new Error(json?.message || "รูปแบบข้อมูลไม่ถูกต้อง");
      }
      return json;
    } finally {
      inflightBundlePromise = null;
    }
  })();

  return inflightBundlePromise;
}

async function loadBundle(onRender, options = {}) {
  const { forceRefresh = false } = options;
  const cached = readBundleCache();

  if (cached && !forceRefresh) {
    currentBundle = cached.data;
    isBundleLoaded = true;
    if (typeof onRender === "function") {
      onRender(currentBundle, { source: "cache", savedAt: cached.savedAt });
    }

    fetchBundleFromServer(true)
      .then((freshData) => {
        const prevSerialized = JSON.stringify(cached.data);
        const nextSerialized = JSON.stringify(freshData);
        writeBundleCache(freshData);
        if (prevSerialized !== nextSerialized) {
          if (isUserActivelyReadingOrQuizzing()) {
            showBundleUpdateToast(freshData);
          } else {
            currentBundle = freshData;
            if (typeof onRender === "function") {
              onRender(currentBundle, { source: "network-fresh", savedAt: Date.now() });
            }
            window.dispatchEvent(new CustomEvent("bundle:updated", {
              detail: { data: freshData }
            }));
          }
        }
      })
      .catch((err) => {
        console.warn("Revalidate เบื้องหลังไม่สำเร็จ:", err);
      });

    return currentBundle;
  }

  try {
    const freshData = await fetchBundleFromServer(!forceRefresh);
    writeBundleCache(freshData);
    currentBundle = freshData;
    isBundleLoaded = true;
    if (typeof onRender === "function") {
      onRender(currentBundle, { source: "network", savedAt: Date.now() });
    }
    return currentBundle;
  } catch (err) {
    if (cached && cached.data) {
      currentBundle = cached.data;
      isBundleLoaded = true;
      if (typeof onRender === "function") {
        onRender(currentBundle, { source: "cache-fallback", savedAt: cached.savedAt });
      }
      window.dispatchEvent(new CustomEvent("bundle:offline", {
        detail: { error: err.message, data: cached.data }
      }));
      return currentBundle;
    }
    throw err;
  }
}

async function postToGas(payload) {
  const res = await fetch(GAS_WEB_APP_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

// ==========================================
// 3. Grouping, Sorting, Title Cleaning & Search Helpers
// ==========================================
function cleanTitle(rawTitle) {
  const original = String(rawTitle || "");
  if (!original.trim()) return "";
  const cleaned = original
    .trim()
    .replace(/^\d+[\s._\-–—:.)]+/u, "")
    .replace(/^[._\-–—]+/u, "")
    .trim();
  return cleaned || original.trim();
}

function extractLeadingNumber(str) {
  const match = String(str || "").trim().match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : 9999;
}

function formatDisplayChapter(chapterRaw) {
  return cleanTitle(chapterRaw);
}

function isPriorityPreExamTag(tagVal) {
  const t = String(tagVal || "").trim().toLowerCase();
  if (!t) return false;
  return t.includes("ควรอ่านก่อนสอบ") || t.includes("ก่อนสอบ") || t.includes("สำคัญ");
}

function getCourses() {
  const materials = currentBundle?.materials || [];
  const map = new Map();

  materials.forEach((m) => {
    const courseKey = m.course_folder || `${m.subject}_${m.grade}`;
    if (!map.has(courseKey)) {
      map.set(courseKey, {
        courseKey,
        subject: m.subject,
        grade: m.grade,
        materialCount: 0,
        chapterSet: new Set()
      });
    }
    const entry = map.get(courseKey);
    entry.materialCount += 1;
    if (m.chapter) entry.chapterSet.add(String(m.chapter).trim());
  });

  return [...map.values()]
    .map((entry) => ({
      courseKey: entry.courseKey,
      subject: entry.subject,
      grade: entry.grade,
      materialCount: entry.materialCount,
      chapterCount: entry.chapterSet.size
    }))
    .sort((a, b) => extractLeadingNumber(a.courseKey) - extractLeadingNumber(b.courseKey));
}

function getChapters(courseKey) {
  const materials = currentBundle?.materials || [];
  const map = new Map();

  materials
    .filter((m) => !courseKey || courseKey === "all" || m.course_folder === courseKey)
    .forEach((m) => {
      const cFolder = m.course_folder || "";
      const chRaw = m.chapter || "";
      const chapterKey = `${cFolder}/${chRaw}`;

      if (!map.has(chapterKey)) {
        map.set(chapterKey, {
          chapterKey,
          courseKey: cFolder,
          rawChapter: chRaw,
          title: formatDisplayChapter(chRaw),
          subject: m.subject,
          grade: m.grade,
          materialCount: 0
        });
      }
      map.get(chapterKey).materialCount += 1;
    });

  return [...map.values()].sort((a, b) =>
    extractLeadingNumber(a.rawChapter) - extractLeadingNumber(b.rawChapter)
  );
}

function getMaterials(courseKey, chapterKey) {
  const materials = currentBundle?.materials || [];
  return materials
    .filter((m) => {
      const mCourseKey = m.course_folder || "";
      const mChapterKey = `${mCourseKey}/${m.chapter || ""}`;
      const matchCourse = !courseKey || courseKey === "all" || mCourseKey === courseKey;
      const matchChapter = !chapterKey || chapterKey === "all" || mChapterKey === chapterKey;
      return matchCourse && matchChapter;
    })
    .sort((a, b) => {
      const aPrio = isPriorityPreExamTag(a.tag) ? 0 : 1;
      const bPrio = isPriorityPreExamTag(b.tag) ? 0 : 1;
      if (aPrio !== bPrio) return aPrio - bPrio;

      const hasOrderA = a.order != null && String(a.order).trim() !== "" && !Number.isNaN(Number(a.order));
      const hasOrderB = b.order != null && String(b.order).trim() !== "" && !Number.isNaN(Number(b.order));
      if (hasOrderA && hasOrderB) {
        const diff = Number(a.order) - Number(b.order);
        if (diff !== 0) return diff;
      } else if (hasOrderA !== hasOrderB) {
        return hasOrderA ? -1 : 1;
      }

      const nameA = cleanTitle(a.title || "");
      const nameB = cleanTitle(b.title || "");
      return nameA.localeCompare(nameB, "th");
    });
}

function matchChapterKey(item, chapterKey) {
  if (!chapterKey || chapterKey === "all") return true;

  const itemChapter = String(item.chapter || "").trim();
  const itemSubject = String(item.subject || "").trim();

  if (chapterKey.includes("/")) {
    const [targetCourse, targetChapter] = chapterKey.split("/");
    if (itemChapter !== String(targetChapter || "").trim()) return false;

    const courseBaseWithoutPrefix = targetCourse.replace(/^\d+_/, "").trim();
    const courseMatch = currentBundle?.materials?.some((m) => {
      if (m.course_folder !== targetCourse) return false;
      const mSubj = String(m.subject || "").trim();
      return (
        mSubj === itemSubject ||
        m.course_folder === itemSubject ||
        courseBaseWithoutPrefix === itemSubject ||
        itemSubject.startsWith(mSubj + "_")
      );
    });
    return Boolean(courseMatch);
  }

  return itemChapter === chapterKey;
}

function getFlashcards(chapterKey) {
  const cards = currentBundle?.flashcards || [];
  return cards.filter((c) => matchChapterKey(c, chapterKey));
}

function getQuizzes(chapterKey) {
  const quizzes = currentBundle?.quizzes || [];
  return quizzes.filter((q) => matchChapterKey(q, chapterKey));
}

function searchMaterialsInMemory(rawQuery, materialsList = null) {
  const normQuery = normalizeSearchText(rawQuery);
  if (!normQuery) return [];

  const sourceList = Array.isArray(materialsList)
    ? materialsList
    : (currentBundle?.materials || []);

  return sourceList.filter((item) => {
    const haystack = normalizeSearchText([
      item.title || "",
      cleanTitle(item.title || ""),
      formatDisplayChapter(item.chapter || ""),
      item.chapter || "",
      item.category || "",
      item.tag || ""
    ].join(" "));

    return haystack.includes(normQuery);
  });
}

// ==========================================
// 4. Progress, Review Path & Time Estimates (via store API)
// ==========================================
function formatRelativeThaiTime(timestampMs) {
  const ts = Number(timestampMs);
  if (!ts || Number.isNaN(ts)) return "";

  const now = new Date();
  const target = new Date(ts);
  const diffSec = Math.max(0, Math.floor((now.getTime() - ts) / 1000));

  if (diffSec < 60) return "เมื่อสักครู่";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
  const diffHr = Math.floor(diffMin / 60);

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTargetDay = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfTargetDay) / (24 * 60 * 60 * 1000));

  if (dayDiff === 0 && diffHr < 24) return `${diffHr} ชั่วโมงที่แล้ว`;
  if (dayDiff === 1) return "เมื่อวาน";
  if (dayDiff > 1 && dayDiff < 7) return `${dayDiff} วันที่แล้ว`;
  return target.toLocaleDateString("th-TH", { day: "numeric", month: "short" });
}

function estimateMinutes(count, secPerItem) {
  const n = Number(count) || 0;
  if (n <= 0) return 0;
  return Math.max(1, Math.ceil((n * secPerItem) / 60));
}

function formatFlashcardWorkloadLabel(count) {
  const n = Number(count) || 0;
  if (n <= 0) return "การ์ด 0 ใบ";
  const mins = estimateMinutes(n, FLASHCARD_SEC_PER_CARD);
  return `การ์ด ${n} ใบ ราว ${mins} นาที`;
}

function formatQuizWorkloadLabel(count) {
  const n = Number(count) || 0;
  if (n <= 0) return "ควิซ 0 ข้อ";
  const mins = estimateMinutes(n, QUIZ_SEC_PER_QUESTION);
  return `ควิซ ${n} ข้อ ราว ${mins} นาที`;
}

function formatMaterialWorkloadLabel(count) {
  const n = Number(count) || 0;
  return `สื่อ ${n} ไฟล์`;
}

function getChapterProgressSummary(courseKey, chapterKey) {
  const materials = getMaterials(courseKey, chapterKey);
  const flashcards = getFlashcards(chapterKey);
  const quizzes = getQuizzes(chapterKey);

  const viewedMap = typeof store.getViewedMaterials === "function"
    ? store.getViewedMaterials()
    : (store.get("viewedMaterials", {}) || {});

  const getMatKey = (m) => String(m.id || m.drive_id || m.title);
  const isMatViewed = (m) => Boolean(viewedMap && viewedMap[getMatKey(m)]);

  const viewedCount = materials.filter(isMatViewed).length;
  const priorityMaterials = materials.filter((m) => isPriorityPreExamTag(m.tag));
  const viewedPriorityCount = priorityMaterials.filter(isMatViewed).length;

  let materialsStatus = "not_started";
  if (materials.length > 0) {
    if (priorityMaterials.length > 0) {
      if (viewedPriorityCount >= priorityMaterials.length && viewedCount > 0) {
        materialsStatus = "completed";
      } else if (viewedCount > 0) {
        materialsStatus = "in_progress";
      }
    } else {
      if (viewedCount >= materials.length) {
        materialsStatus = "completed";
      } else if (viewedCount > 0) {
        materialsStatus = "in_progress";
      }
    }
  }

  const knownIds = typeof store.getChapterKnownCardIds === "function"
    ? store.getChapterKnownCardIds(chapterKey)
    : [];
  const cardIdSet = new Set(flashcards.map((c, idx) => String(c.id || `fc_${idx + 1}`)));
  const knownCount = flashcards.length > 0
    ? knownIds.filter((id) => cardIdSet.has(String(id))).length
    : 0;

  let flashcardsStatus = "not_started";
  if (flashcards.length > 0) {
    const ratio = knownCount / flashcards.length;
    if (ratio >= 0.8) {
      flashcardsStatus = "completed";
    } else if (knownCount > 0) {
      flashcardsStatus = "in_progress";
    }
  }

  const quizBestMap = typeof store.getQuizBestMap === "function"
    ? store.getQuizBestMap()
    : (store.get("quizBest", {}) || {});
  const qRecord = quizBestMap[chapterKey] || null;
  const latestQuizText = qRecord?.inProgress === true
    ? `กำลังทำ ${Number(qRecord.answeredCount) || 0}/${Number(qRecord.total) || quizzes.length} ข้อ`
    : qRecord
      ? (typeof qRecord.latestScore === "number"
          ? `${qRecord.latestScore}/${qRecord.total}`
          : `${qRecord.score}/${qRecord.total}`)
      : "ยังไม่ได้ทำ";

  let quizStatus = "not_started";
  if (quizzes.length > 0 && qRecord) {
    quizStatus = qRecord.inProgress === true ? "in_progress" : "completed";
  }

  const steps = [];
  if (materials.length > 0) {
    steps.push({
      stepNumber: 1,
      badge: "①",
      key: "materials",
      label: "อ่านสื่อ",
      status: materialsStatus
    });
  }
  if (flashcards.length > 0) {
    steps.push({
      stepNumber: 2,
      badge: "②",
      key: "flashcards",
      label: "ท่องการ์ด",
      status: flashcardsStatus
    });
  }
  if (quizzes.length > 0) {
    steps.push({
      stepNumber: 3,
      badge: "③",
      key: "quiz",
      label: "ทำควิซ",
      status: quizStatus
    });
  }

  const nextIncompleteStep = steps.find((s) => s.status !== "completed") || null;

  const ratios = [];
  if (materials.length > 0) ratios.push(viewedCount / materials.length);
  if (flashcards.length > 0) ratios.push(knownCount / flashcards.length);
  if (quizzes.length > 0) {
    if (qRecord?.inProgress === true) {
      const answeredCount = Math.max(0, Number(qRecord.answeredCount) || 0);
      const totalQuestions = Math.max(1, Number(qRecord.total) || quizzes.length);
      ratios.push(Math.min(1, answeredCount / totalQuestions));
    } else {
      ratios.push(qRecord ? 1 : 0);
    }
  }

  const percent = ratios.length > 0
    ? Math.round((ratios.reduce((sum, r) => sum + r, 0) / ratios.length) * 100)
    : 0;

  return {
    viewedCount,
    totalMaterials: materials.length,
    knownCount,
    totalFlashcards: flashcards.length,
    totalQuizzes: quizzes.length,
    latestQuizText,
    percent,
    steps,
    nextIncompleteStep,
    allStepsCompleted: steps.length > 0 && !nextIncompleteStep
  };
}

function getCourseOverallPercent(courseKey) {
  const chapters = getChapters(courseKey);
  if (!chapters.length) return 0;
  const sum = chapters.reduce((acc, ch) => {
    return acc + getChapterProgressSummary(courseKey, ch.chapterKey).percent;
  }, 0);
  return Math.round(sum / chapters.length);
}

// ==========================================
// 5. File Card Component (การ์ดไฟล์)
// ==========================================
function getFileTypeIcon(fileType = "") {
  const t = String(fileType).toLowerCase();
  if (t === "pdf") return "📄";
  if (t === "video") return "🎬";
  if (t === "image") return "🖼️";
  return "📁";
}

function getFileTypeLabel(fileType = "") {
  const t = String(fileType).toLowerCase();
  if (t === "pdf") return "PDF";
  if (t === "video") return "วิดีโอ";
  if (t === "image" || t === "ภาพ") return "ภาพ";
  return fileType || "ไฟล์";
}

function markMaterialViewedAndOpen(file, containerEl = null) {
  if (!file) return;
  const matKey = String(file.id || file.drive_id || file.title);

  if (typeof store.markMaterialViewed === "function") {
    store.markMaterialViewed(matKey);
  } else {
    const viewedMap = store.get("viewedMaterials", {}) || {};
    viewedMap[matKey] = Date.now();
    store.set("viewedMaterials", viewedMap);
  }

  if (containerEl) {
    const badge = containerEl.querySelector(`[data-viewed-badge="${CSS.escape(matKey)}"]`);
    if (badge) {
      badge.classList.remove("hidden");
      badge.classList.add("inline-flex");
    }
  }

  if (window.mediaPreview && typeof window.mediaPreview.open === "function") {
    window.mediaPreview.open(file);
  }
}

function renderFileCard(file, options = {}) {
  const { highlightQuery = "", courseKey = "" } = options;
  const theme = getCourseTheme(courseKey || file.course_folder);
  if (typeof loadLawFontIfNeeded === "function") {
    loadLawFontIfNeeded(theme.skin);
  }

  const fType = file.fileType || file.category || "other";
  const typeLabel = getFileTypeLabel(fType);
  const viewedMap = typeof store.getViewedMaterials === "function"
    ? store.getViewedMaterials()
    : (store.get("viewedMaterials", {}) || {});
  const matKey = String(file.id || file.drive_id || file.title);
  const isViewed = Boolean(viewedMap && viewedMap[matKey]);

  const displayTitle = cleanTitle(file.title);
  const titleHtml = highlightQuery ? highlightText(displayTitle, highlightQuery) : escapeHtml(displayTitle);
  const typeHtml = highlightQuery ? highlightText(typeLabel, highlightQuery) : escapeHtml(typeLabel);
  const hasTag = Boolean(String(file.tag || "").trim());
  const isPriorityTag = isPriorityPreExamTag(file.tag);
  const tagHtml = hasTag
    ? (highlightQuery ? highlightText(String(file.tag).trim(), highlightQuery) : escapeHtml(String(file.tag).trim()))
    : "";

  return `
    <article data-course="${escapeHtml(theme.skin)}"
             data-material-id="${escapeHtml(matKey)}"
             class="rounded-xl sh-card bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3.5">
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="inline-flex items-center gap-1.5 text-sm font-semibold px-2.5 py-1 rounded-full border sh-soft-accent">
            <span aria-hidden="true">${getFileTypeIcon(fType)}</span>
            <span>${typeHtml}</span>
          </div>

          <div class="flex items-center gap-1.5 flex-wrap">
            ${hasTag ? `
              <span class="inline-flex items-center text-sm font-bold px-2.5 py-1 rounded-full ${
                isPriorityTag
                  ? "bg-amber-200 dark:bg-amber-800/80 text-amber-950 dark:text-amber-100 border border-amber-400 dark:border-amber-600"
                  : "bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800"
              }">
                ${tagHtml}
              </span>
            ` : ""}
            <span data-viewed-badge="${escapeHtml(matKey)}"
                  class="${isViewed ? "inline-flex" : "hidden"} items-center text-sm font-medium px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200">
              เปิดดูแล้ว
            </span>
          </div>
        </div>

        <h3 class="font-heading text-base font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
          ${titleHtml}
        </h3>
      </div>

      <div class="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
        <button type="button"
                data-preview-trigger="${escapeHtml(matKey)}"
                class="flex-1 inline-flex items-center justify-center min-h-[44px] px-3.5 rounded-xl text-sm font-semibold sh-btn-accent focus-visible:outline-none focus-visible:ring-2 sh-ring">
          ดู
        </button>

        ${file.downloadUrl ? `
          <a href="${escapeHtml(file.downloadUrl)}" target="_blank" rel="noopener noreferrer"
             aria-label="ดาวน์โหลด ${escapeHtml(displayTitle)}"
             title="ดาวน์โหลด"
             class="inline-flex items-center justify-center min-h-[44px] px-3 rounded-xl text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
          </a>
        ` : ""}
      </div>
    </article>
  `;
}

function bindFileCardPreviewEvents(containerEl, materialsList) {
  if (!containerEl) return;
  const byKey = new Map();
  (materialsList || []).forEach((m) => {
    const k = String(m.id || m.drive_id || m.title);
    byKey.set(k, m);
  });

  containerEl.querySelectorAll("[data-preview-trigger]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const matKey = btn.getAttribute("data-preview-trigger");
      const file = byKey.get(matKey);
      if (!file) return;
      markMaterialViewedAndOpen(file, containerEl);
    });
  });
}

// ==========================================
// 6. Sidebar, Bottom Nav & Views
// ==========================================
function renderDesktopSidebar(activeRoute) {
  const sidebarEl = document.getElementById("desktopSidebar");
  if (!sidebarEl) return;

  const courses = getCourses();
  if (!courses.length) {
    sidebarEl.innerHTML = `<p class="text-sm text-slate-500 dark:text-slate-400">กำลังโหลดสารบัญวิชา...</p>`;
    return;
  }

  sidebarEl.innerHTML = courses.map((course) => {
    const theme = getCourseTheme(course.courseKey);
    const chapters = getChapters(course.courseKey);
    const isCourseActive = activeRoute?.params?.courseKey === course.courseKey;

    return `
      <div data-course="${escapeHtml(theme.skin)}" class="space-y-1.5">
        <a href="#/course/${encodeURIComponent(course.courseKey)}"
           class="flex flex-col items-start gap-1 min-h-[56px] px-3 py-2 rounded-xl text-sm font-semibold border transition focus-visible:outline-none focus-visible:ring-2 sh-ring ${
             isCourseActive ? "sh-soft-accent" : "border-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
           }">
          <span class="leading-snug break-words">${escapeHtml(course.subject || course.courseKey)} ${course.grade ? `(${escapeHtml(course.grade)})` : ""}</span>
          <span class="text-xs font-medium opacity-75 whitespace-nowrap">${chapters.length} บท</span>
        </a>
        <ul class="pl-3 space-y-1">
          ${chapters.map((ch, idx) => {
            const isChActive = isCourseActive && activeRoute?.name === "chapter" && activeRoute.params.chapterIndex === idx;
            const tab = isChActive ? activeRoute.params.tab : "materials";
            return `
              <li>
                <a href="#/course/${encodeURIComponent(course.courseKey)}/chapter/${idx}/${tab}"
                   class="flex items-center min-h-[44px] px-3 py-1.5 rounded-xl text-sm transition focus-visible:outline-none focus-visible:ring-2 sh-ring ${
                     isChActive
                       ? "sh-btn-accent font-medium"
                       : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                   }">
                  <span class="truncate">${idx + 1}. ${escapeHtml(ch.title)}</span>
                </a>
              </li>
            `;
          }).join("")}
        </ul>
      </div>
    `;
  }).join("");
}

function updateMainNavActive(route) {
  const navItems = [
    { key: "home", active: route.name === "home" },
    { key: "courses", active: route.name === "course" || route.name === "chapter" },
    { key: "saved", active: route.name === "saved" },
    { key: "search", active: route.name === "search" }
  ];

  const activeCls = "bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300 font-semibold";
  const idleCls = "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100";

  navItems.forEach(({ key, active }) => {
    const elements = document.querySelectorAll(`[data-main-nav="${key}"]`);
    elements.forEach((el) => {
      el.classList.remove(...activeCls.split(" "), ...idleCls.split(" "));
      el.classList.add(...(active ? activeCls : idleCls).split(" "));
      if (active) {
        el.setAttribute("aria-current", "page");
      } else {
        el.removeAttribute("aria-current");
      }
    });
  });
}

function getSubjectStripeColor(courseKey) {
  const theme = getCourseTheme(courseKey);
  if (theme.skin === "social") return "#2563eb";
  if (theme.skin === "law") return "#4338ca";
  if (theme.skin === "finance") return "#047857";
  return "#475569";
}

function renderHomeView(viewContainer) {
  const courses = getCourses();
  const lastVisited = typeof store.getLastVisited === "function"
    ? store.getLastVisited()
    : store.get("lastVisited", null);

  let continueCardHtml = "";
  const matchedCourse = lastVisited && lastVisited.courseKey
    ? courses.find((c) => c.courseKey === lastVisited.courseKey)
    : null;

  if (matchedCourse) {
    const chapters = getChapters(lastVisited.courseKey);
    const chIdx = typeof lastVisited.chapterIndex === "number" && chapters[lastVisited.chapterIndex]
      ? lastVisited.chapterIndex
      : 0;
    const targetChapter = chapters[chIdx] || chapters[0];
    const theme = getCourseTheme(lastVisited.courseKey);
    const activeTabKey = lastVisited.tab || "materials";
    const resumeHref = targetChapter
      ? `#/course/${encodeURIComponent(lastVisited.courseKey)}/chapter/${chIdx}/${activeTabKey}`
      : `#/course/${encodeURIComponent(lastVisited.courseKey)}`;

    continueCardHtml = `
      <section data-course="${escapeHtml(theme.skin)}" aria-label="เรียนต่อ" class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-3 sm:px-4 sm:py-3.5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2.5 sm:gap-4">
            <div class="min-w-0 flex-1">
              <div class="text-[14px] font-semibold leading-snug sh-text-accent">เรียนต่อ</div>
              <div class="text-[14px] font-bold leading-snug text-slate-900 dark:text-slate-100 truncate">
                ${escapeHtml(matchedCourse.subject || lastVisited.courseKey)}${targetChapter ? ` • ${escapeHtml(targetChapter.title)}` : ""}
              </div>
            </div>
            <img src="./assets/home-welcome.svg" alt="" aria-hidden="true" class="w-[92px] h-[72px] shrink-0 object-contain sm:hidden">
          </div>
          <a href="${resumeHref}"
             class="mt-3 w-full sm:w-auto inline-flex items-center justify-center min-h-[44px] px-3.5 py-2 rounded-xl text-[14px] font-semibold whitespace-nowrap sh-btn-accent focus-visible:outline-none focus-visible:ring-2 sh-ring">
            เรียนต่อเลย
          </a>
        </div>
        <img src="./assets/home-welcome.svg" alt="" aria-hidden="true" class="hidden sm:block w-[132px] h-[88px] shrink-0 object-contain">
      </section>
    `;
  } else {
    const firstCourse = courses[0];
    const startHref = firstCourse ? `#/course/${encodeURIComponent(firstCourse.courseKey)}` : "#/course/all";
    const startLabel = firstCourse ? `เริ่มจากวิชา ${firstCourse.subject || firstCourse.courseKey}` : "เริ่มเรียน";
    continueCardHtml = `
      <section aria-label="ยินดีต้อนรับ" class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-3 sm:px-4 sm:py-3.5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2.5 sm:gap-4">
            <div class="min-w-0 flex-1">
              <div class="text-[14px] font-bold leading-snug text-slate-900 dark:text-slate-100">ยินดีต้อนรับสู่ห้องเรียนสังคมศึกษา</div>
              <div class="text-[14px] leading-snug text-slate-600 dark:text-slate-400">เลือกวิชาหรือเริ่มบทแรกได้ทันที</div>
            </div>
            <img src="./assets/home-welcome.svg" alt="" aria-hidden="true" class="w-[92px] h-[72px] shrink-0 object-contain sm:hidden">
          </div>
          <a href="${startHref}"
             class="mt-3 w-full sm:w-auto shrink-0 inline-flex items-center justify-center min-h-[44px] px-3.5 py-2 rounded-xl text-center text-[14px] leading-snug font-semibold bg-blue-600 hover:bg-blue-700 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            ${escapeHtml(startLabel)}
          </a>
        </div>
        <img src="./assets/home-welcome.svg" alt="" aria-hidden="true" class="hidden sm:block w-[132px] h-[88px] shrink-0 object-contain">
      </section>
    `;
  }

  const compactCoursesHtml = courses.slice(0, 6).map((c) => {
    const overallPct = getCourseOverallPercent(c.courseKey);
    const stripeColor = getSubjectStripeColor(c.courseKey);
    return `
      <a href="#/course/${encodeURIComponent(c.courseKey)}"
         style="border-left: 4px solid ${stripeColor};"
         class="flex items-center justify-between gap-3 min-h-[64px] max-h-[72px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
        <div class="min-w-0 flex-1 space-y-1">
          <div class="text-[14px] font-bold text-slate-900 dark:text-slate-100 leading-snug truncate">
            ${escapeHtml(c.subject || c.courseKey)}
          </div>
          <div class="flex items-center gap-2.5">
            <span class="text-[14px] text-slate-600 dark:text-slate-400 whitespace-nowrap shrink-0">
              ${c.chapterCount} บท • ${c.materialCount} สื่อ
            </span>
            <div class="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden shrink-0" role="progressbar" aria-label="ความคืบหน้า ${escapeHtml(c.subject || c.courseKey)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${overallPct}" aria-valuetext="${overallPct}%">
              <div class="h-full rounded-full" style="width: ${overallPct}%; background-color: ${stripeColor};"></div>
            </div>
          </div>
        </div>
        <span class="text-[14px] font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0">
          ${overallPct}%
        </span>
      </a>
    `;
  }).join("");

  viewContainer.innerHTML = `
    <div class="space-y-3">
      <div class="relative flex items-center">
        <svg class="w-5 h-5 text-slate-500 dark:text-slate-400 pointer-events-none absolute left-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="8"></circle>
          <path d="M21 21l-4.35-4.35"></path>
        </svg>
        <label for="homeSearchInput" class="sr-only">ค้นหาสื่อการเรียนรู้</label>
        <input id="homeSearchInput" type="search"
               placeholder="ค้นหาใบความรู้ วิดีโอ หรือบทเรียน..."
               class="w-full min-h-[44px] pl-11 pr-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[16px] text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" />
      </div>

      ${continueCardHtml}

      <section aria-label="รายวิชา" class="space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-0.5">
          <h2 class="text-[14px] font-bold text-slate-900 dark:text-slate-100">รายวิชา</h2>
          ${courses.length > 6 ? `
            <a href="#/course/all" class="inline-flex items-center gap-1 min-h-[44px] text-[14px] font-semibold text-blue-700 dark:text-blue-300 hover:text-blue-800 dark:hover:text-blue-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg">
              ดูรายวิชาทั้งหมด <span aria-hidden="true">(${courses.length})</span>
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
            </a>
          ` : `<span class="text-xs text-slate-500 dark:text-slate-400">${courses.length} วิชา</span>`}
        </div>
        <div class="space-y-2">
          ${compactCoursesHtml}
        </div>
      </section>
    </div>
  `;

  const searchInput = document.getElementById("homeSearchInput");
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      clearTimeout(filterState.homeSearchTimer);
      filterState.homeSearchTimer = setTimeout(() => {
        const val = searchInput.value.trim();
        if (val.length >= 2) {
          router.navigate(`/search?q=${encodeURIComponent(val)}`);
        }
      }, SEARCH_DEBOUNCE_MS);
    });

    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        clearTimeout(filterState.homeSearchTimer);
        const q = searchInput.value.trim();
        router.navigate(`/search?q=${encodeURIComponent(q)}`);
      }
    });
  }
}

function shouldShowCategoryChips(allMaterials) {
  const nonEmptyCategories = [...new Set(
    (allMaterials || [])
      .map((m) => String(m.category || "").trim())
      .filter(Boolean)
  )];

  if (nonEmptyCategories.length <= 1) return false;

  const fileTypeSet = new Set(
    (allMaterials || [])
      .map((m) => getFileTypeLabel(m.fileType || m.category || "").trim().toLowerCase())
      .filter(Boolean)
  );

  const hasDistinctCategory = nonEmptyCategories.some((cat) => {
    const normCat = cat.toLowerCase();
    const mappedType = getFileTypeLabel(cat).trim().toLowerCase();
    return !fileTypeSet.has(normCat) && !fileTypeSet.has(mappedType);
  });

  return hasDistinctCategory;
}

function renderCourseView(viewContainer, courseKey) {
  const chapters = getChapters(courseKey);
  const allCourseMaterials = getMaterials(courseKey, "all");
  const theme = getCourseTheme(courseKey);
  if (typeof loadLawFontIfNeeded === "function") {
    loadLawFontIfNeeded(theme.skin);
  }
  const courseTitle = courseKey === "all"
    ? "ทุกรายวิชา"
    : (chapters[0]?.subject || allCourseMaterials[0]?.subject || courseKey);

  if (!allCourseMaterials.length && !chapters.length) {
    viewContainer.innerHTML = `
      ${renderBreadcrumb([{ label: "หน้าแรก", href: "#/" }, { label: courseKey }])}
      ${renderEmptyState({
        title: "ไม่พบรายวิชานี้",
        description: "อาจมีการเปลี่ยนชื่อโฟลเดอร์วิชาหรือยังไม่มีข้อมูลในระบบ",
        actionLabel: "กลับหน้าแรก",
        actionHref: "#/"
      })}
    `;
    return;
  }

  const showCategoryChips = shouldShowCategoryChips(allCourseMaterials);
  const actualCategories = showCategoryChips
    ? [...new Set(allCourseMaterials.map((m) => String(m.category || "").trim()).filter(Boolean))]
    : [];

  const fileTypeOptions = [
    { key: "all", label: "ทั้งหมด" },
    { key: "pdf", label: "PDF" },
    { key: "video", label: "วิดีโอ" },
    { key: "image", label: "ภาพ" }
  ];

  const courseOverallPct = getCourseOverallPercent(courseKey);
  const lastVisited = typeof store.getLastVisited === "function"
    ? store.getLastVisited()
    : store.get("lastVisited", null);
  const recentChapterKey = lastVisited && lastVisited.courseKey === courseKey
    ? String(lastVisited.chapterKey || "")
    : "";

  const getActiveFilterLabels = () => {
    const labels = [];
    if (normalizeSearchText(filterState.courseKeyword)) labels.push(`คำค้น: ${filterState.courseKeyword.trim()}`);
    const activeFileType = fileTypeOptions.find((option) => option.key === filterState.courseFileType);
    if (activeFileType && activeFileType.key !== "all") labels.push(`ประเภท: ${activeFileType.label}`);
    if (showCategoryChips && filterState.courseCategory !== "all") labels.push(`หมวด: ${filterState.courseCategory}`);
    return labels;
  };
  const activeFilterLabels = getActiveFilterLabels();
  const activeFilterCount = activeFilterLabels.length;

  viewContainer.innerHTML = `
    ${renderBreadcrumb([
      { label: "หน้าแรก", href: "#/" },
      { label: courseTitle }
    ])}

    <div data-course="${escapeHtml(theme.skin)}" class="space-y-4">
      <section aria-label="ภาพรวมรายวิชา" class="rounded-xl sh-box bg-white dark:bg-slate-900 p-4 sm:p-5">
        <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div class="min-w-0">
            <span class="inline-flex items-center text-xs sm:text-sm font-semibold px-2.5 py-1 rounded-full border sh-soft-accent">
              ${escapeHtml(courseKey === "all" ? `${getCourses().length} วิชา` : (chapters[0]?.grade || allCourseMaterials[0]?.grade || "รายวิชา"))}
            </span>
            <h2 class="font-heading text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1.5">
              ${escapeHtml(courseTitle)}
            </h2>
          </div>
          <div class="shrink-0 text-right">
            <div class="text-xs sm:text-sm text-slate-600 dark:text-slate-400">ความก้าวหน้ารวม</div>
            <div class="text-lg font-bold sh-text-accent">${courseOverallPct}%</div>
          </div>
        </div>
        <div class="mt-3 w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden" role="progressbar" aria-label="ความก้าวหน้ารวมของ${escapeHtml(courseTitle)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${courseOverallPct}" aria-valuetext="${courseOverallPct}%">
          <div class="h-full rounded-full transition-all duration-200" style="width: ${courseOverallPct}%; background-color: ${getSubjectStripeColor(courseKey)}"></div>
        </div>
        <p class="mt-2.5 text-sm text-slate-600 dark:text-slate-400">
          ${chapters.length} บทเรียน <span aria-hidden="true">•</span> ${allCourseMaterials.length} สื่อ
        </p>
      </section>

      <section aria-label="ค้นหาและกรองในรายวิชา" class="rounded-xl sh-box bg-white dark:bg-slate-900 p-3 space-y-2.5">
        <div class="flex items-center gap-2">
          <label for="courseLocalSearch" class="sr-only">ค้นหาในรายวิชา</label>
          <input id="courseLocalSearch" type="search" value="${escapeHtml(filterState.courseKeyword)}"
                 placeholder="ค้นหาชื่อไฟล์ บทเรียน หรือป้ายกำกับ..."
                 class="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-base text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 sh-ring" />

          <button id="btnToggleCourseFilters" type="button"
                  aria-expanded="${String(filterState.courseFiltersExpanded)}"
                  aria-controls="courseCollapsibleFilters"
                  class="shrink-0 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-xl text-sm font-semibold border transition focus-visible:outline-none focus-visible:ring-2 sh-ring ${
                    filterState.courseFiltersExpanded || activeFilterCount > 0
                      ? "sh-soft-accent"
                      : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }">
            <span>ตัวกรอง</span>
            <span id="courseFilterCount" class="text-xs px-1.5 py-0.5 rounded-full bg-blue-600 text-white ${activeFilterCount > 0 ? "" : "hidden"}">${activeFilterCount}</span>
          </button>
        </div>

        <div id="courseActiveFilterSummary" class="${activeFilterCount > 0 ? "flex" : "hidden"} flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-2.5">
            <div class="flex min-w-0 flex-wrap items-center gap-1.5" role="group" aria-label="ตัวกรองที่ใช้งาน">
              <span class="text-xs font-semibold text-slate-600 dark:text-slate-400">กำลังกรอง</span>
              ${activeFilterLabels.map((label) => `<span class="max-w-full truncate rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300">${escapeHtml(label)}</span>`).join("")}
            </div>
            <button id="btnClearCourseFilters" type="button" ${activeFilterCount > 0 ? "" : "tabindex=\"-1\" aria-hidden=\"true\""} class="${activeFilterCount > 0 ? "" : "hidden"} ml-auto shrink-0 inline-flex items-center justify-center min-h-[44px] px-2.5 rounded-lg text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 focus-visible:outline-none focus-visible:ring-2 sh-ring">
              ล้างทั้งหมด
            </button>
        </div>

        <div id="courseCollapsibleFilters" class="${filterState.courseFiltersExpanded ? "space-y-2.5 pt-1" : "hidden"}">
          <div class="flex flex-wrap gap-1.5" role="group" aria-label="กรองตามประเภทไฟล์">
            ${fileTypeOptions.map((opt) => {
              const active = filterState.courseFileType === opt.key;
              return `
                <button type="button" data-filetype-btn="${opt.key}" aria-pressed="${String(active)}"
                        class="sh-control min-h-[44px] px-3.5 rounded-xl text-sm font-medium focus-visible:outline-none focus-visible:ring-2 sh-ring">
                  ${opt.label}
                </button>
              `;
            }).join("")}
          </div>

          ${showCategoryChips ? `
            <div class="flex items-center gap-2 overflow-x-auto pb-1" role="group" aria-label="กรองตามหมวดหมู่">
              <button type="button" data-category-chip="all" aria-pressed="${String(filterState.courseCategory === "all")}"
                      class="sh-control shrink-0 min-h-[44px] px-3.5 rounded-full text-sm font-medium focus-visible:outline-none focus-visible:ring-2 sh-ring">
                ทุกหมวด
              </button>
              ${actualCategories.map((cat) => {
                const active = filterState.courseCategory === cat;
                return `
                  <button type="button" data-category-chip="${escapeHtml(cat)}" aria-pressed="${String(active)}"
                          class="sh-control shrink-0 min-h-[44px] px-3.5 rounded-full text-sm font-medium focus-visible:outline-none focus-visible:ring-2 sh-ring">
                    ${escapeHtml(cat)}
                  </button>
                `;
              }).join("")}
            </div>
          ` : ""}
        </div>
      </section>

      <div id="courseResultsLive" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
      <div id="courseDynamicArea" class="space-y-4"></div>
    </div>
  `;

  function updateCourseDynamicArea() {
    const dynEl = document.getElementById("courseDynamicArea");
    if (!dynEl) return;
    const resultsLive = document.getElementById("courseResultsLive");

    const hasActiveFilter =
      Boolean(normalizeSearchText(filterState.courseKeyword)) ||
      filterState.courseFileType !== "all" ||
      (showCategoryChips && filterState.courseCategory !== "all");

    if (hasActiveFilter) {
      let matched = allCourseMaterials;

      if (filterState.courseFileType !== "all") {
        matched = matched.filter((m) => (m.fileType || "").toLowerCase() === filterState.courseFileType);
      }
      if (showCategoryChips && filterState.courseCategory !== "all") {
        matched = matched.filter((m) => String(m.category || "").trim() === filterState.courseCategory);
      }
      if (normalizeSearchText(filterState.courseKeyword)) {
        matched = searchMaterialsInMemory(filterState.courseKeyword, matched);
      }

      if (!matched.length) {
        if (resultsLive) resultsLive.textContent = "";
        dynEl.innerHTML = renderEmptyState({
          title: "ไม่พบสื่อที่ตรงกับตัวกรอง",
          description: "ล้างตัวกรองหรือปรับคำค้นหาเพื่อดูรายการอื่น",
          showAction: false
        });
        return;
      }

      if (resultsLive) resultsLive.textContent = `พบสื่อที่ตรงเงื่อนไข ${matched.length} รายการ`;
      dynEl.innerHTML = `
        <p class="text-sm text-slate-600 dark:text-slate-400" aria-hidden="true">พบสื่อที่ตรงเงื่อนไข ${matched.length} รายการ</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          ${matched.map((file) => renderFileCard(file, {
            highlightQuery: filterState.courseKeyword,
            courseKey
          })).join("")}
        </div>
      `;
      bindFileCardPreviewEvents(dynEl, matched);
      return;
    }

    if (resultsLive) resultsLive.textContent = "";
    dynEl.innerHTML = `
      <section aria-label="บทเรียนใน${escapeHtml(courseTitle)}" class="space-y-3">
        <div class="flex flex-wrap items-end justify-between gap-1.5">
          <div>
            <h3 class="font-heading text-lg font-bold text-slate-900 dark:text-slate-100">บทเรียน</h3>
            <p class="text-sm text-slate-600 dark:text-slate-400">เลือกบทเพื่ออ่านสื่อ ทบทวนการ์ด หรือทำควิซ</p>
          </div>
          <span class="text-xs sm:text-sm text-slate-500 dark:text-slate-400">${chapters.length} บท</span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        ${chapters.map((ch, idx) => {
          const summary = getChapterProgressSummary(courseKey, ch.chapterKey);
          const isPinned = typeof store.isChapterPinned === "function"
            ? store.isChapterPinned(ch.chapterKey)
            : false;
          const isContinueChapter = Boolean(recentChapterKey && recentChapterKey === ch.chapterKey);

          const nextStep = summary.nextIncompleteStep || (summary.steps[0] || { key: "materials", label: "เริ่มทบทวน" });
          const primaryCtaLabel = summary.allStepsCompleted
            ? "ทบทวนอีกครั้ง"
            : (summary.percent > 0 ? `ทำขั้นถัดไป (${nextStep.label})` : "เริ่มทบทวน");
          const primaryCtaHref = `#/course/${encodeURIComponent(courseKey)}/chapter/${idx}/${nextStep.key}`;

          const workloadParts = [
            formatMaterialWorkloadLabel(summary.totalMaterials),
            summary.totalFlashcards > 0 ? formatFlashcardWorkloadLabel(summary.totalFlashcards) : "",
            summary.totalQuizzes > 0 ? formatQuizWorkloadLabel(summary.totalQuizzes) : ""
          ].filter(Boolean);

          return `
            <article class="rounded-xl sh-card bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col justify-between gap-4">
              <div class="space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="text-sm font-semibold sh-text-accent">บทที่ ${idx + 1}</span>
                    ${isContinueChapter ? `
                      <span class="inline-flex items-center text-xs font-bold px-2.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200">
                        ทำต่อ
                      </span>
                    ` : ""}
                  </div>

                  <button type="button"
                          data-pin-chapter-key="${escapeHtml(ch.chapterKey)}"
                          data-pin-chapter-index="${idx}"
                          aria-pressed="${String(isPinned)}"
                          aria-label="${isPinned ? `ยกเลิกปักหมุด ${escapeHtml(ch.title)}` : `ปักหมุด ${escapeHtml(ch.title)}`}"
                          title="${isPinned ? "ปักหมุดแล้ว" : "ปักหมุดบทนี้"}"
                          class="w-11 h-11 inline-flex items-center justify-center rounded-xl border transition focus-visible:outline-none focus-visible:ring-2 sh-ring ${
                            isPinned
                              ? "border-amber-400 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300"
                              : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          }">
                    <svg class="w-5 h-5" viewBox="0 0 24 24" fill="${isPinned ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
                    </svg>
                  </button>
                </div>

                <h3 class="font-heading text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                  ${escapeHtml(ch.title)}
                </h3>

                <div class="space-y-1">
                  <div class="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <span>ความก้าวหน้า</span>
                    <span class="sh-text-accent font-bold">${summary.percent}%</span>
                  </div>
                  <div class="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden" role="progressbar" aria-label="ความคืบหน้าบท ${escapeHtml(ch.title)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${summary.percent}" aria-valuetext="${summary.percent}%">
                    <div class="h-full sh-btn-accent transition-all duration-200" style="width: ${summary.percent}%"></div>
                  </div>
                </div>

                <p class="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  ${escapeHtml(workloadParts.join(" • "))}
                </p>
                <p class="text-xs text-slate-600 dark:text-slate-400">
                  ควิซล่าสุด: <strong class="text-slate-800 dark:text-slate-200">${escapeHtml(summary.latestQuizText)}</strong>
                </p>
              </div>

              <div class="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <a href="${primaryCtaHref}"
                   class="flex-1 inline-flex items-center justify-center min-h-[44px] px-3.5 rounded-xl text-sm font-semibold sh-btn-accent focus-visible:outline-none focus-visible:ring-2 sh-ring">
                  ${escapeHtml(primaryCtaLabel)}
                </a>

                ${summary.totalFlashcards > 0 ? `
                  <a href="#/course/${encodeURIComponent(courseKey)}/chapter/${idx}/flashcards"
                     aria-label="การ์ด ${escapeHtml(ch.title)}"
                     title="การ์ด"
                     class="inline-flex items-center justify-center min-h-[44px] px-3 rounded-xl text-sm font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                    การ์ด
                  </a>
                ` : ""}

                ${summary.totalQuizzes > 0 ? `
                  <a href="#/course/${encodeURIComponent(courseKey)}/chapter/${idx}/quiz"
                     aria-label="ควิซ ${escapeHtml(ch.title)}"
                     title="ควิซ"
                     class="inline-flex items-center justify-center min-h-[44px] px-3 rounded-xl text-sm font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                    ควิซ
                  </a>
                ` : ""}
              </div>
            </article>
          `;
        }).join("")}
        </div>
      </section>
    `;

    dynEl.querySelectorAll("[data-pin-chapter-key]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chKey = btn.getAttribute("data-pin-chapter-key");
        const chIdx = Number.parseInt(btn.getAttribute("data-pin-chapter-index") || "0", 10);
        const targetCh = chapters.find((c) => c.chapterKey === chKey);
        if (!targetCh || typeof store.togglePinChapter !== "function") return;

        store.togglePinChapter({
          chapterKey: targetCh.chapterKey,
          courseKey,
          chapterIndex: chIdx,
          title: targetCh.title,
          subject: targetCh.subject || courseTitle,
          grade: targetCh.grade || ""
        });
        updateCourseDynamicArea();
      });
    });
  }

  updateCourseDynamicArea();

  const toggleFilterBtn = document.getElementById("btnToggleCourseFilters");
  if (toggleFilterBtn) {
    toggleFilterBtn.addEventListener("click", () => {
      filterState.courseFiltersExpanded = !filterState.courseFiltersExpanded;
      renderCourseView(viewContainer, courseKey);
      document.getElementById("btnToggleCourseFilters")?.focus();
    });
  }

  const clearFiltersBtn = document.getElementById("btnClearCourseFilters");
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", () => {
      clearTimeout(filterState.courseSearchTimer);
      filterState.courseKeyword = "";
      filterState.courseFileType = "all";
      filterState.courseCategory = "all";
      renderCourseView(viewContainer, courseKey);
      document.getElementById("courseLocalSearch")?.focus();
    });
  }

  const localSearchInput = document.getElementById("courseLocalSearch");
  if (localSearchInput) {
    localSearchInput.addEventListener("input", () => {
      filterState.courseKeyword = localSearchInput.value;
      const labels = getActiveFilterLabels();
      const summaryEl = document.getElementById("courseActiveFilterSummary");
      const countEl = document.getElementById("courseFilterCount");
      const clearEl = document.getElementById("btnClearCourseFilters");
      if (summaryEl) {
        summaryEl.classList.toggle("hidden", labels.length === 0);
        summaryEl.classList.toggle("flex", labels.length > 0);
        summaryEl.querySelector('[aria-label="ตัวกรองที่ใช้งาน"]')?.replaceChildren(
          Object.assign(document.createElement("span"), { className: "text-xs font-semibold text-slate-600 dark:text-slate-400", textContent: "กำลังกรอง" }),
          ...labels.map((label) => {
            const chip = document.createElement("span");
            chip.className = "max-w-full truncate rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300";
            chip.textContent = label;
            return chip;
          })
        );
      }
      if (countEl) {
        countEl.textContent = String(labels.length);
        countEl.classList.toggle("hidden", labels.length === 0);
      }
      if (clearEl) {
        clearEl.classList.toggle("hidden", labels.length === 0);
        clearEl.setAttribute("tabindex", labels.length > 0 ? "0" : "-1");
        clearEl.setAttribute("aria-hidden", String(labels.length === 0));
      }
      clearTimeout(filterState.courseSearchTimer);
      filterState.courseSearchTimer = setTimeout(() => {
        updateCourseDynamicArea();
      }, SEARCH_DEBOUNCE_MS);
    });
  }

  viewContainer.querySelectorAll("[data-filetype-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const selectedType = btn.getAttribute("data-filetype-btn") || "all";
      filterState.courseFileType = selectedType;
      renderCourseView(viewContainer, courseKey);
      [...viewContainer.querySelectorAll("[data-filetype-btn]")].find((item) => item.getAttribute("data-filetype-btn") === selectedType)?.focus();
    });
  });

  viewContainer.querySelectorAll("[data-category-chip]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const selectedCategory = chip.getAttribute("data-category-chip") || "all";
      filterState.courseCategory = selectedCategory;
      renderCourseView(viewContainer, courseKey);
      [...viewContainer.querySelectorAll("[data-category-chip]")].find((item) => item.getAttribute("data-category-chip") === selectedCategory)?.focus();
    });
  });
}

function getStepStatusThaiLabel(status) {
  if (status === "completed") return "เสร็จ";
  if (status === "in_progress") return "กำลังทำ";
  return "ยังไม่เริ่ม";
}

function getStepStatusBadgeClass(status) {
  if (status === "completed") {
    return "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-800";
  }
  if (status === "in_progress") {
    return "bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-800";
  }
  return "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700";
}

function renderChapterView(viewContainer, params) {
  const { courseKey, chapterIndex, tab } = params;
  const chapters = getChapters(courseKey);
  const chapter = chapters[chapterIndex];
  const theme = getCourseTheme(courseKey);
  if (typeof loadLawFontIfNeeded === "function") {
    loadLawFontIfNeeded(theme.skin);
  }

  if (!chapter) {
    viewContainer.innerHTML = `
      ${renderBreadcrumb([
        { label: "หน้าแรก", href: "#/" },
        { label: courseKey }
      ])}
      ${renderEmptyState({
        title: "ไม่พบบทเรียนที่เลือก",
        description: "ลำดับบทเรียนอาจไม่ตรงกับข้อมูลปัจจุบัน",
        actionLabel: "กลับหน้ารายวิชา",
        actionHref: `#/course/${encodeURIComponent(courseKey)}`
      })}
    `;
    return;
  }

  const chapterMaterials = getMaterials(courseKey, chapter.chapterKey);
  const chapterFlashcards = getFlashcards(chapter.chapterKey);
  const chapterQuizzes = getQuizzes(chapter.chapterKey);
  const summary = getChapterProgressSummary(courseKey, chapter.chapterKey);
  const subjectName = chapter.subject || courseKey;

  let activeTab = tab;
  if (tab === "flashcards" && chapterFlashcards.length === 0) activeTab = "materials";
  if (tab === "quiz" && chapterQuizzes.length === 0) activeTab = "materials";

  if (typeof store.setLastVisited === "function") {
    store.setLastVisited({
      courseKey,
      chapterKey: chapter.chapterKey,
      chapterIndex,
      tab: activeTab,
      at: Date.now()
    });
  } else {
    store.set("lastVisited", {
      courseKey,
      chapterKey: chapter.chapterKey,
      chapterIndex,
      tab: activeTab,
      at: Date.now()
    });
  }

  const courseHref = `#/course/${encodeURIComponent(courseKey)}`;
  const headerNavHtml = `
    <div class="flex items-center justify-between gap-2">
      <div class="sm:hidden">
        <a href="${courseHref}"
           class="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 sh-ring">
          <span aria-hidden="true">←</span>
          <span class="truncate max-w-[220px]">${escapeHtml(subjectName)}</span>
        </a>
      </div>
      <div class="hidden sm:block">
        ${renderBreadcrumb([
          { label: "หน้าแรก", href: "#/" },
          { label: subjectName, href: courseHref }
        ])}
      </div>
    </div>
  `;

  const topActionStep = summary.nextIncompleteStep || summary.steps[0] || {
    stepNumber: 1,
    key: "materials",
    label: "อ่านสื่อ"
  };
  const topActionLabel = summary.allStepsCompleted
    ? "เริ่มทบทวน"
    : (summary.percent > 0 ? `ทำขั้นถัดไป (ขั้น ${topActionStep.stepNumber})` : "เริ่มทบทวน");
  const topActionHref = `#/course/${encodeURIComponent(courseKey)}/chapter/${chapterIndex}/${topActionStep.key}`;

  const stepsStripHtml = summary.steps.length > 0 ? `
    <div class="rounded-xl sh-box bg-white dark:bg-slate-900 p-3.5 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <a href="${topActionHref}"
           class="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl text-sm font-semibold sh-btn-accent focus-visible:outline-none focus-visible:ring-2 sh-ring">
          ${escapeHtml(topActionLabel)}
        </a>
        <span class="text-xs font-semibold text-slate-600 dark:text-slate-400">
          ความก้าวหน้าบทนี้ ${summary.percent}%
        </span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
        ${summary.steps.map((st) => {
          const stHref = `#/course/${encodeURIComponent(courseKey)}/chapter/${chapterIndex}/${st.key}`;
          const isActiveStep = activeTab === st.key;
          return `
            <a href="${stHref}"
               class="flex items-center justify-between gap-2 min-h-[44px] px-3 py-2 rounded-xl border transition focus-visible:outline-none focus-visible:ring-2 sh-ring ${
                 isActiveStep
                   ? "sh-soft-accent border-blue-300 dark:border-blue-700"
                   : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 hover:bg-slate-100 dark:hover:bg-slate-800/70"
               }">
              <span class="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                ${escapeHtml(st.badge)} ${escapeHtml(st.label)}
              </span>
              <span class="shrink-0 text-xs font-semibold px-2 py-0.5 rounded-full border ${getStepStatusBadgeClass(st.status)}">
                ${escapeHtml(getStepStatusThaiLabel(st.status))}
              </span>
            </a>
          `;
        }).join("")}
      </div>
    </div>
  ` : "";

  const tabDefinitions = [
    {
      key: "materials",
      label: "สื่อ",
      count: chapterMaterials.length,
      disabled: false,
      emptyMessage: "ยังไม่มีสื่อในบทนี้"
    },
    {
      key: "flashcards",
      label: "การ์ด",
      count: chapterFlashcards.length,
      disabled: chapterFlashcards.length === 0,
      emptyMessage: "ยังไม่มีการ์ดในบทนี้"
    },
    {
      key: "quiz",
      label: "ควิซ",
      count: chapterQuizzes.length,
      disabled: chapterQuizzes.length === 0,
      emptyMessage: "ยังไม่มีควิซในบทนี้"
    }
  ];

  const stickyTabsHtml = `
    <div class="sticky top-[56px] sm:top-[64px] z-20 py-2 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
      <nav class="grid grid-cols-3 gap-1.5" aria-label="ส่วนเนื้อหาในบทเรียน">
        ${tabDefinitions.map((t) => {
          const isCurrent = activeTab === t.key;
          if (t.disabled) {
            return `
              <button type="button"
                      data-disabled-tab-msg="${escapeHtml(t.emptyMessage)}"
                      aria-disabled="true"
                      class="w-full inline-flex items-center justify-center gap-1 min-h-[44px] px-2 rounded-xl text-sm font-medium border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/50 text-slate-400 dark:text-slate-500 opacity-65 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 sh-ring">
                <span>${escapeHtml(t.label)}</span>
                <span class="text-xs px-1.5 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400">0</span>
              </button>
            `;
          }

          const href = `#/course/${encodeURIComponent(courseKey)}/chapter/${chapterIndex}/${t.key}`;
          return `
            <a href="${href}" ${isCurrent ? 'aria-current="page"' : ""}
               class="w-full inline-flex items-center justify-center gap-1.5 min-h-[44px] px-2 rounded-xl text-sm font-semibold border whitespace-nowrap transition focus-visible:outline-none focus-visible:ring-2 sh-ring ${
                 isCurrent
                   ? "sh-btn-accent border-transparent"
                   : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
               }">
              <span>${escapeHtml(t.label)}</span>
              <span class="text-xs px-1.5 py-0.5 rounded-full ${isCurrent ? "bg-white/20 text-white" : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"}">
                ${t.count}
              </span>
            </a>
          `;
        }).join("")}
      </nav>
    </div>
  `;

  let tabContentHtml = "";

  if (activeTab === "materials") {
    if (!chapterMaterials.length) {
      tabContentHtml = renderEmptyState({
        title: "ไม่มีไฟล์ในบทนี้",
        description: "ยังไม่ได้เพิ่มสื่อการเรียนรู้ในบทเรียนนี้",
        actionLabel: "กลับหน้ารายวิชา",
        actionHref: courseHref
      });
    } else {
      tabContentHtml = `
        <div class="space-y-3">
          <p class="text-sm text-slate-600 dark:text-slate-400">${escapeHtml(formatMaterialWorkloadLabel(chapterMaterials.length))}</p>
          <div id="chapterMaterialsGrid" class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            ${chapterMaterials.map((file) => renderFileCard(file, { courseKey })).join("")}
          </div>
        </div>
      `;
    }
  } else if (activeTab === "flashcards") {
    tabContentHtml = `
      <div class="space-y-3">
        <p class="text-sm font-medium text-slate-600 dark:text-slate-400">${escapeHtml(formatFlashcardWorkloadLabel(chapterFlashcards.length))}</p>
        <div id="flashcardMountHost"></div>
      </div>
    `;
  } else if (activeTab === "quiz") {
    tabContentHtml = `
      <div class="space-y-3">
        <p class="text-sm font-medium text-slate-600 dark:text-slate-400">${escapeHtml(formatQuizWorkloadLabel(chapterQuizzes.length))}</p>
        <div id="quizMountHost"></div>
      </div>
    `;
  }

  viewContainer.innerHTML = `
    ${headerNavHtml}

    <section data-course="${escapeHtml(theme.skin)}" class="space-y-3.5">
      <div>
        <span class="text-sm font-semibold sh-text-accent">บทที่ ${chapterIndex + 1}</span>
        <h1 class="font-heading text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
          ${escapeHtml(chapter.title)}
        </h1>
      </div>

      ${stepsStripHtml}
      ${stickyTabsHtml}
      <div class="pt-1">${tabContentHtml}</div>
    </section>
  `;

  viewContainer.querySelectorAll("[data-disabled-tab-msg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const msg = btn.getAttribute("data-disabled-tab-msg") || "ยังไม่มีข้อมูลในส่วนนี้";
      if (typeof toastManager !== "undefined" && toastManager && typeof toastManager.show === "function") {
        toastManager.show({ message: msg, durationMs: 2500 });
      }
    });
  });

  if (activeTab === "materials" && chapterMaterials.length > 0) {
    const gridEl = document.getElementById("chapterMaterialsGrid");
    bindFileCardPreviewEvents(gridEl, chapterMaterials);
  } else if (activeTab === "flashcards" && window.flashcardController) {
    const hostEl = document.getElementById("flashcardMountHost");
    window.flashcardController.mount(hostEl, {
      courseKey,
      chapterIndex,
      chapter,
      cards: chapterFlashcards,
      theme
    });
  } else if (activeTab === "quiz" && window.quizController) {
    const hostEl = document.getElementById("quizMountHost");
    window.quizController.mount(hostEl, {
      courseKey,
      chapterIndex,
      chapter,
      questions: chapterQuizzes,
      theme,
      onReviewMaterial: (materialRef) => {
        const found = chapterMaterials.find(
          (m) => String(m.id || "").trim() === materialRef || String(m.drive_id || "").trim() === materialRef
        ) || chapterMaterials[0];
        if (found) {
          markMaterialViewedAndOpen(found);
        } else {
          router.navigate(`/course/${encodeURIComponent(courseKey)}/chapter/${chapterIndex}/materials`);
        }
      }
    });
  }
}

function renderSavedView(viewContainer) {
  const courses = getCourses();
  const pinnedList = typeof store.getPinnedChapters === "function"
    ? store.getPinnedChapters()
    : (store.get("pinned", []) || []);
  const lastVisited = typeof store.getLastVisited === "function"
    ? store.getLastVisited()
    : store.get("lastVisited", null);

  let continueBlockHtml = `<p class="text-sm text-slate-500 dark:text-slate-400">ยังไม่มีบทเรียนที่เรียนค้างไว้</p>`;
  if (lastVisited && lastVisited.courseKey) {
    const targetCourse = courses.find((c) => c.courseKey === lastVisited.courseKey);
    const chapters = getChapters(lastVisited.courseKey);
    const chIdx = typeof lastVisited.chapterIndex === "number" && chapters[lastVisited.chapterIndex]
      ? lastVisited.chapterIndex
      : 0;
    const targetChapter = chapters[chIdx] || chapters[0];
    const theme = getCourseTheme(lastVisited.courseKey);
    const relTime = formatRelativeThaiTime(lastVisited.at);
    const resumeHref = targetChapter
      ? `#/course/${encodeURIComponent(lastVisited.courseKey)}/chapter/${chIdx}/${lastVisited.tab || "materials"}`
      : `#/course/${encodeURIComponent(lastVisited.courseKey)}`;

    continueBlockHtml = `
      <div data-course="${escapeHtml(theme.skin)}" class="rounded-xl sh-border-accent bg-slate-50 dark:bg-slate-950 p-4 flex flex-wrap items-center justify-between gap-3">
        <div class="space-y-1">
          <p class="font-heading text-base font-bold text-slate-900 dark:text-slate-100">
            ${escapeHtml(targetCourse?.subject || lastVisited.courseKey)}
            ${targetChapter ? `— ${escapeHtml(targetChapter.title)}` : ""}
          </p>
          <p class="text-sm text-slate-600 dark:text-slate-400">
            ${relTime ? `เข้าชมล่าสุด: ${escapeHtml(relTime)}` : ""}
          </p>
        </div>
        <a href="${resumeHref}"
           class="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl text-sm font-semibold sh-btn-accent">
          เรียนต่อ
        </a>
      </div>
    `;
  }

  const pinnedBlockHtml = pinnedList.length === 0
    ? `<p class="text-sm text-slate-500 dark:text-slate-400">ยังไม่มีบทที่ปักหมุดไว้ กดปุ่มปักหมุดบนการ์ดบทในหน้าวิชาเพื่อเก็บไว้ทบทวน</p>`
    : `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        ${pinnedList.map((pin) => {
          const theme = getCourseTheme(pin.courseKey);
          const summary = getChapterProgressSummary(pin.courseKey, pin.chapterKey);
          const chHref = `#/course/${encodeURIComponent(pin.courseKey)}/chapter/${pin.chapterIndex || 0}/materials`;
          return `
            <article data-course="${escapeHtml(theme.skin)}" class="rounded-xl sh-card bg-slate-50 dark:bg-slate-950 p-4 flex flex-col justify-between gap-3">
              <div class="space-y-1">
                <span class="text-sm font-semibold sh-text-accent">${escapeHtml(pin.subject || pin.courseKey)} • ${summary.percent}%</span>
                <h4 class="font-heading text-base font-bold text-slate-900 dark:text-slate-100">${escapeHtml(cleanTitle(pin.title || pin.chapterKey))}</h4>
                <p class="text-sm text-slate-600 dark:text-slate-400">
                  ${escapeHtml(formatMaterialWorkloadLabel(summary.totalMaterials))} • ควิซล่าสุด: ${escapeHtml(summary.latestQuizText)}
                </p>
              </div>
              <div class="flex items-center gap-2">
                <a href="${chHref}" class="flex-1 inline-flex items-center justify-center min-h-[44px] px-3 rounded-xl text-sm font-semibold sh-btn-accent">เปิดบทเรียน</a>
                <button type="button" data-unpin-key="${escapeHtml(pin.chapterKey)}"
                        class="min-h-[44px] px-3 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
                  เอาออก
                </button>
              </div>
            </article>
          `;
        }).join("")}
      </div>
    `;

  viewContainer.innerHTML = `
    ${renderBreadcrumb([{ label: "หน้าแรก", href: "#/" }, { label: "บันทึก" }])}

    <div class="space-y-6">
      <section class="rounded-xl sh-box bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
        <h2 class="font-heading text-lg font-bold text-slate-900 dark:text-slate-100">เรียนค้างไว้</h2>
        ${continueBlockHtml}
      </section>

      <section class="rounded-xl sh-box bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
        <h2 class="font-heading text-lg font-bold text-slate-900 dark:text-slate-100">บทที่ปักหมุด (${pinnedList.length})</h2>
        ${pinnedBlockHtml}
      </section>

      <section class="rounded-xl sh-box bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
        <h2 class="font-heading text-lg font-bold text-slate-900 dark:text-slate-100">ย้ายข้อมูลความก้าวหน้าและรีเซ็ต</h2>
        <p class="text-sm text-slate-600 dark:text-slate-400">
          ส่งออกเป็นไฟล์ JSON ขนาดเล็กเพื่อนำไปนำเข้าบนอุปกรณ์อื่นได้โดยไม่ต้องเข้าสู่ระบบ
        </p>

        <div class="flex flex-wrap items-center gap-2.5 pt-1">
          <button id="btnExportProgress" type="button"
                  class="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400">
            ส่งออก JSON
          </button>

          <label class="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition">
            <span>นำเข้า JSON</span>
            <input id="inputImportProgressFile" type="file" accept="application/json,.json" class="sr-only" />
          </label>

          <button id="btnResetProgress" type="button"
                  class="min-h-[44px] px-4 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-sm font-semibold hover:bg-rose-100 dark:hover:bg-rose-900/60 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">
            ล้างความก้าวหน้า
          </button>
        </div>
      </section>
    </div>
  `;

  viewContainer.querySelectorAll("[data-unpin-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const chKey = btn.getAttribute("data-unpin-key");
      const target = pinnedList.find((p) => p.chapterKey === chKey);
      if (target && typeof store.togglePinChapter === "function") {
        store.togglePinChapter(target);
        renderSavedView(viewContainer);
      }
    });
  });

  const exportBtn = document.getElementById("btnExportProgress");
  if (exportBtn && typeof store.exportProgress === "function") {
    exportBtn.addEventListener("click", () => {
      const payload = store.exportProgress();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `socialhub-progress-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (typeof toastManager !== "undefined") {
        toastManager.show({ message: "ส่งออกไฟล์ความก้าวหน้าแล้ว", durationMs: 2500 });
      }
    });
  }

  const importInput = document.getElementById("inputImportProgressFile");
  if (importInput && typeof store.importProgress === "function") {
    importInput.addEventListener("change", (e) => {
      const file = e.target?.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          store.importProgress(String(reader.result || ""));
          if (typeof toastManager !== "undefined") {
            toastManager.show({ message: "นำเข้าความก้าวหน้าเรียบร้อยแล้ว", durationMs: 3000 });
          }
          renderSavedView(viewContainer);
          renderDesktopSidebar(router.getCurrentRoute());
        } catch (err) {
          alert("ไม่สามารถนำเข้าไฟล์ได้: " + (err?.message || "ไฟล์ไม่ถูกต้อง"));
        } finally {
          importInput.value = "";
        }
      };
      reader.readAsText(file, "utf-8");
    });
  }

  const resetBtn = document.getElementById("btnResetProgress");
  if (resetBtn && typeof store.resetProgress === "function") {
    resetBtn.addEventListener("click", () => {
      const confirmed = window.confirm("ยืนยันที่จะล้างความก้าวหน้าทั้งหมด (สื่อที่เปิดดู Flashcard คะแนนควิซ และบทที่ปักหมุด) หรือไม่?");
      if (!confirmed) return;
      store.resetProgress();
      if (typeof toastManager !== "undefined") {
        toastManager.show({ message: "ล้างความก้าวหน้าทั้งหมดแล้ว", durationMs: 2500 });
      }
      renderSavedView(viewContainer);
      renderDesktopSidebar(router.getCurrentRoute());
    });
  }
}

function renderSearchView(viewContainer, queryObj) {
  const initialQuery = String(queryObj?.q || "");

  viewContainer.innerHTML = `
    ${renderBreadcrumb([{ label: "หน้าแรก", href: "#/" }, { label: "ค้นหา" }])}

    <section class="space-y-5">
      <div class="space-y-2">
        <h2 class="font-heading text-xl font-bold text-slate-900 dark:text-slate-100">ค้นหาสื่อการเรียนรู้</h2>
        <div class="flex flex-col sm:flex-row gap-2">
          <input id="searchPageInput" type="search" value="${escapeHtml(initialQuery)}"
                 placeholder="พิมพ์คำค้นหา (ค้นจากชื่อไฟล์ บทเรียน หมวด และป้ายกำกับ)..."
                 class="flex-1 min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" />
          <button id="searchClearBtn" type="button"
                  class="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
            ล้างคำค้นหา
          </button>
        </div>
      </div>

      <div id="searchResultsContainer" class="space-y-6"></div>
    </section>
  `;

  const inputEl = document.getElementById("searchPageInput");
  const clearBtn = document.getElementById("searchClearBtn");
  const resultsEl = document.getElementById("searchResultsContainer");

  function runSearchRender(qText) {
    if (!resultsEl) return;
    const trimmed = String(qText || "").trim();
    if (!normalizeSearchText(trimmed)) {
      resultsEl.innerHTML = `
        <p class="text-sm text-slate-600 dark:text-slate-400">
          พิมพ์คำค้นหาเพื่อค้นหาสื่อจากทุกวิชาแบบทันที (ไม่เรียกข้อมูลซ้ำจากเซิร์ฟเวอร์)
        </p>
      `;
      return;
    }

    const matches = searchMaterialsInMemory(trimmed);
    if (!matches.length) {
      resultsEl.innerHTML = renderEmptyState({
        title: "ไม่พบผลการค้นหา",
        description: `ไม่พบสื่อที่ตรงกับ "${trimmed}" ลองใช้คำอื่น ตรวจสอบตัวสะกด หรือล้างคำค้นหาด้านบน`,
        showAction: false
      });
      return;
    }

    const groupedByCourse = new Map();
    matches.forEach((m) => {
      const cKey = m.course_folder || m.subject || "other";
      if (!groupedByCourse.has(cKey)) {
        groupedByCourse.set(cKey, {
          courseKey: cKey,
          subject: m.subject || cKey,
          grade: m.grade || "",
          items: []
        });
      }
      groupedByCourse.get(cKey).items.push(m);
    });

    resultsEl.innerHTML = `
      <p role="status" aria-live="polite" class="text-sm text-slate-600 dark:text-slate-400">
        พบทั้งหมด <strong class="text-slate-900 dark:text-slate-100">${matches.length}</strong> รายการ แยกตาม ${groupedByCourse.size} รายวิชา
      </p>
      ${[...groupedByCourse.values()].map((group) => {
        const theme = getCourseTheme(group.courseKey);
        return `
          <div data-course="${escapeHtml(theme.skin)}" class="space-y-3">
            <div class="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
              <h3 class="font-heading text-base sm:text-lg font-bold sh-text-accent">
                ${escapeHtml(group.subject)} ${group.grade ? `(${escapeHtml(group.grade)})` : ""}
              </h3>
              <span class="text-sm text-slate-600 dark:text-slate-400">${group.items.length} รายการ</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              ${group.items.map((file) => renderFileCard(file, {
                highlightQuery: trimmed,
                courseKey: group.courseKey
              })).join("")}
            </div>
          </div>
        `;
      }).join("")}
    `;

    bindFileCardPreviewEvents(resultsEl, matches);
  }

  runSearchRender(initialQuery);

  if (inputEl) {
    inputEl.addEventListener("input", () => {
      clearTimeout(filterState.searchPageTimer);
      filterState.searchPageTimer = setTimeout(() => {
        const nextVal = inputEl.value;
        runSearchRender(nextVal);
        const encoded = encodeURIComponent(nextVal.trim());
        const nextHash = `#/search${nextVal.trim() ? `?q=${encoded}` : ""}`;
        if (window.location.hash !== nextHash) {
          try {
            window.history.replaceState(null, "", nextHash);
          } catch {
            // ข้ามหากไม่รองรับ
          }
        }
      }, SEARCH_DEBOUNCE_MS);
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      if (inputEl) inputEl.value = "";
      runSearchRender("");
      try {
        window.history.replaceState(null, "", "#/search");
      } catch {
        // ข้าม
      }
      inputEl?.focus();
    });
  }
}

function renderFriendlyLoadError(viewContainer) {
  viewContainer.innerHTML = `
    <div class="rounded-xl sh-box bg-white dark:bg-slate-900 p-6 text-center space-y-4">
      <h2 class="font-heading text-lg font-bold text-slate-900 dark:text-slate-100">
        ยังเชื่อมต่อข้อมูลไม่ได้ในขณะนี้
      </h2>
      <p class="text-sm text-slate-600 dark:text-slate-400">
        สัญญาณเน็ตอาจไม่เสถียรหรือระบบกำลังตอบสนองช้า กรุณาลองใหม่อีกครั้ง
      </p>
      <button id="btnRetryLoadBundle" type="button"
              class="inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl text-sm font-semibold sh-btn-accent focus-visible:outline-none focus-visible:ring-2 sh-ring">
        ลองอีกครั้ง
      </button>
    </div>
  `;

  const retryBtn = document.getElementById("btnRetryLoadBundle");
  if (retryBtn) {
    retryBtn.addEventListener("click", async () => {
      retryBtn.disabled = true;
      const prevAria = retryBtn.getAttribute("aria-label");
      retryBtn.setAttribute("aria-label", "กำลังลองใหม่");
      try {
        await loadBundle((bundle) => {
          currentBundle = bundle;
          executeRouteRender();
        }, { forceRefresh: true });
      } catch {
        retryBtn.disabled = false;
        retryBtn.setAttribute("aria-label", prevAria || "ลองอีกครั้ง");
        renderFriendlyLoadError(viewContainer);
      }
    });
  }
}

function executeRouteRender() {
  if (window.flashcardController && typeof window.flashcardController.unmount === "function") {
    window.flashcardController.unmount();
  }
  if (window.quizController && typeof window.quizController.unmount === "function") {
    window.quizController.unmount();
  }

  const viewContainer = document.getElementById("routerView");
  const footerContainer = document.getElementById("appFooterSlot");
  if (!viewContainer) return;

  const route = router.getCurrentRoute();
  updateMainNavActive(route);
  renderDesktopSidebar(route);

  if (footerContainer) {
    footerContainer.innerHTML = renderAppFooter(currentBundle?.generatedAt);
  }

  if (!isBundleLoaded && !currentBundle) {
    viewContainer.innerHTML = renderBreadcrumb([{ label: "หน้าแรก" }]) + renderSkeletonCards(4);
    return;
  }

  if (route.name === "home") {
    renderHomeView(viewContainer);
    return;
  }

  if (route.name === "course") {
    renderCourseView(viewContainer, route.params.courseKey);
    return;
  }

  if (route.name === "chapter") {
    renderChapterView(viewContainer, route.params);
    return;
  }

  if (route.name === "saved") {
    renderSavedView(viewContainer);
    return;
  }

  if (route.name === "search") {
    renderSearchView(viewContainer, route.query);
    return;
  }

  viewContainer.innerHTML = `
    ${renderBreadcrumb([{ label: "หน้าแรก", href: "#/" }, { label: "ไม่พบหน้า (404)" }])}
    ${renderEmptyState({
      title: "404 — ไม่พบหน้าที่ต้องการ",
      description: "ลิงก์ที่คุณเปิดอาจไม่ถูกต้องหรือถูกย้ายไปแล้ว",
      actionLabel: "กลับหน้าแรก",
      actionHref: "#/"
    })}
  `;
}

let lastAcceptedHash = window.location.hash || "#/";
let isRevertingHash = false;

function handleRouterChange() {
  if (isRevertingHash) {
    isRevertingHash = false;
    return;
  }

  const nextHash = window.location.hash || "#/";
  if (window.quizController && typeof window.quizController.hasInProgressAttempt === "function" && window.quizController.hasInProgressAttempt()) {
    const prevHash = lastAcceptedHash;
    const ok = window.confirm("คุณกำลังทำแบบทดสอบค้างอยู่ หากออกตอนนี้คำตอบในรอบนี้จะหายไป ยืนยันที่จะออกหรือไม่?");
    if (!ok) {
      isRevertingHash = true;
      window.location.hash = prevHash;
      return;
    }
  }

  lastAcceptedHash = nextHash;
  executeRouteRender();
}

// ==========================================
// 7. Event Listeners (Bundle Update / Offline / Init)
// ==========================================
window.addEventListener("bundle:updated", (e) => {
  showBundleUpdateToast(e?.detail?.data || currentBundle);
});

window.addEventListener("bundle:offline", () => {
  if (typeof toastManager !== "undefined") {
    toastManager.show({
      message: "กำลังใช้ข้อมูลที่บันทึกไว้ในเครื่อง",
      durationMs: 5000
    });
  }
});

window.addEventListener("beforeunload", (e) => {
  if (window.quizController && typeof window.quizController.hasInProgressAttempt === "function" && window.quizController.hasInProgressAttempt()) {
    e.preventDefault();
    e.returnValue = "";
  }
});

document.addEventListener("DOMContentLoaded", async () => {
  initTheme();

  router.start(() => {
    handleRouterChange();
  });

  const btnRefresh = document.getElementById("btnRefresh");
  if (btnRefresh) {
    btnRefresh.addEventListener("click", async () => {
      btnRefresh.disabled = true;
      btnRefresh.classList.add("opacity-60");
      try {
        await loadBundle((fresh) => {
          currentBundle = fresh;
          executeRouteRender();
        }, { forceRefresh: true });
        if (typeof toastManager !== "undefined") {
          toastManager.show({ message: "อัปเดตข้อมูลล่าสุดแล้ว", durationMs: 2500 });
        }
      } catch {
        if (typeof toastManager !== "undefined") {
          toastManager.show({ message: "กำลังใช้ข้อมูลที่บันทึกไว้ในเครื่อง", durationMs: 4000 });
        }
      } finally {
        btnRefresh.disabled = false;
        btnRefresh.classList.remove("opacity-60");
      }
    });
  }

  try {
    await loadBundle((bundle) => {
      currentBundle = bundle;
      executeRouteRender();
    }, { forceRefresh: false });
  } catch (err) {
    console.error("โหลดข้อมูลเริ่มต้นไม่สำเร็จ:", err);
    const viewContainer = document.getElementById("routerView");
    if (viewContainer && !currentBundle) {
      renderFriendlyLoadError(viewContainer);
    } else {
      executeRouteRender();
    }
  }
});
