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
import { ChevronDown, ChevronRight } from 'lucide-react';

import Search from './search';
import importedAddons from '../generated/addon-manifests';
import messagesByLocale from '../generated/l10n-settings-entries';
import settingsTranslationsEnglish from './en.json';
import settingsTranslationsOther from './translations.json';
import upstreamMeta from '../generated/upstream-meta.json';
import {detectLocale} from '../../lib/utils/detect-locale';
import SettingsStore from '../settings-store-singleton';
import Channels from '../channels';
import CustomPlugins, {parseCustomPlugin} from '../custom-plugins';
import extensionImage from './icons/extension.svg';
import brushImage from './icons/brush.svg';
import undoImage from './icons/undo.svg';
import expandImageBlack from './icons/expand.svg';
import infoImage from './icons/info.svg';
import helpImage from './icons/help.svg';
import TWFancyCheckbox from '../../components/tw-fancy-checkbox/checkbox.jsx';
import styles from './settings.css';
import {detectTheme} from '../../lib/themes/themePersistance.js';
import {applyGuiColors} from '../../lib/themes/guiHelpers.js';
import {APP_NAME, FEEDBACK_URL} from '../../lib/constants/brand.js';
import '../../lib/normalize.css';

// 编辑器名称
const EDITOR_NAME = 'RemixWarp';

// 编辑器模式选项：02 模式打开 02Agent 窗口，remix 模式暴露 LLM 终端桥接
const EDITOR_MODES = [
    {id: 'default', name: '默认模式'},
    {id: '02', name: '02模式'},
    {id: 'remix', name: 'remix模式'}
];
const getEditorMode = () => {
    try {
        return localStorage.getItem('rw:editorMode') || 'default';
    } catch (e) {
        return 'default';
    }
};
const setEditorMode = mode => {
    try {
        localStorage.setItem('rw:editorMode', mode);
    } catch (e) {
        // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent('rw-editor-mode-change', {detail: mode}));
};

/* eslint-disable no-alert */
/* eslint-disable no-console */
/* eslint-disable react/no-multi-comp */
/* eslint-disable react/jsx-no-bind */

const locale = detectLocale(Object.keys(messagesByLocale));
document.documentElement.lang = locale;

const addonTranslations = messagesByLocale[locale] ? messagesByLocale[locale]() : {};

const settingsTranslations = settingsTranslationsEnglish;
if (locale !== 'en') {
    const messages = settingsTranslationsOther[locale] || settingsTranslationsOther[locale.split('-')[0]];
    if (messages) {
        Object.assign(settingsTranslations, messages);
    }
}

document.title = `${settingsTranslations.title} - ${APP_NAME}`;
const theme = detectTheme();
applyGuiColors(theme);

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

// 安全弹出确认框：在某些受限 iframe 中 window.confirm 会被浏览器拦截而抛出异常，
// 此时按用户拒绝处理（保持安全默认），避免未捕获异常导致后续流程中断。
const safeConfirm = message => {
    try {
        return window.confirm(message);
    } catch (e) {
        return false;
    }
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
        }
    };
    const manifests = Object.values(supportedAddons);
    for (let index = 0; index < manifests.length; index++) {
        const manifest = manifests[index];
        if (manifest.tags.includes('new')) {
            groups.new.addons.push(index);
        } else if (manifest.tags.includes('danger') || manifest.noCompiler) {
            groups.danger.addons.push(index);
        } else {
            groups.others.addons.push(index);
        }
    }
    return groups;
};

const getAllTags = () => {
    const tags = new Set();
    for (const [id, manifest] of Object.entries(supportedAddons)) {
        if (!Array.isArray(manifest.tags)) {
            console.error('[addon-settings] manifest missing tags array:', id, manifest);
            continue;
        }
        for (const tag of manifest.tags) {
            tags.add(tag);
        }
    }
    return Array.from(tags).sort();
};
const allTags = getAllTags();

