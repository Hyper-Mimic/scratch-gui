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
    SETTING_WORKSPACE_MINIMAP,
    SETTING_WORKSPACE_MINIMAP_CORNER,
    MINIMAP_CORNER_BOTTOM_RIGHT,
    MINIMAP_CORNER_BOTTOM_LEFT,
    MINIMAP_CORNER_TOP_RIGHT,
    MINIMAP_CORNER_TOP_LEFT
} from '../hypermimic-settings.js';
import {hmMessage} from '../hm-message.js';

const RESIZE_ARIA_MESSAGE = {
    id: 'hm.workspaceMinimap.resizeAria',
    defaultMessage: 'Resize minimap'
};
const RESIZE_TITLE_MESSAGE = {
    id: 'hm.workspaceMinimap.resizeTitle',
    defaultMessage: 'Drag to resize the minimap'
};
const BOOKMARK_MESSAGE = {
    id: 'hm.workspaceMinimap.bookmark',
    defaultMessage: 'Bookmark'
};

const DEFAULT_WIDTH = 192;
const DEFAULT_HEIGHT = 120;
const MIN_WIDTH = 96;
const MIN_HEIGHT = 72;
const MAX_WIDTH = 480;
const MAX_HEIGHT = 300;
// Keep the minimap clear of the left-hand flyout when it grows leftwards.
const FLYOUT_GAP = 8;
// Zoom controls / toolbox sit 12px in from the inner edge and are 36px wide.
// Leave the same 12px between them and the map. Logical insets mirror this in RTL.
const OUTER_RIGHT = 60;
const PADDING = 8;
const STYLE_ID = 'hm-workspace-minimap-style';

const injectStyle = () => {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
        style = document.createElement('style');
        style.id = STYLE_ID;
        document.head.appendChild(style);
    }
    style.textContent = `
.hm-workspace-minimap {
    position: absolute;
    /* Corners are PHYSICAL screen corners in both LTR and RTL. The inset on
       the pinned side is computed in JS: it is the flyout's inner edge when
       that side owns the flyout, otherwise the fixed zoom-control inset. */
    left: auto;
    right: var(--hm-pin-inset, ${OUTER_RIGHT}px);
    inset-block-end: 12px;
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
    /* Two perpendicular diagonal stripes, one long and one short. */
    --hm-resize-cursor: nwse-resize;
    --hm-resize-angle: -45deg;
    --hm-stripe-a-x: 0px;
    --hm-stripe-a-y: 4.5px;
    --hm-stripe-b-x: 5px;
    --hm-stripe-b-y: 7.5px;
}
.hm-workspace-minimap:hover {opacity: 1;}
.hm-workspace-minimap[data-hm-corner="bottom-left"],
.hm-workspace-minimap[data-hm-corner="top-left"] {
    right: auto;
    left: var(--hm-pin-inset, ${OUTER_RIGHT}px);
}
.hm-workspace-minimap[data-hm-corner="top-right"],
.hm-workspace-minimap[data-hm-corner="top-left"] {
    inset-block-end: auto;
    inset-block-start: 12px;
}
.hm-workspace-minimap[data-hm-corner="bottom-right"],
.hm-workspace-minimap[data-hm-corner="top-right"] {
    --hm-resize-cursor: nwse-resize;
    --hm-resize-angle: -45deg;
    --hm-stripe-a-x: 0px;
    --hm-stripe-a-y: 4.5px;
    --hm-stripe-b-x: 5px;
    --hm-stripe-b-y: 7.5px;
}
.hm-workspace-minimap[data-hm-corner="bottom-left"],
.hm-workspace-minimap[data-hm-corner="top-left"] {
    --hm-resize-cursor: nesw-resize;
    --hm-resize-angle: 45deg;
    --hm-stripe-a-x: 3px;
    --hm-stripe-a-y: 4.5px;
    --hm-stripe-b-x: 2px;
    --hm-stripe-b-y: 7.5px;
}
.hm-workspace-minimap canvas {
    display: block;
    width: ${DEFAULT_WIDTH}px;
    height: ${DEFAULT_HEIGHT}px;
    cursor: grab;
    border-radius: 3px;
}
.hm-workspace-minimap-resize {
    position: absolute;
    left: 2px;
    inset-block-start: 2px;
    width: 12px;
    height: 12px;
    border-radius: 2px;
    cursor: var(--hm-resize-cursor);
    opacity: 0.45;
    touch-action: none;
}
/* The grip always sits on the corner diagonally opposite the pinned one. */
.hm-workspace-minimap[data-hm-corner="bottom-left"] .hm-workspace-minimap-resize,
.hm-workspace-minimap[data-hm-corner="top-left"] .hm-workspace-minimap-resize {
    left: auto;
    right: 2px;
}
.hm-workspace-minimap[data-hm-corner="top-right"] .hm-workspace-minimap-resize,
.hm-workspace-minimap[data-hm-corner="top-left"] .hm-workspace-minimap-resize {
    inset-block-start: auto;
    inset-block-end: 2px;
}
.hm-workspace-minimap-resize::before,
.hm-workspace-minimap-resize::after {
    content: '';
    position: absolute;
    height: 1px;
    border-radius: 0.5px;
    background: var(--looks-secondary, #855cd6);
    transform: rotate(var(--hm-resize-angle));
    transition: transform 150ms ease, left 150ms ease, top 150ms ease;
}
.hm-workspace-minimap-resize::before {
    width: 9px;
    left: var(--hm-stripe-a-x);
    top: var(--hm-stripe-a-y);
}
.hm-workspace-minimap-resize::after {
    width: 5px;
    left: var(--hm-stripe-b-x);
    top: var(--hm-stripe-b-y);
}
.hm-workspace-minimap:hover .hm-workspace-minimap-resize {opacity: 1;}
`;
};

const getWorkspace = () => {
    if (typeof window !== 'undefined' && window.AddonHooks && window.AddonHooks.blocklyWorkspace) {
        return window.AddonHooks.blocklyWorkspace;
    }
    return (typeof window !== 'undefined' && window.Blockly) ? window.Blockly.getMainWorkspace() : null;
};

