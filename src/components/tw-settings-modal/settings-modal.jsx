import {defineMessages, FormattedMessage, intlShape, injectIntl} from 'react-intl';
import PropTypes from 'prop-types';
import React from 'react';
import {guiAlert} from '../../lib/alert-dialogs';
import ReactDOM from 'react-dom';
import classNames from 'classnames';
import bindAll from 'lodash.bindall';
import Box from '../box/box.jsx';
import Modal from '../../containers/modal.jsx';
import FancyCheckbox from '../tw-fancy-checkbox/checkbox.jsx';
import Input from '../forms/input.jsx';
import BufferedInputHOC from '../forms/buffered-input-hoc.jsx';
import DocumentationLink from '../tw-documentation-link/documentation-link.jsx';
import FontDropdownItem from '../tw-fonts-modal/font-dropdown-item.jsx';
import HmSelect, {useMountTransition, useDropdownRect} from '../hm-select/select.jsx';
import styles from './settings-modal.css';
import inputStyles from '../forms/input.css';
import helpIcon from './help-icon.svg';
import {APP_NAME} from '../../lib/brand.js';
import {placeTabIndicator, watchTabIndicator} from '../../lib/tab-indicator.js';
import {createWorkspaceBackgroundPanel} from '../../lib/workspace-background/index.js';
import {createWorkspaceToolboxOrderPanel} from '../../lib/workspace-toolbox/settings-panel.js';
import {importEditorFont, resetEditorFont, selectGoogleFont} from '../../lib/editor-font/index.js';
import {getGoogleFontsList, searchGoogleFonts} from '../../lib/editor-font/google-fonts.js';
import {
    getSettings,
    setSetting,
    SETTING_BLOCK_PALETTE_UNCLIP,
    BLOCK_PALETTE_UNCLIP_DEFAULT,
    BLOCK_PALETTE_UNCLIP_ON,
    SETTING_BLOCK_PALETTE_RESIZE,
    BLOCK_PALETTE_RESIZE_DEFAULT,
    BLOCK_PALETTE_RESIZE_ON,
    SETTING_ALERT_STYLE,
    ALERT_STYLE_BROWSER,
    ALERT_STYLE_TOP_BAR,
    ALERT_STYLE_CENTER,
    SETTING_CONTEXT_MENU_STYLE,
    CONTEXT_MENU_STYLE_DEFAULT,
    CONTEXT_MENU_STYLE_LOOSE,
    SETTING_COMMENT_MARKDOWN_EDITOR,
    SETTING_ADD_FRAME_CONTEXT_MENU,
    SETTING_CANCEL_EDITOR_MARGINS,
    SETTING_DISABLE_GUI_CONTEXT_MENU,
    SETTING_AUTO_DISPLAY_README,
    SETTING_README_HTML_SUPPORT,
    SETTING_LOADING_ANIMATION,
    SETTING_WORKSPACE_TOOLBOX,
    SETTING_WORKSPACE_MINIMAP,
    SETTING_WORKSPACE_MINIMAP_CORNER,
    MINIMAP_CORNER_BOTTOM_RIGHT,
    MINIMAP_CORNER_BOTTOM_LEFT,
    MINIMAP_CORNER_TOP_RIGHT,
    MINIMAP_CORNER_TOP_LEFT,
    SETTING_WINDOW_MODAL,
    SETTING_UNIFY_SCROLLBARS,
    SETTING_VIEWPORT_CULLING,
    SETTING_FAST_PROJECT_LOADING,
    SETTING_BOX_SELECT,
    SETTING_DROPDOWN_HIDE_ANIMATION,
    SETTING_ALLOW_FRAMES,
    SETTING_STAGE_COLUMN_RESIZE,
    SETTING_SELECTOR_RESIZE,
    SETTING_BACKPACK_RESIZE,
    SETTING_EDITOR_FONT,
    SETTING_NO_MIN_VIEWPORT
} from '../../lib/hypermimic-settings.js';

/* eslint-disable react/no-multi-comp */

const BufferedInput = BufferedInputHOC(Input);

