/**
 * Shared implementation of "restore a monitor to its default style".
 *
 * Used by both the monitor's own right-click menu (containers/monitor.jsx) and
 * the Blockly context menu on variable/list blocks in the workspace flyout
 * (lib/monitor-style.js installMonitorStyleMenu, called from containers/blocks.jsx).
 *
 * "Style" here means the monitor's default position and size (as clarified by
 * the user), not its readout mode or slider range. Value, mode, visibility and
 * slider settings are deliberately left alone.
 */

import {hmMessage} from './hm-message.js';
import {clearMonitorSavedPosition} from '../reducers/monitor-layout.js';

const RESTORE_MONITOR_EVENT = 'hm-monitor-restore-default';

const RESET_MONITOR_STYLE_MESSAGE = {
    id: 'hm.monitor.contextMenu.resetStyle',
    defaultMessage: 'Restore monitor to default style',
    description: 'Menu item that resets a monitor to its default position and size'
};

const BRING_TO_FRONT_MESSAGE = {
    id: 'hm.monitor.contextMenu.bringToFront',
    defaultMessage: 'Bring to front',
    description: 'Menu item that puts a monitor above all other monitors'
};

const SEND_TO_BACK_MESSAGE = {
    id: 'hm.monitor.contextMenu.sendToBack',
    defaultMessage: 'Send to back',
    description: 'Menu item that puts a monitor below all other monitors'
};

const monitorState = vm => (
    vm && vm.runtime && vm.runtime._monitorState
);

const hasMonitor = (vm, id) => {
    const state = monitorState(vm);
    return !!(id && state && typeof state.has === 'function' && state.has(id));
};

/**
 * Restore a monitor's default position and size.
 * - VM x/y = null means "auto-place it on next load"; width/height = 0 means
 *   "use the monitor's built-in size" (100x200 for lists).
 * - The GUI's saved (user-chosen) position is cleared so the auto-placement
 *   is not undone on the next project load.
 * - The mounted Monitor container listens for RESTORE_MONITOR_EVENT, measures
 *   the monitor again after its size changes and re-runs getInitialPosition.
 * @param {VirtualMachine} vm the scratch-vm instance
 * @param {string} id the monitor/variable id
 */
const resetMonitorStyle = (vm, id) => {
    if (!hasMonitor(vm, id)) return;
    // MonitorRecord.merge ignores null deltas, so clear the position fields on
    // the record itself. Null is exactly the VM's "auto-place on next load".
    const monitorRecords = monitorState(vm);
    const record = typeof monitorRecords.get === 'function' ? monitorRecords.get(id) : null;
    if (record) {
        record.x = null;
        record.y = null;
        monitorRecords.dirty = true;
    }
    vm.runtime.requestUpdateMonitor({
        id,
        width: 0,
        height: 0
    });

    const store = typeof window === 'undefined' ? null : window.ReduxStore;
    const state = store && typeof store.getState === 'function' ? store.getState() : null;
    const layout = state && state.scratchGui && state.scratchGui.monitorLayout;
    if (store && layout && Object.prototype.hasOwnProperty.call(layout.savedMonitorPositions, id)) {
        store.dispatch(clearMonitorSavedPosition(id));
    }

    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(RESTORE_MONITOR_EVENT, {detail: {id}}));
    }
};

// Matches $z-index-monitor in src/css/z-index.css. Monitors are absolutely
// positioned siblings inside .monitor-overlay and all share this z-index, so
// stacking order is normally just DOM order. Inline z-index overrides let the
// front/back menu items pick an explicit position without touching React's
// render order.
const MONITOR_Z_BASE = 48;

/**
 * Put a monitor at the top or bottom of the monitor stacking order.
 * Reassigns a compact, contiguous band of z-indexes to every visible monitor
 * (base, base+1, ...) with the chosen one moved to the front/back. Using a
 * compact band instead of max+1/min-1 keeps repeated clicks from walking the
 * z-index up past the drag/context-menu layers.
 * @param {VirtualMachine} vm the scratch-vm instance
 * @param {string} id the monitor/variable id
 * @param {boolean} toFront true for "bring to front", false for "send to back"
 */