// 多级下拉菜单组件
class MultiLevelDropdown extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            open: false,
            selectedEditor: this.props.selectedEditor || 'remixwarp',
            selectedCategory: this.props.selectedCategory || 'all',
            expandedEditor: this.props.selectedEditor || 'remixwarp'
        };
        this.handleToggleDropdown = this.handleToggleDropdown.bind(this);
        this.handleEditorSelect   = this.handleEditorSelect.bind(this);
        this.handleCategorySelect = this.handleCategorySelect.bind(this);
        this.handleContainerClick = this.handleContainerClick.bind(this);
        this.toggleEditorExpand   = this.toggleEditorExpand.bind(this);
    }

    componentDidUpdate (prevProps) {
        if (prevProps.selectedEditor   !== this.props.selectedEditor)
            this.setState({selectedEditor: this.props.selectedEditor,
                            expandedEditor: this.props.selectedEditor});
        if (prevProps.selectedCategory !== this.props.selectedCategory)
            this.setState({selectedCategory: this.props.selectedCategory});
    }

    handleContainerClick (e) { e.stopPropagation(); }
    handleToggleDropdown (e) {
        e.stopPropagation();
        this.setState(prev => ({open: !prev.open}));
    }
    handleEditorSelect (editorId) {
        this.setState({selectedEditor: editorId, selectedCategory: 'all',
                        expandedEditor: editorId});
        if (this.props.onEditorSelect) this.props.onEditorSelect(editorId);
    }
    handleCategorySelect (categoryId) {
        this.setState({selectedCategory: categoryId});
        if (this.props.onCategorySelect) this.props.onCategorySelect(categoryId);
    }
    toggleEditorExpand (editorId, e) {
        e.stopPropagation();
        this.setState(prev => ({
            expandedEditor: prev.expandedEditor === editorId ? null : editorId
        }));
    }

    render () {
        const {open, selectedEditor, selectedCategory, expandedEditor} = this.state;
        const currentMode = getEditorMode();
        const currentModeName = (EDITOR_MODES.find(m => m.id === currentMode) || EDITOR_MODES[0]).name;
        const editors = [
            {id: 'remixwarp', name: settingsTranslations['settings.editors.remixWarp'] || 'RemixWarp'},
            {id: '02engine', name: settingsTranslations['settings.editors.zeroTwoEngine'] || '02Engine'},
            {id: 'astraeditor', name: settingsTranslations['settings.editors.astraEditor'] || 'AstraEditor'},
            {id: 'turbowarp', name: settingsTranslations['settings.editors.turboWarp'] || 'TurboWarp'},
            {id: 'bilup', name: settingsTranslations['settings.editors.bilup'] || 'Bilup'}
        ];
        const categories = [
            {id: 'all', name: settingsTranslations['settings.categories.all'] || '全部插件'},
            {id: 'new', name: settingsTranslations['settings.categories.new'] || '新插件'},
            {id: 'theme', name: settingsTranslations['settings.categories.theme'] || '主题'},
            {id: 'editor', name: settingsTranslations['settings.categories.editor'] || '编辑器'},
            {id: 'debug', name: settingsTranslations['settings.categories.debug'] || '调试'},
            {id: 'utility', name: settingsTranslations['settings.categories.utility'] || '实用工具'},
            {id: 'sprites', name: settingsTranslations['settings.categories.sprites'] || '角色'},
            {id: 'stage', name: settingsTranslations['settings.categories.stage'] || '舞台'},
            {id: 'workflow', name: settingsTranslations['settings.categories.workflow'] || '工作流'},
            {id: 'ui', name: settingsTranslations['settings.categories.ui'] || '界面'},
            {id: 'toolbox', name: settingsTranslations['settings.categories.toolbox'] || '工具箱'}
        ];

        return (
            <div className={styles.dropdownContainer} onClick={this.handleContainerClick}>
                <div className={styles.dropdownHeader} onClick={this.handleToggleDropdown}>
                    <span className={styles.dropdownTitle}>{EDITOR_NAME}{currentMode !== 'default' ? ' · ' + currentModeName : ''}</span>
                    <span className={styles.dropdownArrow}>{open ? '▼' : '▶'}</span>
                </div>
                {open && (
                    <div className={styles.dropdownMenu}>
                        <div className={styles.dropdownLevel}>
                            <div className={styles.dropdownGroup}>
                                <div className={styles.dropdownTitle}>模式</div>
                                {EDITOR_MODES.map(mode => (
                                    <button
                                        key={mode.id}
                                        type='button'
                                        className={classNames(
                                            styles.multiItem,
                                            {[styles.multiItemSelected]: currentMode === mode.id}
                                        )}
                                        onClick={e => {
                                            e.stopPropagation();
                                            setEditorMode(mode.id);
                                            this.setState({editorMode: mode.id});
                                        }}
                                    >
                                        <span className={styles.multiLabel}>{mode.name}</span>
                                    </button>
                                ))}
                            </div>
                            {editors.map(editor => {
                                const isSel  = selectedEditor   === editor.id;
                                const isOpen = expandedEditor  === editor.id;
                                return (
                                    <div key={editor.id} className={styles.dropdownGroup}>
                                        {/* 编辑器整条 —— 用 ModalSidebarItem 同款视觉：
                                            flex + 内嵌 trailingAction 三角，不是两段割裂。 */}
                                        <div className={styles.multiItemWrap}>
                                            <button
                                                type='button'
                                                className={classNames(
                                                    styles.multiItem,
                                                    {[styles.multiItemSelected]: isSel}
                                                )}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    this.handleEditorSelect(editor.id);
                                                }}
                                            >
                                                <span className={styles.multiLabel}>
                                                    {editor.name}
                                                    {isSel && selectedCategory !== 'all' && (
                                                        <span className={styles.multiHint}>
                                                            · {categories.find(c => c.id === selectedCategory)?.name}
                                                        </span>
                                                    )}
                                                </span>
                                            </button>
                                            <button
                                                type='button'
                                                title='展开分类'
                                                aria-label={`展开 ${editor.name} 的分类`}
                                                className={styles.multiTrail}
                                                onClick={(e) => this.toggleEditorExpand(editor.id, e)}
                                            >
                                                {isOpen
                                                    ? <ChevronDown  size={14} strokeWidth={2.2} />
                                                    : <ChevronRight size={14} strokeWidth={2.2} />}
                                            </button>
                                        </div>

                                        {/* 缩进子项 —— 不做浮层，直接在这条下方铺：
                                            margin-left + 更小 padding + 更小字号，跟编辑器条目
                                            共用 .multiItem / .multiItemSelected 样式，保持一致。 */}
                                        {isOpen && (
                                            <div className={styles.multiChildren}>
                                                {categories.map(category => (
                                                    <button
                                                        key={category.id}
                                                        type='button'
                                                        className={classNames(
                                                            styles.multiItem,
                                                            styles.multiChild,
                                                            {[styles.multiItemSelected]: isSel && selectedCategory === category.id}
                                                        )}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            this.handleCategorySelect(category.id);
                                                        }}
                                                    >
                                                        <span className={styles.multiLabel}>
                                                            {category.name}
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        );
    }
}
MultiLevelDropdown.propTypes = {
    selectedTags: PropTypes.instanceOf(Set).isRequired,
    onTagToggle: PropTypes.func.isRequired,
    onClearAll: PropTypes.func.isRequired,
    selectedEditor: PropTypes.string,
    selectedCategory: PropTypes.string,
    onEditorSelect: PropTypes.func,
    onCategorySelect: PropTypes.func
};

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

const TagFilter = ({tags, selectedTags, onTagToggle, onClearAll}) => {
    if (tags.length === 0) return null;
    
    return (
        <div className={styles.tagFilter}>
            <span className={styles.tagFilterLabel}>
                {settingsTranslations.filterByTags || 'Filter by tags:'}
            </span>
            <div className={styles.tagList}>
                {tags.map(tag => (
                    <button
                        key={tag}
                        className={classNames(styles.tagButton, {
                            [styles.tagButtonActive]: selectedTags.has(tag)
                        })}
                        onClick={() => onTagToggle(tag)}
                        aria-pressed={selectedTags.has(tag)}
                    >
                        {settingsTranslations[`tags.${tag}`] || tag}
                    </button>
                ))}
                {selectedTags.size > 0 && (
                    <button
                        className={styles.clearTagsButton}
                        onClick={onClearAll}
                        title={settingsTranslations.clearTagFilters || 'Clear filters'}
                    >
                        {'×'}
                    </button>
                )}
            </div>
        </div>
    );
};
TagFilter.propTypes = {
    tags: PropTypes.arrayOf(PropTypes.string).isRequired,
    selectedTags: PropTypes.instanceOf(Set).isRequired,
    onTagToggle: PropTypes.func.isRequired,
    onClearAll: PropTypes.func.isRequired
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

const ColorInput = props => (
    <input
        type="color"
        id={props.id}
        value={props.value}
        onChange={props.onChange}
    />
);
ColorInput.propTypes = {
    id: PropTypes.string.isRequired,
    onChange: PropTypes.func.isRequired,
    value: PropTypes.string.isRequired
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

const Setting = ({
    addonId,
    setting,
    value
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
            className={styles.settingLabel}
        >
            {settingName}
        </label>
    );
    return (
        <div
            className={styles.setting}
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
                    {setting.multiline ? (
                        <textarea
                            id={uniqueId}
                            className={styles.textarea}
                            value={value}
                            onChange={e => SettingsStore.setAddonSetting(addonId, settingId, e.target.value)}
                            rows={setting.rows || 5}
                        />
                    ) : (
                        <TextInput
                            id={uniqueId}
                            type="text"
                            value={value}
                            onChange={newValue => SettingsStore.setAddonSetting(addonId, settingId, newValue)}
                        />
                    )}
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
                        onChange={e => SettingsStore.setAddonSetting(addonId, settingId, e.target.value)}
                    />
                    <ResetButton
                        addonId={addonId}
                        settingId={settingId}
                    />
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
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.bool, PropTypes.number])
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
            src={infoImage}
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

// 查找与指定插件不兼容且已开启的插件
const findIncompatibleAddons = (id, allSettings) => {
    const manifest = importedAddons[id];
    if (!manifest || !Array.isArray(manifest.incompatibleWith)) {
        return [];
    }
    return manifest.incompatibleWith
        .filter(conflictId => {
            const conflictSettings = allSettings && allSettings[conflictId];
            return conflictSettings && conflictSettings.enabled;
        })
        .map(conflictId => ({
            id: conflictId,
            name: addonTranslations[`${conflictId}/@name`] ||
                (importedAddons[conflictId] && importedAddons[conflictId].name) ||
                conflictId
        }));
};

const Addon = ({
    id,
    settings,
    manifest,
    extended,
    allSettings
}) => {
    const [showConflictWarning, setShowConflictWarning] = React.useState(false);
    const incompatibleAddons = findIncompatibleAddons(id, allSettings);

    const handleToggle = value => {
        // 尝试开启插件时检查不兼容性
        if (value) {
            const conflicts = findIncompatibleAddons(id, allSettings);
            if (conflicts.length > 0) {
                // 存在不兼容且已开启的插件，阻止开启并显示红色警告
                setShowConflictWarning(true);
                return;
            }
            if (manifest.tags.includes('danger') && !confirm(settingsTranslations.enableDangerous)) {
                return;
            }
        }
        setShowConflictWarning(false);
        SettingsStore.setAddonEnabled(id, value);
    };

    return (
    <div className={classNames(styles.addon, {[styles.addonDirty]: settings.dirty})}>
        <div className={styles.addonHeader}>
            <label className={styles.addonTitle}>
                <div className={styles.addonSwitch}>
                    <Switch
                        value={settings.enabled}
                        onChange={handleToggle}
                    />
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
                <div className={styles.addonTitleText}>
                    {addonTranslations[`${id}/@name`] || manifest.name}
                </div>
                {extended && (
                    <div className={styles.addonId}>
                        {`(${id})`}
                    </div>
                )}
            </label>
            <Tags manifest={manifest} />
            {!settings.enabled && (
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
        {showConflictWarning && (
            <div className={styles.conflictWarning}>
                <span className={styles.conflictWarningText}>
                    该插件与
                    {incompatibleAddons.map((conflict, index) => (
                        <span key={conflict.id}>
                            <strong>{conflict.name}</strong>
                            {index < incompatibleAddons.length - 1 ? '、' : ''}
                        </span>
                    ))}
                    插件不兼容，无法同时开启，已停止选择该插件。
                </span>
            </div>
        )}
        {settings.enabled && (
            <div className={styles.addonDetails}>
                <div className={styles.description}>
                    {addonTranslations[`${id}/@description`] || manifest.description}
                </div>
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
                {manifest.settings && (
                    <div className={styles.settingContainer}>
                        {manifest.settings.map(setting => (
                            <Setting
                                key={setting.id}
                                addonId={id}
                                setting={setting}
                                value={settings[setting.id]}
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
        noCompiler: PropTypes.bool,
        incompatibleWith: PropTypes.arrayOf(PropTypes.string)
    }),
    extended: PropTypes.bool,
    // eslint-disable-next-line react/forbid-prop-types
    allSettings: PropTypes.object
};

const CustomPluginCard = ({id, manifest, settings, onToggle, onDelete}) => (
    <div className={classNames(styles.addon, styles['custom-addon'])}>
        <div className={styles.addonHeader}>
            <label className={styles.addonTitle}>
                <div className={styles.addonSwitch}>
                    <Switch
                        value={settings.enabled}
                        onChange={value => onToggle(id, value)}
                    />
                </div>
                <img
                    className={styles.extensionImage}
                    src={extensionImage}
                    draggable={false}
                    alt=""
                />
                <div className={styles.addonTitleText}>
                    {manifest.name}
                </div>
            </label>
            <Tags manifest={manifest} />
            <div className={styles.addonOperations}>
                <button
                    className={styles['custom-delete-button']}
                    onClick={() => onDelete(id)}
                    title={settingsTranslations.customPluginsDelete}
                >
                    {'×'}
                </button>
            </div>
        </div>
        {settings.enabled && (
            <div className={styles.addonDetails}>
                <div className={styles.description}>
                    {manifest.description || settingsTranslations.customPluginsNoDescription}
                </div>
                {manifest.settings && (
                    <div className={styles.settingContainer}>
                        {manifest.settings.map(setting => (
                            <Setting
                                key={setting.id}
                                addonId={id}
                                setting={setting}
                                value={settings[setting.id]}
                            />
                        ))}
                    </div>
                )}
            </div>
        )}
    </div>
);
CustomPluginCard.propTypes = {
    id: PropTypes.string,
    manifest: PropTypes.shape({
        name: PropTypes.string,
        description: PropTypes.string,
        tags: PropTypes.arrayOf(PropTypes.string),
        settings: PropTypes.arrayOf(PropTypes.shape({
            id: PropTypes.string
        }))
    }),
    settings: PropTypes.shape({
        enabled: PropTypes.bool
    }),
    onToggle: PropTypes.func,
    onDelete: PropTypes.func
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

const InternalAddonList = ({addons, extended, allSettings}) => (
    addons.map(({id, manifest, state}) => (
        <Addon
            key={id}
            id={id}
            settings={state}
            manifest={manifest}
            extended={extended}
            allSettings={allSettings}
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
                {this.state.open && (
                    <InternalAddonList
                        addons={this.props.addons}
                        extended={this.props.extended}
                        allSettings={this.props.allSettings}
                    />
                )}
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
    // eslint-disable-next-line react/forbid-prop-types
    allSettings: PropTypes.object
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
    filterAddonsByTags (addons) {
        if (this.props.selectedTags.size === 0) {
            return addons;
        }
        return addons.filter(addon =>
            Array.from(this.props.selectedTags).some(tag =>
                addon.manifest.tags.includes(tag)
            )
        );
    }
    
    filterAddonsByEditor (addons) {
        if (!this.props.selectedEditors || this.props.selectedEditors.length === 0) {
            return [];
        }
        
        // 编辑器对应的插件标签
        const editorTags = {
            // TW与BL都有的存入TW
            turbowarp: ['cat-blocks', 'editor-devtools', 'find-bar', 'middle-click-popup', 'jump-to-def', 'reorder-custom-inputs', 'editor-searchable-dropdowns', 'data-category-tweaks-v2', 'block-palette-icons', 'hide-flyout', 'mediarecorder', 'drag-drop', 'debugger', 'pause', 'mute-project', 'vol-slider', 'clones', 'mouse-pos', 'color-picker', 'remove-sprite-confirm', 'block-count', 'onion-skinning', 'paint-snap', 'default-costume-editor-color', 'bitmap-copy', '2d-color-picker', 'paint-skew', 'better-img-uploads', 'pick-colors-from-stage', 'custom-block-shape', 'editor-square-inputs', 'zebra-striping', 'custom-menu-bar', 'editor-theme3', 'custom-block-text', 'editor-colored-context-menus', 'editor-stage-left', 'editor-buttons-reverse-order', 'variable-manager', 'search-sprites', 'sprite-properties', 'gamepad', 'editor-sounds', 'folders', 'block-switching', 'load-extensions', 'custom-zoom', 'copy-reporter', 'initialise-sprite-position', 'blocks2image', 'remove-curved-stage-border', 'transparent-orphans', 'paint-by-default', 'block-cherry-picking', 'hide-new-variables', 'editor-extra-keys', 'hide-delete-button', 'no-script-bumping', 'disable-stage-drag-select', 'move-to-top-bottom', 'move-to-top-layer', 'disable-paste-offset', 'block-duplicate', 'rename-broadcasts', 'swap-local-global', 'editor-comment-previews', 'columns', 'number-pad', 'editor-number-arrow-keys', 'script-snap', 'fullscreen', 'hide-stage', 'tw-straighten-comments', 'tw-remove-backpack', 'tw-remove-feedback', 'tw-disable-cloud-variables', 'editor-stepping', 'canvas-screenshot', 'santa'],
            
            // BL特有的插件
            bilup: ['autosave', 'no-category-text', 'green-flag-order', 'remove-extension-button', 'tab-styles', 'sprite-folders', 'project-size-display', 'resize-selected-item', 'bilup-sample', 'merge-operators'],
            
            // RW与BL对比多出的存入RW
            remixwarp: ['calculator', 'daily-quote', 'stage-camera', 'window-theme', 'cat-blocks-extended', 'cn-code', 'keymap-cheatsheet', 'mini-map', 'project-health-dashboard', 'lint-system', 'script-tabs', 'rwck-community', '02agent'],
            
            // AE与TW对比多出的存入AE
            astraeditor: ['Terminal', 'astras-copilot', 'my-blocks-plus', 'hide-menubar', 'simple-project-analyzer', 'todo-list', 'block-pins', 'tw-comment-markdown-editor', 'bookmark', 'background'],
            
            // 02与TW对比多出的存入02
            '02engine': ['coder-style', '02agent']
        };
        
        // 收集所有选中编辑器的插件ID
        const selectedAddonIds = new Set();
        this.props.selectedEditors.forEach(editorId => {
            const addonIds = editorTags[editorId] || [];
            addonIds.forEach(id => selectedAddonIds.add(id));
        });
        
        return addons.filter(addon => selectedAddonIds.has(addon.id));
    }
    
    filterAddonsByCategory (addons) {
        if (!this.props.selectedEditors || this.props.selectedEditors.length === 0) {
            return [];
        }
        
        // 收集所有选中编辑器的分类
        const selectedCategories = new Set();
        this.props.selectedEditors.forEach(editorId => {
            const category = this.props.editorCategories[editorId];
            if (category && category !== 'all') {
                selectedCategories.add(category);
            }
        });
        
        // 如果所有选中的编辑器都选择了'全部插件'分类，或者没有选中任何分类，则返回所有插件
        if (selectedCategories.size === 0) {
            return addons;
        }
        
        // 过滤插件，只要插件的标签包含任何一个选中的分类，就保留它
        return addons.filter(addon => {
            if (selectedCategories.has('new')) {
                return addon.manifest.tags.includes('new');
            }
            return Array.from(selectedCategories).some(category => 
                addon.manifest.tags.includes(category)
            );
        });
    }
    
    render () {
        let filteredAddons = this.props.addons;
        
        // Apply tag filtering first
        filteredAddons = this.filterAddonsByTags(filteredAddons);
        
        // Apply editor filtering
        filteredAddons = this.filterAddonsByEditor(filteredAddons);
        
        // Apply category filtering
        filteredAddons = this.filterAddonsByCategory(filteredAddons);
        
        if (this.props.search) {
            // Rebuild search index with filtered addons
            const search = new Search(filteredAddons.map(addonToSearchItem));
            const addons = search.search(this.props.search)
                .slice(0, 20)
                .map(({index}) => filteredAddons[index]);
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
                        allSettings={this.props.allSettings}
                    />
                </div>
            );
        }
        
        // Group filtered addons
        const groupedFilteredAddons = {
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
            }
        };
        
        for (const addon of filteredAddons) {
            if (addon.manifest.tags.includes('new')) {
                groupedFilteredAddons.new.addons.push(addon);
            } else if (addon.manifest.tags.includes('danger') || addon.manifest.noCompiler) {
                groupedFilteredAddons.danger.addons.push(addon);
            } else {
                groupedFilteredAddons.others.addons.push(addon);
            }
        }
        
        return (
            <div>
                {Object.entries(groupedFilteredAddons).map(([id, {label, addons, open}]) => (
                    addons.length > 0 && (
                        <AddonGroup
                            key={id}
                            label={label}
                            open={open}
                            addons={addons}
                            extended={this.props.extended}
                            allSettings={this.props.allSettings}
                        />
                    )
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
    selectedTags: PropTypes.instanceOf(Set).isRequired,
    selectedEditors: PropTypes.arrayOf(PropTypes.string).isRequired,
    editorCategories: PropTypes.objectOf(PropTypes.string).isRequired,
    extended: PropTypes.bool.isRequired,
    // eslint-disable-next-line react/forbid-prop-types
    allSettings: PropTypes.object
};

// 设置页是 iframe 内的独立 React 根节点：一旦渲染期抛异常，
// 没有错误边界时整棵树会被卸载，表现为窗口全白、看不到任何内容。
// 这里捕获异常并把错误信息直接渲染到页面上，便于在无法打开控制台时定位问题。
class SettingsErrorBoundary extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            error: null
        };
    }
    componentDidCatch (error, errorInfo) {
        console.error('[Addon Settings] 渲染异常:', error, errorInfo);
        if (!this.state.error) {
            this.setState({error});
        }
    }
    render () {
        if (this.state.error) {
            return (
                <div className={styles['settings-crash']}>
                    <h2 className={styles['settings-crash-title']}>
                        {settingsTranslations.settingsCrashTitle}
                    </h2>
                    <pre className={styles['settings-crash-detail']}>
                        {String((this.state.error && this.state.error.stack) || this.state.error)}
                    </pre>
                    <button
                        className={styles.button}
                        onClick={() => window.location.reload()}
                    >
                        {settingsTranslations.settingsCrashReload}
                    </button>
                </div>
            );
        }
        return this.props.children;
    }
}
SettingsErrorBoundary.propTypes = {
    children: PropTypes.node
};

class AddonSettingsComponent extends React.Component {
    constructor (props) {
        super(props);
        this.handleSettingStoreChanged = this.handleSettingStoreChanged.bind(this);
        this.handleReloadNow = this.handleReloadNow.bind(this);
        this.handleResetAll = this.handleResetAll.bind(this);
        this.handleExport = this.handleExport.bind(this);
        this.handleImport = this.handleImport.bind(this);
        this.handleKeyDown = this.handleKeyDown.bind(this);
        this.handleSearch = this.handleSearch.bind(this);
        this.handleClickSearchButton = this.handleClickSearchButton.bind(this);
        this.handleClickVersion = this.handleClickVersion.bind(this);
        this.searchRef = this.searchRef.bind(this);
        this.handleTagFilter = this.handleTagFilter.bind(this);
        this.handleClearAll = this.handleClearAll.bind(this);
        this.handleImportCustomPluginFile = this.handleImportCustomPluginFile.bind(this);
        this.handleOpenImportModal = this.handleOpenImportModal.bind(this);
        this.handleCloseImportModal = this.handleCloseImportModal.bind(this);
        this.handleSwitchImportType = this.handleSwitchImportType.bind(this);
        this.handleChangeImportText = this.handleChangeImportText.bind(this);
        this.handleChangeImportUrl = this.handleChangeImportUrl.bind(this);
        this.handleImportModalSubmit = this.handleImportModalSubmit.bind(this);
        this.handleToggleCustomPlugin = this.handleToggleCustomPlugin.bind(this);
        this.handleDeleteCustomPlugin = this.handleDeleteCustomPlugin.bind(this);
        this.handleEditorSelect = this.handleEditorSelect.bind(this);
        this.handleCategorySelect = this.handleCategorySelect.bind(this);
        this.handleToggleCategoryMenu = this.handleToggleCategoryMenu.bind(this);
        this.searchBar = null;
        this.state = {
            loading: false,
            dirty: false,
            search: getInitialSearch(),
            extended: false,
            selectedTags: new Set(),
            customPlugins: [],
            editorMode: getEditorMode(),
            selectedEditors: ['remixwarp', '02engine', 'astraeditor', 'turbowarp', 'bilup'], // 默认选择全部编辑器
            editorCategories: {
                remixwarp: 'all',
                '02engine': 'all',
                astraeditor: 'all',
                turbowarp: 'all',
                bilup: 'all'
            }, // 每个编辑器的分类选择
            openCategoryMenus: {
                remixwarp: false,
                '02engine': false,
                astraeditor: false,
                turbowarp: false,
                bilup: false
            }, // 控制每个编辑器的分类菜单是否打开
            align: 'left', // 对齐方式，默认靠左对齐
            importModal: {
                open: false,
                type: 'text', // 'text' | 'url' | 'file'
                text: '',
                url: ''
            },
            ...this.readFullAddonState()
        };
        if (Channels.changeChannel) {
            Channels.changeChannel.addEventListener('message', () => {
                CustomPlugins.refreshFromDB().then(() => {
                    SettingsStore.readLocalStorage();
                    this.setState({
                        customPlugins: CustomPlugins.getAll(),
                        ...this.readFullAddonState()
                    });
                });
            });
        }
    }
    componentDidMount () {
        SettingsStore.addEventListener('setting-changed', this.handleSettingStoreChanged);
        document.body.addEventListener('keydown', this.handleKeyDown);
        CustomPlugins.refreshFromDB().then(() => {
            SettingsStore.readLocalStorage();
            this.setState({
                customPlugins: CustomPlugins.getAll(),
                ...this.readFullAddonState()
            });
        });
    }
    componentDidUpdate (prevProps, prevState) {
        if (this.state.search !== prevState.search) {
            clearHash();
        }
    }
    componentWillUnmount () {
        SettingsStore.removeEventListener('setting-changed', this.handleSettingStoreChanged);
        document.body.removeEventListener('keydown', this.handleKeyDown);
    }
    readFullAddonState () {
        const result = {};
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
        }
        return result;
    }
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
            return newState;
        });
        if (!reloadRequired) {
            postThrottledSettingsChange(SettingsStore.store);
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
    handleImport () {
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
                SettingsStore.import(data);
                this.setState({
                    search: ''
                });
            } catch (e) {
                console.error(e);
                alert(e);
            }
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
    handleTagFilter (tag) {
        this.setState(state => {
            const newSelectedTags = new Set(state.selectedTags);
            if (newSelectedTags.has(tag)) {
                newSelectedTags.delete(tag);
            } else {
                newSelectedTags.add(tag);
            }
            return {
                selectedTags: newSelectedTags
            };
        });
    }
    handleClearAll () {
        this.setState({
            selectedTags: new Set()
        });
    }
    importCustomPlugin (code, sourceName, {skipTrust = false, closeAfter = false} = {}) {
        // 顶层 try/catch：任何解析/写入/刷新阶段的未预料 throw
        // （包括 await CustomPlugins.add 内部的 rejected Promise）都会被兜住，
        // 不再冒泡成 unhandled rejection 导致 React 组件树干掉（白屏）。
        const run = async () => {
            if (!skipTrust && !safeConfirm(settingsTranslations.customPluginsTrust)) {
                return;
            }
            let parsed;
            try {
                parsed = parseCustomPlugin(code);
            } catch (err) {
                alert(`${settingsTranslations.customPluginsImportError} ${err.message}`);
                return;
            }
            await CustomPlugins.add(parsed.manifest, code, true);
            this.setState({customPlugins: CustomPlugins.getAll()});
            try {
                postThrottledSettingsChange(SettingsStore.store);
            } catch (_e) {
                // 跨窗口消息通道可能在某些场景下不可用，忽略
            }
            console.info(`[Custom Plugins] 已导入自定义插件: ${sourceName}`);
            if (closeAfter) {
                this.handleCloseImportModal();
            }
            alert(settingsTranslations.customPluginsImportSuccess);
        };
        run().catch(err => {
            console.error('[Custom Plugins] 导入时发生未捕获异常:', err);
            alert(`${settingsTranslations.customPluginsImportError} ${err && err.message ? err.message : String(err)}`);
        });
    }
    handleImportCustomPluginFile (e) {
        const file = e.target.files[0];
        if (!file) {
            return;
        }
        const reader = new FileReader();
        reader.onload = () => this.importCustomPlugin(reader.result, file.name, {skipTrust: true});
        reader.readAsText(file);
        e.target.value = '';
    }
    handleOpenImportModal () {
        this.setState({importModal: {open: true, type: 'text', text: '', url: ''}});
    }
    handleCloseImportModal () {
        this.setState({importModal: {open: false, type: 'text', text: '', url: ''}});
    }
    handleSwitchImportType (type) {
        this.setState(state => ({
            importModal: {...state.importModal, type}
        }));
    }
    handleChangeImportText (e) {
        // 必须在事件回调内同步读取 value。
        // React 16 会池化合成事件（event pooling）：回调结束后 e.target 会被置空。
        // 若在 setState 的函数式更新里惰性读取 e.target.value，读取时 target 已为 null，
        // 会抛 TypeError 并在渲染阶段冒泡，导致整个设置窗口白屏。
        const value = e.target.value;
        this.setState(state => ({
            importModal: {...state.importModal, text: value}
        }));
    }
    handleChangeImportUrl (e) {
        // 同上：同步读取，避免事件池化后 e.target 为 null
        const value = e.target.value;
        this.setState(state => ({
            importModal: {...state.importModal, url: value}
        }));
    }
    canSubmitImportModal () {
        const {type, text, url} = this.state.importModal;
        if (type === 'text') {
            return text.trim().length > 0;
        }
        if (type === 'url') {
            return url.trim().length > 0;
        }
        return true; // 文件类型交由系统文件选择框处理
    }
    handleImportModalSubmit () {
        const {type, text, url} = this.state.importModal;
        if (!this.canSubmitImportModal()) {
            return;
        }
        if (type === 'text') {
            this.importCustomPlugin(text, '粘贴的源代码', {skipTrust: true, closeAfter: true});
        } else if (type === 'url') {
            fetch(url)
                .then(response => {
                    if (!response.ok) {
                        throw new Error(`HTTP ${response.status}`);
                    }
                    return response.text();
                })
                .then(code => this.importCustomPlugin(code, url, {skipTrust: true, closeAfter: true}))
                .catch(err => alert(`${settingsTranslations.customPluginsUrlError} ${err.message}`));
        } else if (type === 'file') {
            // 弹窗只作为入口，文件选择仍通过原生 input 完成
            // 先关弹窗再触发 file input，避免 modal 层级遮挡系统对话框
            this.handleCloseImportModal();
            if (this.fileInputRef) {
                this.fileInputRef.click();
            }
        }
    }
    handleToggleCustomPlugin (id, enabled) {
        if (enabled && !CustomPlugins.isTrusted(id)) {
            if (!safeConfirm(settingsTranslations.customPluginsTrust)) {
                return;
            }
            CustomPlugins.setTrusted(id, true);
        }
        SettingsStore.setAddonEnabled(id, enabled);
    }
    handleDeleteCustomPlugin (id) {
        if (!safeConfirm(settingsTranslations.customPluginsDeleteConfirm)) {
            return;
        }
        SettingsStore.setAddonEnabled(id, false);
        CustomPlugins.remove(id).then(() => {
            this.setState({customPlugins: CustomPlugins.getAll()});
            postThrottledSettingsChange(SettingsStore.store);
        });
    }
    
    handleEditorSelect (editorId) {
        this.setState(prevState => {
            const isSelected = prevState.selectedEditors.includes(editorId);
            let newSelectedEditors;
            let newEditorCategories;
            
            if (isSelected) {
                // 取消选择编辑器
                newSelectedEditors = prevState.selectedEditors.filter(id => id !== editorId);
                newEditorCategories = { ...prevState.editorCategories };
                delete newEditorCategories[editorId];
            } else {
                // 添加选择编辑器
                newSelectedEditors = [...prevState.selectedEditors, editorId];
                newEditorCategories = {
                    ...prevState.editorCategories,
                    [editorId]: 'all' // 默认选择全部插件分类
                };
            }
            
            return {
                selectedEditors: newSelectedEditors,
                editorCategories: newEditorCategories,
                openCategoryMenus: {
                    ...prevState.openCategoryMenus,
                    [editorId]: true // 选择编辑器时自动打开其分类菜单
                }
            };
        });
    }
    
    handleCategorySelect (editorId, categoryId) {
        this.setState(prevState => ({
            editorCategories: {
                ...prevState.editorCategories,
                [editorId]: categoryId
            }
        }));
    }
    
    handleToggleCategoryMenu (editorId) {
        this.setState(prevState => ({
            openCategoryMenus: {
                ...prevState.openCategoryMenus,
                [editorId]: !prevState.openCategoryMenus[editorId]
            }
        }));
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
        const customAddonState = this.state.customPlugins.map(plugin => ({
            ...plugin,
            settings: {
                enabled: SettingsStore.getAddonEnabled(plugin.id),
                ...(plugin.manifest.settings || []).reduce((acc, setting) => {
                    acc[setting.id] = SettingsStore.getAddonSetting(plugin.id, setting.id);
                    return acc;
                }, {})
            }
        }));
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
                            href={FEEDBACK_URL}
                            target="_blank"
                            rel="noreferrer"
                            className={styles.feedbackButtonOuter}
                        >
                            <span className={styles.feedbackButtonInner}>
                                {settingsTranslations.addonFeedback}
                            </span>
                        </a>
                    </div>
                    {this.state.dirty && (
                        <Dirty
                            onReloadNow={Channels.reloadChannel ? this.handleReloadNow : null}
                        />
                    )}
                </div>
                <div className={styles.mainContent} style={{ flexDirection: this.state.align === 'left' ? 'row' : 'row-reverse' }}>
                    <div className={styles.sidebar}>
                        <div className={styles.editorMenu}>
                            {/* 对齐按钮 */}
                            <div className={styles.alignButtons}>
                                <div className={styles.alignButtonGroup}>
                                    <button
                                        className={classNames(styles.alignButton, {
                                            [styles.alignButtonActive]: this.state.align === 'left'
                                        })}
                                        onClick={() => this.setState({ align: 'left' })}
                                        title="靠左对齐"
                                    >
                                        ←
                                    </button>
                                    <button
                                        className={classNames(styles.alignButton, {
                                            [styles.alignButtonActive]: this.state.align === 'right'
                                        })}
                                        onClick={() => this.setState({ align: 'right' })}
                                        title="靠右对齐"
                                    >
                                        →
                                    </button>
                                </div>
                            </div>
                            
                            <h3>编辑器</h3>
                            <div className={styles['custom-plugins-section']}>
                                <div className={styles['custom-plugins-header']}>
                                    <span className={styles['custom-plugins-title']}>模式</span>
                                </div>
                                <div className={styles.editorButtons}>
                                    {EDITOR_MODES.map(mode => (
                                        <div key={mode.id} className={classNames(styles.editorButtonContainer, {
                                            [styles.alignLeft]: this.state.align === 'left',
                                            [styles.alignRight]: this.state.align === 'right'
                                        })}>
                                            <div className={classNames(styles.editorButtonWrapper, {
                                                [styles.alignLeft]: this.state.align === 'left',
                                                [styles.alignRight]: this.state.align === 'right'
                                            })}>
                                                <button
                                                    className={classNames(styles.editorButton, {
                                                        [styles.editorButtonActive]: this.state.editorMode === mode.id
                                                    })}
                                                    onClick={() => {
                                                        setEditorMode(mode.id);
                                                        this.setState({editorMode: mode.id});
                                                    }}
                                                >
                                                    {mode.name}
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                            <div className={classNames(styles.editorButtons, {
                                [styles.alignLeft]: this.state.align === 'left',
                                [styles.alignRight]: this.state.align === 'right'
                            })}>
                                {/* 全部编辑器菜单项 */}
                                <div key="all" className={classNames(styles.editorButtonContainer, {
                                    [styles.alignLeft]: this.state.align === 'left',
                                    [styles.alignRight]: this.state.align === 'right'
                                })}>
                                    <div className={classNames(styles.editorButtonWrapper, {
                                        [styles.alignLeft]: this.state.align === 'left',
                                        [styles.alignRight]: this.state.align === 'right'
                                    })}>
                                        <button
                                            className={classNames(styles.editorButton, {
                                                [styles.editorButtonActive]: this.state.selectedEditors.length === 5
                                            })}
                                            onClick={() => {
                                                // 切换选择所有编辑器
                                                if (this.state.selectedEditors.length === 5) {
                                                    // 当前已选择所有编辑器，取消选择
                                                    this.setState({
                                                        selectedEditors: [],
                                                        editorCategories: {},
                                                        openCategoryMenus: {
                                                            remixwarp: false,
                                                            '02engine': false,
                                                            astraeditor: false,
                                                            turbowarp: false,
                                                            bilup: false
                                                        }
                                                    });
                                                } else {
                                                    // 当前未选择所有编辑器，选择所有
                                                    this.setState({
                                                        selectedEditors: ['remixwarp', '02engine', 'astraeditor', 'turbowarp', 'bilup'],
                                                        editorCategories: {
                                                            remixwarp: 'all',
                                                            '02engine': 'all',
                                                            astraeditor: 'all',
                                                            turbowarp: 'all',
                                                            bilup: 'all'
                                                        },
                                                        openCategoryMenus: {
                                                            remixwarp: false,
                                                            '02engine': false,
                                                            astraeditor: false,
                                                            turbowarp: false,
                                                            bilup: false
                                                        }
                                                    });
                                                }
                                            }}
                                        >
                                            全部
                                        </button>
                                    </div>
                                </div>
                                {
                                    [
                                        { id: 'remixwarp', name: settingsTranslations['settings.editors.remixWarp'] || 'RemixWarp' },
                                        { id: '02engine', name: settingsTranslations['settings.editors.zeroTwoEngine'] || '02Engine' },
                                        { id: 'astraeditor', name: settingsTranslations['settings.editors.astraEditor'] || 'AstraEditor' },
                                        { id: 'turbowarp', name: settingsTranslations['settings.editors.turboWarp'] || 'TurboWarp' },
                                        { id: 'bilup', name: settingsTranslations['settings.editors.bilup'] || 'Bilup' }
                                    ].map(editor => (
                                        <div key={editor.id} className={classNames(styles.editorButtonContainer, {
                                            [styles.alignLeft]: this.state.align === 'left',
                                            [styles.alignRight]: this.state.align === 'right'
                                        })}>
                                            <div className={classNames(styles.editorButtonWrapper, {
                                                [styles.alignLeft]: this.state.align === 'left',
                                                [styles.alignRight]: this.state.align === 'right'
                                            })}>
                                                <button
                                                    className={classNames(styles.editorButton, {
                                                        [styles.editorButtonActive]: this.state.selectedEditors.includes(editor.id)
                                                    })}
                                                    onClick={() => this.handleEditorSelect(editor.id)}
                                                >
                                                    {editor.name}
                                                </button>
                                                <button
                                                    className={styles.categoryToggleButton}
                                                    onClick={() => this.handleToggleCategoryMenu(editor.id)}
                                                >
                                                    {this.state.openCategoryMenus[editor.id] ? '▼' : '▶'}
                                                </button>
                                            </div>
                                            {this.state.openCategoryMenus[editor.id] && (
                                                <div className={classNames(styles.categoryMenu, {
                                                    [styles.alignLeft]: this.state.align === 'left',
                                                    [styles.alignRight]: this.state.align === 'right'
                                                })}>
                                                    <h4>分类</h4>
                                                    <div className={styles.categoryButtons}>
                                                        {
                                                            [
                                                                { id: 'all', name: settingsTranslations['settings.categories.all'] || '全部插件' },
                                                                { id: 'new', name: settingsTranslations['settings.categories.new'] || '新插件' },
                                                                { id: 'theme', name: settingsTranslations['settings.categories.theme'] || '主题' },
                                                                { id: 'editor', name: settingsTranslations['settings.categories.editor'] || '编辑器' },
                                                                { id: 'debug', name: settingsTranslations['settings.categories.debug'] || '调试' },
                                                                { id: 'utility', name: settingsTranslations['settings.categories.utility'] || '实用工具' },
                                                                { id: 'sprites', name: settingsTranslations['settings.categories.sprites'] || '角色' },
                                                                { id: 'stage', name: settingsTranslations['settings.categories.stage'] || '舞台' },
                                                                { id: 'workflow', name: settingsTranslations['settings.categories.workflow'] || '工作流' },
                                                                { id: 'ui', name: settingsTranslations['settings.categories.ui'] || '界面' },
                                                                { id: 'toolbox', name: settingsTranslations['settings.categories.toolbox'] || '工具箱' }
                                                            ].map(category => (
                                                                <button
                                                                    key={category.id}
                                                                    className={classNames(styles.categoryButton, {
                                                                        [styles.categoryButtonActive]: this.state.editorCategories[editor.id] === category.id
                                                                    })}
                                                                    onClick={() => this.handleCategorySelect(editor.id, category.id)}
                                                                >
                                                                    {category.name}
                                                                </button>
                                                            ))
                                                        }
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    ))
                                }
                            </div>
                        </div>
                    </div>
                    <div className={styles.addons}>
                        {!this.state.loading && (
                            <div className={styles.section}>
                                <div className={styles['custom-plugins-section']}>
                                <div className={styles['custom-plugins-header']}>
                                    <span className={styles['custom-plugins-title']}>
                                        {settingsTranslations.customPlugins}
                                        <a
                                            className={styles['custom-plugins-help-link']}
                                            href="custom-plugins-guide.html"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            aria-label={settingsTranslations.customPluginsHelp}
                                            title={settingsTranslations.customPluginsHelp}
                                        >
                                            <img
                                                className={styles['custom-plugins-help-icon']}
                                                src={helpImage}
                                                alt={settingsTranslations.customPluginsHelp}
                                                draggable={false}
                                            />
                                        </a>
                                    </span>
                                    <span className={styles['custom-plugins-hint']}>
                                        {settingsTranslations.customPluginsHint}
                                    </span>
                                </div>
                                {customAddonState.length === 0 && (
                                    <div className={styles['custom-plugins-empty']}>
                                        {settingsTranslations.customPluginsEmpty}
                                    </div>
                                )}
                                {customAddonState.map(plugin => (
                                    <CustomPluginCard
                                        key={plugin.id}
                                        id={plugin.id}
                                        manifest={plugin.manifest}
                                        settings={plugin.settings}
                                        onToggle={this.handleToggleCustomPlugin}
                                        onDelete={this.handleDeleteCustomPlugin}
                                    />
                                ))}
                                <div className={styles['custom-plugins-actions']}>
                                    <button
                                        className={classNames(styles.button, styles['custom-plugins-import-button'])}
                                        onClick={this.handleOpenImportModal}
                                    >
                                        {settingsTranslations.customPluginsImport}
                                    </button>
                                    <input
                                        ref={el => {
                                            this.fileInputRef = el;
                                        }}
                                        type="file"
                                        accept=".js,.mjs"
                                        hidden
                                        onChange={this.handleImportCustomPluginFile}
                                    />
                                </div>
                            </div>
                                <AddonList
                                    addons={addonState}
                                    search={this.state.search}
                                    selectedTags={this.state.selectedTags}
                                    selectedEditors={this.state.selectedEditors}
                                    editorCategories={this.state.editorCategories}
                                    extended={this.state.extended}
                                    allSettings={this.state}
                                />
                                <div className={styles.footerButtons}>
                                    <button
                                        className={classNames(styles.button, styles.resetAllButton)}
                                        onClick={this.handleResetAll}
                                    >
                                        {settingsTranslations.resetAll}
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
                {this.state.importModal.open && (
                    <div
                        className={styles['import-modal-backdrop']}
                        onMouseDown={e => {
                            if (e.target === e.currentTarget) {
                                this.handleCloseImportModal();
                            }
                        }}
                    >
                        <div
                            className={styles['import-modal']}
                            role="dialog"
                            aria-modal="true"
                        >
                            <div className={styles['import-modal-header']}>
                                <span className={styles['import-modal-title']}>
                                    {settingsTranslations.customPluginsImportModalTitle}
                                </span>
                                <button
                                    className={styles['import-modal-close']}
                                    onClick={this.handleCloseImportModal}
                                    aria-label={settingsTranslations.cancel}
                                    title={settingsTranslations.cancel}
                                >
                                    {'×'}
                                </button>
                            </div>
                            <div className={styles['import-modal-tabs']}>
                                <button
                                    className={styles['import-modal-tab']}
                                    data-active={this.state.importModal.type === 'text'}
                                    onClick={() => this.handleSwitchImportType('text')}
                                >
                                    {settingsTranslations.customPluginsImportPaste}
                                </button>
                                <button
                                    className={styles['import-modal-tab']}
                                    data-active={this.state.importModal.type === 'url'}
                                    onClick={() => this.handleSwitchImportType('url')}
                                >
                                    {settingsTranslations.customPluginsImportUrl}
                                </button>
                                <button
                                    className={styles['import-modal-tab']}
                                    data-active={this.state.importModal.type === 'file'}
                                    onClick={() => this.handleSwitchImportType('file')}
                                >
                                    {settingsTranslations.customPluginsImportFile}
                                </button>
                            </div>
                            <div className={styles['import-modal-body']}>
                                {this.state.importModal.type === 'text' && (
                                    <textarea
                                        className={styles['import-modal-textarea']}
                                        value={this.state.importModal.text}
                                        onChange={this.handleChangeImportText}
                                        placeholder={settingsTranslations.customPluginsPastePrompt}
                                        spellCheck="false"
                                        autoFocus
                                    />
                                )}
                                {this.state.importModal.type === 'url' && (
                                    <input
                                        className={styles['import-modal-url-input']}
                                        type="text"
                                        value={this.state.importModal.url}
                                        onChange={this.handleChangeImportUrl}
                                        placeholder={settingsTranslations.customPluginsUrlPrompt}
                                        onKeyDown={e => {
                                            if (e.key === 'Enter') {
                                                this.handleImportModalSubmit();
                                            }
                                        }}
                                        autoFocus
                                    />
                                )}
                                {this.state.importModal.type === 'file' && (
                                    <div className={styles['import-modal-file-hint']}>
                                        {settingsTranslations.customPluginsImportFilePrompt}
                                    </div>
                                )}
                                <p className={styles['import-modal-trust']}>
                                    {settingsTranslations.customPluginsTrust}
                                </p>
                            </div>
                            <div className={styles['import-modal-buttons']}>
                                <button
                                    className={classNames(styles.button, styles['import-modal-cancel'])}
                                    onClick={this.handleCloseImportModal}
                                >
                                    {settingsTranslations.cancel}
                                </button>
                                <button
                                    className={classNames(styles.button, styles['import-modal-submit'])}
                                    onClick={this.handleImportModalSubmit}
                                    disabled={!this.canSubmitImportModal()}
                                >
                                    {settingsTranslations.customPluginsImport}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        );
    }
}
AddonSettingsComponent.propTypes = {
    onExportSettings: PropTypes.func
};

// 用错误边界包住整个设置页，避免渲染异常导致窗口全白
const AddonSettingsWithBoundary = props => (
    <SettingsErrorBoundary>
        <AddonSettingsComponent {...props} />
    </SettingsErrorBoundary>
);

export default AddonSettingsWithBoundary;
