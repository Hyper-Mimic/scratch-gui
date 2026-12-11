/**
 * Workspace background.
 *
 * This used to be the "background" addon. It is now a core feature so the advanced settings
 * modal can offer it without going through the addon system (and without the addon needing to
 * be installed or enabled). The overlay it paints behind the block workspace and the panel in
 * the settings modal both live here.
 *
 * The IndexedDB name is deliberately left as `sa-background`: it is what the addon used, so
 * wallpapers saved before this code moved still show up.
 */

import {defineMessages} from 'react-intl';
import cssModule from '!css-loader?{"esModule":false}!./workspace-background.css';
// Shared with the workspace toolbox's order panel: the checkbox is the same control in both, and
// neither panel's stylesheet should be what decides whether the other one is styled.
import tinyCheckboxCss from '!css-loader?{"esModule":false}!../../css/hm-tiny-checkbox.css';

const STYLE_ELEMENT_ID = 'hm-workspace-background-styles';

const messages = defineMessages({
    'add': {
        defaultMessage: 'Add background image',
        description: 'Button that opens the file picker for a workspace background',
        id: 'hm.workspaceBackground.add'
    },
    'replace': {
        defaultMessage: 'Replace background image',
        description: 'Button that opens the file picker while wallpaper rotation is on',
        id: 'hm.workspaceBackground.replace'
    },
    'disable': {
        defaultMessage: 'Disable',
        description: 'Button that turns the workspace background off',
        id: 'hm.workspaceBackground.disable'
    },
    'background-workspace': {
        defaultMessage: 'Workspace background',
        description: 'Alt text for the workspace background preview',
        id: 'hm.workspaceBackground.previewAlt'
    },
    'background-preview-empty': {
        defaultMessage: 'No wallpaper selected',
        description: 'Placeholder shown when no wallpaper is selected',
        id: 'hm.workspaceBackground.previewEmpty'
    },
    'background-layout': {
        defaultMessage: 'Layout',
        description: 'Label of the workspace background layout setting',
        id: 'hm.workspaceBackground.layout'
    },
    'background-layout-stretch': {
        defaultMessage: 'Stretch',
        description: 'Option of the workspace background layout setting',
        id: 'hm.workspaceBackground.layout.stretch'
    },
    'background-layout-height-priority': {
        defaultMessage: 'Height Priority',
        description: 'Option of the workspace background layout setting',
        id: 'hm.workspaceBackground.layout.heightPriority'
    },
    'background-layout-width-priority': {
        defaultMessage: 'Width Priority',
        description: 'Option of the workspace background layout setting',
        id: 'hm.workspaceBackground.layout.widthPriority'
    },
    'background-layout-fit': {
        defaultMessage: 'Fit',
        description: 'Option of the workspace background layout setting',
        id: 'hm.workspaceBackground.layout.fit'
    },
    'background-blur': {
        defaultMessage: 'Blur',
        description: 'Label of the workspace background blur setting',
        id: 'hm.workspaceBackground.blur'
    },
    'background-opacity': {
        defaultMessage: 'Opacity',
        description: 'Label of the workspace background opacity setting',
        id: 'hm.workspaceBackground.opacity'
    },
    'background-darken': {
        defaultMessage: 'Darken',
        description: 'Label of the workspace background darken setting',
        id: 'hm.workspaceBackground.darken'
    },
    'background-offset-x': {
        defaultMessage: 'Horizontal offset',
        description: 'Label of the workspace background horizontal offset setting',
        id: 'hm.workspaceBackground.offsetX'
    },
    'background-offset-y': {
        defaultMessage: 'Vertical offset',
        description: 'Label of the workspace background vertical offset setting',
        id: 'hm.workspaceBackground.offsetY'
    },
    'rotation-enable': {
        defaultMessage: 'Enable wallpaper rotation',
        description: 'Label of the wallpaper rotation toggle',
        id: 'hm.workspaceBackground.rotationEnable'
    },
    'rotation-interval': {
        defaultMessage: 'Interval (minutes): ',
        description: 'Label of the wallpaper rotation interval setting',
        id: 'hm.workspaceBackground.rotationInterval'
    },
    'rotate-now': {
        defaultMessage: 'Rotate now',
        description: 'Button that switches to the next wallpaper immediately',
        id: 'hm.workspaceBackground.rotateNow'
    },
    'animation-duration': {
        defaultMessage: 'Animation Duration (ms)',
        description: 'Label of the wallpaper transition duration setting',
        id: 'hm.workspaceBackground.animationDuration'
    }
});

// Only the workspace-background half of the addon's defaults; the modal-background keys went
// away with the addon.
const DEFAULT_SETTINGS = {
    WorkSpaceBGBlur: 2,
    WorkSpaceBGOpacity: 0.2,
    WorkSpaceBGDarken: 0,
    WorkSpaceBGLayout: 'fit',
    WorkSpaceBGOffsetX: 0,
    WorkSpaceBGOffsetY: 0,
    WorkSpaceBGAnimationDuration: 500,
    EnableWorkSpaceBG: true,
    WallpaperRotationEnabled: false,
    WallpaperRotationIntervalMinutes: 5,
    currentWallpaperId: null,
    WallpaperRotationIndex: 0,
    WallpaperRotationList: null
};

let bgDB = null;
let isRefreshingBG = false;
let wallpaperTransitionTimeout = null;
let wallpaperRefreshToken = 0;
let styleInjected = false;
let startupPromise = null;

const injectStyles = () => {
    if (styleInjected || typeof document === 'undefined') return;
    styleInjected = true;
    // css-loader hands back its classic [id, css, ...] list here, not a module object, because
    // the imports above opt out of ES modules.
    const toText = mod => (Array.isArray(mod) ? mod.map(entry => entry[1]).join('\n') : String(mod));
    const cssText = toText(cssModule) + '\n' + toText(tinyCheckboxCss);
    const style = document.createElement('style');
    style.id = STYLE_ELEMENT_ID;
    style.textContent = cssText;
    document.head.appendChild(style);
};

// ===== 修改 applySettings，使用默认值 =====
async function applySettings(id, value) {
    const nowSettings = await bgDB.getSetting('settings') || {};
    // 如果值为 undefined 或 null，使用默认值
    if (value === undefined || value === null) {
        value = DEFAULT_SETTINGS[id] ?? null;
    }
    nowSettings[id] = value;
    await bgDB.saveSetting('settings', nowSettings);
}

