import bindAll from 'lodash.bindall';
import debounce from 'lodash.debounce';
import defaultsDeep from 'lodash.defaultsdeep';
import makeToolboxXML from '../lib/make-toolbox-xml';
import PropTypes from 'prop-types';
import React from 'react';
import {intlShape, injectIntl, defineMessages} from 'react-intl';
import VMScratchBlocks from '../lib/blocks';
import VM from 'scratch-vm';

import log from '../lib/log.js';
import Prompt from './prompt.jsx';
import BlocksComponent from '../components/blocks/blocks.jsx';
import ExtensionLibrary from './extension-library.jsx';
import extensionData from '../lib/libraries/extensions/index.jsx';
import CustomProcedures from './custom-procedures.jsx';
import errorBoundaryHOC from '../lib/error-boundary-hoc.jsx';
import {BLOCKS_DEFAULT_SCALE, STAGE_DISPLAY_SIZES} from '../lib/layout-constants';
import DropAreaHOC from '../lib/drop-area-hoc.jsx';
import DragConstants from '../lib/drag-constants';
import defineDynamicBlock from '../lib/define-dynamic-block';
import {Theme} from '../lib/themes';
import {createVmMessages} from '../lib/tw-translations/index.js';
import {injectExtensionBlockTheme, injectExtensionCategoryTheme} from '../lib/themes/blockHelpers';

import {connect} from 'react-redux';
import {updateToolbox} from '../reducers/toolbox';
import {activateColorPicker} from '../reducers/color-picker';
import {
    closeExtensionLibrary,
    openSoundRecorder,
    openConnectionModal,
    openCustomExtensionModal
} from '../reducers/modals';
import {activateCustomProcedures, deactivateCustomProcedures} from '../reducers/custom-procedures';
import {setConnectionModalExtensionId} from '../reducers/connection-modal';
import {updateMetrics} from '../reducers/workspace-metrics';
import {isTimeTravel2020} from '../reducers/time-travel';

import {
    activateTab,
    SOUNDS_TAB_INDEX
} from '../reducers/editor-tab';
import AddonHooks from '../addons/hooks.js';
import LoadScratchBlocksHOC from '../lib/tw-load-scratch-blocks-hoc.jsx';
import {findTopBlock} from '../lib/backpack/code-payload.js';
import {insertBackpackBlocks} from '../lib/backpack/insert-blocks.js';
import {makeBackpackMenuOption} from '../lib/backpack/add-selection.js';
import {initFrameBackpack, shiftFramesXml} from '../lib/frame-backpack/index.js';
import {installMonitorStyleMenu} from '../lib/monitor-style.js';
import {gentlyRequestPersistentStorage} from '../lib/tw-persistent-storage.js';
import {onPaletteResizeChange} from '../lib/resize-palette/index.js';
import {
    getSetting,
    onSettingsChange,
    SETTING_FAST_PROJECT_LOADING,
    SETTING_VIEWPORT_CULLING,
    SETTING_BOX_SELECT,
    SETTING_DROPDOWN_HIDE_ANIMATION,
    SETTING_ALLOW_FRAMES
} from '../lib/hypermimic-settings.js';

// TW: Strings we add to scratch-blocks are localized here
const messages = defineMessages({
    PROCEDURES_RETURN: {
        defaultMessage: 'return {v}',
        // eslint-disable-next-line max-len
        description: 'The name of the "return" block from the Custom Reporters extension. {v} is replaced with a slot to insert a value.',
        id: 'tw.blocks.PROCEDURES_RETURN'
    },
    PROCEDURES_TO_REPORTER: {
        defaultMessage: 'Change To Reporter',
        // eslint-disable-next-line max-len
        description: 'Context menu item to change a command-shaped custom block into a reporter. Part of the Custom Reporters extension.',
        id: 'tw.blocks.PROCEDURES_TO_REPORTER'
    },
    PROCEDURES_TO_STATEMENT: {
        defaultMessage: 'Change To Statement',
        // eslint-disable-next-line max-len
        description: 'Context menu item to change a reporter-shaped custom block into a statement/command. Part of the Custom Reporters extension.',
        id: 'tw.blocks.PROCEDURES_TO_STATEMENT'
    },
    PROCEDURES_DOCS: {
        defaultMessage: 'How to use return',
        // eslint-disable-next-line max-len
        description: 'Button in extension list to learn how to use the "return" block from the Custom Reporters extension.',
        id: 'tw.blocks.PROCEDURES_DOCS'
    }
});

const addFunctionListener = (object, property, callback) => {
    const oldFn = object[property];
    object[property] = function (...args) {
        const result = oldFn.apply(this, args);
        callback.apply(this, result);
        return result;
    };
};

// reboot: hideChaff() always animates the drop-down closed (0.25s fly-back). Keep that as the
// default, but let the workspace setting switch it back to an instant hide. Wrap hide() once on
// the shared DropDownDiv singleton; the setting is read at call time so toggling takes effect
// immediately, with no workspace rebuild.
const installDropdownHideAnimation = ScratchBlocks => {
    const div = ScratchBlocks.DropDownDiv;
    if (!div || div._hmHideAnimationInstalled) return;
    const originalHide = div.hide;
    div.hide = function () {
        if (!getSetting(SETTING_DROPDOWN_HIDE_ANIMATION)) {
            div.hideWithoutAnimation();
            return;
        }
        return originalHide.apply(this, arguments);
    };
    div._hmHideAnimationInstalled = true;
};

const DroppableBlocks = DropAreaHOC([
    DragConstants.BACKPACK_CODE
])(BlocksComponent);

// Fast workspace fill (HyperMimic "Optimize project loading"): the VM emits the
// list of top-level scripts without serializing them. The GUI then builds one
// script (or 120-link piece of a huge script) per frame and shows placeholders
// where the rest will land.
const FAST_FILL_SINGLE_SCRIPT_LIMIT = 600;
const FAST_FILL_PIECE_LINKS = 200;
const FAST_FILL_PIECES_PER_FRAME = 3;
const FAST_FILL_FRAME_BUDGET_MS = 9;
const FAST_FILL_SKELETON_NS = 'http://www.w3.org/2000/svg';

const fastFillCountBlocks = (blocks, rootId) => {
    const all = blocks && blocks._blocks;
    if (!all || !all[rootId]) return 0;
    let count = 0;
    const seen = new Set();
    const stack = [rootId];
    while (stack.length > 0) {
        const id = stack.pop();
        if (!id || seen.has(id) || !all[id]) continue;
        seen.add(id);
        count++;
        const block = all[id];
        if (block.next) stack.push(block.next);
        for (const input of Object.values(block.inputs || {})) {
            if (input.block) stack.push(input.block);
            if (input.shadow && input.shadow !== input.block) stack.push(input.shadow);
        }
    }
    return count;
};

const fastFillCategoryColor = opcode => {
    const prefix = String(opcode || '').split('_')[0];
    switch (prefix) {
    case 'looks': return '--looks-secondary';
    case 'sound': return '--sound-primary';
    case 'control': return '--control-primary';
    case 'event': return '--red-primary';
    case 'sensing': return '--extensions-primary';
    case 'operator': return '--extensions-tertiary';
    case 'pen': return '--pen-primary';
    case 'data': return '--data-primary';
    case 'procedures': return '--control-primary';
    default: return '--motion-primary';
    }
};

class FastFillSkeleton {
    constructor (workspace) {
        this.workspace = workspace;
        this.boxes = new Map();
        this.elements = new Map();
        this.layer = null;
    }

    show (boxes) {
        this.boxes.clear();
        for (const box of boxes) this.boxes.set(box.id, box);
        this.sync();
    }

    remove (id) {
        this.boxes.delete(id);
        const element = this.elements.get(id);
        if (element) {
            element.parentNode && element.parentNode.removeChild(element);
            this.elements.delete(id);
        }
        if (this.boxes.size === 0) this.clear();
    }

    clear () {
        this.boxes.clear();
        this.elements.clear();
        if (this.layer && this.layer.parentNode) this.layer.parentNode.removeChild(this.layer);
        this.layer = null;
    }

