/**
 * ศูนย์กลางการตั้งค่า Design Tokens, สีประจำวิชา และค่าคงที่ของระบบ
 * เพิ่มรายวิชาใหม่ในอนาคตได้โดยเพิ่ม key ใน COURSE_THEME_MAP
 */
const APP_CONFIG = {
  appName: "คลังสื่อการเรียนรู้สังคมศึกษาฯ",
  subtitle: "สังคมศึกษา ม.6 • กฎหมายที่ประชาชนควรรู้ ม.4 • เงินทองของมีค่า ม.6",
  defaultUserId: "guest",
  themeStorageKey: "socialhub:v1:theme",
  bundleCacheKey: "socialhub:v1:bundle",
  bundleTtlMs: 30 * 60 * 1000, // 30 นาที
  searchDebounceMs: 200,
  gasWebAppUrl: "https://script.google.com/macros/s/AKfycbxikPSxFQLDFLEYYp2lOA41CGheNEv5iGTYIosUDJVY81tKzBAVf26px9CnlsBtMcUJ/exec"
};

/**
 * การแมป courseKey (หรือชื่อวิชา) -> ชุดสีประจำวิชา
 * ใช้เป็นสีเน้น (ปุ่ม, ขอบ, ป้าย, แถบเน้น) ไม่ใช้เป็นพื้นข้อความยาว
 */
const COURSE_THEME_MAP = {
  "01_สังคมศึกษา_ม6": {
    key: "01_สังคมศึกษา_ม6",
    shortName: "สังคมศึกษา ม.6",
    accentBg: "bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 text-white",
    accentSoftBg: "bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 border-blue-200 dark:border-blue-800",
    accentBorder: "border-blue-600 dark:border-blue-400",
    accentText: "text-blue-700 dark:text-blue-300",
    ring: "focus-visible:ring-blue-500"
  },
  "02_กฎหมายที่ประชาชนควรรู้_ม4": {
    key: "02_กฎหมายที่ประชาชนควรรู้_ม4",
    shortName: "กฎหมาย ม.4",
    accentBg: "bg-indigo-700 hover:bg-indigo-800 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white",
    accentSoftBg: "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800",
    accentBorder: "border-indigo-700 dark:border-indigo-400",
    accentText: "text-indigo-700 dark:text-indigo-300",
    ring: "focus-visible:ring-indigo-500"
  },
  "03_เงินทองของมีค่า_ม6": {
    key: "03_เงินทองของมีค่า_ม6",
    shortName: "เงินทองของมีค่า ม.6",
    accentBg: "bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white",
    accentSoftBg: "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800",
    accentBorder: "border-emerald-600 dark:border-emerald-400",
    accentText: "text-emerald-700 dark:text-emerald-300",
    ring: "focus-visible:ring-emerald-500"
  }
};

const DEFAULT_COURSE_THEME = {
  key: "default",
  shortName: "รายวิชา",
  accentBg: "bg-slate-800 hover:bg-slate-900 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900",
  accentSoftBg: "bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700",
  accentBorder: "border-slate-600 dark:border-slate-400",
  accentText: "text-slate-700 dark:text-slate-300",
  ring: "focus-visible:ring-slate-500"
};

/**
 * คืนค่าชุดสีประจำวิชาจาก courseKey (รองรับการเทียบแบบตรงและเทียบคำสำคัญ)
 */
function getCourseTheme(courseKey = "") {
  if (COURSE_THEME_MAP[courseKey]) {
    return COURSE_THEME_MAP[courseKey];
  }
  const lower = String(courseKey).toLowerCase();
  if (lower.includes("สังคม")) return COURSE_THEME_MAP["01_สังคมศึกษา_ม6"];
  if (lower.includes("กฎหมาย")) return COURSE_THEME_MAP["02_กฎหมายที่ประชาชนควรรู้_ม4"];
  if (lower.includes("เงินทอง") || lower.includes("การเงิน")) return COURSE_THEME_MAP["03_เงินทองของมีค่า_ม6"];
  return DEFAULT_COURSE_THEME;
}
