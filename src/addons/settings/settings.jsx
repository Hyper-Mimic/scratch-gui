/**
 * Copyright (C) 2021-2023 Thomas Weber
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

import React from 'react';
import PropTypes from 'prop-types';
import classNames from 'classnames';

import Search from './search';
import importedAddons from '../generated/addon-manifests';
import messagesByLocale from '../generated/l10n-settings-entries';
import settingsTranslationsEnglish from './en.json';
import settingsTranslationsOther from './translations.json';
// HyperMimic 出厂默认插件设置：新用户首次打开页面、以及"重置为 HyperMimic 默认"按钮都套用这份数据。
import hypermimicDefaultAddonSettings from '../hypermimic-default-addon-settings.json';
import upstreamMeta from '../generated/upstream-meta.json';
import {detectLocale} from '../../lib/detect-locale';
import SettingsStore from '../settings-store-singleton';
import Channels from '../channels';
import AddonPreview from '../preview/preview.jsx';
import extensionImage from './icons/extension.svg';
import brushImage from './icons/brush.svg';
import undoImage from './icons/undo.svg';
import expandImageBlack from './icons/expand.svg';
import infoImage from './icons/info.svg';
import alertImage from './icons/alert.svg';
import TWFancyCheckbox from '../../components/tw-fancy-checkbox/checkbox.jsx';
import styles from './settings.css';
import {detectTheme} from '../../lib/themes/themePersistance.js';
import {Theme} from '../../lib/themes/index.js';
import {applyGuiColors} from '../../lib/themes/guiHelpers.js';
import {applyAccentOverrides, clearAccentOverrides} from '../../lib/themes/accentOverrides.js';
import {APP_NAME} from '../../lib/brand.js';
import '../../lib/normalize.css';

/* eslint-disable no-alert */
/* eslint-disable no-console */
/* eslint-disable react/no-multi-comp */
/* eslint-disable react/jsx-no-bind */

// messagesByLocale only has the non-English strings, so we have to add English as a supported
// locale so that a non-English device with their editor language set to English gets English.
const supportedLocales = ['en', ...Object.keys(messagesByLocale)];
let locale = detectLocale(supportedLocales);

// en.json 被就地合并（见下），所以留一份未被污染的副本：换语言时要把上一门语言的字串清干净。
const settingsTranslationsEnglishBase = Object.assign({}, settingsTranslationsEnglish);

// 这两个对象被下面几十处（以及只随 props 重绘的子组件）当常量读，不能整个换掉，
// 只能原地清空再填。名字/描述取不到时都会回落到 manifest 里的英文，所以 en 天然正确。
const addonTranslations = {};
const settingsTranslations = settingsTranslationsEnglish;

const loadLocaleStrings = targetLocale => {
    document.documentElement.lang = targetLocale;

    for (const key of Object.keys(addonTranslations)) {
        delete addonTranslations[key];
    }
    Object.assign(addonTranslations, messagesByLocale[targetLocale] ? messagesByLocale[targetLocale]() : {});

    for (const key of Object.keys(settingsTranslations)) {
        delete settingsTranslations[key];
    }
    Object.assign(settingsTranslations, settingsTranslationsEnglishBase);
    if (targetLocale !== 'en') {
        const messages = settingsTranslationsOther[targetLocale] ||
            settingsTranslationsOther[targetLocale.split('-')[0]];
        if (messages) {
            Object.assign(settingsTranslations, messages);
        }
    }

    document.title = `${settingsTranslations.title} - ${APP_NAME}`;
};

/**
 * 换到另一门语言：就地更新翻译对象。
 *
 * 这个页面在加载时读一次语言就不再动了，而桌面端里它是个单例窗口 —— 隐藏起来而不是销毁 ——
 * 所以在编辑器（或「查看作品」页）改完语言再打开插件设置，看到的还是旧语言。
 * 编辑器那边通过 Channels.localeChannel 广播新语言，这里改完让调用方重绘根组件。
 *
 * @param {string} newLocale 编辑器报来的语言，可能不在本页支持列表里
 * @returns {boolean} 语言是否真的变了
 */
const applyLocale = newLocale => {
    // 编辑器的语言列表比本页宽（它还要供 GUI 自身用），按 detectLocale 的方式回退。
    const resolved = supportedLocales.includes(newLocale) ?
        newLocale :
        (supportedLocales.includes(newLocale.split('-')[0]) ? newLocale.split('-')[0] : 'en');
    if (resolved === locale) {
        return false;
    }
    locale = resolved;
    loadLocaleStrings(locale);
    return true;
};

loadLocaleStrings(locale);
const theme = detectTheme();
applyGuiColors(theme);

// The custom-editor-theme addon's accentColor drives the whole GUI accent system.
// This settings page is a separate document that never loads the addon's userstyle,
// so apply the same overrides inline whenever the addon is enabled.
const applyThemeAccent = () => {
    if (SettingsStore.getAddonEnabled('custom-editor-theme')) {
        const accent = SettingsStore.getAddonSetting('custom-editor-theme', 'accentColor');
        if (accent) {
            applyAccentOverrides(document.documentElement, accent);
        }
    } else {
        clearAccentOverrides(document.documentElement);
        // 插件关闭时恢复当前主题自身的强调色（--looks-secondary / --looks-transparent 等）。
        // 否则 clearAccentOverrides 会把 applyGuiColors 内联设置的同一批变量一并删掉，
        // var() 失效导致开关/多选框的 ON 态背景与聚焦光晕变成全黑/全白。
        applyGuiColors(theme);
    }
};

// 让这个独立文档（addons.html 设置页）跟随 custom-editor-theme 插件的暗色模式开关，
// 而不是系统的 prefers-color-scheme。插件关闭时回退到 detectTheme() 检测到的系统主题。
// 与 applyThemeAccent 同理：页面加载、设置变更时调用。
const applyThemeMode = () => {
    const addonEnabled = SettingsStore.getAddonEnabled('custom-editor-theme');
    const resolved = addonEnabled
        ? (SettingsStore.getAddonSetting('custom-editor-theme', 'darkMode') ? Theme.dark : Theme.light)
        : theme;
    applyGuiColors(resolved);
    // 原生控件（color / range input）跟随主题，避免暗色页面里出现亮色控件背景。
    const scheme = resolved.isDark() ? 'dark' : 'light';
    document.documentElement.style.setProperty('--color-scheme', scheme);
    document.documentElement.style.setProperty('color-scheme', scheme);
    // 让插件预览（如 custom-block-shape 的「积木预览」底框）跟随自定义暗色模式：
    // preview.css 里的 :root[data-splash-theme="dark"] 选择器据此切换亮/暗。
    // documentElement 始终存在，比 body 更稳（模块顶层的 applyThemeMode 可能在 body 就绪前跑）。
    document.documentElement.setAttribute('data-splash-theme', scheme);
};
applyThemeMode();
applyThemeAccent();
SettingsStore.addEventListener('setting-changed', event => {
    const {addonId, settingId} = (event && event.detail) || {};
    if (addonId === 'custom-editor-theme' && (settingId === 'accentColor' || settingId === 'enabled' || settingId === 'darkMode')) {
        applyThemeMode();
        applyThemeAccent();
    }
});

let _throttleTimeout;
const postThrottledSettingsChange = store => {
    if (_throttleTimeout) {
        clearTimeout(_throttleTimeout);
    }
    _throttleTimeout = setTimeout(() => {
        Channels.changeChannel.postMessage({
            version: upstreamMeta.commit,
            store
        });
    }, 100);
};

