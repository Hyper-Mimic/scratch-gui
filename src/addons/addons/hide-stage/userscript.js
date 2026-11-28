export default async function ({ addon, console, msg }) {
  let stageHidden = false;
  let bodyWrapper;
  let smallStageButton;
  let largeStageButton;
  let fullStageButton;

  function hideStage() {
    stageHidden = true;
    if (!bodyWrapper) return;
    document.body.classList.add("sa-stage-hidden-outer");
    // Inner class is applied to body wrapper so that it won't affect the project page.
    bodyWrapper.classList.add("sa-stage-hidden");
    hideStageButton.setAttribute("aria-pressed", true);
    if (smallStageButton) smallStageButton.setAttribute("aria-pressed", false);
    if (largeStageButton) largeStageButton.setAttribute("aria-pressed", false);
    if (fullStageButton) fullStageButton.setAttribute("aria-pressed", false);
    window.dispatchEvent(new Event("resize")); // resizes the code area and paint editor canvas
  }

  function unhideStage(e) {
    stageHidden = false;
    if (!bodyWrapper) return;
    document.body.classList.remove("sa-stage-hidden-outer");
    bodyWrapper.classList.remove("sa-stage-hidden");
    hideStageButton.setAttribute("aria-pressed", false);
    if (e) {
      const clickedButton = e.target.closest("button");
      if (clickedButton) clickedButton.setAttribute("aria-pressed", true);
    } else if (addon.tab.redux.state) {
      const selectedStageSize = addon.tab.redux.state.scratchGui.stageSize.stageSize;
      if (smallStageButton) smallStageButton.setAttribute("aria-pressed", selectedStageSize === "small");
      if (largeStageButton) largeStageButton.setAttribute("aria-pressed", selectedStageSize === "large");
      if (fullStageButton) fullStageButton.setAttribute("aria-pressed", selectedStageSize === "full");
    }
    window.dispatchEvent(new Event("resize")); // resizes the code area and paint editor canvas
  }

  const hideStageButton = Object.assign(document.createElement("button"), {
    type: "button",
    className: addon.tab.scratchClass("toggle-buttons_button", { others: "sa-hide-stage-button" }),
    title: msg("hide-stage"),
  });
  hideStageButton.setAttribute("aria-label", msg("hide-stage"));
  hideStageButton.setAttribute("aria-pressed", false);
  const hideStageIcon = Object.assign(addon.tab.recolorable(), {
    className: addon.tab.scratchClass("stage-header_stage-button-icon"),
    src: addon.self.getResource("/icon.svg") /* rewritten by pull.js */,
    draggable: false,
  });
  hideStageIcon.setAttribute("aria-hidden", true);
  hideStageButton.appendChild(hideStageIcon);
  hideStageButton.addEventListener("click", hideStage);

  addon.self.addEventListener("disabled", () => {
    unhideStage();
    hideStageButton.remove();
  });
  const STAGE_CONTROLS_SELECTOR =
    "[class*='stage-header_stage-size-toggle-group_'] > [class*='toggle-buttons_row_']";

  // 语言切换/作品页往返会让 React 重建 stage header，旧的按钮节点已经脱链；
  // insertBefore 的参照节点必须重新从当前 DOM 取，否则抛 NotFoundError。
  const refreshStageControls = stageControls => {
    const controls =
      (stageControls && stageControls.isConnected ? stageControls : null) ||
      document.querySelector(STAGE_CONTROLS_SELECTOR);
    if (!controls) return null;
    bodyWrapper = document.querySelector("[class*='gui_body-wrapper_']");
    const stageButtons = Array.from(controls.querySelectorAll("button:not(.sa-hide-stage-button)"));
    smallStageButton = stageButtons[0] || null;
    largeStageButton = stageButtons.length === 3 ? stageButtons[1] : null;
    fullStageButton = stageButtons[stageButtons.length - 1] || null;
    for (const button of [smallStageButton, largeStageButton, fullStageButton]) {
      if (!button) continue;
      button.removeEventListener("click", unhideStage);
      button.addEventListener("click", unhideStage);
    }
    return controls;
  };

  // msg() 缓存被清空后重新取词，否则按钮 title/aria-label 会停在旧语言。
  const updateHideStageLabel = () => {
    const label = msg("hide-stage");
    hideStageButton.title = label;
    hideStageButton.setAttribute("aria-label", label);
  };

  addon.self.addEventListener("reenabled", () => {
    updateHideStageLabel();
    const controls = refreshStageControls();
    if (!controls) return;
    controls.insertBefore(hideStageButton, smallStageButton || null);
    if (stageHidden) hideStage();
    else unhideStage();
  });

  while (true) {
    const storedSettings = localStorage.getItem('AESettings');
    let hideButton = false;
    try {
      hideButton = JSON.parse(storedSettings).EnableMobileLayout;
    } catch (e) {
      hideButton = false;
    }

    if (hideButton) {
      break
    }

    const stageControls = await addon.tab.waitForElement(STAGE_CONTROLS_SELECTOR, {
      markAsSeen: true,
      reduxCondition: (state) => !state.scratchGui.mode.isPlayerOnly,
    });
    refreshStageControls(stageControls);
    updateHideStageLabel();
    document.addEventListener('urlchange', () => setTimeout(() => refreshStageControls(), 5)); // 改变舞台大小会改变url

    if (!addon.self.disabled) stageControls.insertBefore(hideStageButton, smallStageButton || null);
    if (stageHidden) hideStage();
    else unhideStage();
  }
}
