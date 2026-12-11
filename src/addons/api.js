/**
 * Copyright (C) 2021 Thomas Weber
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3 as
 * published by the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import IntlMessageFormat from 'intl-messageformat';
import SettingsStore from './settings-store-singleton';
import dataURLToBlob from '../lib/data-uri-to-blob';
import EventTargetShim from './event-target';
import AddonHooks from './hooks';
import Channels from './channels';
import {guiConfirm, guiAlert, guiPrompt} from '../lib/alert-dialogs';
import addons from './generated/addon-manifests';
import enAddonMessages from './addons-l10n/en.json';
import l10nEntries from './generated/l10n-entries';
import addonEntries from './generated/addon-entries';
import { addContextMenu } from './contextmenu';
import * as modal from './modal';
import * as textColorHelpers from './libraries/common/cs/text-color.esm.js';
import * as conditionalStyles from './conditional-style';
import getPrecedence from './addon-precedence';
import reduxInstance from './redux';
import {addWorkspaceToolboxButton} from '../lib/workspace-toolbox/registry.js';

/* eslint-disable no-console */

/**
 * Resolves once redux state can be read.
 *
 * This module is loaded with a dynamic `import()` (src/addons/entry.js), which means its body may
 * run before or after the first React render depending on nothing but the chunk cache: a warm cache
 * resolves the import fast enough to beat `AppStateWrapper`, a cold one loses the race. Everything
 * below that touches `reduxInstance.state` at module scope used to assume the store was already
 * there, so the "fast" case threw during module evaluation.
 *
 * A throw there is not recoverable: webpack caches the failed evaluation, so the import rejects for
 * every later caller too and no addon ever starts -- with no error in the UI, just an editor that
 * behaves as if every addon were switched off. That is exactly the kind of "sometimes it works,
 * sometimes it doesn't, until I reload" bug this removes.
 * @returns {Promise} resolves when the store exists (already resolved if it does)
 */
const whenStoreReady = () => {
    if (AddonHooks.appStateStore) {
        return Promise.resolve();
    }
    // `storeReady` is created by src/addons/hooks.js. The fallback covers a consumer that supplies
    // its own hooks object: behave exactly as before rather than waiting on a promise that will
    // never be resolved.
    return AddonHooks.storeReady || Promise.resolve();
};

const escapeHTML = str => str.replace(/([<>'"&])/g, (_, l) => `&#${l.charCodeAt(0)};`);
const kebabCaseToCamelCase = str => str.replace(/-([a-z])/g, g => g[1].toUpperCase());

// addonMessages 以 en 为基础，动态合并当前语言的翻译
// （浅拷贝 en，避免污染 en 模块对象；切换语言时可安全重置）
const addonMessages = Object.assign({}, enAddonMessages);

let _scratchClassNames = null;
const getScratchClassNames = () => {
    if (_scratchClassNames) {
        return _scratchClassNames;
    }
    const cssRules = Array.from(document.styleSheets)
        // Ignore some scratch-paint stylesheets
        .filter(styleSheet => (
            !(
                styleSheet.ownerNode.textContent.startsWith(
                    '/* DO NOT EDIT\n@todo This file is copied from GUI and should be pulled out into a shared library.'
                ) &&
                (
                    styleSheet.ownerNode.textContent.includes('input_input-form') ||
                    styleSheet.ownerNode.textContent.includes('label_input-group_')
                )
            )
        ))
        .map(e => {
            try {
                return [...e.cssRules];
            } catch (_e) {
                return [];
            }
        })
        .flat();
    const classes = cssRules
        .map(e => e.selectorText)
        .filter(e => e)
        .map(e => e.match(/(([\w-]+?)_([\w-]+)_([\w\d-]+))/g))
        .filter(e => e)
        .flat();
    _scratchClassNames = [...new Set(classes)];
    const observer = new MutationObserver(mutationList => {
        for (const mutation of mutationList) {
            for (const node of mutation.addedNodes) {
                if (node.tagName === 'STYLE') {
                    _scratchClassNames = null;
                    observer.disconnect();
                    return;
                }
            }
        }
    });
    observer.observe(document.head, {
        childList: true
    });
    return _scratchClassNames;
};

let _mutationObserver;
let _mutationObserverCallbacks = [];
// While a block drag is in flight the observer stops doing work. Dragging mutates the
// workspace SVG every mousemove, and nothing an addon waits for is expected to appear
// halfway through a drag, so re-running every pending waitForElement() on each of
// those mutations is pure cost. Measured 8.4ms per mousemove on a large project.
// Suspending must NOT disconnect(): MutationObserver does not replay records it saw
// while disconnected, so a waitForElement whose element appeared during the drag would
// never resolve. Instead we keep observing and just record that a catch-up run is owed.
let _observerSuspended = false;
let _observerCatchUpPending = false;
const runMutationCallbacks = () => {
    for (const entry of _mutationObserverCallbacks) {
        // Cheap pre-filter. A callback's only job is to notice that its
        // element appeared, so if none of the added nodes can contain a
        // match there is nothing to do. Without this, every pending
        // waitForElement() re-runs querySelectorAll over the whole
        // document on every single mutation -- with a large project that
        // is tens of thousands of nodes, and callbacks accumulate for the
        // whole session whenever an element never shows up (e.g. waiting
        // for a workspace control while the costumes tab is open).
        // Skipped entirely while suspended; the catch-up pass on resume has no
        // useful addedNodes to filter against anyway, so it runs everything.
        if (_observerSuspended) {
            _observerCatchUpPending = true;
            continue;
        }
        if (entry.selector && !addedNodesCouldMatch(_lastMutations, entry.selector)) {
            continue;
        }
        entry.callback();
    }
};
let _lastMutations = [];
// Pending callback entries are keyed so the per-mutation pass can skip callbacks
// whose selector cannot possibly match any of the nodes that were just added.
const addMutationObserverCallback = (newCallback, selector) => {
    const entry = {callback: newCallback, selector: selector || null};
    if (!_mutationObserver) {
        _mutationObserver = new MutationObserver(mutations => {
            _lastMutations = mutations;
            runMutationCallbacks();
        });
        _mutationObserver.observe(document.documentElement, {
            attributes: false,
            childList: true,
            subtree: true
        });
        startDragSuspender();
    }
    _mutationObserverCallbacks.push(entry);
};
const removeMutationObserverCallback = callback => {
    _mutationObserverCallbacks = _mutationObserverCallbacks.filter(i => i.callback !== callback);
};

/**
 * Decide whether any of the just-added nodes could contain an element matching
 * `selector`. Used to skip waitForElement callbacks that cannot have resolved yet.
 *
 * Deliberately over-approximates: it returns true whenever a match is possible,
 * including for selectors it cannot reason about (invalid syntax, `:has()`,
 * sibling combinators, etc.), because a wrong `true` only costs the old behavior
 * while a wrong `false` would make an addon silently never find its element.
 *
 * @param {MutationRecord[]} mutations Records from the observer callback.
 * @param {string} selector CSS selector the callback is waiting for.
 * @returns {boolean} false only when no added node can plausibly match.
 */
const addedNodesCouldMatch = (mutations, selector) => {
    for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
            if (!node || node.nodeType !== 1) continue;
            // :scope/descendant selectors and anything with a combinator are not
            // safely checkable against a detached subtree -- let the callback run.
            if (/\s|:has\(|:scope|>|\+|~/.test(selector)) return true;
            try {
                if (node.matches(selector) || node.querySelector(selector)) return true;
            } catch (e) {
                return true;
            }
        }
    }
    return false;
};

/**
 * Suspend the shared observer while a block is being dragged.
 *
 * Blockly marks every block under the drag with the `blocklyDragging` class
 * (BlockSvg.setDragging in block_svg.js), so watching for that class is a pure-GUI way
 * to learn about drags without touching scratch-blocks internals or its private
 * `Blockly.draggingConnections_` field. Only class attributes are observed, so this
 * never sees the SVG churn itself.
 */
const startDragSuspender = () => {
    if (typeof document === 'undefined') return;
    if (document.querySelector('.blocklyDragging')) suspend();
    const observer = new MutationObserver(records => {
        for (const record of records) {
            const target = record.target;
            if (!target || !target.classList) continue;
            // Both directions of the class matter. Skipping records whose target no longer has
            // `blocklyDragging` used to swallow exactly the record that ENDS a drag, so resume()
            // never ran and the shared observer stayed suspended for the rest of the session:
            // every pending waitForElement() went silent (no error, no element), which killed
            // any addon that re-resolves on a rebuild -- custom-zoom and hide-flyout waited for
            // a new .blocklyZoom / .blocklyFlyout after a block theme switch and never saw it.
            // `oldValue` is available because this observer asks for attributeOldValue.
            const wasDragging = typeof record.oldValue === 'string' &&
                record.oldValue.indexOf('blocklyDragging') !== -1;
            const isDragging = target.classList.contains('blocklyDragging');
            if (wasDragging === isDragging) continue;
            if (isDragging) {
                suspend();
            } else {
                resume();
            }
        }
    });
    observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class'],
        attributeOldValue: true,
        subtree: true
    });
};

