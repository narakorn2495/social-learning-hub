/**
 * Data Layer (loadBundle + Cache-First + Grouping Helpers)
 * และ App Shell Orchestrator (3 หน้าหลัก, ค้นหาแบบ Substring + Debounce, การ์ดสื่อ, Preview, Flashcard, Quiz)
 */
const GAS_WEB_APP_URL = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.gasWebAppUrl)
  || "https://script.google.com/macros/s/AKfycbxikPSxFQLDFLEYYp2lOA41CGheNEv5iGTYIosUDJVY81tKzBAVf26px9CnlsBtMcUJ/exec";

const BUNDLE_CACHE_KEY = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.bundleCacheKey)
  || "socialhub:v1:bundle";
const BUNDLE_TTL_MS = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.bundleTtlMs)
  || 30 * 60 * 1000;
const SEARCH_DEBOUNCE_MS = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.searchDebounceMs)
  || 200;

let currentBundle = null;
let inflightBundlePromise = null;
let isBundleLoaded = false;

const filterState = {
  courseCategory: "all",
  courseFileType: "all",
  courseKeyword: "",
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
    btn.setAttribute("aria-pressed", String(isDark));
    btn.textContent = isDark ? "โหมดสว่าง" : "โหมดมืด";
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

async function fetchBundleFromServer() {
  if (inflightBundlePromise) {
    return inflightBundlePromise;
  }

  inflightBundlePromise = (async () => {
    try {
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

    fetchBundleFromServer()
      .then((freshData) => {
        const prevSerialized = JSON.stringify(cached.data);
        const nextSerialized = JSON.stringify(freshData);
        writeBundleCache(freshData);
        if (prevSerialized !== nextSerialized) {
          currentBundle = freshData;
          if (typeof onRender === "function") {
            onRender(currentBundle, { source: "network-fresh", savedAt: Date.now() });
          }
          window.dispatchEvent(new CustomEvent("bundle:updated", {
            detail: { data: freshData }
          }));
        }
      })
      .catch((err) => {
        console.warn("Revalidate เบื้องหลังไม่สำเร็จ:", err);
      });

    return currentBundle;
  }

  try {
    const freshData = await fetchBundleFromServer();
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
// 3. Grouping, Sorting & Client Search Helpers
// ==========================================
function extractLeadingNumber(str) {
  const match = String(str || "").trim().match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : 9999;
}

function formatDisplayChapter(chapterRaw) {
  return String(chapterRaw || "")
    .trim()
    .replace(/^\d+[\s._-]*/, "") || String(chapterRaw || "").trim();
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
    .filter((m) => !courseKey || m.course_folder === courseKey)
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
      const orderA = a.order != null && a.order !== "" && !Number.isNaN(Number(a.order))
        ? Number(a.order)
        : 9999;
      const orderB = b.order != null && b.order !== "" && !Number.isNaN(Number(b.order))
        ? Number(b.order)
        : 9999;
      if (orderA !== orderB) return orderA - orderB;
      return String(a.title || "").localeCompare(String(b.title || ""), "th");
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
      formatDisplayChapter(item.chapter || ""),
      item.chapter || "",
      item.category || "",
      item.tag || ""
    ].join(" "));

    return haystack.includes(normQuery);
  });
}

// ==========================================
// 4. File Card Component (การ์ดไฟล์)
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
  if (t === "image") return "รูปภาพ";
  return fileType || "ไฟล์";
}

