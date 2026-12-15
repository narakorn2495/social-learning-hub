const GAS_WEB_APP_URL = "https://script.google.com/macros/s/AKfycbxikPSxFQLDFLEYYp2lOA41CGheNEv5iGTYIosUDJVY81tKzBAVf26px9CnlsBtMcUJ/exec";

// ค่าคงที่สำหรับจัดการ Cache ฝั่งเบราว์เซอร์ (แก้ไขเวลา TTL ได้ที่นี่)
const BUNDLE_CACHE_KEY = "socialhub:v1:bundle";
const BUNDLE_TTL_MS = 30 * 60 * 1000; // 30 นาที

let currentBundle = null;
let inflightBundlePromise = null;

/**
 * อ่านแคชจาก localStorage อย่างปลอดภัย (รองรับ Private Mode / โควตาเต็ม)
 */
function readBundleCache() {
  try {
    const raw = localStorage.getItem(BUNDLE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.data) return null;
    return parsed; // { data, savedAt }
  } catch (err) {
    console.warn("ไม่สามารถอ่าน localStorage ได้:", err);
    return null;
  }
}

/**
 * บันทึกแคชลง localStorage อย่างปลอดภัย
 */
function writeBundleCache(data) {
  try {
    const payload = {
      data: data,
      savedAt: Date.now()
    };
    localStorage.setItem(BUNDLE_CACHE_KEY, JSON.stringify(payload));
  } catch (err) {
    console.warn("ไม่สามารถบันทึก localStorage ได้ (พื้นที่เต็มหรือโหมดไม่ระบุตัวตน):", err);
  }
}

/**
 * ดึงข้อมูล Bundle จากเซิร์ฟเวอร์ (กันการยิงซ้ำด้วย inflightBundlePromise)
 */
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

/**
 * โหลดข้อมูลแบบ Cache-First (Stale-While-Revalidate)
 * @param {Function} onRender - callback รับค่า bundle ไปแสดงผลทันที
 * @param {Object} options - { forceRefresh: boolean }
 */
