import bindAll from 'lodash.bindall';
import debounce from 'lodash.debounce';
import defaultsDeep from 'lodash.defaultsdeep';
import makeToolboxXML from '../lib/make-toolbox-xml';
import PropTypes from 'prop-types';
import React from 'react';
import {intlShape, injectIntl, defineMessages} from 'react-intl';
import VMScratchBlocks from '../lib/blocks';
import VM from 'scratch-vm';
import initializeBlockDisableExtension from '../lib/block-disable-extensions';

import log from '../lib/utils/log.js';
import Prompt from './prompt.jsx';
import BlocksComponent from '../components/blocks/blocks.jsx';
import extensionData from '../lib/libraries/extensions/index.jsx';
import CustomProcedures from './custom-procedures.jsx';
import errorBoundaryHOC from '../lib/components/error-boundary-hoc.jsx';
import {BLOCKS_DEFAULT_SCALE, STAGE_DISPLAY_SIZES} from '../lib/constants/layout-constants';
import DropAreaHOC from '../lib/components/drop-area-hoc.jsx';
import DragConstants from '../lib/constants/drag-constants';
import SettingsStore from '../addons/settings-store-singleton';
import {getVanillaPalette, VANILLA_PALETTE_CHANGED} from '../lib/mw-vanilla-palette';
import defineDynamicBlock from '../lib/utils/define-dynamic-block';
import {Theme} from '../lib/themes';
import {injectExtensionBlockTheme, injectExtensionCategoryTheme} from '../lib/themes/blockHelpers';

import {connect} from 'react-redux';
import {updateToolbox} from '../reducers/toolbox';
import {activateColorPicker} from '../reducers/color-picker';
import {
    closeExtensionLibrary,
    openSoundRecorder,
    openConnectionModal,
    openCustomExtensionModal,
    openAssetsModal
} from '../reducers/modals';
import {activateCustomProcedures, deactivateCustomProcedures} from '../reducers/custom-procedures';
import {setConnectionModalExtensionId} from '../reducers/connection-modal';
import {updateMetrics} from '../reducers/workspace-metrics';
import {isTimeTravel2020} from '../reducers/time-travel';

import installSystemClipboardForBlocks from '../lib/mw/system-clipboard.js';
import {AESettings} from '../lib/settings.js';

import {
    activateTab,
    SOUNDS_TAB_INDEX,
    BLOCKS_TAB_INDEX
} from '../reducers/editor-tab';
import AddonHooks from '../addons/hooks.js';
import LoadScratchBlocksHOC from '../lib/components/tw-load-scratch-blocks-hoc.jsx';
import {offsetToPosition} from '../lib/backpack/code-payload.js';
import {gentlyRequestPersistentStorage} from '../lib/utils/storage-request.js';
import RestorePointAPI from '../lib/api/restore-points';
import CollaborationService from '../lib/collaboration-service.js';
import {unlockAchievement} from '../lib/achievements.js';

// TW: Strings we add to scratch-blocks are localized here
const messages = defineMessages({
    hatReminderDefaultComment: {
        defaultMessage: '记得写注释，不然别人和自己以后都看不懂！（可在高级设置-实验性中修改相关设置）',
        description: 'Default text of hat block comment reminders',
        id: 'mw.hatReminder.defaultComment'
    },
    commentClearBtn: {
        defaultMessage: '清空',
        description: 'Button that clears a hat block reminder comment',
        id: 'mw.blocks.clearCommentBtn'
    },
    commentCleared: {
        defaultMessage: '已清空文本，清空前的项目已自动保存在还原点中',
        description: 'Status shown after clearing a reminder comment',
        id: 'mw.blocks.commentCleared'
    },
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
    },
    CATEGORY_FUNCTIONS: {
        defaultMessage: 'Functions',
        description: 'Name of the "functions" (custom blocks / my blocks) category in the block palette.',
        id: 'tw.blocks.CATEGORY_FUNCTIONS'
    }
});

const getProcedureReturnMessage = (intl) => {
    const message = intl.formatMessage(messages.PROCEDURES_RETURN, {
        v: '%1'
    });
    if (typeof message !== 'string' || !/%1/.test(message)) {
        log.warn('PROCEDURES_RETURN translation is missing %1 placeholder; falling back to default.');
        return 'return %1';
    }
    return message;
};

const addFunctionListener = (object, property, callback) => {
    const oldFn = object[property];
    object[property] = function (...args) {
        const result = oldFn.apply(this, args);
        callback.apply(this, result);
        return result;
    };
};

const DroppableBlocks = DropAreaHOC([
    DragConstants.BACKPACK_CODE
])(BlocksComponent);

// Virtualized (deferred) workspace rendering is cheap enough that it pays off
// well below the original 100-block threshold, so load any non-trivial project
// through it. This avoids a one-time full synchronous render of every block,
// which is what causes the visible freeze when opening big projects.
const DEFERRED_WORKSPACE_LOAD_MIN_BLOCKS = 40;

/**
 * Returns true when the workspace is mounted, alive, and not disposed.
 * Every method that touches this.workspace MUST gate on this check to
 * prevent crashes when the workspace has been destroyed asynchronously
 * (tab switch, project load, unmount) before a callback fires.
 */
const workspaceIsAlive = (ctx) => {
    return !ctx.unmounted && ctx.workspace && !ctx.workspace.isDisposed;
};