const messages = defineMessages({
    title: {
        defaultMessage: 'Advanced Settings',
        description: 'Title of settings modal',
        id: 'tw.settingsModal.title'
    },
    help: {
        defaultMessage: 'Click for help',
        description: 'Hover text of help icon in settings',
        id: 'tw.settingsModal.help'
    },
    tabProject: {
        defaultMessage: 'Project',
        description: 'Tab in settings modal',
        id: 'tw.settingsModal.tabProject'
    },
    tabHyperMimicGui: {
        defaultMessage: 'HyperMimic GUI',
        description: 'Tab in settings modal',
        id: 'tw.settingsModal.tabHyperMimicGui'
    },
    tabHyperMimicWorkspace: {
        defaultMessage: 'HyperMimic Workspace',
        description: 'Tab in settings modal',
        id: 'tw.settingsModal.tabHyperMimicWorkspace'
    },
    workSpace: {
        defaultMessage: 'Workspace',
        description: 'Settings modal section in the HyperMimic tab',
        id: 'hm.settingsModal.workSpace'
    },
    workspaceBackground: {
        defaultMessage: 'Workspace Background',
        description: 'Settings modal section in the HyperMimic tab',
        id: 'hm.settingsModal.workspaceBackground'
    },
    blockPaletteClip: {
        defaultMessage: 'Block Palette Clipping:',
        description: 'Block palette clipping setting',
        id: 'hm.settingsModal.blockPaletteClip'
    },
    blockPaletteClipHelp: {
        // eslint-disable-next-line max-len
        defaultMessage: 'By default the block palette behaves the way TurboWarp does, clipping anything that does not fit. Unclip Block Palette reveals the full contents of a partially hidden block while you hover it.',
        description: 'Block palette clipping setting help',
        id: 'hm.settingsModal.blockPaletteClipHelp'
    },
    blockPaletteClipDefault: {
        defaultMessage: 'Default (Clip Block Palette)',
        description: 'Option of the block palette clipping setting',
        id: 'hm.settingsModal.blockPaletteClip.default'
    },
    blockPaletteClipUnclip: {
        defaultMessage: 'Unclip Block Palette',
        description: 'Option of the block palette clipping setting',
        id: 'hm.settingsModal.blockPaletteClip.unclip'
    },
    blockPaletteResize: {
        defaultMessage: 'Block Palette Width:',
        description: 'Block palette width setting',
        id: 'hm.settingsModal.blockPaletteResize'
    },
    blockPaletteResizeHelp: {
        // eslint-disable-next-line max-len
        defaultMessage: 'Allow Changing the Width of the Block Palette lets you drag the handle on the edge of the palette to resize it, so it can show more or less at once.',
        description: 'Block palette width setting help',
        id: 'hm.settingsModal.blockPaletteResizeHelp'
    },
    blockPaletteResizeDefault: {
        defaultMessage: 'Default (Disable Resizing Palette Width)',
        description: 'Option of the block palette width setting',
        id: 'hm.settingsModal.blockPaletteResize.default'
    },
    blockPaletteResizeResize: {
        defaultMessage: 'Allow Changing the Width of the Block Palette',
        description: 'Option of the block palette width setting',
        id: 'hm.settingsModal.blockPaletteResize.resize'
    },
    stageColumnResize: {
        defaultMessage: 'Allow Changing the Width of the Stage and Target Selector',
        description: 'Stage column resize setting',
        id: 'hm.settingsModal.stageColumnResize'
    },
    stageColumnResizeHelp: {
        // eslint-disable-next-line max-len
        defaultMessage: 'Lets you drag the divider between the workspace and the stage to make the stage and the target selector wider, taking the room from the workspace. The stage itself keeps its size and is centred in the extra room; double-click the divider to go back.',
        description: 'Stage column resize setting help',
        id: 'hm.settingsModal.stageColumnResizeHelp'
    },
    selectorResize: {
        defaultMessage: 'Allow Changing the Width of the Costume and Sound List',
        description: 'Asset list resize setting',
        id: 'hm.settingsModal.selectorResize'
    },
    selectorResizeHelp: {
        // eslint-disable-next-line max-len
        defaultMessage: 'Lets you drag the divider between the costume/sound list and the editor to make the list wider, taking the room from the editor; double-click the divider to go back.',
        description: 'Asset list resize setting help',
        id: 'hm.settingsModal.selectorResizeHelp'
    },
    backpackResize: {
        defaultMessage: 'Allow Changing the Height of the Backpack',
        description: 'Backpack height resize setting',
        id: 'hm.settingsModal.backpackResize'
    },
    backpackResizeHelp: {
        // eslint-disable-next-line max-len
        defaultMessage: 'Lets you drag the divider along the top edge of the backpack to make it taller, taking the room from the tabs above; double-click the divider to go back.',
        description: 'Backpack height resize setting help',
        id: 'hm.settingsModal.backpackResizeHelp'
    },
    noMinViewport: {
        defaultMessage: 'Do not Specify a Minimum Browser Viewport Width/Height',
        description: 'No minimum viewport size setting',
        id: 'hm.settingsModal.noMinViewport'
    },
    noMinViewportHelp: {
        // eslint-disable-next-line max-len
        defaultMessage: 'By default the editor keeps a minimum width and height, showing scrollbars when the browser window is smaller than that. Turn this on to remove the minimum and let the editor shrink to fit any window size.',
        description: 'No minimum viewport size setting help',
        id: 'hm.settingsModal.noMinViewportHelp'
    },
    editorFontSection: {
        defaultMessage: 'Editor Font',
        description: 'Settings modal section in the HyperMimic GUI tab',
        id: 'hm.settingsModal.editorFont'
    },
    editorFontHelp: {
        // eslint-disable-next-line max-len
        defaultMessage: 'Renders the whole editor in a font of your choosing. Type the name of a font installed on your computer, or import a font file. Leave it empty to go back to the default font.',
        description: 'Editor font setting help',
        id: 'hm.settingsModal.editorFontHelp'
    },
    editorFontLabel: {
        defaultMessage: 'Font:',
        description: 'Label of the editor font setting',
        id: 'hm.settingsModal.editorFontLabel'
    },
    editorFontPlaceholder: {
        defaultMessage: 'Default',
        description: 'Placeholder of the editor font input',
        id: 'hm.settingsModal.editorFontPlaceholder'
    },
    editorFontImport: {
        defaultMessage: 'Import a font file',
        description: 'Button of the editor font setting',
        id: 'hm.settingsModal.editorFontImport'
    },
    editorFontReset: {
        defaultMessage: 'Restore default',
        description: 'Button of the editor font setting',
        id: 'hm.settingsModal.editorFontReset'
    },
    editorFontModeLocal: {
        defaultMessage: 'Local fonts',
        description: 'Tab of the editor font setting that shows the fonts installed on this computer',
        id: 'hm.settingsModal.editorFontModeLocal'
    },
    editorFontModeGoogle: {
        defaultMessage: 'Google Fonts',
        description: 'Tab of the editor font setting that shows cloud fonts from Google Fonts',
        id: 'hm.settingsModal.editorFontModeGoogle'
    },
    editorFontSearch: {
        defaultMessage: 'Search Google Fonts',
        description: 'Placeholder of the Google Fonts search in the editor font setting',
        id: 'hm.settingsModal.editorFontSearch'
    },
    editorFontSearching: {
        defaultMessage: 'Searching…',
        description: 'Shown while Google Fonts are being searched',
        id: 'hm.settingsModal.editorFontSearching'
    },
    editorFontNoResults: {
        defaultMessage: 'No matching fonts.',
        description: 'Shown when a Google Fonts search finds nothing',
        id: 'hm.settingsModal.editorFontNoResults'
    },
    editorFontUnavailable: {
        defaultMessage: 'The font list could not be loaded. You can still type a font name above, or import a font file.',
        description: 'Shown when the Google Fonts list cannot be loaded',
        id: 'hm.settingsModal.editorFontUnavailable'
    },
    editorFontLocalLoading: {
        defaultMessage: 'Loading the fonts on this computer…',
        description: 'Shown while the list of installed fonts is being read',
        id: 'hm.settingsModal.editorFontLocalLoading'
    },
    alertStyle: {
        defaultMessage: 'Alert Style:',
        description: 'Dialog appearance setting',
        id: 'hm.settingsModal.alertStyle'
    },
    alertStyleHelp: {
        defaultMessage: 'Choose how confirmations, prompts and alert messages look: the browser dialog, a slim bar at the top of the editor, or a centered question box.',
        description: 'Dialog appearance setting help',
        id: 'hm.settingsModal.alertStyleHelp'
    },
    alertStyleBrowser: {
        defaultMessage: 'Browser native',
        description: 'Dialog style: browser native',
        id: 'hm.settingsModal.alertStyle.browser'
    },
    alertStyleTopBar: {
        defaultMessage: 'Top bar',
        description: 'Dialog style: slim bar at the top of the editor',
        id: 'hm.settingsModal.alertStyle.topBar'
    },
    alertStyleCenter: {
        defaultMessage: 'Centered question',
        description: 'Dialog style: centered question box',
        id: 'hm.settingsModal.alertStyle.center'
    },
    contextMenuStyle: {
        defaultMessage: 'Context Menu Style:',
        description: 'Context menu style setting',
        id: 'hm.settingsModal.contextMenuStyle'
    },
    contextMenuStyleHelp: {
        defaultMessage: 'Default behaves the same as TurboWarp. Loose gives the editor context menus more room by increasing their spacing.',
        description: 'Context menu style setting help',
        id: 'hm.settingsModal.contextMenuStyleHelp'
    },
    contextMenuStyleDefault: {
        defaultMessage: 'Default',
        description: 'Option of the context menu style setting',
        id: 'hm.settingsModal.contextMenuStyle.default'
    },
    contextMenuStyleLoose: {
        defaultMessage: 'Loose',
        description: 'Option of the context menu style setting',
        id: 'hm.settingsModal.contextMenuStyle.loose'
    },
    commentMarkdownEditor: {
        defaultMessage: 'Comment Markdown Editor',
        description: 'Comment markdown editor setting',
        id: 'hm.settingsModal.commentMarkdownEditor'
    },
    commentMarkdownEditorHelp: {
        // eslint-disable-next-line max-len
        defaultMessage: 'Adds a button to the top bar of comments that switches the current comment between a Markdown preview and plain text.',
        description: 'Comment markdown editor setting help',
        id: 'hm.settingsModal.commentMarkdownEditorHelp'
    },
    addFrameContextMenu: {
        defaultMessage: "Add 'Add Frame' to Context Menu Item",
        description: 'Add Frame to context menu setting',
        id: 'hm.settingsModal.addFrameContextMenu'
    },
    addFrameContextMenuHelp: {
        defaultMessage: 'Adds an "Add Frame" item to the context menu. A frame is a collapsible, deletable container that can hold many blocks. Compatible with MistWarp (colors are not) and Gandi, among others.',
        description: 'Add Frame to context menu setting help',
        id: 'hm.settingsModal.addFrameContextMenuHelp'
    },
    interfaceSection: {
        defaultMessage: 'Interface',
        description: 'Settings modal section in the HyperMimic tab',
        id: 'hm.settingsModal.interface'
    },
    cancelEditorMargins: {
        defaultMessage: 'Cancel the margins and borders of various parts of the editor',
        description: 'Cancel editor margins and borders setting',
        id: 'hm.settingsModal.cancelEditorMargins'
    },
    cancelEditorMarginsHelp: {
        defaultMessage: 'Removes the margins and rounded corners around the backpack, the stage and the sprite stage panel, just like AstraEditor.',
        description: 'Cancel editor margins and borders setting help',
        id: 'hm.settingsModal.cancelEditorMarginsHelp'
    },
    disableGuiContextMenu: {
        defaultMessage: 'Disable the long-press-to-show-context-menu behavior in the GUI',
        description: 'Disable the long-press context menu setting',
        id: 'hm.settingsModal.disableGuiContextMenu'
    },
    disableGuiContextMenuHelp: {
        defaultMessage: 'Stops holding down the mouse button or touching and holding on sprites, costumes, sounds and monitors from opening the context menu. Right-clicking still opens it as usual.',
        description: 'Disable the long-press context menu setting help',
        id: 'hm.settingsModal.disableGuiContextMenuHelp'
    },
    readme: {
        defaultMessage: 'README',
        description: 'Settings modal section in the HyperMimic tab',
        id: 'hm.settingsModal.readme'
    },
    autoDisplayReadme: {
        defaultMessage: 'Automatically Display README',
        description: 'Automatically display README setting',
        id: 'hm.settingsModal.autoDisplayReadme'
    },
    autoDisplayReadmeHelp: {
        defaultMessage: 'After a project is opened, if there is a sprite named README, the README inside that sprite will automatically open in a popup, just like AstraEditor.',
        description: 'Automatically display README setting help',
        id: 'hm.settingsModal.autoDisplayReadmeHelp'
    },
    readmeHtmlSupport: {
        defaultMessage: 'Enable HTML Support',
        description: 'Enable HTML support in README setting',
        id: 'hm.settingsModal.readmeHtmlSupport'
    },
    readmeHtmlSupportHelp: {
        defaultMessage: 'Allows README to display HTML tags, just like AstraEditor.',
        description: 'Enable HTML support in README setting help',
        id: 'hm.settingsModal.readmeHtmlSupportHelp'
    },
    readmeHtmlSupportWarning: {
        defaultMessage: 'Some malicious READMEs may contain dangerous HTML content. We would like to add detection to prevent this, but that is very difficult. Therefore, only enable this setting if you trust the project you are opening and understand the risks.',
        description: 'Warning inside the HTML support help',
        id: 'hm.settingsModal.readmeHtmlSupportWarning'
    },
    loadingAnimation: {
        defaultMessage: 'Play the logo animation while loading',
        description: 'Loading animation setting in the GUI tab',
        id: 'hm.settingsModal.loadingAnimation'
    },
    loadingAnimationHelp: {
        defaultMessage: 'When a project or a project file is loading, the loading screen draws the HyperMimic logo. Turn this off to leave just the title and the progress bar, which can feel less janky on slower machines.',
        description: 'Loading animation setting help in the GUI tab',
        id: 'hm.settingsModal.loadingAnimationHelp'
    },
    workspaceToolbox: {
        defaultMessage: 'Workspace Toolbox',
        description: 'Workspace toolbox setting',
        id: 'hm.settingsModal.workspaceToolbox'
    },
    workspaceToolboxHelp: {
        defaultMessage: 'Adds a toolbox button in the top-right corner of the block workspace that expands into a set of tool buttons.',
        description: 'Workspace toolbox setting help',
        id: 'hm.settingsModal.workspaceToolboxHelp'
    },
    workspaceMinimap: {
        defaultMessage: 'Show minimap in the {corner} corner',
        description: 'Workspace minimap setting; corner is a dropdown of the four workspace corners',
        id: 'hm.settingsModal.workspaceMinimap'
    },
    workspaceMinimapBottomRight: {
        defaultMessage: 'bottom-right',
        description: 'Workspace minimap corner option: bottom-right',
        id: 'hm.settingsModal.workspaceMinimapBottomRight'
    },
    workspaceMinimapBottomLeft: {
        defaultMessage: 'bottom-left',
        description: 'Workspace minimap corner option: bottom-left',
        id: 'hm.settingsModal.workspaceMinimapBottomLeft'
    },
    workspaceMinimapTopRight: {
        defaultMessage: 'top-right',
        description: 'Workspace minimap corner option: top-right',
        id: 'hm.settingsModal.workspaceMinimapTopRight'
    },
    workspaceMinimapTopLeft: {
        defaultMessage: 'top-left',
        description: 'Workspace minimap corner option: top-left',
        id: 'hm.settingsModal.workspaceMinimapTopLeft'
    },
    workspaceMinimapHelp: {
        defaultMessage: 'Draws a small overview of all blocks in the corner of the workspace with a frame for the current view. Click it to scroll to a different area.',
        description: 'Workspace minimap setting help',
        id: 'hm.settingsModal.workspaceMinimapHelp'
    },
    windowModal: {
        defaultMessage: 'Convert modals to windows',
        description: 'Window modal setting',
        id: 'hm.settingsModal.windowModal'
    },
    windowModalHelp: {
        defaultMessage: 'Makes every modal draggable by its title bar and resizable from its edges and corners, like a desktop window.',
        description: 'Window modal setting help',
        id: 'hm.settingsModal.windowModalHelp'
    },
    unifyScrollbars: {
        defaultMessage: 'Unify all scrollbar styles',
        description: 'Unify scrollbar styles setting',
        id: 'hm.settingsModal.unifyScrollbars'
    },
    unifyScrollbarsHelp: {
        defaultMessage: 'Replaces the per-panel scrollbars (variable manager, menus, settings, preview, etc.) with a single, theme-aware style so every scrollbar in the editor looks the same. Blockly workspace/flyout/toolbox scrollbars are left untouched.',
        description: 'Unify scrollbar styles setting help',
        id: 'hm.settingsModal.unifyScrollbarsHelp'
    },
    viewportCulling: {
        defaultMessage: 'Unload off-screen blocks',
        description: 'Viewport culling setting',
        id: 'hm.settingsModal.viewportCulling'
    },
    viewportCullingHelp: {
        defaultMessage: 'Stacks far outside the visible area are removed from the page instead of only being hidden with CSS, so large projects scroll and zoom more smoothly. They reappear in the same place when you scroll back.',
        description: 'Viewport culling setting help',
        id: 'hm.settingsModal.viewportCullingHelp'
    },
    fastProjectLoading: {
        defaultMessage: 'Optimize project loading',
        description: 'Optimize project loading setting',
        id: 'hm.settingsModal.fastProjectLoading'
    },
    fastProjectLoadingHelp: {
        defaultMessage: 'Speeds up opening large projects with native inflate/JSON parsing, deferred SVG costume decoding, and frame-by-frame block workspace filling. Turn this off to use the original, more compatible loading path if a project will not open. Takes effect the next time you open a project.',
        description: 'Optimize project loading setting help',
        id: 'hm.settingsModal.fastProjectLoadingHelp'
    },
    boxSelect: {
        defaultMessage: 'Select blocks with ctrl + drag',
        description: 'Ctrl + drag box selection setting',
        id: 'hm.settingsModal.boxSelect'
    },
    boxSelectHelp: {
        defaultMessage: 'Holding ctrl and dragging on an empty part of the workspace draws a selection box around the blocks it touches. Turn this off if the box keeps appearing when you meant to pan the workspace.',
        description: 'Ctrl + drag box selection setting help',
        id: 'hm.settingsModal.boxSelectHelp'
    },
    dropdownHideAnimation: {
        defaultMessage: 'Animate drop-down closing',
        description: 'Setting that controls whether drop-down menus fade out when closing',
        id: 'hm.settingsModal.dropdownHideAnimation'
    },
    dropdownHideAnimationHelp: {
        defaultMessage: 'When a drop-down closes, such as the value shown after clicking a reporter block, it flies back and fades out over 0.25 seconds. Turn this off to close them instantly instead.',
        description: 'Help text of the drop-down hide animation setting',
        id: 'hm.settingsModal.dropdownHideAnimationHelp'
    },
    allowFrames: {
        defaultMessage: 'Allow adding frames',
        description: 'Setting that controls whether the right-click menu can create a frame (a titled box around a group of blocks)',
        id: 'hm.settingsModal.allowFrames'
    },
    allowFramesHelp: {
        defaultMessage: 'A frame is the bordered, titled box that groups scripts together. Turned off, the right-click menu no longer offers to create one -- neither on empty workspace nor for a box selection. Frames already in the project stay where they are.',
        description: 'Help text of the allow-frames setting',
        id: 'hm.settingsModal.allowFramesHelp'
    }
});

