/**
 * Drops the editor's minimum viewport width/height.
 *
 * The GUI writes an inline minWidth/minHeight on its page wrapper (components/gui/gui.jsx) so
 * that in a small window the layout keeps its shape and scrollbars appear instead. Some people
 * would rather let the editor shrink to whatever the browser window is, so this HyperMimic-only
 * setting (src/lib/hypermimic-settings.js) cancels that floor.
 *
 * The inline style is not !important, so a CSS !important rule wins; all this module does is
 * toggle a class on <body> (the rules live in ./no-min-viewport.css). Toggling it changes how much
 * room the code area has, so Blockly is nudged to re-measure on every change.
 */

import './no-min-viewport.css';
import {getSetting, onSettingsChange, SETTING_NO_MIN_VIEWPORT} from '../hypermimic-settings.js';

const CLASS_NAME = 'hm-no-min-viewport';

const apply = enabled => {
    document.body.classList.toggle(CLASS_NAME, Boolean(enabled));
};

// Removing the minimum lets the window shrink the workspace; Blockly only re-measures its SVG on
// a window resize. Wait two frames so the new layout has settled before telling it to do so.
const resize = () => {
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            window.dispatchEvent(new Event('resize'));
        });
    });
};

/**
 * Applies the saved value and keeps <body> in sync from then on.
 * Safe to call once, when the editor interface comes up.
 */
const initNoMinViewport = () => {
    if (typeof document === 'undefined') return;
    apply(getSetting(SETTING_NO_MIN_VIEWPORT));
    resize();
    onSettingsChange((key, value) => {
        if (key === SETTING_NO_MIN_VIEWPORT) {
            apply(value);
            resize();
        }
    });
};

export {
    initNoMinViewport
};
