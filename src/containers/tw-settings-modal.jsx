import PropTypes from 'prop-types';
import React from 'react';
import {defineMessages, injectIntl, intlShape} from 'react-intl';
import bindAll from 'lodash.bindall';
import {connect} from 'react-redux';
import {closeSettingsModal} from '../reducers/modals';
import {setCloudHost} from '../reducers/tw';
import SettingsModalComponent from '../components/tw-settings-modal/settings-modal.jsx';
import {defaultStageSize} from '../reducers/custom-stage-size';
import {CustomTheme} from '../lib/themes/custom-themes.js';
import {getStyleSetting, setStyleSetting} from '../lib/mw-style-settings';
import {getAppearanceSetting, setAppearanceSetting} from '../lib/mw-appearance-settings';
import {getVanillaPalette, setVanillaPalette} from '../lib/mw-vanilla-palette';
import {getHideOperatorArrows, setHideOperatorArrows} from '../lib/mw-operator-arrows';
import WindowManager from '../addons/window-system/window-manager.js';

const messages = defineMessages({
    hatReminderDefaultComment: {
        defaultMessage: '记得写注释，不然别人和自己以后都看不懂！（可在高级设置-实验性中修改相关设置）',
        description: 'Default text of hat block comment reminders',
        id: 'mw.hatReminder.defaultComment'
    },
    newFramerate: {
        defaultMessage: 'New framerate:',
        description: 'Prompt shown to choose a new framerate',
        id: 'tw.menuBar.newFramerate'
    }
});

class UsernameModal extends React.Component {
    constructor (props) {
        super(props);

        // 处理多工作区默认值
        let multiWorkspacesStored = null;
        try {
            multiWorkspacesStored = localStorage.getItem('mw:multi-workspaces');
        } catch (e) {
            // localStorage 可能在隐私模式/WebView 中不可用
        }
        if (multiWorkspacesStored === null) {
            try {
                localStorage.setItem('mw:multi-workspaces', 'true');
            } catch (e) {
                // localStorage 不可用
            }
        }

        this.state = {
            optimizeAnimations: localStorage.getItem('mw:optimize-animations') === 'true',
            debugMode: localStorage.getItem('mw:debug-mode') === 'true',
            showFPSCounter: localStorage.getItem('mw:show-fps-counter') === 'true',
            viewCompiledMode: localStorage.getItem('mw:view-compiled-mode') === 'true',
            storeThemeInProject: localStorage.getItem('mw:store-theme-in-project') === 'true',
            superRefactor: localStorage.getItem('mw:super-refactor') !== 'false',
            superRefactorNewTab: localStorage.getItem('mw:super-refactor-new-tab') !== 'false',
            multiWorkspaces: localStorage.getItem('mw:multi-workspaces') === 'true',
            hatBlockCommentReminder: localStorage.getItem('mw:hat-block-comment-reminder') !== 'false',
            hatReminderCheckInterval: parseInt(localStorage.getItem('mw:hat-reminder-check-interval'), 10) || 500,
            hatReminderBlockThreshold: parseInt(localStorage.getItem('mw:hat-reminder-block-threshold'), 10) || 10,
            hatReminderCommentText: localStorage.getItem('mw:hat-reminder-comment-text') || this.props.intl.formatMessage(messages.hatReminderDefaultComment),
            tabStyle: getStyleSetting('tab-style'),
            tabLooks: getStyleSetting('tab-looks'),
            windowStyle: getStyleSetting('window-style'),
            windowAnimation: localStorage.getItem('mw:window-animation') !== 'false',
            enableStageResize: localStorage.getItem('mw:enable-stage-resize') !== 'false',
            unclipPalette: getAppearanceSetting('unclip-palette'),
            vanillaPalette: getVanillaPalette(),
            squareStageCorners: getAppearanceSetting('square-stage-corners'),
            hideExtensionButton: getAppearanceSetting('hide-extension-button'),
            hideOperatorArrows: getHideOperatorArrows(),
            hideDeleteButton: getAppearanceSetting('hide-delete-button'),
            hideBackpack: getAppearanceSetting('hide-backpack')
        };

        bindAll(this, [
            'handleFramerateChange',
            'handleCustomizeFramerate',
            'handleHighQualityPenChange',
            'handleInterpolationChange',
            'handleInfiniteClonesChange',
            'handleRemoveFencingChange',
            'handleRemoveLimitsChange',
            'handleWarpTimerChange',
            'handleStageWidthChange',
            'handleStageHeightChange',
            'handleDisableCompilerChange',
            'handleCaseSensitiveListsChange',
            'handleUnsafeOptimisationsChange',
            'handleRealLayerIndexesChange',
            'handleStoreProjectOptions',
            'handleOptimizeAnimationsChange',
            'handleDebugModeChange',
            'handleShowFPSCounterChange',
            'handleViewCompiledModeChange',
            'handleStoreThemeInProjectChange',
            'handleSuperRefactorChange',
            'handleSuperRefactorNewTabChange',
            'handleMultiWorkspacesChange',
            'handleHatBlockCommentReminderChange',
            'handleHatReminderCheckIntervalChange',
            'handleHatReminderBlockThresholdChange',
            'handleHatReminderCommentTextChange',
            'handleHatReminderReset',
            'handleTabStyleChange',
            'handleTabLooksChange',
            'handleWindowStyleChange',
            'handleSquareStageCornersChange',
            'handleHideExtensionButtonChange',
            'handleHideOperatorArrowsChange',
            'handleHideDeleteButtonChange',
            'handleHideBackpackChange',
            'handleWindowAnimationChange',
            'handleEnableStageResizeChange',
            'handleUnclipPaletteChange',
            'handleVanillaPaletteChange',
            'handleCloudVariableServerChange'
        ]);
    }