    ensureLayer () {
        const canvas = this.workspace && typeof this.workspace.getCanvas === 'function' ?
            this.workspace.getCanvas() : null;
        if (!canvas) return null;
        if (this.layer && this.layer.parentNode === canvas) return this.layer;
        this.layer = document.createElementNS(FAST_FILL_SKELETON_NS, 'g');
        this.layer.setAttribute('pointer-events', 'none');
        this.layer.setAttribute('aria-hidden', 'true');
        canvas.insertBefore(this.layer, canvas.firstChild);
        return this.layer;
    }

    sync () {
        const layer = this.ensureLayer();
        if (!layer) return;
        const still = typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        for (const [id, box] of this.boxes) {
            let element = this.elements.get(id);
            if (!element) {
                element = document.createElementNS(FAST_FILL_SKELETON_NS, 'g');
                const rect = document.createElementNS(FAST_FILL_SKELETON_NS, 'rect');
                rect.setAttribute('rx', '8');
                rect.setAttribute('ry', '8');
                rect.setAttribute('opacity', '0.16');
                rect.style.fill = `var(${box.color})`;
                if (!still) {
                    const animate = document.createElementNS(FAST_FILL_SKELETON_NS, 'animate');
                    animate.setAttribute('attributeName', 'opacity');
                    animate.setAttribute('values', '0.10;0.22;0.10');
                    animate.setAttribute('dur', '1.8s');
                    animate.setAttribute('repeatCount', 'indefinite');
                    rect.appendChild(animate);
                }
                element.appendChild(rect);
                layer.appendChild(element);
                this.elements.set(id, element);
            }
            element.setAttribute('transform', `translate(${box.x}, ${box.y})`);
            const rect = element.firstChild;
            rect.setAttribute('width', String(box.w));
            rect.setAttribute('height', String(box.h));
        }
        for (const [id, element] of this.elements) {
            if (!this.boxes.has(id)) {
                element.parentNode && element.parentNode.removeChild(element);
                this.elements.delete(id);
            }
        }
    }
}