// ===== 修改 getSetting，返回默认值 =====
async function getSetting(id) {
    try {
        const nowSettings = await bgDB.getSetting('settings') || {};
        const value = nowSettings[id];
        // 如果值为 undefined 或 null，返回默认值
        if (value === undefined || value === null) {
            return DEFAULT_SETTINGS[id] ?? null;
        }
        return value;
    } catch (e) {
        // 出错时也返回默认值
        return DEFAULT_SETTINGS[id] ?? null;
    }
}

class BackgroundDB {
    constructor(dbName = 'sa-background', version = 2) {
        this.dbName = dbName;
        this.version = version;
        this.db = null;
        this.settingsStore = 'settings_store';
        this.wallpapersStore = 'wallpapers_store';
    }

    open() {
        return new Promise((resolve, reject) => {
            const indexedDB = window.indexedDB ||
                window.mozIndexedDB ||
                window.webkitIndexedDB ||
                window.msIndexedDB;

            const request = indexedDB.open(this.dbName, this.version);

            request.onsuccess = (event) => {
                this.db = event.target.result;
                resolve(this.db);
            };

            request.onerror = (event) => {
                console.log('Cannot open indexedDB:', event);
                reject(event);
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains(this.settingsStore)) {
                    db.createObjectStore(this.settingsStore, { keyPath: 'key' });
                }
                if (!db.objectStoreNames.contains(this.wallpapersStore)) {
                    db.createObjectStore(this.wallpapersStore, { keyPath: 'id' });
                }

                if (db.objectStoreNames.contains('background_store')) {
                    const transaction = event.target.transaction;
                    const oldStore = transaction.objectStore('background_store');
                    const newStore = transaction.objectStore(this.wallpapersStore);
                    oldStore.openCursor().onsuccess = (cursorEvent) => {
                        const cursor = cursorEvent.target.result;
                        if (!cursor) return;
                        const record = cursor.value;
                        const wallpaper = {
                            id: cursor.key,
                            name: 'Workspace Background',
                            link: typeof record === 'object' && record.link ? record.link : record,
                            enabled: true,
                            addedAt: new Date().toISOString()
                        };
                        newStore.put(wallpaper);
                        cursor.continue();
                    };
                }
            };
        });
    }

    saveSetting(key, value) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([this.settingsStore], 'readwrite');
            const store = transaction.objectStore(this.settingsStore);
            const request = store.put({ key, value });
            request.onsuccess = () => resolve();
            request.onerror = (e) => {
                console.log('IndexedDB saveSetting failed', e);
                reject(e);
            };
        });
    }

    getSetting(key) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([this.settingsStore], 'readonly');
            const store = transaction.objectStore(this.settingsStore);
            const request = store.get(key);
            request.onsuccess = (e) => {
                const record = e.target.result;
                resolve(record ? record.value : null);
            };
            request.onerror = (e) => {
                console.log('IndexedDB getSetting failed', e);
                reject(e);
            };
        });
    }

    saveWallpaper(wallpaper) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([this.wallpapersStore], 'readwrite');
            const store = transaction.objectStore(this.wallpapersStore);
            const wallpaperRecord = Object.assign({
                id: wallpaper.id || (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`),
                name: wallpaper.name || 'Wallpaper',
                link: wallpaper.link || null,
                enabled: typeof wallpaper.enabled === 'boolean' ? wallpaper.enabled : true,
                addedAt: wallpaper.addedAt || new Date().toISOString()
            }, wallpaper);
            const request = store.put(wallpaperRecord);
            request.onsuccess = () => resolve(wallpaperRecord);
            request.onerror = (e) => {
                console.log('IndexedDB saveWallpaper failed', e);
                reject(e);
            };
        });
    }

    getWallpaper(id) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([this.wallpapersStore], 'readonly');
            const store = transaction.objectStore(this.wallpapersStore);
            const request = store.get(id);
            request.onsuccess = (e) => {
                resolve(e.target.result || null);
            };
            request.onerror = (e) => {
                console.log('IndexedDB getWallpaper failed', e);
                reject(e);
            };
        });
    }

    listWallpapers({ enabledOnly = false } = {}) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([this.wallpapersStore], 'readonly');
            const store = transaction.objectStore(this.wallpapersStore);
            const request = store.getAll();
            request.onsuccess = (e) => {
                let records = e.target.result || [];
                if (enabledOnly) {
                    records = records.filter((item) => item.enabled !== false);
                }
                resolve(records);
            };
            request.onerror = (e) => {
                console.log('IndexedDB listWallpapers failed', e);
                reject(e);
            };
        });
    }

    deleteWallpaper(id) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([this.wallpapersStore], 'readwrite');
            const store = transaction.objectStore(this.wallpapersStore);
            const request = store.delete(id);
            request.onsuccess = () => resolve();
            request.onerror = (e) => reject(e);
        });
    }
}

function applyBackgroundLayout({
    image,
    containerWidth,
    containerHeight,
    mode = 'fit',
    offsetX = 0,
    offsetY = 0
}) {
    if (!image || !containerWidth || !containerHeight) return;

    image.style.objectFit = 'none';
    image.style.width = 'auto';
    image.style.height = 'auto';
    image.style.left = '0';
    image.style.top = '0';
    image.style.transform = `translate(${offsetX}px, ${offsetY}px)`;

    switch (mode) {
        case 'stretch':
            image.style.width = `${containerWidth}px`;
            image.style.height = `${containerHeight}px`;
            image.style.objectFit = 'fill';
            break;
        case 'height-priority':
            image.style.height = `${containerHeight}px`;
            break;
        case 'width-priority':
            image.style.width = `${containerWidth}px`;
            break;
        case 'fit':
            image.style.width = `${containerWidth}px`;
            image.style.height = `${containerHeight}px`;
            image.style.objectFit = 'cover';
            break;
    }
}

let wallpaperRotationTimer = null;

function getWallpaperRotationInterval(settings = {}) {
    const intervalMinutes = Number(settings.WallpaperRotationIntervalMinutes);
    return intervalMinutes > 0 ? intervalMinutes * 60 * 1000 : 5 * 60 * 1000;
}

async function getWallpaperRotationList(settings = null) {
    const resolvedSettings = settings || await bgDB.getSetting('settings') || {};
    const savedList = Array.isArray(resolvedSettings.WallpaperRotationList) ? resolvedSettings.WallpaperRotationList : null;
    if (savedList && savedList.length) {
        const validIds = [];
        const seenIds = new Set();
        for (const wallpaperId of savedList) {
            if (seenIds.has(wallpaperId)) continue;
            seenIds.add(wallpaperId);
            const wallpaper = await bgDB.getWallpaper(wallpaperId);
            if (wallpaper && wallpaper.enabled !== false) {
                validIds.push(wallpaperId);
            }
        }
        if (validIds.length > 0) {
            return validIds;
        }
    }
    const wallpapers = await bgDB.listWallpapers({ enabledOnly: true });
    return wallpapers.map((item) => item.id);
}

async function syncWallpaperSelection({ preferredId = null, settings = null } = {}) {
    const resolvedSettings = settings || await bgDB.getSetting('settings') || {};
    const list = await getWallpaperRotationList(resolvedSettings);
    if (!list.length) {
        await applySettings('WallpaperRotationIndex', 0);
        await applySettings('currentWallpaperId', null);
        return null;
    }

    let selectedId = preferredId;
    if (!selectedId || !list.includes(selectedId)) {
        const savedCurrentWallpaperId = resolvedSettings.currentWallpaperId;
        if (savedCurrentWallpaperId && list.includes(savedCurrentWallpaperId)) {
            selectedId = savedCurrentWallpaperId;
        }
    }
    if (!selectedId || !list.includes(selectedId)) {
        const savedIndex = Number(resolvedSettings.WallpaperRotationIndex);
        if (Number.isInteger(savedIndex) && savedIndex >= 0 && savedIndex < list.length) {
            selectedId = list[savedIndex];
        }
    }
    if (!selectedId || !list.includes(selectedId)) {
        selectedId = list[0];
    }

    const selectedIndex = list.indexOf(selectedId);
    await applySettings('WallpaperRotationIndex', selectedIndex);
    await applySettings('currentWallpaperId', selectedId);
    return {
        list,
        wallpaperId: selectedId,
        index: selectedIndex
    };
}

async function advanceWallpaperRotationIndex() {
    const settings = await bgDB.getSetting('settings') || {};
    const syncedSelection = await syncWallpaperSelection({ settings });
    if (!syncedSelection) return null;
    const { list, index: currentIndex } = syncedSelection;
    const nextIndex = (currentIndex + 1) % list.length;
    await applySettings('WallpaperRotationIndex', nextIndex);
    await applySettings('currentWallpaperId', list[nextIndex]);
    return list[nextIndex];
}

async function stopWallpaperRotationTimer() {
    if (wallpaperRotationTimer !== null) {
        window.clearTimeout(wallpaperRotationTimer);
        wallpaperRotationTimer = null;
    }
}

async function scheduleWallpaperRotationTimer() {
    await stopWallpaperRotationTimer();
    const settings = await bgDB.getSetting('settings') || {};
    if (!settings.WallpaperRotationEnabled) return;
    const interval = getWallpaperRotationInterval(settings);
    wallpaperRotationTimer = window.setTimeout(async () => {
        try {
            await advanceWallpaperRotationIndex();
            await refreshWorkSpaceBackground();
        } catch (e) {
            console.warn('Wallpaper rotation timer error:', e);
        } finally {
            await scheduleWallpaperRotationTimer();
        }
    }, interval);
}

async function initializeWallpaperRotation() {
    const enabled = await getSetting('WallpaperRotationEnabled');
    if (enabled) {
        await scheduleWallpaperRotationTimer();
    } else {
        await stopWallpaperRotationTimer();
    }
}

function clearWallpaperTransitionTimeout() {
    if (wallpaperTransitionTimeout !== null) {
        window.clearTimeout(wallpaperTransitionTimeout);
        wallpaperTransitionTimeout = null;
    }
}

async function setCurrentWallpaperId(id) {
    await applySettings('currentWallpaperId', id);
    await applySettings('EnableWorkSpaceBG', true);
    await syncWallpaperSelection({ preferredId: id });
    await refreshWorkSpaceBackground();
}

async function updateWallpaperEnabled(id, enabled) {
    const wallpaper = await bgDB.getWallpaper(id);
    if (!wallpaper) return;
    wallpaper.enabled = enabled;
    await bgDB.saveWallpaper(wallpaper);
    await syncWallpaperSelection();
    await refreshWorkSpaceBackground();
}

async function deleteWallpaperAndRefresh(id) {
    await bgDB.deleteWallpaper(id);
    const currentId = await getSetting('currentWallpaperId');
    if (currentId === id) {
        await applySettings('currentWallpaperId', null);
    }
    await syncWallpaperSelection();
    await refreshWorkSpaceBackground();
}

async function getActiveWorkspaceWallpaper() {
    const settings = await bgDB.getSetting('settings') || {};
    if (settings.EnableWorkSpaceBG === false) return null;
    if (settings.WallpaperRotationEnabled) {
        const syncedSelection = await syncWallpaperSelection({ settings });
        if (!syncedSelection) return null;
        return await bgDB.getWallpaper(syncedSelection.wallpaperId);
    }
    if (settings.currentWallpaperId) {
        const wallpaper = await bgDB.getWallpaper(settings.currentWallpaperId);
        if (wallpaper) return wallpaper;
    }
    const syncedSelection = await syncWallpaperSelection({ settings });
    if (!syncedSelection) return null;
    return await bgDB.getWallpaper(syncedSelection.wallpaperId);
}

const createControlLabel = (labelNode) => {
    const label = document.createElement('div');
    label.className = 'hm-bg-control-label';
    if (typeof labelNode === 'string') {
        label.textContent = labelNode;
    } else if (labelNode) {
        label.appendChild(labelNode);
    }
    return label;
};

const createControlInput = (...nodes) => {
    const input = document.createElement('div');
    input.className = 'hm-bg-control-input';
    for (const node of nodes) {
        if (node) input.appendChild(node);
    }
    return input;
};

const createControlRow = (labelNode, ...controlNodes) => {
    const row = document.createElement('div');
    row.className = 'hm-bg-control-row';
    row.appendChild(createControlLabel(labelNode));
    row.appendChild(createControlInput(...controlNodes));
    return row;
};

const createFullRow = (...nodes) => {
    const row = document.createElement('div');
    row.className = 'hm-bg-control-row hm-bg-control-row-full';
    const content = document.createElement('div');
    content.className = 'hm-bg-control-full';
    for (const node of nodes) {
        if (node) content.appendChild(node);
    }
    row.appendChild(content);
    return row;
};


const createRangeControl = (input, formatValue = (value) => String(value)) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'hm-bg-range-control';
    const value = document.createElement('span');
    value.className = 'hm-bg-range-value';
    const sync = () => {
        value.textContent = formatValue(input.value);
    };
    input.addEventListener('input', sync);
    sync();
    wrapper.appendChild(input);
    wrapper.appendChild(value);
    return { element: wrapper, sync };
};

const createPreview = (emptyText) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'hm-bg-preview';
    const image = document.createElement('img');
    image.className = 'hm-bg-preview-image';
    image.alt = '';
    image.draggable = false;
    const empty = document.createElement('span');
    empty.className = 'hm-bg-preview-empty';
    empty.textContent = emptyText;
    wrapper.appendChild(image);
    wrapper.appendChild(empty);
    return { wrapper, image, empty };
};

const setPreviewSource = (preview, source, altText = '') => {
    const hasSource = Boolean(source);
    preview.image.hidden = !hasSource;
    preview.empty.hidden = hasSource;
    preview.image.src = hasSource ? source : '';
    preview.image.alt = altText;
};

// One filter string for both the preview and the painted wallpaper, so the two
// never drift apart. Darken is a 0-100 percentage mapped onto brightness(1..0).
const buildBackgroundFilter = ({blur = 0, darken = 0} = {}) => {
    const blurPx = Number(blur) || 0;
    const brightness = 1 - (Math.min(100, Math.max(0, Number(darken) || 0)) / 100);
    return `blur(${blurPx}px) brightness(${brightness})`;
};

const setPreviewAppearance = (preview, { blur = 0, opacity = 0.2, darken = 0 } = {}) => {
    preview.image.style.filter = buildBackgroundFilter({blur, darken});
    preview.image.style.opacity = `${opacity}`;
};

/**
 * A plain-DOM replacement for <select>, for the same reason the settings modal
 * swapped its own: the popup of a native select is drawn by the OS and cannot
 * carry the theme or the shadow. The button reuses whatever select class the
 * host passes in; the list is appended to document.body (the panel lives inside
 * the collapsed-section overflow clip) and is cleaned up when the panel goes
 * away.
 *
 * @param {object} options
 * @param {string} options.className class(es) for the closed button
 * @param {Array<{value: string, label: string}>} options.options
 * @param {string} options.value initial value
 * @param {function(string)} options.onChange called with the picked value
 * @returns {HTMLElement} the wrapper to insert into the form
 */
const createVanillaSelect = ({className, options, value, onChange}) => {
    const wrap = document.createElement('div');
    wrap.className = 'hm-bg-dropdown-wrap';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${className} hm-bg-dropdown-button`.trim();
    const list = document.createElement('div');
    list.className = 'hm-bg-dropdown-list';
    list.hidden = true;
    document.body.appendChild(list);

    let open = false;
    let closeTimer = null;
    const position = () => {
        const rect = button.getBoundingClientRect();
        // The list is as wide as its longest option (CSS width: max-content);
        // the button is only its minimum width, like a native select popup.
        list.style.minWidth = `${rect.width}px`;
        list.style.left = `${rect.left}px`;
        list.style.top = `${rect.bottom + 4}px`;
        if (list.hidden) return;
        // Shift a wider-than-button list left when it crosses the viewport edge.
        const margin = 8;
        const overflow = list.getBoundingClientRect().right - (window.innerWidth - margin);
        if (overflow > 0) {
            list.style.left = `${Math.max(margin, rect.left - overflow)}px`;
        }
    };
    const setOpen = next => {
        open = next;
        button.classList.toggle('hm-bg-dropdown-button-open', open);
        if (next) {
            // A close may still be playing when the user reopens: cancel it.
            if (closeTimer) {
                clearTimeout(closeTimer);
                closeTimer = null;
            }
            list.classList.remove('hm-bg-dropdown-out');
            list.hidden = false;
            position();
        } else {
            // Fade out first; hiding the element has to wait for the animation.
            list.classList.add('hm-bg-dropdown-out');
            if (closeTimer) clearTimeout(closeTimer);
            closeTimer = setTimeout(() => {
                closeTimer = null;
                list.hidden = true;
                list.classList.remove('hm-bg-dropdown-out');
            }, 130);
        }
    };
    const setValue = next => {
        const match = options.find(option => option.value === next);
        button.textContent = match ? match.label : next;
        list.querySelectorAll('.hm-bg-dropdown-item').forEach(item => {
            item.classList.toggle('hm-bg-dropdown-item-active', item.dataset.value === next);
        });
    };
    const items = options.map(option => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'hm-bg-dropdown-item';
        item.dataset.value = option.value;
        item.textContent = option.label;
        // Selecting on mousedown keeps the press from closing the dropdown first.
        item.addEventListener('mousedown', e => e.preventDefault());
        item.addEventListener('click', () => {
            setValue(option.value);
            setOpen(false);
            onChange(option.value);
        });
        list.appendChild(item);
        return item;
    });

    button.addEventListener('click', () => setOpen(!open));
    const onDocMouseDown = e => {
        if (wrap.contains(e.target) || list.contains(e.target)) return;
        setOpen(false);
    };
    const onKey = e => {
        if (e.key === 'Escape' && open) setOpen(false);
    };
    const onWheel = e => {
        // Scrolling inside the list is scrolling its own content; anywhere else
        // collapses the dropdown.
        if (!open || list.contains(e.target)) return;
        setOpen(false);
    };
    document.addEventListener('mousedown', onDocMouseDown, true);
    document.addEventListener('keydown', onKey);
    document.addEventListener('wheel', onWheel, {passive: true});
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, true);

    // The panel is thrown away with the settings modal, but the list lives on
    // document.body -- watch for the panel going away and clean everything up.
    // The panel fills its wallpaper list with DOM writes before it is appended to
    // the modal. Those mutations must not tear the dropdown down while the button
    // is still offline -- wait until it has actually been mounted once.
    let wasConnected = false;
    const observer = new MutationObserver(() => {
        if (wrap.isConnected) {
            wasConnected = true;
            return;
        }
        if (!wasConnected) return;
        observer.disconnect();
        list.remove();
        document.removeEventListener('mousedown', onDocMouseDown, true);
        document.removeEventListener('keydown', onKey);
        document.removeEventListener('wheel', onWheel);
        window.removeEventListener('resize', position);
        document.removeEventListener('scroll', position, true);
    });
    observer.observe(document.body, {childList: true, subtree: true});

    setValue(value);
    wrap.appendChild(button);
    return wrap;
};

