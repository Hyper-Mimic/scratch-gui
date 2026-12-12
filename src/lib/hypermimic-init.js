/**
 * HyperMimic core-feature bootstrap.
 *
 * Every HyperMimic-only editor feature (the ones behind the advanced settings modal, *not*
 * addons) is a side-effectful `init*()` in `src/lib/*`. They used to be called only from the
 * website entry point `src/playground/render-interface.jsx`, which is fine for the web build
 * but not for consumers that use the **library entry** (`src/index.js` -> containers/gui.jsx):
 * scratch-desktop's editor does exactly that, so the settings modal was rendered (it lives in
 * the library) while nothing ever applied the settings.
 *
 * Keeping the list here means there is one place to register a feature, and every entry point
 * that mounts the GUI -- the website, scratch-desktop, any embedder -- can call
 * `initHyperMimic()` once before rendering. It is idempotent-ish by construction: each init
 * guards its own `apply()` by style-element id / body class, so calling it twice is harmless.
 *
 * Not included on purpose:
 * - `runAddons()` -- entry points own their addon list (scratch-desktop uses its own
 *   `src-renderer-webpack/editor/gui/addons.js`).
 * - rendering/loading-animation pieces -- their consumers already live in the library.
 */

import {initWorkspaceBackground} from './workspace-background/index.js';
import {initCancelEditorMargins} from './cancel-editor-margins/index.js';
import {initUnclipPalette} from './unclip-palette/index.js';
import {initResizePalette} from './resize-palette/index.js';
import {initContextMenuStyle} from './context-menu-style/index.js';
import {initContextMenuDismiss} from './context-menu-dismiss/index.js';
import {initContextMenuTitlebar} from './context-menu-titlebar/index.js';
import {initCommentMarkdownEditor} from './comment-markdown-editor/index.js';
import {initWorkspaceToolbox} from './workspace-toolbox/index.js';
import {initZoomToolboxStyle} from './workspace-toolbox/zoom-controls.js';
import {initWorkspaceMinimap} from './workspace-minimap/index.js';
import {initWindowModal} from './window-modal/index.js';
import {initUnifiedScrollbars} from './unified-scrollbars/index.js';
import {initViewportCulling} from './viewport-culling/index.js';
import {initEditorFont} from './editor-font/index.js';
import {initResizeStage} from './resize-stage/index.js';
import {initResizeSelector} from './resize-selector/index.js';
import {initResizeBackpack} from './resize-backpack/index.js';
import {initResizeTitle} from './resize-title/index.js';
import {initColorPickerBackdrop} from './color-picker-backdrop/index.js';
import {initNoMinViewport} from './no-min-viewport/index.js';
import {installBlocklyDialogs} from './alert-dialogs.js';

const initHyperMimic = () => {
    // Used to be the background addon's job; it now ships as a core feature behind the advanced
    // settings modal, so it has to come up regardless of which addons are enabled.
    initWorkspaceBackground();

    // Also a HyperMimic-only editor setting; it toggles a class on <body> and has to be in place
    // before the first paint so the workspace is measured at its final width.
    initCancelEditorMargins();

    // HyperMimic-only editor setting: while the block palette is hovered, wide blocks overflow
    // instead of being clipped. Injects a raw <style> so Blockly's literal class names survive.
    initUnclipPalette();

    // HyperMimic-only editor setting: when the block palette style is "resize", a drag handle on
    // the flyout edge lets the user change the palette width at runtime. Monkey-patches Blockly's
    // VerticalFlyout so the change survives flyout rebuilds.
    initResizePalette();

    // HyperMimic-only editor setting: the "default" (original) context menu style reverts the
    // "loose" styling that ships in scratch-blocks/core/css.js back to css_old.js values. Injects
    // a raw <style> so Blockly's literal class names survive.
    initContextMenuStyle();

    // A press in either half of the editor dismisses the other half's context menu: the workspace's
    // own menu (scratch-blocks) and the GUI's (react-contextmenu) never close each other on their own.
    initContextMenuDismiss();

    // On the desktop build with menu bar / title bar fusion, the menu bar is an Electron drag
    // region whose clicks win over anything drawn over it -- including the part of a right-click
    // menu that reaches up past the workspace edge. While a context menu is open this drops the
    // drag region so the menu stays clickable; see src/lib/context-menu-titlebar/index.js.
    initContextMenuTitlebar();

    // HyperMimic-only editor setting: adds a Markdown preview toggle to each comment bubble.
    initCommentMarkdownEditor();

    // HyperMimic-only editor setting: a toolbox button in the top-left of the workspace that
    // expands into a set of tool buttons.
    initWorkspaceToolbox();

    // HyperMimic-only editor setting: the zoom controls are drawn like the toolbox's buttons
    // (hides Blockly's round SVG artwork and overlays HTML buttons in the same corner).
    initZoomToolboxStyle();

    // HyperMimic-only editor setting: draws a minimap over the workspace showing
    // every stack and the current viewport; clicking it scrolls the workspace.
    initWorkspaceMinimap();

    // HyperMimic-only editor setting: turns modals into movable, resizable windows.
    initWindowModal();

    // HyperMimic-only editor setting: applies one consistent, theme-aware scrollbar
    // style across the editor. Toggles a class on <body>.
    initUnifiedScrollbars();

    // HyperMimic-only editor setting: stacks far outside the viewport are moved out of the
    // document instead of only being hidden. The initial value is passed to Blockly through
    // the workspace's inject options; this only handles later changes.
    initViewportCulling();

    // HyperMimic-only editor setting: renders the whole editor in a font of the user's choosing,
    // either one installed on the computer or one imported from a file. Injects a raw <style>
    // keyed off the stable class on the GUI's pageWrapper.
    initEditorFont();

    // HyperMimic-only editor setting: the stage + target selector column can be widened by
    // dragging the divider between it and the workspace.
    initResizeStage();

    // HyperMimic-only editor setting: the costume / sound list can be widened by dragging the
    // divider it shares with the asset editor.
    initResizeSelector();

    // HyperMimic-only editor setting: the backpack strip can be made taller by dragging the
    // divider along its top edge; the room comes out of the tabs above it.
    initResizeBackpack();

    // The project-title field can be widened past the GUI's 12rem cap by dragging a strip on its
    // inner edge. The strip uses the same look as the stage/selector dividers and follows RTL.
    initResizeTitle();

    // All three eyedroppers dim the whole GUI (not just the stage column) with a hole left over
    // the surface being sampled, so picking stays usable from the paint editor and block inputs.
    initColorPickerBackdrop();

    // HyperMimic-only editor setting: let the editor shrink below its default minimum viewport
    // size instead of showing scrollbars when the browser window is small. Toggles a class on
    // <body>; cancels the inline minWidth/minHeight written on the GUI's page wrapper.
    initNoMinViewport();

    // Apply the alert-style setting to Blockly's own alert/confirm calls too,
    // for builds where scratch-blocks was loaded before this bootstrap ran.
    installBlocklyDialogs();
};

export {initHyperMimic};
export default initHyperMimic;
