/**
 * ระบบ Preview สื่อการเรียนรู้ (Lazy-loaded)
 * - มือถือ: Bottom Sheet เต็มจอ
 * - PC: Modal / Side Panel กึ่งกลางจอ
 * - โหลด iframe (previewUrl) เฉพาะเมื่อกดปุ่ม "ดู" เท่านั้น
 * - ภาพใช้ <img> พร้อม loading="lazy"
 * - รองรับสถานะกำลังโหลด, ปุ่มปิด, ปุ่ม Esc, ปุ่ม back ของมือถือ และปุ่มสำรอง "เปิดในแท็บใหม่" เสมอ
 */
(function initMediaPreview(global) {
  let isOpen = false;
  let pushedModalState = false;
  let lastFocusedEl = null;
  let appShellWasInert = false;

  function ensureModalElement() {
    let modal = document.getElementById("mediaPreviewOverlay");
    if (modal) return modal;

    modal = document.createElement("div");
    modal.id = "mediaPreviewOverlay";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "previewModalTitle");
    modal.className = "fixed inset-0 z-50 hidden items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-[2px] p-0 sm:p-4";

    modal.innerHTML = `
      <div id="previewPanel"
           class="w-full h-[94dvh] sm:h-[85vh] sm:max-w-4xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        <!-- แถบจับบนมือถือ (Visual affordance) -->
        <div class="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <span class="w-11 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" aria-hidden="true"></span>
        </div>

        <!-- ส่วนหัว Preview -->
        <div class="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div class="min-w-0">
            <p id="previewModalMeta" class="text-xs font-medium text-slate-500 dark:text-slate-400 truncate"></p>
            <h2 id="previewModalTitle" class="font-heading text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate"></h2>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <a id="previewOpenNewTabBtn" href="#" target="_blank" rel="noopener noreferrer"
               class="inline-flex items-center justify-center min-h-11 px-3.5 rounded-xl text-xs sm:text-sm font-medium border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
              เปิดในแท็บใหม่
            </a>
            <button id="previewCloseBtn" type="button"
                    class="inline-flex items-center justify-center min-h-11 px-3.5 rounded-xl text-xs sm:text-sm font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
              ปิด
            </button>
          </div>
        </div>

        <!-- พื้นที่แสดงเนื้อหา + สถานะกำลังโหลด -->
        <div id="previewStage" class="relative flex-1 bg-slate-100 dark:bg-slate-950 overflow-auto flex items-center justify-center p-3 sm:p-5">
          <div id="previewLoadingState" class="hidden flex-col items-center justify-center gap-3 text-center p-6">
            <div class="w-8 h-8 rounded-full border-4 border-slate-300 dark:border-slate-700 border-t-blue-600 animate-spin" aria-hidden="true"></div>
            <p class="text-sm font-medium text-slate-700 dark:text-slate-300">กำลังโหลดตัวอย่างสื่อ...</p>
          </div>
          <div id="previewContentContainer" class="w-full h-full flex items-center justify-center"></div>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // ปิดเมื่อคลิกพื้นที่ด้านนอก Panel
    modal.addEventListener("click", (e) => {
      if (e.target === modal) {
        closePreview();
      }
    });

    // ปิดเมื่อกดปุ่มปิด
    document.getElementById("previewCloseBtn").addEventListener("click", () => {
      closePreview();
    });
    modal.addEventListener("keydown", trapModalTabKey);
    return modal;
  }

  function trapModalTabKey(event) {
    if (event.key !== "Tab") return;

    const modal = document.getElementById("mediaPreviewOverlay");
    if (!modal || !isOpen) return;

    const focusable = [...modal.querySelectorAll(
      'a[href], button:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])'
    )].filter((element) => !element.hidden && element.getClientRects().length > 0);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (!first) {
      event.preventDefault();
      document.getElementById("previewCloseBtn")?.focus();
      return;
    }

    if (event.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  }
  function setLoading(loading) {
    const loader = document.getElementById("previewLoadingState");
    if (!loader) return;
    if (loading) {
      loader.classList.remove("hidden");
      loader.classList.add("flex");
    } else {
      loader.classList.add("hidden");
      loader.classList.remove("flex");
    }
  }

  function openPreview(material) {
    if (!material) return;
    lastFocusedEl = document.activeElement;

    const modal = ensureModalElement();
    const titleEl = document.getElementById("previewModalTitle");
    const metaEl = document.getElementById("previewModalMeta");
    const newTabBtn = document.getElementById("previewOpenNewTabBtn");
    const contentContainer = document.getElementById("previewContentContainer");

    const fileType = material.fileType || material.category || "other";
    const driveId = material.drive_id || "";
    const previewUrl = material.previewUrl || (driveId ? `https://drive.google.com/file/d/${driveId}/preview` : "");
    const externalUrl = previewUrl || material.downloadUrl || "#";

    titleEl.textContent = material.title || "ตัวอย่างสื่อการเรียนรู้";
    metaEl.textContent = [material.subject, material.grade, material.category].filter(Boolean).join(" • ");
    newTabBtn.href = externalUrl;

    // เคลียร์ของเก่าก่อน แล้วค่อยสร้าง element ใหม่เฉพาะตอนเปิดดู (Lazy load)
    contentContainer.innerHTML = "";
    setLoading(true);

    if (fileType === "image") {
      const img = document.createElement("img");
      img.loading = "lazy";
      img.alt = material.title || "รูปภาพสื่อการเรียนรู้";
      img.className = "max-h-full max-w-full rounded-xl object-contain shadow-sm bg-white";
      img.addEventListener("load", () => setLoading(false));
      img.addEventListener("error", () => {
        setLoading(false);
        contentContainer.innerHTML = `
          <div class="text-center space-y-3 p-6">
            <p class="text-sm text-slate-600 dark:text-slate-400">ไม่สามารถแสดงรูปภาพในหน้านี้ได้</p>
            <a href="${escapeHtml(externalUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center min-h-11 px-4 rounded-xl bg-blue-600 text-white text-sm font-medium">เปิดในแท็บใหม่</a>
          </div>
        `;
      });
      img.src = driveId
        ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w1600`
        : previewUrl;
      contentContainer.appendChild(img);
    } else if (previewUrl) {
      // ใช้ iframe สำหรับ PDF และวิดีโอ เฉพาะเมื่อกดเปิดดู
      const iframe = document.createElement("iframe");
      iframe.src = previewUrl;
      iframe.title = material.title || "ตัวอย่างไฟล์";
      iframe.setAttribute("allow", "autoplay; fullscreen");
      iframe.className = "w-full h-full min-h-[55vh] rounded-xl border-0 bg-white";
      iframe.addEventListener("load", () => setLoading(false));
      contentContainer.appendChild(iframe);
    } else {
      setLoading(false);
      contentContainer.innerHTML = `
        <div class="text-center space-y-3 p-6">
          <p class="text-sm text-slate-600 dark:text-slate-400">ไม่พบลิงก์ตัวอย่างสำหรับไฟล์นี้</p>
        </div>
      `;
    }

    modal.classList.remove("hidden");
    modal.classList.add("flex");
    isOpen = true;
    const appShell = document.getElementById("appShell");
    if (appShell) {
      appShellWasInert = appShell.inert;
      appShell.inert = true;
    }

    // ดัน state ลง history เพื่อให้ปุ่ม back ของมือถือปิด Preview ก่อนเปลี่ยนหน้า
    try {
      global.history.pushState({ modalPreview: true }, "");
      pushedModalState = true;
    } catch {
      pushedModalState = false;
    }

    document.getElementById("previewCloseBtn")?.focus();
  }

  function closePreview(fromPopState = false) {
    if (!isOpen) return;
    const modal = document.getElementById("mediaPreviewOverlay");
    const contentContainer = document.getElementById("previewContentContainer");

    // ล้าง iframe ทันทีเพื่อหยุดเล่นวิดีโอและคืนหน่วยความจำ
    if (contentContainer) {
      contentContainer.innerHTML = "";
    }
    setLoading(false);

    if (modal) {
      modal.classList.add("hidden");
      modal.classList.remove("flex");
    }

    isOpen = false;
    const appShell = document.getElementById("appShell");
    if (appShell) appShell.inert = appShellWasInert;
    appShellWasInert = false;

    if (!fromPopState && pushedModalState) {
      pushedModalState = false;
      try {
        global.history.back();
      } catch {
        // ข้ามหาก browser ไม่อนุญาต
      }
    } else {
      pushedModalState = false;
    }

    if (lastFocusedEl && typeof lastFocusedEl.focus === "function") {
      lastFocusedEl.focus();
      lastFocusedEl = null;
    }
  }

  // รองรับปุ่ม Esc
  global.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      closePreview(false);
    }
  });

  // Keep programmatic focus inside the modal as a fallback for embedded content.
  global.addEventListener("focusin", (event) => {
    if (!isOpen) return;
    const modal = document.getElementById("mediaPreviewOverlay");
    if (modal && !modal.contains(event.target)) {
      document.getElementById("previewCloseBtn")?.focus();
    }
  });
  // รองรับปุ่ม back ของมือถือ/เบราว์เซอร์
  global.addEventListener("popstate", () => {
    if (isOpen) {
      closePreview(true);
    }
  });

  global.mediaPreview = {
    open: openPreview,
    close: () => closePreview(false),
    isOpen: () => isOpen
  };
})(window);