const suspend = () => {
    _observerSuspended = true;
};
const resume = () => {
    if (!_observerSuspended) return;
    _observerSuspended = false;
    if (!_observerCatchUpPending) return;
    _observerCatchUpPending = false;
    // Run everything once, with no pre-filter: elements may have appeared during the
    // drag and the mutations that introduced them are no longer available to filter on.
    // Snapshot the list first because a callback may add or remove entries.
    const pending = _mutationObserverCallbacks.slice();
    for (const entry of pending) entry.callback();
};

const getEditorMode = () => {
    // eslint-disable-next-line no-use-before-define
    const mode = reduxInstance.state.scratchGui.mode;
    if (mode.isEmbedded) return 'embed';
    if (mode.isFullScreen) return 'fullscreen';
    if (mode.isPlayerOnly) return 'projectpage';
    return 'editor';
};

/**
 * @returns {string} Locale code
 */
const getLocale = () => {
    // Guarded rather than assumed: this is only reached through whenStoreReady(), but a missing
    // state must never take the whole runtime down again.
    const state = AddonHooks.appStateStore ? reduxInstance.state : null;
    const locale = (state && state.locales && state.locales.locale) || 'en';
    if (Object.prototype.hasOwnProperty.call(l10nEntries, locale)) {
        return locale;
    }
    return locale.split('-')[0];
};
let language = 'en';

const getTranslations = async () => {
    // 先无条件重置为 en 基础（en 不在 l10nEntries 中，切回英文时依赖此步恢复）
    for (const key of Object.keys(addonMessages)) {
        delete addonMessages[key];
    }
    Object.assign(addonMessages, enAddonMessages);
    // 再按需合并目标语言翻译
    if (Object.prototype.hasOwnProperty.call(l10nEntries, language)) {
        const localeMessages = await l10nEntries[language]();
        Object.assign(addonMessages, localeMessages);
    }
};
// The language is only knowable once redux exists, so the translation load starts from there
// instead of at module scope. `run()` already awaits this promise, so nothing sees half-loaded
// messages.
const addonMessagesPromise = whenStoreReady().then(() => {
    language = getLocale();
    return getTranslations();
});

/**
 * 翻译换好之后统一通知插件：清掉 msg() 缓存，并派发 reenabled 让插件重绘自己的文本。
 */
const notifyLocaleChanged = () => {
    // 清空所有插件的消息缓存，使 msg() 立即使用新语言
    for (const runner of AddonRunner.instances) {
        runner.messageCache = {};
    }
    // 通知插件重新渲染（监听 reenabled 的插件会重绘其文本）
    for (const runner of AddonRunner.instances) {
        if (!runner.publicAPI.addon.self.disabled) {
            runner.publicAPI.addon.self.dispatchEvent(new CustomEvent('reenabled'));
        }
    }
};

// 语言切换时更新插件翻译与消息缓存（scratch-gui/locales/SELECT_LOCALE）
let localeChangePromise = null;
// 切语言会让 GUI 整棵子树重挂载：lib/connected-intl-provider.jsx 把 locale 当作 IntlProvider 的
// key，key 一变 React 就把整棵树卸载重建。而插件翻译是异步 import 的，重挂载先跑完，
// 重建出来的插件 DOM 里拿到的还是旧语言 —— 只能靠之后那一次 reenabled 重绘。
// 但在「查看作品」页切语言时，编辑器那部分 DOM 根本不存在（player-only 分支只画舞台），
// 那一次 reenabled 等于白发；等用户回到源码页，插件 DOM 才刚用旧语言建好，而此时既没有新的
// 重挂载也没有新的 reenabled，翻译就一直停在旧语言。所以记一笔，回到编辑器时再补发一次。
let localeChangedWhileEditorHidden = false;

reduxInstance.addEventListener('statechanged', e => {
    const type = e.detail.action.type;
    if (type === 'scratch-gui/locales/SELECT_LOCALE') {
        const newLanguage = getLocale();
        if (newLanguage === language) {
            return;
        }
        language = newLanguage;
        if (reduxInstance.state.scratchGui.mode.isPlayerOnly) {
            localeChangedWhileEditorHidden = true;
        }
        // 插件设置窗口是另一个窗口，它的翻译在页面加载时就固定了，通知它跟着换
        if (Channels.localeChannel) {
            Channels.localeChannel.postMessage(language);
        }
        const reload = () => getTranslations();
        localeChangePromise = (localeChangePromise || Promise.resolve()).then(reload);
        localeChangePromise.then(notifyLocaleChanged);
        return;
    }
    // 从「查看作品」页回到源码页：补发上面那次可能白发（或者落在 DOM 建好之前）的 reenabled
    if (type !== 'scratch-gui/mode/SET_PLAYER' || !localeChangedWhileEditorHidden) {
        return;
    }
    if (reduxInstance.state.scratchGui.mode.isPlayerOnly) {
        return;
    }
    localeChangedWhileEditorHidden = false;
    (localeChangePromise || Promise.resolve()).then(notifyLocaleChanged);
});

const untilInEditor = () => {
    if (
        !reduxInstance.state.scratchGui.mode.isPlayerOnly ||
        reduxInstance.state.scratchGui.mode.isEmbedded
    ) {
        return;
    }
    return new Promise(resolve => {
        const handler = () => {
            if (!reduxInstance.state.scratchGui.mode.isPlayerOnly) {
                resolve();
                reduxInstance.removeEventListener('statechanged', handler);
            }
        };
        reduxInstance.initialize();
        reduxInstance.addEventListener('statechanged', handler);
    });
};

const getDisplayNoneWhileDisabledClass = id => `addons-display-none-${id}`;

const parseArguments = code => code
    .split(/(?=[^\\]%[nbs])/g)
    .map(i => i.trim())
    .filter(i => i.charAt(0) === '%')
    .map(i => i.substring(0, 2));
const fixDisplayName = displayName => displayName.replace(/([^\s])(%[nbs])/g, (_, before, arg) => `${before} ${arg}`);
const compareArrays = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let _firstAddBlockRan = false;

const contextMenuCallbacks = [];
const CONTEXT_MENU_ORDER = ['editor-devtools', 'block-switching', 'blocks2image', 'swap-local-global'];
let createdAnyBlockContextMenus = false;

const updateClasses = () => {
    const state = reduxInstance.state;
    const isSmallStage = state.scratchGui.stageSize.stageSize === 'small';
    const isFullScreen = state.scratchGui.mode.isFullScreen;
    const isPlayerOnly = state.scratchGui.mode.isPlayerOnly;
    document.body.classList.toggle('sa-small-stage', isSmallStage && !isFullScreen && !isPlayerOnly);
    document.body.classList.toggle('sa-body-editor', !isPlayerOnly || isFullScreen);
};
reduxInstance.addEventListener('statechanged', e => {
    if (
        e.detail.action.type === 'scratch-gui/StageSize/SET_STAGE_SIZE' ||
        e.detail.action.type === 'scratch-gui/mode/SET_FULL_SCREEN' ||
        e.detail.action.type === 'scratch-gui/mode/SET_PLAYER'
    ) {
        updateClasses();
    }
});
// Deferred for the same reason as the language above: at module scope the store may not exist yet.
// The body classes are only read by CSS, so being one microtask late costs nothing.
whenStoreReady().then(updateClasses);

