/**
 * โมดูลจัดการสถานะความก้าวหน้าและการตั้งค่า (Store API)
 * ใช้ localStorage เป็นตัวเก็บปัจจุบัน และรวมศูนย์การอ่าน/เขียนผ่าน Store API เท่านั้น
 * เพื่อให้ภายหลังสามารถเปลี่ยนไปซิงก์หรือเก็บบน Google Sheets ตาม userId ได้โดยแก้ที่ไฟล์นี้ไฟล์เดียว
 */
(function initStoreModule(global) {
  const STORAGE_PREFIX = "socialhub:v1:";
  const SCHEMA_VERSION = 1;

  const DEFAULT_STATE = Object.freeze({
    userId: "",
    viewedMaterials: {},     // { [materialKey]: timestampMs }
    flashcardProgress: {},   // { [chapterKey]: { knownIds: string[], updatedAt: number } }
    quizBest: {},            // { [chapterKey]: { score, bestScore, latestScore, total, at, latestAt } }
    pinned: [],              // array of { chapterKey, courseKey, chapterIndex, title, subject, grade, pinnedAt }
    lastVisited: null        // { courseKey, chapterKey, chapterIndex, tab, at }
  });

  function readJson(key, fallback) {
    try {
      const raw = global.localStorage.getItem(STORAGE_PREFIX + key);
      if (raw == null) return fallback;
      const parsed = JSON.parse(raw);
      return parsed !== undefined ? parsed : fallback;
    } catch (err) {
      console.warn("อ่าน store ไม่สำเร็จ [" + key + "]:", err);
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      global.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
      return true;
    } catch (err) {
      console.warn("บันทึก store ไม่สำเร็จ [" + key + "]:", err);
      return false;
    }
  }

  function removeKey(key) {
    try {
      global.localStorage.removeItem(STORAGE_PREFIX + key);
      return true;
    } catch (err) {
      console.warn("ลบคีย์ใน store ไม่สำเร็จ [" + key + "]:", err);
      return false;
    }
  }

  function get(key, fallback = null) {
    const val = readJson(key, undefined);
    if (val === undefined) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_STATE, key)) {
        const def = DEFAULT_STATE[key];
        return Array.isArray(def) ? [...def] : (def && typeof def === "object" ? { ...def } : def);
      }
      return fallback;
    }
    return val;
  }

  function set(key, value) {
    return writeJson(key, value);
  }

  function getUserId() {
    const val = get("userId", "");
    return typeof val === "string" ? val : "";
  }

  function setUserId(userId) {
    const cleanId = String(userId || "").trim();
    set("userId", cleanId);
    return cleanId;
  }

  function getViewedMaterials() {
    const map = get("viewedMaterials", {});
    return map && typeof map === "object" && !Array.isArray(map) ? map : {};
  }

  function markMaterialViewed(materialKey) {
    const key = String(materialKey || "").trim();
    if (!key) return getViewedMaterials();
    const map = { ...getViewedMaterials(), [key]: Date.now() };
    set("viewedMaterials", map);
    return map;
  }

  function getFlashcardProgressMap() {
    const map = get("flashcardProgress", {});
    return map && typeof map === "object" && !Array.isArray(map) ? map : {};
  }

  function getChapterKnownCardIds(chapterKey) {
    if (!chapterKey) return [];
    const map = getFlashcardProgressMap();
    const entry = map[chapterKey];
    if (!entry) return [];
    if (Array.isArray(entry.knownIds)) return entry.knownIds.map(String);
    if (Array.isArray(entry)) return entry.map(String);
    return [];
  }

  function setChapterKnownCardIds(chapterKey, knownIds) {
    if (!chapterKey) return;
    const uniqueIds = [...new Set((Array.isArray(knownIds) ? knownIds : []).map(String).filter(Boolean))];
    const map = {
      ...getFlashcardProgressMap(),
      [chapterKey]: {
        knownIds: uniqueIds,
        updatedAt: Date.now()
      }
    };
    set("flashcardProgress", map);
  }

  function getQuizBestMap() {
    const map = get("quizBest", {});
    return map && typeof map === "object" && !Array.isArray(map) ? map : {};
  }

  function getPinnedChapters() {
    const list = get("pinned", []);
    return Array.isArray(list) ? list : [];
  }

  function isChapterPinned(chapterKey) {
    if (!chapterKey) return false;
    return getPinnedChapters().some((item) => item && item.chapterKey === chapterKey);
  }

  function togglePinChapter(chapterInfo) {
    const chapterKey = String(chapterInfo?.chapterKey || "").trim();
    if (!chapterKey) return getPinnedChapters();

    const current = [...getPinnedChapters()];
    const existingIdx = current.findIndex((item) => item && item.chapterKey === chapterKey);

    if (existingIdx >= 0) {
      current.splice(existingIdx, 1);
    } else {
      current.unshift({
        chapterKey,
        courseKey: String(chapterInfo.courseKey || ""),
        chapterIndex: Number(chapterInfo.chapterIndex) || 0,
        title: String(chapterInfo.title || ""),
        subject: String(chapterInfo.subject || ""),
        grade: String(chapterInfo.grade || ""),
        pinnedAt: Date.now()
      });
    }

    set("pinned", current);
    return current;
  }

  function getLastVisited() {
    const last = get("lastVisited", null);
    return last && typeof last === "object" ? last : null;
  }

  function setLastVisited(visitInfo) {
    if (!visitInfo || !visitInfo.courseKey) return;
    set("lastVisited", {
      courseKey: String(visitInfo.courseKey),
      chapterKey: String(visitInfo.chapterKey || ""),
      chapterIndex: Number(visitInfo.chapterIndex) || 0,
      tab: String(visitInfo.tab || "materials"),
      at: Number(visitInfo.at) || Date.now()
    });
  }

  /**
   * ส่งออกข้อมูลความก้าวหน้าทั้งหมดเป็น JSON Object ขนาดกะทัดรัดสำหรับย้ายเครื่อง
   */
  function exportProgress() {
    return {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      progress: {
        viewedMaterials: getViewedMaterials(),
        flashcardProgress: getFlashcardProgressMap(),
        quizBest: getQuizBestMap(),
        pinned: getPinnedChapters(),
        lastVisited: getLastVisited()
      }
    };
  }

  /**
   * นำเข้าข้อมูลความก้าวหน้าจาก JSON Object หรือ JSON String
   */
  function importProgress(inputData) {
    const parsed = typeof inputData === "string" ? JSON.parse(inputData) : inputData;
    const source = parsed && typeof parsed === "object"
      ? (parsed.progress && typeof parsed.progress === "object" ? parsed.progress : parsed)
      : null;

    if (!source || typeof source !== "object") {
      throw new Error("รูปแบบไฟล์ JSON ไม่ถูกต้อง");
    }

    if (source.viewedMaterials && typeof source.viewedMaterials === "object") {
      set("viewedMaterials", source.viewedMaterials);
    }
    if (source.flashcardProgress && typeof source.flashcardProgress === "object") {
      set("flashcardProgress", source.flashcardProgress);
    }
    if (source.quizBest && typeof source.quizBest === "object") {
      set("quizBest", source.quizBest);
    }
    if (Array.isArray(source.pinned)) {
      set("pinned", source.pinned);
    }
    if (source.lastVisited && typeof source.lastVisited === "object") {
      set("lastVisited", source.lastVisited);
    }

    return exportProgress();
  }

  /**
   * ล้างความก้าวหน้าทั้งหมด (คงค่าธีมและแคช bundle ไว้)
   */
  function resetProgress() {
    set("viewedMaterials", {});
    set("flashcardProgress", {});
    set("quizBest", {});
    set("pinned", []);
    removeKey("lastVisited");
  }

  global.store = {
    get,
    set,
    getUserId,
    setUserId,
    getViewedMaterials,
    markMaterialViewed,
    getFlashcardProgressMap,
    getChapterKnownCardIds,
    setChapterKnownCardIds,
    getQuizBestMap,
    getPinnedChapters,
    isChapterPinned,
    togglePinChapter,
    getLastVisited,
    setLastVisited,
    exportProgress,
    importProgress,
    resetProgress
  };
})(window);