/**
 * Builds the settings panel shown in the advanced settings modal.
 *
 * @param {object} options
 * @param {object} options.intl intl instance used to translate the control labels
 * @param {string} [options.selectClassName] class for the <select> control, so the host can hand
 *   in its own select styling (the settings modal passes the class of its own .select)
 * @param {string} [options.inputFormClass] class of the editor's form inputs, for the number fields
 * @returns {Promise<{element: HTMLElement}>}
 */
export async function createWorkspaceBackgroundPanel({ intl, selectClassName = '', inputFormClass = '' }) {
    const msg = key => intl.formatMessage(messages[key]);
    const addInputFormClass = input => {
        if (inputFormClass) input.classList.add(inputFormClass);
    };
    // Opens the wallpaper database and applies whatever is saved. Runs at most once; the panel
    // awaits the same promise, so its controls never talk to a database that is not open yet.
    await ensureStarted();
    const selectClass = selectClassName || 'hm-bg-layout';

    // ===== 操作按钮 =====
    const addButton = document.createElement("button");
    addButton.className = "hm-settings-button";
    addButton.textContent = (await getSetting('WallpaperRotationEnabled')) ? msg("add") : msg("replace");
    addButton.addEventListener('click', () => {
        addPicInput.click();
        applySettings('EnableWorkSpaceBG', true);
    });

    const clearButton = document.createElement("button");
    clearButton.className = "hm-settings-button";
    clearButton.innerHTML = msg('disable');
    clearButton.addEventListener('click', async () => {
        await applySettings('EnableWorkSpaceBG', false);
        await refreshWorkSpaceBackground();
        await refreshWallpaperList();
    });

    const addPicInput = document.createElement("input");
    addPicInput.type = "file";
    addPicInput.accept = ".png, .bmp, .jpg, .jpeg";
    addPicInput.multiple = true;
    addPicInput.addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        if (!files.length) return;

        const isRotationEnabled = await getSetting('WallpaperRotationEnabled');
        const currentId = isRotationEnabled ? null : await getSetting('currentWallpaperId');

        const savedIds = await Promise.all(files.map((file, index) => new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = async (loadEvent) => {
                try {
                    const wallpaperId = isRotationEnabled ? `WorkSpaceBG-${Date.now()}-${index}` : (currentId || `WorkSpaceBG-${Date.now()}-${index}`);
                    await bgDB.saveWallpaper({
                        id: wallpaperId,
                        name: file.name,
                        link: loadEvent.target.result,
                        enabled: true
                    });
                    resolve(wallpaperId);
                } catch (err) {
                    reject(err);
                }
            };
            reader.onerror = (err) => reject(err);
            reader.readAsDataURL(file);
        })));

        await applySettings('EnableWorkSpaceBG', true);
        if (savedIds.length) {
            await applySettings('currentWallpaperId', savedIds[0]);
        }
        await syncWallpaperSelection({ preferredId: savedIds[0] || null });
        await refreshWorkSpaceBackground();
        await refreshWallpaperList();
        addPicInput.value = '';
    });

    // ===== 表单 =====
    const imageLayout = createVanillaSelect({
        className: selectClass,
        options: [
            {name: msg('background-layout-stretch'), value: 'stretch'},
            {name: msg('background-layout-height-priority'), value: 'height-priority'},
            {name: msg('background-layout-width-priority'), value: 'width-priority'},
            {name: msg('background-layout-fit'), value: 'fit'}
        ].map(layout => ({value: layout.value, label: layout.name})),
        value: await getSetting('WorkSpaceBGLayout') || 'fit',
        onChange: async layoutValue => {
            await applySettings('WorkSpaceBGLayout', layoutValue);
            resizeWorkspaceBackground();
        }
    });

    // Blur
    const blurInput = document.createElement('input');
    blurInput.type = 'range';
    blurInput.min = 0;
    blurInput.max = 20;
    blurInput.value = await getSetting('WorkSpaceBGBlur') || 2;
    blurInput.className = 'hm-bg-blur';
    blurInput.addEventListener('input', async () => {
        applySettings('WorkSpaceBGBlur', blurInput.value);
        await refreshWorkSpaceBackground();
        await refreshPreviews();
    });

    // Opacity
    const opacityInput = document.createElement('input');
    opacityInput.type = 'range';
    opacityInput.min = 0;
    opacityInput.max = 100;
    opacityInput.value = await getSetting('WorkSpaceBGOpacity') * 100 || 20;
    opacityInput.className = 'hm-bg-opacity';
    opacityInput.addEventListener('input', async () => {
        applySettings('WorkSpaceBGOpacity', opacityInput.value / 100);
        await refreshWorkSpaceBackground();
        await refreshPreviews();
    });

    // Darken
    const darkenInput = document.createElement('input');
    darkenInput.type = 'range';
    darkenInput.min = 0;
    darkenInput.max = 100;
    darkenInput.value = Number(await getSetting('WorkSpaceBGDarken')) || 0;
    darkenInput.className = 'hm-bg-darken';
    darkenInput.addEventListener('input', async () => {
        applySettings('WorkSpaceBGDarken', Number(darkenInput.value));
        await refreshWorkSpaceBackground();
        await refreshPreviews();
    });

    const blurControl = createRangeControl(blurInput, (value) => `${value}px`);
    const opacityControl = createRangeControl(opacityInput, (value) => `${value}%`);
    const darkenControl = createRangeControl(darkenInput, (value) => `${value}%`);

    // Offset X
    const offsetX = document.createElement('input');
    offsetX.type = 'number';
    offsetX.min = '-500';
    offsetX.max = '500';
    offsetX.step = '1';
    offsetX.value = await getSetting('WorkSpaceBGOffsetX') || 0;
    offsetX.className = 'hm-bg-offset';
    addInputFormClass(offsetX);
    offsetX.addEventListener('input', async () => {
        applySettings('WorkSpaceBGOffsetX', Number(offsetX.value));
        await refreshWorkSpaceBackground();
    });

    // Offset Y
    const offsetY = document.createElement('input');
    offsetY.type = 'number';
    offsetY.min = '-500';
    offsetY.max = '500';
    offsetY.step = '1';
    offsetY.value = await getSetting('WorkSpaceBGOffsetY') || 0;
    offsetY.className = 'hm-bg-offset';
    addInputFormClass(offsetY);
    offsetY.addEventListener('input', async () => {
        applySettings('WorkSpaceBGOffsetY', Number(offsetY.value));
        await refreshWorkSpaceBackground();
    });

    // Animation Duration
    const animationDuration = document.createElement('input');
    animationDuration.type = 'range';
    animationDuration.min = 0;
    animationDuration.max = 2000;
    animationDuration.step = 100;
    animationDuration.value = await getSetting('WorkSpaceBGAnimationDuration') || 500;
    animationDuration.className = 'hm-bg-animation-duration';
    animationDuration.addEventListener('input', async () => {
        applySettings('WorkSpaceBGAnimationDuration', Number(animationDuration.value));
    });
    const animationDurationControl = createRangeControl(animationDuration, (value) => `${value}ms`);

    // ===== Rotation UI =====
    const rotationToggleLabel = document.createElement('label');
    rotationToggleLabel.className = 'hm-bg-rotation-label';
    const rotationToggle = document.createElement('input');
    rotationToggle.type = 'checkbox';
    rotationToggle.className = 'hm-tiny-checkbox';
    rotationToggle.checked = await getSetting('WallpaperRotationEnabled') || false;
    rotationToggleLabel.appendChild(rotationToggle);
    rotationToggleLabel.appendChild(document.createTextNode(' ' + msg('rotation-enable')));

    const intervalInput = document.createElement('input');
    intervalInput.type = 'number';
    intervalInput.min = '1';
    intervalInput.value = await getSetting('WallpaperRotationIntervalMinutes') || 5;
    intervalInput.className = 'hm-bg-rotation-interval';
    addInputFormClass(intervalInput);
    intervalInput.addEventListener('change', async () => {
        await applySettings('WallpaperRotationIntervalMinutes', Number(intervalInput.value) || 5);
        await initializeWallpaperRotation();
    });

    const rotateNowButton = document.createElement('button');
    rotateNowButton.className = 'hm-settings-button';
    rotateNowButton.textContent = msg('rotate-now');
    rotateNowButton.addEventListener('click', async () => {
        await advanceWallpaperRotationIndex();
        await refreshWorkSpaceBackground();
        await refreshWallpaperList();
    });

    const wallpaperListContainer = document.createElement('div');
    wallpaperListContainer.className = 'hm-bg-wallpaper-list';

    // Held in a local so the toggle always folds its own block: the old code looked this element up
    // with document.querySelector, which resolves to the wrong one as soon as a second panel exists.
    const rotationAllDiv = document.createElement('div');
    rotationAllDiv.className = 'hm-bg-rotation-all';
    rotationAllDiv.style.display = rotationToggle.checked ? '' : 'none';

    rotationToggle.addEventListener('change', async () => {
        rotationAllDiv.style.display = rotationToggle.checked ? '' : 'none';
        addButton.textContent = rotationToggle.checked ? msg("add") : msg("replace");
        await applySettings('WallpaperRotationEnabled', rotationToggle.checked);
        await syncWallpaperSelection();
        await initializeWallpaperRotation();
        await refreshWorkSpaceBackground();
        await refreshWallpaperList();
    });

    // ===== Preview =====
    const previewEmptyText = msg('background-preview-empty');
    const preview = createPreview(previewEmptyText);

    // ===== Refresh functions =====
    async function refreshPreviews() {
        const activeWallpaper = await getActiveWorkspaceWallpaper();
        setPreviewSource(
            preview,
            activeWallpaper && activeWallpaper.link ? activeWallpaper.link : null,
            activeWallpaper && activeWallpaper.name ? activeWallpaper.name : msg('background-workspace')
        );
        setPreviewAppearance(preview, {
            blur: Number(blurInput.value) || 0,
            opacity: (Number(opacityInput.value) || 0) / 100,
            darken: Number(darkenInput.value) || 0
        });
    }

    async function refreshWallpaperList() {
        const settings = await bgDB.getSetting('settings') || {};
        const isBackgroundVisible = settings.EnableWorkSpaceBG !== false;
        const activeWallpaper = await getActiveWorkspaceWallpaper();
        const currentWallpaperId = activeWallpaper ? activeWallpaper.id : await getSetting('currentWallpaperId');
        const wallpapers = await bgDB.listWallpapers();
        wallpaperListContainer.innerHTML = '';
        wallpapers.forEach((wallpaper, index) => {
            const isCurrent = wallpaper.id === currentWallpaperId;
            const right = document.createElement('div');
            right.className = 'hm-bg-wallpaper-item';

            const title = document.createElement('span');
            title.textContent = wallpaper.name || wallpaper.id;
            title.className = wallpaper.enabled ? 'hm-bg-wallpaper-title' : 'hm-bg-wallpaper-title disabled';

            const enabledLabel = document.createElement('label');
            enabledLabel.className = 'hm-bg-wallpaper-enabled-label';
            const enabledInput = document.createElement('input');
            enabledInput.type = 'checkbox';
            enabledInput.className = 'hm-tiny-checkbox';
            enabledInput.checked = wallpaper.enabled !== false;
            enabledInput.addEventListener('change', async () => {
                await updateWallpaperEnabled(wallpaper.id, enabledInput.checked);
                await refreshWallpaperList();
            });
            enabledLabel.appendChild(enabledInput);

            const deleteButton = document.createElement('button');
            deleteButton.textContent = '×';
            deleteButton.className = 'hm-bg-delete';
            deleteButton.addEventListener('click', async () => {
                await deleteWallpaperAndRefresh(wallpaper.id);
                await refreshWallpaperList();
            });

            const left = document.createElement('div');
            left.className = 'hm-bg-left';
            if (isCurrent) {
                left.classList.add('hm-bg-wallpaper-current');
            }
            if (!(isCurrent && isBackgroundVisible)) {
                left.classList.add('hm-bg-wallpaper-selectable');
                left.addEventListener('click', async () => {
                    await setCurrentWallpaperId(wallpaper.id);
                    await refreshWallpaperList();
                });
            }

            left.appendChild(enabledLabel);
            left.appendChild(title);
            right.appendChild(deleteButton);

            const content = document.createElement('div');
            content.className = 'hm-bg-list-content';
            if (isCurrent) {
                content.classList.add('hm-bg-list-content-current');
            }
            content.style.animationDelay = `${index * 100}ms`;
            content.style.opacity = 1;
            content.appendChild(left);
            content.appendChild(right);

            wallpaperListContainer.appendChild(content)
        });
        await refreshPreviews();
    }

    // ===== 组装 =====
    const actionsWrapper = document.createElement('div');
    actionsWrapper.className = 'hm-bg-actions';
    actionsWrapper.appendChild(addButton);
    actionsWrapper.appendChild(clearButton);

    const actionsRow = document.createElement('div');
    actionsRow.className = 'hm-bg-control-row hm-bg-control-row-full';
    const actionsFull = document.createElement('div');
    actionsFull.className = 'hm-bg-control-full';
    actionsFull.appendChild(actionsWrapper);
    actionsRow.appendChild(actionsFull);

    const form = document.createElement('div');
    form.className = 'hm-bg-form-grid';
    form.appendChild(createControlRow(msg('background-layout'), imageLayout));
    form.appendChild(createControlRow(msg('background-blur'), blurControl.element));
    form.appendChild(createControlRow(msg('background-opacity'), opacityControl.element));
    form.appendChild(createControlRow(msg('background-darken'), darkenControl.element));
    form.appendChild(createControlRow(msg('background-offset-x'), offsetX));
    form.appendChild(createControlRow(msg('background-offset-y'), offsetY));

    const previewWrapper = document.createElement('div');
    previewWrapper.className = 'hm-bg-preview-wrapper';
    previewWrapper.appendChild(preview.wrapper);

    const rotationForm = document.createElement('div');
    rotationForm.className = 'hm-bg-form-grid';
    rotationForm.appendChild(createFullRow(rotationToggleLabel));
    rotationAllDiv.appendChild(createControlRow(msg('animation-duration'), animationDurationControl.element));
    rotationAllDiv.appendChild(createControlRow(msg('rotation-interval'), intervalInput));
    rotationAllDiv.appendChild(createFullRow(rotateNowButton));
    const rotationListShell = document.createElement('div');
    rotationListShell.className = 'hm-bg-list-shell';
    rotationListShell.appendChild(wallpaperListContainer);
    rotationAllDiv.appendChild(createFullRow(rotationListShell));
    rotationForm.appendChild(rotationAllDiv);

    const panel = document.createElement('div');
    panel.className = 'hm-bg-panel hm-bg-panel-workspace';
    panel.dataset.panel = 'workspace';
    panel.appendChild(previewWrapper);
    panel.appendChild(actionsRow);
    panel.appendChild(form);
    panel.appendChild(rotationForm);

    await refreshWallpaperList();

    return { element: panel };
}

