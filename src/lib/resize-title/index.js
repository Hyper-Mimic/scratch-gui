/**
 * Let the project-title field in the menu bar be widened by dragging a strip on its inner edge.
 *
 * The title sits in a plain flex row (`.menu-bar`): a `growable` wrapper around the input is
 * `flex:1` and capped by `max-width: $menu-bar-item-max-width` (12rem). Raising that max-width is
 * all this needs: flexbox grows the field into the leftover room and, when the bar is full, simply
 * stops -- so the other items are never pushed off-screen. No width to force, no ceiling to guess.
 *
 * The strip is the same control the stage column and the asset list use -- 6px, the theme accent,
 * fading in on hover -- so the three dividers read as one. Its position, the direction a drag
 * widens the field and the pointer cursor all follow the field's own `direction`, so RTL needs no
 * separate code path: the strip sits on the inline-end edge and widening always means "away from
 * the field", which is right in either writing direction.
 *
 * The width is kept in memory across remounts of the menu bar (a project load, a mode switch) but
 * a reload starts from the GUI's own width, the same as the other resize features. Double-clicking
 * the strip drops the stored width and returns the field to the GUI's cap.
 */

const RESIZE_HANDLE_WIDTH = 6;
// The title still has to be readable and clickable at the narrowest setting.
const MIN_WIDTH = 80;
const STYLE_ID = 'hm-resize-title';
// Only while the feature is on, so nothing reaches a stock GUI.
const ROOT_CLASS = 'hm-resize-title';
const HANDLE_CLASS = 'hm-title-resize-handle';
const DRAGGING_CLASS = 'hm-title-resize-handle--dragging';
// CSS Modules keeps the file-local name as a substring of the hashed class
// (menu-bar_growable_1a2b3), which is sturdier than a hash nobody can predict.
const FIELD_SELECTOR = '[class*="project-title-input_title-field_"]';
const GROWABLE_SELECTOR = '[class*="menu-bar_growable_"]';
const MENU_BAR_SELECTOR = '[class*="menu-bar_menu-bar_"]';
const MAX_WAIT_FRAMES = 600; // ~10s; give up retrying if the GUI never renders
const RETRY_INTERVAL_MS = 500;

let active = true;
let dragState = null;
// Width the user last dragged to, kept for the session across menu-bar remounts.
let savedWidth = 0;
let waitFrames = 0;
let retryTimer = 0;
let refreshFrame = 0;
let barObserver = null;
let observedBar = null;

const injectStyle = () => {
    if (typeof document === 'undefined') return;
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent =
        // The strip is absolutely positioned inside the growable wrapper, which `.menu-bar-item`
        // already makes `position: relative`; say it here too so this does not depend on that.
        // `inset-inline-end` is the logical edge: right in LTR, left in RTL.
        `html.${ROOT_CLASS} ${GROWABLE_SELECTOR}{position:relative;}` +
        // Center the strip on the input's own box instead of stretching it over the whole
        // growable wrapper: the wrapper is the full menu-bar height (3rem), but the input is
        // shorter, so a full-height strip reads as longer than the field it resizes. The height
        // is measured from the real input and written to --hm-title-handle-height on refresh.
        `.${HANDLE_CLASS}{position:absolute;top:50%;transform:translateY(-50%);` +
        `height:var(--hm-title-handle-height,2rem);` +
        `inset-inline-end:0;width:${RESIZE_HANDLE_WIDTH}px;` +
        'z-index:60;cursor:ew-resize;background-color:var(--looks-secondary);' +
        'opacity:0;transition:opacity 400ms ease;' +
        // Touch: keep the gesture for the strip instead of letting the browser scroll the page,
        // and keep a long press from starting a text selection in the title.
        'touch-action:none;user-select:none;-webkit-user-select:none;' +
        '-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;}' +
        `.${HANDLE_CLASS}:hover,.${HANDLE_CLASS}.${DRAGGING_CLASS}{opacity:1;}` +
        // A finger needs a bigger target than a pointer does; widening the element itself would
        // widen the visible accent line, so this invisible child only grows the hit area. The faint
        // resting opacity is for touchscreens, which have no hover to reveal the strip.
        `@media (any-pointer: coarse){.${HANDLE_CLASS}{opacity:0.3;}` +
        `.${HANDLE_CLASS}::before{content:'';position:absolute;` +
        'top:0;bottom:0;inset-inline-start:-11px;inset-inline-end:-11px;}}';
    document.head.appendChild(style);
};