const setMonitorZOrder = (vm, id, toFront) => {
    if (!hasMonitor(vm, id) || typeof document === 'undefined') return;
    const overlay = document.querySelector('.monitor-overlay');
    if (!overlay) return;
    // ContextMenuTrigger wraps each monitor in a div, so the data-id/data-opcode
    // pair sits on a descendant, not a direct child. Both attributes together
    // identify the monitor container uniquely.
    const targets = Array.prototype.slice.call(overlay.querySelectorAll('[data-id][data-opcode]'));
    if (!targets.length) return;

    const effectiveZ = el => {
        const inline = parseInt(el.style.zIndex, 10);
        return isNaN(inline) ? MONITOR_Z_BASE : inline;
    };
    const ordered = targets.slice().sort((a, b) => effectiveZ(a) - effectiveZ(b));
    const target = ordered.filter(el => el.getAttribute('data-id') === id)[0];
    if (!target) return;

    ordered.splice(ordered.indexOf(target), 1);
    if (toFront) ordered.push(target);
    else ordered.unshift(target);
    ordered.forEach((el, i) => {
        el.style.zIndex = String(MONITOR_Z_BASE + i);
    });
};

/**
 * The variable/list reporter blocks in the flyout carry the variable ID as
 * their block ID, but reading it through `getVars()` also works for copies of
 * those blocks that were dragged into the workspace.
 * @param {?Blockly.BlockSvg} block right-clicked block
 * @returns {?string} monitor id, or null when this is not a monitor block
 */
const monitorIdFromBlock = block => {
    if (!block || (block.type !== 'data_variable' && block.type !== 'data_listcontents')) return null;
    if (typeof block.getVars !== 'function') return null;
    const vars = block.getVars();
    return vars && vars.length ? vars[0] : null;
};

let pendingBlock = null;

/**
 * Add the reset entry to the native context menu of variable/list reporter
 * blocks, including the ones in the tool palette's flyout. scratch-blocks
 * assembles those menus in the block's own `customContextMenu` mixin and there
 * is no registry to hook, so the shared `ContextMenu.show` exit is wrapped,
 * with `showContextMenu_` recording which block opened it.
 *
 * @param {object} ScratchBlocks the loaded scratch-blocks namespace
 * @param {VirtualMachine} vm the scratch-vm instance
 */
const installMonitorStyleMenu = (ScratchBlocks, vm) => {
    const contextMenu = ScratchBlocks && ScratchBlocks.ContextMenu;
    const blockPrototype = ScratchBlocks && ScratchBlocks.BlockSvg && ScratchBlocks.BlockSvg.prototype;
    if (!contextMenu || typeof contextMenu.show !== 'function' ||
        !blockPrototype || typeof blockPrototype.showContextMenu_ !== 'function' ||
        contextMenu.hmMonitorStyleOption) return;

    const originalShowContextMenu = blockPrototype.showContextMenu_;
    blockPrototype.showContextMenu_ = function (...args) {
        pendingBlock = this;
        try {
            return originalShowContextMenu.apply(this, args);
        } finally {
            pendingBlock = null;
        }
    };

    const originalShow = contextMenu.show;
    contextMenu.show = function (...args) {
        const block = pendingBlock;
        const options = args[1];
        const id = monitorIdFromBlock(block);
        if (Array.isArray(options) && id && hasMonitor(vm, id) &&
            !options.some(option => option && option.hmMonitorStyleOption)) {
            options.push({
                text: hmMessage(RESET_MONITOR_STYLE_MESSAGE),
                enabled: true,
                separator: true,
                callback: () => resetMonitorStyle(vm, id),
                hmMonitorStyleOption: true
            });
            options.push({
                text: hmMessage(BRING_TO_FRONT_MESSAGE),
                enabled: true,
                callback: () => setMonitorZOrder(vm, id, true),
                hmMonitorStyleOption: true
            });
            options.push({
                text: hmMessage(SEND_TO_BACK_MESSAGE),
                enabled: true,
                callback: () => setMonitorZOrder(vm, id, false),
                hmMonitorStyleOption: true
            });
        }
        return originalShow.apply(this, args);
    };
    contextMenu.hmMonitorStyleOption = true;
};

export {
    RESET_MONITOR_STYLE_MESSAGE,
    BRING_TO_FRONT_MESSAGE,
    SEND_TO_BACK_MESSAGE,
    RESTORE_MONITOR_EVENT,
    hasMonitor,
    resetMonitorStyle,
    setMonitorZOrder,
    installMonitorStyleMenu
};