class Blocks extends React.Component {
    constructor (props) {
        super(props);
        this.ScratchBlocks = VMScratchBlocks(props.vm, false);

        window.ScratchBlocks = this.ScratchBlocks;
        AddonHooks.blockly = this.ScratchBlocks;
        AddonHooks.blocklyCallbacks.forEach(i => i());
        AddonHooks.blocklyCallbacks.length = [];

        installSystemClipboardForBlocks(this.ScratchBlocks, props.vm);

        bindAll(this, [
            'attachVM',
            'detachVM',
            'getToolboxXML',
            'handleCategorySelected',
            'handleConnectionModalStart',
            'handleDrop',
            'handleExtensionsChanged',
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
            'handleEnableProcedureReturns',
            'handleAchievementWorkspaceEvent',
            'handleProjectRunStart',
            'handleProjectRunStop',
            'handleDocumentCopy',
            'handleDocumentPaste',
            'handleVanillaPaletteChanged'
        ]);
        this.ScratchBlocks.prompt = this.handlePromptStart;
        this.ScratchBlocks.statusButtonCallback = this.handleConnectionModalStart;
        this.ScratchBlocks.recordSoundCallback = this.handleOpenSoundRecorder;

        this.handlePaletteResizePointerDown = this.handlePaletteResizePointerDown.bind(this);
        this.handlePaletteResizePointerMove = this.handlePaletteResizePointerMove.bind(this);
        this.handlePaletteResizePointerUp = this.handlePaletteResizePointerUp.bind(this);
        this.setFlyoutWidth = this.setFlyoutWidth.bind(this);

        this.handleAddonSettingChanged = this.handleAddonSettingChanged.bind(this);
        this.applyPaletteResizeEnabledState = this.applyPaletteResizeEnabledState.bind(this);
        this.updateBlockColors = this.updateBlockColors.bind(this);

        this.handlePaletteHoverEnter = this.handlePaletteHoverEnter.bind(this);
        this.handlePaletteHoverLeave = this.handlePaletteHoverLeave.bind(this);
        this.attachPaletteHoverListeners = this.attachPaletteHoverListeners.bind(this);
        this.detachPaletteHoverListeners = this.detachPaletteHoverListeners.bind(this);

        // Hat block comment reminder feature
        this.hatBlockCommentReminderEnabled = localStorage.getItem('mw:hat-block-comment-reminder') !== 'false';
        this.hatReminderCheckInterval = parseInt(localStorage.getItem('mw:hat-reminder-check-interval'), 10) || 500;
        this.hatReminderBlockThreshold = parseInt(localStorage.getItem('mw:hat-reminder-block-threshold'), 10) || 10;
        this.hatReminderCommentText = localStorage.getItem('mw:hat-reminder-comment-text') || (this.props.intl ? this.props.intl.formatMessage(messages.hatReminderDefaultComment) : '记得写注释，不然别人和自己以后都看不懂！（可在高级设置-实验性中修改相关设置）');
        this._hatReminderChecking = false;
        this._checkHatBlockReminders = debounce(this._checkHatBlockRemindersImpl.bind(this), this.hatReminderCheckInterval);
        this._handleHatReminderSettingChanged = this._handleHatReminderSettingChanged.bind(this);
        this._onWorkspaceChangeForReminder = this._onWorkspaceChangeForReminder.bind(this);
        this._handleHatReminderClosed = this._handleHatReminderClosed.bind(this);

        this.state = {
            prompt: null,
            flyoutWidth: null,
            paletteResizeEnabled: !SettingsStore.getAddonEnabled('hide-flyout')
        };

        this.paletteResizeSession = null;
        this.paletteResizeRaf = null;

        this.paletteHoverCount = 0;
        this._paletteHoverEls = null;
        this.onTargetsUpdate = debounce(this.onTargetsUpdate, 100);
        this.onWorkspaceMetricsChange = debounce(this.onWorkspaceMetricsChange, 100);
        this.toolboxUpdateQueue = [];
        this.deferredWorkspaceLoad = null;
        this.toolboxStateUpdateTimeout = null;
        this.workspaceVisibilityRaf = null;
        this.workspaceResizeRaf = null;
        this.blocksResizeObserver = null;
        this.lastBlocksWidth = null;
        this.lastBlocksHeight = null;
        this._toolboxXMLCache = null;
        this.achievementState = {
            hasAddedBlock: false,
            dragCounts: new Map(),
            isProjectRunning: false,
            pastePairs: 0,
            recentCopyAt: 0,
            undoTimes: [],
            commentCreatedAt: new Map(),
            renameCounts: new Map(),
            searchQuery: '',
            searchStartTime: 0,
            editorLoadTime: Date.now(),
            defaultSpriteDeleted: false
        };

    }
    componentDidMount () {
        SettingsStore.addEventListener('setting-changed', this.handleAddonSettingChanged);
        window.addEventListener(VANILLA_PALETTE_CHANGED, this.handleVanillaPaletteChanged);

        this.ScratchBlocks = VMScratchBlocks(this.props.vm, this.props.useCatBlocks);

        // remixwarp: Monkey-patch runtime._pushThread 修复 reporter 弹窗在
        // 拆分/工具箱场景下完全不出现的问题。
        //
        // 根因：scratch-vm 的 _pushThread 一律把 thread.blockContainer
        // 设为 target.blocks，不查 runtime.flyoutBlocks。点 reporter 时
        // (stackClick=true) 又立即 tryCompile（compilerOptions.enabled 默认
        // true），irgen 在 target.blocks 里找不到 reporter → 抛 "Cannot
        // find top block" 循环刷屏，正常 stepThread 执行路径被阻塞，
        // VISUAL_REPORT 事件永远不发 → 弹窗完全不出现。
        //
        // 修复：
        // 1. blockContainer 选择加上 flyoutBlocks 回退
        // 2. stackClick 模式（点击 reporter / 一次性短寿命执行）一律跳过
        //    tryCompile：官方就标注 flyout block "cannot compile"，短寿命
        //    单次执行 compile 收益极小，compile 失败还会阻塞正常执行。
        const runtime = this.props.vm.runtime;
        if (runtime && !runtime._pushThreadPatched) {
            runtime._pushThreadPatched = true;
            const origPushThread = runtime._pushThread.bind(runtime);
            runtime._pushThread = function (id, target, opts) {
                // 先调原始实现（它会 pushStack id 字符串——不查 blockContainer，
                // 所以用错 blockContainer 也不会出事；但 tryCompile 会用错的
                // blockContainer 抛错）。
                const thread = origPushThread(id, target, opts);

                // remixwarp: 正确选择 blockContainer
                // - monitor thread → monitorBlocks
                // - target.blocks 里能找到 → target.blocks
                // - runtime.flyoutBlocks 里能找到 → flyoutBlocks
                //   （reporter 在工具箱/拆分工作区 flyout 里的场景）
                // - 都找不到 → 保持原值
                const isMonitor = Boolean(opts && opts.updateMonitor);
                let wantContainer;
                if (isMonitor) {
                    wantContainer = this.monitorBlocks;
                } else if (target && target.blocks && target.blocks.getBlock(id)) {
                    wantContainer = target.blocks;
                } else if (this.flyoutBlocks && this.flyoutBlocks.getBlock(id)) {
                    wantContainer = this.flyoutBlocks;
                } else {
                    wantContainer = thread.blockContainer; // 保持原值
                }
                if (thread.blockContainer !== wantContainer && wantContainer) {
                    thread.blockContainer = wantContainer;
                }

                // remixwarp: stackClick（一次性点击执行，尤其是工具箱 reporter）
                // 一律不走 compile —— flyout block 官方就标注 "cannot compile"，
                // 短寿命单次执行 compile 收益极小，更关键的是：原始实现里
                // compilerOptions.enabled=true 时立刻 tryCompile，会在
                // target.blocks 里找不到 reporter → 抛 "Cannot find top block"
                // 循环刷屏，compile error 还会被 blockContainer 缓存，
                // sequencer 之后尝试 stepThread 也被阻塞 → VISUAL_REPORT 事件
                // 永远不发 → reporter 弹窗完全不出现。
                if (opts && opts.stackClick) {
                    // 重置 tryCompile 状态让 sequencer 走 stepThread
                    thread.triedToCompile = false;
                    thread.isCompiled = false;
                    thread.generator = null;
                    thread.procedures = {};
                    thread.executableHat = false;
                    thread.blockGlowInFrame = null;
                    // 清掉可能被缓存的 compile error（在错误的 blockContainer
                    // 上 tryCompile 时可能已经缓存了 Cannot find top block）
                    try {
                        thread.blockContainer &&
                            thread.blockContainer.clearCachedCompileResult &&
                            thread.blockContainer.clearCachedCompileResult(id);
                        this.flyoutBlocks &&
                            this.flyoutBlocks.clearCachedCompileResult &&
                            this.flyoutBlocks.clearCachedCompileResult(id);
                    } catch (_) { /* ignore */ }
                }

                return thread;
            };
        }

        // Monkey-patch ScratchBlockComment for hat reminder features
        const ScratchBlockComment = this.ScratchBlocks.ScratchBlockComment;
        const ScratchBubble = this.ScratchBlocks.ScratchBubble;
        // Fix: 下面的 monkey-patch 里 `this` 是 ScratchBlockComment 实例（scratch-blocks
        // 对象），没有 React 的 props。原先在 createEditor_ 内访问 this.props.intl 会抛
        // TypeError，导致右键“添加注释”时气泡 DOM 创建失败（注释对象已建但气泡不显示）。
        // 这里在 React 组件作用域捕获 intl，供闭包使用。
        const hatCommentIntl = this.props.intl;
        if (ScratchBlockComment && !ScratchBlockComment.prototype._hatReminderPatched) {
            ScratchBlockComment.prototype._hatReminderPatched = true;

            // Capture VM reference and project title for creating restore points
            // before the "清空" (clear) button action.
            const blocksVm = this.props.vm;
            const projectTitle = this.props.projectTitle;

            const originalCreateEditor = ScratchBlockComment.prototype.createEditor_;
            if (typeof originalCreateEditor === 'function') {
                ScratchBlockComment.prototype.createEditor_ = function () {
                    const result = originalCreateEditor.call(this);
                    // After original createEditor_ runs, this.textarea_ is already
                    // a child of the XHTML <body> inside the SVG <foreignObject>.
                    // Using textarea_.parentElement avoids SVG namespace issues that
                    // cause foreignObject_.querySelector('body') /
                    // foreignObject_.querySelector('.scratchCommentBody') to return null.
                    const body = this.textarea_ && this.textarea_.parentElement;
                    if (body && !body.querySelector('button.sc-clear-btn')) {
                        const HTML_NS = 'http://www.w3.org/1999/xhtml';
                        const buttonDiv = document.createElementNS(HTML_NS, 'div');
                        buttonDiv.className = 'hat-reminder-clear-btn-wrapper';
                        buttonDiv.style.cssText = 'margin: 4px 12px 8px; text-align: right;';
                        const clearBtn = document.createElementNS(HTML_NS, 'button');
                        clearBtn.className = 'sc-clear-btn';
                        clearBtn.textContent = hatCommentIntl ? hatCommentIntl.formatMessage(messages.commentClearBtn) : 'Clear';
                        clearBtn.style.cssText = 'padding: 2px 10px; font-size: 12px; cursor: pointer; border: none; background: #ff8c1a; color: white; border-radius: 4px;';
                        const statusSpan = document.createElementNS(HTML_NS, 'span');
                        statusSpan.className = 'sc-clear-status';
                        statusSpan.style.cssText = 'display: none; font-size: 11px; color: #888; margin-right: 8px; white-space: nowrap;';
                        this.clearStatusSpan_ = statusSpan;

                        clearBtn.addEventListener('click', async e => {
                            e.stopPropagation();
                            e.preventDefault();
                            if (this.text_ && this.text_.length > 0) {
                                // Create an immediate restore point BEFORE clearing
                                // the comment, so the user can recover if needed.
                                try {
                                    await RestorePointAPI.createRestorePoint(
                                        blocksVm,
                                        projectTitle || '',
                                        RestorePointAPI.TYPE_AUTOMATIC
                                    );
                                } catch (err) {
                                    // Silently ignore restore point creation errors
                                    // so the clear action still proceeds.
                                }
                                // setText fires a CommentChange event, which creates
                                // an undo checkpoint in the workspace undo stack and
                                // triggers PROJECT_CHANGED for restore point creation.
                                this.setText('');

                                // Show status notification in the bottom-right area
                                // (same area used for real-time collaboration info)
                                if (this.clearStatusSpan_) {
                                    this.clearStatusSpan_.textContent = hatCommentIntl ? hatCommentIntl.formatMessage(messages.commentCleared) : 'Cleared';
                                    this.clearStatusSpan_.style.display = 'inline';
                                    if (this._clearStatusTimer) {
                                        clearTimeout(this._clearStatusTimer);
                                    }
                                    this._clearStatusTimer = setTimeout(() => {
                                        if (this.clearStatusSpan_) {
                                            this.clearStatusSpan_.style.display = 'none';
                                        }
                                    }, 5000);
                                }
                            }
                        });
                        buttonDiv.appendChild(statusSpan);
                        buttonDiv.appendChild(clearBtn);
                        body.appendChild(buttonDiv);
                        this.clearButtonDiv_ = buttonDiv;
                    }
                    return result;
                };
            }

            const originalResizeBubble = ScratchBlockComment.prototype.resizeBubble_;
            if (typeof originalResizeBubble === 'function' && ScratchBubble) {
                ScratchBlockComment.prototype.resizeBubble_ = function () {
                    originalResizeBubble.call(this);
                    if (this.clearButtonDiv_ && this.bubble_) {
                        const size = this.bubble_.getBubbleSize();
                        const doubleBorderWidth = 2 * ScratchBubble.BORDER_WIDTH;
                        const textOffset = ScratchBlockComment.TEXTAREA_OFFSET * 2;
                        const buttonHeight = 30;
                        this.textarea_.style.height = (size.height - doubleBorderWidth -
                            ScratchBubble.TOP_BAR_HEIGHT - textOffset - buttonHeight) + 'px';
                    }
                };
            }

            const originalDispose = ScratchBlockComment.prototype.dispose;
            if (typeof originalDispose === 'function') {
                ScratchBlockComment.prototype.dispose = function () {
                    if (this.isHatReminder_ && this.block_) {
                        window.dispatchEvent(new CustomEvent('hatreminder:closed', {
                            detail: {blockId: this.block_.id}
                        }));
                    }
                    originalDispose.call(this);
                };
            }
        }

        // Listen for hat reminder close events
        window.addEventListener('hatreminder:closed', this._handleHatReminderClosed);

        this.ScratchBlocks.prompt = this.handlePromptStart;
        this.ScratchBlocks.statusButtonCallback = this.handleConnectionModalStart;
        this.ScratchBlocks.recordSoundCallback = this.handleOpenSoundRecorder;

        installSystemClipboardForBlocks(this.ScratchBlocks, this.props.vm);

        this.ScratchBlocks.FieldColourSlider.activateEyedropper_ = this.props.onActivateColorPicker;
        this.ScratchBlocks.Procedures.externalProcedureDefCallback = this.props.onActivateCustomProcedures;
        this.ScratchBlocks.ScratchMsgs.setLocale(this.props.locale);

        const Msg = this.ScratchBlocks.Msg;
        Msg.PROCEDURES_RETURN = getProcedureReturnMessage(this.props.intl);
        Msg.PROCEDURES_TO_REPORTER = this.props.intl.formatMessage(messages.PROCEDURES_TO_REPORTER);
        Msg.PROCEDURES_TO_STATEMENT = this.props.intl.formatMessage(messages.PROCEDURES_TO_STATEMENT);
        Msg.PROCEDURES_DOCS = this.props.intl.formatMessage(messages.PROCEDURES_DOCS);
        Msg.CATEGORY_FUNCTIONS = this.props.intl.formatMessage(messages.CATEGORY_FUNCTIONS);

        const workspaceConfig = defaultsDeep({},
            this.props.options,
            {
                rtl: this.props.isRtl,
                toolbox: this.props.toolboxXML,
                colours: this.props.theme.getBlockColors(),
                grid: {
                    colour: this.props.theme.getBlockColors().gridColor
                },
                maxInstances: {
                    test: 10
                },
                oneBasedIndex: true,
                comments: true,
                sounds: SettingsStore.getAddonEnabled('editor-sounds'),
                // RW: 幽灵积木代码补全配置（开关默认开启，读自高级设置）
                ghostCompletion: {
                    enabled: AESettings.get('EnableGhostCompletion') !== false
                }
            },
            Blocks.defaultOptions
        );
        
        const startTime = performance.now();
        try {
            this.workspace = this.ScratchBlocks.inject(this.blocks, workspaceConfig);
            // RW: 初始化幽灵积木补全系统（Blockly.GhostCompletion 由 scratch-blocks 提供）
            try {
                if (this.ScratchBlocks.GhostCompletion && this.ScratchBlocks.GhostCompletion.install) {
                    this.ScratchBlocks.GhostCompletion.install();
                }
            } catch (gcErr) { /* 补全系统不可用时静默降级 */ }
        } catch (injectError) {
            // ScratchBlocks.inject() can fail if the DOM container is in an
            // unexpected state (e.g. resized to 0x0 while the tab was hidden,
            // or a race with the CSS transition that hides the blocks area).
            // Log the error so it is debuggable, but don't crash the entire
            // editor; the blocks area will be re-mounted when the user
            // re-selects the blocks tab.
            console.error('[Blocks] Failed to inject ScratchBlocks workspace:', injectError);
            if (injectError && injectError.stack) console.error(injectError.stack);
            this.workspace = null;
            return;
        }
        const injectTime = performance.now() - startTime;
        if (process.env.DEBUG) console.log(`🧩 Blocks workspace injected in ${injectTime.toFixed(2)}ms`);
        AddonHooks.blocklyWorkspace = this.workspace;

        // Register buttons under new callback keys for creating variables,
        // lists, and procedures from extensions.

        let toolboxWorkspace;
        try {
            toolboxWorkspace = this.workspace.getFlyout().getWorkspace();
        } catch (e) {
            // Flyout may not be available yet; callbacks will be registered
            // on the next workspace update.
            console.warn('[Blocks] Could not get flyout workspace for button callbacks:', e);
        }

        try {
            const initialFlyoutWidth = this.workspace.getFlyout().getWidth();
            if (typeof initialFlyoutWidth === 'number' && Number.isFinite(initialFlyoutWidth)) {
                if (this.state.paletteResizeEnabled) {
                    this.setFlyoutWidth(initialFlyoutWidth);
                }
            }
        } catch (e) {
            // Ignore; resizing will be unavailable if flyout/toolbox APIs differ.
        }

        const varListButtonCallback = type =>
            (() => this.ScratchBlocks.Variables.createVariable(this.workspace, null, type));
        const procButtonCallback = () => {
            this.ScratchBlocks.Procedures.createProcedureDefCallback_(this.workspace);
        };

        if (toolboxWorkspace) {
            toolboxWorkspace.registerButtonCallback('MAKE_A_VARIABLE', varListButtonCallback(''));
            toolboxWorkspace.registerButtonCallback('MAKE_A_LIST', varListButtonCallback('list'));
            toolboxWorkspace.registerButtonCallback('MAKE_A_PROCEDURE', procButtonCallback);
            toolboxWorkspace.registerButtonCallback('EXTENSION_CALLBACK', block => {
                this.props.vm.handleExtensionButtonPress(block.callbackData_);
            });
            toolboxWorkspace.registerButtonCallback('OPEN_ASSETS_MODAL', () => {
                this.props.onOpenAssetsModal();
            });
            toolboxWorkspace.registerButtonCallback('OPEN_EXTENSION_DOCS', block => {
                const docsURI = block.callbackData_;
                const url = new URL(docsURI);
                if (url.protocol === 'http:' || url.protocol === 'https:') {
                    window.open(docsURI, '_blank');
                }
            });
        }

        // Store the xml of the toolbox that is actually rendered.
        // This is used in componentDidUpdate instead of prevProps, because
        // the xml can change while e.g. on the costumes tab.
        this._renderedToolboxXML = this.props.toolboxXML;

        // we actually never want the workspace to enable "refresh toolbox" - this basically re-renders the
        // entire toolbox every time we reset the workspace.  We call updateToolbox as a part of
        // componentDidUpdate so the toolbox will still correctly be updated
        this.setToolboxRefreshEnabled = this.workspace.setToolboxRefreshEnabled.bind(this.workspace);
        this.workspace.setToolboxRefreshEnabled = () => {
            if (this.setToolboxRefreshEnabled) {
                this.setToolboxRefreshEnabled(false);
            }
        };

        // @todo change this when blockly supports UI events
        addFunctionListener(this.workspace, 'translate', this.onWorkspaceMetricsChange);
        addFunctionListener(this.workspace, 'zoom', this.onWorkspaceMetricsChange);

        this.props.vm.setCompilerOptions({
            warpTimer: true
        });

        this.attachVM();
        // Only update blocks/vm locale when visible to avoid sizing issues
        // If locale changes while not visible it will get handled in didUpdate
        if (this.props.isVisible) {
            this.setLocale();
        }

        // Attach collaboration service to workspace if connected
        const collaborationService = CollaborationService.getInstance();
        if (collaborationService.isConnected) {
            collaborationService.attachToWorkspace(this.workspace);
        }

        // tw: Handle when extensions are added when Blocks isn't mounted
        for (const category of this.props.vm.runtime._blockInfo) {
            this.handleExtensionAdded(category);
        }

        // Hat block comment reminder: listen for setting changes
        window.addEventListener('mw-settings-changed', this._handleHatReminderSettingChanged);

        // Hat block comment reminder: listen for workspace changes
        this.workspace.addChangeListener(this._onWorkspaceChangeForReminder);
        this.workspace.addChangeListener(this.handleAchievementWorkspaceEvent);
        this.props.vm.addListener('PROJECT_RUN_START', this.handleProjectRunStart);
        this.props.vm.addListener('PROJECT_RUN_STOP', this.handleProjectRunStop);
        document.addEventListener('copy', this.handleDocumentCopy);
        document.addEventListener('paste', this.handleDocumentPaste);
        this.noBlockAddedTimer = setTimeout(() => {
            if (!this.achievementState.hasAddedBlock) {
                unlockAchievement('buddhist-developer');
            }
        }, 10 * 60 * 1000);

        // instant-default-delete: 编辑器加载后 3 秒内删除默认角色
        this.instantDefaultDeleteTimer = setTimeout(() => {
            this.achievementState.editorLoadTime = null; // 过期
        }, 3000);

        if (typeof this.props.vm.postUndo === 'function') {
            this.originalPostUndo = this.props.vm.postUndo;
            this.props.vm.postUndo = (...args) => {
                const now = Date.now();
                this.achievementState.undoTimes = this.achievementState.undoTimes
                    .filter(time => now - time <= 3000);
                this.achievementState.undoTimes.push(now);
                if (this.achievementState.undoTimes.length >= 3) {
                    unlockAchievement('use-draft');
                }
                return this.originalPostUndo.apply(this.props.vm, args);
            };
        }

        // Run initial check
        if (this.hatBlockCommentReminderEnabled) {
            this._checkHatBlockReminders();
        }

        // Initialize Copy JS Code context menu for blocks
        initializeBlockDisableExtension(this.props.vm);

        gentlyRequestPersistentStorage();

        setTimeout(() => {
            if (!workspaceIsAlive(this)) return;
            if (this.ScratchBlocks.Field && this.ScratchBlocks.Field.prewarmFontCache) {
                this.ScratchBlocks.Field.prewarmFontCache();
            }
        }, 0);

        // Keep Blockly's layout in sync with the actual container size. Window
        // resize events miss many real changes (CSS transitions, flex layout
        // shifts from stage resizing, tab switches, addons resizing the pane),
        // any of which can leave the blocks area misaligned or clipped.
        this.setupBlocksResizeObserver();

        // 拆分模式：若本工作区锁定到一个角色/背景，但当前显示的目标还不是它
        // （例如锁定目标不是全局编辑目标，尚未加载过），则加载其自身积木 XML，
        // 保证两列分别显示各自角色，互不影响。
        if (this.props.workspaceTargetId && this.props.isVisible && this.workspace) {
            if (this._loadedTargetId !== this.props.workspaceTargetId) {
                this.loadLockedTargetWorkspace();
            }
        }

        // Defer attaching hover listeners until ScratchBlocks has finished injecting its DOM.
        setTimeout(() => {
            if (!this.unmounted) this.attachPaletteHoverListeners();
        }, 0);
    }
    shouldComponentUpdate (nextProps, nextState) {
        return (
            this.state.prompt !== nextState.prompt ||
            this.state.flyoutWidth !== nextState.flyoutWidth ||
            this.state.paletteResizeEnabled !== nextState.paletteResizeEnabled ||
            this.props.isVisible !== nextProps.isVisible ||
            this._renderedToolboxXML !== nextProps.toolboxXML ||
            this.props.extensionLibraryVisible !== nextProps.extensionLibraryVisible ||
            this.props.customProceduresVisible !== nextProps.customProceduresVisible ||
            this.props.locale !== nextProps.locale ||
            this.props.anyModalVisible !== nextProps.anyModalVisible ||
            this.props.stageSize !== nextProps.stageSize ||
            this.props.customStageSize !== nextProps.customStageSize ||
            this.props.theme !== nextProps.theme
        );
    }
    componentDidUpdate (prevProps) {
        // If workspace injection failed in componentDidMount, there is nothing
        // to update. The component will re-mount on the next tab switch.
        if (!this.workspace) return;

        // 拆分模式：若本工作区锁定到一个角色/背景，但当前显示的目标还不是它
        // （例如锁定目标不是全局编辑目标，尚未加载过），则加载其自身积木 XML，
        // 保证两列分别显示各自角色，互不影响。
        if (this.props.workspaceTargetId && this.props.isVisible && this.workspace) {
            if (this._loadedTargetId !== this.props.workspaceTargetId) {
                this.loadLockedTargetWorkspace();
            }
        }

        // Update block colors when theme changes (check properties, not just reference)
        const prevTheme = prevProps.theme;
        const currentTheme = this.props.theme;
        const themeChanged = !prevTheme ||
            !currentTheme ||
            prevTheme.id !== currentTheme.id ||
            prevTheme.accent !== currentTheme.accent ||
            prevTheme.gui !== currentTheme.gui ||
            prevTheme.blocks !== currentTheme.blocks ||
            prevTheme.menuBarAlign !== currentTheme.menuBarAlign ||
            prevTheme.iconPack !== currentTheme.iconPack ||
            prevTheme.name !== currentTheme.name;

        if (themeChanged) {
            this.updateBlockColors(currentTheme);
        }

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

        // 拆分模式：若本工作区锁定到一个角色/背景，但当前显示的目标还不是它
        // （例如锁定目标不是全局编辑目标，尚未加载过），则加载其自身积木 XML，
        // 保证两列分别显示各自角色，互不影响。
        if (this.props.workspaceTargetId && this.props.isVisible && this.workspace) {
            if (this._loadedTargetId !== this.props.workspaceTargetId) {
                this.loadLockedTargetWorkspace();
            }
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
            // Set workspace visibility with performance optimization
            if (this.workspace) {
                this.workspace.setVisible(true);

                // Check for pending procedure returns request
                if (this.props.vm && this.props.vm._pendingProcedureReturns) {
                    if (process.env.DEBUG) {
                        console.log('Blocks: Detected pending procedure returns request, enabling...');
                    }
                    this.props.vm._pendingProcedureReturns = false;

                    // Enable procedure returns after workspace is ready
                    setTimeout(() => {
                        if (!workspaceIsAlive(this)) return;
                        this.handleEnableProcedureReturns();

                        // Also handle pending category selection
                        if (this.props.vm._pendingCategorySelection) {
                            const categoryId = this.props.vm._pendingCategorySelection;
                            this.props.vm._pendingCategorySelection = null;
                            if (process.env.DEBUG) console.log('Blocks: Selecting pending category:', categoryId);
                            this.handleCategorySelected(categoryId);
                        }
                    }, 100);
                }
                
            }
            const localeChanged = prevProps.locale !== this.props.locale ||
                this.props.locale !== this.props.vm.getLocale();
            if (localeChanged) {
                // call setLocale if the locale has changed, or changed while the blocks were hidden.
                // vm.getLocale() will be out of sync if locale was changed while not visible
                this.setLocale();
            }

            // Visibility changes used to resize Blockly up to three times. Refresh
            // and lay it out once, immediately before the next paint.
            window.cancelAnimationFrame(this.workspaceVisibilityRaf);
            this.workspaceVisibilityRaf = window.requestAnimationFrame(() => {
                this.workspaceVisibilityRaf = null;
                if (workspaceIsAlive(this)) {
                    if (!localeChanged) {
                        this.workspace.refreshToolboxSelection_();
                    }
                    this.resizeBlocksWorkspace();
                }
            });
        } else {
            window.cancelAnimationFrame(this.workspaceVisibilityRaf);
            this.workspaceVisibilityRaf = null;
            this.workspace.setVisible(false);
        }
    }
    componentWillUnmount () {
        SettingsStore.removeEventListener('setting-changed', this.handleAddonSettingChanged);
        window.removeEventListener(VANILLA_PALETTE_CHANGED, this.handleVanillaPaletteChanged);
        this.detachPaletteHoverListeners();
        this.detachVM();
        this.unmounted = true;
        this.cancelDeferredWorkspaceLoad();

        // Remove hat block reminder listeners
        window.removeEventListener('mw-settings-changed', this._handleHatReminderSettingChanged);
        window.removeEventListener('hatreminder:closed', this._handleHatReminderClosed);
        if (this.workspace && this._onWorkspaceChangeForReminder) {
            this.workspace.removeChangeListener(this._onWorkspaceChangeForReminder);
        }
        if (this.workspace) {
            this.workspace.removeChangeListener(this.handleAchievementWorkspaceEvent);
        }
        this.props.vm.removeListener('PROJECT_RUN_START', this.handleProjectRunStart);
        this.props.vm.removeListener('PROJECT_RUN_STOP', this.handleProjectRunStop);
        document.removeEventListener('copy', this.handleDocumentCopy);
        document.removeEventListener('paste', this.handleDocumentPaste);
        if (this.noBlockAddedTimer) clearTimeout(this.noBlockAddedTimer);
        if (this.originalPostUndo && this.props.vm.postUndo) {
            this.props.vm.postUndo = this.originalPostUndo;
        }
        if (this._checkHatBlockReminders && this._checkHatBlockReminders.cancel) {
            this._checkHatBlockReminders.cancel();
        }

        // Guard: workspace may not have been created if componentDidMount
        // threw before ScratchBlocks.inject() completed.
        if (this.workspace) {
            this.workspace.dispose();
        }
        clearTimeout(this.toolboxUpdateTimeout);
        clearTimeout(this.toolboxStateUpdateTimeout);
        window.cancelAnimationFrame(this.workspaceVisibilityRaf);
        if (this.workspaceResizeRaf) {
            window.cancelAnimationFrame(this.workspaceResizeRaf);
            this.workspaceResizeRaf = null;
        }
        if (this.blocksResizeObserver) {
            this.blocksResizeObserver.disconnect();
            this.blocksResizeObserver = null;
        }

        // Cancel any pending debounced calls
        this.onTargetsUpdate.cancel();
        this.onWorkspaceMetricsChange.cancel();

        // Clear the flyout blocks so that they can be recreated on mount.
        this.props.vm.clearFlyoutBlocks();

        // Detach collaboration service from workspace
        const collaborationService = CollaborationService.getInstance();
        collaborationService.detachFromWorkspace();

        AddonHooks.blocklyWorkspace = null;
    }

