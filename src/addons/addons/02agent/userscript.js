import React from 'react';
import ReactDOM from 'react-dom';
import Agent from './index.tsx';
import {createRWEngine} from '../../../lib/mw/rw-worktree.js';
import WindowManager from '../../window-system/window-manager.js';

// 本插件同步自 02engine/scratch-gui 的 02agent（02A 政策插件）。
// 浮动 Launcher 固定在页面右下角；对话界面使用本编辑器窗口引擎（WindowManager）。
// 模式在 02Agent 对话窗口内配置，写 rw:editorMode 并派发 rw-editor-mode-change。

const WINDOW_ID = 'rw-02agent-window';

const getEditorMode = () => {
    try {
        const mode = localStorage.getItem('rw:editorMode') || '02';
        return mode === 'remix' || mode === 'remix-lite' ? mode : '02';
    } catch (e) {
        return '02';
    }
};

// Remix 模式下 LLM 通过 RW_LLM_BRIDGE / RW_TERMINAL_API 直接调用 rw 终端，
// 读写 rw 工作树文件、切换角色/背景、修改积木 XML 或追加积木 XML。
const ensureRWEngine = () => {
    if (window.RW_TERMINAL_ENGINE) return window.RW_TERMINAL_ENGINE;
    const engine = createRWEngine({
        getVm: () => {
            try {
                const store = window.ReduxStore;
                return store && store.getState().scratchGui.vm;
            } catch (e) {
                return null;
            }
        }
    });
    window.RW_TERMINAL_ENGINE = engine;
    window.RW_TERMINAL_API = engine.llmApi;
    return engine;
};

const AgentHost = ({addonApi}) => {
    const addon = addonApi.addon;
    const vm = addon.tab.traps.vm;
    const [workspace, setWorkspace] = React.useState(() => addon.tab.traps.getWorkspace() || null);
    const getEditorThemeMode = React.useCallback(() => {
        const theme = addon.tab.redux?.state?.scratchGui?.theme?.theme;
        return typeof theme?.isDark === 'function' && theme.isDark() ? 'dark' : 'light';
    }, [addon]);
    const [editorThemeMode, setEditorThemeMode] = React.useState(getEditorThemeMode);

    React.useEffect(() => {
        let disposed = false;
        addon.tab.traps.getBlockly().then(ScratchBlocks => {
            if (disposed) return;
            if (!window.Blockly) window.Blockly = ScratchBlocks;
            if (!window.ScratchBlocks) window.ScratchBlocks = ScratchBlocks;
            setWorkspace(addon.tab.traps.getWorkspace() || ScratchBlocks.getMainWorkspace?.() || null);
        }).catch(error => {
            console.error('[02Agent] Failed to initialize Blockly hooks', error);
        });
        return () => {
            disposed = true;
        };
    }, [addon]);

    React.useEffect(() => {
        const redux = addon.tab.redux;
        if (!redux) return undefined;
        redux.initialize?.();
        const handleStateChanged = () => setEditorThemeMode(getEditorThemeMode());
        redux.addEventListener?.('statechanged', handleStateChanged);
        handleStateChanged();
        return () => redux.removeEventListener?.('statechanged', handleStateChanged);
    }, [addon, getEditorThemeMode]);

    return <Agent vm={vm} workspace={workspace} editorThemeMode={editorThemeMode} />;
};

const openAgentWindow = () => {
    const win = WindowManager.getWindow(WINDOW_ID);
    if (win) {
        win.show().bringToFront();
        return;
    }
    window.dispatchEvent(new CustomEvent('rw-02agent-open'));
};

const toggleAgentWindow = () => {
    const win = WindowManager.getWindow(WINDOW_ID);
    if (win && !win.isClosed()) {
        win.close();
        return;
    }
    openAgentWindow();
};

export default addonApi => {
    const addon = addonApi.addon;
    const vm = addon.tab.traps.vm;
    if (!vm) {
        console.warn('[02Agent] VM is not ready, skipping mount');
        return;
    }

    // 供「工具 → 各种小工具 → 02Agent」菜单项启动自由窗口
    window.RW02Agent = {
        open: openAgentWindow,
        toggle: toggleAgentWindow,
        close: () => {
            const win = WindowManager.getWindow(WINDOW_ID);
            if (win) win.close();
        }
    };

    // 固定宿主：让 02Agent 自带的浮动 AI 按钮（Launcher）显示在页面上
    const existing = document.querySelector('[data-sa-id="addon-02agent"]');
    if (existing) {
        ReactDOM.unmountComponentAtNode(existing);
        existing.remove();
    }
    const host = document.createElement('div');
    host.id = 'gandi-plugins-wrapper';
    host.dataset.saId = 'addon-02agent';
    Object.assign(host.style, {
        position: 'fixed',
        right: '16px',
        top: '48px',
        zIndex: 2147483647,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        pointerEvents: 'none'
    });
    document.body.appendChild(host);
    ReactDOM.render(<AgentHost addonApi={addonApi} />, host);

    const onModeChange = e => {
        const mode = (e && e.detail) || getEditorMode();
        if (mode === '02') openAgentWindow();
        if (mode === 'remix' || mode === 'remix-lite') {
            ensureRWEngine();
            const api = () => window.RW_TERMINAL_API || null;
            window.RW_LLM_BRIDGE = {
                terminal: api,
                exec: cmd => api() && api().exec(cmd),
                getState: () => api() && api().getState(),
                readFile: path => api() && api().readFile(path),
                writeFile: (path, content) => api() && api().writeFile(path, content),
                listFiles: () => api() && api().listFiles(),
                setTarget: name => api() && api().setTarget(name),
                updateTargetXml: (name, xml) => api() && api().updateTargetXml(name, xml),
                appendBlockXml: (name, xml) => api() && api().appendBlockXml(name, xml),
                save: () => api() && api().save()
            };
        } else {
            delete window.RW_LLM_BRIDGE;
        }
    };
    window.addEventListener('rw-editor-mode-change', onModeChange);
    onModeChange({detail: getEditorMode()});

    addon.self.addEventListener('disabled', () => {
        window.removeEventListener('rw-editor-mode-change', onModeChange);
        ReactDOM.unmountComponentAtNode(host);
        host.remove();
        const win = WindowManager.getWindow(WINDOW_ID);
        if (win) win.close();
        delete window.RW_LLM_BRIDGE;
        delete window.RW02Agent;
    });
};