// The three values the layout needs, kept from the last read so the wallpaper can be re-laid out
// synchronously (see layoutWorkspaceBackgroundNow). Reading them goes through the settings store,
// which is asynchronous -- fine once, far too slow for something that runs on every frame of a
// divider drag.
let cachedLayout = null;
let readingLayout = null;

async function readLayoutSettings() {
    const mode = await getSetting('WorkSpaceBGLayout') || 'fit';
    const offsetX = await getSetting('WorkSpaceBGOffsetX') || 0;
    const offsetY = await getSetting('WorkSpaceBGOffsetY') || 0;
    cachedLayout = {mode, offsetX, offsetY};
    return cachedLayout;
}

async function resizeWorkspaceBackground() {
    try {
        const layout = await readLayoutSettings();
        const workspace = document.querySelector('[class*=gui_blocks-wrapper]');
        const bgImage = document.querySelector('.hm-bg-image');
        if (bgImage && workspace) {
            applyBackgroundLayout({
                image: bgImage,
                containerWidth: workspace.clientWidth,
                containerHeight: workspace.clientHeight,
                mode: layout.mode,
                offsetX: layout.offsetX,
                offsetY: layout.offsetY
            });
            // Layout plugins (stage on the left, hidden stage) change which
            // corners .injectionDiv rounds; keep the wallpaper clipped to it.
            syncClipCorners();
        } else {
            await refreshWorkSpaceBackground();
        }
    } catch (e) {
        console.warn('Failed to resize background image:', e);
    }
}