const BLOCK_PALETTE_CLIP_OPTIONS = [
    {
        value: BLOCK_PALETTE_UNCLIP_DEFAULT,
        message: messages.blockPaletteClipDefault
    },
    {
        value: BLOCK_PALETTE_UNCLIP_ON,
        message: messages.blockPaletteClipUnclip
    }
];

const BLOCK_PALETTE_RESIZE_OPTIONS = [
    {
        value: BLOCK_PALETTE_RESIZE_DEFAULT,
        message: messages.blockPaletteResizeDefault
    },
    {
        value: BLOCK_PALETTE_RESIZE_ON,
        message: messages.blockPaletteResizeResize
    }
];

const ALERT_STYLE_OPTIONS = [
    {
        value: ALERT_STYLE_BROWSER,
        message: messages.alertStyleBrowser
    },
    {
        value: ALERT_STYLE_TOP_BAR,
        message: messages.alertStyleTopBar
    },
    {
        value: ALERT_STYLE_CENTER,
        message: messages.alertStyleCenter
    }
];

const CONTEXT_MENU_STYLE_OPTIONS = [
    {
        value: CONTEXT_MENU_STYLE_DEFAULT,
        message: messages.contextMenuStyleDefault
    },
    {
        value: CONTEXT_MENU_STYLE_LOOSE,
        message: messages.contextMenuStyleLoose
    }
];

const LearnMore = props => (
    <React.Fragment>
        {' '}
        <DocumentationLink {...props}>
            <FormattedMessage
                defaultMessage="Learn more."
                id="gui.alerts.cloudInfoLearnMore"
            />
        </DocumentationLink>
    </React.Fragment>
);

/**
 * The fonts installed on this computer, for the editor font input's dropdown -- the same list the
 * fonts modal offers (components/tw-fonts-modal/font-name.jsx), through the same Chrome-only
 * queryLocalFonts() API. Resolved once and cached: the API asks the user for permission, so it
 * must not be re-run on every keystroke.
 *
 * When the API is missing or the permission is refused, a list of the usual suspects stands in.
 * They are common enough to be worth suggesting, and picking one that is not installed is no worse
 * than typing its name.
 * @returns {Promise<string[]>} font family names, sorted
 */
const FALLBACK_LOCAL_FONTS = [
    'Arial',
    'Arial Black',
    'Calibri',
    'Cambria',
    'Comic Sans MS',
    'Consolas',
    'Courier New',
    'Georgia',
    'Helvetica',
    'Helvetica Neue',
    'Impact',
    'Lucida Console',
    'Lucida Sans Unicode',
    'Palatino Linotype',
    'Segoe UI',
    'Tahoma',
    'Times New Roman',
    'Trebuchet MS',
    'Verdana'
];
let localFontsCache = null;
const loadLocalFonts = () => {
    if (localFontsCache) return Promise.resolve(localFontsCache);
    // eslint-disable-next-line no-undef
    if (typeof queryLocalFonts !== 'function') {
        localFontsCache = FALLBACK_LOCAL_FONTS;
        return Promise.resolve(localFontsCache);
    }
    // eslint-disable-next-line no-undef
    return queryLocalFonts()
        .then(fonts => {
            localFontsCache = [...new Set((fonts || []).map(font => font.family))]
                .sort((a, b) => a.localeCompare(b));
            return localFontsCache;
        })
        .catch(() => {
            localFontsCache = FALLBACK_LOCAL_FONTS;
            return localFontsCache;
        });
};

/**
 * The editor font control: a family name, a file import, a reset, a dropdown of the fonts
 * installed on this computer, and a searchable list of Google Fonts to pick from. The two lists
 * are borrowed from the Bilup fork's fonts window -- the local one through the same
 * queryLocalFonts() API, the Google one from the public metadata endpoint with a popular fallback.
 *
 * `intl` is injected so the component can be used straight from render, like the controls
 * around it.
 */
/**
 * Track the bounding rect of an input wrapper while its dropdown is open. The
 * dropdown is portaled out of the modal (whose body scrolls and clips), so it
 * has to follow the input: the window can be resized, the body scrolled, and
 * with the window-modal setting the whole dialog dragged around.
 * Shared by the local-font and Google-font pickers so both behave the same.
 */