    handleTabStyleChange (value) {
        this.setState({tabStyle: value});
        setStyleSetting('tab-style', value);
    }

    handleTabLooksChange (value) {
        this.setState({tabLooks: value});
        setStyleSetting('tab-looks', value);
    }

    handleWindowStyleChange (value) {
        this.setState({windowStyle: value});
        setStyleSetting('window-style', value);
    }

    handleSquareStageCornersChange (e) {
        const value = e.target.checked;
        this.setState({squareStageCorners: value});
        setAppearanceSetting('square-stage-corners', value);
    }

    handleHideExtensionButtonChange (e) {
        const value = e.target.checked;
        this.setState({hideExtensionButton: value});
        setAppearanceSetting('hide-extension-button', value);
    }

    handleHideOperatorArrowsChange (e) {
        const value = e.target.checked;
        this.setState({hideOperatorArrows: value});
        setHideOperatorArrows(value);
    }

    handleHideDeleteButtonChange (e) {
        const value = e.target.checked;
        this.setState({hideDeleteButton: value});
        setAppearanceSetting('hide-delete-button', value);
    }

    handleHideBackpackChange (e) {
        const value = e.target.checked;
        this.setState({hideBackpack: value});
        setAppearanceSetting('hide-backpack', value);
    }

    handleWindowAnimationChange (e) {
        const enabled = e.target.checked;
        this.setState({windowAnimation: enabled});
        WindowManager.setAnimationsEnabled(enabled);
        // 桥接：把窗口动画开关同步到 <html> 的 no-window-animation 类，
        // 使 bl-menu-animation.css 的 :global(html:not(.no-window-animation)) 门控生效
        document.documentElement.classList.toggle('no-window-animation', !enabled);
    }

    componentDidMount () {
        // 启动即按当前设置应用初始状态
        document.documentElement.classList.toggle('no-window-animation', !this.state.windowAnimation);
    }

    handleEnableStageResizeChange (e) {
        this.setState({enableStageResize: e.target.checked});
        try {
            localStorage.setItem('mw:enable-stage-resize', e.target.checked);
        } catch (err) {
            // ignore
        }
        location.reload();
    }

