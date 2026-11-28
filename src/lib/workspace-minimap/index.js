/**
 * Workspace minimap: a small canvas in the corner of the editor that draws one
 * rectangle per block and a frame for the current viewport. Clicking it scrolls
 * the workspace to that point.
 *
 * Rectangles come from each block's cached width/height plus its surface
 * position, not from SVG getBBox(): with viewport culling enabled most blocks
 * are not in the document.
 */

import {
    getSetting,
    onSettingsChange,
    SETTING_WORKSPACE_MINIMAP
} from '../hypermimic-settings.js';

const DEFAULT_WIDTH = 192;
const DEFAULT_HEIGHT = 120;
const MIN_WIDTH = 96;
const MIN_HEIGHT = 72;
const MAX_WIDTH = 480;
const MAX_HEIGHT = 300;
// Keep the minimap clear of the left-hand flyout when it grows leftwards.
const FLYOUT_GAP = 8;
// Zoom controls sit at right:12px, width 36px, so their left edge is at 48px.
// Leave the same 12px as the controls' right inset between them and the map.
const OUTER_RIGHT = 60;
const PADDING = 8;
const STYLE_ID = 'hm-workspace-minimap-style';

let styleInjected = false;

const injectStyle = () => {
    if (styleInjected || document.getElementById(STYLE_ID)) {
        styleInjected = true;
        return;
    }
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
.hm-workspace-minimap {
    position: absolute;
    /* Leave room on the OUTSIDE right for zoom controls. */
    right: ${OUTER_RIGHT}px;
    bottom: 12px;
    z-index: 20;
    padding: 3px;
    border: 1px solid var(--ui-black-transparent, #d9d9d9);
    border-radius: 6px;
    background: var(--ui-modal-background, #ffffff);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
    line-height: 0;
    pointer-events: auto;
    opacity: 0.85;
    transition: opacity 120ms ease;
}
.hm-workspace-minimap:hover {opacity: 1;}
.hm-workspace-minimap canvas {
    display: block;
    width: ${DEFAULT_WIDTH}px;
    height: ${DEFAULT_HEIGHT}px;
    cursor: grab;
    border-radius: 3px;
}
.hm-workspace-minimap-resize {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
    border-radius: 2px;
    cursor: nwse-resize;
    opacity: 0.45;
    touch-action: none;
}
/* Classic resize grip: two parallel diagonal stripes, one long one short.
   rotate(45deg) pivots around each stripe's own center, so their left/top
   must be chosen so the centers sit on parallel lines x+y=b with different b. */
.hm-workspace-minimap-resize::before,
.hm-workspace-minimap-resize::after {
    content: '';
    position: absolute;
    height: 1px;
    border-radius: 0.5px;
    background: var(--ui-black-transparent, #575e75);
    transform: rotate(-45deg);
}
.hm-workspace-minimap-resize::before {
    width: 9px;
    left: 0;
    top: 4.5px;
}
.hm-workspace-minimap-resize::after {
    width: 5px;
    left: 5px;
    top: 7.5px;
}
.hm-workspace-minimap:hover .hm-workspace-minimap-resize {opacity: 1;}
`;
    document.head.appendChild(style);
    styleInjected = true;
};

const getWorkspace = () => {
    if (typeof window !== 'undefined' && window.AddonHooks && window.AddonHooks.blocklyWorkspace) {
        return window.AddonHooks.blocklyWorkspace;
    }
    return (typeof window !== 'undefined' && window.Blockly) ? window.Blockly.getMainWorkspace() : null;
};

const cssColor = (name, fallback) => {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
};

// For nested C blocks `block.width` is grown to wrap the child stack
// (block_render_svg_vertical.js:1376), so every level would be drawn as wide as
// the outermost one. The SVG path is still drawn to the block's own rightEdge
// (`H rightEdge - CORNER_RADIUS`), so recover the real width from it.
const ownWidth = block => {
    const path = block && block.svgPath_;
    const d = path && typeof path.getAttribute === 'function' && path.getAttribute('d');
    if (!d) return NaN;
    const hs = d.match(/H\s*-?\d*\.?\d+/g) || [];
    if (!hs.length) return NaN;
    const maxX = Math.max(...hs.map(s => parseFloat(s.slice(1))));
    if (!Number.isFinite(maxX)) return NaN;
    return maxX + 4; // BlockSvg.CORNER_RADIUS = GRID_UNIT = 4
};

// A block being dragged lives on the drag surface: moveDuringDrag() only
// translates that surface, so its connection coordinates stay at the pre-drag
// spot. getRelativeToSurfaceXY() adds surfaceTranslation and is the only source
// that follows the pointer. Conversely, culled stacks moved into
// offscreenBlockLayer_ have a broken parent chain, so for those the connection
// (kept in workspace coords by moveToOffset) is the reliable source.
const blockTopLeft = block => {
    const workspace = block && block.workspace;
    const dragGroup = workspace && workspace.blockDragSurface_ &&
        typeof workspace.blockDragSurface_.getGroup === 'function' &&
        workspace.blockDragSurface_.getGroup();
    const root = block && typeof block.getSvgRoot === 'function' && block.getSvgRoot();
    if (dragGroup && root && dragGroup.contains(root) &&
            typeof block.getRelativeToSurfaceXY === 'function') {
        return block.getRelativeToSurfaceXY();
    }
    const connections = typeof block.getConnections_ === 'function' ? block.getConnections_() : [];
    for (const connection of connections) {
        const offset = connection && connection.offsetInBlock_;
        if (!offset || !Number.isFinite(connection.x_) || !Number.isFinite(connection.y_)) continue;
        return {x: connection.x_ - (offset.x || 0), y: connection.y_ - (offset.y || 0)};
    }
    return (typeof block.getRelativeToSurfaceXY === 'function' ?
        block.getRelativeToSurfaceXY() : null) || {x: 0, y: 0};
};

// One rectangle per block, sized from the block's OWN cached width/height.
// getBoundingRectangle() is not usable here: it calls getHeightWidth(), which
// recursively includes every block stacked below, so an early block's rectangle
// swallowed the rest of the stack.
const blockRects = workspace => {
    if (!workspace || typeof workspace.getAllBlocks !== 'function') return [];
    const result = [];
    // Blockly's z-order is the DOM order of each block's <g> in the block
    // canvas (bringToFront just appendChild's the stack root to the end).
    // getAllBlocks() returns creation order, so painting in that order can put
    // a block that is visually behind on top of one that is in front. Snapshot
    // the real DOM order once per paint so overlapping blocks stack correctly.
    const zIndex = new Map();
    const canvas = typeof workspace.getCanvas === 'function' ? workspace.getCanvas() : null;
    if (canvas) {
        // Every rendered block has a .blocklyPath whose parent is the block's
        // svg root, and querySelectorAll walks descendants in document order.
        // This covers shadow blocks (number/colour/dropdown inputs) and nested
        // children, which are NOT movable and therefore never carry the
        // .blocklyDraggable class that isMovable() adds — using that class here
        // would drop every input field from the z-order.
        const paths = canvas.querySelectorAll('.blocklyPath');
        for (let i = 0; i < paths.length; i++) {
            const root = paths[i].parentNode;
            if (root && !zIndex.has(root)) zIndex.set(root, zIndex.size);
        }
    }
    const dragGroup = workspace.blockDragSurface_ &&
        typeof workspace.blockDragSurface_.getGroup === 'function' &&
        workspace.blockDragSurface_.getGroup();
    const zOf = (block, fallback) => {
        const root = typeof block.getSvgRoot === 'function' && block.getSvgRoot();
        if (root && zIndex.has(root)) return zIndex.get(root);
        // A block on the drag surface is always above the rest in the editor.
        if (dragGroup && root && dragGroup.contains(root)) return Number.MAX_SAFE_INTEGER;
        // Unloaded/offscreen blocks are detached from the canvas DOM; keep them
        // in stable creation order above the measured ones (they don't overlap
        // visible blocks in practice).
        return zIndex.size + fallback;
    };
    const blocks = workspace.getAllBlocks(false);
    for (let index = 0; index < blocks.length; index++) {
        const block = blocks[index];
        if (!block || !Number.isFinite(block.width) || !Number.isFinite(block.height)) continue;
        // The grey preview shown while dragging is an insertion marker, not a
        // real block. It gets a neutral colour and would show up as a stray
        // rectangle in the minimap.
        if (typeof block.isInsertionMarker === 'function' && block.isInsertionMarker()) continue;
        let xy;
        try {
            xy = blockTopLeft(block);
        } catch (e) {
            continue; // disposed block still in the list
        }
        if (!xy) continue;
        // Statement (C-shaped) blocks need their inner gap left empty, otherwise
        // a filled rectangle hides the blocks nested inside them. Renderer
        // offsets are in workspace units: the connection sits at the notch start
        // (statementEdge + NOTCH_WIDTH), so the cavity's left edge is
        // `offset.x - NOTCH_WIDTH` (= statementEdge). Adding to offset.x would
        // make the left spine ~3x too wide and squeeze the cavity into the middle.
        const statementTops = [];
        let statementLeft = 0;
        if (Array.isArray(block.inputList)) {
            block.inputList.forEach(input => {
                if (!input || input.type !== 3 || !input.connection) return; // 3 = NEXT_STATEMENT
                const offset = input.connection.offsetInBlock_;
                if (!offset || !Number.isFinite(offset.y)) return;
                statementTops.push(offset.y);
                statementLeft = Math.max(statementLeft, Math.max(0, (offset.x || 0) - 32)); // NOTCH_WIDTH = 8 * GRID_UNIT = 32
            });
        }
        statementTops.sort((a, b) => a - b);
        // Measure only the block's own body. The renderer adds NOTCH_HEIGHT
        // (2 * GRID_UNIT = 8) to `height` when there is a next connection —
        // that's the bottom tab, not part of the block. Hat blocks likewise
        // bulge above their transform origin (getTopOverhang_); exclude that
        // dome too.
        const notch = block.nextConnection ? 8 : 0;
        const bodyHeight = Math.max(0, block.height - notch);
        const realWidth = ownWidth(block);
        result.push({
            block,
            z: zOf(block, index),
            left: xy.x,
            top: xy.y,
            width: Number.isFinite(realWidth) ? realWidth : block.width,
            bodyHeight,
            height: bodyHeight,
            statementTops,
            statementLeft
        });
    }
    return result;
};

// Comments and frames ("积木框") are top workspace elements alongside top blocks,
// and their rectangles are already cached by refreshContentRects_ (the same
// table getBlocksBoundingBox uses), so the minimap's drawn area already accounts
// for them. Draw them explicitly instead of leaving blank holes in the map.
const decorationRects = workspace => {
    const result = [];
    if (!workspace) return result;
    const elements = [];
    if (typeof workspace.getTopFrames === 'function') {
        elements.push(...workspace.getTopFrames().map(element => ({element, kind: 'frame'})));
    }
    if (typeof workspace.getTopComments === 'function') {
        elements.push(...workspace.getTopComments(false).map(element => ({element, kind: 'comment'})));
    }
    if (!elements.length) return result;
    if (typeof workspace.refreshContentRects_ === 'function') {
        try {
            workspace.refreshContentRects_();
        } catch (e) {
            // A disposed workspace can still be passed during teardown.
        }
    }
    for (const {element, kind} of elements) {
        if (!element || !element.workspace) continue;
        let rect = workspace.contentRectCache_ && workspace.contentRectCache_.get(element);
        if (!rect && typeof element.getBoundingRectangle === 'function') {
            try {
                const bounds = element.getBoundingRectangle();
                rect = {
                    left: bounds.topLeft.x,
                    top: bounds.topLeft.y,
                    width: bounds.bottomRight.x - bounds.topLeft.x,
                    height: bounds.bottomRight.y - bounds.topLeft.y
                };
            } catch (e) {
                continue;
            }
        }
        if (!rect || !(rect.width > 0) || !(rect.height > 0)) continue;
        const colour = typeof element.getColour === 'function' ? element.getColour() : null;
        result.push({kind, colour, left: rect.left, top: rect.top, width: rect.width, height: rect.height});
    }
    return result;
};

// The drawn area must contain BOTH the blocks and the viewport. Otherwise a
// viewport wider than the content would spill outside the minimap and could not
// be dragged at all: fitting the union scales the whole map down until the
// viewport frame fits inside it.
const unionBoxes = (a, b) => {
    if (!a || !(a.width > 0) || !(a.height > 0)) return b;
    if (!b || !(b.width > 0) || !(b.height > 0)) return a;
    const left = Math.min(a.x, b.x);
    const top = Math.min(a.y, b.y);
    const right = Math.max(a.x + a.width, b.x + b.width);
    const bottom = Math.max(a.y + a.height, b.y + b.height);
    return {x: left, y: top, width: right - left, height: bottom - top};
};

// The flyout lives on the left of injectionDiv. When the minimap grows (its
// right/bottom corner is pinned, so it grows leftwards) it must stop short of
// the flyout. Return the widest the canvas can be without overlapping it.
const maxWidthBesideFlyout = el => {
    const flyout = document.querySelector('.blocklyFlyout');
    if (flyout) {
        const rect = flyout.getBoundingClientRect();
        // A hidden flyout (hide-flyout addon) has a zero-sized rect.
        if (rect.width > 0 && rect.height > 0 && el.parentNode) {
            const hostRight = el.parentNode.getBoundingClientRect().right;
            const available = hostRight - OUTER_RIGHT - rect.right - FLYOUT_GAP;
            return Math.max(MIN_WIDTH, available);
        }
    }
    return MAX_WIDTH;
};

// Give way if the flyout grew, or the window shrank, after a manual resize.
// Only ever shrinks; the bottom-right corner stays pinned.
const fitBesideFlyout = el => {
    const limit = maxWidthBesideFlyout(el);
    if (el._width <= limit) return;
    const aspect = el._width / el._height;
    const canvas = el.querySelector('canvas');
    el._width = Math.max(MIN_WIDTH, limit);
    el._height = el._width / aspect;
    if (canvas) {
        canvas.style.width = `${el._width}px`;
        canvas.style.height = `${el._height}px`;
    }
};

// Converts workspace units to minimap pixels. Returns the transform used by both
// the drawing and the pointer handlers so they cannot drift apart.
// The minimap is a canvas, so CSS transitions cannot smooth zoom changes. Ease
// the workspace->minimap transform instead; the viewport frame and the blocks
// share it, so a change in content bounds or workspace zoom animates as a whole.
const LAYOUT_SMOOTH_MS = 110;

const normalizedLayout = (box, scale, pixelWidth, pixelHeight) => ({
    box,
    scale,
    offsetX: PADDING + ((pixelWidth - PADDING * 2) - box.width * scale) / 2,
    offsetY: PADDING + ((pixelHeight - PADDING * 2) - box.height * scale) / 2
});

const layoutFor = (workspace, box, fallbackBox, pixelWidth, pixelHeight) => {
    const source = (box && box.width > 0 && box.height > 0) ? box : fallbackBox;
    const width = Math.max(1, source.width);
    const height = Math.max(1, source.height);
    const scale = Math.min((pixelWidth - PADDING * 2) / width, (pixelHeight - PADDING * 2) / height);
    return normalizedLayout(source, scale, pixelWidth, pixelHeight);
};

const viewportBox = (workspace, metrics) => {
    const scale = workspace.scale || 1;
    return {
        x: (metrics.viewLeft || 0) / scale,
        y: (metrics.viewTop || 0) / scale,
        width: (metrics.viewWidth || 0) / scale,
        height: (metrics.viewHeight || 0) / scale
    };
};

const paint = (el, workspace, layout) => {
    const canvas = el.querySelector('canvas');
    if (!canvas || !workspace || !el._viewBox) return;
    const pixelWidth = el._width || DEFAULT_WIDTH;
    const pixelHeight = el._height || DEFAULT_HEIGHT;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(pixelWidth * dpr) || canvas.height !== Math.round(pixelHeight * dpr)) {
        canvas.width = Math.round(pixelWidth * dpr);
        canvas.height = Math.round(pixelHeight * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, pixelWidth, pixelHeight);

    const view = el._viewBox;
    const surface = cssColor('--ui-modal-background', '#ffffff');
    ctx.fillStyle = surface;
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);

    const px = (x, y) => [
        layout.offsetX + (x - layout.box.x) * layout.scale,
        layout.offsetY + (y - layout.box.y) * layout.scale
    ];

    const neutralColour = cssColor('--ui-black-transparent', '#d9d9d9');
    const decorations = decorationRects(workspace);
    // Frames are containers: paint them first so scripts sitting inside stay
    // visible on top, and keep them translucent like the editor's frames.
    decorations.forEach(({kind, colour, left, top, width, height}) => {
        if (kind !== 'frame') return;
        const [x, y] = px(left, top);
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = colour || neutralColour;
        ctx.fillRect(x, y, Math.max(1, width * layout.scale), Math.max(1, height * layout.scale));
        ctx.globalAlpha = 1;
    });
    // Paint in editor z-order: later DOM siblings are drawn later and cover
    // earlier ones, matching bringToFront in the main workspace.
    const rects = blockRects(workspace).sort((a, b) => a.z - b.z);
    rects.forEach(({block, left, top, width, height, bodyHeight, statementTops, statementLeft}) => {
        if (!Number.isFinite(left) || !(width > 0) || !(height > 0)) return;
        let colour = neutralColour;
        if (typeof block.getColour === 'function') {
            const value = block.getColour();
            if (typeof value === 'number') colour = `#${value.toString(16).padStart(6, '0')}`;
            else if (value) colour = value;
        }
        ctx.fillStyle = colour;
        const [x, y] = px(left, top);
        const w = Math.max(1, width * layout.scale);
        const h = Math.max(1, height * layout.scale);
        if (!statementTops || !statementTops.length) {
            ctx.fillRect(x, y, w, h);
            return;
        }
        // Draw the C as ONE path (spine + header + divider/footer rows) and fill
        // it once. Separate fillRect calls leave an anti-aliased seam along the
        // shared edge, which shows up as a dark border next to the left spine.
        // The statement interior stays empty so nested blocks remain visible.
        const innerX = x + Math.min(w, statementLeft * layout.scale);
        const barWidth = Math.max(1, x + w - innerX);
        ctx.beginPath();
        ctx.rect(x, y, Math.max(1, innerX - x), h);
        ctx.rect(innerX, y, barWidth, Math.max(1, statementTops[0] * layout.scale));
        statementTops.forEach((sy, i) => {
            const end = i + 1 < statementTops.length ? statementTops[i + 1] : bodyHeight;
            const barTop = y + (end - 32) * layout.scale;
            const barBottom = y + end * layout.scale;
            ctx.rect(innerX, barTop, barWidth, Math.max(1, barBottom - barTop));
        });
        ctx.fill();
    });

    // Comments float above blocks in the editor, so paint them last. Scratch's
    // comment background is fixed yellow (#fef49c) regardless of GUI theme.
    decorations.forEach(({kind, left, top, width, height}) => {
        if (kind !== 'comment') return;
        const [x, y] = px(left, top);
        const w = Math.max(1, width * layout.scale);
        const h = Math.max(1, height * layout.scale);
        ctx.fillStyle = '#fef49c';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = neutralColour;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    });

    const [vx, vy] = px(view.x, view.y);
    const viewWidth = Math.max(2, view.width * layout.scale);
    const viewHeight = Math.max(2, view.height * layout.scale);
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = cssColor('--looks-secondary', '#4c97ff');
    ctx.fillRect(vx, vy, viewWidth, viewHeight);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = cssColor('--ui-black-transparent', '#575e75');
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx + 0.5, vy + 0.5, viewWidth, viewHeight);
};