const filterAddonsBySupport = () => {
    const supported = {};
    const unsupported = {};
    for (const [id, manifest] of Object.entries(importedAddons)) {
        if (manifest.unsupported) {
            unsupported[id] = manifest;
        } else {
            supported[id] = manifest;
        }
    }
    return {
        supported,
        unsupported
    };
};
const {supported: supportedAddons, unsupported: unsupportedAddons} = filterAddonsBySupport();

const groupAddons = () => {
    const groups = {
        new: {
            label: settingsTranslations.groupNew,
            open: true,
            addons: []
        },
        others: {
            label: settingsTranslations.groupOthers,
            open: true,
            addons: []
        },
        danger: {
            label: settingsTranslations.groupDanger,
            open: false,
            addons: []
        },
        notCompatible: {
            label: settingsTranslations.groupNotCompatible,
            open: false,
            addons: []
        }
    };
    const manifests = Object.values(supportedAddons);
    for (let index = 0; index < manifests.length; index++) {
        const manifest = manifests[index];
        if (manifest.tags.includes('new')) {
            groups.new.addons.push(index);
        } else if (manifest.tags.includes('danger') || manifest.noCompiler) {
            groups.danger.addons.push(index);
        } else if (manifest.tags.includes('not_compatible')) {
            groups.notCompatible.addons.push(index);
        } else {
            groups.others.addons.push(index);
        }
    }
    return groups;
};
const groupedAddons = groupAddons();

const getInitialSearch = () => {
    const hash = location.hash.substring(1);
    
    // If the query is an addon ID, it's a better user experience to show the name of the addon
    // in the search bar instead of a ID they won't understand.
    if (Object.prototype.hasOwnProperty.call(importedAddons, hash)) {
        const manifest = importedAddons[hash];
        return addonTranslations[`${hash}/@name`] || manifest.name;
    }

    return hash;
};

const clearHash = () => {
    // Don't want to insert unnecssary history entry
    // location.hash = ''; leaves a # in the URL
    if (location.hash !== '') {
        history.replaceState(null, null, `${location.pathname}${location.search}`);
    }
};

const CreditList = ({credits}) => (
    credits.map((author, index) => {
        const isLast = index === credits.length - 1;
        return (
            <span
                className={styles.credit}
                key={index}
            >
                {author.link ? (
                    <a
                        href={author.link}
                        target="_blank"
                        rel="noreferrer"
                    >
                        {author.name}
                    </a>
                ) : (
                    <span>
                        {author.name}
                    </span>
                )}
                {isLast ? null : ', '}
            </span>
        );
    })
);
CreditList.propTypes = {
    credits: PropTypes.arrayOf(PropTypes.shape({
        name: PropTypes.string,
        link: PropTypes.string
    }))
};

const Switch = ({onChange, value, ...props}) => (
    <button
        className={styles.switch}
        state={value ? 'on' : 'off'}
        role="checkbox"
        aria-checked={value ? 'true' : 'false'}
        tabIndex="0"
        onClick={() => onChange(!value)}
        {...props}
    />
);
Switch.propTypes = {
    onChange: PropTypes.func,
    value: PropTypes.bool
};

const Select = ({
    onChange,
    value,
    values
}) => (
    <div className={styles.select}>
        {values.map(potentialValue => {
            const id = potentialValue.id;
            const selected = id === value;
            return (
                <button
                    key={id}
                    onClick={() => onChange(id)}
                    className={classNames(styles.selectOption, {[styles.selected]: selected})}
                >
                    {potentialValue.name}
                </button>
            );
        })}
    </div>
);
Select.propTypes = {
    onChange: PropTypes.func,
    value: PropTypes.string,
    values: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string,
        name: PropTypes.string
    }))
};

const Tags = ({manifest}) => (
    <span className={styles.tagContainer}>
        {manifest.tags.includes('recommended') && (
            <span className={classNames(styles.tag, styles.tagRecommended)}>
                {settingsTranslations.tagRecommended}
            </span>
        )}
        {manifest.tags.includes('theme') && (
            <span className={classNames(styles.tag, styles.tagTheme)}>
                {settingsTranslations.tagTheme}
            </span>
        )}
        {manifest.tags.includes('beta') && (
            <span className={classNames(styles.tag, styles.tagBeta)}>
                {settingsTranslations.tagBeta}
            </span>
        )}
        {manifest.tags.includes('new') && (
            <span className={classNames(styles.tag, styles.tagNew)}>
                {settingsTranslations.tagNew}
            </span>
        )}
        {manifest.tags.includes('not_compatible') && (
            <span className={classNames(styles.tag, styles.tagNotCompatible)}>
                {settingsTranslations.tagNotCompatible}
            </span>
        )}
        {manifest.tags.includes('danger') && (
            <span className={classNames(styles.tag, styles.tagDanger)}>
                {settingsTranslations.tagDanger}
            </span>
        )}
    </span>
);
Tags.propTypes = {
    manifest: PropTypes.shape({
        tags: PropTypes.arrayOf(PropTypes.string.isRequired).isRequired
    }).isRequired
};

class TextInput extends React.Component {
    constructor (props) {
        super(props);
        this.handleKeyPress = this.handleKeyPress.bind(this);
        this.handleFocus = this.handleFocus.bind(this);
        this.handleFlush = this.handleFlush.bind(this);
        this.handleChange = this.handleChange.bind(this);
        this.state = {
            value: null,
            focused: false
        };
    }
    handleKeyPress (e) {
        if (e.key === 'Enter') {
            this.handleFlush(e);
            e.target.blur();
        }
    }
    handleFocus () {
        this.setState({
            focused: true
        });
    }
    handleFlush (e) {
        this.setState({
            focused: false
        });
        if (this.state.value === null) {
            return;
        }
        if (this.props.type === 'number') {
            let value = +this.state.value;
            const min = e.target.min;
            const max = e.target.max;
            const step = e.target.step;
            if (min !== '') value = Math.max(min, value);
            if (max !== '') value = Math.min(max, value);
            if (step === '1') value = Math.round(value);
            this.props.onChange(value);
        } else {
            this.props.onChange(this.state.value);
        }
        this.setState({value: null});
    }
    handleChange (e) {
        e.persist();
        this.setState({value: e.target.value}, () => {
            // A change event can be fired when not focused by using the browser's number spinners
            if (!this.state.focused) {
                this.handleFlush(e);
            }
        });
    }
    render () {
        return (
            <input
                {...this.props}
                value={this.state.value === null ? this.props.value : this.state.value}
                onFocus={this.handleFocus}
                onBlur={this.handleFlush}
                onChange={this.handleChange}
                onKeyPress={this.handleKeyPress}
            />
        );
    }
}
TextInput.propTypes = {
    onChange: PropTypes.func.isRequired,
    type: PropTypes.string,
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.number])
};