class Blocks extends React.Component {
    constructor (props) {
        super(props);
        this.ScratchBlocks = VMScratchBlocks(props.vm, false);

        window.ScratchBlocks = this.ScratchBlocks;
        installDropdownHideAnimation(this.ScratchBlocks);
        AddonHooks.blockly = this.ScratchBlocks;
        AddonHooks.blocklyCallbacks.forEach(i => i());
        AddonHooks.blocklyCallbacks.length = [];
        // "Add Frame to Backpack" in the frame's own context menu, and copying one onto a sprite
        // tile by dragging it there (lib/frame-backpack). The insert helper is handed over rather
        // than imported by that module, which would close a cycle.
        initFrameBackpack(this.ScratchBlocks, props.vm, insertBackpackBlocks);
        // "Restore monitor to default style" on variable/list reporter blocks,
        // including the copies that live in the tool palette's flyout.
        installMonitorStyleMenu(this.ScratchBlocks, props.vm);

        bindAll(this, [
            '_cancelFastFill',
            'attachVM',
            'captureFrames',
            'detachVM',
            'getToolboxXML',
            'handleCategorySelected',
            'handleConnectionModalStart',
            'handleDrop',
            'handleStatusButtonUpdate',
            'handleOpenSoundRecorder',
            'handlePromptStart',
            'handlePromptCallback',
            'handlePromptClose',
            'handleCustomProceduresClose',
            'onScriptGlowOn',
            'onScriptGlowOff',
            'onBlockGlowOn',
            'onBlockGlowOff',
            'handleMonitorsUpdate',
            'handleExtensionAdded',
            'handleBlocksInfoUpdate',
            'onTargetsUpdate',
            'onVisualReport',
            'onWorkspaceUpdate',
            'onWorkspaceMetricsChange',
            'setBlocks',
            'setLocale',
            'handleEnableProcedureReturns'
        ]);
        this.ScratchBlocks.prompt = this.handlePromptStart;
        this.ScratchBlocks.statusButtonCallback = this.handleConnectionModalStart;
        this.ScratchBlocks.recordSoundCallback = this.handleOpenSoundRecorder;

        this.state = {
            prompt: null
        };
        // Incremented on every prompt open and used as the <Prompt> key. A fresh key forces React
        // to mount a new Prompt (and reset its transient state -- cloudSelected, globalSelected,
        // inputValue). With "turn modals into windows" on, the floating window does not block the
        // workspace, so a second prompt can be opened while the first is still mounted (e.g. still
        // playing its exit animation). Without a key React reuses the same instance and the first
        // prompt's cloud selection leaks into the next one as a stale cloud-variable hint.
        this._promptKey = 0;
        this.onTargetsUpdate = debounce(this.onTargetsUpdate, 100);
        // Throttle for the palette's x/y shadow blocks. See onTargetsUpdate for why.
        this._flyoutXYLastWrite = 0;
        this.toolboxUpdateQueue = [];
        // Set while the block palette width divider is being dragged (see resize-palette).
        this._paletteResizing = false;
        // Set while a pointer is down inside the workspace (canvas pan / block drag).
        this._workspaceDragging = false;
        this._dragPointerId = null;
        this._unsubscribeWorkspaceDrag = null;
        this._unsubscribeSettings = null;
        this._fastFill = null;
        this._metricsTimeout = null;
        this._unsubscribePaletteResize = null;
    }
    componentDidMount () {
        this.ScratchBlocks = VMScratchBlocks(this.props.vm, this.props.useCatBlocks);
        this.ScratchBlocks.prompt = this.handlePromptStart;
        this.ScratchBlocks.statusButtonCallback = this.handleConnectionModalStart;
        this.ScratchBlocks.recordSoundCallback = this.handleOpenSoundRecorder;

        this.ScratchBlocks.FieldColourSlider.activateEyedropper_ = this.props.onActivateColorPicker;
        this.ScratchBlocks.Procedures.externalProcedureDefCallback = this.props.onActivateCustomProcedures;
        this.ScratchBlocks.ScratchMsgs.setLocale(this.props.locale);

        // Native box-selection context menu: scratch-blocks calls
        // boxSelectionExtraOptions for a right-click on a box-selected block
        // (core/block_svg.js showContextMenu_).
        this.ScratchBlocks.boxSelectionExtraOptions = (options, selection, block) => {
            options.push(makeBackpackMenuOption(this.props.vm, this.props.locale, block));
        };

        const Msg = this.ScratchBlocks.Msg;
        Msg.PROCEDURES_RETURN = this.props.intl.formatMessage(messages.PROCEDURES_RETURN, {
            v: '%1'
        });
        Msg.PROCEDURES_TO_REPORTER = this.props.intl.formatMessage(messages.PROCEDURES_TO_REPORTER);
        Msg.PROCEDURES_TO_STATEMENT = this.props.intl.formatMessage(messages.PROCEDURES_TO_STATEMENT);
        Msg.PROCEDURES_DOCS = this.props.intl.formatMessage(messages.PROCEDURES_DOCS);

        const workspaceConfig = defaultsDeep({},
            this.props.options,
            {
                rtl: this.props.isRtl,
                toolbox: this.props.toolboxXML,
                // Must be known before the first project loads, otherwise the
                // initial stacks are never eligible for unloading.
                viewportCulling: getSetting(SETTING_VIEWPORT_CULLING),
                colours: this.props.theme.getBlockColors(),
                grid: {
                    colour: this.props.theme.getBlockColors().gridColor
                }
            },
            Blocks.defaultOptions
        );
        // Ctrl + drag rubber-band selection. Assigned after defaultsDeep because
        // Blocks.defaultOptions already carries `boxSelect`, and defaultsDeep fills keys in
        // rather than overwriting them -- a value put in the source above would be ignored.
        // The value is re-read from workspace.options.hasBoxSelect at gesture time, so the
        // setting also takes effect without rebuilding the workspace.
        workspaceConfig.boxSelect = getSetting(SETTING_BOX_SELECT);
        // Same treatment for the frames toggle: scratch-blocks reads `options.frames` when it builds
        // each context menu, so assigning it lets the setting apply to an already-built workspace.
        workspaceConfig.frames = getSetting(SETTING_ALLOW_FRAMES);
        this.workspace = this.ScratchBlocks.inject(this.blocks, workspaceConfig);
        AddonHooks.blocklyWorkspace = this.workspace;
        if (typeof this.props.vm.setBatchWorkspaceUpdate === 'function') {
            this.props.vm.setBatchWorkspaceUpdate(getSetting(SETTING_FAST_PROJECT_LOADING));
        }

        // Register buttons under new callback keys for creating variables,
        // lists, and procedures from extensions.

        const toolboxWorkspace = this.workspace.getFlyout().getWorkspace();

        const varListButtonCallback = type =>
            (() => this.ScratchBlocks.Variables.createVariable(this.workspace, null, type));
        const procButtonCallback = () => {
            this.ScratchBlocks.Procedures.createProcedureDefCallback_(this.workspace);
        };

        toolboxWorkspace.registerButtonCallback('MAKE_A_VARIABLE', varListButtonCallback(''));
        toolboxWorkspace.registerButtonCallback('MAKE_A_LIST', varListButtonCallback('list'));
        toolboxWorkspace.registerButtonCallback('MAKE_A_PROCEDURE', procButtonCallback);
        toolboxWorkspace.registerButtonCallback('EXTENSION_CALLBACK', block => {
            this.props.vm.handleExtensionButtonPress(block.callbackData_);
        });
        toolboxWorkspace.registerButtonCallback('OPEN_EXTENSION_DOCS', block => {
            const docsURI = block.callbackData_;
            const url = new URL(docsURI);
            if (url.protocol === 'http:' || url.protocol === 'https:') {
                window.open(docsURI, '_blank');
            }
        });
        toolboxWorkspace.registerButtonCallback('OPEN_RETURN_DOCS', () => {
            window.open('https://hypermimic.netlify.app/docs/return', '_blank');
        });

        // Store the xml of the toolbox that is actually rendered.
        // This is used in componentDidUpdate instead of prevProps, because
        // the xml can change while e.g. on the costumes tab.
        this._renderedToolboxXML = this.props.toolboxXML;

        // we actually never want the workspace to enable "refresh toolbox" - this basically re-renders the
        // entire toolbox every time we reset the workspace.  We call updateToolbox as a part of
        // componentDidUpdate so the toolbox will still correctly be updated
        this.setToolboxRefreshEnabled = this.workspace.setToolboxRefreshEnabled.bind(this.workspace);
        this.workspace.setToolboxRefreshEnabled = () => {
            this.setToolboxRefreshEnabled(false);
        };

        // @todo change this when blockly supports UI events
        addFunctionListener(this.workspace, 'translate', this.onWorkspaceMetricsChange);
        addFunctionListener(this.workspace, 'zoom', this.onWorkspaceMetricsChange);

        // Dragging the block palette width runs WorkspaceSvg.resize() every frame, which lands
        // in translate() twice per frame. Each translate dispatched updateMetrics, and both
        // TargetPane and every StageSelector subscribe to state.scratchGui.workspaceMetrics --
        // so an unguarded drag re-rendered the entire sprite list twice per frame. Stay quiet
        // for the duration of the drag and flush the final metrics once it ends (the drag's own
        // commit has already finished by then, so the values are final).
        this._unsubscribePaletteResize = onPaletteResizeChange(isResizing => {
            this._paletteResizing = isResizing;
            if (!isResizing) this.onWorkspaceMetricsChange();
        });

        // Track pointer drags inside the workspace so updateWorkspaceMetrics_ can stay quiet while
        // the canvas is being panned (see onWorkspaceMetricsChange for the measurements).
        const injectionDiv = this.workspace.getInjectionDiv();
        const handlePointerDown = e => {
            if (e.button !== 0 && e.button !== 1) return;
            if (this._dragPointerId !== null) return;
            this._dragPointerId = e.pointerId;
            this._workspaceDragging = true;
        };
        const endPointerDrag = e => {
            if (this._dragPointerId === null) return;
            if (e && e.pointerId !== undefined && e.pointerId !== this._dragPointerId) return;
            this._dragPointerId = null;
            if (!this._workspaceDragging) return;
            this._workspaceDragging = false;
            this.updateWorkspaceMetrics_(true);
        };
        const handleWindowBlur = () => endPointerDrag(null);
        injectionDiv.addEventListener('pointerdown', handlePointerDown, true);
        window.addEventListener('pointerup', endPointerDrag, true);
        window.addEventListener('pointercancel', endPointerDrag, true);
        window.addEventListener('blur', handleWindowBlur);
        this._unsubscribeWorkspaceDrag = () => {
            injectionDiv.removeEventListener('pointerdown', handlePointerDown, true);
            window.removeEventListener('pointerup', endPointerDrag, true);
            window.removeEventListener('pointercancel', endPointerDrag, true);
            window.removeEventListener('blur', handleWindowBlur);
        };

        // Box select is re-read from workspace.options on every gesture, so flipping the setting
        // takes effect immediately instead of on the next workspace build.
        this._unsubscribeSettings = onSettingsChange((key, value) => {
            if (!this.workspace) return;
            if (key === SETTING_BOX_SELECT) {
                this.workspace.options.hasBoxSelect = value;
            } else if (key === SETTING_ALLOW_FRAMES) {
                this.workspace.options.frames = value;
            } else if (key === SETTING_FAST_PROJECT_LOADING) {
                if (typeof this.props.vm.setBatchWorkspaceUpdate === 'function') {
                    this.props.vm.setBatchWorkspaceUpdate(value);
                }
                // Turning the setting off mid-fill must not leave a half-built
                // workspace behind; rebuild it with the original path.
                if (!value) {
                    this._cancelFastFill();
                    if (typeof this.props.vm.refreshWorkspace === 'function') this.props.vm.refreshWorkspace();
                }
            }
        });

        this.props.vm.setCompilerOptions({
            warpTimer: true
        });

        this.attachVM();
        // Only update blocks/vm locale when visible to avoid sizing issues
        // If locale changes while not visible it will get handled in didUpdate
        if (this.props.isVisible) {
            this.setLocale();
        }

        // tw: Handle when extensions are added when Blocks isn't mounted
        for (const category of this.props.vm.runtime._blockInfo) {
            this.handleExtensionAdded(category);
        }

        gentlyRequestPersistentStorage();
    }
    shouldComponentUpdate (nextProps, nextState) {
        return (
            this.state.prompt !== nextState.prompt ||
            this.props.isVisible !== nextProps.isVisible ||
            this._renderedToolboxXML !== nextProps.toolboxXML ||
            this.props.extensionLibraryVisible !== nextProps.extensionLibraryVisible ||
            this.props.customProceduresVisible !== nextProps.customProceduresVisible ||
            this.props.locale !== nextProps.locale ||
            this.props.anyModalVisible !== nextProps.anyModalVisible ||
            this.props.stageSize !== nextProps.stageSize ||
            this.props.customStageSize !== nextProps.customStageSize
        );
    }
    componentDidUpdate (prevProps) {
        // If any modals are open, call hideChaff to close z-indexed field editors
        if (this.props.anyModalVisible && !prevProps.anyModalVisible) {
            this.ScratchBlocks.hideChaff();
        }

        // Only rerender the toolbox when the blocks are visible and the xml is
        // different from the previously rendered toolbox xml.
        // Do not check against prevProps.toolboxXML because that may not have been rendered.
        if (this.props.isVisible && this.props.toolboxXML !== this._renderedToolboxXML) {
            this.requestToolboxUpdate();
        }

        if (this.props.isVisible === prevProps.isVisible) {
            if (
                this.props.stageSize !== prevProps.stageSize ||
                this.props.customStageSize !== prevProps.customStageSize
            ) {
                // force workspace to redraw for the new stage size
                window.dispatchEvent(new Event('resize'));
            }
            return;
        }
        // @todo hack to resize blockly manually in case resize happened while hidden
        // @todo hack to reload the workspace due to gui bug #413
        if (this.props.isVisible) { // Scripts tab
            this.workspace.setVisible(true);
            if (prevProps.locale !== this.props.locale || this.props.locale !== this.props.vm.getLocale()) {
                // call setLocale if the locale has changed, or changed while the blocks were hidden.
                // vm.getLocale() will be out of sync if locale was changed while not visible
                this.setLocale();
            } else {
                this.props.vm.refreshWorkspace();
                this.requestToolboxUpdate();
            }

            window.dispatchEvent(new Event('resize'));
        } else {
            this.workspace.setVisible(false);
        }
    }
    componentWillUnmount () {
        this._cancelFastFill();
        this.detachVM();
        this.unmounted = true;
        this.workspace.dispose();
        clearTimeout(this.toolboxUpdateTimeout);
        clearTimeout(this._metricsTimeout);
        if (this._unsubscribePaletteResize) {
            this._unsubscribePaletteResize();
            this._unsubscribePaletteResize = null;
        }
        if (this._unsubscribeWorkspaceDrag) {
            this._unsubscribeWorkspaceDrag();
            this._unsubscribeWorkspaceDrag = null;
        }
        if (this._unsubscribeSettings) {
            this._unsubscribeSettings();
            this._unsubscribeSettings = null;
        }

        // Clear the flyout blocks so that they can be recreated on mount.
        this.props.vm.clearFlyoutBlocks();

        AddonHooks.blocklyWorkspace = null;
    }
    requestToolboxUpdate () {
        clearTimeout(this.toolboxUpdateTimeout);
        this.toolboxUpdateTimeout = setTimeout(() => {
            this.updateToolbox();
        }, 0);
    }
    setLocale () {
        this.ScratchBlocks.ScratchMsgs.setLocale(this.props.locale);
        this.props.vm.setLocale(this.props.locale, createVmMessages(this.props.messages))
            .then(() => {
                if (this.unmounted) return;
                this.workspace.getFlyout().setRecyclingEnabled(false);
                this.props.vm.refreshWorkspace();
                this.requestToolboxUpdate();
                this.withToolboxUpdates(() => {
                    this.workspace.getFlyout().setRecyclingEnabled(true);
                });
            });
    }

