const GAS_WEB_APP_URL = "https://script.google.com/macros/s/AKfycbxikPSxFQLDFLEYYp2lOA41CGheNEv5iGTYIosUDJVY81tKzBAVf26px9CnlsBtMcUJ/exec";
const CACHE_KEY = "social_hub_drive_materials_v2";
const CACHE_TTL_MS = 15 * 60 * 1000; // แคช 15 นาทีในเบราว์เซอร์

const CATEGORY_LABELS = {
  pdf: "PDF",
  image: "รูปภาพ",
  video: "วิดีโอ"
};

let allMaterials = [];

function getDrivePreviewUrl(driveId, category) {
  if (category === "image") {
    return `https://drive.google.com/thumbnail?id=${driveId}&sz=w1200`;
  }
  return `https://drive.google.com/file/d/${driveId}/preview`;
}

function getDriveDownloadUrl(driveId) {
  return `https://drive.google.com/uc?export=download&id=${driveId}`;
}

function readLocalCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.savedAt > CACHE_TTL_MS) {
      localStorage.removeItem(CACHE_KEY);
      return null;
    }
    return parsed.items;
  } catch {
    return null;
  }
}

function writeLocalCache(items) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), items }));
  } catch {
    // ข้ามหากพื้นที่เต็ม
  }
}

async function fetchMaterials(forceSync = false) {
  const statusEl = document.getElementById("cacheStatus");

  if (!forceSync) {
    const cached = readLocalCache();
    if (cached && cached.length > 0) {
      statusEl.textContent = "โหลดจากแคชในเครื่องแล้ว (ไวขึ้นและไม่เรียกซ้ำ)";
      return cached;
    }
  }

  statusEl.textContent = forceSync ? "กำลังซิงก์โฟลเดอร์จาก Google Drive..." : "กำลังดึงข้อมูลรายการสื่อ...";
  const url = forceSync ? `${GAS_WEB_APP_URL}?action=sync` : `${GAS_WEB_APP_URL}?action=list`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("ไม่สามารถเชื่อมต่อ Web App ได้");

  const json = await res.json();
  const items = Array.isArray(json.items) ? json.items : [];
  writeLocalCache(items);
  statusEl.textContent = "อัปเดตข้อมูลล่าสุดเรียบร้อย";
  return items;
}

function populateSelectOptions(selectEl, defaultLabel, values) {
  const unique = [...new Set(values.filter(Boolean))];
  selectEl.innerHTML = `<option value="all">${defaultLabel}</option>` +
    unique.map((v) => `<option value="${v}">${v}</option>`).join("");
}

function updateFilters() {
  const currentSubject = document.getElementById("subjectFilter").value;
  const currentGrade = document.getElementById("gradeFilter").value;
  const currentChapter = document.getElementById("chapterFilter").value;

  populateSelectOptions(
    document.getElementById("subjectFilter"),
    "ทุกวิชา",
    allMaterials.map((m) => m.subject)
  );
  document.getElementById("subjectFilter").value =
    allMaterials.some((m) => m.subject === currentSubject) ? currentSubject : "all";

  const bySubject = currentSubject === "all"
    ? allMaterials
    : allMaterials.filter((m) => m.subject === currentSubject);

  populateSelectOptions(
    document.getElementById("gradeFilter"),
    "ทุกระดับชั้น",
    bySubject.map((m) => m.grade)
  );
  document.getElementById("gradeFilter").value =
    bySubject.some((m) => m.grade === currentGrade) ? currentGrade : "all";

  const bySubjectGrade = currentGrade === "all"
    ? bySubject
    : bySubject.filter((m) => m.grade === currentGrade);

  populateSelectOptions(
    document.getElementById("chapterFilter"),
    "ทุกบทเรียน",
    bySubjectGrade.map((m) => m.chapter)
  );
  document.getElementById("chapterFilter").value =
    bySubjectGrade.some((m) => m.chapter === currentChapter) ? currentChapter : "all";
}

function groupByChapter(items) {
  const map = new Map();
  items.forEach((item) => {
    const key = `${item.subject} • ${item.grade} | ${item.chapter}`;
    if (!map.has(key)) {
      map.set(key, {
        subject: item.subject,
        grade: item.grade,
        chapter: item.chapter,
        files: []
      });
    }
    map.get(key).files.push(item);
  });
  return [...map.values()];
}

