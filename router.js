/**
 * Hash Router สำหรับ GitHub Pages
 * รองรับเส้นทาง:
 * - #/
 * - #/course/:courseKey
 * - #/course/:courseKey/chapter/:chapterIndex/:tab  (tab = materials | flashcards | quiz)
 * - #/search?q=
 * - หน้า 404 พร้อมปุ่มกลับหน้าแรก
 */
(function initHashRouter(global) {
  const VALID_TABS = new Set(["materials", "flashcards", "quiz"]);

  function parseHash(rawHash = global.location.hash) {
    let hashStr = String(rawHash || "").trim();
    if (!hashStr || hashStr === "#") {
      return { name: "home", params: {}, query: {} };
    }
    if (hashStr.startsWith("#")) {
      hashStr = hashStr.slice(1);
    }
    if (!hashStr.startsWith("/")) {
      hashStr = "/" + hashStr;
    }

    const [pathPart, queryPart = ""] = hashStr.split("?");
    const query = {};
    if (queryPart) {
      const usp = new URLSearchParams(queryPart);
      usp.forEach((v, k) => {
        query[k] = v;
      });
    }

    const segments = pathPart.split("/").filter(Boolean).map(decodeURIComponent);

    // #/
    if (segments.length === 0) {
      return { name: "home", params: {}, query };
    }

    // #/search?q=...
    if (segments.length === 1 && segments[0] === "search") {
      return {
        name: "search",
        params: {},
        query: { q: query.q || "" }
      };
    }

    // #/course/:courseKey
    if (segments.length === 2 && segments[0] === "course") {
      return {
        name: "course",
        params: { courseKey: segments[1] },
        query
      };
    }

    // #/course/:courseKey/chapter/:chapterIndex/:tab
    if (segments.length === 5 && segments[0] === "course" && segments[2] === "chapter") {
      const chapterIndex = Number.parseInt(segments[3], 10);
      const tab = segments[4];
      if (!Number.isNaN(chapterIndex) && chapterIndex >= 0 && VALID_TABS.has(tab)) {
        return {
          name: "chapter",
          params: {
            courseKey: segments[1],
            chapterIndex,
            tab
          },
          query
        };
      }
    }

    return {
      name: "notfound",
      params: { rawPath: pathPart },
      query
    };
  }

  function navigate(hashPath) {
    const target = hashPath.startsWith("#") ? hashPath : `#${hashPath}`;
    if (global.location.hash === target) {
      dispatchRouteChange();
    } else {
      global.location.hash = target;
    }
  }

  let routeHandler = null;

  function dispatchRouteChange() {
    const route = parseHash(global.location.hash);
    if (typeof routeHandler === "function") {
      routeHandler(route);
    }
    global.dispatchEvent(new CustomEvent("route:change", { detail: route }));
  }

  const router = {
    parse: parseHash,
    navigate,
    getCurrentRoute() {
      return parseHash(global.location.hash);
    },
    start(onRoute) {
      routeHandler = onRoute;
      global.addEventListener("hashchange", dispatchRouteChange);
      // ตั้งค่าเริ่มต้นเป็น #/ หากเปิดเข้ามาครั้งแรกโดยไม่มี hash
      if (!global.location.hash) {
        global.location.replace("#/");
      }
      dispatchRouteChange();
    }
  };

  global.router = router;
})(window);
