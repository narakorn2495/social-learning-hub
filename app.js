/**
 * Data Layer (loadBundle + Cache-First + Grouping Helpers)
 * และ App Shell Orchestrator (Theme, Router, Sidebar, Bottom Nav, Toast)
 */
const GAS_WEB_APP_URL = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.gasWebAppUrl)
  || "https://script.google.com/macros/s/AKfycbxikPSxFQLDFLEYYp2lOA41CGheNEv5iGTYIosUDJVY81tKzBAVf26px9CnlsBtMcUJ/exec";

const BUNDLE_CACHE_KEY = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.bundleCacheKey)
  || "socialhub:v1:bundle";
const BUNDLE_TTL_MS = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.bundleTtlMs)
  || 30 * 60 * 1000;

let currentBundle = null;
let pendingUpdatedBundle = null;
let inflightBundlePromise = null;
let isBundleLoaded = false;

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
// 2. Data Layer: Cache-First (Stale-While-Revalidate)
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
      const res = await fetch(GAS_WEB_APP_URL, { method: "GET" });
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

    const isStale = (Date.now() - cached.savedAt) > BUNDLE_TTL_MS;
    if (!isStale) {
      return currentBundle;
    }

    fetchBundleFromServer()
      .then((freshData) => {
        writeBundleCache(freshData);
        const oldVer = String(cached.data.version || "");
        const newVer = String(freshData.version || "");
        if (oldVer !== newVer) {
          pendingUpdatedBundle = freshData;
          window.dispatchEvent(new CustomEvent("bundle:updated", {
            detail: { oldVersion: oldVer, newVersion: newVer, data: freshData }
          }));
        }
      })
      .catch((err) => {
        console.warn("Revalidate เบื้องหลังไม่สำเร็จ:", err);
        window.dispatchEvent(new CustomEvent("bundle:offline", {
          detail: { error: err.message, data: cached.data }
        }));
      });

    return currentBundle;
  }

  try {
    const freshData = await fetchBundleFromServer();
    writeBundleCache(freshData);
    currentBundle = freshData;
    pendingUpdatedBundle = null;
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
// 3. Grouping & Sorting Helpers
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
        materialCount: 0
      });
    }
    map.get(courseKey).materialCount += 1;
  });

  return [...map.values()].sort((a, b) =>
    extractLeadingNumber(a.courseKey) - extractLeadingNumber(b.courseKey)
  );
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
      const orderA = a.order != null ? a.order : 9999;
      const orderB = b.order != null ? b.order : 9999;
      if (orderA !== orderB) return orderA - orderB;
      return String(a.title || "").localeCompare(String(b.title || ""), "th");
    });
}

function matchChapterKey(item, chapterKey) {
  if (!chapterKey || chapterKey === "all") return true;
  if (chapterKey.includes("/")) {
    const [targetCourse, targetChapter] = chapterKey.split("/");
    const courseMatch = currentBundle?.materials?.some(
      (m) => m.course_folder === targetCourse && m.subject === item.subject
    );
    return Boolean(courseMatch) && String(item.chapter || "").trim() === targetChapter;
  }
  return String(item.chapter || "").trim() === chapterKey;
}

function getFlashcards(chapterKey) {
  const cards = currentBundle?.flashcards || [];
  return cards.filter((c) => matchChapterKey(c, chapterKey));
}

function getQuizzes(chapterKey) {
  const quizzes = currentBundle?.quizzes || [];
  return quizzes.filter((q) => matchChapterKey(q, chapterKey));
}

// ==========================================
// 4. Sidebar, Bottom Nav & Placeholder Views (Step 2)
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
          <span class="truncate">${course.subject || course.courseKey} ${course.grade ? `(${course.grade})` : ""}</span>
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
                  <span class="truncate">${idx + 1}. ${ch.title}</span>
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