    attachPaletteHoverListeners () {
        if (!this.blocks) return;
        if (!this.workspace || !this.workspace.getFlyout) return;

        // toolbox div and flyout svg are siblings inside the injection container.
        const toolboxDiv = this.blocks.querySelector('.blocklyToolboxDiv');
        const flyoutSvgGroup = this.blocks.querySelector('.blocklyFlyout');
        const els = [toolboxDiv, flyoutSvgGroup].filter(Boolean);
        if (els.length === 0) return;

        // Avoid double-binding.
        if (this._paletteHoverEls) return;

        for (const el of els) {
            el.addEventListener('mouseenter', this.handlePaletteHoverEnter);
            el.addEventListener('mouseleave', this.handlePaletteHoverLeave);
        }
        this._paletteHoverEls = els;

        try {
            const flyout = this.workspace && this.workspace.getFlyout && this.workspace.getFlyout();
            if (flyout && typeof flyout.twSetClippingEnabled === 'function') {
                flyout.twSetClippingEnabled(true);
            }
        } catch (e) {
            // ignore
        }
    }

    detachPaletteHoverListeners () {
        if (!this._paletteHoverEls) return;
        for (const el of this._paletteHoverEls) {
            el.removeEventListener('mouseenter', this.handlePaletteHoverEnter);
            el.removeEventListener('mouseleave', this.handlePaletteHoverLeave);
        }
        this._paletteHoverEls = null;
        this.paletteHoverCount = 0;
        // Default to no clipping when not hovered.
        try {
            const flyout = this.workspace && this.workspace.getFlyout && this.workspace.getFlyout();
            if (flyout && typeof flyout.twSetClippingEnabled === 'function') {
                flyout.twSetClippingEnabled(true);
            }
        } catch (e) {
            // ignore
        }
    }