function markMaterialViewedAndOpen(file, containerEl = null) {
  if (!file) return;
  const matKey = String(file.id || file.drive_id || file.title);

  const viewedMap = store.get("viewedMaterials", {}) || {};
  viewedMap[matKey] = Date.now();
  store.set("viewedMaterials", viewedMap);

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
  const fType = file.fileType || file.category || "other";
  const viewedMap = store.get("viewedMaterials", {});
  const matKey = String(file.id || file.drive_id || file.title);
  const isViewed = Boolean(viewedMap && viewedMap[matKey]);

  const titleHtml = highlightQuery ? highlightText(file.title, highlightQuery) : escapeHtml(file.title);
  const categoryHtml = highlightQuery ? highlightText(file.category || getFileTypeLabel(fType), highlightQuery) : escapeHtml(file.category || getFileTypeLabel(fType));
  const tagHtml = file.tag
    ? (highlightQuery ? highlightText(file.tag, highlightQuery) : escapeHtml(file.tag))
    : "";

  return `
    <article data-material-id="${escapeHtml(matKey)}"
             class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3.5 transition hover:border-slate-300 dark:hover:border-slate-700">
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border ${theme.accentSoftBg}">
            <span aria-hidden="true">${getFileTypeIcon(fType)}</span>
            <span>${categoryHtml}</span>
          </div>

          <div class="flex items-center gap-1.5 flex-wrap">
            ${tagHtml ? `
              <span class="inline-flex items-center text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
                ${tagHtml}
              </span>
            ` : ""}
            <span data-viewed-badge="${escapeHtml(matKey)}"
                  class="${isViewed ? "inline-flex" : "hidden"} items-center text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200">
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
                class="flex-1 inline-flex items-center justify-center min-h-11 px-3.5 rounded-xl text-sm font-semibold ${theme.accentBg} transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
          ดู
        </button>

        ${file.downloadUrl ? `
          <a href="${escapeHtml(file.downloadUrl)}" target="_blank" rel="noopener noreferrer"
             class="inline-flex items-center justify-center min-h-11 px-3.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            ดาวน์โหลด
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
// 5. Sidebar, Bottom Nav & Main Views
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
      <div class="space-y-1.5">
        <a href="#/course/${encodeURIComponent(course.courseKey)}"
           class="flex items-center justify-between min-h-11 px-3 py-2 rounded-xl text-sm font-semibold border transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
             isCourseActive ? theme.accentSoftBg : "border-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
           }">
          <span class="truncate">${escapeHtml(course.subject || course.courseKey)} ${course.grade ? `(${escapeHtml(course.grade)})` : ""}</span>
          <span class="text-xs opacity-75">${chapters.length} บท</span>
        </a>
        <ul class="pl-3 space-y-1">
          ${chapters.map((ch, idx) => {
            const isChActive = isCourseActive && activeRoute?.name === "chapter" && activeRoute.params.chapterIndex === idx;
            const tab = isChActive ? activeRoute.params.tab : "materials";
            return `
              <li>
                <a href="#/course/${encodeURIComponent(course.courseKey)}/chapter/${idx}/${tab}"
                   class="flex items-center min-h-11 px-3 py-1.5 rounded-xl text-sm transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
                     isChActive
                       ? `${theme.accentBg} font-medium`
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

function updateBottomNavActive(route) {
  const homeLink = document.getElementById("navHome");
  const courseLink = document.getElementById("navCourses");
  const searchLink = document.getElementById("navSearch");

  const activeCls = "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold";
  const idleCls = "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800";

  [homeLink, courseLink, searchLink].forEach((el) => {
    if (!el) return;
    el.className = `flex-1 flex items-center justify-center min-h-11 rounded-xl text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${idleCls}`;
  });

  if (route.name === "home" && homeLink) {
    homeLink.className = `flex-1 flex items-center justify-center min-h-11 rounded-xl text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${activeCls}`;
  } else if ((route.name === "course" || route.name === "chapter") && courseLink) {
    courseLink.className = `flex-1 flex items-center justify-center min-h-11 rounded-xl text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${activeCls}`;
  } else if (route.name === "search" && searchLink) {
    searchLink.className = `flex-1 flex items-center justify-center min-h-11 rounded-xl text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${activeCls}`;
  }
}

function renderHomeView(viewContainer) {
  const courses = getCourses();
  const lastVisited = store.get("lastVisited", null);

  let continueCardHtml = "";
  if (lastVisited && lastVisited.courseKey) {
    const targetCourse = courses.find((c) => c.courseKey === lastVisited.courseKey);
    const chapters = getChapters(lastVisited.courseKey);
    const chIdx = typeof lastVisited.chapterIndex === "number" ? lastVisited.chapterIndex : 0;
    const targetChapter = chapters[chIdx] || chapters[0];
    const theme = getCourseTheme(lastVisited.courseKey);

    const resumeHref = targetChapter
      ? `#/course/${encodeURIComponent(lastVisited.courseKey)}/chapter/${chapters.indexOf(targetChapter)}/${lastVisited.tab || "materials"}`
      : `#/course/${encodeURIComponent(lastVisited.courseKey)}`;

    continueCardHtml = `
      <section aria-label="เรียนต่อจากที่ค้างไว้" class="rounded-2xl border-2 ${theme.accentBorder} bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div class="space-y-1 min-w-0">
          <span class="inline-block text-xs font-semibold px-2.5 py-0.5 rounded-full border ${theme.accentSoftBg}">
            เรียนต่อจากที่ค้างไว้
          </span>
          <h2 class="font-heading text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
            ${escapeHtml(targetCourse?.subject || lastVisited.courseKey)}
            ${targetChapter ? `— ${escapeHtml(targetChapter.title)}` : ""}
          </h2>
        </div>
        <a href="${resumeHref}"
           class="inline-flex items-center justify-center min-h-11 px-4 rounded-xl text-sm font-semibold ${theme.accentBg} transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
          เรียนต่อเลย
        </a>
      </section>
    `;
  }

  viewContainer.innerHTML = `
    ${renderBreadcrumb([{ label: "หน้าแรก" }])}
    <div class="space-y-6">
      <section aria-label="ค้นหาสื่อการเรียนรู้" class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-2.5">
        <label for="homeSearchInput" class="block font-heading text-base font-bold text-slate-900 dark:text-slate-100">
          ค้นหาใบความรู้ วิดีโอ ภาพ หรือบทเรียน
        </label>
        <div class="flex flex-col sm:flex-row gap-2">
          <input id="homeSearchInput" type="search" placeholder="พิมพ์คำค้นหา เช่น ศาสนา, กฎหมาย, การออม..."
                 class="flex-1 min-h-11 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-base text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" />
          <button id="homeSearchGoBtn" type="button"
                  class="min-h-11 px-5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold hover:opacity-90 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            ค้นหา
          </button>
        </div>
      </section>

      ${continueCardHtml}

      <section aria-label="รายวิชา" class="space-y-3">
        <h2 class="font-heading text-lg font-bold text-slate-900 dark:text-slate-100">รายวิชาทั้งหมด</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          ${courses.map((c) => {
            const theme = getCourseTheme(c.courseKey);
            return `
              <a href="#/course/${encodeURIComponent(c.courseKey)}"
                 class="group block rounded-2xl border-2 ${theme.accentBorder} bg-white dark:bg-slate-900 p-5 space-y-3 hover:shadow-md transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
                <div class="flex items-center justify-between gap-2">
                  <span class="inline-block text-xs font-semibold px-2.5 py-1 rounded-full border ${theme.accentSoftBg}">
                    ${escapeHtml(c.grade || "มัธยมศึกษา")}
                  </span>
                  <span class="text-xs font-semibold ${theme.accentText}">เปิดวิชา →</span>
                </div>
                <h3 class="font-heading text-lg font-bold text-slate-900 dark:text-slate-100">
                  ${escapeHtml(c.subject || c.courseKey)}
                </h3>
                <p class="text-sm text-slate-600 dark:text-slate-400">
                  ${c.chapterCount} บทเรียน • ${c.materialCount} สื่อ
                </p>
              </a>
            `;
          }).join("")}
        </div>
      </section>
    </div>
  `;

  const searchInput = document.getElementById("homeSearchInput");
  const searchGoBtn = document.getElementById("homeSearchGoBtn");

  const goSearch = () => {
    const q = (searchInput?.value || "").trim();
    router.navigate(`/search?q=${encodeURIComponent(q)}`);
  };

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
        goSearch();
      }
    });
  }

  if (searchGoBtn) {
    searchGoBtn.addEventListener("click", () => {
      clearTimeout(filterState.homeSearchTimer);
      goSearch();
    });
  }
}