const EditorFontSetting = injectIntl(({value, onChange, onImport, onReset, onPickGoogleFont, intl}) => {
    const [googleQuery, setGoogleQuery] = React.useState('');
    const [googleFonts, setGoogleFonts] = React.useState([]);
    const [googleLoading, setGoogleLoading] = React.useState(false);
    const [googleFailed, setGoogleFailed] = React.useState(false);
    const searchTimeout = React.useRef(null);
    // The import button is a plain <button> that clicks this hidden input, the same pairing the
    // workspace background panel uses (see lib/workspace-background/index.js).
    const fileInput = React.useRef(null);
    // Which source the controls show: fonts installed on this computer, or cloud
    // fonts from Google Fonts. The two never share a page; the toggle below
    // switches between them.
    const [fontMode, setFontMode] = React.useState('local');

    // ---- Local fonts dropdown ----
    const [localFonts, setLocalFonts] = React.useState([]);
    const [localFontsLoading, setLocalFontsLoading] = React.useState(false);
    const [localFontsOpen, setLocalFontsOpen] = React.useState(false);
    const [localFontsMounted, localFontsClosing] = useMountTransition(localFontsOpen);
    // Google picker: same interaction as the local one -- an input with a
    // portaled dropdown -- so the two modes look and behave alike.
    const [googleOpen, setGoogleOpen] = React.useState(false);
    const [googleMounted, googleClosing] = useMountTransition(googleOpen);
    // What the font box holds right now. It is kept here rather than in a BufferedInput because
    // the dropdown below filters on it while the user types -- BufferedInput hides the in-flight
    // text in its own state and only hands it over on blur or <enter>.
    const [typed, setTyped] = React.useState(value);
    // Follow the setting when it changes from the outside (a Google pick, the reset button).
    React.useEffect(() => {
        setTyped(value);
    }, [value]);
    const inputWrap = React.useRef(null);
    const googleWrap = React.useRef(null);
    const localFontsRequested = React.useRef(false);
    const localFontsRect = useDropdownRect(localFontsOpen, inputWrap);
    const googleRect = useDropdownRect(googleOpen, googleWrap);

    // Loaded on the first focus rather than on mount: queryLocalFonts() asks for a permission, and
    // a click is both a better moment to ask and a gesture some browsers require.
    const ensureLocalFonts = () => {
        if (localFontsRequested.current) return;
        localFontsRequested.current = true;
        setLocalFontsLoading(true);
        loadLocalFonts().then(fonts => {
            setLocalFonts(fonts);
            setLocalFontsLoading(false);
        });
    };

    const handlePickLocalFont = family => {
        setTyped(family);
        onChange(family);
        setLocalFontsOpen(false);
    };

    // Google picks close the dropdown and put the chosen family in the box, the
    // same way the local picker does; the remote list then no longer matters.
    const handlePickGoogleFont = family => {
        setGoogleQuery(family);
        setGoogleOpen(false);
        onPickGoogleFont(family);
    };

    // The popular list is loaded on the first focus of the Google input, like the
    // local picker asks for its permission: no network request until the user
    // actually opens the Google picker.
    const googleListRequested = React.useRef(false);
    const ensureGoogleFonts = () => {
        if (googleListRequested.current) return;
        googleListRequested.current = true;
        // The spinner shows while the metadata is fetched (or until it gives up
        // and the popular list takes over) -- otherwise the dropdown is just blank.
        setGoogleLoading(true);
        let cancelled = false;
        getGoogleFontsList()
            .then(fonts => {
                if (cancelled) return;
                setGoogleFonts(fonts.slice(0, 8));
            })
            .catch(() => {
                if (!cancelled) setGoogleFailed(true);
            })
            .then(() => {
                if (!cancelled) setGoogleLoading(false);
            });
        return () => {
            cancelled = true;
        };
    };

    const search = query => {
        setGoogleQuery(query);
        if (searchTimeout.current) clearTimeout(searchTimeout.current);
        const trimmed = query.trim();
        if (!trimmed) {
            // Back to the popular list; clear the in-flight spinner too, or a
            // search cancelled by emptying the box would leave it spinning.
            setGoogleLoading(false);
            getGoogleFontsList()
                .then(fonts => setGoogleFonts(fonts.slice(0, 8)))
                .catch(() => setGoogleFailed(true));
            return;
        }
        setGoogleLoading(true);
        searchTimeout.current = setTimeout(() => {
            searchGoogleFonts(trimmed)
                .then(results => setGoogleFonts(results))
                .catch(() => setGoogleFailed(true))
                .then(() => setGoogleLoading(false));
        }, 300);
    };

    React.useEffect(() => () => {
        if (searchTimeout.current) clearTimeout(searchTimeout.current);
    }, []);

    // Scrolling anywhere outside the portaled lists collapses them; wheeling inside
    // a list scrolls its own content.
    React.useEffect(() => {
        if (!localFontsOpen && !googleOpen) return undefined;
        const onWheel = e => {
            const list = e.target && e.target.closest &&
                e.target.closest('[class*="editor-font-local-list"]');
            if (list) return;
            setLocalFontsOpen(false);
            setGoogleOpen(false);
        };
        document.addEventListener('wheel', onWheel, {passive: true});
        return () => document.removeEventListener('wheel', onWheel);
    }, [localFontsOpen, googleOpen]);

    const localFontQuery = (typed || value || '').trim().toLowerCase();
    const filteredLocalFonts = localFontQuery ?
        localFonts.filter(family => family.toLowerCase().includes(localFontQuery)) :
        localFonts;

    return (
        <Setting
            help={<FormattedMessage {...messages.editorFontHelp} />}
            primary={
                <div className={styles.editorFontSetting}>
                    <div className={styles.editorFontHeader}>
                        <span>{intl.formatMessage(messages.editorFontLabel)}</span>
                        <div className={styles.editorFontModeToggle}>
                            <button
                                type="button"
                                className={fontMode === 'local' ? styles.editorFontModeActive : undefined}
                                onClick={() => {
                                    setFontMode('local');
                                    // Permission prompt for queryLocalFonts belongs to a click on
                                    // this tab, the same as the first focus of the input.
                                    ensureLocalFonts();
                                }}
                            >
                                {intl.formatMessage(messages.editorFontModeLocal)}
                            </button>
                            <button
                                type="button"
                                className={fontMode === 'google' ? styles.editorFontModeActive : undefined}
                                onClick={() => setFontMode('google')}
                            >
                                {intl.formatMessage(messages.editorFontModeGoogle)}
                            </button>
                        </div>
                    </div>
                    {fontMode === 'local' ? (
                    <div className={styles.editorFontControls}>
                        {/* The wrapper only exists to be measured by the dropdown below. */}
                        <div
                            className={styles.editorFontInputWrap}
                            ref={inputWrap}
                        >
                            <Input
                                className={styles.editorFontInput}
                                value={typed}
                                onChange={e => setTyped(e.target.value)}
                                onFocus={() => {
                                    ensureLocalFonts();
                                    setLocalFontsOpen(true);
                                }}
                                onBlur={() => {
                                    onChange(typed.trim());
                                    setLocalFontsOpen(false);
                                }}
                                // Enter commits and closes the dropdown the same way blurring does.
                                onKeyDown={e => {
                                    if (e.key === 'Enter') e.currentTarget.blur();
                                }}
                                placeholder={intl.formatMessage(messages.editorFontPlaceholder)}
                            />
                        </div>
                        {localFontsMounted && localFontsRect && ReactDOM.createPortal(
                            <div
                                className={classNames(styles.editorFontLocalList, {
                                    [styles.hmDropdownListClosing]: localFontsClosing
                                })}
                                style={{
                                    left: `${localFontsRect.left - 4}px`,
                                    top: `${localFontsRect.bottom + 4}px`,
                                    width: `${localFontsRect.width + 8}px`
                                }}
                                // Keep the click that picks a font from reaching the input's blur
                                // handler first: the items select on mousedown, like the fonts
                                // modal's own dropdown does.
                                onMouseDown={e => e.preventDefault()}
                            >
                                {filteredLocalFonts.map(family => (
                                    <FontDropdownItem
                                        key={family}
                                        family={family}
                                        onSelect={handlePickLocalFont}
                                    />
                                ))}
                                {filteredLocalFonts.length === 0 && (
                                    <div className={styles.editorFontHint}>
                                        {intl.formatMessage(localFontsLoading ?
                                            messages.editorFontLocalLoading :
                                            messages.editorFontNoResults)}
                                    </div>
                                )}
                            </div>,
                            document.body
                        )}
                        {/* hm-settings-button is the shared button look the workspace background panel uses
                           (a global class, injected by lib/workspace-background). The file input
                           sits outside the button so both controls are plain <button>s -- a
                           <label> wrapping it boxes differently and comes out a different height. */}
                        <input
                            ref={fileInput}
                            type="file"
                            accept=".ttf,.otf,.woff,.woff2"
                            onChange={onImport}
                            style={{display: 'none'}}
                        />
                        <button
                            className="hm-settings-button"
                            type="button"
                            onClick={() => fileInput.current && fileInput.current.click()}
                        >
                            {intl.formatMessage(messages.editorFontImport)}
                        </button>
                        <button
                            className="hm-settings-button"
                            type="button"
                            onClick={onReset}
                        >
                            {intl.formatMessage(messages.editorFontReset)}
                        </button>
                    </div>
                    ) : (
                    <div className={styles.editorFontControls}>
                        {/* Same shape as the local picker: a plain controlled input (not a
                           BufferedInput -- the list searches as you type) with a portaled
                           dropdown that opens on focus. */}
                        <div
                            className={styles.editorFontInputWrap}
                            ref={googleWrap}
                        >
                            <Input
                                className={styles.editorFontInput}
                                value={googleQuery}
                                onChange={e => search(e.target.value)}
                                onFocus={() => {
                                    ensureGoogleFonts();
                                    setGoogleOpen(true);
                                }}
                                onBlur={() => setGoogleOpen(false)}
                                // Enter commits like blur, the same as the local input.
                                onKeyDown={e => {
                                    if (e.key === 'Enter') e.currentTarget.blur();
                                }}
                                placeholder={intl.formatMessage(messages.editorFontSearch)}
                            />
                        </div>
                        {googleMounted && googleRect && ReactDOM.createPortal(
                            <div
                                className={classNames(styles.editorFontLocalList, {
                                    [styles.hmDropdownListClosing]: googleClosing
                                })}
                                style={{
                                    left: `${googleRect.left - 4}px`,
                                    top: `${googleRect.bottom + 4}px`,
                                    width: `${googleRect.width + 8}px`
                                }}
                                // Selecting on mousedown (the items use it) keeps the input from
                                // blurring first, exactly like the local dropdown.
                                onMouseDown={e => e.preventDefault()}
                            >
                                {googleLoading && (
                                    <div className={styles.editorFontHint}>
                                        {intl.formatMessage(messages.editorFontSearching)}
                                    </div>
                                )}
                                {!googleLoading && googleFailed && (
                                    <div className={styles.editorFontHint}>
                                        {intl.formatMessage(messages.editorFontUnavailable)}
                                    </div>
                                )}
                                {!googleLoading && !googleFailed && googleFonts.length === 0 && (
                                    <div className={styles.editorFontHint}>
                                        {intl.formatMessage(messages.editorFontNoResults)}
                                    </div>
                                )}
                                {!googleLoading && !googleFailed && googleFonts.map(font => (
                                    <FontDropdownItem
                                        key={font.family}
                                        family={font.family}
                                        onSelect={handlePickGoogleFont}
                                    />
                                ))}
                            </div>,
                            document.body
                        )}
                    </div>
                    )}
                </div>
            }
            secondary={null}
        />
    );
});