// Exponential ease towards the latest layout. ~110ms to cover 99.9% of the
// remaining distance, frame-rate independent, and it chases a moving target so
// continuous zoom/scroll stays smooth instead of restarting from zero.
const stepLayout = (el, workspace) => {
    el._layoutRaf = 0;
    const target = el._targetLayout;
    if (!target || !el.isConnected) return;
    const now = performance.now();
    const dt = Math.min(64, now - el._layoutLast);
    el._layoutLast = now;
    const k = 1 - Math.pow(0.001, dt / LAYOUT_SMOOTH_MS);
    const from = el._layout;
    const box = {
        x: from.box.x + (target.box.x - from.box.x) * k,
        y: from.box.y + (target.box.y - from.box.y) * k,
        width: from.box.width + (target.box.width - from.box.width) * k,
        height: from.box.height + (target.box.height - from.box.height) * k
    };
    const scale = from.scale + (target.scale - from.scale) * k;
    const done = Math.abs(box.x - target.box.x) < 0.5 &&
        Math.abs(box.y - target.box.y) < 0.5 &&
        Math.abs(box.width - target.box.width) < 0.5 &&
        Math.abs(box.height - target.box.height) < 0.5 &&
        Math.abs(scale - target.scale) < 1e-5;
    el._layout = done ? target : normalizedLayout(
        box, scale, el._width || DEFAULT_WIDTH, el._height || DEFAULT_HEIGHT
    );
    paint(el, workspace, el._layout);
    if (!done) el._layoutRaf = requestAnimationFrame(() => stepLayout(el, workspace));
};

