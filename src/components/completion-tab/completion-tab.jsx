import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import PropTypes from 'prop-types';
import {makeT} from '../../lib/mw/mw-l10n.js';
import ScratchBlocks from '@remixwarp/scratch-blocks';

const T = makeT({
    title: {en: 'Code Completion Rules', 'zh-cn': '代码补全规则', geng: '代码补全规则嗷', wenyan: '補全之則'},
    search: {en: 'Search rules...', 'zh-cn': '搜索规则（标题 / 积木 / opcode）', geng: '搜规则嗷', wenyan: '搜尋'} ,
    add: {en: 'Add', 'zh-cn': '添加一项', geng: '加一条嗷', wenyan: '增'},
    builtin: {en: 'Built-in', 'zh-cn': '内置', geng: '自带嗷', wenyan: '舊'},
    custom: {en: 'Custom', 'zh-cn': '自定义', geng: '自定嗷', wenyan: '新'},
    replace: {en: 'Replace on block', 'zh-cn': '在原积木上套用', geng: '直接贴上去嗷', wenyan: '更易'},
    insert: {en: 'Insert', 'zh-cn': '插入 / 添加', geng: '插进去嗷', wenyan: '補入'},
    edit: {en: 'Edit', 'zh-cn': '修改', geng: '改改嗷', wenyan: '修'},
    del: {en: 'Delete', 'zh-cn': '删除', geng: '删掉嗷', wenyan: '刪'},
    on: {en: 'On', 'zh-cn': '启用', geng: '开着嗷', wenyan: '啟'},
    off: {en: 'Off', 'zh-cn': '停用', geng: '关了嗷', wenyan: '停用'},
    dlgTitle: {en: 'Completion Rule', 'zh-cn': '补全规则编辑', geng: '改补全规则嗷', wenyan: '訂補全之則'},
    detectXml: {en: 'Detected blocks XML (paste)', 'zh-cn': '检测到的积木 XML（粘贴）', geng: '贴检测到的积木 XML 嗷', wenyan: '所測之積木'},
    applyXml: {en: 'Completed blocks XML (paste)', 'zh-cn': '补全后的积木 XML（粘贴）', geng: '贴补全后的积木 XML 嗷', wenyan: '既補之積木'},
    titleField: {en: 'Title', 'zh-cn': '名称', geng: '叫啥嗷', wenyan: '名'},
    preview: {en: 'Preview', 'zh-cn': '补全预览', geng: '预览嗷', wenyan: '預覽'},
    mode: {en: 'Mode', 'zh-cn': '方式', geng: '咋整嗷', wenyan: '法'},
    autoMode: {en: 'Auto-detected', 'zh-cn': '自动识别', geng: '自动认出来嗷', wenyan: '自動識'},
    save: {en: 'Save', 'zh-cn': '保存', geng: '存了嗷', wenyan: '存'},
    cancel: {en: 'Cancel', 'zh-cn': '取消', geng: '算了嗷', wenyan: '罷'},
    empty: {en: 'No matching rules', 'zh-cn': '没有匹配的规则', geng: '木有嗷', wenyan: '無'},
    confirmDel: {en: 'Delete this rule?', 'zh-cn': '确定删除这条规则？', geng: '真删嗷？', wenyan: '確刪？'},
    badXml: {en: 'Invalid XML, please check', 'zh-cn': 'XML 无法解析，请检查', geng: 'XML 坏掉了嗷', wenyan: 'XML 不正'},
    hint: {en: 'Paste both XML snippets; mode is auto-detected (same first block = replace, otherwise insert).',
        'zh-cn': '粘贴两段积木 XML；自动识别方式（首块相同=在原积木上套用，否则=插入）。',
        geng: '贴两段 XML 嗷，首块一样就贴上去，不然就插进去', wenyan: '貼二XML，首塊同則易，異則補入。'}
});

const KEY = 'rw:completion-rules';
const DISABLED_KEY = 'rw:completion-rules-disabled';

function loadRules() {
    let rules = [];
    try {
        const raw = localStorage.getItem(KEY);
        if (raw) rules = JSON.parse(raw) || [];
    } catch (e) { /* ignore */ }
    let disabled = {};
    try { disabled = JSON.parse(localStorage.getItem(DISABLED_KEY) || '{}') || {}; } catch (e) {}
    rules.forEach(r => { r.enabled = !disabled[r.id]; });
    return rules;
}