    updateToolbox () {
        this.toolboxUpdateTimeout = false;

        const categoryId = this.workspace.toolbox_.getSelectedCategoryId();
        const offset = this.workspace.toolbox_.getCategoryScrollOffset();
        this.workspace.updateToolbox(this.props.toolboxXML);
        this._renderedToolboxXML = this.props.toolboxXML;

        // In order to catch any changes that mutate the toolbox during "normal runtime"
        // (variable changes/etc), re-enable toolbox refresh.
        // Using the setter function will rerender the entire toolbox which we just rendered.
        this.workspace.toolboxRefreshEnabled_ = true;

        const currentCategoryPos = this.workspace.toolbox_.getCategoryPositionById(categoryId);
        const currentCategoryLen = this.workspace.toolbox_.getCategoryLengthById(categoryId);
        if (offset < currentCategoryLen) {
            this.workspace.toolbox_.setFlyoutScrollPos(currentCategoryPos + offset);
        } else {
            this.workspace.toolbox_.setFlyoutScrollPos(currentCategoryPos);
        }

        const queue = this.toolboxUpdateQueue;
        this.toolboxUpdateQueue = [];
        queue.forEach(fn => fn());
    }

    withToolboxUpdates (fn) {
        // if there is a queued toolbox update, we need to wait
        if (this.toolboxUpdateTimeout) {
            this.toolboxUpdateQueue.push(fn);
        } else {
            fn();
        }
    }

    attachVM () {
        this.workspace.addChangeListener(this.props.vm.blockListener);
        this.workspace.addChangeListener(this.captureFrames);
        this.flyoutWorkspace = this.workspace
            .getFlyout()
            .getWorkspace();
        this.flyoutWorkspace.addChangeListener(this.props.vm.flyoutBlockListener);
        this.flyoutWorkspace.addChangeListener(this.props.vm.monitorBlockListener);
        this.props.vm.addListener('SCRIPT_GLOW_ON', this.onScriptGlowOn);
        this.props.vm.addListener('SCRIPT_GLOW_OFF', this.onScriptGlowOff);
        this.props.vm.addListener('BLOCK_GLOW_ON', this.onBlockGlowOn);
        this.props.vm.addListener('BLOCK_GLOW_OFF', this.onBlockGlowOff);
        this.props.vm.addListener('VISUAL_REPORT', this.onVisualReport);
        this.props.vm.addListener('workspaceUpdate', this.onWorkspaceUpdate);
        this.props.vm.addListener('targetsUpdate', this.onTargetsUpdate);
        this.props.vm.addListener('MONITORS_UPDATE', this.handleMonitorsUpdate);
        this.props.vm.addListener('EXTENSION_ADDED', this.handleExtensionAdded);
        this.props.vm.addListener('BLOCKSINFO_UPDATE', this.handleBlocksInfoUpdate);
        this.props.vm.addListener('PERIPHERAL_CONNECTED', this.handleStatusButtonUpdate);
        this.props.vm.addListener('PERIPHERAL_DISCONNECTED', this.handleStatusButtonUpdate);
    }
    detachVM () {
        this.props.vm.removeListener('SCRIPT_GLOW_ON', this.onScriptGlowOn);
        this.props.vm.removeListener('SCRIPT_GLOW_OFF', this.onScriptGlowOff);
        this.props.vm.removeListener('BLOCK_GLOW_ON', this.onBlockGlowOn);
        this.props.vm.removeListener('BLOCK_GLOW_OFF', this.onBlockGlowOff);
        this.props.vm.removeListener('VISUAL_REPORT', this.onVisualReport);
        this.props.vm.removeListener('workspaceUpdate', this.onWorkspaceUpdate);
        this.props.vm.removeListener('targetsUpdate', this.onTargetsUpdate);
        this.props.vm.removeListener('MONITORS_UPDATE', this.handleMonitorsUpdate);
        this.props.vm.removeListener('EXTENSION_ADDED', this.handleExtensionAdded);
        this.props.vm.removeListener('BLOCKSINFO_UPDATE', this.handleBlocksInfoUpdate);
        this.props.vm.removeListener('PERIPHERAL_CONNECTED', this.handleStatusButtonUpdate);
        this.props.vm.removeListener('PERIPHERAL_DISCONNECTED', this.handleStatusButtonUpdate);
    }

    updateToolboxBlockValue (id, value) {
        this.withToolboxUpdates(() => {
            const block = this.workspace
                .getFlyout()
                .getWorkspace()
                .getBlockById(id);
            if (block) {
                block.inputList[0].fieldRow[0].setValue(value);
            }
        });
    }

