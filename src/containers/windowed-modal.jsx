import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import ReactDOM from 'react-dom';
import {connect, Provider} from 'react-redux';
import {FormattedMessage, IntlProvider} from 'react-intl';

import WindowManager from '../addons/window-system/window-manager';
import Box from '../components/box/box.jsx';
import './windowed-modal.css';

class WindowedModal extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'addEventListeners',
            'removeEventListeners',
            'handlePopState',
            'pushHistory',
            'handleWindowClose',
            'handleWindowMinimize',
            'handleWindowMove',
            'handleWindowResize',
            'scheduleBlocklyWidgetReposition'
        ]);
        this.window = null;
        this.contentContainer = null;
        this.createdWindow = false;
        this.windowId = this.props.id || 'modal-window';
        this.blocklyWidgetRepositionRaf_ = null;
        // 不再区分移动/桌面 UA — 所有设备统一走浮动窗口：可拖动、可
        // 调整大小、三个控制按钮齐全（最小化 / 最大化 / 关闭）。viewport
        // 过小时 createWindow() 里的 padding + minWidth/minHeight 收缩
        // 逻辑会保证初始尺寸不撑出屏幕，但窗口仍保持自由浮动。
        this.addEventListeners();
    }
    
    componentDidMount () {
        if (this.props.visible === false) {
            return;
        }
        // 所有设备统一走 WindowManager.AddonWindow —— 不再有 mobile 的
        // 内联全屏短路。mobile 端 auto-maximize 放在 createWindow 里做。
        this.createWindow();
        // Add a history event only if it's not currently for our modal. This
        // avoids polluting the history with many entries. We only need one.
        this.pushHistory(this.id, (history.state === null || history.state !== this.id));

        if (this.window) {
            this.window.show();
        }

        this.resizeToContentIfNeeded();
    }
    
    componentDidUpdate (prevProps) {
        // 所有设备统一走 WindowManager.AddonWindow。移除 mobile 的
        // 内联全屏短路，让下面 show/hide 逻辑对所有 UA 生效。
        // Handle visibility changes
        if (this.props.visible !== prevProps.visible) {
            if (this.props.visible && !this.window) {
                // Modal should be visible but window doesn't exist - create it
                this.createWindow();
                this.pushHistory(this.id, (history.state === null || history.state !== this.id));
            } else if (!this.props.visible && this.window) {
                // Modal should be hidden but window exists - hide it
                if (!this.window.isDestroying) {
                    this.window.hide();
                }
                return;
            }
        }
        
        // Show/hide window based on visibility
        if (this.window) {
            if (this.props.visible === false) {
                // If the window is already being destroyed (its close button
                // was clicked), the closing animation is in progress and the
                // element will be removed by the window system — don't hide it
                // again here or we'd cancel that removal.
                if (!this.window.isDestroying) {
                    this.window.hide();
                }
            } else {
                this.window.show();
            }
        }
        
        // Update content if window exists
        if (this.window && this.contentContainer) {
            // React will handle rendering through the portal
        }

        this.resizeToContentIfNeeded();
    }

    componentWillUnmount () {
        this.removeEventListeners();
        // 所有设备统一走 WindowManager.AddonWindow，mobile 也要清理
        if (this.blocklyWidgetRepositionRaf_) {
            window.cancelAnimationFrame(this.blocklyWidgetRepositionRaf_);
            this.blocklyWidgetRepositionRaf_ = null;
        }
        if (this.window && this.createdWindow) {
            if (!this.window.isDestroying) {
                this.window.hide();
            }
        }
    }

    scheduleBlocklyWidgetReposition () {
        if (this.blocklyWidgetRepositionRaf_) return;

        this.blocklyWidgetRepositionRaf_ = window.requestAnimationFrame(() => {
            this.blocklyWidgetRepositionRaf_ = null;
            const ScratchBlocks = window.ScratchBlocks;
            if (!ScratchBlocks || !ScratchBlocks.WidgetDiv) return;
            if (typeof ScratchBlocks.WidgetDiv.isVisible === 'function' && !ScratchBlocks.WidgetDiv.isVisible()) return;

            try {
                // FieldTextInput positions itself with extra alignment logic in resizeEditor_.
                // Calling it keeps the editor's left/top correct when the modal window moves.
                const owner = ScratchBlocks.WidgetDiv.owner_;
                if (owner && typeof owner.resizeEditor_ === 'function') {
                    owner.resizeEditor_();
                } else if (typeof ScratchBlocks.WidgetDiv.repositionForWindowResize === 'function') {
                    ScratchBlocks.WidgetDiv.repositionForWindowResize();
                }
            } catch (e) {
                // Never allow a reposition failure to break window dragging.
            }
        });
    }

    handleWindowMove () {
        this.scheduleBlocklyWidgetReposition();
    }

    handleWindowResize () {
        this.scheduleBlocklyWidgetReposition();
    }

    resizeToContentIfNeeded () {
        if (!this.window || !this.contentContainer) return;
        if (this.props.id !== 'mwProjectThemeModal') return;

        window.requestAnimationFrame(() => {
            if (!this.window || !this.contentContainer) return;

            const headerHeight = this.window.headerElement ? this.window.headerElement.offsetHeight : 0;
            const contentHeight = this.contentContainer.scrollHeight;
            const desiredHeight = Math.max(0, headerHeight + contentHeight);

            if (!desiredHeight || !Number.isFinite(desiredHeight)) return;

            this.window.height = desiredHeight;
            this.window.element.style.height = `${desiredHeight}px`;

            this.window.minHeight = desiredHeight;
            this.window.maxHeight = desiredHeight;
        });
    }
    
    createWindow () {
        // Prevent creating duplicate windows
        if (this.window) {
            return;
        }

        const windowId = this.props.id || 'modal-window';
        this.windowId = windowId;

        // If a previous window with the same id is still registered, destroy it
        // before creating a new one. Reusing a stale window leaves the modal empty
        // because its React portal was torn down when the component unmounted.
        const existingWindow = WindowManager.getWindow(windowId);
        if (existingWindow) {
            try {
                // 清空旧窗口的 onClose，避免关闭残留窗口时触发 onRequestClose，
                // 从而误把刚刚打开的新窗口状态（visible）关掉导致“弹出后立即关闭”。
                existingWindow.onClose = () => {};
                existingWindow.close();
            } catch (e) {
                // Ignore errors from closing an already-closing window
            }
        }

        const {
            id,
            contentLabel,
            className = '',
            fullScreen = false
        } = this.props;

        // Determine window size based on content type
        let width = this.props.width || 600;
        let height = this.props.height || 500;
        let minWidth = this.props.minWidth || 400;
        let minHeight = this.props.minHeight || 300;
        const resizable = this.props.resizable !== false;
        const maximizable = this.props.maximizable !== false;
        const maxWidth = this.props.maxWidth || null;
        const maxHeight = this.props.maxHeight || null;

        // 所有设备统一视口约束 + 居中定位，保证 modal 不超出屏幕、
        // 且不是随机飘在左上角。移动端尤其需要：props.width 通常是
        // 600-900px，而手机视口可能只有 375px。
        const padding = 24;
        // WebView / 页面刚加载时 innerWidth/innerHeight 可能还是 0，直接相减会得到
        // 负数尺寸，窗口会退化成一条没有标题栏的长条。给一个兜底下限。
        const maxW = Math.max(280, window.innerWidth - padding);
        const maxH = Math.max(240, window.innerHeight - padding);
        if (fullScreen) {
            width = Math.min(1200, maxW);
            height = Math.min(800, maxH);
        } else {
            width = Math.min(width, maxW);
            height = Math.min(height, maxH);
        }
        // 视口过小时也允许 minWidth/minHeight 收缩，避免硬性 400px 下限
        // 把移动端 modal 撑出屏幕。
        minWidth = Math.min(minWidth, width);
        minHeight = Math.min(minHeight, height);

        const x = Math.max(0, Math.round((window.innerWidth - width) / 2));
        const y = Math.max(0, Math.round((window.innerHeight - height) / 2));
        // 所有设备一视同仁 — 由调用方 props.minimizable 控制，默认 true。
        // 移动端也保留最小化按钮，让窗口系统的三键统一。
        const minimizable = this.props.minimizable !== false;

        this.window = WindowManager.createWindow({
            id: windowId,
            title: typeof contentLabel === 'string' ? contentLabel : 'Dialog',
            width,
            height,
            x,
            y,
            minWidth,
            minHeight,
            maxWidth,
            maxHeight,
            resizable,
            minimizable,
            maximizable,
            closable: true,
            className: `modal-window ${className}`,
            modal: true,
            alwaysOnTop: id === 'unknownPlatformModal',
            destroyOnMinimize: true,
            onClose: this.handleWindowClose,
            onMinimize: this.handleWindowMinimize,
            onMove: this.handleWindowMove,
            onResize: this.handleWindowResize
        });
        this.createdWindow = true;

        // 不再在移动端 auto-maximize。所有设备默认显示居中浮动尺寸，
        // 用户需要全屏时自己点最大化按钮。
        
        // Create content container with modal styling
        this.contentContainer = document.createElement('div');
        this.contentContainer.className = 'modal-window-content windowed-modal-content';
        this.contentContainer.style.cssText = `
            height: 100%;
            max-height: 100%;
            display: flex;
            flex-direction: column;
            font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
            background: var(--ui-modal-background, #fff);
            color: var(--ui-modal-foreground, var(--text-primary, #333));
            overflow: hidden;
            min-height: 0;
        `;

        if (id === 'mwProjectThemeModal') {
            this.contentContainer.style.height = 'auto';
            this.contentContainer.style.maxHeight = 'none';
            this.contentContainer.style.overflow = 'visible';
        }
        
        this.window.setContent(this.contentContainer);
        this.forceUpdate(); // Force re-render now that container is available
        // Don't auto-show here, let componentDidUpdate handle visibility
    }
    
    renderContent () {
        if (!this.contentContainer) return null;
        
        const {
            children,
            headerImage,
            headerActions,
            contentLabel,
            onHelp,
            isRtl,
            showHeader = false,
            locale,
            messages
        } = this.props;
        
        const modalContent = React.createElement(
            Box,
            {
                dir: isRtl ? 'rtl' : 'ltr',
                direction: 'column',
                grow: 1,
                style: {
                    height: '100%',
                    overflow: 'hidden'
                }
            },
            // Header (only if showHeader is true)
            showHeader && React.createElement(
                'div',
                {
                    style: {
                        display: 'flex',
                        alignItems: 'center',
                        padding: '1rem',
                        borderBottom: '1px solid var(--ui-tertiary, #ccc)',
                        background: 'var(--ui-secondary, #f8f8f8)',
                        flexShrink: 0
                    }
                },
                // Help button
                onHelp && React.createElement(
                    'button',
                    {
                        onClick: onHelp,
                        style: {
                            marginRight: '1rem',
                            padding: '0.5rem',
                            background: 'transparent',
                            border: 'none',
                            cursor: 'pointer'
                        }
                    },
                    React.createElement(FormattedMessage, {
                        defaultMessage: 'Help',
                        description: 'Help button in modal',
                        id: 'gui.modal.help'
                    })
                ),
                // Header image
                headerImage && React.createElement('img', {
                    src: headerImage,
                    style: {marginRight: '1rem', maxHeight: '24px'},
                    draggable: false
                }),
                // Title
                React.createElement(
                    'div',
                    {
                        style: {
                            flex: 1,
                            fontSize: '1.1rem',
                            fontWeight: 'bold'
                        }
                    },
                    typeof contentLabel === 'string' ? contentLabel : contentLabel
                ),
                // 标题栏右侧自定义操作（例如设置按钮）
                headerActions && React.createElement(
                    'div',
                    {
                        style: {
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            marginLeft: '1rem',
                            flexShrink: 0
                        }
                    },
                    headerActions
                )
            ),
            // Content
            React.createElement(
                'div',
                {
                    style: {
                        flex: 1,
                        overflow: 'hidden',
                        minHeight: 0,
                        height: '100%',
                        maxHeight: '100%',
                        padding: '0',
                        position: 'relative',
                        display: 'flex',
                        flexDirection: 'column'
                    }
                },
                children
            )
        );
        
        // Wrap the content with both Redux Provider and IntlProvider to provide full context
        const wrappedContent = React.createElement(
            Provider,
            {
                store: this.props.store
            },
            React.createElement(
                IntlProvider,
                {
                    locale: locale || 'en',
                    messages: messages || {}
                },
                modalContent
            )
        );
        
        // Use React portal to render content into the window container
        return ReactDOM.createPortal(wrappedContent, this.contentContainer);
    }
    
    handleWindowClose = () => {
        // Notify the parent first so Redux state can be updated while the
        // window reference is still available for cleanup in componentWillUnmount.
        if (this.props.onRequestClose) {
            this.props.onRequestClose();
        }

        this.contentContainer = null;
        this.createdWindow = false;
        this.window = null;
    };

    handleWindowMinimize = () => {
        this.contentContainer = null;
        this.createdWindow = false;
        this.window = null;
    };
    
    addEventListeners () {
        window.addEventListener('popstate', this.handlePopState);
    }
    
    removeEventListeners () {
        window.removeEventListener('popstate', this.handlePopState);
    }
    
    handlePopState () {
        // Whenever someone navigates, we want to be closed
        this.props.onRequestClose();
    }
    
    get id () {
        return `modal-${this.props.id}`;
    }
    
    pushHistory (state, push) {
        if (push) return history.pushState(state, this.id, null);
        history.replaceState(state, this.id, null);
    }

    render () {
        // 所有设备统一通过 WindowManager.AddonWindow portal 渲染。
        // 旧的 renderInlineMobile 内联全屏分支已整体移除 —— 移动端
        // 现在和桌面端共用同一套浮动窗口外壳。
        if (this.contentContainer) {
            return this.renderContent();
        }
        return null;
    }
}