const draw = (el, workspace) => {
    if (!workspace) return;
    fitBesideFlyout(el);
    const metrics = workspace.getMetrics ? workspace.getMetrics() : {};
    const view = viewportBox(workspace, metrics);
    el._viewBox = view;
    const pixelWidth = el._width || DEFAULT_WIDTH;
    const pixelHeight = el._height || DEFAULT_HEIGHT;
    // While a block is being dragged out, Blockly moves it onto the drag
    // surface and re-measures its content rect every frame. That position is
    // transient (surface translation divided by scale), and at maximum zoom a
    // small surface offset turns into a large workspace coordinate, inflating
    // the union box and shrinking the whole map — including the viewport frame.
    // Freeze the layout until the drop settles; the frame still follows scroll
    // via _viewBox.
    const dragging = typeof workspace.isDragging === 'function' && workspace.isDragging();
    const target = (dragging && el._layout) ? el._layout : layoutFor(
        workspace,
        unionBoxes(workspace.getBlocksBoundingBox ? workspace.getBlocksBoundingBox() : null, view),
        view, pixelWidth, pixelHeight
    );
    if (!el._layout) {
        el._layout = target;
        paint(el, workspace, target);
        return;
    }
    el._targetLayout = target;
    if (!el._layoutRaf) {
        el._layoutLast = performance.now();
        el._layoutRaf = requestAnimationFrame(() => stepLayout(el, workspace));
    }
};