    onTargetsUpdate () {
        if (!this.props.vm.editingTarget || !this.workspace.getFlyout()) return;
        // The debounce above already caps this at ~10 calls/sec, but each call
        // writes 6 flyout fields through Field.setValue -> setText -> forceRerender,
        // which removes and re-inserts the field's SVG text node -- a real
        // childList mutation. Every body-level MutationObserver in the app then has
        // to re-scan the whole ~200k-node document, and workspace-background's
        // callback additionally runs a document-wide attribute selector (plus
        // IndexedDB transactions when no wallpaper is set).
        // These fields are palette previews, not readouts. Once a second is plenty.
        const now = Date.now();
        if (now - this._flyoutXYLastWrite < 1000) return;
        this._flyoutXYLastWrite = now;
        const {x, y} = this.props.vm.editingTarget;
        const rx = Math.round(x).toString();
        const ry = Math.round(y).toString();
        ['glide', 'move', 'set'].forEach(prefix => {
            this.updateToolboxBlockValue(`${prefix}x`, rx);
            this.updateToolboxBlockValue(`${prefix}y`, ry);
        });
    }
    onWorkspaceMetricsChange () {
        this.updateWorkspaceMetrics_(false);
    }
    updateWorkspaceMetrics_ (force) {
        // While the palette width divider is dragged, translate() fires twice per frame. Don't
        // dispatch -- the resize-palette subscriber flushes once when the drag ends.
        if (this._paletteResizing) return;
        // Panning the workspace fires translate() every frame, and so does dragging a block past
        // the viewport edge (autoscroll). Each dispatch rebuilds state.scratchGui.workspaceMetrics
        // and re-renders TargetPane's whole subtree. Stay quiet until the pointer is released --
        // updateWorkspaceMetrics_(true) then flushes the final scroll position once.
        if (this._workspaceDragging && !force) return;
        // A batched fill adds scripts over many frames; each insertion runs
        // scrollbar.resize() -> translate(), so an O(1) snapshot here would be
        // from a half-built workspace. finish() records the final position.
        if (this._fastFill) return;
        const target = this.props.vm.editingTarget;
        if (target && target.id) {
            // Dispatch updateMetrics later, since onWorkspaceMetricsChange may be (very indirectly)
            // called from a reducer, i.e. when you create a custom procedure.
            // TODO: Is this a vehement hack?
            // Coalesce: several translates can land in the same tick, and each dispatch rebuilds
            // state.scratchGui.workspaceMetrics, re-rendering every StageSelector.
            if (this._metricsTimeout) return;
            this._metricsTimeout = setTimeout(() => {
                this._metricsTimeout = null;
                if (this.unmounted) return;
                this.props.updateMetrics({
                    targetID: target.id,
                    scrollX: this.workspace.scrollX,
                    scrollY: this.workspace.scrollY,
                    scale: this.workspace.scale
                });
            }, 0);
        }
    }
    // Fast project loading lets the VM start stepping before every block has been injected into
    // the workspace. Blockly throws on a missing id; that exception propagates synchronously out
    // of emit() and truncates VM._step, skipping every addon's post-step hook. Glows are recomputed
    // every frame, so dropping one frame's glow is harmless -- just never let the throw escape.
    hasWorkspaceBlock_ (id) {
        return !!(this.workspace && this.workspace.getBlockById && this.workspace.getBlockById(id));
    }
    onScriptGlowOn (data) {
        if (!this.hasWorkspaceBlock_(data.id)) return;
        this.workspace.glowStack(data.id, true);
    }
    onScriptGlowOff (data) {
        if (!this.hasWorkspaceBlock_(data.id)) return;
        this.workspace.glowStack(data.id, false);
    }
    onBlockGlowOn (data) {
        if (!this.hasWorkspaceBlock_(data.id)) return;
        this.workspace.glowBlock(data.id, true);
    }
    onBlockGlowOff (data) {
        if (!this.hasWorkspaceBlock_(data.id)) return;
        this.workspace.glowBlock(data.id, false);
    }
    onVisualReport (data) {
        if (!this.hasWorkspaceBlock_(data.id)) return;
        this.workspace.reportValue(data.id, data.value);
    }
    getToolboxXML () {
        // Use try/catch because this requires digging pretty deep into the VM
        // Code inside intentionally ignores several error situations (no stage, etc.)
        // Because they would get caught by this try/catch
        try {
            let {editingTarget: target, runtime} = this.props.vm;
            const stage = runtime.getTargetForStage();
            if (!target) target = stage; // If no editingTarget, use the stage

            const stageCostumes = stage.getCostumes();
            const targetCostumes = target.getCostumes();
            const targetSounds = target.getSounds();
            const dynamicBlocksXML = injectExtensionCategoryTheme(
                this.props.vm.runtime.getBlocksXML(target),
                this.props.theme
            );
            return makeToolboxXML(false, target.isStage, target.id, dynamicBlocksXML,
                targetCostumes[targetCostumes.length - 1].name,
                stageCostumes[stageCostumes.length - 1].name,
                targetSounds.length > 0 ? targetSounds[targetSounds.length - 1].name : '',
                this.props.theme.getBlockColors()
            );
        } catch {
            return null;
        }
    }
    /**
     * Frames (the titled boxes that group scripts) are drawn by scratch-blocks alone: this VM has
     * no model for them, so nothing would restore them after the workspace is rebuilt and nothing
     * would put them into the project file. Hand their XML to the VM for the editing target as soon
     * as the workspace reports a change to one. From there they ride along in `blocks.toXML` (a
     * rebuild brings them back) and in the target's serialized data (`sb3#serializeTarget`).
     * @param {object} event a Blockly event from the workspace
     */
    captureFrames (event) {
        const type = event && event.type;
        // Every frame event starts with "frame": frame_create, frame_move, frame_change,
        // frame_delete. Block events are far more frequent, so this is the first thing to check.
        if (!type || type.indexOf('frame') !== 0) return;
        const vm = this.props.vm;
        const target = vm && vm.editingTarget;
        const workspace = this.workspace;
        if (!workspace || !target || !target.blocks || !this.ScratchBlocks) return;
        // Tolerate an older scratch-vm copy: the editor still works, frames just do not persist.
        if (typeof target.blocks.setFramesXML !== 'function') return;
        const xml = (workspace.getTopFrames ? workspace.getTopFrames() : [])
            .map(frame => this.ScratchBlocks.Xml.domToText(frame.toXmlWithXY()))
            .join('');
        target.blocks.setFramesXML(xml);
    }

    onWorkspaceUpdate (data) {
        // A single workspace update can be emitted recursively (BLOCKS_NEED_UPDATE
        // during a sprite switch, for instance). Rebuilding the workspace twice
        // leaves the second copy registered with the VM's block listener, which
        // then writes orphaned blocks into target.blocks on every later edit.
        // Serialise the updates and keep only the latest pending one.
        if (this._updatingWorkspace) {
            this._pendingWorkspaceUpdate = data;
            return;
        }
        this._updatingWorkspace = true;
        try {
            this._applyWorkspaceUpdate(data);
        } finally {
            this._updatingWorkspace = false;
            if (this._pendingWorkspaceUpdate) {
                const next = this._pendingWorkspaceUpdate;
                this._pendingWorkspaceUpdate = null;
                this.onWorkspaceUpdate(next);
            }
        }
    }
    _applyWorkspaceUpdate (data) {
        // Switching sprites or reloading the project rebuilds the flyout, so drop
        // the throttle and let the next targetsUpdate write the new x/y immediately.
        this._flyoutXYLastWrite = 0;

        // Blocks pasted from the backpack: the VM only serialised the new stacks (see
        // lib/backpack/insert-blocks.js), so append them instead of rebuilding everything.
        // This is the common case on large projects, where a full reload of the workspace takes
        // seconds for a handful of new blocks.
        if (data && data.incremental) {
            this.appendBlocksXml(data.xml);
            // The pasted blocks may bring new variables or custom blocks, so the palette still
            // has to be rebuilt even though the workspace itself was not.
            this.updateToolbox();
            return;
        }

        // Batched fill keeps the editor responsive while a sprite with tens of
        // thousands of blocks is being built. Fall back to the original path if
        // the VM does not provide per-script XML (older VM or setting off).
        if (data && Array.isArray(data.scripts) &&
            getSetting(SETTING_FAST_PROJECT_LOADING) &&
            this.props.vm.editingTarget && this.props.vm.editingTarget.blocks &&
            typeof this.props.vm.editingTarget.blocks.blockToXMLPieces === 'function') {
            this.fillWorkspaceInSlices(data);
            // fillWorkspaceInSlices already dispatches the new toolbox XML.
            // Calling updateToolbox() here would rebuild the flyout from the
            // *old* props.toolboxXML (React has not committed the dispatch
            // yet), creating blocks whose extension menus return no items.
            return;
        }

        // When we change sprites, update the toolbox to have the new sprite's blocks
        const toolboxXML = this.getToolboxXML();
        if (toolboxXML) {
            this.props.updateToolboxState(toolboxXML);
        }

        if (this.props.vm.editingTarget && !this.props.workspaceMetrics.targets[this.props.vm.editingTarget.id]) {
            // Bootstrap: no metrics for this target yet, so this must not be swallowed by the
            // pointer-drag silence in updateWorkspaceMetrics_.
            this.updateWorkspaceMetrics_(true);
        }

        // Remove and reattach the workspace listener (but allow flyout events)
        this.workspace.removeChangeListener(this.captureFrames);
        this.workspace.removeChangeListener(this.props.vm.blockListener);
        // Bring every cached stack back into the DOM before a full rebuild. A
        // stack left in the offscreen layer across a sprite switch can be picked
        // up by the VM listener and duplicated into the project's block table.
        const cullingEnabled = getSetting(SETTING_VIEWPORT_CULLING);
        if (cullingEnabled && typeof this.workspace.setViewportCullingEnabled === 'function') {
            this.workspace.setViewportCullingEnabled(false);
        }
        const dom = this.ScratchBlocks.Xml.textToDom(data.xml);
        try {
            this.ScratchBlocks.Xml.clearWorkspaceAndLoadFromXml(dom, this.workspace);
        } catch (error) {
            // The workspace is likely incomplete. What did update should be
            // functional.
            //
            // Instead of throwing the error, by logging it and continuing as
            // normal lets the other workspace update processes complete in the
            // gui and vm, which lets the vm run even if the workspace is
            // incomplete. Throwing the error would keep things like setting the
            // correct editing target from happening which can interfere with
            // some blocks and processes in the vm.
            if (error.message) {
                error.message = `Workspace Update Error: ${error.message}`;
            }
            log.error(error);
        }
        if (cullingEnabled && typeof this.workspace.setViewportCullingEnabled === 'function') {
            this.workspace.setViewportCullingEnabled(true);
        }
        this.workspace.addChangeListener(this.props.vm.blockListener);
        this.workspace.addChangeListener(this.captureFrames);

        if (this.props.vm.editingTarget && this.props.workspaceMetrics.targets[this.props.vm.editingTarget.id]) {
            const {scrollX, scrollY, scale} = this.props.workspaceMetrics.targets[this.props.vm.editingTarget.id];
            this.workspace.scrollX = scrollX;
            this.workspace.scrollY = scrollY;
            // Use setScale() instead of assigning this.workspace.scale directly:
            // setScale() also calls grid_.update(scale) so the background dot
            // grid matches the new scale. A direct assignment only affects the
            // block canvas transform, leaving the grid sized for the previous
            // sprite's zoom.
            this.workspace.setScale(scale);
            this.workspace.resize();
        }

        // Clear the undo state of the workspace since this is a
        // fresh workspace and we don't want any changes made to another sprites
        // workspace to be 'undone' here.
        this.workspace.clearUndo();
    }
    _cancelFastFill () {
        const fill = this._fastFill;
        if (!fill) return;
        this._fastFill = null;
        if (fill.frame) cancelAnimationFrame(fill.frame);
        if (fill.timer) clearTimeout(fill.timer);
        if (fill.skeleton) fill.skeleton.clear();
        if (fill.restoreListeners) fill.restoreListeners();
    }

