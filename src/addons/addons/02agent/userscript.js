import React from 'react';
import ReactDOM from 'react-dom';
import WindowManager from '../../window-system/window-manager.js';
import Agent from './index.tsx';
import {createRWEngine} from '../../../lib/mw/rw-worktree.js';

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

// 本插件同步自 02engine/scratch-gui 的 02agent（02A 政策插件），
// 窗口承载改用当前编辑器的窗口引擎（WindowManager），并支持 02 / remix 模式。

const WINDOW_ID = 'rw-02agent-window';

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

const getEditorMode = () => {
    try {
        return localStorage.getItem('rw:editorMode') || 'default';
    } catch (e) {
        return 'default';
    }
};

export default addonApi => {
    const addon = addonApi.addon;
    const vm = addon.tab.traps.vm;
    if (!vm) {
        console.warn('[02Agent] VM is not ready, skipping mount');
        return;
    }

    const openAgentWindow = () => {
        const existing = WindowManager.getWindow(WINDOW_ID);
        if (existing) {
            existing.show().bringToFront();
            return;
        }
        const host = document.createElement('div');
        host.id = 'gandi-plugins-wrapper';
        host.dataset.saId = 'addon-02agent';
        Object.assign(host.style, {
            width: '100%', height: '100%', boxSizing: 'border-box',
            display: 'flex', flexDirection: 'column', overflow: 'auto'
        });

        const win = WindowManager.createWindow({
            id: WINDOW_ID,
            title: '02Agent · 02A 政策助手',
            width: 460,
            height: 680,
            minWidth: 360,
            minHeight: 380,
            className: 'rw-02agent-window',
            onClose: () => {
                ReactDOM.unmountComponentAtNode(host);
                host.remove();
            }
        });
        win.setContent(host);
        win.center();
        win.show();
        ReactDOM.render(<AgentHost addonApi={addonApi} />, host);
    };

    // 注册模式切换监听：02 模式打开助手窗口；remix 模式暴露终端 LLM 桥接
    const onModeChange = e => {
        const mode = (e && e.detail) || getEditorMode();
        if (mode === '02') openAgentWindow();
        if (mode === 'remix') {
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

    // 在工具菜单栏注入打开入口（与 Terminal 插件一致的注入策略）
    const injectMenuEntry = () => {
        const allMenuUls = document.querySelectorAll('ul[class*="menu_menu"]');
        let toolsMenuUl = null;
        for (const ul of allMenuUls) {
            if (ul.textContent.includes('添加扩展') || ul.textContent.includes('Extension Library')) {
                toolsMenuUl = ul;
                break;
            }
        }
        if (!toolsMenuUl || toolsMenuUl.querySelector('.sa-02agent-menu-item')) return;
        const li = document.createElement('li');
        li.className = addon.tab.scratchClass('menu_menu-item', 'menu_hoverable', {
            others: 'sa-02agent-menu-item'
        });
        const label = document.createElement('span');
        label.textContent = '02Agent';
        li.appendChild(label);
        li.addEventListener('click', e => {
            e.stopPropagation();
            openAgentWindow();
            document.body.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
            document.body.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
        });
        toolsMenuUl.appendChild(li);
    };
    const observer = new MutationObserver(injectMenuEntry);
    observer.observe(document.body, {childList: true, subtree: true});
    injectMenuEntry();

    onModeChange({detail: getEditorMode()});

    addon.self.addEventListener('disabled', () => {
        observer.disconnect();
        window.removeEventListener('rw-editor-mode-change', onModeChange);
        const win = WindowManager.getWindow(WINDOW_ID);
        if (win) win.close();
        delete window.RW_LLM_BRIDGE;
    });
};