function renderGroupedMaterials() {
  const keyword = document.getElementById("searchInput").value.trim().toLowerCase();
  const subject = document.getElementById("subjectFilter").value;
  const grade = document.getElementById("gradeFilter").value;
  const chapter = document.getElementById("chapterFilter").value;
  const category = document.getElementById("categoryFilter").value;

  const filtered = allMaterials.filter((item) => {
    const matchText =
      !keyword ||
      String(item.title || "").toLowerCase().includes(keyword) ||
      String(item.chapter || "").toLowerCase().includes(keyword) ||
      String(item.subject || "").toLowerCase().includes(keyword);
    const matchSubject = subject === "all" || item.subject === subject;
    const matchGrade = grade === "all" || item.grade === grade;
    const matchChapter = chapter === "all" || item.chapter === chapter;
    const matchCategory = category === "all" || item.category === category;
    return matchText && matchSubject && matchGrade && matchChapter && matchCategory;
  });

  document.getElementById("resultCount").textContent = `พบไฟล์สื่อทั้งหมด ${filtered.length} รายการ`;
  const container = document.getElementById("chaptersContainer");

  if (!filtered.length) {
    container.innerHTML = `<div class="bg-white p-8 rounded-2xl border border-slate-200 text-center text-slate-500">ไม่พบไฟล์ที่ตรงกับตัวกรองที่เลือก</div>`;
    return;
  }

  const groups = groupByChapter(filtered);

  container.innerHTML = groups.map((group) => `
    <div class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <span class="text-xs font-semibold text-indigo-600">${group.subject} (${group.grade})</span>
          <h2 class="text-base sm:text-lg font-bold text-slate-900">${group.chapter}</h2>
        </div>
        <span class="text-xs px-2.5 py-1 rounded-full bg-slate-100 text-slate-600">${group.files.length} ไฟล์</span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        ${group.files.map((file) => `
          <article class="rounded-xl border border-slate-200 p-3.5 flex flex-col justify-between gap-3 hover:border-indigo-300 transition">
            <div class="space-y-1.5">
              <span class="inline-block text-xs px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-medium">
                ${CATEGORY_LABELS[file.category] || file.category}
              </span>
              <h3 class="font-semibold text-sm text-slate-900 break-words">${file.title}</h3>
            </div>
            <div class="flex items-center gap-2 pt-2 border-t border-slate-100">
              <button onclick="openViewer('${file.drive_id}', '${file.category}', '${encodeURIComponent(file.title)}')" class="flex-1 py-1.5 px-2.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800">
                เปิดดู
              </button>
              <a href="${getDriveDownloadUrl(file.drive_id)}" target="_blank" rel="noopener" class="py-1.5 px-2.5 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50">
                ดาวน์โหลด
              </a>
            </div>
          </article>
        `).join("")}
      </div>
    </div>
  `).join("");
}

function openViewer(driveId, category, encodedTitle) {
  const title = decodeURIComponent(encodedTitle);
  const modal = document.getElementById("viewerModal");
  const body = document.getElementById("viewerBody");

  document.getElementById("viewerTitle").textContent = title;
  document.getElementById("downloadLink").href = getDriveDownloadUrl(driveId);

  if (category === "image") {
    body.innerHTML = `<img src="${getDrivePreviewUrl(driveId, category)}" alt="${title}" class="max-h-[70vh] w-auto rounded-xl object-contain" />`;
  } else {
    body.innerHTML = `<iframe src="${getDrivePreviewUrl(driveId, category)}" class="w-full h-[65vh] rounded-xl border-0 bg-white" allow="autoplay"></iframe>`;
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

document.addEventListener("DOMContentLoaded", async () => {
  try {
    allMaterials = await fetchMaterials(false);
    updateFilters();
    renderGroupedMaterials();
  } catch (err) {
    document.getElementById("resultCount").textContent = "โหลดข้อมูลไม่สำเร็จ กรุณาตรวจสอบ GAS_WEB_APP_URL และสิทธิ์ Web App";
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
    allMaterials = await fetchMaterials(true);
    updateFilters();
    renderGroupedMaterials();
  });

  document.getElementById("closeViewer").addEventListener("click", closeViewer);
  document.getElementById("viewerModal").addEventListener("click", (e) => {
    if (e.target.id === "viewerModal") closeViewer();
  });
});