    handleUnclipPaletteChange (e) {
        this.setState({unclipPalette: e.target.checked});
        setAppearanceSetting('unclip-palette', e.target.checked);
        location.reload();
    }

    handleVanillaPaletteChange (e) {
        this.setState({vanillaPalette: e.target.checked});
        setVanillaPalette(e.target.checked);
        location.reload();
    }

    handleFramerateChange (e) {
        this.props.vm.setFramerate(e.target.checked ? 60 : 30);
    }
    async handleCustomizeFramerate () {
        // prompt() returns Promise in desktop app
        // eslint-disable-next-line no-alert
        const newFramerate = await prompt(this.props.intl.formatMessage(messages.newFramerate), this.props.framerate);
        const parsed = parseFloat(newFramerate);
        if (isFinite(parsed)) {
            this.props.vm.setFramerate(parsed);
        }
    }
    handleHighQualityPenChange (e) {
        this.props.vm.renderer.setUseHighQualityRender(e.target.checked);
    }
    handleInterpolationChange (e) {
        this.props.vm.setInterpolation(e.target.checked);
    }
    handleInfiniteClonesChange (e) {
        this.props.vm.setRuntimeOptions({
            maxClones: e.target.checked ? Infinity : 300
        });
    }
    handleRemoveFencingChange (e) {
        this.props.vm.setRuntimeOptions({
            fencing: !e.target.checked
        });
    }
    handleRemoveLimitsChange (e) {
        this.props.vm.setRuntimeOptions({
            miscLimits: !e.target.checked
        });
    }
    handleWarpTimerChange (e) {
        this.props.vm.setCompilerOptions({
            warpTimer: e.target.checked
        });
    }
    handleDisableCompilerChange (e) {
        this.props.vm.setCompilerOptions({
            enabled: !e.target.checked
        });
    }
    handleCloudVariableServerChange (value) {
        this.props.dispatch(setCloudHost(value));
    }
    handleCaseSensitiveListsChange (e) {
        this.props.vm.setRuntimeOptions({
            caseSensitiveLists: e.target.checked
        });
    }
    handleUnsafeOptimisationsChange (e) {
        this.props.vm.setRuntimeOptions({
            unsafeOptimisations: e.target.checked
        });
    }
    handleRealLayerIndexesChange (e) {
        this.props.vm.renderer.useRealLayerIndexes = e.target.checked;
        this.props.vm.setRuntimeOptions({
            realLayerIndexes: e.target.checked
        });
    }
    handleStageWidthChange (value) {
        this.props.vm.setStageSize(value, this.props.customStageSize.height);
    }
    handleStageHeightChange (value) {
        this.props.vm.setStageSize(this.props.customStageSize.width, value);
    }
    handleStoreProjectOptions () {
        if (!this.state.storeThemeInProject) {
            this.props.vm.storeProjectOptions();
            return;
        }

        const theme = this.props.theme;
        if (!theme) {
            this.props.vm.storeProjectOptions();
            return;
        }

        const mistwarpTheme = (() => {
            if (theme instanceof CustomTheme) {
                return {
                    version: 1,
                    kind: 'custom',
                    data: theme.export()
                };
            }
            return {
                version: 1,
                kind: 'standard',
                data: {
                    accent: theme.accent,
                    gui: theme.gui,
                    blocks: theme.blocks,
                    menuBarAlign: theme.menuBarAlign,
                    wallpaper: theme.wallpaper,
                    fonts: theme.fonts
                }
            };
        })();

        this.props.vm.storeProjectOptions({
            mistwarpTheme
        });
    }

    handleOptimizeAnimationsChange (e) {
        this.setState({optimizeAnimations: e.target.checked});
        try {
            localStorage.setItem('mw:optimize-animations', e.target.checked);
        } catch (err) {
            // ignore
        }
    }

    handleDebugModeChange (e) {
        this.setState({debugMode: e.target.checked});
        try {
            localStorage.setItem('mw:debug-mode', e.target.checked);
        } catch (err) {
            // ignore
        }
    }