    /**
     * Rebuild a workspace one script at a time. The VM has already serialized
     * variables and comments into `data.xml`; block XML is produced lazily from
     * the editing target when each script is about to be inserted.
     * @param {object} data workspaceUpdate payload from the VM
     */
    fillWorkspaceInSlices (data) {
        this._cancelFastFill();
        // Discard any pending metrics write from before the fill so a snapshot
        // taken against the soon-to-be-cleared workspace cannot win the race.
        if (this._metricsTimeout) {
            clearTimeout(this._metricsTimeout);
            this._metricsTimeout = null;
        }
        const vm = this.props.vm;
        const target = vm.editingTarget;
        const workspace = this.workspace;
        if (!target || !target.blocks || !workspace || !this.ScratchBlocks) return;

        this._flyoutXYLastWrite = 0;
        const toolboxXML = this.getToolboxXML();
        if (toolboxXML) this.props.updateToolboxState(toolboxXML);

        workspace.removeChangeListener(this.captureFrames);
        workspace.removeChangeListener(vm.blockListener);
        let listenersAttached = false;
        const restoreListeners = () => {
            if (listenersAttached) return;
            listenersAttached = true;
            workspace.addChangeListener(vm.blockListener);
            workspace.addChangeListener(this.captureFrames);
        };

        const cullingEnabled = getSetting(SETTING_VIEWPORT_CULLING);
        if (cullingEnabled && typeof workspace.setViewportCullingEnabled === 'function') {
            workspace.setViewportCullingEnabled(false);
        }
        try {
            const dom = this.ScratchBlocks.Xml.textToDom(data.xml);
            this.ScratchBlocks.Xml.clearWorkspaceAndLoadFromXml(dom, workspace);
        } catch (error) {
            if (error.message) error.message = `Workspace Update Error: ${error.message}`;
            log.error(error);
        }
        if (cullingEnabled && typeof workspace.setViewportCullingEnabled === 'function') {
            workspace.setViewportCullingEnabled(true);
        }

        if (target && this.props.workspaceMetrics.targets[target.id]) {
            const {scrollX, scrollY, scale} = this.props.workspaceMetrics.targets[target.id];
            workspace.scrollX = scrollX;
            workspace.scrollY = scrollY;
            workspace.setScale(scale);
            workspace.resize();
        }

        const allBlocks = target.blocks._blocks || {};
        const metrics = workspace.getMetrics && workspace.getMetrics();
        const scale = workspace.scale || 1;
        const view = metrics && metrics.viewWidth > 0 && metrics.viewHeight > 0 ? {
            l: metrics.viewLeft / scale,
            t: metrics.viewTop / scale,
            r: (metrics.viewLeft + metrics.viewWidth) / scale,
            b: (metrics.viewTop + metrics.viewHeight) / scale
        } : null;
        const cx = view ? (view.l + view.r) / 2 : 0;
        const cy = view ? (view.t + view.b) / 2 : 0;
        const items = (data.scripts || []).map(script => {
            const root = allBlocks[script.id];
            const count = fastFillCountBlocks(target.blocks, script.id);
            return {
                id: script.id,
                x: typeof script.x === 'number' ? script.x : (root && root.x) || 0,
                y: typeof script.y === 'number' ? script.y : (root && root.y) || 0,
                count,
                color: fastFillCategoryColor(root && root.opcode)
            };
        }).filter(item => item.count > 0);
        items.sort((a, b) => {
            if (view) {
                const da = (a.x - cx) ** 2 + (a.y - cy) ** 2;
                const db = (b.x - cx) ** 2 + (b.y - cy) ** 2;
                if (da !== db) return da - db;
            }
            return a.id.localeCompare(b.id);
        });

        const skeleton = new FastFillSkeleton(workspace);
        skeleton.show(items.map(item => ({
            id: item.id,
            x: item.x,
            y: item.y,
            w: 240,
            h: Math.min(6000, Math.max(48, item.count * 48)),
            color: item.color
        })));

        const fill = {
            frame: 0,
            timer: 0,
            skeleton,
            restoreListeners
        };
        this._fastFill = fill;

        const insertScript = item => {
            const pieces = item.count > FAST_FILL_SINGLE_SCRIPT_LIMIT ?
                target.blocks.blockToXMLPieces(item.id, target.comments, FAST_FILL_PIECE_LINKS) :
                [target.blocks.blockToXML(item.id, target.comments)];
            const before = new Set(workspace.getTopBlocks(false).map(block => block.id));
            let previous = null;
            try {
                for (const piece of pieces) {
                    if (!piece) continue;
                    // A split can start at a shadow link in the next chain, but
                    // domToWorkspace refuses a top-level <shadow> and silently
                    // creates nothing. Treat the piece root as a normal block;
                    // nested shadows stay untouched.
                    const xml = piece.replace(/^(\s*)<shadow(\s|>)/, '$1<block$2')
                        .replace(/<\/shadow>(\s*)$/, '</block>$1');
                    const holder = this.ScratchBlocks.Xml.textToDom(
                        `<xml xmlns="http://www.w3.org/1999/xhtml">${xml}</xml>`
                    );
                    const ids = this.ScratchBlocks.Xml.domToWorkspace(holder, workspace);
                    const block = ids.length ? workspace.getBlockById(ids[0]) : null;
                    if (!block) throw new Error(`Failed to create script ${item.id}: ${piece.slice(0, 160)}`);
                    if (previous) {
                        const socket = previous.nextConnection;
                        if (!socket || socket.isConnected() || !block.previousConnection) {
                            throw new Error(`Failed to join script ${item.id}`);
                        }
                        socket.connect(block.previousConnection);
                    }
                    previous = block;
                }
            } catch (error) {
                for (const block of workspace.getTopBlocks(false)) {
                    if (!before.has(block.id)) block.dispose(false);
                }
                throw error;
            }
            workspace.queueIntersectionCheck && workspace.queueIntersectionCheck();
        };

        const finish = () => {
            if (this._fastFill !== fill) return;
            this._fastFill = null;
            fill.skeleton.clear();
            restoreListeners();
            // Record the viewport only now that every script is in the workspace.
            // Bootstrapping at the start of the fill captured the empty workspace's
            // scroll position, which made this target's default view differ from a
            // normal one-shot load.
            if (target && !this.props.workspaceMetrics.targets[target.id]) {
                this.updateWorkspaceMetrics_(true);
            }
            workspace.clearUndo();
            workspace.queueIntersectionCheck && workspace.queueIntersectionCheck();
        };

        const step = () => {
            if (this._fastFill !== fill || this.unmounted) return;
            fill.frame = 0;
            if (this._workspaceDragging) {
                fill.timer = setTimeout(step, 60);
                return;
            }
            const started = performance.now();
            let inserted = 0;
            while (items.length > 0 && inserted < FAST_FILL_PIECES_PER_FRAME &&
                performance.now() - started < FAST_FILL_FRAME_BUDGET_MS) {
                const item = items.shift();
                try {
                    insertScript(item);
                } catch (error) {
                    log.error(`Workspace Fast Fill Error: ${error.message}`);
                }
                skeleton.remove(item.id);
                inserted++;
            }
            if (items.length > 0) {
                fill.frame = requestAnimationFrame(step);
            } else {
                finish();
            }
        };
        fill.frame = requestAnimationFrame(step);
    }