function persist(rules) {
    const disabled = {};
    rules.forEach(r => { if (r.enabled === false) disabled[r.id] = true; });
    try {
        localStorage.setItem(KEY, JSON.stringify(rules.map(r => {
            const c = {...r}; delete c.enabled; return c;
        })));
        localStorage.setItem(DISABLED_KEY, JSON.stringify(disabled));
    } catch (e) { /* ignore */ }
    // 补全侧每次 detectCandidates 都会重读 localStorage，这里只需派发刷新事件清缓存
    try { window.dispatchEvent(new Event('rw:completion-rules-changed')); } catch (e) {}
}

function firstOpcode(xml) {
    if (!xml) return '';
    const m = String(xml).match(/<block[^>]*\btype="([^"]+)"/);
    return m ? m[1] : '';
}
function opcodesOf(xml) {
    const out = [];
    const re = /<block[^>]*\btype="([^"]+)"/g;
    let m;
    while ((m = re.exec(String(xml || ''))) && out.length < 14) out.push(m[1]);
    return out;
}
function detectMode(detectXml, applyXml) {
    const a = firstOpcode(detectXml), b = firstOpcode(applyXml);
    return (a && b && a === b) ? 'replace' : 'insert';
}
function getPreviewDataUrl(xml, ghost) {
    try {
        if (ScratchBlocks.GhostCompletion && typeof ScratchBlocks.GhostCompletion.previewDataUrl === 'function') {
            return ScratchBlocks.GhostCompletion.previewDataUrl(xml, ghost);
        }
    } catch (e) { /* ignore */ }
    return '';
}

/* ---------------- 编辑弹窗（自由窗口风格，浮于全屏之上） ---------------- */
function RuleDialog({initial, onSave, onClose}) {
    const [title, setTitle] = useState(initial ? initial.title : '');
    const [detectXml, setDetectXml] = useState(initial ? (initial.detectXml || '') : '');
    const [applyXml, setApplyXml] = useState(initial ? (initial.applyXml || '') : '');
    const [mode, setMode] = useState(initial ? (initial.mode || 'replace') : 'replace');
    const [auto, setAuto] = useState(true);
    const [err, setErr] = useState('');

    useEffect(() => {
        if (auto) setMode(detectMode(detectXml, applyXml));
    }, [detectXml, applyXml, auto]);

    const preview = useMemo(() => getPreviewDataUrl(applyXml, mode === 'replace'), [applyXml, mode]);

    const save = () => {
        if (!applyXml.trim() || !firstOpcode(applyXml)) { setErr(T('badXml', 'Invalid XML')); return; }
        const a = firstOpcode(applyXml);
        const rule = {
            id: initial ? initial.id : ('custom-' + Date.now().toString(36)),
            libid: initial ? initial.libid : 'CUSTOM',
            title: title.trim() || (initial ? initial.title : 'Custom rule'),
            label: initial ? initial.label : '自定义',
            opcode: firstOpcode(detectXml) || a,
            mode: mode,
            ops: opcodesOf(applyXml),
            detectXml: detectXml.trim() || ('<block xmlns="http://www.w3.org/1999/xhtml" type="' + a + '"></block>'),
            applyXml: applyXml.trim(),
            builtin: initial ? initial.builtin : false,
            enabled: true
        };
        onSave(rule);
    };

    return (
        <div style={s.mask} onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
            <div style={s.dialog}>
                <div style={s.dlgHead}>
                    <span>{T('dlgTitle', 'Completion Rule')}</span>
                    <button style={s.x} onClick={onClose} title="×">×</button>
                </div>
                <div style={s.dlgBody}>
                    <label style={s.label}>{T('titleField', 'Title')}</label>
                    <input style={s.input} value={title} onChange={e => setTitle(e.target.value)} />

                    <label style={s.label}>{T('detectXml', 'Detected blocks XML')}</label>
                    <textarea style={s.textarea} value={detectXml} onChange={e => setDetectXml(e.target.value)}
                        placeholder='<block type="event_whenflagclicked">…</block>' />

                    <label style={s.label}>{T('applyXml', 'Completed blocks XML')}</label>
                    <textarea style={{...s.textarea, minHeight: 120}} value={applyXml} onChange={e => setApplyXml(e.target.value)}
                        placeholder='<block type="event_whenflagclicked">…</block>' />

                    <div style={s.modeRow}>
                        <label style={s.label}>{T('mode', 'Mode')}:</label>
                        <label style={s.radio}><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> {T('autoMode', 'Auto-detected')}</label>
                        <label style={s.radio}><input type="radio" name="gcMode" checked={mode === 'replace'} disabled={auto} onChange={() => setMode('replace')} /> {T('replace', 'Replace on block')}</label>
                        <label style={s.radio}><input type="radio" name="gcMode" checked={mode === 'insert'} disabled={auto} onChange={() => setMode('insert')} /> {T('insert', 'Insert')}</label>
                    </div>
                    <div style={s.note}>{T('hint', 'Paste both XML snippets; mode is auto-detected.')}</div>

                    <label style={s.label}>{T('preview', 'Preview')}</label>
                    <div style={s.previewBox}>
                        {preview ? <img src={preview} alt="preview" style={{maxWidth: '100%', maxHeight: 220}} /> :
                            <span style={{opacity: .6}}>{applyXml ? T('badXml', 'Invalid XML') : '—'}</span>}
                    </div>
                    {err && <div style={s.err}>{err}</div>}
                </div>
                <div style={s.dlgFoot}>
                    <button style={s.btn} onClick={save}>{T('save', 'Save')}</button>
                    <button style={{...s.btn, ...s.btnGhost}} onClick={onClose}>{T('cancel', 'Cancel')}</button>
                </div>
            </div>
        </div>
    );
}