const ColorInput = props => {
    const {id, value, onChange, allowTransparency} = props;
    // Parse #rrggbb or #rrggbbaa into rgb + alpha (0-255).
    let rgb = '000000';
    let alpha = 255;
    if (typeof value === 'string') {
        if (value.length === 9) {
            rgb = value.slice(1, 7);
            alpha = parseInt(value.slice(7, 9), 16) || 0;
        } else if (value.length === 7) {
            rgb = value.slice(1, 7);
            alpha = 255;
        }
    }
    const toHex2 = n => n.toString(16).padStart(2, '0');
    const handleRgbChange = e => {
        // Native color input only yields #rrggbb; preserve the current alpha.
        const newRgb = e.target.value.replace('#', '').slice(0, 6);
        onChange(`#${newRgb}${toHex2(alpha)}`);
    };
    const handleAlphaChange = e => {
        const newAlpha = Number(e.target.value);
        onChange(`#${rgb}${toHex2(newAlpha)}`);
    };
    return (
        <span className={styles.colorInputWrapper}>
            <input
                type="color"
                id={id}
                value={`#${rgb}`}
                onChange={handleRgbChange}
            />
            {allowTransparency && (
                <span className={styles.colorAlphaWrapper}>
                    <input
                        type="range"
                        min="0"
                        max="255"
                        value={alpha}
                        onChange={handleAlphaChange}
                        className={styles.colorAlphaSlider}
                        style={{'--alpha-fill': `${(alpha / 255) * 100}%`}}
                        aria-label="alpha"
                    />
                    <span className={styles.colorAlphaLabel}>
                        {Math.round((alpha / 255) * 100)}%
                    </span>
                </span>
            )}
        </span>
    );
};
ColorInput.propTypes = {
    id: PropTypes.string.isRequired,
    onChange: PropTypes.func.isRequired,
    value: PropTypes.string.isRequired,
    allowTransparency: PropTypes.bool
};

const ResetButton = ({
    addonId,
    settingId,
    forTextInput
}) => (
    <button
        className={classNames(styles.button, styles.resetSettingButton)}
        onClick={() => SettingsStore.setAddonSetting(addonId, settingId, null)}
        title={settingsTranslations.reset}
        data-for-text-input={forTextInput}
    >
        <img
            src={undoImage}
            alt={settingsTranslations.reset}
            draggable={false}
        />
    </button>
);
ResetButton.propTypes = {
    addonId: PropTypes.string,
    settingId: PropTypes.string,
    forTextInput: PropTypes.bool
};

// 主题强调色（custom-editor-theme / accentColor）的预设色板。
// 色值复用 custom-editor-theme manifest 里各主题预设的 accentColor。
const ACCENT_PRESETS = [
    {id: 'hm-orange', tKey: 'accentPresetHmOrange', name: 'HyperMimic Orange', color: '#df7a16'},
    {id: 'scr-blue', tKey: 'accentPresetScrBlue', name: 'Scratch Blue', color: '#4d97ff'},
    {id: 'dark-editor', tKey: 'accentPresetDarkEditor', name: 'Dark Slate', color: '#47566b'},
    {id: 'scr-purple', tKey: 'accentPresetScrPurple', name: 'Scratch Purple', color: '#855cd6'},
    {id: 'ae-blue', tKey: 'accentPresetAeBlue', name: 'AstraEditor Blue', color: '#0099ff'},
    {id: 'tw-red', tKey: 'accentPresetTwRed', name: 'TurboWarp Red', color: '#ff4d4d'},
    {id: 'scr2-blue', tKey: 'accentPresetScr2Blue', name: 'Scratch2.0 Blue', color: '#179fd7'},
    {id: 'scr1-blue', tKey: 'accentPresetScr1Blue', name: 'Scratch1.x Blue', color: '#5498c7'},
    {id: 'cyberexplorer-pink', tKey: 'accentPresetCyberexplorerPink', name: 'Cyberexplorer Pink', color: '#ee8f7c'},// 不用原色的原因是原色会通过算法让这个颜色上的文字或图标变为灰色，因此因尽量选一个接近一点但更暗的颜色，Tianyi Blue同理
    {id: 'miku-green', tKey: 'accentPresetMikuGreen', name: 'Miku Green', color: '#39C5BB'},
    {id: 'tianyi-blue', tKey: 'accentPresetTianyiBlue', name: 'Tianyi Blue', color: '#60c0f0'},
];

// 强调色预设色板：默认隐藏，点击"预设"按钮或"重置为 HyperMimic 默认"后展开。
const AccentColorPresets = ({value}) => {
    const [open, setOpen] = React.useState(false);
    React.useEffect(() => {
        const handler = () => setOpen(true);
        window.addEventListener('hypermimic-defaults-applied', handler);
        return () => window.removeEventListener('hypermimic-defaults-applied', handler);
    }, []);
    const norm = c => (c || '').toLowerCase().slice(0, 7);
    return (
        <React.Fragment>
            <button
                type="button"
                className={classNames(styles.button, styles.accentPresetsToggle)}
                onClick={() => setOpen(o => !o)}
                aria-expanded={open}
                title={settingsTranslations.accentPresetsTooltip || 'Preset accent colors'}
            >
                {settingsTranslations.presets || 'Presets'}
            </button>
            {open && (
                <span className={styles.accentPresets}>
                    {ACCENT_PRESETS.map(p => (
                        <button
                            type="button"
                            key={p.id}
                            title={settingsTranslations[p.tKey] || p.name}
                            className={classNames(styles.accentSwatch, {
                                [styles.accentSwatchActive]: norm(value) === norm(p.color)
                            })}
                            style={{backgroundColor: p.color}}
                            onClick={() => SettingsStore.setAddonSetting('custom-editor-theme', 'accentColor', p.color)}
                        />
                    ))}
                </span>
            )}
        </React.Fragment>
    );
};
AccentColorPresets.propTypes = {
    value: PropTypes.string
};

const Setting = ({
    addonId,
    setting,
    value,
    onHover,
    hovered
}) => {
    if (!SettingsStore.evaluateCondition(addonId, setting.if)) {
        return null;
    }
    const settingId = setting.id;
    const settingName = addonTranslations[`${addonId}/@settings-name-${settingId}`] || setting.name;
    const uniqueId = `setting/${addonId}/${settingId}`;
    const label = (
        <label
            htmlFor={uniqueId}
            className={classNames(styles.settingLabel, {[styles.settingLabelHover]: hovered})}
        >
            {settingName}
        </label>
    );
    return (
        <div
            className={classNames(styles.setting, {[styles.settingHover]: hovered})}
            onMouseEnter={onHover ? () => onHover(settingId) : undefined}
            onMouseLeave={onHover ? () => onHover(null) : undefined}
        >
            {setting.type === 'boolean' && (
                <React.Fragment>
                    {label}
                    <TWFancyCheckbox
                        id={uniqueId}
                        checked={value}
                        onChange={e => SettingsStore.setAddonSetting(addonId, settingId, e.target.checked)}
                    />
                </React.Fragment>
            )}
            {(setting.type === 'integer' || setting.type === 'positive_integer') && (
                <React.Fragment>
                    {label}
                    <TextInput
                        id={uniqueId}
                        type="number"
                        min={setting.type === 'positive_integer' ? '0' : setting.min}
                        max={setting.max}
                        step="1"
                        value={value}
                        onChange={newValue => SettingsStore.setAddonSetting(addonId, settingId, newValue)}
                    />
                    <ResetButton
                        addonId={addonId}
                        settingId={settingId}
                        forTextInput
                    />
                </React.Fragment>
            )}
            {(setting.type === 'string' || setting.type === 'untranslated') && (
                <React.Fragment>
                    {label}
                    <TextInput
                        id={uniqueId}
                        type="text"
                        value={value}
                        onChange={newValue => SettingsStore.setAddonSetting(addonId, settingId, newValue)}
                    />
                    <ResetButton
                        addonId={addonId}
                        settingId={settingId}
                        forTextInput
                    />
                </React.Fragment>
            )}
            {setting.type === 'color' && (
                <React.Fragment>
                    {label}
                    <ColorInput
                        id={uniqueId}
                        value={value}
                        allowTransparency={setting.allowTransparency}
                        onChange={newValue => SettingsStore.setAddonSetting(addonId, settingId, newValue)}
                    />
                    <ResetButton
                        addonId={addonId}
                        settingId={settingId}
                    />
                    {addonId === 'custom-editor-theme' && settingId === 'accentColor' && (
                        <AccentColorPresets value={value} />
                    )}
                </React.Fragment>
            )}
            {setting.type === 'select' && (
                <React.Fragment>
                    {label}
                    <Select
                        value={value}
                        values={setting.potentialValues.map(({id, name}) => ({
                            id,
                            name: addonTranslations[`${addonId}/@settings-select-${settingId}-${id}`] || name
                        }))}
                        onChange={v => SettingsStore.setAddonSetting(addonId, settingId, v)}
                        setting={setting}
                    />
                </React.Fragment>
            )}
        </div>
    );
};
Setting.propTypes = {
    addonId: PropTypes.string,
    setting: PropTypes.shape({
        type: PropTypes.string,
        id: PropTypes.string,
        name: PropTypes.string,
        min: PropTypes.number,
        max: PropTypes.number,
        default: PropTypes.oneOfType([PropTypes.string, PropTypes.number, PropTypes.bool]),
        potentialValues: PropTypes.arrayOf(PropTypes.shape({
            id: PropTypes.string,
            name: PropTypes.string
        })),
        if: PropTypes.shape({
            addonEnabled: PropTypes.oneOfType([PropTypes.string, PropTypes.arrayOf(PropTypes.string)]),
            // eslint-disable-next-line react/forbid-prop-types
            settings: PropTypes.object
        })
    }),
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.bool, PropTypes.number]),
    onHover: PropTypes.func
};