const canvasRect = el => el.querySelector('canvas').getBoundingClientRect();

const workspacePoint = (el, event) => {
    const rect = canvasRect(el);
    // Pointer capture keeps delivering moves after the pointer leaves the
    // canvas. Clamp to the canvas so captured drags cannot drag the viewport
    // miles away from the drawn area.
    const px = Math.max(0, Math.min(el._width || DEFAULT_WIDTH, event.clientX - rect.left));
    const py = Math.max(0, Math.min(el._height || DEFAULT_HEIGHT, event.clientY - rect.top));
    return {
        x: el._layout.box.x + (px - el._layout.offsetX) / el._layout.scale,
        y: el._layout.box.y + (py - el._layout.offsetY) / el._layout.scale
    };
};

const viewportRect = el => {
    const {box, scale, offsetX, offsetY} = el._layout;
    const view = el._viewBox;
    if (!view) return null;
    return {
        x: offsetX + (view.x - box.x) * scale,
        y: offsetY + (view.y - box.y) * scale,
        width: view.width * scale,
        height: view.height * scale
    };
};

const isInViewport = (rect, rectOfCanvas, event) => !!rect &&
    event.clientX >= rectOfCanvas.left + rect.x &&
    event.clientX <= rectOfCanvas.left + rect.x + rect.width &&
    event.clientY >= rectOfCanvas.top + rect.y &&
    event.clientY <= rectOfCanvas.top + rect.y + rect.height;