function renderCurrentRouteView() {
  const viewContainer = document.getElementById("routerView");
  const footerContainer = document.getElementById("appFooterSlot");
  if (!viewContainer) return;

  const route = router.getCurrentRoute();
  updateBottomNavActive(route);
  renderDesktopSidebar(route);

  if (footerContainer) {
    footerContainer.innerHTML = renderAppFooter(currentBundle?.generatedAt);
  }

  // แสดง Skeleton ตอนโหลดข้อมูลครั้งแรก
  if (!isBundleLoaded && !currentBundle) {
    viewContainer.innerHTML = renderBreadcrumb([{ label: "หน้าแรก" }]) + renderSkeletonCards(4);
    return;
  }

  // 1. หน้าแรก (#/)
  if (route.name === "home") {
    const courses = getCourses();
    const lastVisited = store.get("lastVisited", null);
    viewContainer.innerHTML = `
      ${renderBreadcrumb([{ label: "หน้าแรก" }])}
      <section class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-heading text-xl font-bold text-slate-900 dark:text-slate-100">รายวิชาทั้งหมด</h2>
          ${lastVisited && lastVisited.courseKey ? `
            <a href="#/course/${encodeURIComponent(lastVisited.courseKey)}" class="inline-flex items-center min-h-11 px-3.5 rounded-xl text-sm border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
              เรียนต่อวิชาล่าสุด
            </a>
          ` : ""}
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          ${courses.map((c) => {
            const theme = getCourseTheme(c.courseKey);
            return `
              <a href="#/course/${encodeURIComponent(c.courseKey)}"
                 class="block rounded-2xl border-2 ${theme.accentBorder} bg-white dark:bg-slate-900 p-5 space-y-3 hover:shadow-sm transition focus-visible:outline-none focus-visible:ring-2 ${theme.ring}">
                <span class="inline-block text-xs font-semibold px-2.5 py-1 rounded-full border ${theme.accentSoftBg}">
                  ${c.grade || "มัธยมศึกษา"}
                </span>
                <h3 class="font-heading text-lg font-bold text-slate-900 dark:text-slate-100">${c.subject || c.courseKey}</h3>
                <p class="text-sm text-slate-600 dark:text-slate-400">จำนวนสื่อ ${c.materialCount} รายการ</p>
              </a>
            `;
          }).join("")}
        </div>
      </section>
    `;
    return;
  }

  // 2. หน้ารายวิชา (#/course/:courseKey)
  if (route.name === "course") {
    const courseKey = route.params.courseKey;
    const chapters = getChapters(courseKey);
    const theme = getCourseTheme(courseKey);
    const courseTitle = chapters[0]?.subject || courseKey;

    if (!chapters.length) {
      viewContainer.innerHTML = `
        ${renderBreadcrumb([{ label: "หน้าแรก", href: "#/" }, { label: courseKey }])}
        ${renderEmptyState({
          title: "ไม่พบรายวิชานี้",
          description: "อาจมีการเปลี่ยนชื่อโฟลเดอร์วิชาหรือยังไม่มีบทเรียนในระบบ",
          actionLabel: "กลับหน้าแรก",
          actionHref: "#/"
        })}
      `;
      return;
    }

    store.set("lastVisited", {
      courseKey,
      chapterKey: "",
      tab: "materials",
      at: Date.now()
    });

    viewContainer.innerHTML = `
      ${renderBreadcrumb([
        { label: "หน้าแรก", href: "#/" },
        { label: courseTitle }
      ])}
      <section class="space-y-4">
        <h2 class="font-heading text-xl font-bold text-slate-900 dark:text-slate-100">${courseTitle} — สารบัญบทเรียน</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          ${chapters.map((ch, idx) => `
            <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div class="text-xs font-semibold ${theme.accentText}">บทที่ ${idx + 1} • ${ch.materialCount} สื่อ</div>
              <h3 class="font-heading text-base font-bold text-slate-900 dark:text-slate-100">${ch.title}</h3>
              <div class="flex flex-wrap gap-2 pt-1">
                <a href="#/course/${encodeURIComponent(courseKey)}/chapter/${idx}/materials"
                   class="inline-flex items-center justify-center min-h-11 px-3.5 rounded-xl text-sm font-medium ${theme.accentBg} transition">
                  สื่อการเรียน
                </a>
                <a href="#/course/${encodeURIComponent(courseKey)}/chapter/${idx}/flashcards"
                   class="inline-flex items-center justify-center min-h-11 px-3.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                  การ์ดทบทวน
                </a>
                <a href="#/course/${encodeURIComponent(courseKey)}/chapter/${idx}/quiz"
                   class="inline-flex items-center justify-center min-h-11 px-3.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                  แบบทดสอบ
                </a>
              </div>
            </div>
          `).join("")}
        </div>
      </section>
    `;
    return;
  }

  // 3. หน้าบทเรียน (#/course/:courseKey/chapter/:chapterIndex/:tab)
  if (route.name === "chapter") {
    const { courseKey, chapterIndex, tab } = route.params;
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

    store.set("lastVisited", {
      courseKey,
      chapterKey: chapter.chapterKey,
      tab,
      at: Date.now()
    });

    const tabsHtml = ["materials", "flashcards", "quiz"].map((t) => {
      const labelMap = { materials: "สื่อการเรียน", flashcards: "การ์ดทบทวน", quiz: "แบบทดสอบ" };
      const isCurrent = tab === t;
      return `
        <a href="#/course/${encodeURIComponent(courseKey)}/chapter/${chapterIndex}/${t}"
           class="inline-flex items-center justify-center min-h-11 px-4 rounded-xl text-sm font-medium transition ${
             isCurrent ? theme.accentBg : "border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
           }">
          ${labelMap[t]}
        </a>
      `;
    }).join("");

    let bodyHtml = "";
    if (tab === "materials") {
      const mats = getMaterials(courseKey, chapter.chapterKey);
      if (!mats.length) {
        bodyHtml = renderEmptyState({
          title: "ไม่มีไฟล์ในบทนี้",
          description: "ยังไม่ได้เพิ่มสื่อการเรียนรู้ในบทเรียนนี้",
          actionLabel: "กลับหน้ารายวิชา",
          actionHref: `#/course/${encodeURIComponent(courseKey)}`
        });
      } else {
        bodyHtml = `
          <ul class="space-y-3">
            ${mats.map((m) => `
              <li class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span class="text-xs font-semibold uppercase ${theme.accentText}">${m.fileType || m.category}</span>
                  <h4 class="font-bold text-base text-slate-900 dark:text-slate-100">${m.title}</h4>
                </div>
                <div class="flex gap-2">
                  ${m.previewUrl ? `<a href="${m.previewUrl}" target="_blank" rel="noopener" class="inline-flex items-center min-h-11 px-3.5 rounded-xl text-sm ${theme.accentBg}">เปิดดู</a>` : ""}
                  ${m.downloadUrl ? `<a href="${m.downloadUrl}" target="_blank" rel="noopener" class="inline-flex items-center min-h-11 px-3.5 rounded-xl text-sm border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200">ดาวน์โหลด</a>` : ""}
                </div>
              </li>
            `).join("")}
          </ul>
        `;
      }
    } else if (tab === "flashcards") {
      const cards = getFlashcards(chapter.chapterKey);
      bodyHtml = cards.length
        ? `<div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-sm text-slate-700 dark:text-slate-300">มีแฟลชการ์ดทั้งหมด ${cards.length} ใบในบทนี้ (พร้อมใช้งานเต็มรูปแบบใน Step ถัดไป)</div>`
        : renderEmptyState({
          title: "ยังไม่มีการ์ดทบทวนในบทนี้",
          description: "สามารถเพิ่มคำถาม-คำตอบได้ที่แท็บ flashcards ใน Google Sheet",
          actionLabel: "ดูสื่อการเรียนในบทนี้",
          actionHref: `#/course/${encodeURIComponent(courseKey)}/chapter/${chapterIndex}/materials`
        });
    } else if (tab === "quiz") {
      const quizzes = getQuizzes(chapter.chapterKey);
      bodyHtml = quizzes.length
        ? `<div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-sm text-slate-700 dark:text-slate-300">มีแบบทดสอบทั้งหมด ${quizzes.length} ข้อในบทนี้</div>`
        : renderEmptyState({
          title: "ยังไม่มีแบบทดสอบในบทนี้",
          description: "สามารถเพิ่มคำถามได้ที่แท็บ quizzes ใน Google Sheet",
          actionLabel: "ดูสื่อการเรียนในบทนี้",
          actionHref: `#/course/${encodeURIComponent(courseKey)}/chapter/${chapterIndex}/materials`
        });
    }

    viewContainer.innerHTML = `
      ${renderBreadcrumb([
        { label: "หน้าแรก", href: "#/" },
        { label: chapter.subject || courseKey, href: `#/course/${encodeURIComponent(courseKey)}` },
        { label: chapter.title }
      ])}
      <section class="space-y-4">
        <h2 class="font-heading text-xl font-bold text-slate-900 dark:text-slate-100">${chapter.title}</h2>
        <div class="flex flex-wrap gap-2">${tabsHtml}</div>
        ${bodyHtml}
      </section>
    `;
    return;
  }

  // 4. หน้าค้นหา (#/search?q=)
  if (route.name === "search") {
    const q = String(route.query?.q || "").trim();
    const qLower = q.toLowerCase();
    const materials = currentBundle?.materials || [];
    const results = !qLower
      ? []
      : materials.filter((m) =>
        String(m.title || "").toLowerCase().includes(qLower) ||
        String(m.chapter || "").toLowerCase().includes(qLower) ||
        String(m.subject || "").toLowerCase().includes(qLower) ||
        String(m.tag || "").toLowerCase().includes(qLower)
      );

    viewContainer.innerHTML = `
      ${renderBreadcrumb([{ label: "หน้าแรก", href: "#/" }, { label: "ค้นหา" }])}
      <section class="space-y-4">
        <h2 class="font-heading text-xl font-bold text-slate-900 dark:text-slate-100">ค้นหาสื่อการเรียนรู้</h2>
        <form id="searchForm" class="flex flex-col sm:flex-row gap-2">
          <input id="searchPageInput" type="search" value="${q.replace(/"/g, "&quot;")}" placeholder="พิมพ์คำค้นหา เช่น ศาสนา, กฎหมาย, เงินออม..."
                 class="flex-1 min-h-11 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" />
          <button type="submit" class="min-h-11 px-5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium text-sm">
            ค้นหา
          </button>
        </form>
        ${!q
          ? `<p class="text-sm text-slate-500 dark:text-slate-400">พิมพ์คำค้นหาเพื่อค้นหาสื่อจากทุกวิชาและทุกบทเรียน</p>`
          : results.length === 0
            ? renderEmptyState({
              title: "ไม่พบผลการค้นหา",
              description: `ไม่พบสื่อที่ตรงกับคำว่า "${q}"`,
              actionLabel: "กลับหน้าแรก",
              actionHref: "#/"
            })
            : `
              <p class="text-sm text-slate-600 dark:text-slate-400">พบ ${results.length} รายการสำหรับ "${q}"</p>
              <ul class="space-y-2.5">
                ${results.map((item) => `
                  <li class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span class="text-xs text-slate-500 dark:text-slate-400">${item.subject} • ${formatDisplayChapter(item.chapter)}</span>
                      <h3 class="font-bold text-base text-slate-900 dark:text-slate-100">${item.title}</h3>
                    </div>
                    ${item.previewUrl ? `<a href="${item.previewUrl}" target="_blank" rel="noopener" class="inline-flex items-center min-h-11 px-3.5 rounded-xl text-sm bg-blue-600 text-white">เปิดดู</a>` : ""}
                  </li>
                `).join("")}
              </ul>
            `
        }
      </section>
    `;

    const form = document.getElementById("searchForm");
    if (form) {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const nextQ = document.getElementById("searchPageInput")?.value.trim() || "";
        router.navigate(`/search?q=${encodeURIComponent(nextQ)}`);
      });
    }
    return;
  }

  // 5. หน้า 404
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

// ==========================================
// 6. Event Listeners (Bundle Update / Offline / Init)
// ==========================================
window.addEventListener("bundle:updated", (e) => {
  toastManager.show({
    message: "มีเนื้อหาอัปเดตใหม่ · แตะเพื่อรีเฟรช",
    actionLabel: "รีเฟรช",
    durationMs: 10000,
    onAction: async () => {
      await loadBundle((fresh) => {
        currentBundle = fresh;
        pendingUpdatedBundle = null;
        renderCurrentRouteView();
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

document.addEventListener("DOMContentLoaded", async () => {
  initTheme();

  router.start(() => {
    renderCurrentRouteView();
  });

  const btnRefresh = document.getElementById("btnRefresh");
  if (btnRefresh) {
    btnRefresh.addEventListener("click", async () => {
      try {
        await loadBundle((fresh) => {
          currentBundle = fresh;
          pendingUpdatedBundle = null;
          renderCurrentRouteView();
        }, { forceRefresh: true });
      } catch (err) {
        toastManager.show({ message: "กำลังใช้ข้อมูลที่บันทึกไว้", durationMs: 4000 });
      }
    });
  }

  try {
    await loadBundle((bundle) => {
      currentBundle = bundle;
      renderCurrentRouteView();
    }, { forceRefresh: false });
  } catch (err) {
    console.error("โหลดข้อมูลเริ่มต้นไม่สำเร็จ:", err);
    renderCurrentRouteView();
  }
});