class UnwrappedSetting extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleClickHelp'
        ]);
        this.state = {
            helpVisible: false
        };
    }
    componentDidUpdate (prevProps) {
        if (this.props.active && !prevProps.active) {
            // eslint-disable-next-line react/no-did-update-set-state
            this.setState({
                helpVisible: true
            });
        }
    }
    handleClickHelp () {
        this.setState(prevState => ({
            helpVisible: !prevState.helpVisible
        }));
    }
    render () {
        const hasHelp = Boolean(this.props.help || this.props.slug);
        return (
            <div
                className={classNames(styles.setting, {
                    [styles.active]: this.props.active,
                    [styles.settingDisabled]: this.props.disabled
                })}
            >
                <div className={styles.label}>
                    {this.props.primary}
                    {hasHelp && (
                        <button
                            className={styles.helpIcon}
                            onClick={this.handleClickHelp}
                            title={this.props.intl.formatMessage(messages.help)}
                        >
                            <img
                                src={helpIcon}
                                draggable={false}
                            />
                        </button>
                    )}
                </div>
                {hasHelp && (
                    <div
                        className={classNames(styles.detail, {
                            [styles.detailCollapsed]: !this.state.helpVisible
                        })}
                    >
                        <div className={styles.detailInner}>
                            {this.props.help}
                            {this.props.slug && <LearnMore slug={this.props.slug} />}
                        </div>
                    </div>
                )}
                {this.props.secondary}
            </div>
        );
    }
}
UnwrappedSetting.propTypes = {
    intl: intlShape,
    active: PropTypes.bool,
    disabled: PropTypes.bool,
    help: PropTypes.node,
    primary: PropTypes.node,
    secondary: PropTypes.node,
    slug: PropTypes.string
};
const Setting = injectIntl(UnwrappedSetting);

const BooleanSetting = ({value, onChange, label, disabled, ...props}) => (
    <Setting
        {...props}
        disabled={disabled}
        active={value && !disabled}
        primary={
            <label className={classNames(styles.label, {
                [styles.labelDisabled]: disabled
            })}
            >
                <FancyCheckbox
                    className={styles.checkbox}
                    checked={value}
                    disabled={disabled}
                    onChange={onChange}
                />
                {label}
            </label>
        }
    />
);
BooleanSetting.propTypes = {
    onChange: PropTypes.func.isRequired,
    value: PropTypes.bool.isRequired,
    label: PropTypes.node.isRequired,
    disabled: PropTypes.bool
};

const HighQualityPen = props => (
    <BooleanSetting
        {...props}
        label={
            <FormattedMessage
                defaultMessage="High Quality Pen"
                description="High quality pen setting"
                id="tw.settingsModal.highQualityPen"
            />
        }
        help={
            <FormattedMessage
                // eslint-disable-next-line max-len
                defaultMessage="Allows pen projects to render at higher resolutions and disables some coordinate rounding in the editor. Not all projects benefit from this setting and it may impact performance."
                description="High quality pen setting help"
                id="tw.settingsModal.highQualityPenHelp"
            />
        }
        slug="high-quality-pen"
    />
);

const CustomFPS = props => (
    <BooleanSetting
        value={props.framerate !== 30}
        onChange={props.onChange}
        label={
            <FormattedMessage
                defaultMessage="60 FPS (Custom FPS)"
                description="FPS setting"
                id="tw.settingsModal.fps"
            />
        }
        help={
            <FormattedMessage
                // eslint-disable-next-line max-len
                defaultMessage="Runs scripts 60 times per second instead of 30. Most projects will not work properly with this enabled. You should try Interpolation with 60 FPS mode disabled if that is the case. {customFramerate}."
                description="FPS setting help"
                id="tw.settingsModal.fpsHelp"
                values={{
                    customFramerate: (
                        <a
                            onClick={props.onCustomizeFramerate}
                            tabIndex="0"
                        >
                            <FormattedMessage
                                defaultMessage="Click to use a framerate other than 30 or 60"
                                description="FPS settings help"
                                id="tw.settingsModal.fpsHelp.customFramerate"
                            />
                        </a>
                    )
                }}
            />
        }
        slug="custom-fps"
    />
);
CustomFPS.propTypes = {
    framerate: PropTypes.number,
    onChange: PropTypes.func,
    onCustomizeFramerate: PropTypes.func
};

const Interpolation = props => (
    <BooleanSetting
        {...props}
        label={
            <FormattedMessage
                defaultMessage="Interpolation"
                description="Interpolation setting"
                id="tw.settingsModal.interpolation"
            />
        }
        help={
            <FormattedMessage
                // eslint-disable-next-line max-len
                defaultMessage="Makes projects appear smoother by interpolating sprite motion. Interpolation should not be used on 3D projects, raytracers, pen projects, and laggy projects as interpolation will make them run slower without making them appear smoother."
                description="Interpolation setting help"
                id="tw.settingsModal.interpolationHelp"
            />
        }
        slug="interpolation"
    />
);

const InfiniteClones = props => (
    <BooleanSetting
        {...props}
        label={
            <FormattedMessage
                defaultMessage="Infinite Clones"
                description="Infinite Clones setting"
                id="tw.settingsModal.infiniteClones"
            />
        }
        help={
            <FormattedMessage
                defaultMessage="Disables Scratch's 300 clone limit."
                description="Infinite Clones setting help"
                id="tw.settingsModal.infiniteClonesHelp"
            />
        }
        slug="infinite-clones"
    />
);

const RemoveFencing = props => (
    <BooleanSetting
        {...props}
        label={
            <FormattedMessage
                defaultMessage="Remove Fencing"
                description="Remove Fencing setting"
                id="tw.settingsModal.removeFencing"
            />
        }
        help={
            <FormattedMessage
                // eslint-disable-next-line max-len
                defaultMessage="Allows sprites to move offscreen, become as large or as small as they want, and makes touching blocks work offscreen."
                description="Remove Fencing setting help"
                id="tw.settingsModal.removeFencingHelp"
            />
        }
        slug="remove-fencing"
    />
);

const RemoveMiscLimits = props => (
    <BooleanSetting
        {...props}
        label={
            <FormattedMessage
                defaultMessage="Remove Miscellaneous Limits"
                description="Remove Miscellaneous Limits setting"
                id="tw.settingsModal.removeMiscLimits"
            />
        }
        help={
            <FormattedMessage
                defaultMessage="Removes sound effect limits and pen size limits."
                description="Remove Miscellaneous Limits setting help"
                id="tw.settingsModal.removeMiscLimitsHelp"
            />
        }
        slug="remove-misc-limits"
    />
);

const WarpTimer = props => (
    <BooleanSetting
        {...props}
        label={
            <FormattedMessage
                defaultMessage="Warp Timer"
                description="Warp Timer setting"
                id="tw.settingsModal.warpTimer"
            />
        }
        help={
            <FormattedMessage
                // eslint-disable-next-line max-len
                defaultMessage="Makes scripts check if they are stuck in a long or infinite loop and run at a low framerate instead of getting stuck until the loop finishes. This fixes most crashes but has a significant performance impact, so it's only enabled by default in the editor."
                description="Warp Timer help"
                id="tw.settingsModal.warpTimerHelp"
            />
        }
        slug="warp-timer"
    />
);

const DisableCompiler = props => (
    <BooleanSetting
        {...props}
        label={
            <FormattedMessage
                defaultMessage="Disable Compiler"
                description="Disable Compiler setting"
                id="tw.settingsModal.disableCompiler"
            />
        }
        help={
            <FormattedMessage
                // eslint-disable-next-line max-len
                defaultMessage="Disables the {APP_NAME} compiler. You may want to enable this while editing projects so that scripts update immediately. Otherwise, you should never enable this."
                description="Disable Compiler help"
                id="tw.settingsModal.disableCompilerHelp"
                values={{
                    APP_NAME
                }}
            />
        }
        slug="disable-compiler"
    />
);

const CustomStageSize = ({
    customStageSizeEnabled,
    stageWidth,
    onStageWidthChange,
    stageHeight,
    onStageHeightChange
}) => (
    <Setting
        active={customStageSizeEnabled}
        primary={(
            <div className={classNames(styles.label, styles.customStageSize)}>
                <FormattedMessage
                    defaultMessage="Custom Stage Size:"
                    description="Custom Stage Size option"
                    id="tw.settingsModal.customStageSize"
                />
                <BufferedInput
                    value={stageWidth}
                    onSubmit={onStageWidthChange}
                    className={styles.customStageSizeInput}
                    type="number"
                    min="0"
                    max="1024"
                    step="1"
                />
                <span>{'×'}</span>
                <BufferedInput
                    value={stageHeight}
                    onSubmit={onStageHeightChange}
                    className={styles.customStageSizeInput}
                    type="number"
                    min="0"
                    max="1024"
                    step="1"
                />
            </div>
        )}
        secondary={
            (stageWidth >= 1000 || stageHeight >= 1000) && (
                <div className={styles.warning}>
                    <FormattedMessage
                        // eslint-disable-next-line max-len
                        defaultMessage="Using a custom stage size this large is not recommended! Instead, use a lower size with the same aspect ratio and let fullscreen mode upscale it to match the user's display."
                        description="Warning about using stages that are too large in settings modal"
                        id="tw.settingsModal.largeStageWarning"
                    />
                    <LearnMore slug="custom-stage-size" />
                </div>
            )
        }
        help={(
            <FormattedMessage
                // eslint-disable-next-line max-len
                defaultMessage="Changes the size of the Scratch stage from 480x360 to something else. Try 640x360 to make the stage widescreen. Very few projects will handle this properly."
                description="Custom Stage Size option"
                id="tw.settingsModal.customStageSizeHelp"
            />
        )}
        slug="custom-stage-size"
    />
);
CustomStageSize.propTypes = {
    customStageSizeEnabled: PropTypes.bool,
    stageWidth: PropTypes.number,
    onStageWidthChange: PropTypes.func,
    stageHeight: PropTypes.number,
    onStageHeightChange: PropTypes.func
};