// A running project changes the DOM on every frame (script glow, monitors,
// say bubbles) without moving a single block. The minimap's workspace change
// listener and its document-wide MutationObserver would otherwise turn all of
// that into a full canvas repaint per frame, which is what makes projects feel
// much slower with the minimap enabled. The VM's own counter excludes monitor
// threads, so a project idling in "no scripts running" state does not count.
const isProjectRunning = () => {
    if (typeof window === 'undefined' || !window.vm || !window.vm.runtime) return false;
    const runtime = window.vm.runtime;
    if (typeof runtime._nonMonitorThreadCount === 'number') {
        return runtime._nonMonitorThreadCount > 0;
    }
    return Array.isArray(runtime.threads) && runtime.threads.length > 0;
};

const cssColor = (name, fallback) => {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
};

// For nested C blocks `block.width` is grown to wrap the child stack
// (block_render_svg_vertical.js:1376), so every level would be drawn as wide as
// the outermost one. The SVG path is still drawn to the block's own rightEdge
// (`H rightEdge - CORNER_RADIUS`), so recover the real width from it.
// IMPORTANT: RTL does NOT negate the H commands. block_render_svg_vertical.js
// keeps the same positive local coordinates and mirrors the whole path with
// `transform="scale(-1 1)"`. Taking minX in RTL therefore measured the notch,
// not the block, and made every rectangle ~4px wide.
const pathData = block => {
    const path = block && block.svgPath_;
    return path && typeof path.getAttribute === 'function' ? path.getAttribute('d') : null;
};

// `d` is passed in by blockRects so one DOM read feeds every measurement of
// the same block. Reading it again in hatBounds/ownWidth/defineWidth was one
// of the biggest minimap costs on large projects.
const pathWidthCache = typeof WeakMap === 'undefined' ? null : new WeakMap();
const maxPathX = (block, d) => {
    const data = d === undefined ? pathData(block) : d;
    if (!data) return NaN;
    // The H-command regex over an SVG path is the most expensive per-block
    // operation in the snapshot. Path data only changes when the block is
    // actually re-rendered, so reuse the parsed value across content rebuilds.
    const cached = pathWidthCache && pathWidthCache.get(block);
    if (cached && cached.d === data) return cached.maxX;
    const hs = data.match(/H\s*-?\d*\.?\d+/g) || [];
    if (!hs.length) return NaN;
    const maxX = Math.max(...hs.map(s => parseFloat(s.slice(1))));
    const result = Number.isFinite(maxX) ? maxX : NaN;
    if (pathWidthCache) pathWidthCache.set(block, {d: data, maxX: result});
    return result;
};

const ownWidth = (block, d) => {
    const maxX = maxPathX(block, d);
    return Number.isFinite(maxX) ? maxX + 4 : NaN; // BlockSvg.CORNER_RADIUS = GRID_UNIT = 4
};

// A define hat's top-right vertex sits DEFINE_HAT_CORNER_RADIUS (20px) to the
// right of the path's last `H` command. `renderDefineBlock_` pushes
// `H rightSide` *after* adding the trailing name field, then publishes that
// edge to `inputRows.rightEdge`, but `block.width` was assigned earlier in
// `renderDrawTop_` from the pre-define right edge and is only raised to
// `statementEdge + prototypeWidth` (block_render_svg_vertical.js:1279,1376).
// It therefore stops short of the visible hat vertex whenever the name field
// widens the block -- in the editor the vertex sits on the workspace's right
// edge while the minimap's pink bar stopped inside the blue viewport frame.
// Read the vertex from the path instead.
const defineWidth = (block, d) => {
    const maxX = maxPathX(block, d);
    return Number.isFinite(maxX) ? maxX + DEFINE_HAT_CORNER_RADIUS : NaN;
};