/** The growable wrapper around the title input; null in the player view or before the GUI renders. */
const getFieldWrapper = () => {
    const field = document.querySelector(FIELD_SELECTOR);
    if (!field) return null;
    const wrapper = field.closest(GROWABLE_SELECTOR);
    return wrapper || null;
};

/** Make the strip exactly as tall as the input it sits next to. */
const syncHandleHeight = wrapper => {
    if (!wrapper) return;
    const field = wrapper.querySelector(FIELD_SELECTOR);
    const handle = wrapper.querySelector(`:scope > .${HANDLE_CLASS}`);
    if (!field || !handle) return;
    const height = field.getBoundingClientRect().height;
    if (height) handle.style.setProperty('--hm-title-handle-height', `${height}px`);
};

/**
 * Apply the dragged width by raising the wrapper's max-width and leaving its `flex:1` untouched.
 * The wrapper is `flex:1 1 0` (basis 0): flexbox hands it the bar's leftover room, capped here.
 * - Drag wider: raise the cap, flexbox grows the field into free space immediately -- no `width`
 *   override, so nothing to fight flexbox over and no shrink eating the increment.
 * - Bar full: flexbox stops growing the field at the real boundary, so a sibling can never be
 *   pushed off-screen. This is the "ceiling", computed by layout instead of by JS.
 * - Drag narrower: lower the cap, flexbox shrinks the field down to MIN_WIDTH.
 * RTL needs no special case: flexbox distributes by writing direction on its own.
 */
const applyWidth = (wrapper, width) => {
    const wanted = Math.round(Math.max(MIN_WIDTH, width));
    wrapper.style.maxWidth = `${wanted}px`;
    savedWidth = wanted;
};

const clearWidth = wrapper => {
    wrapper.style.maxWidth = '';
    savedWidth = 0;
};

const onHandleMouseDown = e => {
    if (e.button !== 0 || !active) return;
    const handle = e.currentTarget;
    const wrapper = handle && handle.parentElement;
    if (!wrapper) return;
    // Mouse only: preventing the default on a touch pointer would also drop the compatibility
    // events the double-tap reset listens for; `touch-action: none` already stops the page from
    // scrolling under the drag.
    if (e.pointerType !== 'touch') e.preventDefault();
    e.stopPropagation();
    // Capture the pointer on the strip so every move reaches us even when the cursor leaves it.
    // This is the only "keep dragging" mechanism needed; pointerup/cancel/blur end the gesture.
    if (handle.setPointerCapture && e.pointerId != null) {
        try {
            handle.setPointerCapture(e.pointerId);
        } catch (err) {
            // Ignore: capture is an enhancement, the document listeners below still work.
        }
    }
    dragState = {
        wrapper,
        handle,
        startX: e.clientX,
        // Start from the max-width currently in force: the visible width may be smaller than the
        // cap when the bar is tight, and growing from the visible width would snap the field.
        startWidth: parseFloat(wrapper.style.maxWidth) || wrapper.getBoundingClientRect().width,
        // The strip is on the field's inline-end edge, so dragging away from the field widens it:
        // right in LTR, left in RTL. Read the field's own direction rather than a global flag, the
        // same way the other resize features do.
        rtl: getComputedStyle(wrapper).direction === 'rtl'
    };
    handle.classList.add(DRAGGING_CLASS);
    document.body.style.cursor = 'ew-resize';
    document.addEventListener('pointermove', onHandleMouseMove, false);
    document.addEventListener('pointerup', onHandleMouseUp, false);
    document.addEventListener('pointercancel', onHandleMouseUp, false);
    window.addEventListener('blur', onHandleMouseUp, false);
};

const onHandleMouseMove = e => {
    if (!dragState) return;
    const {wrapper, startX, startWidth, rtl} = dragState;
    if (!wrapper.isConnected) {
        onHandleMouseUp();
        return;
    }
    const delta = e.clientX - startX;
    const wanted = startWidth + (rtl ? -delta : delta);
    applyWidth(wrapper, wanted);
};

const onHandleMouseUp = e => {
    const state = dragState;
    dragState = null;
    if (state) {
        state.handle.classList.remove(DRAGGING_CLASS);
        // Release explicit capture if this event carried a pointer id; on pointerup the browser
        // releases it automatically, so only the blurred/cancel paths need this.
        if (e && e.pointerId != null && state.handle.releasePointerCapture) {
            try {
                state.handle.releasePointerCapture(e.pointerId);
            } catch (err) {
                // Ignore: already released.
            }
        }
    }
    if (document.body) document.body.style.cursor = '';
    document.removeEventListener('pointermove', onHandleMouseMove, false);
    document.removeEventListener('pointerup', onHandleMouseUp, false);
    document.removeEventListener('pointercancel', onHandleMouseUp, false);
    window.removeEventListener('blur', onHandleMouseUp, false);
};