/* ---------------- 主组件 ---------------- */
export default function CompletionTab() {
    const [rules, setRules] = useState(loadRules());
    const [query, setQuery] = useState('');
    const [editing, setEditing] = useState(null); // null=closed, {rule|null}

    const refresh = useCallback(() => setRules(loadRules()), []);

    useEffect(() => {
        const h = () => refresh();
        window.addEventListener('rw:completion-rules-changed', h);
        return () => window.removeEventListener('rw:completion-rules-changed', h);
    }, [refresh]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return rules;
        return rules.filter(r =>
            (r.title || '').toLowerCase().includes(q) ||
            (r.label || '').toLowerCase().includes(q) ||
            (r.libid || '').toLowerCase().includes(q) ||
            (r.opcode || '').toLowerCase().includes(q) ||
            (r.ops || []).some(o => o.toLowerCase().includes(q))
        );
    }, [rules, query]);

    const commit = (next) => { setRules(next); persist(next); };

    const toggle = (id) => commit(rules.map(r => r.id === id ? {...r, enabled: r.enabled === false} : r));
    const remove = (r) => {
        if (!window.confirm(T('confirmDel', 'Delete this rule?'))) return;
        commit(rules.filter(x => x.id !== r.id));
    };
    const saveRule = (rule) => {
        const exists = rules.some(x => x.id === rule.id);
        commit(exists ? rules.map(x => x.id === rule.id ? rule : x) : [rule, ...rules]);
        setEditing(null);
    };

    return (
        <div style={s.root}>
            <div style={s.head}>
                <strong style={s.hTitle}>{T('title', 'Code Completion Rules')} <span style={s.count}>{rules.length}</span></strong>
                <button style={s.addBtn} onClick={() => setEditing({rule: null})}>＋ {T('add', 'Add')}</button>
            </div>
            <input style={s.search} value={query} onChange={e => setQuery(e.target.value)} placeholder={T('search', 'Search rules...')} />
            <div style={s.list}>
                {filtered.length === 0 && <div style={s.empty}>{T('empty', 'No matching rules')}</div>}
                {filtered.map(r => (
                    <div key={r.id} style={{...s.card, opacity: r.enabled === false ? .5 : 1}}>
                        <div style={s.cardTop}>
                            <span style={s.cardTitle}>{r.title}</span>
                            <span style={s.tag}>{r.builtin ? T('builtin', 'Built-in') : T('custom', 'Custom')}</span>
                        </div>
                        <div style={s.meta}>
                            <span style={s.opcode}>{r.opcode}</span>
                            <span style={{...s.tag, background: r.mode === 'insert' ? '#f0a500' : '#75c1c4'}}>
                                {r.mode === 'insert' ? T('insert', 'Insert') : T('replace', 'Replace on block')}
                            </span>
                            <span style={s.metaSmall}>{r.libid} · {r.label}</span>
                        </div>
                        <div style={s.cardActions}>
                            <button style={s.mini} onClick={() => toggle(r.id)}>{r.enabled === false ? T('off', 'Off') : T('on', 'On')}</button>
                            <button style={s.mini} onClick={() => setEditing({rule: r})}>{T('edit', 'Edit')}</button>
                            <button style={{...s.mini, color: '#e53935'}} onClick={() => remove(r)}>{T('del', 'Delete')}</button>
                        </div>
                    </div>
                ))}
            </div>
            {editing && <RuleDialog initial={editing.rule} onSave={saveRule} onClose={() => setEditing(null)} />}
        </div>
    );
}