    handlePaletteHoverEnter () {
        this.paletteHoverCount += 1;
        try {
            const flyout = this.workspace && this.workspace.getFlyout && this.workspace.getFlyout();
            if (flyout && typeof flyout.twSetClippingEnabled === 'function') {
                flyout.twSetClippingEnabled(false);
            }
        } catch (e) {
            // ignore
        }
    }

    handlePaletteHoverLeave () {
        this.paletteHoverCount = Math.max(0, this.paletteHoverCount - 1);
        if (this.paletteHoverCount !== 0) return;
        try {
            const flyout = this.workspace && this.workspace.getFlyout && this.workspace.getFlyout();
            if (flyout && typeof flyout.twSetClippingEnabled === 'function') {
                flyout.twSetClippingEnabled(true);
            }
        } catch (e) {
            // ignore
        }
    }

    setFlyoutWidth (flyoutWidth) {
        if (!this.workspace || !this.workspace.getFlyout || !this.workspace.getToolbox) return;
        if (!this.state.paletteResizeEnabled) return;
        if (!(typeof flyoutWidth === 'number' && Number.isFinite(flyoutWidth))) return;

        const flyout = this.workspace.getFlyout();
        const toolbox = this.workspace.getToolbox && this.workspace.getToolbox();
        if (!flyout || !toolbox) return;

        if (typeof flyout.setWidth === 'function') {
            flyout.setWidth(flyoutWidth);
        }
        if (typeof toolbox.setFlyoutWidth === 'function') {
            toolbox.setFlyoutWidth(flyoutWidth);
        }

        if (this.blocks && this.blocks.style && typeof this.blocks.style.setProperty === 'function') {
            this.blocks.style.setProperty('--blocks-palette-width', `${60 + flyoutWidth}px`);
        }

        if (this.state.flyoutWidth !== flyoutWidth) {
            this.setState({flyoutWidth});
        }
        // Recompute Blockly layout.
        this.workspace.resize();
    }

    handlePaletteResizePointerDown (e) {
        if (!this.workspace || !this.workspace.getFlyout || !this.workspace.getToolbox) return;
        if (!this.state.paletteResizeEnabled) return;
        if (typeof e.button !== 'undefined' && e.button !== 0) return;
        e.preventDefault();

        // Capture the pointer so we keep receiving move events even if the cursor
        // leaves the handle.
        if (e.currentTarget &&
            typeof e.currentTarget.setPointerCapture === 'function' &&
            typeof e.pointerId === 'number') {
            try {
                e.currentTarget.setPointerCapture(e.pointerId);
            } catch (err) {
                // Ignore; capture is best-effort.
            }
        }

        const container = this.blocks;
        if (!container || !container.getBoundingClientRect) return;

        const flyout = this.workspace.getFlyout();
        const toolbox = this.workspace.getToolbox && this.workspace.getToolbox();
        if (!flyout || !toolbox) return;

        const startFlyoutWidth = flyout.getWidth();
        const rect = container.getBoundingClientRect();

        // In ScratchBlocks this.toolboxPosition exists on the workspace.
        const TOOLBOX_AT_RIGHT = this.ScratchBlocks && this.ScratchBlocks.TOOLBOX_AT_RIGHT;
        const toolboxAtRight = TOOLBOX_AT_RIGHT ? (this.workspace.options.toolboxPosition === TOOLBOX_AT_RIGHT) : false;

        this.paletteResizeSession = {
            startClientX: e.clientX,
            startFlyoutWidth,
            containerLeft: rect.left,
            containerRight: rect.right,
            containerWidth: rect.width,
            toolboxAtRight
        };

        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        const isPointerEvent = typeof e.type === 'string' && e.type.startsWith('pointer');
        if (isPointerEvent) {
            window.addEventListener('pointermove', this.handlePaletteResizePointerMove);
            window.addEventListener('pointerup', this.handlePaletteResizePointerUp);
            window.addEventListener('pointercancel', this.handlePaletteResizePointerUp);
        } else {
            window.addEventListener('mousemove', this.handlePaletteResizePointerMove);
            window.addEventListener('mouseup', this.handlePaletteResizePointerUp);
        }
    }

    handlePaletteResizePointerMove (e) {
        if (!this.paletteResizeSession) return;
        if (!this.state.paletteResizeEnabled) return;
        const {
            startFlyoutWidth,
            containerLeft,
            containerRight,
            containerWidth,
            toolboxAtRight
        } = this.paletteResizeSession;

        const CATEGORY_MENU_WIDTH = 60;
        const MIN_WORKSPACE_WIDTH = 200;
        const MIN_FLYOUT_WIDTH = 160;
        const maxFlyoutWidth = Math.max(
            MIN_FLYOUT_WIDTH,
            Math.floor(containerWidth - CATEGORY_MENU_WIDTH - MIN_WORKSPACE_WIDTH)
        );

        let nextPaletteWidth;
        if (toolboxAtRight) {
            nextPaletteWidth = Math.round(containerRight - e.clientX);
        } else {
            nextPaletteWidth = Math.round(e.clientX - containerLeft);
        }

        let nextFlyoutWidth = nextPaletteWidth - CATEGORY_MENU_WIDTH;
        nextFlyoutWidth = Math.max(
            MIN_FLYOUT_WIDTH,
            Math.min(maxFlyoutWidth, nextFlyoutWidth)
        );

        // Avoid excessive reflows.
        if (this.paletteResizeRaf) return;
        this.paletteResizeRaf = window.requestAnimationFrame(() => {
            this.paletteResizeRaf = null;
            // If something changed mid-drag (e.g. window resized), fall back to incremental changes.
            if (!Number.isFinite(nextFlyoutWidth)) return;
            if (Math.round(nextFlyoutWidth) !== Math.round(startFlyoutWidth)) {
                this.setFlyoutWidth(nextFlyoutWidth);
            }
        });
    }

    handlePaletteResizePointerUp () {
        this.paletteResizeSession = null;
        if (this.paletteResizeRaf) {
            window.cancelAnimationFrame(this.paletteResizeRaf);
            this.paletteResizeRaf = null;
        }
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('pointermove', this.handlePaletteResizePointerMove);
        window.removeEventListener('pointerup', this.handlePaletteResizePointerUp);
        window.removeEventListener('pointercancel', this.handlePaletteResizePointerUp);
        window.removeEventListener('mousemove', this.handlePaletteResizePointerMove);
        window.removeEventListener('mouseup', this.handlePaletteResizePointerUp);
    }

    handleVanillaPaletteChanged () {
        const toolboxXML = this.getToolboxXML();
        if (toolboxXML) {
            this.props.updateToolboxState(toolboxXML);
        }
    }

    handleAddonSettingChanged (e) {
        const detail = e && e.detail;
        if (!detail) return;
        if (detail.addonId !== 'hide-flyout') return;
        if (detail.settingId !== 'enabled') return;

        const nextPaletteResizeEnabled = !SettingsStore.getAddonEnabled('hide-flyout');
        if (this.state.paletteResizeEnabled === nextPaletteResizeEnabled) return;

        this.setState({
            paletteResizeEnabled: nextPaletteResizeEnabled
        }, () => {
            this.applyPaletteResizeEnabledState(nextPaletteResizeEnabled);
        });
    }

    applyPaletteResizeEnabledState (paletteResizeEnabled) {
        if (!this.workspace || !this.workspace.getFlyout || !this.workspace.getToolbox) return;

        // Stop any active drag session immediately.
        this.handlePaletteResizePointerUp();

        const flyout = this.workspace.getFlyout();
        const toolbox = this.workspace.getToolbox && this.workspace.getToolbox();
        if (!flyout || !toolbox) return;

        const CATEGORY_MENU_WIDTH = 60;

        if (paletteResizeEnabled) {
            // Re-sync the current (default) flyout width into our override system.
            const currentWidth = flyout.getWidth();
            if (typeof currentWidth === 'number' && Number.isFinite(currentWidth)) {
                this.setFlyoutWidth(currentWidth);
            }
        } else {
            // Clear width overrides so the auto-hiding palette addon can control layout.
            if (typeof flyout.setWidth === 'function') {
                flyout.setWidth(null);
            }

            const flyoutWidth = flyout.getWidth();
            if (typeof flyoutWidth === 'number' && Number.isFinite(flyoutWidth)) {
                toolbox.width = CATEGORY_MENU_WIDTH + flyoutWidth;
            }

            if (this.blocks && this.blocks.style) {
                this.blocks.style.removeProperty('--blocks-palette-width');
            }

            if (this.state.flyoutWidth !== null) {
                this.setState({flyoutWidth: null});
            }

            this.workspace.resize();
        }
    }
    requestToolboxUpdate () {
        clearTimeout(this.toolboxUpdateTimeout);
        this.toolboxUpdateTimeout = setTimeout(() => {
            if (!workspaceIsAlive(this)) return;
            this.updateToolbox();
        }, 0);
    }
    setLocale () {
        this.ScratchBlocks.ScratchMsgs.setLocale(this.props.locale);
        this.ScratchBlocks.Msg.PROCEDURES_RETURN = getProcedureReturnMessage(this.props.intl);
        this.ScratchBlocks.Msg.CATEGORY_FUNCTIONS = this.props.intl.formatMessage(messages.CATEGORY_FUNCTIONS);
        this.props.vm.setLocale(this.props.locale, this.props.messages)
            .then(() => {
                // The workspace may have been disposed or destroyed while the
                // locale was being applied asynchronously (tab switch, project
                // load, or component unmount). Guard against stale callbacks.
                if (!workspaceIsAlive(this)) return;
                try {
                    this.workspace.getFlyout().setRecyclingEnabled(false);
                    this.props.vm.refreshWorkspace();
                    this.requestToolboxUpdate();
                    // The initial toolbox in the redux store is generated before
                    // scratch-blocks finishes loading, so block text (operators,
                    // strings, etc.) falls back to English. Rebuild it now that
                    // the translated block messages are available.
                    this.requestToolboxStateUpdate();
                    this.withToolboxUpdates(() => {
                        this.workspace.getFlyout().setRecyclingEnabled(true);
                    });
                } catch (e) {
                    // The workspace may have been disposed while the locale was
                    // being applied. Don't let a stray error crash the editor.
                    log.error(e);
                }
            });
    }