const onHandleDoubleClick = e => {
    e.preventDefault();
    e.stopPropagation();
    const wrapper = e.currentTarget && e.currentTarget.parentElement;
    if (wrapper) clearWidth(wrapper);
};

const mountHandle = wrapper => {
    if (wrapper.querySelector(`:scope > .${HANDLE_CLASS}`)) return false;
    const handle = document.createElement('div');
    handle.className = HANDLE_CLASS;
    handle.addEventListener('pointerdown', onHandleMouseDown);
    handle.addEventListener('dblclick', onHandleDoubleClick);
    wrapper.appendChild(handle);
    return true;
};

const unmount = () => {
    if (dragState) onHandleMouseUp();
    if (barObserver) {
        barObserver.disconnect();
        barObserver = null;
    }
    observedBar = null;
    if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = 0;
    }
    if (refreshFrame) {
        cancelAnimationFrame(refreshFrame);
        refreshFrame = 0;
    }
    for (const handle of document.querySelectorAll(`.${HANDLE_CLASS}`)) handle.remove();
    for (const wrapper of document.querySelectorAll(GROWABLE_SELECTOR)) {
        if (wrapper.querySelector(FIELD_SELECTOR)) clearWidth(wrapper);
    }
    // Turning the feature off forgets the width, so turning it back on starts from the GUI's own
    // layout rather than from a size nothing on screen explains.
    savedWidth = 0;
};

/**
 * The menu bar is permanent; watching its direct children is the cheapest place to hear about the
 * title wrapper coming and going (project load, mode switch, canEditTitle flipping).
 */
const ensureBarObserver = () => {
    const wrapper = getFieldWrapper();
    const bar = wrapper && wrapper.parentElement;
    if (!bar || !bar.matches(MENU_BAR_SELECTOR)) return;
    // A full menu-bar remount (project load, mode switch) replaces the observed node. The old
    // observer would keep watching a detached tree and never report the new title field.
    if (barObserver && observedBar !== bar) {
        barObserver.disconnect();
        barObserver = null;
    }
    if (barObserver) return;
    observedBar = bar;
    barObserver = new MutationObserver(scheduleRefresh);
    barObserver.observe(bar, {childList: true});
};

const scheduleRetry = () => {
    if (retryTimer) return;
    retryTimer = window.setTimeout(() => {
        retryTimer = 0;
        refresh();
    }, RETRY_INTERVAL_MS);
};

/**
 * Bring the one title field in line with the setting: one strip, and a stored width that still
 * fits the current menu bar. Runs on window resize (also what the GUI sends on project load) and
 * whenever a menu-bar child changes.
 */
const refresh = () => {
    if (!active) return;
    ensureBarObserver();
    const wrapper = getFieldWrapper();
    if (!wrapper) {
        // With the bar under observation the next render is what brings the field back, so polling
        // is only for the stretch before the GUI has rendered anything at all.
        if (barObserver) return;
        if (++waitFrames > MAX_WAIT_FRAMES) {
            scheduleRetry();
            return;
        }
        window.requestAnimationFrame(refresh);
        return;
    }
    waitFrames = 0;
    mountHandle(wrapper);
    syncHandleHeight(wrapper);
    if (savedWidth) {
        // Re-apply the stored cap. Flexbox re-clamps it to whatever room the bar has now, so a
        // window resize needs no re-measuring here.
        applyWidth(wrapper, savedWidth);
    }
};

const scheduleRefresh = () => {
    if (refreshFrame) return;
    refreshFrame = window.requestAnimationFrame(() => {
        refreshFrame = 0;
        refresh();
    });
};

const applySetting = isActive => {
    if (typeof document === 'undefined') return;
    active = isActive;
    injectStyle();
    document.documentElement.classList.toggle(ROOT_CLASS, !!isActive);
    if (isActive) {
        waitFrames = 0;
        refresh();
        window.addEventListener('resize', scheduleRefresh);
    } else {
        window.removeEventListener('resize', scheduleRefresh);
        unmount();
    }
};

/**
 * Applies the saved value and keeps it in sync from then on. Safe to call once, when the editor
 * interface comes up. The feature has no setting yet -- it is simply on -- but the apply() shape
 * is kept so adding one later is a one-line change.
 */
const initResizeTitle = () => {
    if (typeof window === 'undefined') return;
    applySetting(true);
};

export {initResizeTitle};