const Notice = ({
    type,
    text
}) => (
    <div
        className={styles.notice}
        type={type}
    >
        <img
            className={styles.noticeIcon}
            src={type === 'conflict' ? alertImage : infoImage}
            alt=""
            draggable={false}
        />
        <div>
            {text}
        </div>
    </div>
);
Notice.propTypes = {
    type: PropTypes.string,
    text: PropTypes.string
};

const Presets = ({
    addonId,
    presets
}) => (
    <div className={classNames(styles.setting, styles.presets)}>
        <div className={styles.settingLabel}>
            {settingsTranslations.presets}
        </div>
        {presets.map(preset => {
            const presetId = preset.id;
            const name = addonTranslations[`${addonId}/@preset-name-${presetId}`] || preset.name;
            const description = addonTranslations[`${addonId}/@preset-description-${presetId}`] || preset.description;
            return (
                <button
                    key={presetId}
                    title={description}
                    className={classNames(styles.button, styles.presetButton)}
                    onClick={() => SettingsStore.applyAddonPreset(addonId, presetId)}
                >
                    {name}
                </button>
            );
        })}
    </div>
);
Presets.propTypes = {
    addonId: PropTypes.string,
    presets: PropTypes.arrayOf(PropTypes.shape({
        name: PropTypes.string,
        id: PropTypes.string,
        description: PropTypes.string,
        values: PropTypes.shape({})
    }))
};

const ConflictFloatingBanner = ({conflicts, addonTranslations}) => {
    if (!conflicts || Object.keys(conflicts).length === 0) return null;

    return (
        <div className={styles.conflictFloatingBanner}>
            <div className={styles.conflictBannerInner}>
                <img className={styles.conflictBannerIcon} src={alertImage} alt="" draggable={false} />
                <div className={styles.conflictBannerText}>
                    {settingsTranslations.conflictBannerText || "启用了不兼容的插件"}
                </div>
            </div>
        </div>
    );
};

ConflictFloatingBanner.propTypes = {
    conflicts: PropTypes.object.isRequired,
    addonTranslations: PropTypes.object.isRequired
};

// 与 settings.css 里 .fold 的 0.2s 过渡对齐，多留 20ms 再卸载，避免最后一帧被截掉。
const FOLD_DURATION = 220;
const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * 折叠容器：展开时先以 0fr 挂载、下一帧再放开（transition 才有起点），
 * 收起时等过渡结束再卸载 children。分组/详情里含 Vue 预览，收起期间若一直挂载，
 * 所有分组都会实例化预览，所以这里保持「收起即卸载」的原有行为。
 */
class Foldable extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            mounted: props.open,
            collapsed: !props.open
        };
    }
    componentDidUpdate (prevProps) {
        if (prevProps.open === this.props.open) return;
        this.clearTimers();
        const {open} = this.props;
        if (prefersReducedMotion()) {
            this.setState({mounted: open, collapsed: !open});
            return;
        }
        if (open) {
            this.setState({mounted: true, collapsed: true});
            this.expandFrame = requestAnimationFrame(() => {
                this.expandFrame = requestAnimationFrame(() => {
                    this.setState({collapsed: false});
                });
            });
            // 后台标签页不触发 rAF，兜底避免一直停在折叠态
            this.expandFallback = setTimeout(() => this.setState({collapsed: false}), 50);
        } else {
            this.setState({collapsed: true});
            this.collapseTimer = setTimeout(() => this.setState({mounted: false}), FOLD_DURATION);
        }
    }
    componentWillUnmount () {
        this.clearTimers();
    }
    clearTimers () {
        if (this.expandFrame) cancelAnimationFrame(this.expandFrame);
        clearTimeout(this.expandFallback);
        clearTimeout(this.collapseTimer);
        this.expandFrame = null;
    }
    render () {
        if (!this.state.mounted) return null;
        return (
            <div className={classNames(styles.fold, {[styles.foldCollapsed]: this.state.collapsed})}>
                <div className={styles.foldInner}>{this.props.children}</div>
            </div>
        );
    }
}
Foldable.propTypes = {
    open: PropTypes.bool,
    children: PropTypes.node
};