const StoreProjectOptions = ({onStoreProjectOptions}) => (
    <div className={styles.setting}>
        <div>
            <button
                onClick={onStoreProjectOptions}
                className={styles.button}
            >
                <FormattedMessage
                    defaultMessage="Store settings in project"
                    description="Button in settings modal"
                    id="tw.settingsModal.storeProjectOptions"
                />
            </button>
            <p className={styles.note}>
                <FormattedMessage
                    // eslint-disable-next-line max-len
                    defaultMessage="Stores the selected settings in the project so they will be automatically applied when {APP_NAME} loads this project. Warp timer and disable compiler will not be saved."
                    description="Help text for the store settings in project button"
                    id="tw.settingsModal.storeProjectOptionsHelp"
                    values={{
                        APP_NAME
                    }}
                />
            </p>
        </div>
    </div>
);
StoreProjectOptions.propTypes = {
    onStoreProjectOptions: PropTypes.func
};

const DropdownSetting = ({label, value, options, onChange, help, slug}) => (
    <Setting
        help={help}
        slug={slug}
        primary={
            <div className={classNames(styles.label, styles.dropdownSetting)}>
                <span>{label}</span>
                <HmSelect
                    value={value}
                    options={options}
                    // The container's handler reads e.target.value (it used to sit on
                    // a native <select>); adapt the value-only callback to that shape.
                    onChange={v => onChange({target: {value: v}})}
                />
            </div>
        }
    />
);

DropdownSetting.propTypes = {
    label: PropTypes.node,
    value: PropTypes.string,
    options: PropTypes.arrayOf(PropTypes.shape({
        value: PropTypes.string.isRequired,
        label: PropTypes.node.isRequired
    })).isRequired,
    onChange: PropTypes.func,
    help: PropTypes.node,
    slug: PropTypes.string
};

const Header = ({children, collapsed, onToggle}) => (
    <div className={styles.header}>
        {onToggle && (
            <button
                className={classNames(styles.headerToggle, {
                    [styles.headerToggleCollapsed]: collapsed
                })}
                onClick={onToggle}
                aria-expanded={!collapsed}
            >
                <span className={styles.headerToggleIcon} />
            </button>
        )}
        {children}
        <div className={styles.divider} />
    </div>
);
Header.propTypes = {
    children: PropTypes.node,
    collapsed: PropTypes.bool,
    onToggle: PropTypes.func
};

/**
 * A header followed by the settings it owns. When `onToggle` is given the header grows a chevron
 * on its left which folds the section away.
 *
 * The fold is animated with `grid-template-rows: 1fr -> 0fr` rather than a max-height guess: the
 * track can be transitioned between a real size and zero, so the section always ends up exactly
 * closed without a hardcoded height to keep in sync with its contents. The inner element has to
 * opt into `overflow: hidden; min-height: 0` for the row to be allowed to shrink below its content.
 */
const Section = ({title, collapsed, onToggle, children}) => (
    <div className={styles.section}>
        <Header
            collapsed={collapsed}
            onToggle={onToggle}
        >
            {title}
        </Header>
        <div
            className={classNames(styles.sectionContent, {
                [styles.sectionContentCollapsed]: collapsed
            })}
        >
            <div className={styles.sectionContentInner}>
                {children}
            </div>
        </div>
    </div>
);
Section.propTypes = {
    children: PropTypes.node,
    title: PropTypes.node,
    collapsed: PropTypes.bool,
    onToggle: PropTypes.func
};

const TAB_PROJECT = 'project';
const TAB_HYPERMIMIC_GUI = 'hypermimic-gui';
const TAB_HYPERMIMIC_WORKSPACE = 'hypermimic-workspace';

