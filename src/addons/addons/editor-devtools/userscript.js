import DevTools from "./DevTools.js";

export default async function ({ addon, console, msg, safeMsg: m }) {
  const devTools = new DevTools(addon, msg, m);
  devTools.init();

  // The waitForElement loop in init() can miss the project-page remount when
  // React reuses the tab-list node (already in the seen set -> the loop waits
  // forever without throwing). Re-read the node from the live DOM on both
  // recovery paths: SET_PLAYER when coming back to the editor, and reenabled
  // (which the framework only dispatches on a locale change).
  const reattach = () => {
    let attempts = 0;
    const tryAttach = () => {
      const root = document.querySelector("ul[class*=gui_tab-list_]");
      try {
        if (root && devTools.initInner(root) !== false) return;
      } catch (error) {
        if (window.__hmAddonNoteError) {
          window.__hmAddonNoteError("editor-devtools", "reattach init", error);
        }
        console.error("[editor-devtools] reattach init failed", error);
        return;
      }
      if (++attempts < 10) setTimeout(tryAttach, 100);
    };
    tryAttach();
  };
  addon.self.addEventListener("reenabled", () => {
    // api.js clears the addon message cache and loads the new locale BEFORE
    // dispatching reenabled. React calls ScratchMsgs.setLocale() earlier, while
    // those translations are still pending, so the CLEAN_UP label written by
    // that hook is one locale behind. Re-apply it here with the fresh strings.
    devTools.applyCleanUpLabel();
    reattach();
  });
  addon.tab.redux.addEventListener("statechanged", ({ detail }) => {
    const type = detail.action.type;
    if (type !== "scratch-gui/mode/SET_PLAYER") return;
    if (addon.tab.redux.state.scratchGui.mode.isPlayerOnly) return;
    reattach();
  });
}
