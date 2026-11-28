import addSmallStageClass from "../../libraries/common/cs/small-stage.js";

export default async function ({ addon, msg }) {
  const fpsCounterElement = document.createElement("span");
  fpsCounterElement.className = "fps-counter";
  addon.tab.displayNoneWhileDisabled(fpsCounterElement);
  addSmallStageClass();

  let rafId = null;
  let lastRender;
  let lastFps;
  let shownFps = null;

  // The VM frame loop stops when no scripts are running, so measure the
  // editor's own rAF cadence instead. This works both while running and idle.
  const tick = (now) => {
    if (typeof lastRender !== "number" || now - lastRender > 500) {
      lastRender = now;
      lastFps = null;
    } else if (now !== lastRender) {
      const calculatedFps = 1000 / (now - lastRender);
      if (typeof lastFps !== "number") lastFps = calculatedFps;
      // Smooth the number so it does not jitter every frame.
      const fps = Math.round(lastFps * 0.9 + calculatedFps * 0.1);
      lastFps = fps;
      if (fps !== shownFps) {
        shownFps = fps;
        fpsCounterElement.textContent = msg("fpsCounter", { fps });
      }
    }
    lastRender = now;
    fpsCounterElement.classList.add("show");
    rafId = requestAnimationFrame(tick);
  };

  const start = () => {
    if (rafId !== null) return;
    lastRender = undefined;
    lastFps = undefined;
    shownFps = null;
    rafId = requestAnimationFrame(tick);
  };

  const stop = () => {
    if (rafId === null) return;
    cancelAnimationFrame(rafId);
    rafId = null;
    fpsCounterElement.classList.remove("show");
    lastRender = undefined;
    lastFps = undefined;
    shownFps = null;
  };

  addon.self.addEventListener("disabled", stop);
  addon.self.addEventListener("reenabled", start);
  start();

  while (true) {
    await addon.tab.waitForElement('[class*="controls_controls-container"]', {
      markAsSeen: true,
      reduxEvents: ["scratch-gui/mode/SET_PLAYER", "fontsLoaded/SET_FONTS_LOADED", "scratch-gui/locales/SELECT_LOCALE"],
    });
    addon.tab.appendToSharedSpace({ space: "afterStopButton", element: fpsCounterElement, order: 3 });
  }
}