// Hat blocks (especially procedures_definition with cat-blocks' cat-ear hat)
// draw above and sometimes left of their transform origin. `block.height` is
// only the body, so measuring from (0,0) cuts the hat off. Cache the outline
// extents while the block is attached; getBBox() returns zeros once viewport
// culling detaches the SVG, so detached blocks reuse the last measured value.
// Define ("自制积木") hats are special-cased with a FIXED geometry. cat-blocks
// redraws the hat outline so its cat-ear tips reach -START_HAT_HEIGHT (31px),
// but the visible hat body's flat top is at -DEFINE_HAT_CORNER_RADIUS (20px).
// The minimap must draw the latter and ignore the ears. Two things made this
// unreliable before:
//   1. `isDefine` was read from window.Blockly.PROCEDURES_DEFINITION_BLOCK_TYPE,
//      which can be undefined on an early paint (first render / hot reload /
//      theme switch). In that window the block fell through to getTopOverhang_()
//      and picked up the 31px ear height; the result was then cached by `d` and
//      stuck even after Blockly became ready.
//   2. Measuring via getBBox() mixed the ear tips back in whenever the clamp
//      did not run.
// `block.type` is the block's own identity string and is always present, so we
// use it directly and return constants for define blocks -- no Blockly globals,
// no getBBox(), no cache. Other hat blocks keep their measured overhang.
const DEFINE_BLOCK_TYPE = 'procedures_definition';
const PROTOTYPE_BLOCK_TYPE = 'procedures_prototype';
const PROTOTYPE_WIDTH_EXTEND = 7; // workspace px; extend the green block's right edge only
const DEFINE_HAT_CORNER_RADIUS = 20; // BlockSvg.DEFINE_HAT_CORNER_RADIUS = 5 * GRID_UNIT
const DEFINE_HAT_TOP = DEFINE_HAT_CORNER_RADIUS;
const boundsCache = typeof WeakMap === 'undefined' ? null : new WeakMap();
const hatBounds = (block, d) => {
    if (!block) return null;
    if (block.type === DEFINE_BLOCK_TYPE) {
        return {left: 0, right: 0, top: -DEFINE_HAT_TOP};
    }
    const path = block.svgPath_;
    const data = d === undefined ? pathData(block) : d;
    if (!data) return null;
    const cached = boundsCache && boundsCache.get(block);
    if (cached && cached.d === data) return cached.bounds;
    let bounds = null;
    if (path.isConnected && typeof path.getBBox === 'function') {
        try {
            const box = path.getBBox();
            if (box && Number.isFinite(box.x) && Number.isFinite(box.y)) {
                // getBBox() is in the path's LOCAL coordinates. RTL mirrors the
                // path with scale(-1 1), so a negative local x becomes a visual
                // RIGHT overhang. box.x + box.width is the body width, not an
                // overhang -- using it here made every RTL hat absurdly wide.
                bounds = {
                    left: Math.min(0, box.x),
                    right: Math.max(0, -box.x),
                    top: Math.min(0, box.y)
                };
            }
        } catch (e) {
            // detached/partially rendered path -- fall back to the overhang
        }
    }
    if (!bounds) {
        let top = 0;
        try {
            if (typeof block.getTopOverhang_ === 'function') {
                top = block.getTopOverhang_() || 0;
            }
        } catch (e) {
            // Blockly not ready -- keep whatever getTopOverhang_ returned
        }
        bounds = {left: 0, right: 0, top: -top};
    }
    if (boundsCache) boundsCache.set(block, {d: data, bounds});
    return bounds;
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
        // A define block's statement input holds the fixed prototype, not a
        // user-stacked C body. Cutting a cavity for it leaves a black hole at
        // the right end wherever the prototype's own rect does not reach, so
        // define blocks are painted as one solid rectangle instead.
        const isDefine = block.type === DEFINE_BLOCK_TYPE;
        // Blockly stores RTL blocks with getRelativeToSurfaceXY() at their
        // top-RIGHT corner; their path and connection offsets are negative.
        // Per-block RTL beats a document-level guess: it is the same flag the
        // renderer used to draw the block in the first place.
        const rtl = block.RTL === true;
        // Statement (C-shaped) blocks need their inner gap left empty, otherwise
        // a filled rectangle hides the blocks nested inside them. Renderer
        // offsets are in workspace units: the connection sits at the notch start
        // (statementEdge + NOTCH_WIDTH) on either side, so the distance from the
        // body edge to the cavity is `abs(offset.x) - NOTCH_WIDTH`. Adding to
        // offset.x would make the spine ~3x too wide and squeeze the cavity into
        // the middle (and in RTL it would be negative).
        const statementTops = [];
        let statementDistance = 0;
        if (!isDefine && Array.isArray(block.inputList)) {
            block.inputList.forEach(input => {
                if (!input || input.type !== 3 || !input.connection) return; // 3 = NEXT_STATEMENT
                const offset = input.connection.offsetInBlock_;
                if (!offset || !Number.isFinite(offset.y)) return;
                statementTops.push(offset.y);
                statementDistance = Math.max(statementDistance,
                    Math.max(0, Math.abs(offset.x || 0) - 32)); // NOTCH_WIDTH = 8 * GRID_UNIT = 32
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
        // One SVG attribute read per block feeds all three measurements below.
        const d = pathData(block);
        const hat = hatBounds(block, d);
        const leftOverhang = hat ? Math.max(0, -hat.left) : 0;
        const rightOverhang = hat ? Math.max(0, hat.right) : 0;
        const topOverhang = hat ? Math.max(0, -hat.top) : 0;
        const pathWidth = isDefine ? defineWidth(block, d) : ownWidth(block, d);
        // Keep the larger of the two: block.width can include a connected
        // stack's width (block_render_svg_vertical.js:1376), while the path
        // vertex is the only source that includes the trailing name field.
        const realWidth = isDefine && Number.isFinite(pathWidth) ?
            Math.max(block.width, pathWidth) :
            (Number.isFinite(pathWidth) ? pathWidth : block.width);
        // The green prototype block's visible far edge extends a little past
        // the path-derived width. Extend only that edge (keep the connection
        // edge where the offset put it) so the minimap matches the editor:
        // right edge in LTR, left edge in RTL.
        const prototypeExtend = block.type === PROTOTYPE_BLOCK_TYPE ? PROTOTYPE_WIDTH_EXTEND : 0;
        const ownWidthPx = (Number.isFinite(realWidth) ? realWidth : block.width) + prototypeExtend;
        result.push({
            block,
            z: zOf(block, index),
            rtl,
            // LTR: xy is the top-left corner, so the block grows right and a
            // hat may bulge left. RTL: xy is the top-right corner, so the block
            // grows left and a hat may bulge right.
            left: rtl ? xy.x - ownWidthPx : xy.x - leftOverhang,
            top: xy.y - topOverhang,
            width: ownWidthPx + (rtl ? rightOverhang : leftOverhang),
            bodyHeight,
            height: bodyHeight + topOverhang,
            leftOverhang,
            rightOverhang,
            topOverhang,
            statementTops,
            statementDistance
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

// Bookmarks live in the editing target's comments (the bookmark addon writes
// JSON there), not in the Blockly workspace, so they do not arrive as Blockly
// events. The 150ms refresh in initWorkspaceMinimap re-reads them on every
// paint, which also covers edits made in the bookmark modal.
const BOOKMARK_MAGIC = ' // _bookmark_';
// Bookmarks may store a minimap dot colour. Only accept the palette the bookmark
// addon writes so a hand-edited comment cannot inject arbitrary canvas styles.
const BOOKMARK_COLORS = ['#0099ff', '#5b7a99', '#2e9e6b', '#c96a10', '#d43b3b', '#8a5cc9'];
const bookmarkColor = value => (typeof value === 'string' && BOOKMARK_COLORS.includes(value) ? value : null);
// The bookmark comment is not a Blockly event source. This cheap signature lets
// the 150ms probe repaint when a bookmark's colour/name is edited in the modal.
const bookmarkSignature = () => {
    const vm = typeof window === 'undefined' ? null : window.vm;
    const target = vm && vm.runtime && typeof vm.runtime.getEditingTarget === 'function' ?
        vm.runtime.getEditingTarget() : null;
    if (!target || !target.comments) return '';
    for (const candidate of Object.values(target.comments)) {
        if (candidate && typeof candidate.text === 'string' && candidate.text.includes(BOOKMARK_MAGIC)) {
            return candidate.text;
        }
    }
    return '';
};

const bookmarkPoints = workspace => {
    const vm = typeof window === 'undefined' ? null : window.vm;
    const target = vm && vm.runtime && typeof vm.runtime.getEditingTarget === 'function' ?
        vm.runtime.getEditingTarget() : null;
    if (!target || !target.comments) return [];
    let comment = null;
    for (const candidate of Object.values(target.comments)) {
        if (candidate && typeof candidate.text === 'string' && candidate.text.includes(BOOKMARK_MAGIC)) {
            comment = candidate;
            break;
        }
    }
    if (!comment) return [];
    const line = comment.text.split('\n').find(text => text.endsWith(BOOKMARK_MAGIC));
    if (!line) return [];
    let bookmarks;
    try {
        bookmarks = JSON.parse(line.slice(0, -BOOKMARK_MAGIC.length));
    } catch (e) {
        return [];
    }
    if (!Array.isArray(bookmarks)) return [];
    const result = [];
    bookmarks.forEach((bookmark, index) => {
        if (!bookmark || typeof bookmark !== 'object') return;
        let xy = null;
        let onBlock = false;
        if (bookmark.blockId && typeof workspace.getBlockById === 'function') {
            let block = null;
            try {
                block = workspace.getBlockById(bookmark.blockId);
            } catch (e) {
                block = null;
            }
            if (block) {
                try {
                    xy = blockTopLeft(block);
                    onBlock = true;
                } catch (e) {
                    xy = null; // disposed block still referenced by the bookmark
                }
            }
        }
        if (!xy && bookmark.state) {
            // The bookmark stores the viewport's top-left in *screen* pixels;
            // viewportBox() converts viewLeft/viewTop the same way.
            const scale = Number.isFinite(bookmark.state.scale) && bookmark.state.scale > 0 ?
                bookmark.state.scale : 1;
            if (Number.isFinite(bookmark.state.viewLeft) && Number.isFinite(bookmark.state.viewTop)) {
                xy = {
                    x: bookmark.state.viewLeft / scale,
                    y: bookmark.state.viewTop / scale
                };
            }
        }
        if (!xy || !Number.isFinite(xy.x) || !Number.isFinite(xy.y)) return;
        result.push({
            x: xy.x,
            y: xy.y,
            onBlock,
            color: bookmarkColor(bookmark.color) || BOOKMARK_COLORS[0],
            label: bookmark.name || `${hmMessage(BOOKMARK_MESSAGE)} ${index + 1}`
        });
    });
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

// The GUI sets dir on a nested container (render-interface's .container and
// gui's pageWrapper), NOT on <html>/<body>. Checking only those two nodes made
// the JS side think the editor was LTR: the RTL resize handle was drawn on the
// right by CSS but interpreted as an LTR top-left handle (drag right => shrink),
// and the flyout clearance used the LTR formula and clamped the map to its
// minimum width. Ask Blockly first (it owns the geometry), then walk up from
// the actual workspace nodes so CSS-only direction changes are covered too.
const isRtl = workspace => {
    if (typeof document === 'undefined') return false;
    const ws = workspace || getWorkspace();
    if (ws && typeof ws.RTL === 'boolean') return ws.RTL;
    const nodes = [document.documentElement, document.body];
    if (ws) {
        try {
            if (typeof ws.getInjectionDiv === 'function') nodes.push(ws.getInjectionDiv());
            if (typeof ws.getCanvas === 'function') nodes.push(ws.getCanvas());
        } catch (e) {
            // disposed workspace -- fall back to the document nodes
        }
    }
    for (const node of nodes) {
        if (!node) continue;
        if (node.dir && node.dir.toLowerCase() === 'rtl') return true;
        if (typeof node.closest === 'function' && node.closest('[dir="rtl"]')) return true;
        if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
            try {
                if (window.getComputedStyle(node).direction === 'rtl') return true;
            } catch (e) {
                // ignore detached nodes
            }
        }
    }
    return false;
};

const getCorner = () => {
    const corner = getSetting(SETTING_WORKSPACE_MINIMAP_CORNER);
    return corner === MINIMAP_CORNER_BOTTOM_LEFT || corner === MINIMAP_CORNER_TOP_RIGHT ||
        corner === MINIMAP_CORNER_TOP_LEFT ? corner : MINIMAP_CORNER_BOTTOM_RIGHT;
};

// Corners are physical screen corners in both directions.
const pinnedEnd = corner => corner === MINIMAP_CORNER_BOTTOM_RIGHT || corner === MINIMAP_CORNER_TOP_RIGHT;
const pinnedTop = corner => corner === MINIMAP_CORNER_TOP_RIGHT || corner === MINIMAP_CORNER_TOP_LEFT;

// Distance from the host's inline-start edge to the flyout's INNER edge (the
// edge next to the blocks). The flyout is an absolutely positioned SVG inside
// injectionDiv; its width changes when the palette is resized, so the left
// corners have to be measured, not hard-coded.
const flyoutEdge = hostRect => {
    const rtl = isRtl();
    let edge = 0;
    const consider = node => {
        if (!node) return;
        const rect = node.getBoundingClientRect();
        // A hidden flyout (hide-flyout addon) has a zero-sized rect.
        if (!(rect.width > 0 && rect.height > 0)) return;
        const inner = rtl ? hostRect.right - rect.left : rect.right - hostRect.left;
        if (inner > edge) edge = inner;
    };
    consider(document.querySelector('.blocklyFlyout'));
    consider(document.querySelector('.blocklyFlyoutScrollbar'));
    return Math.max(0, edge);
};

const updateFlyoutEdge = el => {
    if (!el.parentNode) return 0;
    const edge = flyoutEdge(el.parentNode.getBoundingClientRect());
    if (edge > 0) el.style.setProperty('--hm-flyout-edge', `${edge}px`);
    else el.style.removeProperty('--hm-flyout-edge');
    return edge;
};

// Pinned at inline-end: the map grows towards the flyout, so stop before it.
// Pinned at inline-start: it starts just past the flyout and grows towards the
// opposite edge, which holds the zoom controls / toolbox (12px inset, 36px wide).
const maxWidthBesideFlyout = el => {
    if (!el.parentNode) return MAX_WIDTH;
    const hostRect = el.parentNode.getBoundingClientRect();
    const edge = flyoutEdge(hostRect);
    // One side holds the flyout, the opposite side holds the zoom controls.
    // Whichever corner is chosen, both strips must be subtracted.
    const available = hostRect.width - OUTER_RIGHT - FLYOUT_GAP - edge;
    return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, available));
};

// Give way if the flyout or the corner controls grew, or the window shrank,
// after a manual resize. Only ever shrinks; the pinned corner stays put.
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

const applyCorner = el => {
    const corner = getCorner();
    el.setAttribute('data-hm-corner', corner);
    updateFlyoutEdge(el);
    // The flyout is on the left in LTR and on the right in RTL. When the
    // chosen physical side owns the flyout, start after its inner edge;
    // otherwise start after the zoom-control strip on the opposite side.
    const pinnedRight = pinnedEnd(corner);
    const inset = pinnedRight === isRtl() ?
        `calc(var(--hm-flyout-edge, 4px) + ${FLYOUT_GAP}px)` : `${OUTER_RIGHT}px`;
    el.style.setProperty('--hm-pin-inset', inset);
    fitBesideFlyout(el);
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

const layoutPoint = (layout, x, y) => [
    layout.offsetX + (x - layout.box.x) * layout.scale,
    layout.offsetY + (y - layout.box.y) * layout.scale
];

// Snapshot the static part of the map (surface, frames, blocks, comments)
// into an offscreen canvas. Editing a block invalidates the snapshot, but
// panning and zooming do not: a scroll frame then costs one drawImage plus the
// viewport frame, instead of walking and repainting every block. That is the
// difference between O(all blocks) and O(1) per frame, which matters once a
// project has tens of thousands of blocks.
const paintStatic = (layer, colors, decorations, rects, layout, pixelWidth, pixelHeight, dpr) => {
    layer.width = Math.round(pixelWidth * dpr);
    layer.height = Math.round(pixelHeight * dpr);
    const ctx = layer.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, pixelWidth, pixelHeight);
    const surface = colors.surface;
    ctx.fillStyle = surface;
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);

    const px = (x, y) => layoutPoint(layout, x, y);
    const neutralColour = colors.neutral;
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
    rects.forEach(({block, left, top, width, height, bodyHeight, statementTops, statementDistance,
        rtl = false, leftOverhang = 0, rightOverhang = 0, topOverhang = 0}) => {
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
        // shared edge. The statement interior stays empty so nested blocks
        // remain visible. statementTops are relative to the block body; hat
        // overhang sits above it, so shift the C rows down while the spine still
        // spans the full (hat-inclusive) height. RTL mirrors the whole shape:
        // the spine is on the RIGHT and every bar grows leftwards from it.
        const topPx = topOverhang * layout.scale;
        const bodyY = y + topPx;
        if (rtl) {
            const bodyRight = x + w - rightOverhang * layout.scale;
            const bodyWidth = Math.max(1, bodyRight - x);
            const innerX = Math.max(x, bodyRight - Math.min(bodyWidth, statementDistance * layout.scale));
            const barWidth = Math.max(1, innerX - x);
            ctx.beginPath();
            ctx.rect(innerX, y, Math.max(1, x + w - innerX), h);
            if (topPx > 0) ctx.rect(x, y, barWidth, Math.max(1, topPx));
            ctx.rect(x, bodyY, barWidth, Math.max(1, statementTops[0] * layout.scale));
            statementTops.forEach((sy, i) => {
                const end = i + 1 < statementTops.length ? statementTops[i + 1] : bodyHeight;
                const barTop = bodyY + (end - 32) * layout.scale;
                const barBottom = bodyY + end * layout.scale;
                ctx.rect(x, barTop, barWidth, Math.max(1, barBottom - barTop));
            });
            ctx.fill();
            return;
        }
        const leftPx = leftOverhang * layout.scale;
        const bodyX = x + leftPx;
        const bodyW = Math.max(1, w - leftPx);
        const innerX = bodyX + Math.min(bodyW, statementDistance * layout.scale);
        const barWidth = Math.max(1, x + w - innerX);
        ctx.beginPath();
        ctx.rect(x, y, Math.max(1, innerX - x), h);
        if (topPx > 0) ctx.rect(innerX, y, barWidth, Math.max(1, topPx));
        ctx.rect(innerX, bodyY, barWidth, Math.max(1, statementTops[0] * layout.scale));
        statementTops.forEach((sy, i) => {
            const end = i + 1 < statementTops.length ? statementTops[i + 1] : bodyHeight;
            const barTop = bodyY + (end - 32) * layout.scale;
            const barBottom = bodyY + end * layout.scale;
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
};

// Only the viewport frame and bookmarks move independently of the block layer.
const paintOverlay = (ctx, el, layout, colors, pixelWidth, pixelHeight, dpr) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const view = el._viewBox;
    const px = (x, y) => layoutPoint(layout, x, y);
    const [vx, vy] = px(view.x, view.y);
    const viewWidth = Math.max(2, view.width * layout.scale);
    const viewHeight = Math.max(2, view.height * layout.scale);
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = colors.viewAccent;
    ctx.fillRect(vx, vy, viewWidth, viewHeight);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.viewStroke;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx + 0.5, vy + 0.5, viewWidth, viewHeight);

    // Bookmarks sit above everything else: a dot for ones pinned to a block,
    // a diamond for ones that remember a workspace viewport.
    const bookmarks = el._bookmarks || [];
    if (bookmarks.length) {
        bookmarks.forEach(({x, y, onBlock, color}) => {
            const [bx, by] = px(x, y);
            ctx.beginPath();
            if (onBlock) {
                ctx.arc(bx, by, 3.5, 0, Math.PI * 2);
            } else {
                ctx.moveTo(bx, by - 4.5);
                ctx.lineTo(bx + 4.5, by);
                ctx.lineTo(bx, by + 4.5);
                ctx.lineTo(bx - 4.5, by);
                ctx.closePath();
            }
            ctx.fillStyle = color || colors.bookmarkAccent;
            ctx.fill();
            ctx.strokeStyle = colors.surface;
            ctx.lineWidth = 1;
            ctx.stroke();
        });
    }
};

const paint = (el, workspace, layout, snapshot, colors) => {
    const canvas = el.querySelector('canvas');
    if (!canvas || !workspace || !el._viewBox || !snapshot) return;
    const pixelWidth = el._width || DEFAULT_WIDTH;
    const pixelHeight = el._height || DEFAULT_HEIGHT;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(pixelWidth * dpr) || canvas.height !== Math.round(pixelHeight * dpr)) {
        canvas.width = Math.round(pixelWidth * dpr);
        canvas.height = Math.round(pixelHeight * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = colors.surface;
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);

    // The snapshot was rendered at its own layout/size. Map it to the current
    // (eased) layout with one affine drawImage instead of re-rendering blocks.
    const base = snapshot.layout;
    if (base && snapshot.layer) {
        const rx = pixelWidth / (snapshot.pixelWidth || pixelWidth);
        const ry = pixelHeight / (snapshot.pixelHeight || pixelHeight);
        const ratio = layout.scale / base.scale;
        const kx = ratio / rx;
        const ky = ratio / ry;
        const tx = layout.offsetX + (base.box.x - layout.box.x) * layout.scale - base.offsetX * ratio;
        const ty = layout.offsetY + (base.box.y - layout.box.y) * layout.scale - base.offsetY * ratio;
        ctx.setTransform(dpr * kx, 0, 0, dpr * ky, dpr * tx, dpr * ty);
        ctx.drawImage(snapshot.layer, 0, 0, pixelWidth, pixelHeight);
    }
    paintOverlay(ctx, el, layout, colors, pixelWidth, pixelHeight, dpr);
};

const LAYOUT_EPS = 0.5;
const SCALE_EPS = 1e-5;

const sameLayout = (a, b) => !!a && !!b &&
    Math.abs(a.box.x - b.box.x) < LAYOUT_EPS &&
    Math.abs(a.box.y - b.box.y) < LAYOUT_EPS &&
    Math.abs(a.box.width - b.box.width) < LAYOUT_EPS &&
    Math.abs(a.box.height - b.box.height) < LAYOUT_EPS &&
    Math.abs(a.scale - b.scale) < SCALE_EPS;

const readColors = () => ({
    surface: cssColor('--ui-modal-background', '#ffffff'),
    neutral: cssColor('--ui-black-transparent', '#d9d9d9'),
    viewAccent: cssColor('--looks-secondary', '#4c97ff'),
    viewStroke: cssColor('--ui-black-transparent', '#575e75'),
    bookmarkAccent: cssColor('--looks-secondary', '#855cd6')
});

const colorsKey = colors => [
    colors.surface, colors.neutral, colors.viewAccent,
    colors.viewStroke, colors.bookmarkAccent
].join('|');

// Blockly.Events types that actually add/remove/move/resize workspace content.
// UI events (selection, bubble open, field focus) and drag churn are excluded:
// at tens of thousands of blocks they used to invalidate the geometry snapshot
// on every pointer move. The drop fires a MOVE event, so the final position is
// always covered.
const CONTENT_EVENTS = new Set([
    'create', 'delete', 'move', 'change',
    'var_create', 'var_delete', 'var_rename',
    'comment_create', 'comment_move', 'comment_change', 'comment_delete',
    'frame_create', 'frame_move', 'frame_change', 'frame_delete'
]);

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
    paint(el, workspace, el._layout, el._snapshot, el._colors);
    if (!done) el._layoutRaf = requestAnimationFrame(() => stepLayout(el, workspace));
};

// The minimap is a DOM island outside React. Re-read the strings on each paint
// so switching the editor language updates the handle's tooltip/aria label too.
const refreshLabels = el => {
    const handle = el.querySelector('.hm-workspace-minimap-resize');
    if (!handle) return;
    const aria = hmMessage(RESIZE_ARIA_MESSAGE);
    if (handle.getAttribute('aria-label') !== aria) handle.setAttribute('aria-label', aria);
    const title = hmMessage(RESIZE_TITLE_MESSAGE);
    if (handle.title !== title) handle.title = title;
};

const draw = (el, workspace, force) => {
    if (!workspace) return;
    // Automatic redraws are suspended while a project runs: nothing in a
    // running project can move a block, so the map stays valid. Direct user
    // interaction passes force=true and still repaints immediately.
    if (!force && isProjectRunning()) {
        el._needsRedraw = true;
        return;
    }
    el._needsRedraw = false;
    // fitBesideFlyout() reads two bounding rects, i.e. forces layout. During a
    // pan/zoom it is called once per frame for a value that cannot change;
    // check it at most every 250ms. Pans pass force=true, so do not use that
    // flag here — that would defeat the throttle on the exact path that needs it.
    const now = performance.now();
    if (!el._lastFit || now - el._lastFit > 250) {
        el._lastFit = now;
        updateFlyoutEdge(el);
        fitBesideFlyout(el);
    }
    refreshLabels(el);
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
    el._bookmarks = bookmarkPoints(workspace);
    let contentBox = workspace.getBlocksBoundingBox ? workspace.getBlocksBoundingBox() : null;
    // A bookmark can sit far outside the current content. Include it in the
    // fitted box so its marker stays inside the canvas instead of being clipped.
    el._bookmarks.forEach(({x, y}) => {
        contentBox = unionBoxes(contentBox, {x: x - 40, y: y - 40, width: 80, height: 80});
    });
    const target = (dragging && el._layout) ? el._layout : layoutFor(
        workspace,
        unionBoxes(contentBox, view),
        view, pixelWidth, pixelHeight
    );
    const colors = readColors();
    const key = colorsKey(colors);
    el._colors = colors;
    // Rebuild the O(all blocks) snapshot only when content or theme changed.
    // Pans, zooms and the 150ms mount probe only move the viewport frame, so
    // they reuse the previous snapshot's rectangles and offscreen bitmap.
    if (!el._snapshot || el._snapshot.workspace !== workspace ||
            el._geometryDirty || el._colorsKey !== key ||
            !el._snapshot.rects) {
        if (!dragging || !el._snapshot || !el._snapshot.rects) {
            const rects = blockRects(workspace);
            rects.sort((a, b) => a.z - b.z);
            el._snapshot = {
                workspace,
                rects,
                decorations: decorationRects(workspace),
                layer: null,
                layout: null,
                pixelWidth: 0,
                pixelHeight: 0
            };
            el._geometryDirty = false;
            el._colorsKey = key;
            el._staticDirty = true;
        }
    }
    const snapshot = el._snapshot;
    if (!snapshot) return;
    // Re-render the static layer only when its inputs changed. The bitmap is
    // laid out with the current layout; a later eased frame (or a resize) maps
    // it with one affine drawImage, so neither needs an O(all blocks) redraw.
    const dpr = window.devicePixelRatio || 1;
    if (el._staticDirty || !snapshot.layer || snapshot.dpr !== dpr) {
        const layer = snapshot.layer || document.createElement('canvas');
        const layout = el._layout || target;
        paintStatic(layer, colors, snapshot.decorations, snapshot.rects,
            layout, pixelWidth, pixelHeight, dpr);
        snapshot.layer = layer;
        snapshot.layout = {
            box: layout.box,
            scale: layout.scale,
            offsetX: layout.offsetX,
            offsetY: layout.offsetY
        };
        snapshot.pixelWidth = pixelWidth;
        snapshot.pixelHeight = pixelHeight;
        snapshot.dpr = dpr;
        el._staticDirty = false;
    }
    if (!el._layout) {
        el._layout = target;
        paint(el, workspace, target, snapshot, colors);
        return;
    }
    el._targetLayout = target;
    if (!sameLayout(el._layout, target)) {
        if (!el._layoutRaf) {
            el._layoutLast = performance.now();
            el._layoutRaf = requestAnimationFrame(() => stepLayout(el, workspace));
        }
    } else if (!el._layoutRaf) {
        // Nothing to ease: one direct paint moves the frame/bookmarks.
        paint(el, workspace, target, snapshot, colors);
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
    const schedule = force => {
        // Skip the rAF entirely during a run unless the caller is the user
        // (scrollbar / viewport drag / resize handle).
        if (!force && isProjectRunning()) {
            if (el._wrapped && el._wrapped.workspace === workspace) el._needsRedraw = true;
            return;
        }
        if (el._scheduled) {
            if (force) el._forceScheduled = true;
            return;
        }
        el._scheduled = true;
        el._forceScheduled = !!force;
        requestAnimationFrame(() => {
            const forced = el._forceScheduled;
            el._scheduled = false;
            el._forceScheduled = false;
            if (el.isConnected && el._wrapped && el._wrapped.workspace === workspace) {
                draw(el, workspace, forced);
            }
        });
    };
    el._schedule = schedule;
    const originalScroll = workspace.scroll;
    const originalSetScale = workspace.setScale;
    const originalSetMetrics = workspace.setMetrics;
    workspace.scroll = function (...args) {
        const result = originalScroll.apply(this, args);
        schedule(true);
        return result;
    };
    workspace.setScale = function (...args) {
        const result = originalSetScale.apply(this, args);
        schedule(true);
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
            // The viewport frame must follow pans even mid-run; these are
            // user-driven calls, not per-frame VM churn.
            schedule(true);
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
            schedule(true);
            return result;
        };
    }
    const onChange = event => {
        if (!event || typeof event.type !== 'string') return;
        // Only content events invalidate the O(all blocks) snapshot. UI events
        // (selection, bubble open, etc.) and per-frame drag churn must not.
        // The drop itself fires a MOVE event, so the final position is covered.
        if (CONTENT_EVENTS.has(event.type)) {
            el._geometryDirty = true;
        }
        schedule();
    };
    workspace.addChangeListener(onChange);
    let observer = null;
    if (typeof ResizeObserver === 'function' && workspace.getInjectionDiv) {
        observer = new ResizeObserver(schedule);
        // ResizeObserver also fires on per-frame DOM churn in some editors;
        // schedule() drops those while a project runs.
        observer.observe(workspace.getInjectionDiv());
    }
    el._wrapped = {
        workspace, scroll: originalScroll, setScale: originalSetScale,
        setMetrics: originalSetMetrics, scrollbar, scrollbarSet: originalScrollbarSet,
        dragSurface, translateSurface: originalTranslateSurface,
        onChange, observer
    };
    schedule(true); // first paint must happen even if the project is already running
};

let mounted = null;

const watchFlyout = (el, workspace) => {
    const flyout = document.querySelector('.blocklyFlyout');
    if (!flyout) return;
    const previous = el._flyoutWatch;
    if (previous && previous.flyout === flyout) return;
    if (previous) {
        previous.mo.disconnect();
        if (previous.ro) previous.ro.disconnect();
        if (previous.raf) cancelAnimationFrame(previous.raf);
    }
    const refresh = () => {
        if (!el.isConnected) return;
        updateFlyoutEdge(el);
        fitBesideFlyout(el);
        draw(el, workspace, true);
    };
    // hide-flyout collapses the palette with `margin-left`, not by changing its
    // border-box size, so a ResizeObserver alone never sees it. Watch the class
    // toggle and follow the margin transition for as long as it runs.
    //
    // Palette/stage divider drags rewrite flyout.style on every frame. Two
    // things made that pathological on a large project (trace: 20 x ~195ms of
    // UpdateLayoutTree): observing `style` here, and reading the duration with
    // getComputedStyle() from inside the observer microtask, where everything
    // the drag just invalidated still has to be recalculated synchronously.
    // hide-flyout already writes the duration inline before toggling the class,
    // so only class changes need following and the inline value is enough.
    let raf = 0;
    let followFrame = 0;
    const followTransition = () => {
        if (raf) cancelAnimationFrame(raf);
        const seconds = parseFloat(flyout.style.transitionDuration);
        const duration = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 450;
        const started = performance.now();
        const step = now => {
            refresh();
            if (now - started < duration + 50) raf = requestAnimationFrame(step);
            else raf = 0;
            if (el._flyoutWatch) el._flyoutWatch.raf = raf;
        };
        raf = requestAnimationFrame(step);
    };
    const mo = new MutationObserver(mutations => {
        for (const mutation of mutations) {
            if (mutation.attributeName === 'class') {
                if (followFrame) cancelAnimationFrame(followFrame);
                followFrame = requestAnimationFrame(() => {
                    followFrame = 0;
                    if (el._flyoutWatch) el._flyoutWatch.followFrame = 0;
                    followTransition();
                });
                if (el._flyoutWatch) el._flyoutWatch.followFrame = followFrame;
                break;
            }
        }
    });
    const observeAttributes = node => mo.observe(node, {attributes: true, attributeFilter: ['class']});
    observeAttributes(flyout);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(refresh) : null;
    if (ro) ro.observe(flyout);
    const scrollbar = document.querySelector('.blocklyFlyoutScrollbar');
    if (scrollbar) {
        observeAttributes(scrollbar);
        if (ro) ro.observe(scrollbar);
    }
    el._flyoutWatch = {flyout, mo, ro, raf, followFrame};
};

const unmount = () => {
    if (!mounted) return;
    if (mounted._flyoutWatch) {
        const watch = mounted._flyoutWatch;
        watch.mo.disconnect();
        if (watch.ro) watch.ro.disconnect();
        if (watch.raf) cancelAnimationFrame(watch.raf);
        if (watch.followFrame) cancelAnimationFrame(watch.followFrame);
        mounted._flyoutWatch = null;
    }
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
        watchFlyout(mounted, workspace);
        // Bookmarks live in a comment, outside Blockly's event stream. Detect edits
        // (colour/name) here so a colour change shows up on the map.
        const signature = bookmarkSignature();
        if (mounted._bookmarkSignature === undefined) {
            mounted._bookmarkSignature = signature;
        } else if (signature !== mounted._bookmarkSignature) {
            mounted._bookmarkSignature = signature;
            mounted._needsRedraw = true;
        }
        // The 150ms probe is only here to notice a workspace swap (handled by
        // refresh()) and to repaint after a run ends. A plain mount() call must
        // not force an O(all blocks) redraw on a large workspace.
        if (mounted._needsRedraw && !isProjectRunning()) draw(mounted, workspace);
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
    resizeHandle.setAttribute('aria-label', hmMessage(RESIZE_ARIA_MESSAGE));
    resizeHandle.title = hmMessage(RESIZE_TITLE_MESSAGE);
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
        const rect = canvas.getBoundingClientRect();
        const hoverX = event.clientX - rect.left;
        const hoverY = event.clientY - rect.top;
        const near = (el._bookmarks || []).find(bookmark => {
            const [mx, my] = layoutPoint(el._layout, bookmark.x, bookmark.y);
            return Math.abs(mx - hoverX) <= 6 && Math.abs(my - hoverY) <= 6;
        });
        canvas.title = near ? near.label : '';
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
        // so a resize only ever scales it uniformly. The grip sits on the
        // diagonal opposite the pinned corner, so which direction means
        // "shrink" depends on both the corner and the editor's direction.
        const corner = getCorner();
        const pinnedRight = pinnedEnd(corner);
        const atTop = pinnedTop(corner);
        const aspect = start.width / start.height;
        const minWidth = Math.max(MIN_WIDTH, MIN_HEIGHT * aspect);
        const maxWidth = Math.min(MAX_WIDTH, MAX_HEIGHT * aspect, maxWidthBesideFlyout(el));
        resizeHandle.setPointerCapture(event.pointerId);
        // Pick one axis and stick to it. Deciding from scratch every frame made
        // the size jump whenever dx/dy crossed over: the chosen axis flipped
        // back and forth under a pixel of jitter. 1.6x hysteresis only switches
        // when the other axis is clearly dominant.
        let axis = null;
        const onMove = ev => {
            const dx = ev.clientX - start.x;
            const dy = ev.clientY - start.y;
            // inwardX/Y are positive when the grip moves towards the pinned
            // corner. Both are expressed as a width because the ratio is locked.
            // Physical sides: the grip moves toward the pinned edge.
            const inwardX = pinnedRight ? dx : -dx;
            const inwardY = (atTop ? -dy : dy) * aspect;
            if (!axis) {
                if (Math.abs(inwardX) < 2 && Math.abs(inwardY) < 2) return;
                axis = Math.abs(inwardX) >= Math.abs(inwardY) ? 'x' : 'y';
            } else if (Math.abs(inwardY) > Math.abs(inwardX) * 1.6) {
                axis = 'y';
            } else if (Math.abs(inwardX) > Math.abs(inwardY) * 1.6) {
                axis = 'x';
            }
            const wanted = start.width - (axis === 'x' ? inwardX : inwardY);
            el._width = Math.max(minWidth, Math.min(maxWidth, wanted));
            el._height = el._width / aspect;
            canvas.style.width = `${el._width}px`;
            canvas.style.height = `${el._height}px`;
            draw(el, workspace, true);
        };
        const onUp = ev => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
            // Re-render once at the final pixel size so the stretched bitmap
            // from the drag is replaced by a crisp one.
            el._staticDirty = true;
            draw(el, workspace, true);
            if (resizeHandle.hasPointerCapture && resizeHandle.hasPointerCapture(ev.pointerId)) {
                resizeHandle.releasePointerCapture(ev.pointerId);
            }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
    });
    host.appendChild(el);
    applyCorner(el);
    mounted = el;
    watchFlyout(el, workspace);
    wrapWorkspace(el, workspace);
};

let scheduled = false;
let initialized = false;

const initWorkspaceMinimap = () => {
    if (typeof document === 'undefined' || initialized) return;
    initialized = true;
    const tryMount = () => {
        // This observer watches the whole document; a running project fires it
        // constantly. Nothing it detects can be acted on until the run ends.
        if (scheduled || isProjectRunning()) return;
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
        } else if (key === SETTING_WORKSPACE_MINIMAP_CORNER && mounted) {
            applyCorner(mounted);
            const workspace = getWorkspace();
            if (workspace) draw(mounted, workspace, true);
        }
    });
};

export {initWorkspaceMinimap};