/**
 * Re-lay the wallpaper out for the workspace pane's current size, synchronously. Meant for
 * features that resize that pane continuously (the stage column divider), where awaiting the
 * settings on every frame would both lag behind the drag and cost real time.
 * @returns {boolean} false when there is nothing to lay out yet (no wallpaper, or the settings
 * have not been read once); the caller can then fall back to the full asynchronous refresh.
 */
export function layoutWorkspaceBackgroundNow() {
    const bgImage = document.querySelector('.hm-bg-image');
    const workspace = document.querySelector('[class*=gui_blocks-wrapper]');
    if (!bgImage || !workspace) return false;
    if (!cachedLayout) {
        // One reader at a time: this is called on every frame of a drag.
        if (!readingLayout) {
            readingLayout = readLayoutSettings().catch(() => {}).then(() => {
                readingLayout = null;
            });
        }
        return false;
    }
    applyBackgroundLayout({
        image: bgImage,
        containerWidth: workspace.clientWidth,
        containerHeight: workspace.clientHeight,
        mode: cachedLayout.mode,
        offsetX: cachedLayout.offsetX,
        offsetY: cachedLayout.offsetY
    });
    return true;
}

async function refreshWorkSpaceBackground() {
    if (isRefreshingBG) return;
    isRefreshingBG = true;
    const refreshToken = ++wallpaperRefreshToken;
    try {
        const animationDuration = await getSetting('WorkSpaceBGAnimationDuration') || 500;
        const isWorkspaceBackgroundEnabled = await getSetting('EnableWorkSpaceBG');
        clearWallpaperTransitionTimeout();
        const wallpaper = await getActiveWorkspaceWallpaper();
        // Only hand the Blockly background over to the overlay when a wallpaper will actually be
        // painted; with none selected the theme's own workspace colour must stay in charge
        // (the gated rule in workspace-background.css only matches this attribute).
        const showBackground = isWorkspaceBackgroundEnabled !== false && Boolean(wallpaper && wallpaper.link);
        if (showBackground) {
            document.documentElement.setAttribute('data-hm-bg-wallpaper', '');
        } else {
            document.documentElement.removeAttribute('data-hm-bg-wallpaper');
        }
        const existingClips = Array.from(document.querySelectorAll('.hm-bg-clip'));
        const existingBg = existingClips[0] ? existingClips[0].querySelector('.hm-bg-image') : null;
        existingClips.slice(1).forEach((clip) => clip.remove());

        if (!wallpaper || !wallpaper.link) {
            if (existingBg) {
                existingBg.style.transition = `opacity ${animationDuration}ms ease-out`;
                existingBg.style.opacity = '0';
                wallpaperTransitionTimeout = window.setTimeout(() => {
                    if (refreshToken !== wallpaperRefreshToken) return;
                    existingBg.closest('.hm-bg-clip').remove();
                    wallpaperTransitionTimeout = null;
                    isRefreshingBG = false;
                }, animationDuration);
            } else {
                isRefreshingBG = false;
            }
            return;
        }

        const workspace = document.querySelector('[class*=gui_blocks-wrapper]');
        if (!workspace) {
            isRefreshingBG = false;
            return;
        }

        if (existingBg && existingBg.dataset.wallpaperId === wallpaper.id) {
            existingBg.src = wallpaper.link;
            existingBg.style.filter = buildBackgroundFilter({
                blur: await getSetting('WorkSpaceBGBlur'),
                darken: await getSetting('WorkSpaceBGDarken')
            });
            existingBg.style.opacity = `${await getSetting('WorkSpaceBGOpacity')}`;
            await resizeWorkspaceBackground();
            isRefreshingBG = false;
            return;
        }

        if (existingBg) {
            existingBg.style.transition = `opacity ${animationDuration}ms ease-out`;
            existingBg.style.opacity = '0';
            wallpaperTransitionTimeout = window.setTimeout(async () => {
                if (refreshToken !== wallpaperRefreshToken) return;
                existingBg.closest('.hm-bg-clip').remove();
                await createNewBackground(wallpaper, workspace, animationDuration);
                wallpaperTransitionTimeout = null;
                isRefreshingBG = false;
            }, animationDuration);
        } else {
            await createNewBackground(wallpaper, workspace, animationDuration);
            isRefreshingBG = false;
        }
    } catch (e) {
        console.log(e);
        isRefreshingBG = false;
    }
}