const getInternalKey = element => Object.keys(element).find(key => key.startsWith('__reactInternalInstance$'));

class Tab extends EventTargetShim {
    constructor(id) {
        super();
        this._id = id;
        this._seenElements = new WeakSet();
        // traps is public API
        this.traps = {
            get vm() {
                return reduxInstance.state.scratchGui.vm;
            },
            getBlockly: () => {
                if (AddonHooks.blockly) {
                    return Promise.resolve(AddonHooks.blockly);
                }
                return new Promise(resolve => {
                    AddonHooks.blocklyCallbacks.push(() => resolve(AddonHooks.blockly));
                });
            },
            getWorkspace: () => AddonHooks.blocklyWorkspace,
            getPaper: async () => {
                const modeSelector = await this.waitForElement("[class*='paint-editor_mode-selector']", {
                    reduxCondition: state => (
                        state.scratchGui.editorTab.activeTabIndex === 1 && !state.scratchGui.mode.isPlayerOnly
                    )
                });
                const reactInternalKey = Object.keys(modeSelector)
                    .find(key => key.startsWith('__reactInternalInstance$'));
                const internalState = modeSelector[reactInternalKey].child;
                // .tool or .blob.tool only exists on the selected tool
                let toolState = internalState;
                let tool;
                while (toolState) {
                    const toolInstance = toolState.child.stateNode;
                    if (toolInstance.tool) {
                        tool = toolInstance.tool;
                        break;
                    }
                    if (toolInstance.blob && toolInstance.blob.tool) {
                        tool = toolInstance.blob.tool;
                        break;
                    }
                    toolState = toolState.sibling;
                }
                if (tool) {
                    const paperScope = tool._scope;
                    return paperScope;
                }
                throw new Error('cannot find paper :(');
            },
            getInternalKey
        };
    }

    get redux() {
        return reduxInstance;
    }

    waitForElement(selector, { markAsSeen = false, condition, reduxCondition, reduxEvents } = {}) {
        let externalEventSatisfied = true;
        const evaluateCondition = () => {
            if (!externalEventSatisfied) return false;
            if (condition && !condition()) return false;
            if (reduxCondition && !reduxCondition(reduxInstance.state)) return false;
            return true;
        };

        if (evaluateCondition()) {
            const firstQuery = document.querySelectorAll(selector);
            for (const element of firstQuery) {
                if (this._seenElements.has(element)) continue;
                if (markAsSeen) this._seenElements.add(element);
                return Promise.resolve(element);
            }
        }

        let reduxListener;
        if (reduxEvents) {
            externalEventSatisfied = false;
            reduxListener = ({ detail }) => {
                const type = detail.action.type;
                // As addons can't run before DOM exists here, ignore fontsLoaded/SET_FONTS_LOADED
                // Otherwise, as our font loading is very async, we could activate more often than required.
                if (reduxEvents.includes(type) && type !== 'fontsLoaded/SET_FONTS_LOADED') {
                    externalEventSatisfied = true;
                }
            };
            this.redux.initialize();
            this.redux.addEventListener('statechanged', reduxListener);
        }

        return new Promise(resolve => {
            const callback = () => {
                if (!evaluateCondition()) {
                    return;
                }
                const elements = document.querySelectorAll(selector);
                for (const element of elements) {
                    if (this._seenElements.has(element)) continue;
                    resolve(element);
                    removeMutationObserverCallback(callback);
                    if (markAsSeen) this._seenElements.add(element);
                    if (reduxListener) {
                        this.redux.removeEventListener('statechanged', reduxListener);
                    }
                    break;
                }
            };
            addMutationObserverCallback(callback, selector);
        });
    }

    appendToSharedSpace({ space, element, order, scope }) {
        const q = document.querySelector.bind(document);
        const SHARED_SPACES = {
            stageHeader: {
                // Non-fullscreen stage header only
                element: () => q("[class^='stage-header_stage-size-row']"),
                from: () => [],
                until: () => [
                    // Small/big stage buttons (for editor mode)
                    q("[class^='stage-header_stage-size-toggle-group']"),
                    // Full screen icon (for player mode)
                    q("[class^='stage-header_stage-size-row']").lastChild
                ]
            },
            fullscreenStageHeader: {
                // Upstream uses sa-spacer for this one, but we don't need to
                // Fullscreen stage header only
                element: () => q("[class^='stage-header_fullscreen-buttons-row_']"),
                from: () => [],
                until: () => [q("[class^='stage-header_fullscreen-buttons-row_']").lastChild]
            },
            afterGreenFlag: {
                element: () => q("[class^='controls_controls-container']"),
                from: () => [],
                until: () => [q("[class^='stop-all_stop-all']")]
            },
            afterStopButton: {
                element: () => q("[class^='controls_controls-container']"),
                from: () => [q("[class^='stop-all_stop-all']")],
                until: () => []
            },
            afterSoundTab: {
                element: () => q("[class^='react-tabs_react-tabs__tab-list']"),
                from: () => [q("[class^='react-tabs_react-tabs__tab-list']").children[2]],
                // Element used in find-bar addon
                until: () => [q('.sa-find-bar')]
            },
            afterTabs: {
                element: () => q("[class^='react-tabs_react-tabs__tab-list']"),
                from: () => [q("[class^='react-tabs_react-tabs__tab-list']").children[0]],
                // until 锚点为 README 按钮（始终在 addon 元素之后）；
                // 若 README 未渲染，则 until 为 [null]，addon 元素会按 order 排序后追加到末尾
                until: () => [q('[data-sa-readme-tab]')]
            },
            assetContextMenuAfterExport: {
                element: () => scope,
                from: () => Array.prototype.filter.call(
                    scope.children,
                    c => c.textContent === this.scratchMessage('gui.spriteSelectorItem.contextMenuExport')
                ),
                until: () => Array.prototype.filter.call(
                    scope.children,
                    c => c.textContent === this.scratchMessage('gui.spriteSelectorItem.contextMenuDelete')
                )
            },
            assetContextMenuAfterDelete: {
                element: () => scope,
                from: () => Array.prototype.filter.call(
                    scope.children,
                    c => c.textContent === this.scratchMessage('gui.spriteSelectorItem.contextMenuDelete')
                ),
                until: () => []
            },
            monitor: {
                element: () => scope,
                from: () => {
                    const endOfVanilla = [
                        this.scratchMessage('gui.monitor.contextMenu.large'),
                        this.scratchMessage('gui.monitor.contextMenu.slider'),
                        this.scratchMessage('gui.monitor.contextMenu.sliderRange'),
                        this.scratchMessage('gui.monitor.contextMenu.export')
                    ];
                    const potential = Array.prototype.filter.call(
                        scope.children,
                        c => endOfVanilla.includes(c.textContent)
                    );
                    return [potential[potential.length - 1]];
                },
                until: () => []
            },
            paintEditorZoomControls: {
                element: () => (
                    q('.sa-paintEditorZoomControls-wrapper') ||
                    (() => {
                        const wrapper = Object.assign(document.createElement('div'), {
                            className: 'sa-paintEditorZoomControls-wrapper'
                        });

                        wrapper.style.display = 'flex';
                        wrapper.style.flexDirection = 'row-reverse';
                        wrapper.style.height = 'calc(1.95rem + 2px)';

                        const zoomControls = q("[class^='paint-editor_zoom-controls']");

                        zoomControls.replaceWith(wrapper);
                        wrapper.appendChild(zoomControls);

                        return wrapper;
                    })()
                ),
                from: () => [],
                until: () => []
            }
        };

        const spaceInfo = SHARED_SPACES[space];
        const spaceElement = spaceInfo.element();
        if (!spaceElement) return false;
        const from = spaceInfo.from();
        const until = spaceInfo.until();

        element.dataset.saSharedSpaceOrder = order;

        let foundFrom = false;
        if (from.length === 0) foundFrom = true;

        // insertAfter = element whose nextSibling will be the new element
        // -1 means append at beginning of space (prepend)
        // This will stay null if we need to append at the end of space
        let insertAfter = null;

        const children = Array.from(spaceElement.children);
        for (const indexString of children.keys()) {
            const child = children[indexString];
            const i = Number(indexString);

            // Find either element from "from" before doing anything
            if (!foundFrom) {
                if (from.includes(child)) {
                    foundFrom = true;
                    // If this is the last child, insertAfter will stay null
                    // and the element will be appended at the end of space
                }
                continue;
            }

            if (until.includes(child)) {
                // This is the first SA element appended to this space
                // If from = [] then prepend, otherwise append after
                // previous child (likely a "from" element)
                if (i === 0) insertAfter = -1;
                else insertAfter = children[i - 1];
                break;
            }

            if (child.dataset.saSharedSpaceOrder) {
                if (Number(child.dataset.saSharedSpaceOrder) > order) {
                    // We found another SA element with higher order number
                    // If from = [] and this is the first child, prepend.
                    // Otherwise, append before this child.
                    if (i === 0) insertAfter = -1;
                    else insertAfter = children[i - 1];
                    break;
                }
            }
        }

        if (!foundFrom) return false;
        // It doesn't matter if we didn't find an "until"

        if (insertAfter === null) {
            // This might happen with until = []
            spaceElement.appendChild(element);
        } else if (insertAfter === -1) {
            // This might happen with from = []
            spaceElement.prepend(element);
        } else {
            // Works like insertAfter but using insertBefore API.
            // nextSibling cannot be null because insertAfter
            // is always set to children[i-1], so it must exist
            spaceElement.insertBefore(element, insertAfter.nextSibling);
        }
        return true;
    }