const Addon = ({
    id,
    settings,
    manifest,
    extended,
    hasConflict,
    conflicts,
    expanded,
    onToggleExpanded,
    onToggleAddon
}) => {
    const [hoveredSettingId, setHoveredSettingId] = React.useState(null);
    const conflictText = hasConflict && conflicts && conflicts[id] && conflicts[id].length > 0
        ? settingsTranslations.incompatibleWith.replace('{plugins}', conflicts[id].map(cId => addonTranslations[`${cId}/@name`] || cId).join(', '))
        : '';
    
    // Get all incompatible addons for this addon
    const allIncompatible = SettingsStore.getAllConflicts(id);
    let incompatibleList = null;
    let isEditorIncompatible = false;
    
    if (allIncompatible.length > 0) {
        const filteredIncompatible = allIncompatible.filter(cId => cId !== '__AstraEditor__');
        incompatibleList = filteredIncompatible.length > 0
            ? filteredIncompatible.map(cId => addonTranslations[`${cId}/@name`] || cId).join(', ')
            : null;
        isEditorIncompatible = allIncompatible.includes('__AstraEditor__');
    }
    
    const isPending = settings && settings.pendingEnable;

    const handleTitleClick = (e) => {
        e.preventDefault();
        onToggleExpanded(id);
    };

    const handleSwitchChange = (value) => {
        if (!value || !manifest.tags.includes('danger') || confirm(settingsTranslations.enableDangerous)) {
            onToggleAddon(id, value);
        }
    };

    return (
        <div className={classNames(
            styles.addon,
            {[styles.addonDirty]: settings.dirty},
            {[styles.conflictingAddon]: hasConflict},
            {[styles.pendingAddon]: isPending}
        )}>
            <div className={styles.addonHeader}>
                <label className={styles.addonTitle}>
                    <div className={styles.addonSwitch}>
                        <Switch
                            value={settings.enabled || isPending}
                            onChange={handleSwitchChange}
                        />
                        {isPending && (
                            <span className={styles.pendingIndicator}>
                                {settingsTranslations.pendingIndicator}
                            </span>
                        )}
                    </div>

                    {manifest.tags.includes('theme') ? (
                        <img
                            className={styles.extensionImage}
                            src={brushImage}
                            draggable={false}
                            alt=""
                        />
                    ) : (
                        <img
                            className={styles.extensionImage}
                            src={extensionImage}
                            draggable={false}
                            alt=""
                        />
                    )}
                    <div className={styles.addonTitleText} onClick={handleTitleClick}>
                        {addonTranslations[`${id}/@name`] || manifest.name}
                    </div>
                    <span style={{
                        color: "#888888",
                        margin: "0 5px"
                    }}>{`${id} `}</span>
                </label>
                <Tags manifest={manifest} />

                {!settings.enabled && !isPending && (
                    <div className={styles.inlineDescription}>
                        {addonTranslations[`${id}/@description`] || manifest.description}
                    </div>
                )}

                <div className={styles.addonOperations}>
                    {settings.enabled && manifest.settings && (
                        <button
                            className={styles.resetButton}
                            onClick={() => SettingsStore.resetAddon(id)}
                            title={settingsTranslations.reset}
                        >
                            <img
                                src={undoImage}
                                className={styles.resetButtonImage}
                                alt={settingsTranslations.reset}
                                draggable={false}
                            />
                        </button>
                    )}
                </div>
            </div>
            <Foldable open={Boolean(expanded)}>
                <div className={styles.addonDetails}>
                    <div className={styles.description}>
                        {addonTranslations[`${id}/@description`] || manifest.description}
                    </div>
                    <AddonPreview
                        addonId={id}
                        settings={settings}
                        hoveredSettingId={hoveredSettingId}
                        previewProps={{
                            onAreaHover: setHoveredSettingId,
                            previewLabel: settingsTranslations.blockPreviewLabel
                        }}
                    />
                    {manifest.credits && (
                        <div className={styles.creditContainer}>
                            <span className={styles.creditTitle}>
                                {settingsTranslations.credits}
                            </span>
                            <CreditList credits={manifest.credits} />
                        </div>
                    )}
                    {manifest.info && (
                        manifest.info.map(info => (
                            <Notice
                                key={info.id}
                                type={info.type}
                                text={addonTranslations[`${id}/@info-${info.id}`] || info.text}
                            />
                        ))
                    )}
                    {manifest.noCompiler && (
                        <Notice
                            type="warning"
                            text={settingsTranslations.noCompiler}
                        />
                    )}
                    {incompatibleList && (
                        <div className={styles.incompatibleInfo}>
                            <span className={styles.incompatibleLabel}>
                                {settingsTranslations.incompatiblePluginsLabel}
                            </span>
                            <span className={styles.incompatibleList}>
                                {incompatibleList}
                            </span>
                        </div>
                    )}
                    {isEditorIncompatible && (
                        <div className={classNames(styles.incompatibleInfo, styles.editorIncompatible)}>
                            <span className={styles.incompatibleLabel}>
                                {settingsTranslations.incompatiblePluginsLabel.replace(':', '')}
                            </span>
                            <span className={styles.incompatibleList}>
                                AstraEditor
                            </span>
                        </div>
                    )}
                    {manifest.settings && (
                        <div className={styles.settingContainer}>
                            {manifest.settings.map(setting => (
                                <Setting
                                    key={setting.id}
                                    addonId={id}
                                    setting={setting}
                                    value={settings[setting.id]}
                                    onHover={setHoveredSettingId}
                                    hovered={hoveredSettingId === setting.id}
                                />
                            ))}
                            {manifest.presets && (
                                <Presets
                                    addonId={id}
                                    presets={manifest.presets}
                                />
                            )}
                        </div>
                    )}
                </div>
            </Foldable>
            {hasConflict && (
                <div className={styles.conflictTextOnRight}>
                    {conflictText}
                </div>
            )}
        </div>
    );
};
Addon.propTypes = {
    id: PropTypes.string,
    settings: PropTypes.shape({
        enabled: PropTypes.bool,
        dirty: PropTypes.bool
    }),
    manifest: PropTypes.shape({
        name: PropTypes.string,
        description: PropTypes.string,
        credits: PropTypes.arrayOf(PropTypes.shape({})),
        info: PropTypes.arrayOf(PropTypes.shape({
            id: PropTypes.string
        })),
        settings: PropTypes.arrayOf(PropTypes.shape({
            id: PropTypes.string
        })),
        presets: PropTypes.arrayOf(PropTypes.shape({})),
        tags: PropTypes.arrayOf(PropTypes.string),
        noCompiler: PropTypes.bool
    }),
    extended: PropTypes.bool,
    hasConflict: PropTypes.bool,
    conflicts: PropTypes.object,
    expanded: PropTypes.bool,
    onToggleExpanded: PropTypes.func,
    onToggleAddon: PropTypes.func
};

const Dirty = props => (
    <div className={styles.dirtyOuter}>
        <div className={styles.dirtyInner}>
            {settingsTranslations.dirty}
            {props.onReloadNow && (
                <button
                    className={classNames(styles.button, styles.dirtyButton)}
                    onClick={props.onReloadNow}
                >
                    {settingsTranslations.dirtyButton}
                </button>
            )}
        </div>
    </div>
);
Dirty.propTypes = {
    onReloadNow: PropTypes.func
};

const UnsupportedAddons = ({addons: addonList}) => (
    <div className={styles.unsupportedContainer}>
        <span className={styles.unsupportedText}>
            {settingsTranslations.unsupported}
        </span>
        {addonList.map(({id, manifest}, index) => (
            <span
                key={id}
                className={styles.unsupportedAddon}
            >
                {addonTranslations[`${id}/@name`] || manifest.name}
                {index !== addonList.length - 1 && (
                    ', '
                )}
            </span>
        ))}
    </div>
);
UnsupportedAddons.propTypes = {
    addons: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string,
        manifest: PropTypes.shape({
            name: PropTypes.string
        })
    }))
};

const InternalAddonList = ({addons, extended, conflicts, expandedAddons, onToggleExpanded, onToggleAddon}) => (
    addons.map(({id, manifest, state}) => (
        <Addon
            key={id}
            id={id}
            settings={state}
            manifest={manifest}
            extended={extended}
            hasConflict={conflicts && conflicts[id] && conflicts[id].length > 0}
            conflicts={conflicts}
            expanded={expandedAddons[id]}
            onToggleExpanded={onToggleExpanded}
            onToggleAddon={onToggleAddon}
        />
    ))
);

