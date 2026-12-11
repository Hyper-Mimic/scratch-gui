/**
 * Promise-based dialogs rendered through the alert stack (components/alerts),
 * with the browser-native dialogs as the fallback when no store is registered
 * yet (or the caller runs outside the editor GUI).
 *
 * `setAlertDialogDispatch` is called once per mounted GUI store (see
 * lib/app-state-hoc.jsx). Every helper resolves when the user answers:
 *
 *   guiConfirm({content, ...})  -> true  (confirm)  / false (cancel)
 *   guiPrompt({content, inputValue}) -> string (confirm) / null (cancel)
 *   guiAlert({content, ...})    -> undefined (OK)
 *
 * `content` is a plain string (most callers) or a React element.
 */

import {AlertLevels} from './alerts/index.jsx';
import {showConfirmAlert} from '../reducers/alerts';
import {
    getSetting,
    SETTING_ALERT_STYLE,
    ALERT_STYLE_BROWSER,
    ALERT_STYLE_CENTER
} from './hypermimic-settings.js';

let dispatchRef = null;
let playerOnly = false;

/**
 * @param {Function} dispatch the store dispatch to route cards through
 * @param {{playerOnly?: boolean}} [options] whether that store belongs to the
 *     project (player) page. Those pages never render the alert stack, so a
 *     dialog dispatched there would hang its caller forever; answer with a
 *     safe default instead.
 */
export const setAlertDialogDispatch = (dispatch, {playerOnly: isPlayerOnly = false} = {}) => {
    dispatchRef = dispatch;
    playerOnly = !!isPlayerOnly;
};

export const clearAlertDialogDispatch = dispatch => {
    if (dispatchRef === dispatch) {
        dispatchRef = null;
        playerOnly = false;
    }
};

const inProjectPage = () => {
    if (playerOnly) return true;
    try {
        const store = typeof window === 'undefined' ? null : window.ReduxStore;
        const state = store && typeof store.getState === 'function' ? store.getState() : null;
        return !!(state && state.scratchGui && state.scratchGui.mode &&
            state.scratchGui.mode.isPlayerOnly);
    } catch (e) {
        return false;
    }
};

const textOf = content => (
    typeof content === 'string' ? content :
        (content && content.props && content.props.defaultMessage) || ''
);

// The same helper backs addon dialogs and every editor confirm/prompt/alert.
// Browser-native bypasses Redux entirely. The other two keep the original
// top-centred compact card in the portal; only the centered question style
// switches the same card to the roomy viewport-centred layout.
const useNativeDialogs = () => (
    getSetting(SETTING_ALERT_STYLE) === ALERT_STYLE_BROWSER
);

export const withAlertStyle = data => Object.assign({}, data, {
    inPortal: true,
    centered: getSetting(SETTING_ALERT_STYLE) === ALERT_STYLE_CENTER
});

// Callers that dispatch SHOW_CONFIRM_ALERT directly (instead of using the
// helpers below) need the same style flags, and must honour "browser native"
// themselves because no card is dispatched in that mode.
export const nativeDialogsEnabled = useNativeDialogs;
export const dialogTextOf = textOf;

export const guiConfirm = ({
    content,
    confirmLabel,
    cancelLabel,
    level = AlertLevels.WARN
}) => {
    // Never put an editor dialog on the project page. The card stack is not
    // mounted there, so there is nobody to answer it.
    if (inProjectPage()) return Promise.resolve(false);
    if (!dispatchRef || useNativeDialogs()) {
        // Browser-native dialog, also the fallback before the store is mounted.
        return Promise.resolve(window.confirm(textOf(content)));
    }
    return new Promise(resolve => {
        dispatchRef(showConfirmAlert(withAlertStyle({
            content,
            confirmLabel,
            cancelLabel,
            level,
            onConfirm: () => resolve(true),
            onCancel: () => resolve(false)
        })));
    });
};

export const guiPrompt = ({
    content,
    inputValue = '',
    confirmLabel,
    cancelLabel,
    level = AlertLevels.WARN
}) => {
    if (inProjectPage()) return Promise.resolve(null);
    if (!dispatchRef || useNativeDialogs()) {
        // `prompt` already resolves null on cancel, so the contract matches
        // without extra work.
        return Promise.resolve(window.prompt(textOf(content), inputValue));
    }
    return new Promise(resolve => {
        dispatchRef(showConfirmAlert(withAlertStyle({
            content,
            confirmLabel,
            cancelLabel,
            level,
            inputValue,
            onConfirm: value => resolve(value),
            onCancel: () => resolve(null)
        })));
    });
};

export const guiAlert = ({
    content,
    okLabel,
    level = AlertLevels.WARN
}) => {
    if (inProjectPage()) return Promise.resolve();
    if (!dispatchRef || useNativeDialogs()) {
        window.alert(textOf(content));
        return Promise.resolve();
    }
    return new Promise(resolve => {
        dispatchRef(showConfirmAlert(withAlertStyle({
            content,
            confirmLabel: okLabel,
            hideCancel: true,
            level,
            onConfirm: () => resolve()
        })));
    });
};

// scratch-blocks still calls Blockly.alert / Blockly.confirm directly for
// variable-map and trashcan confirmations. They bypass the GUI helpers, so
// install wrappers once the lazy library is available. `prompt` is left alone:
// the GUI already replaces it with its own variable-name modal.
export const installBlocklyDialogs = () => {
    const blockly = typeof window === 'undefined' ? null : window.Blockly;
    if (!blockly || blockly.__hmAlertDialogsInstalled) return;
    blockly.__hmAlertDialogsInstalled = true;
    blockly.alert = (message, callback) => {
        guiAlert({content: message}).then(() => {
            if (callback) callback();
        });
    };
    blockly.confirm = (message, callback) => {
        guiConfirm({content: message}).then(result => {
            if (callback) callback(result);
        });
    };
};