    addBlock(procedureCode, { args, displayName, callback }) {
        const procCodeArguments = parseArguments(procedureCode);
        if (args.length !== procCodeArguments.length) {
            throw new Error('Procedure code and argument list do not match');
        }

        if (displayName) {
            displayName = fixDisplayName(displayName);
            const displayNameArguments = parseArguments(displayName);
            if (!compareArrays(procCodeArguments, displayNameArguments)) {
                console.warn(`displayName ${displayName} for ${procedureCode} has invalid arguments, ignoring it.`);
                displayName = procedureCode;
            }
        } else {
            displayName = procedureCode;
        }

        // addBlock 的对象参数 {name, default} 需要拆成两条信息传给 VM：
        // 1) 参数名字符串 → vm.addAddonBlock.arguments（VM 只接受字符串名）；
        // 2) default → vm.addAddonBlock.argumentDefaults。VM 会据此在 toolbox XML 里
        //    生成带默认值的 shadow，积木拖出时参数框即预填该默认值（%s/%n 有效）。
        // callback 里的回填保留：用户手动清空参数框时仍按声明的 default 兜底。
        const argumentDefaults = args.map(arg =>
            (arg && typeof arg === 'object' && 'name' in arg && 'default' in arg) ? arg.default : '');
        const wrappedCallback = (a, util) => {
            if (Array.isArray(args)) {
                for (const arg of args) {
                    if (arg && typeof arg === 'object' && 'name' in arg) {
                        const raw = a[arg.name];
                        if (raw === undefined || raw === null || raw === '') {
                            a[arg.name] = arg.default;
                        }
                    }
                }
            }
            return callback(a, util.thread);
        };

        const vm = this.traps.vm;
        // 幂等注册：vm.addAddonBlock 每次都会向分类 a-b 的 blocks 追加定义，
        // 语言切换重注册前先移除同名旧积木，避免分类中积木越积越多。
        try {
            const runtime = vm.runtime;
            if (runtime && runtime._blockInfo) {
                const categoryInfo = runtime._blockInfo.find(i => i.id === 'a-b');
                if (categoryInfo && Array.isArray(categoryInfo.blocks)) {
                    categoryInfo.blocks = categoryInfo.blocks.filter(b =>
                        !(b.xml && b.xml.includes(`proccode="${procedureCode}"`)));
                }
                // 同步更新 Addons 分类显示名（getBlocksXML 每次读取 name，重注册后 toolbox 即用新语言）
                if (categoryInfo && reduxInstance.state) {
                    const messages = reduxInstance.state.locales.messages;
                    let localizedName = messages && messages["tw.blocks.addons"];
                    // format-message 的 translate() 会把用过的字符串原地改写为 {message, format} 对象。
                    // vm.setLocale 现在传的是 messages 的副本（createVmMessages），正常不会再污染
                    // Redux state；这里保留解包以兼容旧 state 及直接调用 format-message 的第三方。
                    if (localizedName && typeof localizedName === 'object') {
                        localizedName = localizedName.message;
                    }
                    if (typeof localizedName === 'string') {
                        categoryInfo.name = localizedName;
                    } else {
                        categoryInfo.name = 'Addons';
                    }
                }
            }
        } catch (e) {
            console.warn(`addBlock: failed to dedupe ${procedureCode}`, e);
        }
        vm.addAddonBlock({
            procedureCode,
            arguments: args.map(arg => (typeof arg === 'object' && arg !== null && 'name' in arg ? arg.name : arg)),
            argumentDefaults,
            callback: wrappedCallback,
            // Used by scratch-blocks traps
            displayName
        });

        if (!_firstAddBlockRan) {
            _firstAddBlockRan = true;

            this.traps.getBlockly().then(ScratchBlocks => {
                const BlockSvg = ScratchBlocks.BlockSvg;
                const oldUpdateColour = BlockSvg.prototype.updateColour;
                BlockSvg.prototype.updateColour = function (...args2) {
                    // procedures_prototype also has a procedure code but we do not want to color them.
                    if (!this.isInsertionMarker() && this.type === 'procedures_call') {
                        const block = this.procCode_ && vm.runtime.getAddonBlock(this.procCode_);
                        if (block) {
                            const theme = reduxInstance.state.scratchGui.theme.theme;
                            const colors = theme.getBlockColors().addons;
                            this.colour_ = colors.primary;
                            this.colourSecondary_ = colors.secondary;
                            this.colourTertiary_ = colors.tertiary;
                            this.colourQuaternary_ = colors.quaternary;

                            // do not show edit button
                            this.customContextMenu = null;
                        }
                    }
                    return oldUpdateColour.call(this, ...args2);
                };
                const originalCreateAllInputs = ScratchBlocks.Blocks.procedures_call.createAllInputs_;
                ScratchBlocks.Blocks.procedures_call.createAllInputs_ = function (...args2) {
                    const block = this.procCode_ && vm.runtime.getAddonBlock(this.procCode_);
                    if (block && block.displayName) {
                        const originalProcCode = this.procCode_;
                        this.procCode_ = block.displayName;
                        const ret = originalCreateAllInputs.call(this, ...args2);
                        this.procCode_ = originalProcCode;
                        return ret;
                    }
                    return originalCreateAllInputs.call(this, ...args2);
                };
                if (vm.editingTarget) {
                    vm.emitWorkspaceUpdate();
                }
            });
        }
    }

    getCustomBlock(procedureCode) {
        const vm = this.traps.vm;
        return vm.getAddonBlock(procedureCode);
    }

    /**
     * Registers a button in the workspace toolbox (src/lib/workspace-toolbox/index.js).
     * Addons call this once during their userscript to surface a tool button in the
     * top-right toolbox menu.
     *
     * @param {object} button
     * @param {string} button.label Tooltip text shown on hover.
     * @param {string} button.icon Raw inline SVG glyph (drawn with the same 36x36 disc +
     *   #575e75 stroke convention as the built-in tools; see wrapGlyph in the toolbox module).
     * @param {function} button.action Called with the main Blockly workspace when clicked.
     * @returns {function} Unsubscribe function that removes the button.
     */
    addWorkspaceToolboxButton(button) {
        return addWorkspaceToolboxButton(button);
    }