class AddonGroup extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            open: props.open
        };
    }
    render () {
        if (this.props.addons.length === 0) {
            return null;
        }
        return (
            <div className={styles.addonGroup}>
                <button
                    className={styles.addonGroupName}
                    aria-expanded={this.state.open}
                    onClick={() => {
                        this.setState({
                            open: !this.state.open
                        });
                    }}
                >
                    <div
                        className={styles.addonGroupExpandContainer}
                    >
                        <img
                            className={styles.addonGroupExpandIcon}
                            src={expandImageBlack}
                            data-open={this.state.open}
                            alt=""
                        />
                    </div>
                    {this.props.label.replace('{number}', this.props.addons.length)}
                </button>
                <Foldable open={this.state.open}>
                    <InternalAddonList
                        addons={this.props.addons}
                        extended={this.props.extended}
                        conflicts={this.props.conflicts}
                        expandedAddons={this.props.expandedAddons}
                        onToggleExpanded={this.props.onToggleExpanded}
                        onToggleAddon={this.props.onToggleAddon}
                    />
                </Foldable>
            </div>
        );
    }
}
AddonGroup.propTypes = {
    label: PropTypes.string,
    open: PropTypes.bool,
    addons: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string.isRequired,
        state: PropTypes.shape({}).isRequired,
        manifest: PropTypes.shape({}).isRequired
    })).isRequired,
    extended: PropTypes.bool.isRequired,
    conflicts: PropTypes.object,
    expandedAddons: PropTypes.object,
    onToggleExpanded: PropTypes.func,
    onToggleAddon: PropTypes.func
};

const addonToSearchItem = ({id, manifest}) => {
    const texts = new Set();
    const addText = (score, text) => {
        if (text) {
            texts.add({
                score,
                text
            });
        }
    };
    addText(1, id);
    addText(1, manifest.name);
    addText(1, addonTranslations[`${id}/@name`]);
    addText(0.5, manifest.description);
    addText(0.5, addonTranslations[`${id}/@description`]);
    if (manifest.settings) {
        for (const setting of manifest.settings) {
            addText(0.25, setting.name);
            addText(0.25, addonTranslations[`${id}/@settings-name-${setting.id}`]);
        }
    }
    if (manifest.presets) {
        for (const preset of manifest.presets) {
            addText(0.1, preset.name);
            addText(0.1, addonTranslations[`${id}/@preset-name-${preset.id}`]);
            addText(0.1, preset.description);
            addText(0.1, addonTranslations[`${id}/@preset-description-${preset.id}`]);
        }
    }
    for (const tag of manifest.tags) {
        const key = `tags.${tag}`;
        if (settingsTranslations[key]) {
            addText(0.25, settingsTranslations[key]);
        }
    }
    if (manifest.info) {
        for (const info of manifest.info) {
            addText(0.25, info.text);
            addText(0.25, addonTranslations[`${id}/@info-${info.id}`]);
        }
    }
    return texts;
};

class AddonList extends React.Component {
    constructor (props) {
        super(props);
        this.search = new Search(this.props.addons.map(addonToSearchItem));
        this.groups = [];
    }
    render () {
        if (this.props.search) {
            const addons = this.search.search(this.props.search)
                .slice(0, 20)
                .map(({index}) => this.props.addons[index]);
            if (addons.length === 0) {
                return (
                    <div className={styles.noResults}>
                        {settingsTranslations.noResults}
                    </div>
                );
            }
            return (
                <div>
                    <InternalAddonList
                        addons={addons}
                        extended={this.props.extended}
                        conflicts={this.props.conflicts}
                        expandedAddons={this.props.expandedAddons}
                        onToggleExpanded={this.props.onToggleExpanded}
                        onToggleAddon={this.props.onToggleAddon}
                    />
                </div>
            );
        }
        return (
            <div>
                {Object.entries(groupedAddons).map(([id, {label, addons, open}]) => (
                    <AddonGroup
                        key={id}
                        label={label}
                        open={open}
                        addons={addons.map(index => this.props.addons[index])}
                        extended={this.props.extended}
                        conflicts={this.props.conflicts}
                        expandedAddons={this.props.expandedAddons}
                        onToggleExpanded={this.props.onToggleExpanded}
                        onToggleAddon={this.props.onToggleAddon}
                    />
                ))}
            </div>
        );
    }
}
AddonList.propTypes = {
    addons: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string.isRequired,
        state: PropTypes.shape({}).isRequired,
        manifest: PropTypes.shape({}).isRequired
    })).isRequired,
    search: PropTypes.string.isRequired,
    extended: PropTypes.bool.isRequired,
    conflicts: PropTypes.object,
    expandedAddons: PropTypes.object,
    onToggleExpanded: PropTypes.func
};

class AddonSettingsComponent extends React.Component {
    constructor (props) {
        super(props);
        this.handleSettingStoreChanged = this.handleSettingStoreChanged.bind(this);
        this.handleAddonConflict = this.handleAddonConflict.bind(this);
        this.handleReloadNow = this.handleReloadNow.bind(this);
        this.handleResetAll = this.handleResetAll.bind(this);
        this.handleExport = this.handleExport.bind(this);
        this.handleImport = this.handleImport.bind(this);
        this.handleResetToHyperMimicDefault = this.handleResetToHyperMimicDefault.bind(this);
        this.handleKeyDown = this.handleKeyDown.bind(this);
        this.handleSearch = this.handleSearch.bind(this);
        this.handleClickSearchButton = this.handleClickSearchButton.bind(this);
        this.handleClickVersion = this.handleClickVersion.bind(this);
        this.handleToggleExpanded = this.handleToggleExpanded.bind(this);
        this.handleToggleAddon = this.handleToggleAddon.bind(this);
        this.searchRef = this.searchRef.bind(this);
        this.searchBar = null;
        const initialState = this.readFullAddonState();
        const { expandedAddons, ...addonStates } = initialState;
        this.state = {
            loading: false,
            dirty: false,
            search: getInitialSearch(),
            extended: false,
            conflicts: {},
            showingConflict: null,
            expandedAddons: expandedAddons,
            ...addonStates
        };
        if (Channels.changeChannel) {
            Channels.changeChannel.addEventListener('message', () => {
                SettingsStore.readLocalStorage();
                const newState = this.readFullAddonState();
                const { expandedAddons: newExpandedAddons, ...newAddonStates } = newState;
                this.setState({
                    ...newAddonStates,
                    expandedAddons: newExpandedAddons
                });
            });
        }
        // 编辑器那边改语言（菜单栏，或「查看作品」页那条菜单栏）时广播过来，本页跟着换。
        // 下面这些组件都是普通组件，setState({}) 就能把整棵树带着翻译一起重绘。
        if (Channels.localeChannel) {
            Channels.localeChannel.addEventListener('message', e => {
                if (applyLocale(e.data)) {
                    this.setState({});
                }
            });
        }
    }
    componentDidMount () {
        SettingsStore.addEventListener('setting-changed', this.handleSettingStoreChanged);
        SettingsStore.addEventListener('addon-conflict', this.handleAddonConflict);
        document.body.addEventListener('keydown', this.handleKeyDown);
        this.detectAllConflicts();
    }
    componentDidUpdate (prevProps, prevState) {
        if (this.state.search !== prevState.search) {
            clearHash();
        }
    }
    componentWillUnmount () {
        SettingsStore.removeEventListener('setting-changed', this.handleSettingStoreChanged);
        SettingsStore.removeEventListener('addon-conflict', this.handleAddonConflict);
        document.body.removeEventListener('keydown', this.handleKeyDown);
    }
    readFullAddonState () {
        const result = {};
        const expandedAddons = {};
        for (const [id, manifest] of Object.entries(supportedAddons)) {
            const enabled = SettingsStore.getAddonEnabled(id);
            const addonState = {
                enabled: enabled,
                dirty: false
            };
            if (manifest.settings) {
                for (const setting of manifest.settings) {
                    addonState[setting.id] = SettingsStore.getAddonSetting(id, setting.id);
                }
            }
            result[id] = addonState;
            // Auto-expand enabled addons
            if (enabled) {
                expandedAddons[id] = true;
            }
        }
        return { ...result, expandedAddons };
    }

