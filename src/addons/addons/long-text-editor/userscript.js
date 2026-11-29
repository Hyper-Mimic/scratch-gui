import SettingsStore from '../../settings-store-singleton.js';

export default async function ({addon, msg}) {
    const Blockly = await addon.tab.traps.getBlockly();
    if (!Blockly || !Blockly.WidgetDiv || !Blockly.FieldTextInput) return;

    const originalWidgetShow = Blockly.WidgetDiv.show;
    const originalWidgetHide = Blockly.WidgetDiv.hide;
    const originalReposition = Blockly.WidgetDiv.repositionForWindowResize;
    const originalResizeEditor = Blockly.FieldTextInput.prototype.resizeEditor_;
    const PENDING_CLASS = 'hm-long-text-pending';
    const CLIP_X_CLASS = 'hm-long-text-clip-x';
    // Fade only: the panel appears at its final rect, so no oversized field-
    // sized frame ever enters the layout and no horizontal scrollbar can flash.
    const FADE_TRANSITION = 'opacity 0.14s ease';
    // Maximizing / restoring changes left/top/width/height, which FADE_TRANSITION
    // deliberately does not animate. Give those two operations their own rect
    // transition so they still glide instead of snapping.
    const RECT_TRANSITION = 'left 0.22s cubic-bezier(0.2, 0.8, 0.3, 1), ' +
        'top 0.22s cubic-bezier(0.2, 0.8, 0.3, 1), ' +
        'width 0.22s cubic-bezier(0.2, 0.8, 0.3, 1), ' +
        'height 0.22s cubic-bezier(0.2, 0.8, 0.3, 1)';
    const MIN_WIDTH = 320;
    const MIN_HEIGHT = 180;
    const DEFAULT_WIDTH = 640;
    const DEFAULT_HEIGHT = 420;
    const MAXIMIZE_PATH = 'M6.2 2.8H2.8v3.4 M9.8 13.2h3.4V9.8';
    const RESTORE_PATH = 'M2.8 6.2h3.4V2.8 M13.2 9.8H9.8v3.4';
    const CLOSE_MS = 140;
    let active = null;
    let closeToken = 0;
    // Blockly.WidgetDiv.show() force-clears the previous widget via hide(true).
    // That nested hide must not cancel the overflow clip installed by show().
    let insideWidgetShow = false;

    // The panel header inherits white from the normal theme. editor-theme3 owns
    // the block text color when enabled (its four modes map to white/black just
    // like its uncoloredTextColor()); otherwise fall back to high-contrast blocks.
    const titleColor = () => {
        try {
            if (SettingsStore.getAddonEnabled('editor-theme3')) {
                const mode = SettingsStore.getAddonSetting('editor-theme3', 'text');
                if (mode === 'white' || mode === 'colorOnBlack') return '#ffffff';
                if (mode === 'black' || mode === 'colorOnWhite') return '#000000';
            }
        } catch (e) {
            // addon not loaded (yet) or setting missing -- fall back to the GUI theme
        }
        try {
            const state = addon.tab.redux && addon.tab.redux.state;
            const theme = state && state.scratchGui && state.scratchGui.theme && state.scratchGui.theme.theme;
            if (theme && theme.blocks === 'high-contrast') return '#000000';
        } catch (e) {
            // redux not ready
        }
        return null;
    };

    // The panel starts from the native field's position/size, which can stick
    // past the right edge when the field is long and the workspace is zoomed
    // in. That oversized first frame gives the page a horizontal scrollbar that
    // then shrinks away as the panel animates in. Suppress overflow only while
    // that transition runs (plus one frame of slack for layout to settle), and
    // restore the page's normal horizontal scrolling the moment it ends.
    let clipXTimer = 0;
    const clipXDuringAnimation = () => {
        const root = document.documentElement;
        clearTimeout(clipXTimer);
        root.classList.add(CLIP_X_CLASS);
        clipXTimer = setTimeout(() => {
            clipXTimer = 0;
            root.classList.remove(CLIP_X_CLASS);
        }, CLOSE_MS + 40);
    };
    const stopClipX = () => {
        clearTimeout(clipXTimer);
        clipXTimer = 0;
        document.documentElement.classList.remove(CLIP_X_CLASS);
    };

    // Some addons rebuild a block (procedures_declaration.updateDisplay_()) while
    // its field still owns WidgetDiv. Blockly leaves the disposed field in
    // owner_, then hide()/repositionForWindowResize() dereference
    // sourceBlock_.workspace / .rendered and throw. Clear that stale owner here
    // so one bad addon cannot break every WidgetDiv consumer.
    const clearStaleWidgetOwner = () => {
        const owner = Blockly.WidgetDiv.owner_;
        if (!owner || owner.sourceBlock_ != null) return false;
        if (Blockly.WidgetDiv.disposeAnimationTimer_) {
            clearTimeout(Blockly.WidgetDiv.disposeAnimationTimer_);
            Blockly.WidgetDiv.disposeAnimationTimer_ = null;
        }
        Blockly.WidgetDiv.dispose_ = null;
        Blockly.WidgetDiv.disposeAnimationFinished_ = null;
        Blockly.WidgetDiv.owner_ = null;
        if (typeof Blockly.WidgetDiv.hideAndClearDom_ === 'function') {
            Blockly.WidgetDiv.hideAndClearDom_();
        }
        return true;
    };

    const getThreshold = () => {
        try {
            const value = Number(addon.settings.get('threshold'));
            return Number.isFinite(value) && value >= 0 ? value : 0;
        } catch (e) {
            return 0;
        }
    };

    const isPlainTextField = field => {
        if (!(field instanceof Blockly.FieldTextInput)) return false;
        const subclasses = [
            Blockly.FieldNumber,
            Blockly.FieldAngle,
            Blockly.FieldDropdown,
            Blockly.FieldTextDropdown,
            Blockly.FieldVariable,
            Blockly.FieldProcedure
        ];
        return !subclasses.some(Type => Type && field instanceof Type);
    };

    const shouldOpen = field => {
        if (addon.self.disabled || !isPlainTextField(field)) return false;
        const threshold = getThreshold();
        if (threshold === 0) return true;
        const value = field.getValue();
        return String(value == null ? '' : value).length >= threshold;
    };

    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    };

    const svgButton = (className, title, path) => {
        const button = el('div', `blocklyFieldPanelBtn ${className}`);
        button.title = title;
        button.innerHTML = `<svg width="14" height="14" viewBox="0 0 16 16"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        return button;
    };

    const getFieldMetrics = field => {
        const workspace = field.sourceBlock_ && field.sourceBlock_.workspace;
        const scale = (workspace && workspace.scale) || 1;
        const size = field.getSize ? field.getSize() : (field.size_ || {width: 120, height: 24});
        return {scale, width: size.width * scale, height: size.height * scale};
    };

    const applyRect = (panel, rect) => {
        panel.style.left = `${rect.left}px`;
        panel.style.top = `${rect.top}px`;
        panel.style.width = `${rect.width}px`;
        panel.style.height = `${rect.height}px`;
    };

    const readRect = panel => ({
        left: parseFloat(panel.style.left) || 0,
        top: parseFloat(panel.style.top) || 0,
        width: parseFloat(panel.style.width) || DEFAULT_WIDTH,
        height: parseFloat(panel.style.height) || DEFAULT_HEIGHT
    });

    const getFieldRect = field => {
        const xy = field.getAbsoluteXY_ ? field.getAbsoluteXY_() : {x: 0, y: 0};
        const {width, height} = getFieldMetrics(field);
        return {
            left: xy.x,
            top: xy.y,
            width: Math.max(24, width),
            height: Math.max(24, height)
        };
    };

    const getViewport = () => {
        const scrollX = window.scrollX || window.pageXOffset || 0;
        const scrollY = window.scrollY || window.pageYOffset || 0;
        return {
            left: scrollX + 8,
            top: scrollY + 8,
            right: scrollX + window.innerWidth - 8,
            bottom: scrollY + window.innerHeight - 8
        };
    };

    const getBlockRect = field => {
        const block = field.sourceBlock_;
        const root = block && block.getSvgRoot && block.getSvgRoot();
        if (!root || !root.getBoundingClientRect) return null;
        const rect = root.getBoundingClientRect();
        const scrollX = window.scrollX || window.pageXOffset || 0;
        const scrollY = window.scrollY || window.pageYOffset || 0;
        return {
            left: rect.left + scrollX,
            top: rect.top + scrollY,
            right: rect.right + scrollX,
            bottom: rect.bottom + scrollY
        };
    };

    const getWorkspaceRect = field => {
        const workspace = field.sourceBlock_ && field.sourceBlock_.workspace;
        const injection = workspace && workspace.getInjectionDiv && workspace.getInjectionDiv();
        if (!injection || !injection.getBoundingClientRect) return null;
        const rect = injection.getBoundingClientRect();
        const scrollX = window.scrollX || window.pageXOffset || 0;
        const scrollY = window.scrollY || window.pageYOffset || 0;
        return {
            left: rect.left + scrollX,
            top: rect.top + scrollY,
            width: rect.width,
            height: rect.height
        };
    };

    const getBlockColour = field => {
        const block = field.sourceBlock_;
        if (!block) return null;
        let target = block;
        if (block.isShadow() && block.parentBlock_) {
            const utils = Blockly.scratchBlocksUtils;
            if (!utils || !utils.isShadowArgumentReporter || !utils.isShadowArgumentReporter(block)) {
                target = block.parentBlock_;
            }
        }
        return target.getColour ? target.getColour() : null;
    };

    const shadeColour = (colour, factor) => {
        const match = /^#?([0-9a-f]{6})$/i.exec(String(colour || '').trim());
        if (!match) return colour;
        const value = parseInt(match[1], 16);
        const channels = [value >> 16, (value >> 8) & 255, value & 255];
        return `rgb(${channels.map(c => Math.max(0, Math.min(255, Math.round(c * factor)))).join(', ')})`;
    };

    const clampLeft = (left, width, viewport) =>
        Math.max(viewport.left, Math.min(left, viewport.right - width));

    const chooseTop = (block, height, viewport) => {
        if (!block) return viewport.top;
        const below = block.bottom + 8;
        const above = block.top - height - 8;
        if (below + height <= viewport.bottom) return below;
        if (above >= viewport.top) return above;
        // Neither side fits fully. Stay completely outside the block; overflowing
        // the viewport is preferable to covering the source block.
        return below;
    };

    const getPanelRect = (field, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) => {
        const {left} = getFieldRect(field);
        const viewport = getViewport();
        return {
            left: clampLeft(left, width, viewport),
            top: chooseTop(getBlockRect(field), height, viewport),
            width,
            height
        };
    };

    const addResizeGrips = (panel, getField) => {
        ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].forEach(axis => {
            const grip = el('div', `blocklyFieldPanelGrip blocklyFieldPanelGrip-${axis}`);
            grip.dataset.axis = axis;
            grip.setAttribute('aria-hidden', 'true');
            grip.addEventListener('pointerdown', e => {
                const field = getField();
                if (!field) return;
                e.preventDefault();
                e.stopPropagation();
                panel.style.transition = 'none';
                const start = {x: e.clientX, y: e.clientY, ...readRect(panel)};
                const onMove = ev => {
                    const dx = ev.clientX - start.x;
                    const dy = ev.clientY - start.y;
                    const viewport = getViewport();
                    const fixedRight = start.left + start.width;
                    const fixedBottom = start.top + start.height;
                    let {left, top, width, height} = start;

                    // Resizing may cover the source block / field; only the viewport
                    // is a hard boundary. Fixed edges stay put so the panel never
                    // grows backwards past the edge being dragged.
                    if (axis.includes('e')) {
                        width = Math.max(MIN_WIDTH, start.width + dx);
                        width = Math.min(width, Math.max(1, viewport.right - left));
                    }
                    if (axis.includes('w')) {
                        width = Math.max(MIN_WIDTH, start.width - dx);
                        left = Math.max(viewport.left, fixedRight - width);
                        width = Math.max(1, fixedRight - left);
                    }

                    if (axis.includes('s')) {
                        height = Math.max(MIN_HEIGHT, start.height + dy);
                        height = Math.min(height, Math.max(1, viewport.bottom - top));
                    }
                    if (axis.includes('n')) {
                        height = Math.max(MIN_HEIGHT, start.height - dy);
                        top = Math.max(viewport.top, fixedBottom - height);
                        height = Math.max(1, fixedBottom - top);
                    }

                    applyRect(panel, {left, top, width, height});
                };
                const onUp = () => {
                    panel.style.transition = FADE_TRANSITION;
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    window.removeEventListener('pointercancel', onUp);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
                window.addEventListener('pointercancel', onUp);
            });
            panel.appendChild(grip);
        });
    };

    const openPanel = field => {
        if (!shouldOpen(field)) return;
        const panel = Blockly.WidgetDiv.DIV;
        if (!panel) return;
        panel.classList.remove(PENDING_CLASS);
        if (active && active.field === field) return;
        clipXDuringAnimation();

        const nativeInput = Blockly.FieldTextInput.htmlInput_;
        // The native input's workspace listener would keep resizing the widget back to a
        // one-line field. Drop it before replacing the widget contents.
        if (nativeInput && nativeInput.onWorkspaceChangeWrapper_ && field.workspace_) {
            field.workspace_.removeChangeListener(nativeInput.onWorkspaceChangeWrapper_);
        }

        panel.innerHTML = '';
        panel.className = 'blocklyWidgetDiv fieldTextInput blocklyFieldPanel';
        panel.style.display = 'block';
        // Pending CSS pins the native editor with position:fixed; our panel is
        // positioned in document coordinates and must go back to absolute.
        panel.style.position = 'absolute';
        panel.style.transition = 'none';
        panel.style.transform = 'none';
        panel.style.marginLeft = '0px';
        panel.style.marginTop = '0px';
        panel.style.borderRadius = '10px';
        panel.style.boxShadow = '';
        panel.style.opacity = '0';
        // Place the panel at its final rect immediately. Only opacity animates,
        // so there is no field-sized (oversized, off-viewport) frame.
        const finalRect = getPanelRect(field);
        applyRect(panel, finalRect);

        const initialValue = String(field.getValue() == null ? '' : field.getValue());

        const header = el('div', 'blocklyFieldPanelHeader');
        const blockColour = getBlockColour(field);
        if (blockColour) {
            header.style.background = `linear-gradient(${shadeColour(blockColour, 1.08)}, ${blockColour})`;
            header.style.borderBottomColor = shadeColour(blockColour, 0.8);
        }
        // field.name 在多数 Scratch 文本字段里只是 "TEXT"，对用户没有信息量。
        // 改成显示正在编辑的内容预览，空字段退回「编辑文本」；悬停仍可看字段名。
        const getTitlePreview = value => {
            const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
            if (!text) return msg('title');
            return text.length > 40 ? `${text.slice(0, 40)}…` : text;
        };
        const title = el('span', 'blocklyFieldPanelTitle', getTitlePreview(initialValue));
        const titleColorValue = titleColor();
        if (titleColorValue) title.style.color = titleColorValue;
        title.title = field.name || msg('title');
        const actions = el('div', 'blocklyFieldPanelActions');
        const maxBtn = svgButton('blocklyFieldPanelBtnMax', msg('maximize'), MAXIMIZE_PATH);
        const closeBtn = svgButton('blocklyFieldPanelBtnClose', msg('close'), 'M4.4 4.4 11.6 11.6 M11.6 4.4 4.4 11.6');
        // The SVG uses stroke="currentColor", so the same four-mode color as the
        // title drives both header icons too.
        if (titleColorValue) {
            maxBtn.style.color = titleColorValue;
            closeBtn.style.color = titleColorValue;
        }
        // The native field input commits the current value when its widget is
        // hidden, so the X button behaves like Enter (done), not Escape.
        closeBtn.addEventListener('click', () => {
            if (active && active.close) active.close();
        });
        actions.appendChild(maxBtn);
        actions.appendChild(closeBtn);
        header.appendChild(title);
        header.appendChild(actions);

        // Drag the panel by its header. Buttons keep their own click behaviour.
        header.addEventListener('pointerdown', e => {
            if (e.button !== 0 || !active || active.field !== field || active.closing) return;
            if (active.maximized) return; // fullscreen panel stays where it is
            if (e.target && e.target.closest && e.target.closest('.blocklyFieldPanelBtn')) return;
            e.preventDefault();

            panel.classList.add('hm-long-text-dragging');
            panel.style.transition = 'none';
            const start = {x: e.clientX, y: e.clientY, ...readRect(panel)};
            const onMove = ev => {
                const dx = ev.clientX - start.x;
                const dy = ev.clientY - start.y;
                const viewport = getViewport();
                // The user is free to drag the panel over the source block / field.
                const left = Math.max(viewport.left, Math.min(start.left + dx, viewport.right - start.width));
                const top = Math.max(viewport.top, Math.min(start.top + dy, viewport.bottom - start.height));
                applyRect(panel, {left, top, width: start.width, height: start.height});
            };
            const onUp = () => {
                panel.classList.remove('hm-long-text-dragging');
                panel.style.transition = FADE_TRANSITION;
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
                if (!active || active.field !== field) return;
                const rect = readRect(panel);
                const anchorRect = getBlockRect(field);
                active.anchorOffset = anchorRect ? {
                    left: rect.left - anchorRect.left,
                    top: rect.top - anchorRect.top
                } : null;
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
            window.addEventListener('pointercancel', onUp);
        });

        const search = el('div', 'blocklyFieldPanelSearch');
        const searchInput = el('input', 'blocklyFieldPanelSearchInput');
        searchInput.type = 'text';
        searchInput.placeholder = msg('find');
        const searchCount = el('span', 'blocklyFieldPanelSearchCount');
        const searchClose = svgButton('blocklyFieldPanelSearchClose', msg('find-close'), 'M4.4 4.4 11.6 11.6 M11.6 4.4 4.4 11.6');
        search.appendChild(searchInput);
        search.appendChild(searchCount);
        search.appendChild(searchClose);

        const scroll = el('div', 'blocklyFieldEditorScroll blocklyFieldPanelScroll');
        const gutter = el('div', 'blocklyFieldPanelGutter');
        const mirror = el('div', 'blocklyFieldPanelMirror');
        mirror.setAttribute('aria-hidden', 'true');
        const textarea = el('textarea', 'blocklyHtmlInput blocklyHtmlTextarea');
        textarea.rows = 1;
        textarea.wrap = 'soft';
        textarea.spellcheck = false;
        textarea.value = initialValue;
        textarea.placeholder = msg('placeholder');
        const spacer = el('div', 'blocklyFieldPanelSpacer');
        scroll.appendChild(gutter);
        scroll.appendChild(mirror);
        scroll.appendChild(textarea);
        scroll.appendChild(spacer);

        const status = el('div', 'blocklyFieldPanelStatus');
        const position = el('span', 'blocklyFieldPanelPos');
        const hint = el('span', 'blocklyFieldPanelHint', msg('hint'));
        status.appendChild(position);
        status.appendChild(hint);

        panel.appendChild(header);
        panel.appendChild(search);
        panel.appendChild(scroll);
        panel.appendChild(status);

        // Stub wrappers keep Scratch's original widgetDispose_ from dereferencing
        // the native input's event bindings after we replaced it.
        textarea.defaultValue = initialValue;
        textarea.oldValue_ = initialValue;
        textarea.onKeyDownWrapper_ = [];
        textarea.onKeyUpWrapper_ = [];
        textarea.onKeyPressWrapper_ = [];
        textarea.onInputWrapper_ = [];
        textarea.onWorkspaceChangeWrapper_ = () => {};
        Blockly.FieldTextInput.htmlInput_ = textarea;

        const updateStatus = () => {
            const value = textarea.value;
            const caret = textarea.selectionStart == null ? value.length : textarea.selectionStart;
            const before = value.slice(0, caret).split('\n');
            const lines = value.split('\n');
            position.textContent = msg('position', {
                line: before.length,
                column: before[before.length - 1].length + 1,
                lines: lines.length,
                chars: value.length,
            });
            mirror.textContent = value;
            title.textContent = getTitlePreview(value);
        };

        let searchVisible = false;
        const setSearchVisible = visible => {
            searchVisible = visible;
            search.classList.toggle('open', searchVisible);
            if (searchVisible) searchInput.focus();
            else searchCount.textContent = '';
        };
        const runSearch = () => {
            const needle = searchInput.value;
            if (!needle) {
                searchCount.textContent = '';
                return;
            }
            const lower = textarea.value.toLowerCase();
            const target = needle.toLowerCase();
            let count = 0;
            let first = -1;
            let index = lower.indexOf(target);
            while (index !== -1) {
                count += 1;
                if (first === -1) first = index;
                index = lower.indexOf(target, index + target.length);
            }
            searchCount.textContent = count ? `1/${count}` : '0/0';
            if (first !== -1) {
                textarea.focus();
                textarea.setSelectionRange(first, first + needle.length);
            }
        };
        searchInput.addEventListener('input', runSearch);
        searchInput.addEventListener('keydown', e => {
            e.stopPropagation();
            if (e.key === 'Escape') {
                e.preventDefault();
                setSearchVisible(false);
                textarea.focus();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                runSearch();
            }
        });
        searchClose.addEventListener('click', () => {
            setSearchVisible(false);
            textarea.focus();
        });
        let restoreRect = null;
        const setMaxBtnPath = d => {
            const path = maxBtn.querySelector('path');
            if (path) path.setAttribute('d', d);
        };
        maxBtn.addEventListener('click', () => {
            // 最大化后 panel 不再锚在字段上，别让弹窗动画的重定位把它拽回去。
            if (active) {
                active.anchorOffset = null;
                active.maximized = true;
            }
            panel.style.transition = RECT_TRANSITION;
            if (restoreRect) {
                setMaxBtnPath(MAXIMIZE_PATH);
                const finalRect = restoreRect;
                applyRect(panel, finalRect);
                restoreRect = null;
                if (active) {
                    const anchorRect = getBlockRect(field);
                    active.anchorOffset = anchorRect ? {
                        left: finalRect.left - anchorRect.left,
                        top: finalRect.top - anchorRect.top
                    } : null;
                    active.maximized = false;
                }
                return;
            }
            restoreRect = readRect(panel);
            setMaxBtnPath(RESTORE_PATH);
            const workspaceRect = getWorkspaceRect(field);
            if (workspaceRect) {
                applyRect(panel, workspaceRect);
                return;
            }
            const viewport = getViewport();
            applyRect(panel, {
                left: viewport.left,
                top: viewport.top,
                width: viewport.right - viewport.left,
                height: viewport.bottom - viewport.top
            });
        });

        let closing = false;
        const close = () => {
            if (closing || !active || active.field !== field) return;
            closing = true;
            if (active) active.closing = true;
            const token = ++closeToken;
            clipXDuringAnimation();
            panel.style.transition = FADE_TRANSITION;
            panel.style.opacity = '0';
            setTimeout(() => {
                if (token !== closeToken) return;
                active = null;
                Blockly.WidgetDiv.hide(true);
            }, CLOSE_MS);
        };
        textarea.addEventListener('input', updateStatus);
        textarea.addEventListener('click', updateStatus);
        textarea.addEventListener('keyup', updateStatus);
        textarea.addEventListener('keydown', e => {
            e.stopPropagation();
            if (e.key === 'Escape') {
                e.preventDefault();
                textarea.value = initialValue;
                close();
            } else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                close();
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
                e.preventDefault();
                setSearchVisible(!searchVisible);
            }
        });

        addResizeGrips(panel, () => !closing && active && active.field === field ? field : null);
        const anchorRect = getBlockRect(field);
        active = {
            field,
            textarea,
            close,
            closing: false,
            maximized: false,
            anchorOffset: anchorRect ? {
                left: finalRect.left - anchorRect.left,
                top: finalRect.top - anchorRect.top,
            } : null,
        };
        requestAnimationFrame(() => {
            if (!active || active.field !== field) return;
            panel.style.transition = FADE_TRANSITION;
            panel.style.opacity = '1';
            applyRect(panel, finalRect);
        });
        updateStatus();
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    };

    // Any hide (click outside, block drag, another widget taking over) destroys
    // the native widget DOM. Clear our state too, otherwise the next click on the
    // same field is mistaken for "already open" and leaves Scratch's single-line
    // input in place.
    Blockly.WidgetDiv.hide = function (optNoAnimate) {
        // Outside clicks / hideChaff call hide() with no argument. Route those
        // through the same animated close as Enter/Escape. show() uses hide(true)
        // to force-clear, and our own finish does too, so those stay immediate.
        if (!optNoAnimate && active && active.close) {
            active.close();
            return;
        }
        closeToken += 1;
        active = null;
        if (!insideWidgetShow) stopClipX();
        const panel = Blockly.WidgetDiv.DIV;
        if (panel) panel.classList.remove(PENDING_CLASS);
        if (clearStaleWidgetOwner()) return;
        return originalWidgetHide.apply(this, arguments);
    };

    // hideChaff() force-clears text-field widgets with hide(true), which bypasses
    // the animated hide above. Run its non-widget cleanup, then animate our panel.
    const originalHideChaff = Blockly.hideChaff;
    Blockly.hideChaff = function () {
        if (active && active.close) {
            if (typeof Blockly.hideChaffInternal_ === 'function') {
                Blockly.hideChaffInternal_.apply(this, arguments);
            }
            active.close();
            return;
        }
        return originalHideChaff.apply(this, arguments);
    };

    // While our panel owns the widget, Scratch's resizeEditor_ must not shrink it
    // back to the one-line field size (window resize / workspace changes call it).
    Blockly.FieldTextInput.prototype.resizeEditor_ = function () {
        if (active && active.field === this) return;
        return originalResizeEditor.apply(this, arguments);
    };

    Blockly.WidgetDiv.show = function () {
        const owner = arguments[0];
        closeToken += 1;
        active = null;
        // The native show() synchronously puts the one-line widget at the
        // field's position. For a long field at high zoom that first frame is
        // already wider than the viewport and flashes a horizontal scrollbar.
        // shouldOpen() only reads the field value / addon state (no DOM), so
        // decide up front and clip BEFORE the widget enters the document.
        const willOpen = shouldOpen(owner);
        if (willOpen) clipXDuringAnimation();
        let result;
        insideWidgetShow = true;
        try {
            result = originalWidgetShow.apply(this, arguments);
        } finally {
            insideWidgetShow = false;
        }
        if (!willOpen) return result;

        // Hide the native one-line widget while showEditor_ sizes and focuses it.
        // Otherwise the user sees Scratch's input animate open before our panel.
        const panel = Blockly.WidgetDiv.DIV;
        if (panel) panel.classList.add(PENDING_CLASS);

        // showEditor_ continues after WidgetDiv.show and calls resizeEditor_ itself;
        // build the panel only after that native sizing pass is finished.
        setTimeout(() => {
            if (Blockly.WidgetDiv.owner_ !== owner) return;
            if (panel) panel.classList.remove(PENDING_CLASS);
            if (!shouldOpen(owner)) return;
            openPanel(owner);
        }, 0);
        return result;
    };

    // 「Make a Block」弹窗打开时，custom-procedures.jsx 会逐帧调用这里让原生的单行
    // 字段编辑器跟着弹窗动画走。原函数把 WidgetDiv 的 height 改回字段高度，而我们的
    // panel 用的就是同一个 DIV —— 展开中的 panel 会被压成截图里的一条扁带。接管期间
    // 只按积木的实际位置平移 panel，尺寸和展开动画都留着。
    Blockly.WidgetDiv.repositionForWindowResize = function () {
        const panel = Blockly.WidgetDiv.DIV;
        if (clearStaleWidgetOwner()) return;
        if (panel && panel.classList.contains(PENDING_CLASS)) return;
        if (!active || !panel || !panel.classList.contains('blocklyFieldPanel')) {
            return originalReposition ? originalReposition.apply(this, arguments) : undefined;
        }
        if (active.closing) return; // 关闭动画自己负责缩回
        if (active.maximized) {
            // Maximized panel tracks the workspace/viewport instead of its field.
            // Follow immediately (no transition) so it stays glued to the edges
            // while the window is being resized.
            panel.style.transition = 'none';
            const workspaceRect = getWorkspaceRect(active.field);
            if (workspaceRect) {
                applyRect(panel, workspaceRect);
            } else {
                const viewport = getViewport();
                applyRect(panel, {
                    left: viewport.left,
                    top: viewport.top,
                    width: viewport.right - viewport.left,
                    height: viewport.bottom - viewport.top
                });
            }
            return;
        }
        const anchor = getBlockRect(active.field);
        if (!anchor || !active.anchorOffset) return;
        const rect = readRect(panel);
        panel.style.transition = FADE_TRANSITION;
        applyRect(panel, {
            left: anchor.left + active.anchorOffset.left,
            top: anchor.top + active.anchorOffset.top,
            width: rect.width,
            height: rect.height,
        });
    };

    addon.self.addEventListener('disabled', () => {
        if (!active) return;
        closeToken += 1;
        const {textarea} = active;
        active = null;
        textarea.value = textarea.defaultValue;
        Blockly.WidgetDiv.hide();
    });
}