CompletionTab.propTypes = {};

const s = {
    root: {display: 'flex', flexDirection: 'column', height: '100%', boxSizing: 'border-box', padding: 10, font: '13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif'},
    head: {display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8},
    hTitle: {fontSize: 14},
    count: {fontWeight: 400, opacity: .6, marginLeft: 4},
    addBtn: {border: '1px solid #75c1c4', background: '#75c1c4', color: '#fff', borderRadius: 6, padding: '5px 10px', cursor: 'pointer', fontWeight: 600},
    search: {width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: 6, border: '1px solid rgba(127,127,127,.4)', background: 'transparent', color: 'inherit', marginBottom: 8},
    list: {flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 6},
    empty: {opacity: .6, padding: 16, textAlign: 'center'},
    card: {border: '1px solid rgba(127,127,127,.3)', borderRadius: 8, padding: '8px 10px'},
    cardTop: {display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8},
    cardTitle: {fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    tag: {fontSize: 11, padding: '1px 6px', borderRadius: 10, background: 'rgba(127,127,127,.22)', whiteSpace: 'nowrap', color: '#fff'},
    meta: {display: 'flex', alignItems: 'center', gap: 6, marginTop: 5, flexWrap: 'wrap'},
    opcode: {fontFamily: 'monospace', fontSize: 11, color: '#4c97ff'},
    metaSmall: {fontSize: 11, opacity: .65, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    cardActions: {display: 'flex', gap: 6, marginTop: 7},
    mini: {border: '1px solid rgba(127,127,127,.35)', background: 'transparent', color: 'inherit', borderRadius: 5, padding: '3px 9px', cursor: 'pointer', fontSize: 12},
    mask: {position: 'fixed', inset: 0, zIndex: 20000, background: 'rgba(0,0,0,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20},
    dialog: {width: 'min(620px, 96vw)', maxHeight: '92vh', display: 'flex', flexDirection: 'column', borderRadius: 12, overflow: 'hidden', background: '#fff', color: '#333', boxShadow: '0 12px 40px rgba(0,0,0,.4)'},
    dlgHead: {display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: '#4c97ff', color: '#fff', fontWeight: 600},
    x: {border: 'none', background: 'transparent', color: '#fff', fontSize: 20, cursor: 'pointer', lineHeight: 1},
    dlgBody: {padding: 14, overflow: 'auto'},
    dlgFoot: {display: 'flex', gap: 8, justifyContent: 'flex-end', padding: '10px 14px', borderTop: '1px solid rgba(0,0,0,.1)'},
    label: {display: 'block', margin: '10px 0 4px', fontWeight: 600, fontSize: 12},
    input: {width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: 6, border: '1px solid rgba(0,0,0,.25)'},
    textarea: {width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 6, border: '1px solid rgba(0,0,0,.25)', fontFamily: 'monospace', fontSize: 12, minHeight: 70, resize: 'vertical'},
    modeRow: {display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap'},
    radio: {fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 3},
    note: {fontSize: 11, opacity: .7, marginTop: 8},
    previewBox: {border: '1px dashed rgba(0,0,0,.25)', borderRadius: 8, minHeight: 56, padding: 8, background: '#f7f8fa', display: 'flex', alignItems: 'center', justifyContent: 'center'},
    err: {color: '#e53935', fontSize: 12, marginTop: 8},
    btn: {border: 'none', background: '#4c97ff', color: '#fff', borderRadius: 6, padding: '7px 16px', cursor: 'pointer', fontWeight: 600},
    btnGhost: {background: 'transparent', color: '#4c97ff', border: '1px solid #4c97ff'}
};