    updateBlockColors (theme) {
        if (!this.workspace || !this.ScratchBlocks) return;

        const newColors = theme.getBlockColors();

        try {
            // Try to override the ScratchBlocks color definitions
            if (this.ScratchBlocks.Colours && this.ScratchBlocks.Colours.overrideColours) {
                this.ScratchBlocks.Colours.overrideColours(newColors);
            }

            // Update flyout background constant (Blockly sets this, not CSS)
            const flyout = this.workspace.getFlyout && this.workspace.getFlyout();
            if (flyout && newColors.flyout && typeof flyout.setBackgroundColour_ === 'function') {
                flyout.setBackgroundColour_(newColors.flyout);
            }

            // Force update of all cached color lookups
            if (this.ScratchBlocks.workspace && this.ScratchBlocks.workspace.Workspace) {
                // Force Blockly to recalculate theme colors
                if (this.workspace.getAllBlocks) {
                    const blocks = this.workspace.getAllBlocks();
                    blocks.forEach(block => {
                        if (block.updateColour) {
                            block.updateColour();
                        }
                    });
                }
            }

            // Update workspace-specific colors directly if available
            const workspace = this.workspace;
            if (workspace) {
                // Update workspace background
                const blocksSvg = this.blocks && this.blocks.querySelector('svg.blocklySvg');
                if (blocksSvg && newColors.workspace) {
                    blocksSvg.style.backgroundColor = newColors.workspace;
                }

                // Update blocklyMainBackground fill color
                const blocklyMainBackground = this.blocks && this.blocks.querySelector('.blocklyMainBackground');
                if (blocklyMainBackground && newColors.workspace) {
                    blocklyMainBackground.setAttribute('fill', newColors.workspace);
                }

                // Update grid color if available
                if (newColors.gridColor && workspace.grid_ && workspace.grid_.pattern) {
                    workspace.grid_.pattern.setAttribute('fill', newColors.gridColor);
                }

                // Update scrollbar colors if available
                if (workspace.scrollbar) {
                    const scrollbar = workspace.scrollbar;
                    if (scrollbar.vScroll && scrollbar.vScroll.outerSvg_) {
                        const vSvg = scrollbar.vScroll.outerSvg_;
                        if (vSvg && newColors.scrollbar) {
                            vSvg.style.fill = newColors.scrollbar;
                        }
                    }
                    if (scrollbar.hScroll && scrollbar.hScroll.outerSvg_) {
                        const hSvg = scrollbar.hScroll.outerSvg_;
                        if (hSvg && newColors.scrollbar) {
                            hSvg.style.fill = newColors.scrollbar;
                        }
                    }
                }
            }

            // Update flyout background element (the path element ScratchBlocks creates)
            if (newColors.flyout) {
                const flyoutBackground = document.querySelector('svg.blocklyFlyout > path.blocklyFlyoutBackground, svg.blocklyFlyout > rect.blocklyFlyoutBackground');
                if (flyoutBackground) {
                    flyoutBackground.setAttribute('fill', newColors.flyout);
                }
                // Also update the SVG background
                const flyoutSvg = document.querySelector('svg.blocklyFlyout');
                if (flyoutSvg) {
                    flyoutSvg.style.backgroundColor = newColors.flyout;
                }
            }

            // Update toolbox/palette background element
            if (newColors.toolbox) {
                const toolboxBackground = document.querySelector('svg.blocklyToolbox > path.blocklyToolboxBackground');
                if (toolboxBackground) {
                    toolboxBackground.setAttribute('fill', newColors.toolbox);
                }
                const toolboxSvg = document.querySelector('svg.blocklyToolbox');
                if (toolboxSvg) {
                    toolboxSvg.style.backgroundColor = newColors.toolbox;
                }
            }

            // Update toolbox text colors
            if (newColors.toolboxText || newColors.flyoutLabelColor) {
                const textColor = newColors.toolboxText || newColors.flyoutLabelColor;
                const labels = document.querySelectorAll('.blocklyTreeLabel, .blocklyFlyoutLabelText');
                labels.forEach(label => {
                    label.style.fill = textColor;
                });
            }

            // Update block text colors
            if (newColors.text) {
                const blockTexts = document.querySelectorAll('.blocklyText, .blocklyBasicField_label, .blocklyFieldLabel, .blocklyFieldDropdown');
                blockTexts.forEach(text => {
                    text.style.fill = newColors.text;
                });
            }
            
            // Update input field text colors
            if (newColors.textFieldText) {
                const inputFields = document.querySelectorAll('.blocklyFieldInput, .blocklyFieldNumber, .blocklyText.blocklyFieldInput, .blocklyText.blocklyFieldNumber');
                inputFields.forEach(field => {
                    field.style.fill = newColors.textFieldText;
                });
            }

            // Update separator lines in toolbox
            if (newColors.toolboxText) {
                const separators = document.querySelectorAll('.blocklyTreeSeparator');
                separators.forEach(separator => {
                    separator.style.borderColor = newColors.toolboxText;
                });
            }

            // Update category icons in toolbox
            const categoryIcons = document.querySelectorAll('.blocklyTreeIcon');
            const isColorblind = this.props.theme && (
                this.props.theme.gui === 'colorblind-light' ||
                this.props.theme.gui === 'colorblind-dark'
            );
            categoryIcons.forEach((icon, idx) => {
                const parentRow = icon.closest('.blocklyTreeRow');
                if (parentRow && newColors.toolboxText) {
                    const label = parentRow.querySelector('.blocklyTreeLabel');
                    if (isColorblind) {
                        // Alternating white/black circles with thick borders
                        const isWhite = idx % 2 === 0;
                        icon.style.backgroundColor = isWhite ? '#ffffff' : '#000000';
                        icon.style.border = isWhite ? '2px solid #000000' : '2px solid #ffffff';
                        icon.style.borderRadius = '50%';
                    } else if (label) {
                        const categoryType = label.getAttribute('data-category');
                        let categoryColor;
                        try {
                            categoryColor = this.ScratchBlocks.Colours.categoryTypeToColorMap[categoryType];
                            if (categoryColor) {
                                icon.style.backgroundColor = categoryColor.colorPrimary;
                                icon.style.border = '';
                                icon.style.borderRadius = '';
                            }
                        } catch (e) {
                            // Ignore errors getting category colors
                        }
                    }
                }
            });

            if (this.workspace.getFlyout && this.workspace.setVisible) {
                this.workspace.setVisible(false);
                this.workspace.setVisible(this.props.isVisible);
            }

            this.recolorFlyoutBlocks();

            this.requestToolboxUpdate();

            setTimeout(() => {
                if (workspaceIsAlive(this)) {
                    this.workspace.refreshToolboxSelection_();
                    if (typeof this.workspace.markDraggedBlockAsDirty === 'function') {
                        this.workspace.markDraggedBlockAsDirty();
                    }

                    // Update toolbox and flyout elements again after they re-render
                    if (newColors.toolbox) {
                        const toolboxSvg = document.querySelector('svg.blocklyToolbox');
                        const toolboxBackground = document.querySelector('svg.blocklyToolbox > path.blocklyToolboxBackground');
                        if (toolboxSvg) {
                            toolboxSvg.style.setProperty('background-color', newColors.toolbox, 'important');
                        }
                        if (toolboxBackground) {
                            toolboxBackground.setAttribute('fill', newColors.toolbox);
                        }
                    }
                    if (newColors.flyout) {
                        const flyoutSvg = document.querySelector('svg.blocklyFlyout');
                        const flyoutBackground = document.querySelector('svg.blocklyFlyout > rect.blocklyFlyoutBackground, svg.blocklyFlyout > path.blocklyFlyoutBackground');
                        if (flyoutSvg) {
                            flyoutSvg.style.setProperty('background-color', newColors.flyout, 'important');
                        }
                        if (flyoutBackground) {
                            flyoutBackground.setAttribute('fill', newColors.flyout);
                        }
                    }
                    if (newColors.toolboxText || newColors.flyoutLabelColor) {
                        const textColor = newColors.toolboxText || newColors.flyoutLabelColor;
                        const labels = document.querySelectorAll('.blocklyTreeLabel, .blocklyFlyoutLabelText');
                        labels.forEach(label => {
                            label.style.setProperty('fill', textColor, 'important');
                        });
                    }
                    if (newColors.text) {
                        const blockTexts = document.querySelectorAll('.blocklyText, .blocklyBasicField_label, .blocklyFieldLabel, .blocklyFieldDropdown');
                        blockTexts.forEach(text => {
                            text.style.setProperty('fill', newColors.text, 'important');
                        });
                    }
                    
                    // Update input field text colors
                    if (newColors.textFieldText) {
                        const inputFields = document.querySelectorAll('.blocklyFieldInput, .blocklyFieldNumber, .blocklyText.blocklyFieldInput, .blocklyText.blocklyFieldNumber');
                        inputFields.forEach(field => {
                            field.style.setProperty('fill', newColors.textFieldText, 'important');
                        });
                    }
                    if (newColors.scrollbar) {
                        const scrollbarElements = document.querySelectorAll('.blocklyScrollbarBackground, .blocklyScrollbarThumb');
                        scrollbarElements.forEach(el => {
                            el.style.setProperty('fill', newColors.scrollbar, 'important');
                        });
                    }
                    if (newColors.workspace) {
                        // Update all workspace backgrounds (including right-side workspace)
                        const workspaceSvgs = document.querySelectorAll('svg.blocklySvg');
                        workspaceSvgs.forEach(svg => {
                            svg.style.setProperty('background-color', newColors.workspace, 'important');
                        });
                        const mainBackgrounds = document.querySelectorAll('.blocklyMainBackground');
                        mainBackgrounds.forEach(bg => {
                            bg.setAttribute('fill', newColors.workspace);
                        });
                        // Update workspace zoom buttons background
                        const zoomButtons = document.querySelectorAll('.blocklyZoom');
                        zoomButtons.forEach(zoom => {
                            zoom.style.setProperty('background-color', newColors.workspace, 'important');
                        });
                    }
                }
            }, 100);

            // Additional retry to ensure colors stick after all re-renders
            setTimeout(() => {
                if (workspaceIsAlive(this)) {
                    if (newColors.toolbox) {
                        const toolboxSvg = document.querySelector('svg.blocklyToolbox');
                        const toolboxBackground = document.querySelector('svg.blocklyToolbox > path.blocklyToolboxBackground');
                        if (toolboxSvg) {
                            toolboxSvg.style.setProperty('background-color', newColors.toolbox, 'important');
                        }
                        if (toolboxBackground) {
                            toolboxBackground.setAttribute('fill', newColors.toolbox);
                        }
                    }
                    if (newColors.flyout) {
                        const flyoutSvg = document.querySelector('svg.blocklyFlyout');
                        const flyoutBackground = document.querySelector('svg.blocklyFlyout > rect.blocklyFlyoutBackground, svg.blocklyFlyout > path.blocklyFlyoutBackground');
                        if (flyoutSvg) {
                            flyoutSvg.style.setProperty('background-color', newColors.flyout, 'important');
                        }
                        if (flyoutBackground) {
                            flyoutBackground.setAttribute('fill', newColors.flyout);
                        }
                    }
                    if (newColors.workspace) {
                        // Update all workspace backgrounds (including right-side workspace)
                        const workspaceSvgs = document.querySelectorAll('svg.blocklySvg');
                        workspaceSvgs.forEach(svg => {
                            svg.style.setProperty('background-color', newColors.workspace, 'important');
                        });
                        const mainBackgrounds = document.querySelectorAll('.blocklyMainBackground');
                        mainBackgrounds.forEach(bg => {
                            bg.setAttribute('fill', newColors.workspace);
                        });
                        // Update workspace zoom buttons background
                        const zoomButtons = document.querySelectorAll('.blocklyZoom');
                        zoomButtons.forEach(zoom => {
                            zoom.style.setProperty('background-color', newColors.workspace, 'important');
                        });
                    }
                }
            }, 300);
        } catch (e) {
            console.error('Error updating block colors:', e);
        }
    }