    createBlockContextMenu(callback, { workspace = false, blocks = false, flyout = false, comments = false } = {}) {
        contextMenuCallbacks.push({ addonId: this._id, callback, workspace, blocks, flyout, comments });
        contextMenuCallbacks.sort((b, a) => (
            CONTEXT_MENU_ORDER.indexOf(b.addonId) - CONTEXT_MENU_ORDER.indexOf(a.addonId)
        ));

        if (createdAnyBlockContextMenus) return;
        createdAnyBlockContextMenus = true;

        this.traps.getBlockly().then(ScratchBlocks => {
            const oldShow = ScratchBlocks.ContextMenu.show;
            ScratchBlocks.ContextMenu.show = function (event, items, rtl) {
                // A menu is not always opened by a gesture. A block picture in a comment's Markdown
                // preview offers "delete these blocks" on a right-click, and the preview swallows
                // that press so the workspace never starts a gesture for it (see
                // lib/comment-markdown-editor). There is no right-clicked target to classify then —
                // and reading one off a gesture that is not there throws *before* the menu is shown,
                // which is exactly what made that right-click do nothing at all.
                const mainWorkspace = ScratchBlocks.mainWorkspace;
                const gesture = mainWorkspace && mainWorkspace.currentGesture_;
                const block = gesture && gesture.targetBlock_;

                // eslint-disable-next-line no-shadow
                for (const { callback, workspace, blocks, flyout, comments } of contextMenuCallbacks) {
                    const injectMenu = !!gesture && (
                        // Workspace
                        (workspace && !block && !gesture.flyout_ && !gesture.startBubble_) ||
                        // Block in workspace
                        (blocks && block && !gesture.flyout_) ||
                        // Block in flyout
                        (flyout && gesture.flyout_) ||
                        // Comments
                        (comments && gesture.startBubble_)
                    );
                    if (injectMenu) {
                        try {
                            items = callback(items, block);
                        } catch (e) {
                            console.error('Error while calling context menu callback: ', e);
                        }
                    }
                }

                oldShow.call(this, event, items, rtl);

                // A menu with no items is hidden again instead of being rendered, and the widget div
                // itself may not be up yet, so the menu element is not always there to decorate.
                const widgetDiv = ScratchBlocks.WidgetDiv.DIV;
                const blocklyContextMenu = widgetDiv && widgetDiv.firstChild;
                if (!blocklyContextMenu) return;
                items.forEach((item, i) => {
                    if (i !== 0 && item.separator) {
                        const itemElt = blocklyContextMenu.children[i];
                        itemElt.style.marginTop = '2px !important';
                        itemElt.classList.add('sa-blockly-menu-item-border');
                        itemElt.style.boxShadow = '0 -1px 0 0 var(--ui-black-transparent)';
                    }
                });
            };
        });
    }

    createEditorContextMenu(callback, options) {
        addContextMenu(this, callback, options);
    }

    copyImage(dataURL) {
        if (!navigator.clipboard.write) {
            return Promise.reject(new Error('Clipboard API not supported'));
        }
        const items = [
            // eslint-disable-next-line no-undef
            new ClipboardItem({
                'image/png': dataURLToBlob(dataURL)
            })
        ];
        return navigator.clipboard.write(items);
    }

    scratchMessage(id) {
        return reduxInstance.state.locales.messages[id];
    }

    scratchClassReady() {
        // they are always ready
        return Promise.resolve();
    }

    scratchClass(...args) {
        const scratchClasses = getScratchClassNames();
        const classes = [];
        for (const arg of args) {
            if (typeof arg === 'string') {
                for (const scratchClass of scratchClasses) {
                    if (scratchClass.startsWith(`${arg}_`) && scratchClass.length === arg.length + 6) {
                        classes.push(scratchClass);
                        break;
                    }
                }
            }
        }
        const options = args[args.length - 1];
        if (typeof options === 'object') {
            const others = Array.isArray(options.others) ? options.others : [options.others];
            for (const className of others) {
                classes.push(className);
            }
        }
        return classes.join(' ');
    }

    get editorMode() {
        return getEditorMode();
    }

    displayNoneWhileDisabled(el, options) {
        el.classList.add(getDisplayNoneWhileDisabledClass(this._id));

        if (options && options.display) {
            el.style.display = options.display;
        }
    }

    get direction() {
        return this.redux.state.locales.isRtl ? 'rtl' : 'ltr';
    }

    createModal(title, { isOpen = false } = {}) {
        window.dispatchEvent(new CustomEvent('modal-opened', { detail: { id: this.id } }));
        return modal.createEditorModal(this, title, { isOpen });
    }

    confirm(...args) {
        return modal.confirm(this, ...args);
    }

    prompt(...args) {
        return modal.prompt(this, ...args);
    }

    // Promise-based dialogs rendered through the GUI's alert stack (the same
    // cards the backpack "clear all" confirmation uses), with the browser's
    // native dialogs as the automatic fallback outside the editor.
    //   tab.showConfirm({content, confirmLabel?, cancelLabel?, level?}) -> Promise<boolean>
    //   tab.showPrompt({content, inputValue?, ...}) -> Promise<string|null>
    //   tab.showAlert({content, okLabel?, level?}) -> Promise<void>
    // `content` is a plain string; it is rendered as the card's message.
    showConfirm(options = {}) {
        return guiConfirm(options);
    }

    showPrompt(options = {}) {
        return guiPrompt(options);
    }

    showAlert(options = {}) {
        return guiAlert(options);
    }

    recolorable() {
        // this is some pretty awful code that makes a *lot* of assumptions about how addons work

        const image = document.createElement('img');

        let svg = '';
        const updateRealSrc = () => {
            const newSrc = svg.replace(/#855cd6/gi, window.Recolor.primary);
            const nativeSrcSetter = Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype, 'src').set;
            nativeSrcSetter.call(image, `data:image/svg+xml;,${encodeURIComponent(newSrc)}`);
        };

        Object.defineProperty(image, 'src', {
            get: () => {
                // return the 'original' source, roughly
                if (!svg) return '';
                return `data:image/svg+xml;,${encodeURIComponent(svg)}`;
            },
            set: newSrc => {
                // we assume it is a base64-encoded data: URI that is supported by atob()
                const base64 = newSrc.split(';base64,')[1];
                svg = atob(base64);
                updateRealSrc();
            }
        });

        // this leaks memory if an addon creates these disposably
        AddonHooks.recolorCallbacks.push(updateRealSrc);

        return image;
    }
}

class Settings extends EventTargetShim {
    constructor(addonId, manifest) {
        super();
        this._addonId = addonId;
        this._manifest = manifest;
    }

    get(id) {
        return SettingsStore.getAddonSetting(this._addonId, id);
    }
}

class Self extends EventTargetShim {
    constructor(id, getResource) {
        super();
        this.id = id;
        this.disabled = false;
        this.getResource = getResource;
    }
}

class AddonRunner {
    constructor(id) {
        AddonRunner.instances.push(this);
        const manifest = addons[id];

        this.id = id;
        this.manifest = manifest;
        this.messageCache = {};
        this.loading = true;
        // What `run()` is currently waiting on. Only ever read by the diagnostic hook, but it is the
        // one thing that separates "still downloading its chunk" from "stuck forever" when a page
        // shows up with its addons missing.
        this.stage = 'created';
        this.startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
        // `stage` is overwritten with 'done' as soon as the editor-only wait is
        // registered, so keep separate flags for the two reasons a script may
        // legitimately not have run yet.
        this.scriptWait = false;
        this.scriptSkipped = 0;

        /**
         * @type {Record<string, unknown>}
         */
        this.resources = null;

        this.publicAPI = {
            global: typeof globalThis !== 'undefined' ? globalThis : window,
            console,
            addon: {
                tab: new Tab(id),
                settings: new Settings(id, manifest),
                self: new Self(id, this.getResource.bind(this)),
                // Merged addon locale map (en + current locale), keyed by
                // `addon-id/key`. Exposed so addons can feed their React
                // <IntlProvider> with real translations instead of an empty map.
                messages: addonMessages
            },
            msg: this.msg.bind(this),
            safeMsg: this.safeMsg.bind(this)
        };
    }