/**
 * Copy the rounded corners the editor gives .injectionDiv onto the wallpaper
 * clip. The clip is a child of the blocks wrapper, so it does not inherit
 * .injectionDiv's border-radius and a square wallpaper corner would poke out
 * past a rounded one. The corners come from computed style rather than being
 * hard-coded, because different layout setups round different corners: the
 * base layout rounds the far side (blocks/blocks.css), the stage-on-left
 * layout rounds the bottom corner nearest the stage, and hidden-stage adds
 * its own. Cheap enough to call on every (re)paint or resize.
 */
function syncClipCorners() {
    const clip = document.querySelector('.hm-bg-clip');
    const injectionDiv = document.querySelector('.injectionDiv');
    if (!clip || !injectionDiv) return;
    const cs = window.getComputedStyle(injectionDiv);
    for (const corner of ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft']) {
        clip.style[`border${corner}Radius`] = cs[`border${corner}Radius`];
    }
}

async function createNewBackground(wallpaper, workspace, animationDuration) {
    clearWallpaperTransitionTimeout();
    workspace.querySelectorAll('.hm-bg-clip').forEach((clip) => clip.remove());
    const clip = document.createElement('div');
    clip.className = 'hm-bg-clip';
    const background = document.createElement('img');
    background.className = 'hm-bg-image';
    background.dataset.wallpaperId = wallpaper.id || '';
    background.src = wallpaper.link;
    // 使用 getSetting 获取值，现在会返回默认值
    const blur = await getSetting('WorkSpaceBGBlur');
    const darken = await getSetting('WorkSpaceBGDarken');
    const opacity = await getSetting('WorkSpaceBGOpacity');
    background.style.filter = buildBackgroundFilter({blur, darken});
    background.style.opacity = '0';
    background.draggable = false;
    // filter stays on the element after the fade-in, so slider changes to blur
    // or darken ease into place just like opacity does.
    background.style.transition = `opacity ${animationDuration}ms ease-in, filter ${animationDuration}ms ease-in`;

    clip.appendChild(background);
    workspace.prepend(clip);
    syncClipCorners();
    await resizeWorkspaceBackground();

    requestAnimationFrame(async () => {
        background.style.opacity = `${opacity}`;
    });
}