function renderCourseView(viewContainer, courseKey) {
  const chapters = getChapters(courseKey);
  const allCourseMaterials = getMaterials(courseKey, "all");
  const theme = getCourseTheme(courseKey);
  const courseTitle = chapters[0]?.subject || allCourseMaterials[0]?.subject || courseKey;
  const quizBestMap = store.get("quizBest", {}) || {};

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

  const actualCategories = [...new Set(
    allCourseMaterials.map((m) => String(m.category || "").trim()).filter(Boolean)
  )];

  const fileTypeOptions = [
    { key: "all", label: "ทั้งหมด" },
    { key: "pdf", label: "PDF" },
    { key: "video", label: "วิดีโอ" },
    { key: "image", label: "ภาพ" }
  ];

  viewContainer.innerHTML = `
    ${renderBreadcrumb([
      { label: "หน้าแรก", href: "#/" },
      { label: courseTitle }
    ])}

    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span class="inline-block text-xs font-semibold px-2.5 py-0.5 rounded-full border ${theme.accentSoftBg}">
            ${escapeHtml(chapters[0]?.grade || allCourseMaterials[0]?.grade || "")}
          </span>
          <h2 class="font-heading text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            ${escapeHtml(courseTitle)}
          </h2>
        </div>
        <span class="text-sm text-slate-600 dark:text-slate-400">${chapters.length} บทเรียน • ${allCourseMaterials.length} สื่อ</span>
      </div>

      <section aria-label="ตัวกรองและค้นหาในรายวิชา" class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5">
        <div class="flex flex-col sm:flex-row gap-3">
          <input id="courseLocalSearch" type="search" value="${escapeHtml(filterState.courseKeyword)}"
                 placeholder="ค้นหาชื่อไฟล์ บทเรียน หรือป้ายกำกับในวิชานี้..."
                 class="flex-1 min-h-11 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-base text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 ${theme.ring}" />

          <div class="flex flex-wrap gap-1.5" role="group" aria-label="กรองตามประเภทไฟล์">
            ${fileTypeOptions.map((opt) => {
              const active = filterState.courseFileType === opt.key;
              return `
                <button type="button" data-filetype-btn="${opt.key}"
                        class="min-h-11 px-3.5 rounded-xl text-sm font-medium border transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
                          active
                            ? `${theme.accentBg} border-transparent`
                            : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }">
                  ${opt.label}
                </button>
              `;
            }).join("")}
          </div>
        </div>

        ${actualCategories.length > 0 ? `
          <div class="flex items-center gap-2 overflow-x-auto pb-1" role="group" aria-label="กรองตามหมวดหมู่">
            <button type="button" data-category-chip="all"
                    class="shrink-0 min-h-11 px-3.5 rounded-full text-xs sm:text-sm font-medium border transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
                      filterState.courseCategory === "all"
                        ? theme.accentSoftBg + " font-semibold"
                        : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }">
              ทุกหมวด
            </button>
            ${actualCategories.map((cat) => {
              const active = filterState.courseCategory === cat;
              return `
                <button type="button" data-category-chip="${escapeHtml(cat)}"
                        class="shrink-0 min-h-11 px-3.5 rounded-full text-xs sm:text-sm font-medium border transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
                          active
                            ? theme.accentSoftBg + " font-semibold"
                            : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }">
                  ${escapeHtml(cat)}
                </button>
              `;
            }).join("")}
          </div>
        ` : ""}
      </section>

      <div id="courseDynamicArea" class="space-y-4"></div>
    </div>
  `;

  function updateCourseDynamicArea() {
    const dynEl = document.getElementById("courseDynamicArea");
    if (!dynEl) return;

    const hasActiveFilter =
      Boolean(normalizeSearchText(filterState.courseKeyword)) ||
      filterState.courseFileType !== "all" ||
      filterState.courseCategory !== "all";

    if (hasActiveFilter) {
      let matched = allCourseMaterials;

      if (filterState.courseFileType !== "all") {
        matched = matched.filter((m) => (m.fileType || "").toLowerCase() === filterState.courseFileType);
      }
      if (filterState.courseCategory !== "all") {
        matched = matched.filter((m) => String(m.category || "").trim() === filterState.courseCategory);
      }
      if (normalizeSearchText(filterState.courseKeyword)) {
        matched = searchMaterialsInMemory(filterState.courseKeyword, matched);
      }

      if (!matched.length) {
        dynEl.innerHTML = renderEmptyState({
          title: "ไม่พบสื่อที่ตรงกับตัวกรอง",
          description: "ลองเปลี่ยนคำค้นหาหรือเลือกประเภทไฟล์/หมวดหมู่ใหม่อีกครั้ง",
          actionLabel: "ดูบทเรียนทั้งหมด",
          actionHref: `#/course/${encodeURIComponent(courseKey)}`
        });
        return;
      }

      dynEl.innerHTML = `
        <p class="text-sm text-slate-600 dark:text-slate-400">พบสื่อที่ตรงเงื่อนไข ${matched.length} รายการ</p>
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

    dynEl.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        ${chapters.map((ch, idx) => {
          const qBest = quizBestMap[ch.chapterKey];
          const displayQuizScore = qBest
            ? (typeof qBest.latestScore === "number" ? `${qBest.latestScore}/${qBest.total}` : `${qBest.score}/${qBest.total}`)
            : null;
          const bestQuizScore = qBest && typeof qBest.score === "number" ? `${qBest.score}/${qBest.total}` : null;

          return `
            <article class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col justify-between gap-4">
              <div class="space-y-1.5">
                <div class="flex items-center justify-between gap-2 text-xs font-semibold ${theme.accentText}">
                  <span>บทที่ ${idx + 1}</span>
                  <span>${ch.materialCount} สื่อ</span>
                </div>
                <h3 class="font-heading text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                  ${escapeHtml(ch.title)}
                </h3>

                ${displayQuizScore ? `
                  <div class="pt-1 flex flex-wrap items-center gap-1.5 text-xs">
                    <span class="inline-flex items-center px-2.5 py-0.5 rounded-full font-semibold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800">
                      ทดสอบล่าสุด ${escapeHtml(displayQuizScore)}
                    </span>
                    ${bestQuizScore && bestQuizScore !== displayQuizScore ? `
                      <span class="text-slate-500 dark:text-slate-400">(สูงสุด ${escapeHtml(bestQuizScore)})</span>
                    ` : ""}
                  </div>
                ` : ""}

                <div data-chapter-progress-slot="${escapeHtml(ch.chapterKey)}" class="pt-1"></div>
              </div>

              <div class="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <a href="#/course/${encodeURIComponent(courseKey)}/chapter/${idx}/materials"
                   class="flex-1 inline-flex items-center justify-center min-h-11 px-3.5 rounded-xl text-sm font-semibold ${theme.accentBg} transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
                  เข้าสู่บทเรียน
                </a>
                <a href="#/course/${encodeURIComponent(courseKey)}/chapter/${idx}/flashcards"
                   class="inline-flex items-center justify-center min-h-11 px-3 rounded-xl text-sm font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                  การ์ด
                </a>
                <a href="#/course/${encodeURIComponent(courseKey)}/chapter/${idx}/quiz"
                   class="inline-flex items-center justify-center min-h-11 px-3 rounded-xl text-sm font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                  ควิซ
                </a>
              </div>
            </article>
          `;
        }).join("")}
      </div>
    `;
  }

  updateCourseDynamicArea();

  const localSearchInput = document.getElementById("courseLocalSearch");
  if (localSearchInput) {
    localSearchInput.addEventListener("input", () => {
      clearTimeout(filterState.courseSearchTimer);
      filterState.courseSearchTimer = setTimeout(() => {
        filterState.courseKeyword = localSearchInput.value;
        updateCourseDynamicArea();
      }, SEARCH_DEBOUNCE_MS);
    });
  }

  viewContainer.querySelectorAll("[data-filetype-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      filterState.courseFileType = btn.getAttribute("data-filetype-btn") || "all";
      renderCourseView(viewContainer, courseKey);
    });
  });

  viewContainer.querySelectorAll("[data-category-chip]").forEach((chip) => {
    chip.addEventListener("click", () => {
      filterState.courseCategory = chip.getAttribute("data-category-chip") || "all";
      renderCourseView(viewContainer, courseKey);
    });
  });
}