    handleShowFPSCounterChange (e) {
        this.setState({showFPSCounter: e.target.checked});
        try {
            localStorage.setItem('mw:show-fps-counter', e.target.checked);
        } catch (err) {
            // ignore
        }
    }

    handleViewCompiledModeChange (e) {
        this.setState({viewCompiledMode: e.target.checked});
        try {
            localStorage.setItem('mw:view-compiled-mode', e.target.checked);
        } catch (err) {
            // ignore
        }
    }

    handleStoreThemeInProjectChange (e) {
        this.setState({storeThemeInProject: e.target.checked});
        try {
            localStorage.setItem('mw:store-theme-in-project', e.target.checked);
        } catch (err) {
            // ignore
        }
    }

    handleSuperRefactorChange (e) {
        this.setState({superRefactor: e.target.checked});
        try {
            localStorage.setItem('mw:super-refactor', e.target.checked);
        } catch (err) {
            // ignore
        }
    }


    handleSuperRefactorNewTabChange (e) {
        this.setState({superRefactorNewTab: e.target.checked});
        try {
            localStorage.setItem('mw:super-refactor-new-tab', e.target.checked);
        } catch (err) {
            // ignore
        }
        // 通知 GUI 实时增删「代码」tab，无需刷新页面
        try {
            window.dispatchEvent(new CustomEvent('mw-super-refactor-tab-changed', {detail: {enabled: e.target.checked}}));
        } catch (err) {
            // ignore
        }
    }

    handleMultiWorkspacesChange (e) {
        this.setState({multiWorkspaces: e.target.checked});
        try {
            localStorage.setItem('mw:multi-workspaces', e.target.checked);
            window.dispatchEvent(new CustomEvent('mw-settings-changed', {
                detail: {key: 'multi-workspaces', value: e.target.checked}
            }));
        } catch (err) {
            // ignore
        }
    }