    detectAllConflicts() {
        const conflicts = {};
        const pendingAddons = new Set();
        
        // 收集所有待启用的插件
        for (const id of Object.keys(supportedAddons)) {
            if (this.state[id] && this.state[id].pendingEnable) {
                pendingAddons.add(id);
            }
        }
        
        // 检查所有已启用和待启用的插件的冲突
        for (const id of Object.keys(supportedAddons)) {
            const isEnabled = SettingsStore.getAddonEnabled(id);
            const isPending = this.state[id] && this.state[id].pendingEnable;
            
            if (isEnabled || isPending) {
                const conflictingAddons = SettingsStore.getAllConflicts(id);
                if (conflictingAddons.length > 0) {
                    // 检查冲突插件是否也已启用或待启用
                    const activeConflicts = conflictingAddons.filter(cId => {
                        return SettingsStore.getAddonEnabled(cId) || 
                               (this.state[cId] && this.state[cId].pendingEnable);
                    });
                    if (activeConflicts.length > 0) {
                        // 给当前插件添加冲突
                        conflicts[id] = activeConflicts;
                        // 给冲突插件也添加冲突（双向）
                        for (const conflictId of activeConflicts) {
                            if (!conflicts[conflictId]) {
                                conflicts[conflictId] = [];
                            }
                            if (!conflicts[conflictId].includes(id)) {
                                conflicts[conflictId].push(id);
                            }
                        }
                    }
                }
            }
        }
        this.setState({ conflicts });
    }
    
    checkPendingAddons() {
        // 检查是否有待启用的插件可以真正启用了
        let needsUpdate = false;
        
        for (const addonId of Object.keys(supportedAddons)) {
            if (this.state[addonId] && this.state[addonId].pendingEnable) {
                const conflicts = SettingsStore.getAllConflicts(addonId);
                const activeConflicts = conflicts.filter(cId => {
                    return SettingsStore.getAddonEnabled(cId) || 
                           (this.state[cId] && this.state[cId].pendingEnable);
                });
                
                if (activeConflicts.length === 0) {
                    // 冲突已解除，可以真正启用
                    SettingsStore.setAddonEnabled(addonId, true);
                    this.setState(state => ({
                        [addonId]: {
                            ...state[addonId],
                            pendingEnable: false
                        }
                    }));
                    needsUpdate = true;
                }
            }
        }
        
        if (needsUpdate) {
            this.detectAllConflicts();
        }
    }

    handleAddonConflict = (e) => {
        const { addonId, conflictingAddons } = e.detail;
        this.setState({
            showingConflict: addonId,
            conflicts: {
                ...this.state.conflicts,
                [addonId]: conflictingAddons
            }
        });
    };