// The pan target is chased with an exponential ease instead of being written
// straight to the scrollbar: scrollbar.set() moves the whole SVG viewport, and
// snapping it on every pointermove reads as a jump. ~90ms to cover 99.9% of the
// remaining distance, frame-rate independent.
const PAN_SMOOTH_MS = 90;
let pan = null;

const stopPan = () => {
    if (!pan) return;
    if (pan.raf) cancelAnimationFrame(pan.raf);
    pan = null;
};

const clampCenter = (el, point) => {
    const workspace = el._wrapped && el._wrapped.workspace;
    const content = workspace && workspace.getBlocksBoundingBox && workspace.getBlocksBoundingBox();
    const view = el._viewBox || {width: 0, height: 0};
    if (!content || !(content.width > 0) || !(content.height > 0)) return point;
    // The drawn box is content ∪ viewport, so clamping to it would let the
    // viewport keep marching outward (the box grows with it). Clamp to the
    // blocks instead, with about half a viewport of room to look at empty
    // space next to them.
    const marginX = Math.max(view.width / 2, 80);
    const marginY = Math.max(view.height / 2, 80);
    return {
        x: Math.max(content.x - marginX, Math.min(point.x, content.x + content.width + marginX)),
        y: Math.max(content.y - marginY, Math.min(point.y, content.y + content.height + marginY))
    };
};

