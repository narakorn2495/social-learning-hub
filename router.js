/**
 * Hash Router แบบเบา รองรับเส้นทาง:
 * - #/ หรือว่าง -> home
 * - #/course/:courseKey -> course
 * - #/course/:courseKey/chapter/:chapterIndex/:tab -> chapter
 * - #/saved -> saved
 * - #/search?q=... -> search
 */
(function initRouterModule(global) {
  let onRouteChangeCallback = null;
  let started = false;

  function parseQueryString(rawQuery) {
    const query = {};
    if (!rawQuery) return query;
    const params = new URLSearchParams(rawQuery);
    params.forEach((value, key) => {
      query[key] = value;
    });
    return query;
  }

  function parseHash(hashStr) {
    const raw = String(hashStr || "").trim();
    const cleaned = raw.startsWith("#") ? raw.slice(1) : raw;
    const normalized = cleaned.startsWith("/") ? cleaned : `/${cleaned || ""}`;

    const [pathPart, queryPart = ""] = normalized.split("?");
    const query = parseQueryString(queryPart);
    const segments = pathPart.split("/").filter(Boolean);

    if (segments.length === 0) {
      return { name: "home", params: {}, query, path: "/" };
    }

    if (segments[0] === "course" && segments[1]) {
      const courseKey = decodeURIComponent(segments[1]);

      if (segments[2] === "chapter" && segments[3] !== undefined) {
        const chapterIndex = Number.parseInt(segments[3], 10);
        const tab = segments[4] || "materials";
        if (!Number.isNaN(chapterIndex) && chapterIndex >= 0) {
          return {
            name: "chapter",
            params: { courseKey, chapterIndex, tab },
            query,
            path: pathPart
          };
        }
      }

      return {
        name: "course",
        params: { courseKey },
        query,
        path: pathPart
      };
    }

    if (segments[0] === "saved") {
      return {
        name: "saved",
        params: {},
        query,
        path: "/saved"
      };
    }

    if (segments[0] === "search") {
      return {
        name: "search",
        params: {},
        query,
        path: "/search"
      };
    }

    return {
      name: "notfound",
      params: {},
      query,
      path: pathPart
    };
  }

  function getCurrentRoute() {
    return parseHash(global.location.hash || "#/");
  }

  function navigate(targetPath) {
    const str = String(targetPath || "/").trim();
    const nextHash = str.startsWith("#") ? str : `#${str.startsWith("/") ? str : `/${str}`}`;
    if (global.location.hash === nextHash) {
      dispatchRouteChange();
    } else {
      global.location.hash = nextHash;
    }
  }

  function dispatchRouteChange() {
    if (typeof onRouteChangeCallback === "function") {
      onRouteChangeCallback(getCurrentRoute());
    }
  }

  function start(onChange) {
    onRouteChangeCallback = onChange;
    if (!started) {
      started = true;
      global.addEventListener("hashchange", dispatchRouteChange);
    }
    dispatchRouteChange();
  }

  global.router = {
    start,
    navigate,
    getCurrentRoute,
    parseHash
  };
})(window);