    _msg(key, vars, handler) {
        const namespacedKey = key.startsWith('/') ? key.substring(1) : `${this.id}/${key}`;
        if (this.messageCache[namespacedKey]) {
            return this.messageCache[namespacedKey].format(vars);
        }
        let translation = addonMessages[namespacedKey];
        if (!translation) {
            return namespacedKey;
        }
        if (handler) {
            translation = handler(translation);
        }
        const messageFormat = new IntlMessageFormat(translation, language);
        this.messageCache[namespacedKey] = messageFormat;
        return messageFormat.format(vars);
    }

    msg(key, vars) {
        return this._msg(key, vars, null);
    }

    safeMsg(key, vars) {
        return this._msg(key, vars, escapeHTML);
    }

    getResource(path) {
        const withoutSlash = path.substring(1);
        const url = this.resources[withoutSlash];
        if (typeof url !== 'string') {
            throw new Error(`Unknown asset: ${path}`);
        }
        return url;
    }

    updateAllStyles() {
        conditionalStyles.updateAll();
        this.updateCssVariables();
    }

    updateCssVariables() {
        const addonId = kebabCaseToCamelCase(this.id);

        if (this.manifest.settings) {
            for (const setting of this.manifest.settings) {
                const settingId = setting.id;
                const cssProperty = `--${addonId}-${kebabCaseToCamelCase(settingId)}`;
                const value = this.publicAPI.addon.settings.get(settingId);
                document.documentElement.style.setProperty(cssProperty, value);
            }
        }

        if (this.manifest.customCssVariables) {
            for (const variable of this.manifest.customCssVariables) {
                const name = variable.name;
                const cssProperty = `--${addonId}-${name}`;
                const value = variable.value;
                const evaluated = this.evaluateCustomCssVariable(value);
                document.documentElement.style.setProperty(cssProperty, evaluated);
            }
        }
    }

    evaluateCustomCssVariable(variable) {
        if (typeof variable !== 'object' || variable === null) {
            return variable;
        }
        switch (variable.type) {
            case 'alphaBlend': {
                const opaqueSource = this.evaluateCustomCssVariable(variable.opaqueSource);
                const transparentSource = this.evaluateCustomCssVariable(variable.transparentSource);
                return textColorHelpers.alphaBlend(opaqueSource, transparentSource);
            }
            case 'alphaThreshold': {
                const source = this.evaluateCustomCssVariable(variable.source);
                const alpha = textColorHelpers.parseHex(source).a;
                const threshold = this.evaluateCustomCssVariable(variable.threshold) || 0.5;
                if (alpha >= threshold) {
                    return this.evaluateCustomCssVariable(variable.opaque);
                }
                return this.evaluateCustomCssVariable(variable.transparent);
            }
            case 'brighten': {
                const source = this.evaluateCustomCssVariable(variable.source);
                return textColorHelpers.brighten(source, variable);
            }
            case 'makeHsv': {
                const h = this.evaluateCustomCssVariable(variable.h);
                const s = this.evaluateCustomCssVariable(variable.s);
                const v = this.evaluateCustomCssVariable(variable.v);
                return textColorHelpers.makeHsv(h, s, v);
            }
            case 'map': {
                return variable.options[this.evaluateCustomCssVariable(variable.source)];
            }
            case 'multiply': {
                const hex = this.evaluateCustomCssVariable(variable.source);
                return textColorHelpers.multiply(hex, variable);
            }
            case 'recolorFilter': {
                const source = this.evaluateCustomCssVariable(variable.source);
                return textColorHelpers.recolorFilter(source);
            }
            case 'settingValue': {
                return this.publicAPI.addon.settings.get(variable.settingId);
            }
            case 'ternary': {
                const condition = this.evaluateCustomCssVariable(variable.source);
                return this.evaluateCustomCssVariable(condition ? variable.true : variable.false);
            }
            case 'textColor': {
                const hex = this.evaluateCustomCssVariable(variable.source);
                const black = this.evaluateCustomCssVariable(variable.black);
                const white = this.evaluateCustomCssVariable(variable.white);
                const threshold = this.evaluateCustomCssVariable(variable.threshold);
                return textColorHelpers.textColor(hex, black, white, threshold);
            }
        }
        console.warn(`Unknown customCssVariable`, variable);
        return '#000000';
    }

    settingsChanged() {
        note(this.id, 'settings-changed', 'refresh styles + dispatch change');
        try {
            this.updateAllStyles();
            this.publicAPI.addon.settings.dispatchEvent(new CustomEvent('change'));
        } catch (error) {
            noteError(this.id, 'settingsChanged', error);
        }
    }

    dynamicEnable() {
        if (this.loading) {
            note(this.id, 'dynamic-enable-skipped', `still loading @${this.stage}`);
            return;
        }

        // This order is important. We need to update styles before calling the addon's dynamic
        // toggle event. We also need to update `disabled` before we can update styles because
        // the ConditionalStyle callbacks are implemented using the API.
        note(this.id, 'dynamic-enable', '');
        try {
            this.publicAPI.addon.self.disabled = false;
            this.updateAllStyles();
            this.publicAPI.addon.self.dispatchEvent(new CustomEvent('reenabled'));
        } catch (error) {
            noteError(this.id, 'dynamicEnable', error);
        }
    }

    dynamicDisable() {
        if (this.loading) {
            note(this.id, 'dynamic-disable-skipped', `still loading @${this.stage}`);
            return;
        }

        // See comment in dynamicEnable().
        note(this.id, 'dynamic-disable', '');
        try {
            this.publicAPI.addon.self.disabled = true;
            this.updateAllStyles();
            this.publicAPI.addon.self.dispatchEvent(new CustomEvent('disabled'));
        } catch (error) {
            noteError(this.id, 'dynamicDisable', error);
        }
    }

