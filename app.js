// ตั้งค่าเวลาแคช 30 นาที (มิลลิวินาที) เพื่อลดการดึงข้อมูลซ้ำ
const CACHE_KEY = "social_hub_materials_v1";
const CACHE_TTL_MS = 30 * 60 * 1000;

// หากเชื่อม Google Sheets CSV/JSON ในอนาคต สามารถเปลี่ยนแหล่งข้อมูลใน fetchMaterialsData() ได้ทันที
const INITIAL_MATERIALS = [
  {
    id: "SOC6-01",
    subject: "สังคมศึกษา",
    grade: "ม.6",
    category: "pdf",
    title: "สรุปหน้าที่พลเมืองและรัฐธรรมนูญ",
    driveId: "REPLACE_WITH_DRIVE_FILE_ID_1",
    summary: "เอกสารสรุปเนื้อหาสำคัญพร้อมผังความคิดทบทวนก่อนสอบ"
  },
  {
    id: "LAW4-01",
    subject: "กฎหมายที่ประชาชนควรรู้",
    grade: "ม.4",
    category: "image",
    title: "อินโฟกราฟิกนิติกรรมและสัญญาเบื้องต้น",
    driveId: "REPLACE_WITH_DRIVE_FILE_ID_2",
    summary: "ภาพสรุปความแตกต่างและองค์ประกอบสำคัญของนิติกรรม"
  },
  {
    id: "FIN6-01",
    subject: "เงินทองของมีค่า",
    grade: "ม.6",
    category: "video",
    title: "การวางแผนการเงินและบริหารรายรับ-รายจ่าย",
    driveId: "REPLACE_WITH_DRIVE_FILE_ID_3",
    summary: "วิดีโออธิบายหลักการออมและการจัดทำงบการเงินส่วนบุคคล"
  }
];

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

function loadFromCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.savedAt > CACHE_TTL_MS) {
      localStorage.removeItem(CACHE_KEY);
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function saveToCache(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // ข้ามกรณีพื้นที่เก็บข้อมูลเต็ม
  }
}

async function fetchMaterialsData(forceRefresh = false) {
  const cacheStatusEl = document.getElementById("cacheStatus");
  if (!forceRefresh) {
    const cached = loadFromCache();
    if (cached) {
      cacheStatusEl.textContent = "โหลดจากแคชในเครื่องแล้ว (ไม่เรียกซ้ำ)";
      return cached;
    }
  }

  // จุดขยาย (Scaling): เปลี่ยนมา fetch URL จาก Google Apps Script Web App หรือ Google Sheets CSV ได้ที่นี่
  const data = INITIAL_MATERIALS;
  saveToCache(data);
  cacheStatusEl.textContent = "อัปเดตข้อมูลล่าสุดเรียบร้อย";
  return data;
}

function populateFilters(items) {
  const subjectSelect = document.getElementById("subjectFilter");
  const gradeSelect = document.getElementById("gradeFilter");

  const subjects = [...new Set(items.map((i) => i.subject))];
  const grades = [...new Set(items.map((i) => i.grade))];

  subjectSelect.innerHTML = `<option value="all">ทุกวิชา</option>` +
    subjects.map((s) => `<option value="${s}">${s}</option>`).join("");

  gradeSelect.innerHTML = `<option value="all">ทุกระดับชั้น</option>` +
    grades.map((g) => `<option value="${g}">${g}</option>`).join("");
}

function renderMaterials() {
  const keyword = document.getElementById("searchInput").value.trim().toLowerCase();
  const subject = document.getElementById("subjectFilter").value;
  const grade = document.getElementById("gradeFilter").value;
  const category = document.getElementById("categoryFilter").value;

  const filtered = allMaterials.filter((item) => {
    const matchKeyword =
      !keyword ||
      item.title.toLowerCase().includes(keyword) ||
      item.summary.toLowerCase().includes(keyword) ||
      item.subject.toLowerCase().includes(keyword);
    const matchSubject = subject === "all" || item.subject === subject;
    const matchGrade = grade === "all" || item.grade === grade;
    const matchCategory = category === "all" || item.category === category;
    return matchKeyword && matchSubject && matchGrade && matchCategory;
  });

  document.getElementById("resultCount").textContent = `พบสื่อการเรียนรู้ ${filtered.length} รายการ`;
  const grid = document.getElementById("materialsGrid");

  if (!filtered.length) {
    grid.innerHTML = `<div class="col-span-full bg-white p-8 rounded-2xl text-center text-slate-500 border border-slate-200">ไม่พบสื่อที่ตรงกับเงื่อนไขที่เลือก</div>`;
    return;
  }

  grid.innerHTML = filtered.map((item) => `
    <article class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col justify-between gap-4">
      <div class="space-y-2">
        <div class="flex flex-wrap gap-1.5 text-xs">
          <span class="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-medium">${item.subject}</span>
          <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">${item.grade}</span>
          <span class="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800">${CATEGORY_LABELS[item.category] || item.category}</span>
        </div>
        <h3 class="font-bold text-slate-900 text-base leading-snug">${item.title}</h3>
        <p class="text-sm text-slate-600">${item.summary}</p>
      </div>
      <div class="flex items-center gap-2 pt-2 border-t border-slate-100">
        <button onclick="openViewer('${item.id}')" class="flex-1 py-2 px-3 text-xs sm:text-sm font-medium rounded-xl bg-slate-900 text-white hover:bg-slate-800 transition">
          เปิดดูในเว็บ
        </button>
        <a href="${getDriveDownloadUrl(item.driveId)}" target="_blank" rel="noopener" class="py-2 px-3 text-xs sm:text-sm font-medium rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 transition">
          ดาวน์โหลด
        </a>
      </div>
    </article>
  `).join("");
}

function openViewer(id) {
  const item = allMaterials.find((m) => m.id === id);
  if (!item) return;

  const modal = document.getElementById("viewerModal");
  const body = document.getElementById("viewerBody");
  document.getElementById("viewerTitle").textContent = item.title;
  document.getElementById("downloadLink").href = getDriveDownloadUrl(item.driveId);

  if (item.category === "image") {
    body.innerHTML = `<img src="${getDrivePreviewUrl(item.driveId, item.category)}" alt="${item.title}" class="max-h-[70vh] w-auto rounded-xl object-contain" />`;
  } else {
    body.innerHTML = `<iframe src="${getDrivePreviewUrl(item.driveId, item.category)}" class="w-full h-[65vh] rounded-xl border-0 bg-white" allow="autoplay"></iframe>`;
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
  allMaterials = await fetchMaterialsData(false);
  populateFilters(allMaterials);
  renderMaterials();

  ["searchInput", "subjectFilter", "gradeFilter", "categoryFilter"].forEach((id) => {
    document.getElementById(id).addEventListener("input", renderMaterials);
    document.getElementById(id).addEventListener("change", renderMaterials);
  });

  document.getElementById("btnRefresh").addEventListener("click", async () => {
    allMaterials = await fetchMaterialsData(true);
    populateFilters(allMaterials);
    renderMaterials();
  });

  document.getElementById("closeViewer").addEventListener("click", closeViewer);
  document.getElementById("viewerModal").addEventListener("click", (e) => {
    if (e.target.id === "viewerModal") closeViewer();
  });
});