async function loadBundle(onRender, options = {}) {
  const { forceRefresh = false } = options;
  const cached = readBundleCache();

  // 1. ถ้ามีแคชและไม่ได้บังคับรีเฟรช -> แสดงผลทันทีจากแคช
  if (cached && !forceRefresh) {
    currentBundle = cached.data;
    if (typeof onRender === "function") {
      onRender(currentBundle, { source: "cache", savedAt: cached.savedAt });
    }

    const isStale = (Date.now() - cached.savedAt) > BUNDLE_TTL_MS;
    if (!isStale) {
      return currentBundle;
    }

    // 2. ถ้าแคชเกิน TTL 30 นาที -> Revalidate เบื้องหลังเงียบๆ
    fetchBundleFromServer()
      .then((freshData) => {
        writeBundleCache(freshData);
        const oldVersion = String(cached.data.version || "");
        const newVersion = String(freshData.version || "");

        // ถ้า version เปลี่ยน ให้ยิง event แจ้งเตือนแทนการ render ทับหน้าจอทันที
        if (oldVersion !== newVersion) {
          window.dispatchEvent(new CustomEvent("bundle:updated", {
            detail: { oldVersion, newVersion, data: freshData }
          }));
        }
      })
      .catch((err) => {
        console.warn("ตรวจสอบอัปเดตเบื้องหลังไม่สำเร็จ (ใช้งานโหมดออฟไลน์):", err);
        window.dispatchEvent(new CustomEvent("bundle:offline", {
          detail: { error: err.message, data: cached.data }
        }));
      });

    return currentBundle;
  }

  // 3. กรณีไม่มีแคชเลย หรือกดบังคับรีเฟรช -> ดึงตรงจากเซิร์ฟเวอร์
  try {
    const freshData = await fetchBundleFromServer();
    writeBundleCache(freshData);
    currentBundle = freshData;
    if (typeof onRender === "function") {
      onRender(currentBundle, { source: "network", savedAt: Date.now() });
    }
    return currentBundle;
  } catch (err) {
    // หากดึงข้อมูลล้มเหลว แต่ยังพอมีแคชเก่าตกค้างอยู่ ให้กู้คืนมาใช้ต่อ
    if (cached && cached.data) {
      currentBundle = cached.data;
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

/**
 * ฟังก์ชันส่งคำสั่ง POST ไปยัง Apps Script (ใช้ text/plain เพื่อเลี่ยง CORS Preflight)
 * เตรียมไว้สำหรับ Step Admin และระบบบันทึกความก้าวหน้าในอนาคต
 */
async function postToGas(payload) {
  const res = await fetch(GAS_WEB_APP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain;charset=utf-8"
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

// ==========================================
// ฟังก์ชันช่วยจัดกลุ่มและเรียงลำดับข้อมูล (Helpers)
// ==========================================

/**
 * ดึงเลขลำดับนำหน้าข้อความ เช่น "01ศาสนา" -> 1, "02_กฎหมาย" -> 2
 */
function extractLeadingNumber(str) {
  const match = String(str || "").trim().match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : 9999;
}

/**
 * ตัดเลขนำหน้าและสัญลักษณ์คั่นออกจากชื่อบท เช่น "01ศาสนา" -> "ศาสนา"
 */
function formatDisplayChapter(chapterRaw) {
  return String(chapterRaw || "")
    .trim()
    .replace(/^\d+[\s._-]*/, "") || String(chapterRaw || "").trim();
}

/**
 * คืนค่ารายวิชาทั้งหมด เรียงตามลำดับโฟลเดอร์
 * @returns {Array<{ courseKey, subject, grade, materialCount }>}
 */
function getCourses() {
  const materials = currentBundle?.materials || [];
  const map = new Map();

  materials.forEach((m) => {
    const courseKey = m.course_folder || `${m.subject}_${m.grade}`;
    if (!map.has(courseKey)) {
      map.set(courseKey, {
        courseKey: courseKey,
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

/**
 * คืนค่ารายชื่อบทเรียนในรายวิชาที่ระบุ เรียงตามเลขนำหน้า และตัดเลขนำหน้าออกจาก title
 * @param {string} courseKey
 */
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
          chapterKey: chapterKey,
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

/**
 * คืนค่ารายการสื่อการสอนตามรายวิชาและบทเรียน (เรียงตาม order ที่ครูกำหนด)
 */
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

/**
 * ตัวช่วยเทียบ chapterKey (รองรับทั้งรูปแบบ "course_folder/chapter" และชื่อ "chapter" เดี่ยวๆ)
 */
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

/**
 * คืนค่ารายการ Flashcards ตาม chapterKey
 */
function getFlashcards(chapterKey) {
  const cards = currentBundle?.flashcards || [];
  return cards.filter((c) => matchChapterKey(c, chapterKey));
}

/**
 * คืนค่ารายการ Quizzes ตาม chapterKey
 */
function getQuizzes(chapterKey) {
  const quizzes = currentBundle?.quizzes || [];
  return quizzes.filter((q) => matchChapterKey(q, chapterKey));
}

// ==========================================
// ส่วนแสดงผลทดสอบชั่วคราวสำหรับ Step 1 (Raw Data Inspector)
// ==========================================

const CATEGORY_LABELS = {
  pdf: "PDF",
  image: "รูปภาพ",
  video: "วิดีโอ",
  other: "ไฟล์อื่นๆ"
};

function renderRawInspector(bundle, meta = {}) {
  const inspectorEl = document.getElementById("rawDataInspector");
  if (!inspectorEl || !bundle) return;

  const courses = getCourses();
  const sampleChapters = courses.length > 0 ? getChapters(courses[0].courseKey) : [];
  const sampleChapterKey = sampleChapters.length > 0 ? sampleChapters[0].chapterKey : "";

  const summary = {
    source: meta.source || "unknown",
    version: bundle.version,
    generatedAt: bundle.generatedAt,
    counts: {
      materials: bundle.materials?.length || 0,
      flashcards: bundle.flashcards?.length || 0,
      quizzes: bundle.quizzes?.length || 0
    },
    groupedCourses: courses,
    firstCourseChapters: sampleChapters,
    sampleMaterial: bundle.materials?.[0] || null,
    sampleFlashcardsForFirstChapter: sampleChapterKey ? getFlashcards(sampleChapterKey).slice(0, 2) : [],
    sampleQuizzesForFirstChapter: sampleChapterKey ? getQuizzes(sampleChapterKey).slice(0, 2) : []
  };

  inspectorEl.textContent = JSON.stringify(summary, null, 2);
}

function populateSelectOptions(selectEl, defaultLabel, items, valueKey = null, labelKey = null) {
  if (!selectEl) return;
  const optionsHtml = items.map((item) => {
    const val = valueKey ? item[valueKey] : item;
    const lbl = labelKey ? item[labelKey] : item;
    return `<option value="${val}">${lbl}</option>`;
  }).join("");
  selectEl.innerHTML = `<option value="all">${defaultLabel}</option>` + optionsHtml;
}

function updateFilters() {
  const materials = currentBundle?.materials || [];
  const subjectEl = document.getElementById("subjectFilter");
  const gradeEl = document.getElementById("gradeFilter");
  const chapterEl = document.getElementById("chapterFilter");

  const currentSubject = subjectEl.value;
  const currentGrade = gradeEl.value;
  const currentChapter = chapterEl.value;

  const uniqueSubjects = [...new Set(materials.map((m) => m.subject).filter(Boolean))];
  populateSelectOptions(subjectEl, "ทุกวิชา", uniqueSubjects);
  subjectEl.value = uniqueSubjects.includes(currentSubject) ? currentSubject : "all";

  const bySubject = subjectEl.value === "all"
    ? materials
    : materials.filter((m) => m.subject === subjectEl.value);

  const uniqueGrades = [...new Set(bySubject.map((m) => m.grade).filter(Boolean))];
  populateSelectOptions(gradeEl, "ทุกระดับชั้น", uniqueGrades);
  gradeEl.value = uniqueGrades.includes(currentGrade) ? currentGrade : "all";

  const bySubjectGrade = gradeEl.value === "all"
    ? bySubject
    : bySubject.filter((m) => m.grade === gradeEl.value);

  // ใช้ระบบจัดกลุ่มบทเรียนที่ตัดเลขนำหน้าแล้ว แต่ส่งค่า raw chapter เป็น value
  const chapterMap = new Map();
  bySubjectGrade.forEach((m) => {
    if (m.chapter && !chapterMap.has(m.chapter)) {
      chapterMap.set(m.chapter, {
        value: m.chapter,
        label: formatDisplayChapter(m.chapter)
      });
    }
  });
  const sortedChapters = [...chapterMap.values()].sort(
    (a, b) => extractLeadingNumber(a.value) - extractLeadingNumber(b.value)
  );

  populateSelectOptions(chapterEl, "ทุกบทเรียน", sortedChapters, "value", "label");
  chapterEl.value = sortedChapters.some((c) => c.value === currentChapter) ? currentChapter : "all";
}

function renderGroupedMaterials() {
  const materials = currentBundle?.materials || [];
  const keyword = document.getElementById("searchInput").value.trim().toLowerCase();
  const subject = document.getElementById("subjectFilter").value;
  const grade = document.getElementById("gradeFilter").value;
  const chapter = document.getElementById("chapterFilter").value;
  const category = document.getElementById("categoryFilter").value;

  const filtered = materials.filter((item) => {
    const fType = item.fileType || item.category;
    const matchText =
      !keyword ||
      String(item.title || "").toLowerCase().includes(keyword) ||
      String(item.chapter || "").toLowerCase().includes(keyword) ||
      String(item.subject || "").toLowerCase().includes(keyword) ||
      String(item.tag || "").toLowerCase().includes(keyword);
    const matchSubject = subject === "all" || item.subject === subject;
    const matchGrade = grade === "all" || item.grade === grade;
    const matchChapter = chapter === "all" || item.chapter === chapter;
    const matchCategory = category === "all" || fType === category;
    return matchText && matchSubject && matchGrade && matchChapter && matchCategory;
  });

  document.getElementById("resultCount").textContent = `พบไฟล์สื่อทั้งหมด ${filtered.length} รายการ`;
  const container = document.getElementById("chaptersContainer");

  if (!filtered.length) {
    container.innerHTML = `<div class="bg-white p-8 rounded-2xl border border-slate-200 text-center text-slate-500">ไม่พบไฟล์ที่ตรงกับตัวกรองที่เลือก</div>`;
    return;
  }

  const map = new Map();
  filtered.forEach((item) => {
    const key = `${item.course_folder}::${item.chapter}`;
    if (!map.has(key)) {
      map.set(key, {
        subject: item.subject,
        grade: item.grade,
        rawChapter: item.chapter,
        displayChapter: formatDisplayChapter(item.chapter),
        files: []
      });
    }
    map.get(key).files.push(item);
  });

  const groups = [...map.values()].sort(
    (a, b) => extractLeadingNumber(a.rawChapter) - extractLeadingNumber(b.rawChapter)
  );

  container.innerHTML = groups.map((group) => `
    <div class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <span class="text-xs font-semibold text-indigo-600">${group.subject} (${group.grade})</span>
          <h2 class="text-base sm:text-lg font-bold text-slate-900">${group.displayChapter}</h2>
        </div>
        <span class="text-xs px-2.5 py-1 rounded-full bg-slate-100 text-slate-600">${group.files.length} ไฟล์</span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        ${group.files.map((file) => {
          const fType = file.fileType || file.category;
          const preview = file.previewUrl || `https://drive.google.com/file/d/${file.drive_id}/preview`;
          const download = file.downloadUrl || `https://drive.google.com/uc?export=download&id=${file.drive_id}`;
          return `
            <article class="rounded-xl border border-slate-200 p-3.5 flex flex-col justify-between gap-3 hover:border-indigo-300 transition">
              <div class="space-y-1.5">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="inline-block text-xs px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-medium">
                    ${CATEGORY_LABELS[fType] || fType}
                  </span>
                  ${file.tag ? `<span class="inline-block text-xs px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">${file.tag}</span>` : ""}
                </div>
                <h3 class="font-semibold text-sm text-slate-900 break-words">${file.title}</h3>
              </div>
              <div class="flex items-center gap-2 pt-2 border-t border-slate-100">
                <button onclick="openViewer('${file.drive_id}', '${fType}', '${encodeURIComponent(file.title)}', '${encodeURIComponent(preview)}', '${encodeURIComponent(download)}')" class="flex-1 py-1.5 px-2.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800">
                  เปิดดู
                </button>
                <a href="${download}" target="_blank" rel="noopener" class="py-1.5 px-2.5 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50">
                  ดาวน์โหลด
                </a>
              </div>
            </article>
          `;
        }).join("")}
      </div>
    </div>
  `).join("");
}

function openViewer(driveId, fileType, encodedTitle, encodedPreview, encodedDownload) {
  const title = decodeURIComponent(encodedTitle);
  const previewUrl = decodeURIComponent(encodedPreview);
  const downloadUrl = decodeURIComponent(encodedDownload);
  const modal = document.getElementById("viewerModal");
  const body = document.getElementById("viewerBody");

  document.getElementById("viewerTitle").textContent = title;
  document.getElementById("downloadLink").href = downloadUrl;

  if (fileType === "image") {
    body.innerHTML = `<img src="https://drive.google.com/thumbnail?id=${driveId}&sz=w1200" alt="${title}" class="max-h-[70vh] w-auto rounded-xl object-contain" />`;
  } else {
    body.innerHTML = `<iframe src="${previewUrl}" class="w-full h-[65vh] rounded-xl border-0 bg-white" allow="autoplay"></iframe>`;
  }

  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

function closeViewer() {
  const modal = document.getElementById("viewerModal");
  document.getElementById("viewerBody").innerHTML = "";
  modal.classList.add("hidden");
  modal.classList.remove("flex");
}

function handleBundleRendered(bundle, meta) {
  const statusEl = document.getElementById("cacheStatus");
  if (statusEl) {
    const sourceLabel = meta.source === "cache"
      ? "โหลดจากแคชในเครื่อง (ไวพิเศษ)"
      : meta.source === "cache-fallback"
        ? "โหมดออฟไลน์ (ใช้แคชสำรอง)"
        : "อัปเดตข้อมูลล่าสุดจากเซิร์ฟเวอร์แล้ว";
    statusEl.textContent = `${sourceLabel} • v.${bundle.version || "-"}`;
  }

  updateFilters();
  renderGroupedMaterials();
  renderRawInspector(bundle, meta);

  // แจ้งเตือนไฟล์อื่น (เช่น quiz.js) ว่าข้อมูลพร้อมใช้งานแล้ว
  window.dispatchEvent(new CustomEvent("bundle:ready", { detail: { bundle, meta } }));
}

// รับฟัง Event เมื่อข้อมูลเบื้องหลังมี Version ใหม่
window.addEventListener("bundle:updated", (e) => {
  const statusEl = document.getElementById("cacheStatus");
  if (statusEl) {
    statusEl.innerHTML = `<span class="text-indigo-600 font-semibold">มีข้อมูลใหม่บนเซิร์ฟเวอร์ (v.${e.detail.newVersion}) กด "รีเฟรชข้อมูล" เพื่ออัปเดต</span>`;
  }
  renderRawInspector(e.detail.data, { source: "background-updated" });
});

// รับฟัง Event เมื่อเน็ตหลุดระหว่าง Revalidate
window.addEventListener("bundle:offline", () => {
  const statusEl = document.getElementById("cacheStatus");
  if (statusEl) {
    statusEl.textContent = "ออฟไลน์: กำลังแสดงข้อมูลจากแคชในเครื่อง";
  }
});

document.addEventListener("DOMContentLoaded", async () => {
  try {
    await loadBundle(handleBundleRendered, { forceRefresh: false });
  } catch (err) {
    document.getElementById("resultCount").textContent = "โหลดข้อมูลไม่สำเร็จ กรุณาตรวจสอบการ Deploy Web App";
    console.error(err);
  }

  document.getElementById("subjectFilter").addEventListener("change", () => {
    document.getElementById("gradeFilter").value = "all";
    document.getElementById("chapterFilter").value = "all";
    updateFilters();
    renderGroupedMaterials();
  });

  document.getElementById("gradeFilter").addEventListener("change", () => {
    document.getElementById("chapterFilter").value = "all";
    updateFilters();
    renderGroupedMaterials();
  });

  ["searchInput", "chapterFilter", "categoryFilter"].forEach((id) => {
    document.getElementById(id).addEventListener("input", renderGroupedMaterials);
    document.getElementById(id).addEventListener("change", renderGroupedMaterials);
  });

  document.getElementById("btnRefresh").addEventListener("click", async () => {
    const statusEl = document.getElementById("cacheStatus");
    if (statusEl) statusEl.textContent = "กำลังดึงข้อมูลล่าสุด...";
    try {
      await loadBundle(handleBundleRendered, { forceRefresh: true });
    } catch (err) {
      if (statusEl) statusEl.textContent = "รีเฟรชไม่สำเร็จ (ตรวจสอบอินเทอร์เน็ต)";
    }
  });

  document.getElementById("closeViewer").addEventListener("click", closeViewer);
  document.getElementById("viewerModal").addEventListener("click", (e) => {
    if (e.target.id === "viewerModal") closeViewer();
  });
});