    async run() {
        // Nothing below is safe before redux exists: `addon.tab.waitForElement` reads
        // `reduxInstance.state` for its reduxCondition, `addon.tab.editorMode` reads the mode, and
        // several userscripts read the VM off the state. Awaited here rather than relied on, so a
        // chunk that arrived before the first render starts its addons just as correctly as one
        // that arrived after.
        this.stage = 'store';
        note(this.id, 'stage', 'store');
        await whenStoreReady();

        this.stage = 'entry';
        note(this.id, 'stage', 'entry (dynamic import)');
        const mod = await addonEntries[this.id]();
        this.resources = mod.resources;
        note(this.id, 'entry-loaded', `resources: ${Object.keys(this.resources || {}).join(', ') || '(none)'}`);

        if (!this.manifest.noTranslations) {
            this.stage = 'translations';
            note(this.id, 'stage', 'translations');
            await addonMessagesPromise;
        }

        this.stage = 'styles';
        note(this.id, 'stage', 'styles');

        // Multiply by big number because the first userstyle is + 0, second is + 1, third is + 2, etc.
        // This number just has to be larger than the maximum number of userstyles in a single addon.
        const baseStylePrecedence = getPrecedence(this.id) * 100;

        if (this.manifest.userstyles) {
            for (let i = 0; i < this.manifest.userstyles.length; i++) {
                const userstyle = this.manifest.userstyles[i];
                const userstylePrecedence = baseStylePrecedence + i;
                const userstyleCondition = () => (
                    !this.publicAPI.addon.self.disabled &&
                    SettingsStore.evaluateCondition(this.id, userstyle.if)
                );

                try {
                    let sheets = 0;
                    for (const [moduleId, cssText] of this.resources[userstyle.url]) {
                        const sheet = conditionalStyles.create(moduleId, cssText);
                        sheet.addDependent(this.id, userstylePrecedence, userstyleCondition);
                        sheets++;
                    }
                    note(this.id, 'style-installed', `${userstyle.url}: ${sheets} sheet(s)`);
                } catch (error) {
                    // A hand-written _runtime_entry.js with a bare CSS import makes
                    // resources[url] a string, and `for...of` over it used to abort the
                    // whole addon with no visible reason. Keep the rest of the addon alive.
                    noteError(this.id, `userstyle ${userstyle.url}`, error);
                    console.error(`[addons] ${this.id}: userstyle failed`, error);
                }
            }

        }

        const disabledCSS = `.${getDisplayNoneWhileDisabledClass(this.id)}{display:none !important;}`;
        const disabledStylesheet = conditionalStyles.create(`_disabled/${this.id}`, disabledCSS);
        disabledStylesheet.addDependent(this.id, baseStylePrecedence, () => this.publicAPI.addon.self.disabled);

        this.updateCssVariables();

        // Styles above are installed unconditionally: they are CSS toggled by a condition, and a page
        // can be styled without an editor existing. The scripts are the part that assumes one
        // (workspace, toolbox, paint editor), which is what `editorOnly` is really about -- so only
        // they wait.
        //
        // Waiting for the editor *before* both used to be the whole of `run()` for those addons, and
        // index.html starts in player mode: 52 of the 62 enabled addons therefore never started on a
        // first visit at all. No styles, no scripts, a page that looked like every addon was off.
        // They only came up if the user opened the editor once, and the styles installed during that
        // visit stay installed -- which is why the page suddenly looked right after going to the
        // source and back. Deferring only the scripts keeps that (they still get the editor they
        // expect) while the page is styled from its first frame.
        const runUserscripts = () => {
            if (!this.manifest.userscripts) {
                note(this.id, 'scripts', 'none declared');
                return;
            }
            for (const userscript of this.manifest.userscripts) {
                let conditionOk = false;
                try {
                    // evaluateCondition(addonId, condition) -- passing only the
                    // condition made every `if.settings` check throw "Unknown addon"
                    // and silently skip the userscript.
                    conditionOk = SettingsStore.evaluateCondition(this.id, userscript.if);
                } catch (error) {
                    noteError(this.id, `condition ${userscript.url}`, error);
                    continue;
                }
                if (!conditionOk) {
                    this.scriptSkipped++;
                    note(this.id, 'script-skipped', `${userscript.url}: condition is false`);
                    continue;
                }
                try {
                    this.resources[userscript.url](this.publicAPI);
                    scriptRunCounts[this.id] = (scriptRunCounts[this.id] || 0) + 1;
                    note(this.id, 'script-ran', userscript.url);
                } catch (error) {
                    noteError(this.id, `userscript ${userscript.url}`, error);
                    console.error(`[addons] ${this.id}: userscript failed`, error);
                }
            }
        };

        this.stage = 'scripts';
        note(this.id, 'stage', 'scripts');
        if (this.manifest.editorOnly) {
            // Returns undefined when the editor is already up, in which case there is nothing to wait
            // for. Deliberately not awaited: `loading` has to drop so the page is not held back by a
            // script that may legitimately wait a long time for the user to open the editor.
            let enteringEditor;
            try {
                enteringEditor = untilInEditor();
            } catch (error) {
                noteError(this.id, 'untilInEditor', error);
            }
            if (enteringEditor) {
                this.stage = 'scripts-waiting-editor';
                this.scriptWait = true;
                note(this.id, 'stage', 'scripts-waiting-editor');
                enteringEditor.then(() => {
                    this.scriptWait = false;
                    runUserscripts();
                }, error => noteError(this.id, 'editor wait', error));
            } else {
                runUserscripts();
            }
        } else {
            runUserscripts();
        }

        this.stage = 'done';
        this.loading = false;
        note(this.id, 'stage', 'done');
    }
}
AddonRunner.instances = [];

// Why an addon never started, keyed by id. `run()` is async and nothing awaited it, so a failure
// used to disappear into an unhandled rejection -- the addon just silently did nothing. Recording
// it keeps the page running and makes the reason visible (see the diagnostic hook at the bottom).
const addonStartErrors = new Map();

/* ------------------------------------------------------------------------- *
 * HyperMimic addon diagnostics
 *
 * `addonsFailed` only covers errors thrown *outside* run(): a userscript that
 * throws inside its own try/catch, a condition that evaluates false, a listener
 * that dies on stale DOM, or a stylesheet whose condition throws are all invisible
 * there. Those are exactly the "toggle is on but nothing happens" cases. Record
 * every one of them in a bounded log so one console call can tell which link of
 * the chain broke. The hooks are exposed on window because event-target.js and
 * settings-store.js are imported by this module and must not import it back.
 * ------------------------------------------------------------------------- */
const DIAG_LOG_LIMIT = 300;
const addonDiagLog = [];
const addonRuntimeErrors = new Map();
// Kept outside the bounded log: a cold start of ~70 addons produces more than
// 300 entries, so deriving "did the script run" from the log itself would make
// early addons look broken after the ring buffer wrapped.
const scriptRunCounts = Object.create(null);

const diagNow = () => Math.round(typeof performance !== 'undefined' ? performance.now() : Date.now());

// Intermittent failures are usually gone by the time someone opens DevTools.
// Snapshot the whole runtime at the moment anything abnormal is recorded, so a
// later `hmAddonLastFault()` still shows the state that produced it.
const FAULT_KINDS = new Set([
    'error', 'listener-error', 'style-condition-error', 'enable-blocked',
    'script-skipped', 'dynamic-enable-skipped', 'dynamic-disable-skipped',
    'unhandled-rejection'
]);
const faultHistory = [];
const captureFault = entry => {
    faultHistory.push({
        t: entry.t,
        trigger: {id: entry.id, kind: entry.kind, detail: entry.detail},
        // Function declaration below is hoisted, so this is safe even when the
        // first note() happens while this module is still evaluating.
        snapshot: addonDiagnosticSnapshot()
    });
    if (faultHistory.length > 10) faultHistory.shift();
};

const note = (id, kind, detail, error) => {
    const entry = {t: diagNow(), id: id || '-', kind, detail: String(detail)};
    if (error) {
        entry.error = error && error.stack ? String(error.stack) : String(error);
    }
    addonDiagLog.push(entry);
    if (addonDiagLog.length > DIAG_LOG_LIMIT) {
        addonDiagLog.splice(0, addonDiagLog.length - DIAG_LOG_LIMIT);
    }
    if (FAULT_KINDS.has(kind)) {
        captureFault(entry);
    }
    return entry;
};

const noteError = (id, phase, error) => {
    const message = error && error.message ? error.message : String(error);
    note(id, 'error', `${phase}: ${message}`, error);
    if (!addonRuntimeErrors.has(id)) addonRuntimeErrors.set(id, []);
    addonRuntimeErrors.get(id).push({
        t: diagNow(),
        phase,
        message,
        stack: error && error.stack ? String(error.stack) : ''
    });
};

if (typeof window !== 'undefined') {
    window.__hmAddonNote = note;
    window.__hmAddonNoteError = noteError;
    // Most addon entry points call an async init() without awaiting it. A throw
    // inside a while(true) wait loop therefore rejects a promise nobody owns:
    // the loop dies, the addon looks switched off, and the console may not even
    // show it. Capture these the same way as synchronous failures.
    window.addEventListener('unhandledrejection', event => {
        const reason = event.reason;
        const message = reason && reason.message ? reason.message : String(reason);
        note('-', 'unhandled-rejection', message, reason);
    });
}

// One promise per addon started at boot, so an entry point can wait for the *addons* rather than
// just for this module. Importing this file only means the runtime exists; the addons themselves
// are dozens of separate chunks and finish seconds later on a cold cache. index.html waits on
// `addonsReady` below to keep its splash up across that gap.
const addonStartups = [];

const runAddon = addonId => {
    const runner = new AddonRunner(addonId);
    note(addonId, 'run-created', `enabledByDefault=${!!addons[addonId].enabledByDefault}`);
    const startup = runner.run().catch(error => {
        addonStartErrors.set(addonId, error);
        noteError(addonId, `start @${runner.stage}`, error);
        console.error(`[addons] ${addonId} failed to start`, error);
    });
    addonStartups.push(startup);
    return runner;
};

