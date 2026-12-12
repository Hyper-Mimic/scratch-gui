/**
 * Full-GUI dimming backdrop for the editor's eyedroppers.
 *
 * There are three ways to pick a colour in the editor, and all of them used to
 * dim *only* the stage column:
 *   - the colour input on a block (scratch-blocks' eyedropper) -> scratch-gui's
 *     color picker (scratchGui.colorPicker.active);
 *   - the "pick from stage" addon, which drives that same gui picker from the
 *     costume editor;
 *   - the costume editor's own eyedropper (scratchPaint.color.eyeDropper.active).
 *
 * The stock backdrop ([class*=stage_color-picker-background_]) is a sibling of
 * `.stage-wrapper` inside the stage column, absolutely sized to that column,
 * so the rest of the GUI stays bright. This module replaces it with one fixed,
 * viewport-wide SVG layer and punches a hole over whichever surface is being
 * sampled from. The hole is made with `fill-rule="evenodd"`: a full-viewport
 * rect plus one rect per source, so the source stays fully visible and the
 * holes are transparent to pointer events -- clicks and drags fall straight
 * through to the canvas underneath.
 *
 * Plain DOM module (no React), so it works from any GUI entry point. Adding
 * anything to the DOM is deferred until a picker actually activates.
 */

import reduxInstance from '../../addons/redux.js';

const BACKDROP_ID = 'hm-color-picker-backdrop';

// Above the stage (2010 while picking), drag layer (1000), menu bar (491) and
// the old backdrop (2000); below the context menu (10000). Picking only ever
// happens with no modal open, so 3000 clears everything relevant.
const BACKDROP_Z_INDEX = 3000;

const DEACTIVATE_GUI = 'scratch-gui/color-picker/DEACTIVATE_COLOR_PICKER';
const DEACTIVATE_PAINT = 'scratch-paint/eye-dropper/DEACTIVATE_COLOR_PICKER';

let backdrop = null;
let holePath = null;
let listening = false;
let tracking = false;
let raf = 0;

const getState = () => {
    try {
        return reduxInstance.state || {};
    } catch (e) {
        return {};
    }
};

const isGuiPicking = () => {
    const s = getState();
    return !!(s.scratchGui && s.scratchGui.colorPicker && s.scratchGui.colorPicker.active);
};
const isPaintPicking = () => {
    const s = getState();
    return !!(s.scratchPaint && s.scratchPaint.color && s.scratchPaint.color.eyeDropper && s.scratchPaint.color.eyeDropper.active);
};
const isPicking = () => isGuiPicking() || isPaintPicking();

/**
 * Rects of the surfaces that must stay visible & clickable. Which ones depend
 * on the active picker:
 *  - gui picker -> the stage (its canvas lives inside [class*=stage_stage_]);
 *  - paint eyedropper -> scratch-paint's paper canvas (the only resize="true"
 *    canvas on the page, stable across CSS-module hash changes).
 * The "pick from stage" addon enables both pickers at once and can sample from
 * either surface, so both holes are cut in that case.
 */
const getHoles = () => {
    const holes = [];
    if (isGuiPicking()) {
        const stage = document.querySelector('[class*="stage_stage_"]');
        if (stage) {
            const r = stage.getBoundingClientRect();
            if (r.width && r.height) holes.push(r);
        }
    }
    if (isPaintPicking()) {
        const canvas = document.querySelector('canvas[resize="true"]');
        if (canvas) {
            const r = canvas.getBoundingClientRect();
            if (r.width && r.height && r.width < window.innerWidth && r.height < window.innerHeight) {
                holes.push(r);
            }
        }
    }
    return holes;
};

const rectPath = (r) => {
    const x1 = r.left.toFixed(2);
    const y1 = r.top.toFixed(2);
    const x2 = r.right.toFixed(2);
    const y2 = r.bottom.toFixed(2);
    return `M${x1} ${y1} H${x2} V${y2} H${x1} Z`;
};

const render = () => {
    raf = 0;
    if (!backdrop) return;
    if (!isPicking()) {
        backdrop.style.display = 'none';
        return;
    }

    const w = window.innerWidth;
    const h = window.innerHeight;
    let d = rectPath({left: 0, top: 0, right: w, bottom: h});
    for (const hole of getHoles()) {
        // Pad 2px so the stage's 1px border and the cursor-following loupe are
        // not clipped at the hole edge. evenodd turns each rect into a hole.
        d += rectPath({
            left: hole.left - 2,
            top: hole.top - 2,
            right: hole.right + 2,
            bottom: hole.bottom + 2
        });
    }
    holePath.setAttribute('d', d);
    backdrop.style.display = 'block';
};

const scheduleRender = () => {
    if (raf) return;
    raf = requestAnimationFrame(render);
};

const onCancel = () => {
    // The SVG only paints outside the hole, so hole clicks never reach here.
    if (isGuiPicking()) reduxInstance.dispatch({type: DEACTIVATE_GUI});
    if (isPaintPicking()) reduxInstance.dispatch({type: DEACTIVATE_PAINT});
};

const onStateChanged = () => {
    if (isPicking()) {
        ensureBackdrop();
        startTracking();
    } else {
        if (raf) {
            cancelAnimationFrame(raf);
            raf = 0;
        }
    }
    scheduleRender();
};

// Keep the hole aligned with the source while a picker is active (the stage or
// paint canvas can move on a list resize / fullscreen toggle). The loop only
// runs for the short time a picker is open.
const track = () => {
    if (!isPicking()) {
        tracking = false;
        return;
    }
    scheduleRender();
    requestAnimationFrame(track);
};
const startTracking = () => {
    if (tracking) return;
    tracking = true;
    requestAnimationFrame(track);
};

const ensureBackdrop = () => {
    if (backdrop) return;
    backdrop = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    backdrop.setAttribute('id', BACKDROP_ID);
    backdrop.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    Object.assign(backdrop.style, {
        position: 'fixed',
        top: '0',
        left: '0',
        width: '100%',
        height: '100%',
        zIndex: String(BACKDROP_Z_INDEX),
        display: 'none',
        pointerEvents: 'none'
    });
    holePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    holePath.setAttribute('fill', 'rgba(0, 0, 0, 0.55)');
    holePath.setAttribute('fill-rule', 'evenodd');
    // Auto on the painted path (overrides the svg's none): visiblePainted hit
    // testing respects evenodd, so the hole passes pointer events through.
    holePath.style.pointerEvents = 'auto';
    holePath.addEventListener('click', onCancel);
    backdrop.appendChild(holePath);

    // Suppress the stock, stage-column-sized backdrop in favour of this one.
    const style = document.createElement('style');
    style.id = `${BACKDROP_ID}-style`;
    style.textContent = `[class*="stage_color-picker-background_"] { display: none !important; }`;
    document.head.appendChild(style);
    document.body.appendChild(backdrop);
};

/**
 * Install the full-GUI colour-picker backdrop. Idempotent; safe to call from
 * every GUI entry point.
 */
const initColorPickerBackdrop = () => {
    if (listening) return;
    listening = true;
    reduxInstance.addEventListener('statechanged', onStateChanged);
    window.addEventListener('resize', scheduleRender);
};

export {initColorPickerBackdrop};
export default initColorPickerBackdrop;