// ===== 启动 =====
const watchForWorkspace = () => {
    try {
        const observer = new MutationObserver(mutations => {
            if (isRefreshingBG) return;
            // 背景已经画好时这个 observer 无事可做。类选择器走 document 的 class 索引，
            // O(1)；必须放在 pre-filter 之前——之前它排在后面，于是拖拽/积木更新产生的
            // 每个 mutation batch 都要先跑完下面的递归查询，哪怕根本不需要重画。这是
            // 启用背景后工作区变卡的主因（20k 积木的工作区每次拖拽 ~20 万节点）。
            if (document.querySelector('.hm-bg-image')) return;
            // 仅在背景尚未画好（首次加载 / 容器重建）时才付递归查询的钱。
            let maybeRelevant = false;
            for (const mutation of mutations) {
                for (const node of mutation.addedNodes) {
                    if (node.nodeType !== Node.ELEMENT_NODE) continue;
                    if (node.matches && node.matches('.hm-bg-clip, .hm-bg-image')) {
                        maybeRelevant = true;
                        break;
                    }
                    // injectionDiv / blocklySvg 是 Blockly 的固定类名，querySelector 走
                    // class 索引；原来的 [class*=gui_blocks-wrapper] 是属性子串匹配，
                    // 无法用索引，对大工作区递归扫子树是主要卡顿源。
                    if (node.querySelector &&
                        node.querySelector('.injectionDiv, .blocklySvg')) {
                        maybeRelevant = true;
                        break;
                    }
                }
                if (maybeRelevant) break;
            }
            if (!maybeRelevant) return;
            if (document.querySelector('[class*=gui_blocks-wrapper]')) {
                refreshWorkSpaceBackground();
            }
        });
        // document.body rather than document: both the workspace and the wallpaper
        // live inside <body>, so watching the document node itself only adds the
        // <html> subtree for no benefit.
        observer.observe(document.body, {childList: true, subtree: true});
    } catch (e) {
        console.warn('Warning: Failed to add Observer:', e);
    }
};

/**
 * Opens the wallpaper database, paints the saved wallpaper and starts the rotation timer.
 * Never rejects: a broken IndexedDB just means no custom background.
 */
const ensureStarted = () => {
    if (startupPromise) return startupPromise;
    injectStyles();
    bgDB = new BackgroundDB();
    startupPromise = bgDB.open().then(async () => {
        await refreshWorkSpaceBackground();
        await initializeWallpaperRotation();
        window.addEventListener('resize', resizeWorkspaceBackground);
        watchForWorkspace();
    }).catch(e => {
        console.warn('[HyperMimic] Could not restore the workspace background:', e);
    });
    return startupPromise;
};

/**
 * Re-lay the wallpaper out for the workspace pane's current size. Exposed for features that change
 * that size without a window resize (the stage column divider), since this module only listens for
 * the window event.
 */
export function refreshWorkspaceBackgroundLayout () {
    return resizeWorkspaceBackground();
}

/** Called once when the editor interface comes up. Safe to call more than once. */
export function initWorkspaceBackground () {
    if (typeof window === 'undefined') return;
    ensureStarted();
}
