/**
 * ศูนย์กลางการตั้งค่า Design Tokens, สีประจำวิชา และค่าคงที่ของระบบ
 */
const APP_CONFIG = {
  appName: "คลังสื่อการเรียนรู้สังคมศึกษาฯ",
  subtitle: "สังคมศึกษา ม.6 • กฎหมายที่ประชาชนควรรู้ ม.4 • เงินทองของมีค่า ม.6",
  defaultUserId: "guest",
  themeStorageKey: "socialhub:v1:theme",
  bundleCacheKey: "socialhub:v1:bundle",
  bundleTtlMs: 30 * 60 * 1000,
  searchDebounceMs: 200,
  gasWebAppUrl: "https://script.google.com/macros/s/AKfycbxikPSxFQLDFLEYYp2lOA41CGheNEv5iGTYIosUDJVY81tKzBAVf26px9CnlsBtMcUJ/exec"
};

/**
 * เก็บเฉพาะ { key, shortName, skin: "social" | "law" | "finance" }
 */
const COURSE_THEME_MAP = {
  "01_สังคมศึกษา_ม6": {
    key: "01_สังคมศึกษา_ม6",
    shortName: "สังคมศึกษา ม.6",
    skin: "social"
  },
  "02_กฎหมายที่ประชาชนควรรู้_ม4": {
    key: "02_กฎหมายที่ประชาชนควรรู้_ม4",
    shortName: "กฎหมาย ม.4",
    skin: "law"
  },
  "03_เงินทองของมีค่า_ม6": {
    key: "03_เงินทองของมีค่า_ม6",
    shortName: "เงินทองของมีค่า ม.6",
    skin: "finance"
  }
};

const DEFAULT_COURSE_THEME = {
  key: "default",
  shortName: "รายวิชา",
  skin: "default"
};

function normalizeCourseLookupKey(str = "") {
  return String(str)
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * จับวิชาด้วยเลขนำหน้าชื่อโฟลเดอร์ (01 / 02 / 03) เป็นหลัก
 * ปรับชื่อให้เทียบได้ไม่ว่าจะมีจุดหรือไม่ (เช่น ม6 กับ ม.6)
 * แล้วใช้คีย์เวิร์ดเป็นตัวสำรอง และคืนค่า default เมื่อไม่พบ
 */
function getCourseTheme(courseKey = "") {
  const rawKey = String(courseKey || "").trim();
  if (!rawKey) return DEFAULT_COURSE_THEME;

  if (COURSE_THEME_MAP[rawKey]) {
    return COURSE_THEME_MAP[rawKey];
  }

  const prefixMatch = rawKey.match(/^0?([1-3])(?:\b|[_-])?/);
  if (prefixMatch) {
    const num = prefixMatch[1];
    if (num === "1") return COURSE_THEME_MAP["01_สังคมศึกษา_ม6"];
    if (num === "2") return COURSE_THEME_MAP["02_กฎหมายที่ประชาชนควรรู้_ม4"];
    if (num === "3") return COURSE_THEME_MAP["03_เงินทองของมีค่า_ม6"];
  }

  const normalizedInput = normalizeCourseLookupKey(rawKey);
  const matchedEntry = Object.values(COURSE_THEME_MAP).find((item) => {
    const normMapKey = normalizeCourseLookupKey(item.key);
    const normShort = normalizeCourseLookupKey(item.shortName);
    return normalizedInput === normMapKey || normalizedInput === normShort;
  });
  if (matchedEntry) return matchedEntry;

  if (normalizedInput.includes("สังคม")) {
    return COURSE_THEME_MAP["01_สังคมศึกษา_ม6"];
  }
  if (normalizedInput.includes("กฎหมาย")) {
    return COURSE_THEME_MAP["02_กฎหมายที่ประชาชนควรรู้_ม4"];
  }
  if (normalizedInput.includes("เงินทอง") || normalizedInput.includes("การเงิน")) {
    return COURSE_THEME_MAP["03_เงินทองของมีค่า_ม6"];
  }

  return DEFAULT_COURSE_THEME;
}

let isLawFontInjected = false;

function loadLawFontIfNeeded(skin) {
  if (skin !== "law" || isLawFontInjected) return;
  if (typeof document === "undefined") return;
  if (document.getElementById("law-serif-font-link")) {
    isLawFontInjected = true;
    return;
  }

  const link = document.createElement("link");
  link.id = "law-serif-font-link";
  link.rel = "stylesheet";
  link.href = "https://fonts.googleapis.com/css2?family=Noto+Serif+Thai:wght@500;600&display=swap";
  document.head.appendChild(link);
  isLawFontInjected = true;
}