    updateToolbox () {
        this.toolboxUpdateTimeout = false;

        // The toolbox may not be initialized yet, or the workspace may have been
        // disposed while a toolbox update was queued. Guard against both so a
        // stray update cannot crash the blocks area.
        if (this.unmounted || !this.workspace || !this.workspace.toolbox_) return;

        const categoryId = this.workspace.toolbox_.getSelectedCategoryId();
        const offset = this.workspace.toolbox_.getCategoryScrollOffset();
        // 拆分模式：每个工作区有自己的锁定目标，工具盒必须由自身
        // getToolboxXML() 根据 workspaceTargetId 生成，而非使用全局
        // Redux 状态 this.props.toolboxXML，否则左右两列会互相覆盖。
        const toolboxXML = this.props.workspaceTargetId ?
            this.getToolboxXML() : this.props.toolboxXML;
        this.workspace.updateToolbox(toolboxXML);
        this._renderedToolboxXML = toolboxXML;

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

        this.recolorFlyoutBlocks();

        const queue = this.toolboxUpdateQueue;
        this.toolboxUpdateQueue = [];
        queue.forEach(fn => fn());
    }

    withToolboxUpdates (fn) {
        // if there is a queued toolbox update, we need to wait
        if (this.toolboxStateUpdateTimeout || this.toolboxUpdateTimeout) {
            this.toolboxUpdateQueue.push(fn);
        } else {
            fn();
        }
    }

    recolorFlyoutBlocks () {
        if (this.flyoutWorkspace && this.flyoutWorkspace.getAllBlocks) {
            const flyoutBlocks = this.flyoutWorkspace.getAllBlocks();
            flyoutBlocks.forEach(block => {
                if (block.updateColour) {
                    block.updateColour();
                }
            });
        }
    }