    /**
     * Add blocks to the live workspace without touching what is already there.
     * The VM has already created these blocks, so its change listener is detached while Blockly
     * builds the BlockSvg objects -- otherwise every load event would be reported back to the VM
     * and the blocks would be created a second time.
     * @param {string} xml XML whose root is an <xml> element holding the stacks to add
     */
    appendBlocksXml (xml) {
        if (!this.workspace) return;
        let dom;
        try {
            dom = this.ScratchBlocks.Xml.textToDom(xml);
        } catch (error) {
            log.error(`Workspace Append Error: ${error.message}`);
            return;
        }
        this.workspace.removeChangeListener(this.captureFrames);
        this.workspace.removeChangeListener(this.props.vm.blockListener);
        try {
            this.ScratchBlocks.Xml.domToWorkspace(dom, this.workspace);
        } catch (error) {
            if (error.message) {
                error.message = `Workspace Append Error: ${error.message}`;
            }
            log.error(error);
        } finally {
            this.workspace.addChangeListener(this.props.vm.blockListener);
        this.workspace.addChangeListener(this.captureFrames);
        }
        // Same reasoning as the full reload above: the undo stack of a workspace that just gained
        // blocks behind the VM's back is not something the user should be able to replay.
        this.workspace.clearUndo();
    }
    handleMonitorsUpdate (monitors) {
        // Update the checkboxes of the relevant monitors.
        // TODO: What about monitors that have fields? See todo in scratch-vm blocks.js changeBlock:
        // https://github.com/LLK/scratch-vm/blob/2373f9483edaf705f11d62662f7bb2a57fbb5e28/src/engine/blocks.js#L569-L576
        const flyout = this.workspace.getFlyout();
        for (const monitor of monitors.values()) {
            const blockId = monitor.get('id');
            const isVisible = monitor.get('visible');
            flyout.setCheckboxState(blockId, isVisible);
            // We also need to update the isMonitored flag for this block on the VM, since it's used to determine
            // whether the checkbox is activated or not when the checkbox is re-displayed (e.g. local variables/blocks
            // when switching between sprites).
            const block = this.props.vm.runtime.monitorBlocks.getBlock(blockId);
            if (block) {
                block.isMonitored = isVisible;
            }
        }
    }
    handleExtensionAdded (categoryInfo) {
        const defineBlocks = blockInfoArray => {
            if (blockInfoArray && blockInfoArray.length > 0) {
                const staticBlocksJson = [];
                const dynamicBlocksInfo = [];
                blockInfoArray.forEach(blockInfo => {
                    if (blockInfo.info && blockInfo.info.isDynamic) {
                        dynamicBlocksInfo.push(blockInfo);
                    } else if (blockInfo.json) {
                        staticBlocksJson.push(injectExtensionBlockTheme(blockInfo.json, this.props.theme));
                    }
                    // otherwise it's a non-block entry such as '---'
                });

                this.ScratchBlocks.defineBlocksWithJsonArray(staticBlocksJson);
                dynamicBlocksInfo.forEach(blockInfo => {
                    // This is creating the block factory / constructor -- NOT a specific instance of the block.
                    // The factory should only know static info about the block: the category info and the opcode.
                    // Anything else will be picked up from the XML attached to the block instance.
                    const extendedOpcode = `${categoryInfo.id}_${blockInfo.info.opcode}`;
                    const blockDefinition = defineDynamicBlock(
                        this.ScratchBlocks,
                        categoryInfo,
                        blockInfo,
                        extendedOpcode,
                        this.props.theme
                    );
                    this.ScratchBlocks.Blocks[extendedOpcode] = blockDefinition;
                });
            }
        };

        // scratch-blocks implements a menu or custom field as a special kind of block ("shadow" block)
        // these actually define blocks and MUST run regardless of the UI state
        defineBlocks(
            Object.getOwnPropertyNames(categoryInfo.customFieldTypes)
                .map(fieldTypeName => categoryInfo.customFieldTypes[fieldTypeName].scratchBlocksDefinition));
        defineBlocks(categoryInfo.menus);
        defineBlocks(categoryInfo.blocks);

        // Update the toolbox with new blocks if possible
        const toolboxXML = this.getToolboxXML();
        if (toolboxXML) {
            this.props.updateToolboxState(toolboxXML);
        }
    }
    handleBlocksInfoUpdate (categoryInfo) {
        // @todo Later we should replace this to avoid all the warnings from redefining blocks.
        this.handleExtensionAdded(categoryInfo);
    }
    handleCategorySelected (categoryId) {
        const extension = extensionData.find(ext => ext.extensionId === categoryId);
        if (extension && extension.launchPeripheralConnectionFlow) {
            this.handleConnectionModalStart(categoryId);
        }

        this.withToolboxUpdates(() => {
            this.workspace.toolbox_.setSelectedCategoryById(categoryId);
        });
    }
    setBlocks (blocks) {
        this.blocks = blocks;
    }
    handlePromptStart (message, defaultValue, callback, optTitle, optVarType) {
        const p = {prompt: {callback, message, defaultValue, key: ++this._promptKey}};
        p.prompt.title = optTitle ? optTitle :
            this.ScratchBlocks.Msg.VARIABLE_MODAL_TITLE;
        p.prompt.varType = typeof optVarType === 'string' ?
            optVarType : this.ScratchBlocks.SCALAR_VARIABLE_TYPE;
        p.prompt.showVariableOptions = // This flag means that we should show variable/list options about scope
            optVarType !== this.ScratchBlocks.BROADCAST_MESSAGE_VARIABLE_TYPE &&
            p.prompt.title !== this.ScratchBlocks.Msg.RENAME_VARIABLE_MODAL_TITLE &&
            p.prompt.title !== this.ScratchBlocks.Msg.RENAME_LIST_MODAL_TITLE;
        p.prompt.showCloudOption = (optVarType === this.ScratchBlocks.SCALAR_VARIABLE_TYPE) && this.props.canUseCloud;
        this.setState(p);
    }
    handleConnectionModalStart (extensionId) {
        this.props.onOpenConnectionModal(extensionId);
    }
    handleStatusButtonUpdate () {
        this.ScratchBlocks.refreshStatusButtons(this.workspace);
    }
    handleOpenSoundRecorder () {
        this.props.onOpenSoundRecorder();
    }