class SettingsModalComponent extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleSelectProjectTab',
            'handleSelectHyperMimicGuiTab',
            'handleSelectHyperMimicWorkspaceTab',
            'handleSettingChange',
            'handleToggleSetting',
            'handleDropdownChange',
            'handleToggleSection',
            'handleEditorFontChange',
            'handleEditorFontImport',
            'handleEditorFontReset',
            'handleEditorFontPickGoogleFont',
            'setWorkspaceBackgroundHost',
            'mountWorkspaceBackgroundPanel',
            'unmountWorkspaceBackgroundPanel',
            'setWorkspaceToolboxOrderHost',
            'mountWorkspaceToolboxOrderPanel',
            'unmountWorkspaceToolboxOrderPanel',
            'setTabIndicator'
        ]);
        this.state = {
            selectedTab: TAB_PROJECT,
            settings: getSettings(),
            // Section names that have been folded away. Purely presentational, so it is not worth
            // a trip through the settings storage. Workspace Background starts folded: it is the
            // bulkiest block in the tab and most people never touch it.
            collapsedSections: {workspaceBackground: true}
        };
        this.workspaceBackgroundHost = null;
        this.workspaceBackgroundUnmount = null;
        this.workspaceToolboxOrderHost = null;
        this.workspaceToolboxOrderUnmount = null;
        this.tabStrip = null;
        this.tabIndicator = null;
        this.unwatchTabIndicator = null;
    }
    componentWillUnmount () {
        this.unmountWorkspaceBackgroundPanel();
        this.unmountWorkspaceToolboxOrderPanel();
        this.detachTabIndicator();
    }
    componentDidUpdate (prevProps, prevState) {
        if (prevState.selectedTab !== this.state.selectedTab) {
            this.syncTabIndicator(true);
        } else if (prevProps.intl.locale !== this.props.intl.locale) {
            // Tab labels change length with the language, so the bar is off its tab until
            // it is re-measured. Not animated: nothing about the bar itself changed.
            this.syncTabIndicator(false);
        }
    }
    /**
     * The active tab's underline is a single shared element (see src/lib/tab-indicator.js),
     * so it has to be re-positioned whenever the selected tab changes.
     */
    syncTabIndicator (animate) {
        if (!this.tabStrip || !this.tabIndicator) {
            return;
        }
        placeTabIndicator(
            this.tabStrip,
            this.tabIndicator,
            this.tabStrip.querySelector(`.${styles.tabActive}`),
            animate
        );
    }
    detachTabIndicator () {
        if (this.unwatchTabIndicator) {
            this.unwatchTabIndicator();
            this.unwatchTabIndicator = null;
        }
    }
    /**
     * A callback ref, not an object ref: react-modal only starts rendering its children one
     * commit after this component mounts, so by the time componentDidMount runs the strip
     * would not exist yet and the bar would never be placed.
     *
     * The strip is reached through the indicator's parent rather than a second ref -- the
     * indicator has to be the strip's child for its `left: 0` to share an origin with the
     * tabs' `offsetLeft`.
     */
    setTabIndicator (node) {
        this.detachTabIndicator();
        this.tabIndicator = node;
        this.tabStrip = node ? node.parentNode : null;
        if (!node) {
            return;
        }
        this.syncTabIndicator(false);
        this.unwatchTabIndicator = watchTabIndicator(
            this.tabStrip,
            node,
            () => this.tabStrip.querySelector(`.${styles.tabActive}`)
        );
    }
    /**
     * react-modal only starts rendering its children one commit after this component mounts
     * (ModalPortal renders null until its own componentDidMount flips state.isOpen), so by the time
     * componentDidMount runs an object ref would still be null and the panel would silently never
     * be built. A callback ref is used instead: it fires the moment the host node is attached,
     * whether that happens on the first commit or a later one.
     */
    setWorkspaceBackgroundHost (node) {
        this.workspaceBackgroundHost = node;
        if (node) {
            this.mountWorkspaceBackgroundPanel();
        } else {
            this.unmountWorkspaceBackgroundPanel();
        }
    }
    mountWorkspaceBackgroundPanel () {
        const host = this.workspaceBackgroundHost;
        if (!host || this.workspaceBackgroundUnmount) {
            return;
        }
        Promise.resolve(createWorkspaceBackgroundPanel({
            intl: this.props.intl,
            // The panel is built outside this CSS module, so it cannot know our class names.
            // Handing ours over is what makes its dropdowns and number fields match the modal's.
            selectClassName: styles.select,
            inputFormClass: inputStyles.inputForm
        })).then(({element}) => {
            if (!this.workspaceBackgroundHost) {
                // The modal was closed while the panel was still being built.
                return;
            }
            host.appendChild(element);
            this.workspaceBackgroundElement = element;
            this.workspaceBackgroundUnmount = () => {
                if (element.parentNode) {
                    element.parentNode.removeChild(element);
                }
            };
        }).catch(e => {
            console.warn('[HyperMimic] Failed to build the workspace background panel:', e);
        });
    }
    unmountWorkspaceBackgroundPanel () {
        if (this.workspaceBackgroundUnmount) {
            this.workspaceBackgroundUnmount();
            this.workspaceBackgroundUnmount = null;
            this.workspaceBackgroundElement = null;
        }
    }
    /**
     * The toolbox's own order panel, built by src/lib/workspace-toolbox/settings-panel.js. Same
     * callback-ref arrangement as the background panel above, and for the same reason.
     */
    setWorkspaceToolboxOrderHost (node) {
        this.workspaceToolboxOrderHost = node;
        if (node) {
            this.mountWorkspaceToolboxOrderPanel();
        } else {
            this.unmountWorkspaceToolboxOrderPanel();
        }
    }
    mountWorkspaceToolboxOrderPanel () {
        const host = this.workspaceToolboxOrderHost;
        if (!host || this.workspaceToolboxOrderUnmount) {
            return;
        }
        const {element, dispose} = createWorkspaceToolboxOrderPanel({
            // The panel is built outside this CSS module, so it cannot translate its own labels
            // from the modal's message table; the modal hands over the intl instance it already
            // has, exactly as it does for the background panel.
            intl: this.props.intl
        });
        if (!this.workspaceToolboxOrderHost) {
            // The modal was closed before the panel could be attached.
            dispose();
            return;
        }
        host.appendChild(element);
        this.workspaceToolboxOrderElement = element;
        this.workspaceToolboxOrderUnmount = () => {
            // `dispose` first: the panel subscribes to the registry and to the settings, and it
            // would otherwise keep re-rendering a list that is no longer in the document.
            dispose();
            if (element.parentNode) {
                element.parentNode.removeChild(element);
            }
        };
    }
    unmountWorkspaceToolboxOrderPanel () {
        if (this.workspaceToolboxOrderUnmount) {
            this.workspaceToolboxOrderUnmount();
            this.workspaceToolboxOrderUnmount = null;
            this.workspaceToolboxOrderElement = null;
        }
    }
    handleSelectProjectTab () {
        this.setState({selectedTab: TAB_PROJECT});
    }
    handleSelectHyperMimicGuiTab () {
        this.setState({selectedTab: TAB_HYPERMIMIC_GUI});
    }
    handleSelectHyperMimicWorkspaceTab () {
        this.setState({selectedTab: TAB_HYPERMIMIC_WORKSPACE});
    }
    handleSettingChange (key, value) {
        setSetting(key, value);
        this.setState(prevState => ({
            settings: Object.assign({}, prevState.settings, {
                [key]: value
            })
        }));
    }
    handleToggleSetting (key) {
        return () => this.handleSettingChange(key, !this.state.settings[key]);
    }
    handleDropdownChange (key) {
        return e => this.handleSettingChange(key, e.target.value);
    }
    handleEditorFontChange (value) {
        this.handleSettingChange(SETTING_EDITOR_FONT, String(value || '').trim());
    }
    handleEditorFontImport (e) {
        const file = e.target.files && e.target.files[0];
        // Reset the input so picking the same file twice still fires a change event.
        e.target.value = '';
        if (!file) return;
        importEditorFont(file)
            .then(family => this.handleSettingChange(SETTING_EDITOR_FONT, family))
            .catch(error => {
                console.error('Failed to import the editor font:', error);
                guiAlert({content: error && error.message ? error.message : 'Failed to import the font file.'});
            });
    }
    handleEditorFontReset () {
        resetEditorFont();
        this.handleSettingChange(SETTING_EDITOR_FONT, '');
    }
    handleEditorFontPickGoogleFont (family) {
        selectGoogleFont(family)
            .then(selected => this.handleSettingChange(SETTING_EDITOR_FONT, selected))
            .catch(error => {
                console.error('Failed to load the Google Font:', error);
                guiAlert({content: 'Failed to load the font. You can still type its name above.'});
            });
    }
    handleToggleSection (name) {
        return () => {
            this.setState(prevState => ({
                collapsedSections: Object.assign({}, prevState.collapsedSections, {
                    [name]: !prevState.collapsedSections[name]
                })
            }));
        };
    }
    render () {
        const {selectedTab} = this.state;
        const {settings} = this.state;
        const isProjectTab = selectedTab === TAB_PROJECT;
        const isHyperMimicGuiTab = selectedTab === TAB_HYPERMIMIC_GUI;
        const isHyperMimicWorkspaceTab = selectedTab === TAB_HYPERMIMIC_WORKSPACE;
        const intl = this.props.intl;
        return (
            <Modal
                className={styles.modalContent}
                onRequestClose={this.props.onClose}
                contentLabel={this.props.intl.formatMessage(messages.title)}
                id="settingsModal"
            >
                <Box className={styles.body}>
                    <div className={styles.tabsContainer}>
                        <button
                            className={classNames(styles.tabButton, {
                                [styles.tabActive]: isProjectTab
                            })}
                            onClick={this.handleSelectProjectTab}
                        >
                            {this.props.intl.formatMessage(messages.tabProject)}
                        </button>
                        <button
                            className={classNames(styles.tabButton, {
                                [styles.tabActive]: isHyperMimicGuiTab
                            })}
                            onClick={this.handleSelectHyperMimicGuiTab}
                        >
                            {this.props.intl.formatMessage(messages.tabHyperMimicGui)}
                        </button>
                        <button
                            className={classNames(styles.tabButton, {
                                [styles.tabActive]: isHyperMimicWorkspaceTab
                            })}
                            onClick={this.handleSelectHyperMimicWorkspaceTab}
                        >
                            {this.props.intl.formatMessage(messages.tabHyperMimicWorkspace)}
                        </button>
                        {/* Sliding underline; positioned by setTabIndicator. Must stay the
                            last child so its `left: 0` origin is unaffected by the tabs. */}
                        <span
                            className={styles.tabIndicator}
                            ref={this.setTabIndicator}
                        />
                    </div>
                    <div className={styles.tabContent}>
                        <div
                            className={styles.tabPanel}
                            style={{display: isProjectTab ? '' : 'none'}}
                        >
                            <Section
                                title={(
                                    <FormattedMessage
                                        defaultMessage="Featured"
                                        description="Settings modal section"
                                        id="tw.settingsModal.featured"
                                    />
                                )}
                                collapsed={this.state.collapsedSections.featured}
                                onToggle={this.handleToggleSection('featured')}
                            >
                                <CustomFPS
                                    framerate={this.props.framerate}
                                    onChange={this.props.onFramerateChange}
                                    onCustomizeFramerate={this.props.onCustomizeFramerate}
                                />
                                <Interpolation
                                    value={this.props.interpolation}
                                    onChange={this.props.onInterpolationChange}
                                />
                                <HighQualityPen
                                    value={this.props.highQualityPen}
                                    onChange={this.props.onHighQualityPenChange}
                                />
                                <WarpTimer
                                    value={this.props.warpTimer}
                                    onChange={this.props.onWarpTimerChange}
                                />
                            </Section>
                            <Section
                                title={(
                                    <FormattedMessage
                                        defaultMessage="Remove Limits"
                                        description="Settings modal section"
                                        id="tw.settingsModal.removeLimits"
                                    />
                                )}
                                collapsed={this.state.collapsedSections.removeLimits}
                                onToggle={this.handleToggleSection('removeLimits')}
                            >
                                <InfiniteClones
                                    value={this.props.infiniteClones}
                                    onChange={this.props.onInfiniteClonesChange}
                                />
                                <RemoveFencing
                                    value={this.props.removeFencing}
                                    onChange={this.props.onRemoveFencingChange}
                                />
                                <RemoveMiscLimits
                                    value={this.props.removeLimits}
                                    onChange={this.props.onRemoveLimitsChange}
                                />
                            </Section>
                            <Section
                                title={(
                                    <FormattedMessage
                                        defaultMessage="Danger Zone"
                                        description="Settings modal section"
                                        id="tw.settingsModal.dangerZone"
                                    />
                                )}
                                collapsed={this.state.collapsedSections.dangerZone}
                                onToggle={this.handleToggleSection('dangerZone')}
                            >
                                {!this.props.isEmbedded && (
                                    <CustomStageSize
                                        {...this.props}
                                    />
                                )}
                                <DisableCompiler
                                    value={this.props.disableCompiler}
                                    onChange={this.props.onDisableCompilerChange}
                                />
                                {!this.props.isEmbedded && (
                                    <StoreProjectOptions
                                        {...this.props}
                                    />
                                )}
                            </Section>
                        </div>
                        <div
                            className={styles.tabPanel}
                            style={{display: isHyperMimicGuiTab ? '' : 'none'}}
                        >
                            <Section
                                title={<FormattedMessage {...messages.interfaceSection} />}
                                collapsed={this.state.collapsedSections.interface}
                                onToggle={this.handleToggleSection('interface')}
                            >
                                <DropdownSetting
                                    label={intl.formatMessage(messages.alertStyle)}
                                    value={settings.alertStyle}
                                    onChange={this.handleDropdownChange(SETTING_ALERT_STYLE)}
                                    options={ALERT_STYLE_OPTIONS.map(option => ({
                                        value: option.value,
                                        label: intl.formatMessage(option.message)
                                    }))}
                                    help={<FormattedMessage {...messages.alertStyleHelp} />}
                                />
                                <DropdownSetting
                                    label={intl.formatMessage(messages.contextMenuStyle)}
                                    value={settings.contextMenuStyle}
                                    onChange={this.handleDropdownChange(SETTING_CONTEXT_MENU_STYLE)}
                                    options={CONTEXT_MENU_STYLE_OPTIONS.map(option => ({
                                        value: option.value,
                                        label: intl.formatMessage(option.message)
                                    }))}
                                    help={<FormattedMessage {...messages.contextMenuStyleHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.cancelEditorMargins}
                                    onChange={this.handleToggleSetting(SETTING_CANCEL_EDITOR_MARGINS)}
                                    label={<FormattedMessage {...messages.cancelEditorMargins} />}
                                    help={<FormattedMessage {...messages.cancelEditorMarginsHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.disableGuiContextMenu}
                                    onChange={this.handleToggleSetting(SETTING_DISABLE_GUI_CONTEXT_MENU)}
                                    label={<FormattedMessage {...messages.disableGuiContextMenu} />}
                                    help={<FormattedMessage {...messages.disableGuiContextMenuHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.windowModal}
                                    onChange={this.handleToggleSetting(SETTING_WINDOW_MODAL)}
                                    label={<FormattedMessage {...messages.windowModal} />}
                                    help={<FormattedMessage {...messages.windowModalHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.unifyScrollbars}
                                    onChange={this.handleToggleSetting(SETTING_UNIFY_SCROLLBARS)}
                                    label={<FormattedMessage {...messages.unifyScrollbars} />}
                                    help={<FormattedMessage {...messages.unifyScrollbarsHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.loadingAnimation}
                                    onChange={this.handleToggleSetting(SETTING_LOADING_ANIMATION)}
                                    label={<FormattedMessage {...messages.loadingAnimation} />}
                                    help={<FormattedMessage {...messages.loadingAnimationHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.stageColumnResize}
                                    onChange={this.handleToggleSetting(SETTING_STAGE_COLUMN_RESIZE)}
                                    label={<FormattedMessage {...messages.stageColumnResize} />}
                                    help={<FormattedMessage {...messages.stageColumnResizeHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.selectorResize}
                                    onChange={this.handleToggleSetting(SETTING_SELECTOR_RESIZE)}
                                    label={<FormattedMessage {...messages.selectorResize} />}
                                    help={<FormattedMessage {...messages.selectorResizeHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.backpackResize}
                                    onChange={this.handleToggleSetting(SETTING_BACKPACK_RESIZE)}
                                    label={<FormattedMessage {...messages.backpackResize} />}
                                    help={<FormattedMessage {...messages.backpackResizeHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.noMinViewport}
                                    onChange={this.handleToggleSetting(SETTING_NO_MIN_VIEWPORT)}
                                    label={<FormattedMessage {...messages.noMinViewport} />}
                                    help={<FormattedMessage {...messages.noMinViewportHelp} />}
                                />
                            </Section>
                            <Section
                                title={<FormattedMessage {...messages.editorFontSection} />}
                                collapsed={this.state.collapsedSections.editorFont}
                                onToggle={this.handleToggleSection('editorFont')}
                            >
                                <EditorFontSetting
                                    value={settings.editorFont}
                                    onChange={this.handleEditorFontChange}
                                    onImport={this.handleEditorFontImport}
                                    onReset={this.handleEditorFontReset}
                                    onPickGoogleFont={this.handleEditorFontPickGoogleFont}
                                />
                            </Section>
                            <Section
                                title={<FormattedMessage {...messages.readme} />}
                                collapsed={this.state.collapsedSections.readme}
                                onToggle={this.handleToggleSection('readme')}
                            >
                                <BooleanSetting
                                    value={settings.autoDisplayReadme}
                                    onChange={this.handleToggleSetting(SETTING_AUTO_DISPLAY_README)}
                                    label={<FormattedMessage {...messages.autoDisplayReadme} />}
                                    help={<FormattedMessage {...messages.autoDisplayReadmeHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.readmeHtmlSupport}
                                    onChange={this.handleToggleSetting(SETTING_README_HTML_SUPPORT)}
                                    label={<FormattedMessage {...messages.readmeHtmlSupport} />}
                                    help={
                                        <div>
                                            <span><FormattedMessage {...messages.readmeHtmlSupportHelp} /></span>
                                            <div className={styles.warning}>
                                                <span><FormattedMessage {...messages.readmeHtmlSupportWarning} /></span>
                                            </div>
                                        </div>
                                    }
                                />
                            </Section>
                        </div>
                        <div
                            className={styles.tabPanel}
                            style={{display: isHyperMimicWorkspaceTab ? '' : 'none'}}
                        >
                            <Section
                                title={<FormattedMessage {...messages.workSpace} />}
                                collapsed={this.state.collapsedSections.workspace}
                                onToggle={this.handleToggleSection('workspace')}
                            >
                                <DropdownSetting
                                    label={intl.formatMessage(messages.blockPaletteClip)}
                                    value={settings.blockPaletteUnclip}
                                    onChange={this.handleDropdownChange(SETTING_BLOCK_PALETTE_UNCLIP)}
                                    options={BLOCK_PALETTE_CLIP_OPTIONS.map(option => ({
                                        value: option.value,
                                        label: intl.formatMessage(option.message)
                                    }))}
                                    help={<FormattedMessage {...messages.blockPaletteClipHelp} />}
                                />
                                <DropdownSetting
                                    label={intl.formatMessage(messages.blockPaletteResize)}
                                    value={settings.blockPaletteResize}
                                    onChange={this.handleDropdownChange(SETTING_BLOCK_PALETTE_RESIZE)}
                                    options={BLOCK_PALETTE_RESIZE_OPTIONS.map(option => ({
                                        value: option.value,
                                        label: intl.formatMessage(option.message)
                                    }))}
                                    help={<FormattedMessage {...messages.blockPaletteResizeHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.commentMarkdownEditor}
                                    onChange={this.handleToggleSetting(SETTING_COMMENT_MARKDOWN_EDITOR)}
                                    label={<FormattedMessage {...messages.commentMarkdownEditor} />}
                                    help={<FormattedMessage {...messages.commentMarkdownEditorHelp} />}
                                />
                                {/* <BooleanSetting
                                    value={settings.addFrameContextMenu}
                                    onChange={this.handleToggleSetting(SETTING_ADD_FRAME_CONTEXT_MENU)}
                                    label={<FormattedMessage {...messages.addFrameContextMenu} />}
                                    help={<FormattedMessage {...messages.addFrameContextMenuHelp} />}
                                /> */}
                                {/* The order of the toolbox's buttons. Built by
                                    src/lib/workspace-toolbox/settings-panel.js — it owns the
                                    registry the toolbox renders from, so it is the only place
                                    that knows what there is to order. Handed to the switch as
                                    its `secondary` so it stays inside the setting's own box
                                    whether or not the help text is expanded. */}
                                <BooleanSetting
                                    value={settings.workspaceToolbox}
                                    onChange={this.handleToggleSetting(SETTING_WORKSPACE_TOOLBOX)}
                                    label={<FormattedMessage {...messages.workspaceToolbox} />}
                                    help={<FormattedMessage {...messages.workspaceToolboxHelp} />}
                                    secondary={
                                        <div
                                            className={styles.workspaceToolboxHost}
                                            ref={this.setWorkspaceToolboxOrderHost}
                                        />
                                    }
                                />
                                <BooleanSetting
                                    value={settings.workspaceMinimap}
                                    onChange={this.handleToggleSetting(SETTING_WORKSPACE_MINIMAP)}
                                    label={
                                        <FormattedMessage
                                            {...messages.workspaceMinimap}
                                            values={{
                                                corner: (
                                                    // The dropdown lives inside the checkbox's <label>.
                                                    // Cancel the label's activation so picking a corner
                                                    // does not also toggle the minimap on/off.
                                                    <span
                                                        className={styles.minimapCornerSelect}
                                                        onClick={event => {
                                                            event.preventDefault();
                                                            event.stopPropagation();
                                                        }}
                                                    >
                                                        <HmSelect
                                                            value={settings.workspaceMinimapCorner}
                                                            options={[
                                                                {
                                                                    value: MINIMAP_CORNER_BOTTOM_RIGHT,
                                                                    label: <FormattedMessage {...messages.workspaceMinimapBottomRight} />
                                                                },
                                                                {
                                                                    value: MINIMAP_CORNER_BOTTOM_LEFT,
                                                                    label: <FormattedMessage {...messages.workspaceMinimapBottomLeft} />
                                                                },
                                                                {
                                                                    value: MINIMAP_CORNER_TOP_RIGHT,
                                                                    label: <FormattedMessage {...messages.workspaceMinimapTopRight} />
                                                                },
                                                                {
                                                                    value: MINIMAP_CORNER_TOP_LEFT,
                                                                    label: <FormattedMessage {...messages.workspaceMinimapTopLeft} />
                                                                }
                                                            ]}
                                                            onChange={value => this.handleSettingChange(
                                                                SETTING_WORKSPACE_MINIMAP_CORNER, value
                                                            )}
                                                        />
                                                    </span>
                                                )
                                            }}
                                        />
                                    }
                                    help={<FormattedMessage {...messages.workspaceMinimapHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.viewportCulling}
                                    onChange={this.handleToggleSetting(SETTING_VIEWPORT_CULLING)}
                                    label={<FormattedMessage {...messages.viewportCulling} />}
                                    help={<FormattedMessage {...messages.viewportCullingHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.fastProjectLoading}
                                    onChange={this.handleToggleSetting(SETTING_FAST_PROJECT_LOADING)}
                                    label={<FormattedMessage {...messages.fastProjectLoading} />}
                                    help={<FormattedMessage {...messages.fastProjectLoadingHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.boxSelect}
                                    onChange={this.handleToggleSetting(SETTING_BOX_SELECT)}
                                    label={<FormattedMessage {...messages.boxSelect} />}
                                    help={<FormattedMessage {...messages.boxSelectHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.dropdownHideAnimation}
                                    onChange={this.handleToggleSetting(SETTING_DROPDOWN_HIDE_ANIMATION)}
                                    label={<FormattedMessage {...messages.dropdownHideAnimation} />}
                                    help={<FormattedMessage {...messages.dropdownHideAnimationHelp} />}
                                />
                                <BooleanSetting
                                    value={settings.allowFrames}
                                    onChange={this.handleToggleSetting(SETTING_ALLOW_FRAMES)}
                                    label={<FormattedMessage {...messages.allowFrames} />}
                                    help={<FormattedMessage {...messages.allowFramesHelp} />}
                                />
                            </Section>
                            <Section
                                title={<FormattedMessage {...messages.workspaceBackground} />}
                                collapsed={this.state.collapsedSections.workspaceBackground}
                                onToggle={this.handleToggleSection('workspaceBackground')}
                            >
                                {/* Built by src/lib/workspace-background — it owns the storage and
                                    the overlay painted behind the block workspace. */}
                                <div
                                    className={styles.workspaceBackgroundHost}
                                    ref={this.setWorkspaceBackgroundHost}
                                />
                            </Section>
                        </div>
                    </div>
                </Box>
            </Modal>
        );
    }
}

SettingsModalComponent.propTypes = {
    intl: intlShape,
    onClose: PropTypes.func,
    isEmbedded: PropTypes.bool,
    framerate: PropTypes.number,
    onFramerateChange: PropTypes.func,
    onCustomizeFramerate: PropTypes.func,
    highQualityPen: PropTypes.bool,
    onHighQualityPenChange: PropTypes.func,
    interpolation: PropTypes.bool,
    onInterpolationChange: PropTypes.func,
    infiniteClones: PropTypes.bool,
    onInfiniteClonesChange: PropTypes.func,
    removeFencing: PropTypes.bool,
    onRemoveFencingChange: PropTypes.func,
    removeLimits: PropTypes.bool,
    onRemoveLimitsChange: PropTypes.func,
    warpTimer: PropTypes.bool,
    onWarpTimerChange: PropTypes.func,
    disableCompiler: PropTypes.bool,
    onDisableCompilerChange: PropTypes.func
};

export default injectIntl(SettingsModalComponent);