    attachVM () {
        // 拆分模式：本工作区锁定到某个角色/背景时，积木必须创建到锁定目标上，
        // 而非全局编辑目标（vm.editingTarget），否则背景积木会错误地落到角色里。
        if (this.props.workspaceTargetId) {
            this._lockedBlockListener = (e) => {
                const originalTarget = this.props.vm.editingTarget;
                const lockedTarget = this.props.vm.runtime.getTargetById(this.props.workspaceTargetId);
                if (lockedTarget) {
                    this.props.vm.editingTarget = lockedTarget;
                }
                this.props.vm.blockListener(e);
                this.props.vm.editingTarget = originalTarget;
            };
            this.workspace.addChangeListener(this._lockedBlockListener);
        } else {
            this.workspace.addChangeListener(this.props.vm.blockListener);
        }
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
        this.props.vm.addListener('EXTENSION_REMOVED', this.handleExtensionsChanged);
        this.props.vm.addListener('EXTENSIONS_REORDERED', this.handleExtensionsChanged);
        this.props.vm.addListener('PERIPHERAL_CONNECTED', this.handleStatusButtonUpdate);
        this.props.vm.addListener('PERIPHERAL_DISCONNECTED', this.handleStatusButtonUpdate);
    }
    detachVM () {
        // VM listeners must always be cleaned up, even if the workspace was
        // never created (componentDidMount threw before inject()).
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
        this.props.vm.removeListener('EXTENSION_REMOVED', this.handleExtensionsChanged);
        this.props.vm.removeListener('EXTENSIONS_REORDERED', this.handleExtensionsChanged);
        this.props.vm.removeListener('PERIPHERAL_CONNECTED', this.handleStatusButtonUpdate);
        this.props.vm.removeListener('PERIPHERAL_DISCONNECTED', this.handleStatusButtonUpdate);
        // Workspace operations are only safe if the workspace was created.
        if (!this.workspace) return;
        this.workspace.removeChangeListener(this.props.vm.blockListener);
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
        // 拆分模式：使用锁定目标而非全局编辑目标，确保工具箱中的 x/y 值正确
        const target = this.props.workspaceTargetId ?
            this.props.vm.runtime.getTargetById(this.props.workspaceTargetId) :
            this.props.vm.editingTarget;
        if (target && this.workspace.getFlyout()) {
            ['glide', 'move', 'set'].forEach(prefix => {
                this.updateToolboxBlockValue(`${prefix}x`, Math.round(target.x).toString());
                this.updateToolboxBlockValue(`${prefix}y`, Math.round(target.y).toString());
            });
        }
    }
    onWorkspaceMetricsChange () {
        if (!workspaceIsAlive(this)) return;
        // 拆分模式：使用锁定目标而非全局编辑目标，保存各自独立的工作区位置
        const target = this.props.workspaceTargetId ?
            this.props.vm.runtime.getTargetById(this.props.workspaceTargetId) :
            this.props.vm.editingTarget;
        if (target && target.id) {
            this.props.updateMetrics({
                targetID: target.id,
                scrollX: this.workspace.scrollX,
                scrollY: this.workspace.scrollY,
                scale: this.workspace.scale
            });
        }
    }
    handleProjectRunStart () {
        this.achievementState.isProjectRunning = true;
        this.achievementState.dragCounts.clear();
    }
    handleProjectRunStop () {
        this.achievementState.isProjectRunning = false;
    }
    handleAchievementWorkspaceEvent (event) {
        if (!event) return;
        const type = String(event.type || '').toUpperCase();
        const isCommentEvent = type.includes('COMMENT');
        const commentId = event.commentId ||
            (event.comment && event.comment.id) ||
            event.id;
        if (isCommentEvent && type.includes('CREATE') && commentId) {
            this.achievementState.commentCreatedAt.set(commentId, Date.now());
        }
        if (isCommentEvent && type.includes('DELETE') && commentId) {
            const createdAt = this.achievementState.commentCreatedAt.get(commentId);
            this.achievementState.commentCreatedAt.delete(commentId);
            if (createdAt && Date.now() - createdAt <= 3000) {
                unlockAchievement('hesitate');
            }
        }
        if (type === 'CREATE') {
            this.achievementState.hasAddedBlock = true;
            // costume-master: 切换或编辑角色造型 - 检测是否添加了造型或声音积木
            // Blockly 的 CREATE 事件通常针对积木，这里不直接监听造型编辑
            // 造型编辑的检测需要在其他地方处理
        }
        if (type === 'DELETE') {
            const oldXml = event.oldXml;
            const deletedBlocks = oldXml && typeof oldXml.getElementsByTagName === 'function' ?
                oldXml.getElementsByTagName('block').length : 0;
            if (deletedBlocks > 20) {
                unlockAchievement('now-good');
            }
            // instant-default-delete: 编辑器加载后 3 秒内删除默认角色
            if (this.achievementState.editorLoadTime &&
                !this.achievementState.defaultSpriteDeleted &&
                event.targetId) {
                const target = this.props.vm.runtime.getTargetById(event.targetId);
                if (target && !target.isStage && target.isOriginal === true) {
                    this.achievementState.defaultSpriteDeleted = true;
                    unlockAchievement('instant-default-delete');
                }
            }
        }
        // naming-obsession: 重命名资源
        if (type === 'RENAME' || type === 'CHANGE') {
            const element = event.element || event.blockId;
            if (element) {
                const count = (this.achievementState.renameCounts.get(element) || 0) + 1;
                this.achievementState.renameCounts.set(element, count);
                // 检查是否有 5 个不同资源被重命名
                const renamedResources = new Set(this.achievementState.renameCounts.keys());
                if (renamedResources.size >= 5) {
                    unlockAchievement('naming-obsession');
                }
            }
        }
        if (type === 'MOVE' && !this.achievementState.isProjectRunning && event.blockId) {
            const count = (this.achievementState.dragCounts.get(event.blockId) || 0) + 1;
            this.achievementState.dragCounts.set(event.blockId, count);
            if (count >= 50) {
                unlockAchievement('drag-master');
            }
        }
    }
    handleDocumentCopy () {
        if (this.workspace && typeof this.workspace.getSelected === 'function' && this.workspace.getSelected()) {
            this.achievementState.recentCopyAt = Date.now();
        }
    }
    handleDocumentPaste () {
        if (Date.now() - this.achievementState.recentCopyAt > 3000) return;
        this.achievementState.recentCopyAt = 0;
        this.achievementState.pastePairs += 1;
        if (this.achievementState.pastePairs >= 20) {
            unlockAchievement('copy-paste');
        }
    }
    onScriptGlowOn (data) {
        if (!workspaceIsAlive(this)) return;
        this.workspace.glowStack(data.id, true);
    }
    onScriptGlowOff (data) {
        if (!workspaceIsAlive(this)) return;
        this.workspace.glowStack(data.id, false);
    }
    onBlockGlowOn (data) {
        if (!workspaceIsAlive(this)) return;
        this.workspace.glowBlock(data.id, true);
    }
    onBlockGlowOff (data) {
        if (!workspaceIsAlive(this)) return;
        this.workspace.glowBlock(data.id, false);
    }
    onVisualReport (data) {
        if (!workspaceIsAlive(this)) return;
        // 先在主脚本区 workspace 里找积木
        let block = this.workspace.getBlockById(data.id);
        let ownerWorkspace = this.workspace;
        // 主工作区找不到时，去 flyout workspace 里找
        // （用户点击工具箱里 reporter 积木触发运行时，积木只存在于 flyout 里）
        if (!block && typeof this.workspace.getFlyout === 'function') {
            try {
                const flyout = this.workspace.getFlyout();
                const flyoutWorkspace = flyout && (
                    (typeof flyout.getWorkspace === 'function') ?
                        flyout.getWorkspace() : flyout.workspace_
                );
                if (flyoutWorkspace) {
                    block = flyoutWorkspace.getBlockById(data.id);
                    if (block) ownerWorkspace = flyoutWorkspace;
                }
            } catch (e) {
                // ignore flyout 查找错误，保持 block=null 继续返回
            }
        }
        if (!block) return;
        ownerWorkspace.reportValue(data.id, data.value, data.fullValue);
    }
    getToolboxXML () {
        try {
            const runtime = this.props.vm.runtime;
            // 拆分模式下，若该侧工作区已锁定到某个角色/背景，则工具箱使用该锁定目标，
            // 以便变量、扩展等与对应角色一致，而不是跟随全局编辑目标。
            let target = this.props.workspaceTargetId ?
                runtime.getTargetById(this.props.workspaceTargetId) : this.props.vm.editingTarget;
            const stage = runtime.getTargetForStage();
            if (!target) target = stage; // If no editingTarget, use the stage

            const stageCostumes = stage.getCostumes();
            const targetCostumes = target.getCostumes();
            const targetSounds = target.getSounds();
            const costumeName = targetCostumes[targetCostumes.length - 1].name;
            const backdropName = stageCostumes[stageCostumes.length - 1].name;
            const soundName = targetSounds.length > 0 ? targetSounds[targetSounds.length - 1].name : '';
            const customAssets = runtime.assetManager.assets;
            const assetName = customAssets.length > 0 ? customAssets[0].name : '';

            // Building the toolbox XML walks every block of the current target
            // (runtime.getBlocksXML) and is expensive for big projects. It only
            // needs to change when one of its inputs changes, so memoize it.
            // The block count is included so adding/removing variables, custom
            // blocks or other flyout-affecting blocks still rebuilds.
            const blocksCount = target.blocks && target.blocks._blocks ?
                Object.keys(target.blocks._blocks).length : 0;
            const key = `${target.id}|${target.isStage}|${this.props.theme.id}|` +
                `${costumeName}|${backdropName}|${soundName}|${assetName}|` +
                `${blocksCount}|${runtime._blockInfo.length}|${getVanillaPalette()}`;
            if (this._toolboxXMLCache && this._toolboxXMLCache.key === key) {
                return this._toolboxXMLCache.xml;
            }

            const dynamicBlocksXML = injectExtensionCategoryTheme(
                runtime.getBlocksXML(target),
                this.props.theme
            );
            const toolboxXML = makeToolboxXML(false, target.isStage, target.id, dynamicBlocksXML,
                costumeName, backdropName, soundName,
                this.props.theme.getBlockColors(),
                assetName);
            this._toolboxXMLCache = {key, xml: toolboxXML};
            return toolboxXML;
        } catch {
            return null;
        }
    }
    onWorkspaceUpdate (data) {
        // Batch this with target-dependent extension updates. A sprite switch
        // should describe and rebuild the toolbox once, not once per event.
        this.requestToolboxStateUpdate();

        // 拆分模式：该工作区锁定到了某个角色/背景（workspaceTargetId）。
        // 只有当锁定目标恰好是全局编辑目标（即用户正在操作这一侧）时，
        // 才用 data.xml（编辑目标的积木）刷新本侧；否则保持本侧当前显示，
        // 避免被另一侧编辑的角色积木覆盖，从而实现两列分别编辑不同角色。
        const lockedId = this.props.workspaceTargetId;
        const isActiveLocked = lockedId && this.props.vm.editingTarget &&
            lockedId === this.props.vm.editingTarget.id;
        if (lockedId && !isActiveLocked) {
            // 非激活锁定侧：仅更新工具箱，不重载积木，保持独立显示。
            return;
        }

        if (this.props.vm.editingTarget && !this.props.workspaceMetrics.targets[this.props.vm.editingTarget.id]) {
            this.onWorkspaceMetricsChange();
        }

        // Remove and reattach the workspace listener (but allow flyout events)
        if (!workspaceIsAlive(this)) return;
        this.cancelDeferredWorkspaceLoad();
        if (!this.props.workspaceTargetId) {
        this.workspace.removeChangeListener(this.props.vm.blockListener);
        }

        // The VM hands over blocks as plain descriptions to avoid the cost of
        // serializing every block to XML and parsing it back into a DOM. Use
        // them directly when the deferred (virtualized) loader is available;
        // only the lightweight header (variables / comments / frames) needs to
        // go through the XML DOM. Fall back to the full XML path otherwise.
        const hasDescs = !!data.blocks && !!data.blocks.blocks;
        const blockCount = hasDescs ? Object.keys(data.blocks.blocks).length : 0;
        const useDeferredLoad = !!this.ScratchBlocks.Xml.clearWorkspaceAndLoadFromXmlDeferred &&
            (blockCount >= DEFERRED_WORKSPACE_LOAD_MIN_BLOCKS ||
                Object.keys(this.workspace.blockDB_ || {}).length >= DEFERRED_WORKSPACE_LOAD_MIN_BLOCKS);
        // Re-apply the workspace layout once the (possibly asynchronous) load
        // finishes. The container may have been resized (stage zoom, tab switch,
        // window resize) while the blocks were loading, which would otherwise
        // leave the blocks area misaligned or clipped.
        const relayoutAfterLoad = () => {
            window.requestAnimationFrame(() => {
                if (!workspaceIsAlive(this)) return;
                if (!this.props.isVisible) return;
                this.resizeBlocksWorkspace();
            });
        };
        // A deferred (lazy) load that fails partway can leave the workspace
        // cleared but only partially populated, which looks like the blocks
        // area disappeared on big projects. Fall back to the synchronous
        // full-XML loader so the blocks are always restored.
        const fallbackToSyncLoad = () => {
            this.deferredWorkspaceLoad = null;
            if (this.workspace && this.workspace.cancelDeferredRender) {
                this.workspace.cancelDeferredRender();
            }
            try {
                const dom = this.ScratchBlocks.Xml.textToDom(data.xml);
                this.ScratchBlocks.Xml.clearWorkspaceAndLoadFromXml(dom, this.workspace);
            } catch (fallbackError) {
                // Both load paths failed. Keep the error logged so it is
                // debuggable, but don't crash the editor.
                if (fallbackError.message) {
                    fallbackError.message = `Workspace Update Fallback Error: ${fallbackError.message}`;
                }
                log.error(fallbackError);
            }
        };
        try {
            if (useDeferredLoad) {
                const headerDom = this.ScratchBlocks.Xml.textToDom(data.headerXml || data.xml);
                this.deferredWorkspaceLoad = this.ScratchBlocks.Xml.clearWorkspaceAndLoadFromXmlDeferred(
                    headerDom,
                    this.workspace,
                    {
                        onDone: () => {
                            this.deferredWorkspaceLoad = null;
                            relayoutAfterLoad();
                        }
                    },
                    hasDescs ? data.blocks : undefined
                );
            } else {
                const dom = this.ScratchBlocks.Xml.textToDom(data.xml);
                this.ScratchBlocks.Xml.clearWorkspaceAndLoadFromXml(dom, this.workspace);
            }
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
            // The deferred loader clears the workspace up front, so an
            // exception from it (e.g. malformed variables/comments/frames in a
            // large project) would otherwise leave the blocks area blank. Rebuild
            // from the full XML to restore the blocks instead of letting them
            // disappear.
            if (useDeferredLoad) {
                fallbackToSyncLoad();
            }
        }
        if (!workspaceIsAlive(this)) return; // workspace may have been disposed during fallback load
        if (!this.props.workspaceTargetId) {
        this.workspace.addChangeListener(this.props.vm.blockListener);
        }

        if (this.props.vm.editingTarget && this.props.workspaceMetrics.targets[this.props.vm.editingTarget.id]) {
            const {scrollX, scrollY, scale} = this.props.workspaceMetrics.targets[this.props.vm.editingTarget.id];
            this.workspace.scrollX = scrollX;
            this.workspace.scrollY = scrollY;
            this.workspace.scale = scale;
            this.workspace.resize();
        }

        // 记录本工作区当前显示的目标，供 componentDidUpdate 判断是否需要初次加载锁定目标。
        this._loadedTargetId = lockedId || (this.props.vm.editingTarget && this.props.vm.editingTarget.id);

        // Clear the undo state of the workspace since this is a
        // fresh workspace and we don't want any changes made to another sprites
        // workspace to be 'undone' here.
        this.workspace.clearUndo();

        // Large projects take a while to render. The container may have been
        // resized (stage zoom, window resize, tab switch) before every block
        // finished laying out, so re-run the layout once the current frame is
        // done. This keeps the scrollbars and block positions consistent and
        // prevents the blocks area from being misaligned or clipped.
        window.requestAnimationFrame(() => {
            if (!workspaceIsAlive(this)) return;
            if (!this.props.isVisible) return;
            this.resizeBlocksWorkspace();
        });

        this.workspace.toolboxRefreshEnabled_ = true;
    }
    // 拆分模式下，为锁定到非全局编辑目标的工作区初次加载其自身角色的 XML，
    // 使其显示正确角色的积木，而不依赖全局 WORKSPACE_UPDATE 事件。
    loadLockedTargetWorkspace () {
        const lockedId = this.props.workspaceTargetId;
        if (!lockedId || !this.workspace) return;
        if (this._loadedTargetId === lockedId) return;
        const target = this.props.vm.runtime.getTargetById(lockedId);
        if (!target || !target.blocks || typeof target.blocks.toXML !== 'function') return;
        let xml;
        try {
            xml = target.blocks.toXML(target.comments ? target.comments : undefined);
        } catch (e) {
            return;
        }
        if (!xml) return;
        // scratch-vm 的 blocks.toXML() 只返回内部 <block> 元素，
        // 缺少 clearWorkspaceAndLoadFromXml 所需的 <xml> 根节点，需要自行包裹。
        xml = `<xml xmlns="http://www.w3.org/1999/xhtml">${xml}</xml>`;
        const toolboxXML = this.getToolboxXML();
        if (toolboxXML) this.props.updateToolboxState(toolboxXML);
        // 拆分模式：_lockedBlockListener 已包裹 vm.blockListener，不额外添加
        const hasLockedListener = !!this.props.workspaceTargetId;
        if (!hasLockedListener) {
            this.workspace.removeChangeListener(this.props.vm.blockListener);
        }
        try {
            const dom = this.ScratchBlocks.Xml.textToDom(xml);
            this.ScratchBlocks.Xml.clearWorkspaceAndLoadFromXml(dom, this.workspace);
        } catch (error) {
            if (error.message) error.message = `Locked Workspace Update Error: ${error.message}`;
            log.error(error);
        }
        if (!hasLockedListener) {
            this.workspace.addChangeListener(this.props.vm.blockListener);
        }
        this._loadedTargetId = lockedId;
        this.workspace.clearUndo();
    }
    handleMonitorsUpdate (monitors) {
        // Update the checkboxes of the relevant monitors.
        // TODO: What about monitors that have fields? See todo in scratch-vm blocks.js changeBlock:
        // https://github.com/LLK/scratch-vm/blob/2373f9483edaf705f11d62662f7bb2a57fbb5e28/src/engine/blocks.js#L569-L576
        if (!workspaceIsAlive(this) || !this.workspace.getFlyout) return;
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

        this.requestToolboxStateUpdate();
    }
    handleBlocksInfoUpdate (categoryInfo) {
        // @todo Later we should replace this to avoid all the warnings from redefining blocks.
        this.handleExtensionAdded(categoryInfo);
    }

