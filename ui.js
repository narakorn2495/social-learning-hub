/**
 * คอมโพเนนต์พื้นฐานระดับ UI Primitives (คืน HTML string หรือจัดการ DOM Element)
 * รองรับ Dark Mode, ปุ่มแตะ >= 44px, การค้นหา/ไฮไลต์ภาษาไทย และเคารพ prefers-reduced-motion
 */

/**
 * Normalize ข้อความสำหรับค้นหาภาษาไทย (ไม่มีเว้นวรรคระหว่างคำ)
 * แปลงเป็นตัวพิมพ์เล็กและรวมช่องว่างซ้ำเป็นช่องว่างเดียว
 */
function normalizeSearchText(str = "") {
  return String(str || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Escape HTML เพื่อป้องกัน XSS เวลาแทรกข้อความลง DOM
 */
function escapeHtml(str = "") {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegExp(str = "") {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * แปลงข้อความจากชีตแบบปลอดภัย:
 * (1) escape HTML ทั้งหมดก่อน
 * (2) แปลง **คำ** เป็น <mark class="kt">คำ</mark>
 * (3) แปลงขึ้นบรรทัดใหม่เป็น <br>
 */
function renderRich(text = "") {
  const safe = escapeHtml(text);
  const withKeywords = safe.replace(/\*\*([^*\n]+?)\*\*/g, '<mark class="kt">$1</mark>');
  return withKeywords.replace(/\r?\n/g, "<br>");
}

/**
 * ไฮไลต์คำค้นหาแบบ Substring ในข้อความภาษาไทย โดยไม่พึ่งพาช่องว่างแบ่งคำ
 */
function highlightText(text = "", query = "") {
  const safeText = escapeHtml(String(text || ""));
  const normQuery = normalizeSearchText(query);
  if (!normQuery) return safeText;

  const tokens = [normQuery, ...normQuery.split(" ").filter((t) => t.length >= 2)];
  const uniqueTokens = [...new Set(tokens)].sort((a, b) => b.length - a.length);
  if (!uniqueTokens.length) return safeText;

  const pattern = new RegExp(`(${uniqueTokens.map(escapeRegExp).join("|")})`, "gi");
  return safeText.replace(
    pattern,
    `<mark class="rounded bg-amber-200 dark:bg-amber-400/30 text-slate-950 dark:text-amber-200 px-0.5 font-semibold">$1</mark>`
  );
}

/**
 * Skeleton สำหรับการ์ดรายวิชา / บทเรียน / รายการสื่อ (ใช้แทน spinner ตอนโหลดครั้งแรก)
 */
function renderSkeletonCards(count = 4) {
  const items = Array.from({ length: count }, () => `
    <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
      <div class="h-4 w-24 rounded-full bg-slate-200 dark:bg-slate-800"></div>
      <div class="h-5 w-3/4 rounded-lg bg-slate-200 dark:bg-slate-800"></div>
      <div class="h-4 w-1/2 rounded-lg bg-slate-200 dark:bg-slate-800"></div>
      <div class="pt-2 flex gap-2">
        <div class="h-11 flex-1 rounded-xl bg-slate-200 dark:bg-slate-800"></div>
      </div>
    </div>
  `).join("");

  return `
    <div role="status" aria-label="กำลังโหลดข้อมูล" class="animate-pulse grid grid-cols-1 sm:grid-cols-2 gap-4">
      ${items}
    </div>
  `;
}

/**
 * Empty State พร้อมข้อความและปุ่มนำทาง
 */
function renderEmptyState({
  title = "ไม่พบข้อมูล",
  description = "ยังไม่มีรายการในส่วนนี้",
  actionLabel = "กลับหน้าแรก",
  actionHref = "#/"
}) {
  return `
    <div class="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center space-y-4">
      <div class="mx-auto w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 text-lg font-bold">
        !
      </div>
      <div class="space-y-1 max-w-md mx-auto">
        <h2 class="font-heading text-lg font-bold text-slate-900 dark:text-slate-100">${escapeHtml(title)}</h2>
        <p class="text-base text-slate-600 dark:text-slate-400 leading-relaxed">${escapeHtml(description)}</p>
      </div>
      <div>
        <a href="${actionHref}" class="inline-flex items-center justify-center min-h-11 px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium text-sm hover:opacity-90 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
          ${escapeHtml(actionLabel)}
        </a>
      </div>
    </div>
  `;
}

/**
 * Breadcrumb บนทุกหน้า (รองรับปุ่มย้อนกลับและกดเปลี่ยนระดับ)
 */
function renderBreadcrumb(trail = []) {
  if (!Array.isArray(trail) || trail.length === 0) return "";

  const parts = trail.map((item, idx) => {
    const isLast = idx === trail.length - 1;
    const separator = idx > 0
      ? `<span class="text-slate-400 dark:text-slate-600 select-none" aria-hidden="true">/</span>`
      : "";

    if (isLast || !item.href) {
      return `${separator}<span class="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[180px] sm:max-w-xs">${escapeHtml(item.label)}</span>`;
    }

    return `
      ${separator}
      <a href="${item.href}" class="inline-flex items-center min-h-11 px-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 underline-offset-4 hover:underline rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
        ${escapeHtml(item.label)}
      </a>
    `;
  }).join("");

  return `
    <nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1 text-sm mb-4">
      ${parts}
    </nav>
  `;
}

/**
 * Footer สมดุล แสดง "อัปเดตล่าสุด ..." จาก generatedAt และโหมดผู้เรียน (ไม่ปล่อยวงเล็บว่าง)
 */
function renderAppFooter(generatedAt) {
  let formattedTime = "กำลังรอข้อมูล";
  if (generatedAt) {
    const d = new Date(generatedAt);
    if (!Number.isNaN(d.getTime())) {
      formattedTime = d.toLocaleString("th-TH", {
        dateStyle: "medium",
        timeStyle: "short"
      });
    } else {
      formattedTime = String(generatedAt);
    }
  }

  const rawUserId = typeof store !== "undefined" && typeof store.getUserId === "function"
    ? String(store.getUserId() || "").trim()
    : "";
  const modeLabel = rawUserId ? `โหมดผู้เรียน (${rawUserId})` : "โหมดผู้เรียน";

  return `
    <footer class="mt-8 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur rounded-2xl px-4 py-3.5 text-sm text-slate-600 dark:text-slate-400">
      <div class="sh-footer-grid">
        <div class="min-w-0">
          <p class="font-medium text-slate-900 dark:text-slate-100 truncate">
            อัปเดตล่าสุด ${escapeHtml(formattedTime)}
          </p>
        </div>

        <nav aria-label="ลิงก์ท้ายหน้า" class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <a href="#/" class="hover:text-slate-900 dark:hover:text-slate-100 hover:underline">หน้าแรก</a>
          <a href="#/course/all" class="hover:text-slate-900 dark:hover:text-slate-100 hover:underline">รายวิชา</a>
          <a href="#/saved" class="hover:text-slate-900 dark:hover:text-slate-100 hover:underline">บันทึก</a>
          <a href="#/search" class="hover:text-slate-900 dark:hover:text-slate-100 hover:underline">ค้นหา</a>
        </nav>

        <div class="md:text-right min-w-0">
          <span class="truncate">คลังสื่อการเรียนรู้ • ${escapeHtml(modeLabel)}</span>
        </div>
      </div>
    </footer>
  `;
}

/**
 * ตัวจัดการ Toast แจ้งเตือนมุมจอ
 * - ห้าม re-render ทับหน้าจอเองระหว่างที่ผู้ใช้กำลังอ่านหรือทำควิซ
 */
const toastManager = (() => {
  let hideTimer = null;

  function ensureContainer() {
    let el = document.getElementById("toastContainer");
    if (!el) {
      el = document.createElement("div");
      el.id = "toastContainer";
      el.setAttribute("aria-live", "polite");
      el.className = "fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md pointer-events-none";
      document.body.appendChild(el);
    }
    return el;
  }

  function show({ message, actionLabel = "", onAction = null, durationMs = 6000 }) {
    const container = ensureContainer();
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }

    container.innerHTML = `
      <div class="pointer-events-auto flex items-center justify-between gap-3 rounded-2xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-3 shadow-lg border border-slate-700 dark:border-slate-300">
        <p class="text-sm font-medium leading-snug">${escapeHtml(message)}</p>
        ${actionLabel ? `
          <button id="toastActionBtn" type="button" class="shrink-0 min-h-11 px-3.5 rounded-xl bg-blue-600 dark:bg-blue-700 text-white text-xs sm:text-sm font-semibold hover:bg-blue-500 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            ${escapeHtml(actionLabel)}
          </button>
        ` : ""}
      </div>
    `;

    const btn = document.getElementById("toastActionBtn");
    if (btn && typeof onAction === "function") {
      btn.addEventListener("click", () => {
        onAction();
        hide();
      });
    }

    if (durationMs > 0) {
      hideTimer = setTimeout(hide, durationMs);
    }
  }

  function hide() {
    const container = document.getElementById("toastContainer");
    if (container) container.innerHTML = "";
  }

  return { show, hide };
})();
