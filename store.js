/**
 * ชั้นเก็บความก้าวหน้าของผู้เรียน (Progress Store)
 * ออกแบบให้แยกตาม userId (เริ่มต้นเป็น "guest") และรองรับการเปลี่ยนเป็น Backend ในอนาคต
 * Key รูปแบบ: socialhub:v1:{userId}:progress
 */
(function initProgressStore(global) {
  const SCHEMA_VERSION = "v1";
  const memoryFallback = new Map();
  const listeners = new Set();

  let currentUserId = (typeof APP_CONFIG !== "undefined" && APP_CONFIG.defaultUserId) || "guest";

  function createDefaultProgress() {
    return {
      lastVisited: {
        courseKey: "",
        chapterKey: "",
        tab: "materials",
        at: null
      },
      flashcards: {},      // { [cardId]: "known" | "unsure" }
      quizBest: {},        // { [chapterKey]: { score, total, at } }
      viewedMaterials: {}  // { [materialId]: timestamp }
    };
  }

  function getStorageKey(userId = currentUserId) {
    return `socialhub:${SCHEMA_VERSION}:${userId}:progress`;
  }

  function cloneValue(val) {
    if (val === undefined) return undefined;
    try {
      return JSON.parse(JSON.stringify(val));
    } catch {
      return val;
    }
  }

  function readRawProgress() {
    const key = getStorageKey();
    try {
      const raw = global.localStorage.getItem(key);
      if (!raw) {
        return memoryFallback.has(key) ? cloneValue(memoryFallback.get(key)) : createDefaultProgress();
      }
      const parsed = JSON.parse(raw);
      return {
        ...createDefaultProgress(),
        ...(parsed && typeof parsed === "object" ? parsed : {})
      };
    } catch (err) {
      console.warn("Store อ่าน localStorage ไม่ได้ ใช้ memory แทน:", err);
      return memoryFallback.has(key) ? cloneValue(memoryFallback.get(key)) : createDefaultProgress();
    }
  }

  function writeRawProgress(nextData) {
    const key = getStorageKey();
    memoryFallback.set(key, cloneValue(nextData));
    try {
      global.localStorage.setItem(key, JSON.stringify(nextData));
    } catch (err) {
      console.warn("Store เขียน localStorage ไม่ได้ เก็บไว้ใน memory ชั่วคราว:", err);
    }
  }

  function getByPath(obj, pathStr, fallbackValue) {
    if (!pathStr) return cloneValue(obj);
    const parts = String(pathStr).split(".").filter(Boolean);
    let curr = obj;
    for (let i = 0; i < parts.length; i++) {
      if (curr == null || typeof curr !== "object" || !(parts[i] in curr)) {
        return cloneValue(fallbackValue);
      }
      curr = curr[parts[i]];
    }
    return curr === undefined ? cloneValue(fallbackValue) : cloneValue(curr);
  }

  function setByPath(obj, pathStr, value) {
    const parts = String(pathStr).split(".").filter(Boolean);
    if (parts.length === 0) return createDefaultProgress();

    const root = cloneValue(obj) || createDefaultProgress();
    let curr = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!curr[key] || typeof curr[key] !== "object") {
        curr[key] = {};
      }
      curr = curr[key];
    }
    curr[parts[parts.length - 1]] = cloneValue(value);
    return root;
  }

  function notifySubscribers(changeMeta) {
    const snapshot = readRawProgress();
    listeners.forEach((fn) => {
      try {
        fn(snapshot, changeMeta);
      } catch (err) {
        console.error("Error in store subscriber:", err);
      }
    });
  }

  const store = {
    /**
     * อ่านค่าตาม path เช่น "flashcards.card_01" หรือ "quizBest"
     */
    get(path, defaultValue = undefined) {
      const data = readRawProgress();
      return getByPath(data, path, defaultValue);
    },

    /**
     * บันทึกค่าตาม path และแจ้งผู้ติดตาม (subscribe)
     */
    set(path, value) {
      const prevData = readRawProgress();
      const nextData = setByPath(prevData, path, value);
      writeRawProgress(nextData);
      notifySubscribers({ path, value, userId: currentUserId });
      return cloneValue(value);
    },

    /**
     * สมัครรับแจ้งเตือนเมื่อข้อมูลใน store เปลี่ยนแปลง
     * คืนค่าฟังก์ชันสำหรับยกเลิกการติดตาม (unsubscribe)
     */
    subscribe(fn) {
      if (typeof fn !== "function") return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /**
     * เตรียมไว้สำหรับเปลี่ยน userId เมื่อมีระบบล็อกอินในอนาคต
     */
    setUserId(nextUserId) {
      currentUserId = String(nextUserId || "guest").trim() || "guest";
      notifySubscribers({ path: "*", userId: currentUserId, switchedUser: true });
    },

    getUserId() {
      return currentUserId;
    }
  };

  global.store = store;
})(window);