function renderChapterView(viewContainer, params) {
  const { courseKey, chapterIndex, tab } = params;
  const chapters = getChapters(courseKey);
  const chapter = chapters[chapterIndex];
  const theme = getCourseTheme(courseKey);

  if (!chapter) {
    viewContainer.innerHTML = `
      ${renderBreadcrumb([
        { label: "หน้าแรก", href: "#/" },
        { label: courseKey, href: `#/course/${encodeURIComponent(courseKey)}` },
        { label: "ไม่พบบทเรียน" }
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

  let activeTab = tab;
  if (tab === "flashcards" && chapterFlashcards.length === 0) activeTab = "materials";
  if (tab === "quiz" && chapterQuizzes.length === 0) activeTab = "materials";

  store.set("lastVisited", {
    courseKey,
    chapterKey: chapter.chapterKey,
    chapterIndex,
    tab: activeTab,
    at: Date.now()
  });

  const tabDefinitions = [
    {
      key: "materials",
      label: "สื่อการเรียน",
      count: chapterMaterials.length,
      disabled: false,
      emptyReason: ""
    },
    {
      key: "flashcards",
      label: "Flashcard",
      count: chapterFlashcards.length,
      disabled: chapterFlashcards.length === 0,
      emptyReason: "ไม่มี Flashcard ในบทนี้"
    },
    {
      key: "quiz",
      label: "แบบทดสอบ",
      count: chapterQuizzes.length,
      disabled: chapterQuizzes.length === 0,
      emptyReason: "ไม่มีแบบทดสอบในบทนี้"
    }
  ];

  const stickyTabsHtml = `
    <div class="sticky top-[57px] sm:top-[65px] z-20 -mx-4 px-4 py-2 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
      <div class="flex items-center gap-2 overflow-x-auto" role="tablist" aria-label="หมวดเนื้อหาในบทเรียน">
        ${tabDefinitions.map((t) => {
          const isCurrent = activeTab === t.key;
          if (t.disabled) {
            return `
              <button type="button" disabled aria-disabled="true" title="${escapeHtml(t.emptyReason)}"
                      class="shrink-0 inline-flex items-center gap-1.5 min-h-11 px-3.5 rounded-xl text-sm font-medium border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/50 text-slate-400 dark:text-slate-600 cursor-not-allowed">
                <span>${escapeHtml(t.label)}</span>
                <span class="text-xs">(0 • ${escapeHtml(t.emptyReason)})</span>
              </button>
            `;
          }

          const href = `#/course/${encodeURIComponent(courseKey)}/chapter/${chapterIndex}/${t.key}`;
          return `
            <a href="${href}" role="tab" aria-selected="${isCurrent}"
               class="shrink-0 inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl text-sm font-semibold border transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring} ${
                 isCurrent
                   ? `${theme.accentBg} border-transparent`
                   : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
               }">
              <span>${escapeHtml(t.label)}</span>
              <span class="text-xs px-1.5 py-0.5 rounded-full ${isCurrent ? "bg-white/20 text-white" : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"}">
                ${t.count}
              </span>
            </a>
          `;
        }).join("")}
      </div>
    </div>
  `;

  let tabContentHtml = "";

  if (activeTab === "materials") {
    if (!chapterMaterials.length) {
      tabContentHtml = renderEmptyState({
        title: "ไม่มีไฟล์ในบทนี้",
        description: "ยังไม่ได้เพิ่มสื่อการเรียนรู้ในบทเรียนนี้",
        actionLabel: "กลับหน้ารายวิชา",
        actionHref: `#/course/${encodeURIComponent(courseKey)}`
      });
    } else {
      tabContentHtml = `
        <div id="chapterMaterialsGrid" class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          ${chapterMaterials.map((file) => renderFileCard(file, { courseKey })).join("")}
        </div>
      `;
    }
  } else if (activeTab === "flashcards") {
    tabContentHtml = `<div id="flashcardMountHost"></div>`;
  } else if (activeTab === "quiz") {
    tabContentHtml = `<div id="quizMountHost"></div>`;
  }

  viewContainer.innerHTML = `
    ${renderBreadcrumb([
      { label: "หน้าแรก", href: "#/" },
      { label: chapter.subject || courseKey, href: `#/course/${encodeURIComponent(courseKey)}` },
      { label: chapter.title }
    ])}

    <section class="space-y-4">
      <div>
        <span class="text-xs font-semibold ${theme.accentText}">บทที่ ${chapterIndex + 1}</span>
        <h2 class="font-heading text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
          ${escapeHtml(chapter.title)}
        </h2>
      </div>

      ${stickyTabsHtml}
      <div class="pt-1">${tabContentHtml}</div>
    </section>
  `;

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
                 class="flex-1 min-h-11 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" />
          <button id="searchClearBtn" type="button"
                  class="min-h-11 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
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
        description: `ไม่พบสื่อที่ตรงกับ "${trimmed}" ลองใช้คำอื่นหรือตรวจสอบตัวสะกด`,
        actionLabel: "กลับหน้าแรก",
        actionHref: "#/"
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
      <p class="text-sm text-slate-600 dark:text-slate-400">
        พบทั้งหมด <strong class="text-slate-900 dark:text-slate-100">${matches.length}</strong> รายการ แยกตาม ${groupedByCourse.size} รายวิชา
      </p>
      ${[...groupedByCourse.values()].map((group) => {
        const theme = getCourseTheme(group.courseKey);
        return `
          <div class="space-y-3">
            <div class="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
              <h3 class="font-heading text-base sm:text-lg font-bold ${theme.accentText}">
                ${escapeHtml(group.subject)} ${group.grade ? `(${escapeHtml(group.grade)})` : ""}
              </h3>
              <span class="text-xs text-slate-500 dark:text-slate-400">${group.items.length} รายการ</span>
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
  updateBottomNavActive(route);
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
// 6. Event Listeners (Bundle Update / Offline / Init)
// ==========================================
window.addEventListener("bundle:updated", () => {
  toastManager.show({
    message: "มีเนื้อหาอัปเดตใหม่ · แตะเพื่อรีเฟรช",
    actionLabel: "รีเฟรช",
    durationMs: 10000,
    onAction: async () => {
      await loadBundle((fresh) => {
        currentBundle = fresh;
        executeRouteRender();
      }, { forceRefresh: true });
    }
  });
});

window.addEventListener("bundle:offline", () => {
  toastManager.show({
    message: "กำลังใช้ข้อมูลที่บันทึกไว้",
    durationMs: 5000
  });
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
      const originalText = btnRefresh.textContent;
      btnRefresh.disabled = true;
      btnRefresh.textContent = "กำลังโหลด...";
      try {
        await loadBundle((fresh) => {
          currentBundle = fresh;
          executeRouteRender();
        }, { forceRefresh: true });
        toastManager.show({ message: "อัปเดตข้อมูลล่าสุดแล้ว", durationMs: 2500 });
      } catch (err) {
        toastManager.show({ message: "กำลังใช้ข้อมูลที่บันทึกไว้", durationMs: 4000 });
      } finally {
        btnRefresh.disabled = false;
        btnRefresh.textContent = originalText || "รีเฟรช";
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
    executeRouteRender();
  }
});