const panToCenter = (workspace, x, y) => {
    if (!workspace || !workspace.scrollbar) return;
    const metrics = workspace.getMetrics ? workspace.getMetrics() : {};
    const scale = workspace.scale || 1;
    const target = {
        x: x * scale - (metrics.contentLeft || 0) - (metrics.viewWidth || 0) / 2,
        y: y * scale - (metrics.contentTop || 0) - (metrics.viewHeight || 0) / 2
    };
    if (!pan || pan.workspace !== workspace) {
        // viewLeft/viewTop are -scrollX/-scrollY; the scrollbar takes the
        // distance from the content origin, so convert back before easing.
        stopPan();
        pan = {
            workspace, target,
            x: (metrics.viewLeft || 0) - (metrics.contentLeft || 0),
            y: (metrics.viewTop || 0) - (metrics.contentTop || 0),
            raf: 0, last: performance.now()
        };
    } else {
        pan.target = target;
    }
    if (pan.raf) return;
    const tick = now => {
        if (!pan || pan.workspace !== workspace) return;
        const dt = Math.min(64, now - pan.last);
        pan.last = now;
        const k = 1 - Math.pow(0.001, dt / PAN_SMOOTH_MS);
        pan.x += (pan.target.x - pan.x) * k;
        pan.y += (pan.target.y - pan.y) * k;
        if (Math.abs(pan.target.x - pan.x) < 0.25 && Math.abs(pan.target.y - pan.y) < 0.25) {
            const {x: finalX, y: finalY} = pan.target;
            pan.raf = 0;
            pan = null;
            workspace.scrollbar.set(finalX, finalY);
            return;
        }
        workspace.scrollbar.set(pan.x, pan.y);
        pan.raf = requestAnimationFrame(tick);
    };
    pan.raf = requestAnimationFrame(tick);
};

const restoreWrappers = el => {
    stopPan();
    if (el && el._layoutRaf) {
        cancelAnimationFrame(el._layoutRaf);
        el._layoutRaf = 0;
    }
    const wrapped = el && el._wrapped;
    if (!wrapped) return;
    wrapped.workspace.scroll = wrapped.scroll;
    wrapped.workspace.setScale = wrapped.setScale;
    if (wrapped.setMetrics) wrapped.workspace.setMetrics = wrapped.setMetrics;
    if (wrapped.scrollbar) wrapped.scrollbar.set = wrapped.scrollbarSet;
    if (wrapped.translateSurface && wrapped.dragSurface) {
        wrapped.dragSurface.translateSurface = wrapped.translateSurface;
    }
    wrapped.workspace.removeChangeListener(wrapped.onChange);
    if (wrapped.observer) wrapped.observer.disconnect();
    el._wrapped = null;
};