SettingsStore.addEventListener('addon-changed', e => {
    const addonId = e.detail.addonId;
    const runner = AddonRunner.instances.find(i => i.id === addonId);
    if (runner) {
        runner.settingsChanged();
    }
    if (e.detail.dynamicEnable) {
        if (runner) {
            runner.dynamicEnable();
        } else {
            runAddon(addonId);
        }
    } else if (e.detail.dynamicDisable) {
        if (runner) {
            runner.dynamicDisable();
        }
    }
});

for (const id of Object.keys(addons)) {
    if (!SettingsStore.getAddonEnabled(id)) {
        continue;
    }
    runAddon(id);
}

/**
 * Resolves once every addon that was enabled at boot has finished starting (or failed to).
 *
 * Distinct from the import promise of this module: evaluating the runtime does not run the addons,
 * each of which is its own chunk. An entry point that wants its first painted frame to already
 * include the addons waits on this. Never rejects -- a broken addon must not hold the page hostage.
 * @type {Promise}
 */
const addonsReady = Promise.all(addonStartups);

/**
 * One-call report of the addon runtime, for diagnosing "the page looks unthemed / a plugin does
 * nothing" without a debugger. Deliberately reads only things that already exist: it never kicks
 * off a load or changes state.
 * @returns {object} counters and per-addon status, safe to log or copy as JSON
 */
function addonDiagnosticSnapshot () {
    const store = AddonHooks.appStateStore;
    const mode = store ? store.getState().scratchGui.mode : null;
    const now = diagNow();
    const runners = new Map(AddonRunner.instances.map(r => [r.id, r]));
    const enabledIds = Object.keys(addons).filter(id => SettingsStore.getAddonEnabled(id));

    // A stylesheet only lists the addons whose condition currently returns true
    // (conditional-style.js writes dataset.addons), so this is the ground truth
    // for "the addon is enabled but its CSS is not applied".
    const styleSheets = Array.from(document.querySelectorAll('.addons-styles > .scratch-addons-style'));
    const styledIds = new Set();
    styleSheets.forEach(el => {
        (el.dataset.addons || '').split(',').forEach(id => {
            if (id) styledIds.add(id);
        });
    });

    const states = enabledIds.map(id => {
        const runner = runners.get(id);
        const manifest = addons[id] || {};
        const runtimeErrors = addonRuntimeErrors.get(id) || [];
        const scriptCount = (manifest.userscripts || []).length;
        const styleCount = (manifest.userstyles || []).length;
        const state = {
            id,
            stage: runner ? runner.stage : 'no-runner',
            ms: runner ? now - runner.startedAt : 0,
            scripts: scriptCount,
            ran: scriptRunCounts[id] || 0,
            waiting: runner ? runner.scriptWait : false,
            skipped: runner ? runner.scriptSkipped : 0,
            styles: styleCount,
            styled: styledIds.has(id),
            errors: runtimeErrors.length + (addonStartErrors.has(id) ? 1 : 0)
        };
        if (manifest.unsupported) {
            state.why = 'manifest declares unsupported';
        } else if (!runner) {
            state.why = 'enabled but no runner was created';
        } else if (addonStartErrors.has(id)) {
            state.why = `start failed @${runner.stage}`;
        } else if (runtimeErrors.length) {
            state.why = runtimeErrors[runtimeErrors.length - 1].message;
        } else if (runner.loading) {
            state.why = `still loading @${runner.stage}`;
        } else if (scriptCount && !state.ran) {
            if (state.waiting) {
                state.why = 'userscript deferred until the editor opens (editorOnly)';
            } else if (state.skipped) {
                state.why = `userscript skipped by if condition (${state.skipped})`;
            } else {
                state.why = 'no userscript ran (missing from chunk?)';
            }
        } else if (styleCount && !state.styled) {
            state.why = 'no active stylesheet for this addon';
        }
        return state;
    });

    return {
        storeReady: !!store,
        mode: mode ? {isPlayerOnly: mode.isPlayerOnly, isFullScreen: mode.isFullScreen, isEmbedded: mode.isEmbedded} : null,
        bodyClasses: document.body.className,
        stylesheets: styleSheets.length,
        language,
        addonsInstalled: Object.keys(addons).length,
        addonsEnabled: enabledIds.length,
        addonsStarted: AddonRunner.instances.length,
        addonsPending: AddonRunner.instances.filter(r => r.loading).length,
        // `id@stage@ms`: which await each unfinished addon is sitting on, and for how long. Call this
        // twice a few seconds apart -- a stage that does not move is a hang, not a slow download.
        addonsLoading: AddonRunner.instances
            .filter(r => r.loading)
            .map(r => `${r.id}@${r.stage}@${Math.round(now - r.startedAt)}`),
        addonsFailed: [...addonStartErrors.keys()],
        failures: [...addonStartErrors.entries()].map(([id, error]) => `${id}: ${error && error.message ? error.message : error}`),
        enabledIds,
        notStarted: enabledIds.filter(id => !runners.has(id)),
        states,
        // editorOnly addons on the project page are waiting by design; listing all
        // ~50 of them as "problems" would bury the real failures.
        problems: states.filter(s => s.why && !s.waiting),
        deferred: states.filter(s => s.waiting),
        runtimeErrors: Array.from(addonRuntimeErrors.entries()).map(([id, errors]) => ({id, errors})),
        recentLog: addonDiagLog.slice(-40)
    };
}

window.hmAddonDebug = addonDiagnosticSnapshot;

/** Last 10 abnormal events, each with the full runtime snapshot at that instant. */
window.hmAddonFaults = () => faultHistory;
/** The most recent fault snapshot, or null when nothing abnormal has happened. */
window.hmAddonLastFault = () => faultHistory[faultHistory.length - 1] || null;

/** Print the bounded event timeline. Pass a count, e.g. hmAddonLog(100). */
window.hmAddonLog = (count = 40) => {
    const entries = addonDiagLog.slice(-Math.max(1, Math.min(count | 0, DIAG_LOG_LIMIT)));
    console.table(entries.map(e => ({
        t: e.t,
        id: e.id,
        kind: e.kind,
        detail: e.detail,
        error: e.error ? e.error.split('\n')[0] : ''
    })));
    return entries;
};

/** One copy-pasteable text report of everything currently broken. */
window.hmAddonReport = () => {
    const s = addonDiagnosticSnapshot();
    const mode = s.mode ? `player=${s.mode.isPlayerOnly} fullscreen=${s.mode.isFullScreen}` : 'no-store';
    const lines = [
        `[HM addons] ${new Date().toLocaleTimeString()} store=${s.storeReady} ${mode} ` +
        `enabled=${s.addonsEnabled} started=${s.addonsStarted} pending=${s.addonsPending} ` +
        `failed=${s.addonsFailed.length} styles=${s.stylesheets} lang=${s.language} ` +
        `deferred=${s.deferred.length}`
    ];
    if (s.addonsFailed.length) {
        lines.push(`start failures (${s.addonsFailed.length}):`);
        s.failures.forEach(f => lines.push(`  - ${f}`));
    }
    if (s.problems.length) {
        lines.push(`problems (${s.problems.length}):`);
        s.problems.forEach(p => lines.push(
            `  - ${p.id}: ${p.why} [stage=${p.stage} scripts=${p.ran}/${p.scripts} css=${p.styled ? 'on' : 'off'} errors=${p.errors}]`
        ));
    } else {
        lines.push('problems: none');
    }
    const errs = s.runtimeErrors.filter(x => x.errors.length);
    if (errs.length) {
        lines.push('runtime errors (last 3 per addon):');
        errs.forEach(x => x.errors.slice(-3).forEach(e => lines.push(`  - ${x.id} @${e.phase}: ${e.message}`)));
    }
    lines.push('Details: hmAddonDebug(); timeline: hmAddonLog(100)');
    const text = lines.join('\n');
    console.log(text);
    return text;
};

export {addonsReady};