WindowedModal.propTypes = {
    id: PropTypes.string.isRequired,
    isRtl: PropTypes.bool,
    onRequestClose: PropTypes.func,
    children: PropTypes.node,
    className: PropTypes.string,
    contentLabel: PropTypes.oneOfType([
        PropTypes.string,
        PropTypes.object
    ]).isRequired,
    fullScreen: PropTypes.bool,
    headerImage: PropTypes.string,
    headerActions: PropTypes.node,
    onHelp: PropTypes.func,
    showHeader: PropTypes.bool,
    visible: PropTypes.bool,
    locale: PropTypes.string,
    messages: PropTypes.object,
    store: PropTypes.object.isRequired,
    width: PropTypes.number,
    height: PropTypes.number,
    resizable: PropTypes.bool,
    maximizable: PropTypes.bool,
    minWidth: PropTypes.number,
    minHeight: PropTypes.number,
    maxWidth: PropTypes.number,
    maxHeight: PropTypes.number
};

const mapStateToProps = state => ({
    isRtl: state.locales.isRtl,
    locale: state.locales.locale,
    messages: state.locales.messages
});

const ConnectedWindowedModal = connect(
    mapStateToProps
)(WindowedModal);

// Wrapper component to access store from context
const WindowedModalWithStore = (props, context) => (
    <ConnectedWindowedModal
        {...props}
        store={context.store}
    />
);

WindowedModalWithStore.contextTypes = {
    store: PropTypes.object
};

export default WindowedModalWithStore;