const wrapWorkspace = (el, workspace) => {
    if (el._wrapped && el._wrapped.workspace === workspace) return;
    restoreWrappers(el);
    const schedule = () => {
        if (el._scheduled) return;
        el._scheduled = true;
        requestAnimationFrame(() => {
            el._scheduled = false;
            if (el.isConnected && el._wrapped && el._wrapped.workspace === workspace) {
                draw(el, workspace);
            }
        });
    };
    el._schedule = schedule;
    const originalScroll = workspace.scroll;
    const originalSetScale = workspace.setScale;
    const originalSetMetrics = workspace.setMetrics;
    workspace.scroll = function (...args) {
        const result = originalScroll.apply(this, args);
        schedule();
        return result;
    };
    workspace.setScale = function (...args) {
        const result = originalSetScale.apply(this, args);
        schedule();
        return result;
    };
    // Every pan — dragging the scrollbar, wheel scrolling, scrollCenter(), and
    // our own viewport-frame drag — goes through ScrollbarPair.set(), not
    // WorkspaceSvg.scroll(). Without this hook the block rectangles stay put but
    // the viewport frame never moves, which looks exactly like "no refresh".
    const scrollbar = workspace.scrollbar || null;
    const originalScrollbarSet = scrollbar && scrollbar.set;
    if (scrollbar && typeof originalScrollbarSet === 'function') {
        scrollbar.set = function (...args) {
            const result = originalScrollbarSet.apply(this, args);
            schedule();
            return result;
        };
    }
    if (typeof originalSetMetrics === 'function') {
        workspace.setMetrics = function (...args) {
            const result = originalSetMetrics.apply(this, args);
            schedule();
            return result;
        };
    }
    // Flyout drags move the block by translating the drag surface, which fires
    // no workspace change event and no scroll. Without this hook the map never
    // redraws while a new block follows the pointer.
    const dragSurface = workspace.blockDragSurface_ || null;
    const originalTranslateSurface = dragSurface && dragSurface.translateSurface;
    if (dragSurface && typeof originalTranslateSurface === 'function') {
        dragSurface.translateSurface = function (...args) {
            const result = originalTranslateSurface.apply(this, args);
            schedule();
            return result;
        };
    }
    const onChange = event => {
        if (!event || typeof event.type !== 'string') return;
        // Any workspace event can change the drawn area; the extra draws are
        // coalesced into one rAF, and getBlocksBoundingBox() is cached.
        schedule();
    };
    workspace.addChangeListener(onChange);
    let observer = null;
    if (typeof ResizeObserver === 'function' && workspace.getInjectionDiv) {
        observer = new ResizeObserver(schedule);
        observer.observe(workspace.getInjectionDiv());
    }
    el._wrapped = {
        workspace, scroll: originalScroll, setScale: originalSetScale,
        setMetrics: originalSetMetrics, scrollbar, scrollbarSet: originalScrollbarSet,
        dragSurface, translateSurface: originalTranslateSurface,
        onChange, observer
    };
    schedule();
};

let mounted = null;

const unmount = () => {
    if (!mounted) return;
    restoreWrappers(mounted);
    mounted.remove();
    mounted = null;
};