    /*
     * Pass along information about proposed name and variable options (scope and isCloud)
     * and additional potentially conflicting variable names from the VM
     * to the variable validation prompt callback used in scratch-blocks.
     */
    handlePromptCallback (input, variableOptions) {
        this.state.prompt.callback(
            input,
            this.props.vm.runtime.getAllVarNamesOfType(this.state.prompt.varType),
            variableOptions);
        this.handlePromptClose();
    }
    handlePromptClose () {
        this.setState({prompt: null});
    }
    handleCustomProceduresClose (data) {
        this.props.onRequestCloseCustomProcedures(data);
        // `data` is the new mutator XML, or null when the modal was dismissed (cancel,
        // background click, Escape). Nothing was created or edited in that case, so the
        // toolbox still shows the right blocks: rebuilding it anyway disposed and
        // recreated every flyout block (measured 854ms on a large project, mostly in
        // Flyout.clearOldBlocks_ plus the data-category-tweaks-v2 repopulation).
        if (!data) {
            return;
        }
        const ws = this.workspace;
        ws.refreshToolboxSelection_();
        ws.toolbox_.scrollToCategoryById('myBlocks');
    }
    handleDrop (dragInfo) {
        fetch(dragInfo.payload.bodyUrl)
            .then(response => response.json())
            .then(payload => {
                // based on https://github.com/ScratchAddons/ScratchAddons/pull/7028
                const topBlock = findTopBlock(payload);
                if (topBlock) {
                    const metrics = this.props.workspaceMetrics.targets[this.props.vm.editingTarget.id];
                    if (metrics) {
                        const {x, y} = dragInfo.currentOffset;
                        const {left, right} = this.workspace.scrollbar.hScroll.outerSvg_.getBoundingClientRect();
                        const {top} = this.workspace.scrollbar.vScroll.outerSvg_.getBoundingClientRect();
                        const newX = (
                            this.props.isRtl ? metrics.scrollX - x + right : -metrics.scrollX + x - left
                        ) / metrics.scale;
                        const newY = (-metrics.scrollY - top + y) / metrics.scale;
                        // A multi-stack payload (a box-selection item) moves as
                        // a group: anchor the first stack on the drop point and
                        // shift the other top-level stacks by the same delta,
                        // keeping their relative arrangement.
                        const dx = newX - topBlock.x;
                        const dy = newY - topBlock.y;
                        topBlock.x = newX;
                        topBlock.y = newY;
                        const allBlocks = payload.extensionURLs ? payload.blocks : payload;
                        for (const b of allBlocks) {
                            if (b !== topBlock && b.topLevel) {
                                b.x += dx;
                                b.y += dy;
                            }
                        }
                        // Keep a frame item's box on top of the stacks it came with.
                        if (payload.frames) payload.frames = shiftFramesXml(payload.frames, dx, dy);
                        // Comments need no shifting: their stored offset from the anchored
                        // stack's top-level block is resolved by shareBlocksToTarget
                        // against the blocks AFTER this move.
                    }
                }
                // Appends only the new stacks (see lib/backpack/insert-blocks.js) instead of
                // refreshing the whole workspace, and updates the palette on the way out.
                return insertBackpackBlocks(this.props.vm, payload, this.props.vm.editingTarget.id);
            });
    }
    handleEnableProcedureReturns () {
        this.workspace.enableProcedureReturns();
        this.requestToolboxUpdate();
    }
    render () {
        /* eslint-disable no-unused-vars */
        const {
            anyModalVisible,
            canUseCloud,
            customStageSize,
            customProceduresVisible,
            extensionLibraryVisible,
            options,
            stageSize,
            vm,
            isRtl,
            isVisible,
            onActivateColorPicker,
            onOpenConnectionModal,
            onOpenSoundRecorder,
            onOpenCustomExtensionModal,
            reduxOnOpenCustomExtensionModal,
            updateToolboxState,
            onActivateCustomProcedures,
            onRequestCloseExtensionLibrary,
            onRequestCloseCustomProcedures,
            toolboxXML,
            updateMetrics: updateMetricsProp,
            useCatBlocks,
            workspaceMetrics,
            ...props
        } = this.props;
        /* eslint-enable no-unused-vars */
        return (
            <React.Fragment>
                <DroppableBlocks
                    componentRef={this.setBlocks}
                    onDrop={this.handleDrop}
                    {...props}
                />
                {this.state.prompt ? (
                    <Prompt
                        key={this.state.prompt.key}
                        defaultValue={this.state.prompt.defaultValue}
                        isStage={vm.runtime.getEditingTarget().isStage}
                        showListMessage={this.state.prompt.varType === this.ScratchBlocks.LIST_VARIABLE_TYPE}
                        label={this.state.prompt.message}
                        showCloudOption={this.state.prompt.showCloudOption}
                        showVariableOptions={this.state.prompt.showVariableOptions}
                        title={this.state.prompt.title}
                        vm={vm}
                        onCancel={this.handlePromptClose}
                        onOk={this.handlePromptCallback}
                    />
                ) : null}
                {extensionLibraryVisible ? (
                    <ExtensionLibrary
                        vm={vm}
                        onCategorySelected={this.handleCategorySelected}
                        onEnableProcedureReturns={this.handleEnableProcedureReturns}
                        onRequestClose={onRequestCloseExtensionLibrary}
                        onOpenCustomExtensionModal={onOpenCustomExtensionModal || reduxOnOpenCustomExtensionModal}
                    />
                ) : null}
                {customProceduresVisible ? (
                    <CustomProcedures
                        options={{
                            media: options.media
                        }}
                        onRequestClose={this.handleCustomProceduresClose}
                    />
                ) : null}
            </React.Fragment>
        );
    }
}

Blocks.propTypes = {
    intl: intlShape,
    anyModalVisible: PropTypes.bool,
    canUseCloud: PropTypes.bool,
    customStageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number
    }),
    customProceduresVisible: PropTypes.bool,
    extensionLibraryVisible: PropTypes.bool,
    isRtl: PropTypes.bool,
    isVisible: PropTypes.bool,
    locale: PropTypes.string.isRequired,
    messages: PropTypes.objectOf(PropTypes.string),
    onActivateColorPicker: PropTypes.func,
    onActivateCustomProcedures: PropTypes.func,
    onOpenConnectionModal: PropTypes.func,
    onOpenSoundRecorder: PropTypes.func,
    onOpenCustomExtensionModal: PropTypes.func,
    reduxOnOpenCustomExtensionModal: PropTypes.func,
    onRequestCloseCustomProcedures: PropTypes.func,
    onRequestCloseExtensionLibrary: PropTypes.func,
    options: PropTypes.shape({
        media: PropTypes.string,
        zoom: PropTypes.shape({
            controls: PropTypes.bool,
            wheel: PropTypes.bool,
            startScale: PropTypes.number
        }),
        comments: PropTypes.bool,
        collapse: PropTypes.bool
    }),
    stageSize: PropTypes.oneOf(Object.keys(STAGE_DISPLAY_SIZES)).isRequired,
    theme: PropTypes.instanceOf(Theme),
    toolboxXML: PropTypes.string,
    updateMetrics: PropTypes.func,
    updateToolboxState: PropTypes.func,
    useCatBlocks: PropTypes.bool,
    vm: PropTypes.instanceOf(VM).isRequired,
    workspaceMetrics: PropTypes.shape({
        targets: PropTypes.objectOf(PropTypes.object)
    })
};

Blocks.defaultOptions = {
    zoom: {
        controls: true,
        wheel: true,
        startScale: BLOCKS_DEFAULT_SCALE
    },
    grid: {
        spacing: 40,
        length: 2,
        colour: '#ddd'
    },
    comments: true,
    collapse: false,
    sounds: false,
    boxSelect: true,
};

Blocks.defaultProps = {
    isVisible: true,
    options: Blocks.defaultOptions,
    theme: Theme.light
};

const mapStateToProps = state => ({
    anyModalVisible: (
        Object.keys(state.scratchGui.modals).some(key => state.scratchGui.modals[key]) ||
        state.scratchGui.mode.isFullScreen
    ),
    customStageSize: state.scratchGui.customStageSize,
    extensionLibraryVisible: state.scratchGui.modals.extensionLibrary,
    isRtl: state.locales.isRtl,
    locale: state.locales.locale,
    messages: state.locales.messages,
    toolboxXML: state.scratchGui.toolbox.toolboxXML,
    customProceduresVisible: state.scratchGui.customProcedures.active,
    workspaceMetrics: state.scratchGui.workspaceMetrics,
    useCatBlocks: isTimeTravel2020(state)
});

const mapDispatchToProps = dispatch => ({
    onActivateColorPicker: callback => dispatch(activateColorPicker(callback)),
    onActivateCustomProcedures: (data, callback) => dispatch(activateCustomProcedures(data, callback)),
    onOpenConnectionModal: id => {
        dispatch(setConnectionModalExtensionId(id));
        dispatch(openConnectionModal());
    },
    onOpenSoundRecorder: () => {
        dispatch(activateTab(SOUNDS_TAB_INDEX));
        dispatch(openSoundRecorder());
    },
    reduxOnOpenCustomExtensionModal: () => dispatch(openCustomExtensionModal()),
    onRequestCloseExtensionLibrary: () => {
        dispatch(closeExtensionLibrary());
    },
    onRequestCloseCustomProcedures: data => {
        dispatch(deactivateCustomProcedures(data));
    },
    updateToolboxState: toolboxXML => {
        dispatch(updateToolbox(toolboxXML));
    },
    updateMetrics: metrics => {
        dispatch(updateMetrics(metrics));
    }
});

export default injectIntl(errorBoundaryHOC('Blocks')(
    connect(
        mapStateToProps,
        mapDispatchToProps
    )(LoadScratchBlocksHOC(Blocks))
));