    handleExtensionsChanged () {
        this.requestToolboxStateUpdate();
    }
    requestToolboxStateUpdate () {
        // Debounce across the burst of events that a sprite switch / workspace
        // update triggers so the toolbox XML is only described and rebuilt once
        // per logical change instead of once per event.
        clearTimeout(this.toolboxStateUpdateTimeout);
        this.toolboxStateUpdateTimeout = setTimeout(() => {
            this.toolboxStateUpdateTimeout = null;
            if (this.unmounted) return;
            const toolboxXML = this.getToolboxXML();
            if (toolboxXML) {
                this.props.updateToolboxState(toolboxXML);
            }
        }, 100);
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
    resizeBlocksWorkspace () {
        if (!workspaceIsAlive(this)) return;
        // Blockly's resize() repositions toolbox/flyout/scrollbars but does NOT
        // reset the SVG width/height attributes. If the workspace was resized
        // while hidden (e.g. the stage was dragged while on the costumes/sounds
        // tab), svgResize reads a 0-sized container and leaves the SVG at 0x0,
        // so switching back shows an empty blocks area. Re-apply the SVG size
        // from the (now visible) container before laying out.
        if (typeof this.ScratchBlocks.svgResize === 'function') {
            const svg = this.workspace.getParentSvg && this.workspace.getParentSvg();
            const container = svg ? svg.parentNode : null;
            if (container && container.offsetWidth > 0 && container.offsetHeight > 0) {
                this.ScratchBlocks.svgResize(this.workspace);
                return;
            }
        }
        this.workspace.resize();
    }
    setupBlocksResizeObserver () {
        if (!this.blocks || typeof ResizeObserver === 'undefined') return;
        this.blocksResizeObserver = new ResizeObserver(() => {
            this.handleBlocksResize();
        });
        this.blocksResizeObserver.observe(this.blocks);
    }
    handleBlocksResize () {
        if (!workspaceIsAlive(this)) return;
        if (!this.blocks) return;
        if (!this.props.isVisible) return;
        // Only react to meaningful size changes to avoid wasted work during
        // every frame of a CSS transition.
        const rect = this.blocks.getBoundingClientRect();
        const width = Math.round(rect.width);
        const height = Math.round(rect.height);
        if (this.lastBlocksWidth === width && this.lastBlocksHeight === height) return;
        this.lastBlocksWidth = width;
        this.lastBlocksHeight = height;
        if (this.workspaceResizeRaf) return;
        this.workspaceResizeRaf = window.requestAnimationFrame(() => {
            this.workspaceResizeRaf = null;
            if (!workspaceIsAlive(this)) return;
            if (!this.props.isVisible) return;
            this.resizeBlocksWorkspace();
        });
    }
    cancelDeferredWorkspaceLoad () {
        this.deferredWorkspaceLoad = null;
        if (this.workspace && typeof this.workspace.cancelDeferredRender === 'function') {
            this.workspace.cancelDeferredRender();
        }
    }
    handlePromptStart (message, defaultValue, callback, optTitle, optVarType) {
        const p = {prompt: {callback, message, defaultValue}};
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
        if (!workspaceIsAlive(this)) return;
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
        // The custom procedure modal creates blocks with Blockly events
        // disabled; ask the collaboration engine to capture them.
        const collaborationService = CollaborationService.getInstance();
        if (collaborationService.isConnected) {
            collaborationService.flushProcedureBlocks();
        }

        this.props.onRequestCloseCustomProcedures(data);
        if (!workspaceIsAlive(this)) return;
        const ws = this.workspace;
        ws.refreshToolboxSelection_();
        ws.toolbox_.scrollToCategoryById('myBlocks');
    }
    handleDrop (dragInfo) {
        fetch(dragInfo.payload.bodyUrl)
            .then(response => response.json())
            .then(payload => {
                if (!workspaceIsAlive(this)) return;
                // based on https://github.com/ScratchAddons/ScratchAddons/pull/7028
                const metrics = this.props.workspaceMetrics.targets[this.props.vm.editingTarget.id];
                if (metrics) {
                    const {x, y} = dragInfo.currentOffset;
                    const {left, right} = this.workspace.scrollbar.hScroll.outerSvg_.getBoundingClientRect();
                    const {top} = this.workspace.scrollbar.vScroll.outerSvg_.getBoundingClientRect();
                    offsetToPosition(
                        payload,
                        (this.props.isRtl ? metrics.scrollX - x + right : -metrics.scrollX + x - left) /
                            metrics.scale,
                        (-metrics.scrollY - top + y) / metrics.scale
                    );
                }
                return this.props.vm.shareBlocksToTarget(payload, this.props.vm.editingTarget.id);
            })
            .then(() => {
                this.props.vm.refreshWorkspace();
                this.updateToolbox(); // To show new variables/custom blocks
            });
    }
    handleEnableProcedureReturns () {
        if (!workspaceIsAlive(this)) return;
        if (process.env.DEBUG) console.log('handleEnableProcedureReturns called');
        this.workspace.enableProcedureReturns();
        this.requestToolboxUpdate();
        
        // Force immediate toolbox refresh to show return blocks
        setTimeout(() => {
            if (!workspaceIsAlive(this)) return;
            if (process.env.DEBUG) console.log('Executing delayed toolbox refresh');
            if (this.workspace.getFlyout) {
                const flyout = this.workspace.getFlyout();
                if (flyout && flyout.getWorkspace) {
                    flyout.getWorkspace().refreshToolboxSelection_();
                }
            }
            this.workspace.refreshToolboxSelection_();
            
            // Also trigger a specific refresh of the procedures category
            if (this.workspace.getToolbox && this.workspace.getToolbox()) {
                const toolbox = this.workspace.getToolbox();
                if (toolbox.refreshSelection) {
                    toolbox.refreshSelection();
                }
            }
        }, 100);
    }
    // === Hat Block Comment Reminder Feature ===
    HAT_REMINDER_MAGIC () {
        return ' // _hatblock_reminder_';
    }
    HAT_REMINDER_COMMENT_ID (blockId) {
        return `_hat_reminder_${blockId}`;
    }
    _handleHatReminderSettingChanged (event) {
        if (!event.detail) return;
        const {key, value} = event.detail;
        if (key === 'hat-block-comment-reminder') {
            const wasEnabled = this.hatBlockCommentReminderEnabled;
            this.hatBlockCommentReminderEnabled = value;
            if (!wasEnabled && this.hatBlockCommentReminderEnabled) {
                this._checkHatBlockReminders();
            } else if (wasEnabled && !this.hatBlockCommentReminderEnabled) {
                this._removeAllReminderComments();
            }
        } else if (key === 'hat-reminder-check-interval') {
            this.hatReminderCheckInterval = value;
            // Re-create debounced check with new interval
            this._checkHatBlockReminders = debounce(
                this._checkHatBlockRemindersImpl.bind(this), value
            );
        } else if (key === 'hat-reminder-block-threshold') {
            this.hatReminderBlockThreshold = value;
            // Re-check with new threshold
            if (this.hatBlockCommentReminderEnabled) {
                this._checkHatBlockReminders();
            }
        } else if (key === 'hat-reminder-comment-text') {
            this.hatReminderCommentText = value;
        } else if (key === 'hat-reminder-reset') {
            this.hatReminderCheckInterval = value.hatReminderCheckInterval;
            this.hatReminderBlockThreshold = value.hatReminderBlockThreshold;
            this.hatReminderCommentText = value.hatReminderCommentText;
            this._checkHatBlockReminders = debounce(
                this._checkHatBlockRemindersImpl.bind(this), this.hatReminderCheckInterval
            );
            if (this.hatBlockCommentReminderEnabled) {
                this._checkHatBlockReminders();
            }
        }
    }
    _onWorkspaceChangeForReminder () {
        if (!this.hatBlockCommentReminderEnabled) return;
        this._checkHatBlockReminders();
    }
    _checkHatBlockRemindersImpl () {
        if (!this.hatBlockCommentReminderEnabled) return;
        if (!this.workspace) return;
        if (this._hatReminderChecking) return;

        this._hatReminderChecking = true;
        try {
            const target = this.props.vm && this.props.vm.editingTarget;
            if (!target) {
                this._hatReminderChecking = false;
                return;
            }

            const topBlocks = this.workspace.getTopBlocks(false) || [];
            const closedReminders = target.closedHatReminders || new Set();

            for (const block of topBlocks) {
                if (!block.startHat_) continue;
                const opcode = block.type;
                if (!/^event_when/.test(opcode) && opcode !== 'control_start_as_clone') continue;

                const count = this._countBlocksInChain(block);
                const commentId = this.HAT_REMINDER_COMMENT_ID(block.id);
                const hasReminder = block.comment && block.comment.id === commentId;
                const hasUserComment = block.comment && block.comment.id !== commentId;
                const threshold = this.hatReminderBlockThreshold;

                if (count > threshold && !hasReminder && !hasUserComment && !closedReminders.has(block.id)) {
                    this._createReminderCommentForBlock(block, commentId);
                } else if ((count <= threshold || hasUserComment) && hasReminder) {
                    this._deleteReminderComment(commentId);
                }
            }
        } finally {
            this._hatReminderChecking = false;
        }
    }
    _countBlocksInChain (startBlock) {
        let count = 0;
        let block = startBlock;
        while (block) {
            count++;
            block = block.getNextBlock();
        }
        return count;
    }
    _createReminderCommentForBlock (block, commentId) {
        try {
            const text = this.hatReminderCommentText;
            const blockXY = block.getRelativeToSurfaceXY();
            const x = blockXY.x + 70;
            const y = blockXY.y + 10;

            block.setCommentText(text, commentId, x, y, false);
            if (block.comment) {
                block.comment.isHatReminder_ = true;
                block.comment.setSize(350, 180);
            }
        } catch (e) {
            // Silently ignore errors from comment creation
        }
    }
    _deleteReminderComment (commentId) {
        try {
            const blockId = commentId.replace(/^_hat_reminder_/, '');
            const block = this.workspace.getBlockById(blockId);
            if (block && block.comment && block.comment.id === commentId) {
                block.comment.isHatReminder_ = false;
                block.setCommentText(null);
            }
        } catch (e) {
            // Silently ignore errors from comment deletion
        }
    }
    _removeAllReminderComments () {
        if (!this.workspace) return;

        // Remove new-style block-attached reminder comments
        const topBlocks = this.workspace.getTopBlocks(false) || [];
        for (const block of topBlocks) {
            if (block.comment && block.comment.id && block.comment.id.startsWith('_hat_reminder_')) {
                block.comment.isHatReminder_ = false;
                block.setCommentText(null);
            }
        }

        // Also clean up old-style workspace/VM comments for backwards compatibility
        const target = this.props.vm && this.props.vm.editingTarget;
        if (target && target.comments) {
            for (const [commentId, comment] of Object.entries(target.comments)) {
                if (comment.text && comment.text.includes(this.HAT_REMINDER_MAGIC())) {
                    delete target.comments[commentId];
                }
            }
        }
        const topComments = this.workspace.getTopComments(false) || [];
        for (const comment of topComments) {
            if (comment.text_ && comment.text_.includes(this.HAT_REMINDER_MAGIC())) {
                try {
                    comment.dispose();
                } catch (e) {
                    // ignore
                }
            }
        }
    }
    _handleHatReminderClosed (event) {
        const target = this.props.vm && this.props.vm.editingTarget;
        if (!target || !event.detail || !event.detail.blockId) return;
        target.closedHatReminders = target.closedHatReminders || new Set();
        target.closedHatReminders.add(event.detail.blockId);
    }
    // === End Hat Block Comment Reminder Feature ===

    render () {
        /* eslint-disable no-unused-vars */
        const {
            anyModalVisible,
            canUseCloud,
            customStageSize,
            customProceduresVisible,
            extensionLibraryVisible,
            isFullScreen,
            options,
            stageSize,
            vm,
            isRtl,
            isVisible,
            workspaceTargetId,
            onActivateColorPicker,
            onOpenConnectionModal,
            onOpenSoundRecorder,
            onOpenCustomExtensionModal,
            reduxOnOpenCustomExtensionModal,
            updateToolboxState,
            onActivateCustomProcedures,
            onActivateBlocksTab,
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
                    gridVisible={(this.props.theme.wallpaper && this.props.theme.wallpaper.gridVisible) !== false}
                    paletteWidth={typeof this.state.flyoutWidth === 'number' ?
                        (60 + this.state.flyoutWidth) : null}
                    paletteResizingEnabled={this.state.paletteResizeEnabled && !isFullScreen}
                    onPaletteResizePointerDown={this.handlePaletteResizePointerDown}
                    {...props}
                />
                {this.state.prompt ? (
                    <Prompt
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
    onActivateBlocksTab: PropTypes.func,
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
    isFullScreen: PropTypes.bool,
    projectTitle: PropTypes.string,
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
    sounds: false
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
    isFullScreen: state.scratchGui.mode.isFullScreen,
    isRtl: state.locales.isRtl,
    locale: state.locales.locale,
    messages: state.locales.messages,
    toolboxXML: state.scratchGui.toolbox.toolboxXML,
    customProceduresVisible: state.scratchGui.customProcedures.active,
    workspaceMetrics: state.scratchGui.workspaceMetrics,
    projectTitle: state.scratchGui.projectTitle,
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
    onActivateBlocksTab: () => {
        console.log('onActivateBlocksTab called');
        dispatch(activateTab(BLOCKS_TAB_INDEX));
    },
    onOpenAssetsModal: () => dispatch(openAssetsModal()),
    updateToolboxState: toolboxXML => {
        dispatch(updateToolbox(toolboxXML));
    },
    updateMetrics: metrics => {
        dispatch(updateMetrics(metrics));
    }
});

export {
    getProcedureReturnMessage
};

export default injectIntl(errorBoundaryHOC('Blocks')(
    connect(
        mapStateToProps,
        mapDispatchToProps
    )(LoadScratchBlocksHOC(Blocks))
));

