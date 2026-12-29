import React, {useEffect, useRef, useState, useCallback} from 'react';
import {makeT} from '../../lib/mw/mw-l10n.js';
import {createRWEngine} from '../../lib/mw/rw-worktree.js';

// 纯 DOM 终端，无 CDN 依赖。
// 命令集遵循《rw 编辑器命令规范 v2》：rw open / index / cd / tree / target /
// sprite create / costume add / file create / dir create /
// read / edit / seg / val / save / search / status / diff / undo / help。
// 同时把 engine.llmApi 暴露到 window.RW_TERMINAL_API，供 Remix 模式下 LLM 直接调用。

const T = makeT({
    outputTruncated: {en: '... (output truncated)', 'zh-cn': '... (输出已截断)', geng: '... (输出太长砍了)', wenyan: '…（输出已裁）'},
    historyHint: {en: "Tip: press ↑/↓ to browse history, press Enter to run. Type 'rw help' for commands.",
        'zh-cn': '提示：↑/↓ 浏览历史，输入后按回车执行。输入 rw help 查看命令。',
        geng: '提示：↑/↓ 翻历史，回车就跑。输 rw help 看命令。',
        wenyan: '示：↑/↓ 览其史，录毕按回车行之。录 rw help 以观诸令。'},
    cmdNotFound: {en: 'Command not found: {cmd}', 'zh-cn': '命令未找到: {cmd}', geng: '没这命令: {cmd}', wenyan: '未得其令: {cmd}'},
    cmdHelpHint: {en: "Type 'rw help' to see available commands.", 'zh-cn': "输入 'rw help' 查看可用命令。", geng: "输个 'rw help' 看有啥命令。", wenyan: "录 'rw help' 以观可用之令。"},
    ready: {en: "Terminal ready. Type 'rw index', 'rw target list', 'rw sprite create <name>', 'rw file create <dir> <name>' or 'rw dir create <dir> <name>'; 'rw help' for commands.",
        'zh-cn': '终端就绪。输入 rw index 建索引，rw target list 查看角色，rw sprite create <角色名> 创建角色，rw file create <目录> <文件名> 创建文件，rw dir create <父目录> <文件夹名> 创建文件夹，rw help 查看命令。',
        geng: '终端就绪嗷。输 rw index 建索引，rw sprite create <角色名> 造角色，rw file create <目录> <文件名> 建文件，rw dir create <父目录> <文件夹名> 建文件夹，rw help 看命令。',
        wenyan: '终端备矣。录 rw index 以立索引，rw sprite create <名> 以造角色，rw file create <目录> <文件名> 以立档，rw dir create <父目录> <文件夹名> 以建目录，录 rw help 以观诸令。'},
    openTerminalTitle: {en: ' - Open the terminal window', 'zh-cn': ' - 打开终端窗口', geng: ' - 开个终端嗷', wenyan: ' - 启终端之窗'}
});

const MAX_OUTPUT = 12000;
const truncate = text => {
    const s = String(text == null ? '' : text);
    return s.length > MAX_OUTPUT ? s.slice(0, MAX_OUTPUT) + '\n' + T('outputTruncated') : s;
};

const lineColor = cls => {
    switch (cls) {
    case 'error': return '#f14c4c';
    case 'ok': return '#4ec9b0';
    case 'cmd': return '#569cd6';
    case 'warn': return '#e5e510';
    default: return '#d4d4d4';
    }
};