    handleHatBlockCommentReminderChange (e) {
        this.setState({hatBlockCommentReminder: e.target.checked});
        try {
            localStorage.setItem('mw:hat-block-comment-reminder', e.target.checked);
            window.dispatchEvent(new CustomEvent('mw-settings-changed', {
                detail: {key: 'hat-block-comment-reminder', value: e.target.checked}
            }));
        } catch (err) {
            // ignore
        }
    }
    handleHatReminderCheckIntervalChange (value) {
        const num = parseInt(value, 10) || 500;
        this.setState({hatReminderCheckInterval: num});
        try {
            localStorage.setItem('mw:hat-reminder-check-interval', num);
            window.dispatchEvent(new CustomEvent('mw-settings-changed', {
                detail: {key: 'hat-reminder-check-interval', value: num}
            }));
        } catch (err) {
            // ignore
        }
    }
    handleHatReminderBlockThresholdChange (value) {
        const num = parseInt(value, 10) || 10;
        this.setState({hatReminderBlockThreshold: num});
        try {
            localStorage.setItem('mw:hat-reminder-block-threshold', num);
            window.dispatchEvent(new CustomEvent('mw-settings-changed', {
                detail: {key: 'hat-reminder-block-threshold', value: num}
            }));
        } catch (err) {
            // ignore
        }
    }
    handleHatReminderCommentTextChange (value) {
        const text = value || this.props.intl.formatMessage(messages.hatReminderDefaultComment);
        this.setState({hatReminderCommentText: text});
        try {
            localStorage.setItem('mw:hat-reminder-comment-text', text);
            window.dispatchEvent(new CustomEvent('mw-settings-changed', {
                detail: {key: 'hat-reminder-comment-text', value: text}
            }));
        } catch (err) {
            // ignore
        }
    }
    handleHatReminderReset () {
        const defaults = {
            hatReminderCheckInterval: 500,
            hatReminderBlockThreshold: 10,
            hatReminderCommentText: this.props.intl.formatMessage(messages.hatReminderDefaultComment)
        };
        this.setState(defaults);
        try {
            localStorage.setItem('mw:hat-reminder-check-interval', defaults.hatReminderCheckInterval);
            localStorage.setItem('mw:hat-reminder-block-threshold', defaults.hatReminderBlockThreshold);
            localStorage.setItem('mw:hat-reminder-comment-text', defaults.hatReminderCommentText);
            window.dispatchEvent(new CustomEvent('mw-settings-changed', {
                detail: {key: 'hat-reminder-reset', value: defaults}
            }));
        } catch (err) {
            // ignore
        }
    }
    render () {
        const {
            /* eslint-disable no-unused-vars */
            onClose,
            vm,
            /* eslint-enable no-unused-vars */
            ...props
        } = this.props;
        return (
            <SettingsModalComponent
                onClose={this.props.onClose}
                onFramerateChange={this.handleFramerateChange}
                onCustomizeFramerate={this.handleCustomizeFramerate}
                onHighQualityPenChange={this.handleHighQualityPenChange}
                onInterpolationChange={this.handleInterpolationChange}
                onInfiniteClonesChange={this.handleInfiniteClonesChange}
                onRemoveFencingChange={this.handleRemoveFencingChange}
                onRemoveLimitsChange={this.handleRemoveLimitsChange}
                onWarpTimerChange={this.handleWarpTimerChange}
                onStageWidthChange={this.handleStageWidthChange}
                onStageHeightChange={this.handleStageHeightChange}
                onDisableCompilerChange={this.handleDisableCompilerChange}
                onCloudVariableServerChange={this.handleCloudVariableServerChange}
                cloudVariableServer={this.props.cloudVariableServer}
                onCaseSensitiveListsChange={this.handleCaseSensitiveListsChange}
                onRealLayerIndexesChange={this.handleRealLayerIndexesChange}
                stageWidth={this.props.customStageSize.width}
                stageHeight={this.props.customStageSize.height}
                customStageSizeEnabled={
                    this.props.customStageSize.width !== defaultStageSize.width ||
                    this.props.customStageSize.height !== defaultStageSize.height
                }
                onStoreProjectOptions={this.handleStoreProjectOptions}
                onOptimizeAnimationsChange={this.handleOptimizeAnimationsChange}
                onDebugModeChange={this.handleDebugModeChange}
                onShowFPSCounterChange={this.handleShowFPSCounterChange}
                onViewCompiledModeChange={this.handleViewCompiledModeChange}
                onStoreThemeInProjectChange={this.handleStoreThemeInProjectChange}
                onSuperRefactorChange={this.handleSuperRefactorChange}
                onSuperRefactorNewTabChange={this.handleSuperRefactorNewTabChange}
                onMultiWorkspacesChange={this.handleMultiWorkspacesChange}
                onHatBlockCommentReminderChange={this.handleHatBlockCommentReminderChange}
                hatBlockCommentReminder={this.state.hatBlockCommentReminder}
                onHatReminderCheckIntervalChange={this.handleHatReminderCheckIntervalChange}
                hatReminderCheckInterval={this.state.hatReminderCheckInterval}
                onHatReminderBlockThresholdChange={this.handleHatReminderBlockThresholdChange}
                hatReminderBlockThreshold={this.state.hatReminderBlockThreshold}
                onHatReminderCommentTextChange={this.handleHatReminderCommentTextChange}
                hatReminderCommentText={this.state.hatReminderCommentText}
                onHatReminderReset={this.handleHatReminderReset}
                optimizeAnimations={this.state.optimizeAnimations}
                debugMode={this.state.debugMode}
                showFPSCounter={this.state.showFPSCounter}
                viewCompiledMode={this.state.viewCompiledMode}
                storeThemeInProject={this.state.storeThemeInProject}
                superRefactor={this.state.superRefactor}
                superRefactorNewTab={this.state.superRefactorNewTab}
                multiWorkspaces={this.state.multiWorkspaces}
                tabStyle={this.state.tabStyle}
                onTabStyleChange={this.handleTabStyleChange}
                tabLooks={this.state.tabLooks}
                onTabLooksChange={this.handleTabLooksChange}
                windowStyle={this.state.windowStyle}
                onWindowStyleChange={this.handleWindowStyleChange}
                squareStageCorners={this.state.squareStageCorners}
                onSquareStageCornersChange={this.handleSquareStageCornersChange}
                hideExtensionButton={this.state.hideExtensionButton}
                onHideExtensionButtonChange={this.handleHideExtensionButtonChange}
                hideOperatorArrows={this.state.hideOperatorArrows}
                onHideOperatorArrowsChange={this.handleHideOperatorArrowsChange}
                hideDeleteButton={this.state.hideDeleteButton}
                onHideDeleteButtonChange={this.handleHideDeleteButtonChange}
                hideBackpack={this.state.hideBackpack}
                onHideBackpackChange={this.handleHideBackpackChange}
                windowAnimation={this.state.windowAnimation}
                onWindowAnimationChange={this.handleWindowAnimationChange}
                enableStageResize={this.state.enableStageResize}
                onEnableStageResizeChange={this.handleEnableStageResizeChange}
                unclipPalette={this.state.unclipPalette}
                onUnclipPaletteChange={this.handleUnclipPaletteChange}
                vanillaPalette={this.state.vanillaPalette}
                onVanillaPaletteChange={this.handleVanillaPaletteChange}
                theme={this.props.theme}
                {...props}
            />
        );
    }
}