const mount = () => {
    if (mounted && !mounted.isConnected) {
        unmount();
    }
    const workspace = getWorkspace();
    if (!workspace) return;
    const injectionDiv = workspace.getInjectionDiv && workspace.getInjectionDiv();
    const host = injectionDiv && injectionDiv.isConnected && injectionDiv.closest &&
        injectionDiv.closest('[class*="gui_blocks-wrapper"]') ? injectionDiv : null;
    if (!host) return;
    if (mounted && mounted.parentNode === host && (!mounted._wrapped || mounted._wrapped.workspace === workspace)) {
        draw(mounted, workspace);
        return;
    }
    unmount();
    injectStyle();

    const el = document.createElement('div');
    el.className = 'hm-workspace-minimap';
    el._width = DEFAULT_WIDTH;
    el._height = DEFAULT_HEIGHT;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', 'Workspace minimap');
    canvas.style.width = `${el._width}px`;
    canvas.style.height = `${el._height}px`;
    el.appendChild(canvas);
    const resizeHandle = document.createElement('div');
    resizeHandle.className = 'hm-workspace-minimap-resize';
    resizeHandle.setAttribute('aria-label', 'Resize minimap');
    resizeHandle.title = 'Drag to resize';
    el.appendChild(resizeHandle);
    let drag = null;
    const dragTo = point => {
        const view = el._viewBox;
        const center = clampCenter(el, {
            x: point.x - drag.dx + view.width / 2,
            y: point.y - drag.dy + view.height / 2
        });
        panToCenter(workspace, center.x, center.y);
    };
    canvas.addEventListener('pointerdown', event => {
        if (!el._layout || !el._viewBox || !workspace.scrollbar) return;
        event.preventDefault();
        event.stopPropagation();
        const point = workspacePoint(el, event);
        const view = el._viewBox;
        const inside = isInViewport(viewportRect(el), canvas.getBoundingClientRect(), event);
        // Both inside and outside the frame start a drag. Inside, keep the grab
        // point so the frame does not jump; outside, keep the frame centred on
        // the pointer so the whole workspace follows the drag instead of only
        // jumping to the clicked position once.
        drag = {
            pointerId: event.pointerId,
            dx: inside ? point.x - view.x : view.width / 2,
            dy: inside ? point.y - view.y : view.height / 2
        };
        canvas.setPointerCapture(event.pointerId);
        canvas.style.cursor = 'grabbing';
        dragTo(point);
    });
    canvas.addEventListener('pointermove', event => {
        if (!el._layout || !el._viewBox) return;
        if (drag && drag.pointerId === event.pointerId) {
            event.preventDefault();
            dragTo(workspacePoint(el, event));
            return;
        }
        canvas.style.cursor = 'grab';
    });
    const endDrag = event => {
        if (!drag || drag.pointerId !== event.pointerId) return;
        drag = null;
        canvas.style.cursor = 'grab';
        if (canvas.hasPointerCapture && canvas.hasPointerCapture(event.pointerId)) {
            canvas.releasePointerCapture(event.pointerId);
        }
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    resizeHandle.addEventListener('pointerdown', event => {
        event.preventDefault();
        event.stopPropagation();
        const start = {
            x: event.clientX,
            y: event.clientY,
            width: el._width,
            height: el._height,
        };
        // Lock the aspect ratio to whatever the map is when the drag starts,
        // so a resize only ever scales it uniformly.
        const aspect = start.width / start.height;
        const minWidth = Math.max(MIN_WIDTH, MIN_HEIGHT * aspect);
        const maxWidth = Math.min(MAX_WIDTH, MAX_HEIGHT * aspect, maxWidthBesideFlyout(el));
        resizeHandle.setPointerCapture(event.pointerId);
        const onMove = ev => {
            const dx = ev.clientX - start.x;
            const dy = ev.clientY - start.y;
            // Handle is at the top-left and right/bottom stay pinned, so
            // dragging right/down shrinks the map. Follow whichever axis the
            // pointer moved further on, expressed as a width, so the locked
            // ratio still tracks the drag on both axes.
            const fromX = start.width - dx;
            const fromY = (start.height - dy) * aspect;
            const wanted = Math.abs(fromX - start.width) >= Math.abs(fromY - start.width) ? fromX : fromY;
            el._width = Math.max(minWidth, Math.min(maxWidth, wanted));
            el._height = el._width / aspect;
            canvas.style.width = `${el._width}px`;
            canvas.style.height = `${el._height}px`;
            draw(el, workspace);
        };
        const onUp = ev => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
            if (resizeHandle.hasPointerCapture && resizeHandle.hasPointerCapture(ev.pointerId)) {
                resizeHandle.releasePointerCapture(ev.pointerId);
            }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
    });
    host.appendChild(el);
    mounted = el;
    wrapWorkspace(el, workspace);
};

let scheduled = false;
let initialized = false;

const initWorkspaceMinimap = () => {
    if (typeof document === 'undefined' || initialized) return;
    initialized = true;
    const tryMount = () => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
            scheduled = false;
            refresh();
        });
    };

    // Event hooks cover the normal cases, but the editor also swaps the whole
    // workspace object when switching sprites/reloading a project. A cheap
    // periodic refresh catches that and any event we did not hook, and also
    // repaints metrics while a drag is in progress.
    const refresh = () => {
        if (!getSetting(SETTING_WORKSPACE_MINIMAP)) {
            if (mounted) unmount();
            return;
        }
        const workspace = getWorkspace();
        if (mounted && mounted._wrapped && mounted._wrapped.workspace !== workspace) {
            unmount();
        }
        mount();
    };

    if (getSetting(SETTING_WORKSPACE_MINIMAP)) tryMount();
    new MutationObserver(tryMount).observe(document.body, {childList: true, subtree: true});
    setInterval(refresh, 150);
    onSettingsChange((key, value) => {
        if (key === SETTING_WORKSPACE_MINIMAP) {
            if (value) tryMount();
            else unmount();
        }
    });
};

export {initWorkspaceMinimap};