const TerminalPanel = () => {
    const [lines, setLines] = useState([]);
    const [input, setInput] = useState('');
    const listRef = useRef(null);
    const inputRef = useRef(null);
    const idRef = useRef(0);
    const historyRef = useRef([]);
    const historyIndexRef = useRef(0);
    const engineRef = useRef(null);

    if (!engineRef.current) {
        if (!window.RW_TERMINAL_ENGINE) {
            window.RW_TERMINAL_ENGINE = createRWEngine({
                getVm: () => {
                    try {
                        const store = window.ReduxStore;
                        return store && store.getState().scratchGui.vm;
                    } catch (e) {
                        return null;
                    }
                }
            });
        }
        engineRef.current = window.RW_TERMINAL_ENGINE;
        // 暴露给 Remix 模式 / LLM 调用
        window.RW_TERMINAL_API = engineRef.current.llmApi;
    }

    const scrollToBottom = useCallback(() => {
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, []);

    const appendLines = useCallback(newLines => {
        setLines(prev => {
            const next = [...prev, ...newLines];
            if (next.length > 600) next.splice(0, next.length - 600);
            return next;
        });
    }, []);

    const runCommand = useCallback(rawLine => {
        const trimmed = rawLine.trim();
        if (trimmed) {
            historyRef.current.push(trimmed);
            if (historyRef.current.length > 100) historyRef.current.shift();
        }
        historyIndexRef.current = historyRef.current.length;

        const makeCtx = () => ({
            writeln: (text = '', cls = 'info') => {
                idRef.current += 1;
                appendLines([{id: `line-${idRef.current}`, text: truncate(text), cls}]);
            },
            clear: () => setLines([])
        });
        const ctx = makeCtx();
        ctx.writeln(`remixwarp$ ${rawLine}`, 'cmd');
        if (!trimmed) return;

        const emit = result => {
            if (!result) return;
            if (result.clear) {
                setLines([]);
                return;
            }
            (result.lines || []).forEach(l => {
                const text = typeof l === 'string' ? l : l.text;
                const cls = typeof l === 'string' ? 'info' : l.cls;
                ctx.writeln(text, cls || (result.status === 200 ? 'info' : 'error'));
            });
        };

        try {
            const r = engineRef.current.exec(trimmed);
            if (r && typeof r.then === 'function') r.then(emit).catch(e => ctx.writeln(String(e), 'error'));
            else emit(r);
        } catch (e) {
            ctx.writeln(String(e), 'error');
        }
    }, [appendLines]);

    useEffect(() => {
        const banner = [
            {id: `line-${++idRef.current}`, text: '=== RemixWarp Terminal (rw v2) ===', cls: 'ok'},
            {id: `line-${++idRef.current}`, text: T('ready'), cls: 'ok'},
            {id: `line-${++idRef.current}`, text: '', cls: 'info'}
        ];
        setLines(banner);
        if (inputRef.current) inputRef.current.focus();
        return () => {
            // 引擎全局共享，面板卸载时保留工作树与 LLM API，避免切换界面丢失状态
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const onAgentCommand = e => {
            const d = e && e.detail;
            if (!d || !d.command) return;
            const head = {id: `line-${++idRef.current}`, text: `[AI] remixwarp$ ${d.command}`, cls: 'cmd'};
            const rest = (d.lines || []).map(text => ({
                id: `line-${++idRef.current}`,
                text: truncate(text),
                cls: d.status === 200 ? 'info' : 'error'
            }));
            appendLines([head, ...rest]);
        };
        window.addEventListener('rw-agent-command', onAgentCommand);
        return () => window.removeEventListener('rw-agent-command', onAgentCommand);
    }, [appendLines]);

    useEffect(() => {
        scrollToBottom();
    }, [lines, scrollToBottom]);

    const handleKeyDown = e => {
        if (e.key === 'Enter') {
            e.preventDefault();
            runCommand(input);
            setInput('');
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            const h = historyRef.current;
            if (h.length > 0) {
                historyIndexRef.current = Math.max(0, historyIndexRef.current - 1);
                setInput(h[historyIndexRef.current] || '');
            }
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            const h = historyRef.current;
            if (h.length > 0) {
                historyIndexRef.current = Math.min(h.length, historyIndexRef.current + 1);
                setInput(h[historyIndexRef.current] || '');
            }
        }
    };

    return (
        <div
            style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                background: '#1e1e1e',
                color: '#d4d4d4',
                boxSizing: 'border-box',
                fontFamily: 'Consolas, "Courier New", monospace',
                fontSize: 13,
                lineHeight: 1.4
            }}
            onClick={e => {
                const sel = window.getSelection();
                if (sel && sel.toString().length > 0) return;
                if (inputRef.current) inputRef.current.focus();
            }}
        >
            <div
                ref={listRef}
                style={{
                    flex: '1 1 auto',
                    minHeight: 0,
                    overflowY: 'auto',
                    padding: '6px 8px',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    cursor: 'text',
                    userSelect: 'text',
                    WebkitUserSelect: 'text',
                    MozUserSelect: 'text',
                    msUserSelect: 'text'
                }}
            >
                {lines.map(line => (
                    <div key={line.id} style={{color: lineColor(line.cls)}}>{line.text}</div>
                ))}
            </div>
            <div
                style={{
                    flex: '0 0 auto',
                    display: 'flex',
                    alignItems: 'center',
                    padding: '2px 8px 6px',
                    borderTop: '1px solid #333'
                }}
            >
                <span style={{color: '#4ec9b0', marginRight: 6, flex: '0 0 auto'}}>remixwarp$</span>
                <input
                    ref={inputRef}
                    value={input}
                    onChange={e => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    spellCheck={false}
                    autoComplete="off"
                    style={{
                        flex: '1 1 auto',
                        background: 'transparent',
                        border: 'none',
                        outline: 'none',
                        color: '#d4d4d4',
                        fontFamily: 'inherit',
                        fontSize: 'inherit',
                        lineHeight: 'inherit',
                        padding: 0
                    }}
                />
            </div>
        </div>
    );
};

export default TerminalPanel;