UsernameModal.propTypes = {
    intl: intlShape,
    onClose: PropTypes.func,
    vm: PropTypes.shape({
        renderer: PropTypes.shape({
            setUseHighQualityRender: PropTypes.func
        }),
        setFramerate: PropTypes.func,
        setCompilerOptions: PropTypes.func,
        setInterpolation: PropTypes.func,
        setRuntimeOptions: PropTypes.func,
        setStageSize: PropTypes.func,
        storeProjectOptions: PropTypes.func
    }),
    isEmbedded: PropTypes.bool,
    framerate: PropTypes.number,
    highQualityPen: PropTypes.bool,
    interpolation: PropTypes.bool,
    infiniteClones: PropTypes.bool,
    removeFencing: PropTypes.bool,
    removeLimits: PropTypes.bool,
    warpTimer: PropTypes.bool,
    customStageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number
    }),
    disableCompiler: PropTypes.bool,
    caseSensitiveLists: PropTypes.bool,
    realLayerIndexes: PropTypes.bool,
    theme: PropTypes.any
};

const mapStateToProps = state => ({
    vm: state.scratchGui.vm,
    isEmbedded: state.scratchGui.mode.isEmbedded,
    framerate: state.scratchGui.tw.framerate,
    highQualityPen: state.scratchGui.tw.highQualityPen,
    interpolation: state.scratchGui.tw.interpolation,
    infiniteClones: state.scratchGui.tw.runtimeOptions.maxClones === Infinity,
    removeFencing: !state.scratchGui.tw.runtimeOptions.fencing,
    removeLimits: !state.scratchGui.tw.runtimeOptions.miscLimits,
    warpTimer: state.scratchGui.tw.compilerOptions.warpTimer,
    disableCompiler: !state.scratchGui.tw.compilerOptions.enabled,
    cloudVariableServer: state.scratchGui.tw.cloudHost,
    customStageSize: state.scratchGui.customStageSize,
    // Handle possible undefined value for caseSensitiveLists
    caseSensitiveLists: !!state.scratchGui.tw.runtimeOptions.caseSensitiveLists,
    realLayerIndexes: !!state.scratchGui.tw.runtimeOptions.realLayerIndexes,
    theme: state.scratchGui.theme?.theme
});

const mapDispatchToProps = dispatch => ({
    onClose: () => dispatch(closeSettingsModal()),
    dispatch
});

export default injectIntl(connect(
    mapStateToProps,
    mapDispatchToProps
)(UsernameModal));