    handleDisableConflicting = (addonId) => {
        SettingsStore.setAddonEnabled(addonId, false);
        this.detectAllConflicts();
        this.setState({ showingConflict: null });
    };
    handleSettingStoreChanged (e) {
        const {addonId, settingId, value} = e.detail;
        // If channels are unavailable, every change requires reload.
        const reloadRequired = e.detail.reloadRequired || !Channels.changeChannel;
        this.setState(state => {
            const newState = {
                [addonId]: {
                    ...state[addonId],
                    [settingId]: value,
                    dirty: true
                }
            };
            if (reloadRequired) {
                newState.dirty = true;
            }
            // If enabling an addon, expand it
            if (settingId === 'enabled' && value) {
                newState.expandedAddons = {
                    ...state.expandedAddons,
                    [addonId]: true
                };
            }
            return newState;
        });
        // If enabling/disabling an addon, re-detect conflicts and check pending
        if (settingId === 'enabled') {
            this.detectAllConflicts();
            this.checkPendingAddons();
        }
        if (!reloadRequired) {
            postThrottledSettingsChange(SettingsStore.store);
        }
    }
    handleToggleExpanded (addonId) {
        this.setState(state => ({
            expandedAddons: {
                ...state.expandedAddons,
                [addonId]: !state.expandedAddons[addonId]
            }
        }));
    }
    handleToggleAddon = (addonId, value) => {
        if (!value) {
            // 禁用插件
            if (this.state[addonId] && this.state[addonId].pendingEnable) {
                // 清除待启用状态
                this.setState(state => {
                    const newState = {
                        [addonId]: {
                            ...state[addonId],
                            pendingEnable: false
                        }
                    };
                    // 在状态更新后重新检测冲突
                    setTimeout(() => this.detectAllConflicts(), 0);
                    return newState;
                });
            } else {
                // 真正禁用
                SettingsStore.setAddonEnabled(addonId, false);
                this.detectAllConflicts();
            }
            return;
        }
        
        // 尝试启用插件
        const conflicts = SettingsStore.getAllConflicts(addonId);
        const enabledConflicts = conflicts.filter(id => SettingsStore.getAddonEnabled(id));
        
        if (enabledConflicts.length === 0) {
            // 没有冲突，直接启用
            SettingsStore.setAddonEnabled(addonId, true);
            this.detectAllConflicts();
        } else {
            // 有冲突，开关显示为开启但实际不启用
            // 使用临时状态显示
            this.setState(state => {
                const newState = {
                    [addonId]: {
                        ...state[addonId],
                        pendingEnable: true
                    }
                };
                // 在状态更新后重新检测冲突以显示红色边框
                setTimeout(() => this.detectAllConflicts(), 0);
                return newState;
            });
        }
    }
    handleReloadNow () {
        // Value posted does not matter
        Channels.reloadChannel.postMessage(0);
        this.setState({
            dirty: false
        });
        for (const addonId of Object.keys(supportedAddons)) {
            if (this.state[addonId].dirty) {
                this.setState(state => ({
                    [addonId]: {
                        ...state[addonId],
                        dirty: false
                    }
                }));
            }
        }
    }
    handleResetAll () {
        if (confirm(settingsTranslations.confirmResetAll)) {
            SettingsStore.resetAllAddons();
            this.setState({
                search: ''
            });
        }
    }
    handleExport () {
        const exportedData = SettingsStore.export({
            theme
        });
        this.props.onExportSettings(exportedData);
    }
    handleImport = () => {
        const fileSelector = document.createElement('input');
        fileSelector.type = 'file';
        fileSelector.accept = '.json';
        document.body.appendChild(fileSelector);
        fileSelector.click();
        document.body.removeChild(fileSelector);
        fileSelector.addEventListener('change', async () => {
            const file = fileSelector.files[0];
            if (!file) {
                return;
            }
            try {
                const text = await file.text();
                const data = JSON.parse(text);
                
                // 监听导入完成事件
                const handleImportComplete = (e) => {
                    this.handleImportComplete(e);
                    SettingsStore.removeEventListener('addon-import-complete', handleImportComplete);
                };

                // 添加事件监听器
                SettingsStore.addEventListener('addon-import-complete', handleImportComplete);

                // 执行导入
                SettingsStore.import(data);
                
                this.setState({
                    search: ''
                });
            } catch (e) {
                console.error(e);
                alert(`导入失败：${e.message}`);
            }
        });
    }
    // 导入完成后的统一回调：设置待启用状态、重新检测冲突、显示结果提示。
    // 供"导入设置"与"重置为 HyperMimic 默认"两套流程共用。
    handleImportComplete (e) {
        const { results } = e.detail;
        const { successful, failed, pending } = results;

        // 设置待启用的插件状态
        if (pending.length > 0) {
            const newExpandedAddons = { ...this.state.expandedAddons };
            for (const p of pending) {
                newExpandedAddons[p.addonId] = true;
            }

            this.setState(prevState => {
                const newState = {};
                for (const p of pending) {
                    newState[p.addonId] = {
                        ...prevState[p.addonId],
                        pendingEnable: true
                    };
                }
                newState.expandedAddons = newExpandedAddons;
                return newState;
            });
        }

        // 重新检测冲突以显示红色边框
        setTimeout(() => this.detectAllConflicts(), 0);

        // 显示导入结果
        if (failed.length > 0 || pending.length > 0) {
            const reasonMap = {
                '与 AstraEditor 不兼容': settingsTranslations.reasonEditor,
                '与已启用的插件冲突': settingsTranslations.reasonConflict
            };

            let message = '';

            if (successful.length > 0) {
                message += settingsTranslations.importSuccess.replace('{count}', successful.length) + '\n\n';
            }

            if (pending.length > 0) {
                const pendingList = pending.map(p => {
                    const name = addonTranslations[`${p.addonId}/@name`] || p.addonId;
                    const reason = reasonMap[p.reason] || p.reason;
                    return settingsTranslations.pendingList
                        .replace('{name}', name)
                        .replace('{reason}', reason);
                }).join('\n');

                message += settingsTranslations.pendingMessage
                    .replace('{count}', pending.length)
                    .replace('{pendingList}', pendingList) + '\n\n';
            }

            if (failed.length > 0) {
                const failedList = failed.map(f => {
                    const name = addonTranslations[`${f.addonId}/@name`] || f.addonId;
                    const reason = reasonMap[f.reason] || f.reason;
                    return settingsTranslations.importFailed
                        .replace('{name}', name)
                        .replace('{reason}', reason);
                }).join('\n');

                message += settingsTranslations.failedMessage
                    .replace('{count}', failed.length)
                    .replace('{failedList}', failedList);
            }

            alert(message);
        } else {
            alert(
                settingsTranslations.importSuccess.replace('{count}', successful.length)
            );
        }
    }
    // 重置为 HyperMimic 出厂默认设置：直接套用 hypermimic-default-addon-settings.json，
    // 复用"导入设置"的完整逻辑（冲突检测、待启用、结果提示）。
    handleResetToHyperMimicDefault () {
        if (!confirm(settingsTranslations.resetToHyperMimicDefault)) {
            return;
        }
        const data = JSON.parse(JSON.stringify(hypermimicDefaultAddonSettings));
        const handleImportComplete = (e) => {
            this.handleImportComplete(e);
            SettingsStore.removeEventListener('addon-import-complete', handleImportComplete);
        };
        SettingsStore.addEventListener('addon-import-complete', handleImportComplete);
        SettingsStore.import(data);
        // 通知强调色预设色板：已加载出厂默认，自动展开。
        window.dispatchEvent(new CustomEvent('hypermimic-defaults-applied'));
        this.setState({
            search: ''
        });
    }
    handleSearch (e) {
        const value = e.target.value;
        this.setState({
            search: value
        });
    }
    handleClickSearchButton () {
        this.setState({
            search: ''
        });
        this.searchBar.focus();
    }
    handleClickVersion () {
        this.setState({
            extended: !this.state.extended
        });
    }
    searchRef (searchBar) {
        this.searchBar = searchBar;

        // Only focus search bar if we have no initial search
        if (searchBar && this.state.search === '') {
            searchBar.focus();
        }
    }
    handleKeyDown (e) {
        const key = e.key;
        if (key.length === 1 && key !== ' ' && e.target === document.body && !(e.ctrlKey || e.metaKey || e.altKey)) {
            this.searchBar.focus();
        }
        // Only preventDefault() if the search bar isn't already focused so
        // that we don't break the browser's builtin ctrl+f
        if (key === 'f' && (e.ctrlKey || e.metaKey) && document.activeElement !== this.searchBar) {
            this.searchBar.focus();
            e.preventDefault();
        }
    }
    render () {
        const addonState = Object.entries(supportedAddons).map(([id, manifest]) => ({
            id,
            manifest,
            state: this.state[id]
        }));
        const unsupported = Object.entries(unsupportedAddons).map(([id, manifest]) => ({
            id,
            manifest
        }));
        const hasConflicts = Object.keys(this.state.conflicts).length > 0;
        return (
            <div className={styles.container}>
                <div className={styles.header}>
                    <div className={styles.section}>
                        <div className={styles.searchContainer}>
                            <input
                                className={styles.searchInput}
                                value={this.state.search}
                                onChange={this.handleSearch}
                                placeholder={settingsTranslations.search}
                                aria-label={settingsTranslations.search}
                                ref={this.searchRef}
                                spellCheck="false"
                            />
                            <div
                                className={styles.searchButton}
                                onClick={this.handleClickSearchButton}
                            />
                        </div>
                        <a
                            href="https://scratch.mit.edu/users/GarboMuffin/#comments"
                            target="_blank"
                            rel="noreferrer"
                            className={styles.feedbackButtonOuter}
                        >
                            <span className={styles.feedbackButtonInner}>
                                {settingsTranslations.addonFeedback}
                            </span>
                        </a>
                    </div>
                    {hasConflicts && (
                        <ConflictFloatingBanner
                            conflicts={this.state.conflicts}
                            addonTranslations={addonTranslations}
                        />
                    )}
                    {this.state.dirty && (
                        <Dirty
                            onReloadNow={Channels.reloadChannel ? this.handleReloadNow : null}
                        />
                    )}
                </div>
                <div className={styles.addons}>
                    {!this.state.loading && (
                        <div className={styles.section}>
                            <AddonList
                                addons={addonState}
                                search={this.state.search}
                                extended={this.state.extended}
                                conflicts={this.state.conflicts}
                                expandedAddons={this.state.expandedAddons}
                                onToggleExpanded={this.handleToggleExpanded}
                                onToggleAddon={this.handleToggleAddon}
                            />
                            <div className={styles.footerButtons}>
                                <button
                                    className={classNames(styles.button, styles.resetAllButton)}
                                    onClick={this.handleResetAll}
                                >
                                    {settingsTranslations.resetAll}
                                </button>
                                <button
                                    className={classNames(styles.button, styles.hypermimicDefaultButton)}
                                    onClick={this.handleResetToHyperMimicDefault}
                                >
                                    {settingsTranslations.resetToHyperMimicDefault}
                                </button>
                                <button
                                    className={classNames(styles.button, styles.exportButton)}
                                    onClick={this.handleExport}
                                >
                                    {settingsTranslations.export}
                                </button>
                                <button
                                    className={classNames(styles.button, styles.importButton)}
                                    onClick={this.handleImport}
                                >
                                    {settingsTranslations.import}
                                </button>
                            </div>
                            <footer className={styles.footer}>
                                {unsupported.length ? (
                                    <UnsupportedAddons
                                        addons={unsupported}
                                    />
                                ) : null}
                                <span
                                    className={styles.version}
                                    onClick={this.handleClickVersion}
                                >
                                    {this.state.extended ?
                                        // Don't bother translating, pretty much no one will ever see this.
                                        // eslint-disable-next-line max-len
                                        `You have enabled debug mode. (Addons version ${upstreamMeta.commit})` :
                                        `Addons version ${upstreamMeta.commit}`}
                                </span>
                            </footer>
                        </div>
                    )}
                </div>
            </div>
        );
    }
}
AddonSettingsComponent.propTypes = {
    onExportSettings: PropTypes.func
};

export default AddonSettingsComponent;
