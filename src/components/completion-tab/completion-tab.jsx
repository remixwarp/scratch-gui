import React, {useCallback, useEffect, useMemo, useState} from 'react';
import PropTypes from 'prop-types';
import {makeT} from '../../lib/mw/mw-l10n.js';
import ScratchBlocks from '@remixwarp/scratch-blocks';
import Modal from '../../containers/windowed-modal.jsx';
import {
    Search as SearchIcon, Plus as PlusIcon, Pencil as EditIcon,
    Trash2 as DeleteIcon, Check as CheckIcon, X as CloseIcon,
    Power as PowerIcon, RotateCcw as ResetIcon
} from 'lucide-react';

const T = makeT({
    title: {en: 'Code Completion Rules', 'zh-cn': '代码补全规则', geng: '代码补全规则嗷', wenyan: '補全之則'},
    search: {en: 'Search rules...', 'zh-cn': '搜索规则（标题 / 积木 / opcode）', geng: '搜规则嗷', wenyan: '搜尋'},
    add: {en: 'Add', 'zh-cn': '添加', geng: '加一条嗷', wenyan: '增'},
    builtin: {en: 'Built-in', 'zh-cn': '内置', geng: '自带嗷', wenyan: '舊'},
    custom: {en: 'Custom', 'zh-cn': '自定义', geng: '自定嗷', wenyan: '新'},
    replace: {en: 'Apply on block', 'zh-cn': '在原积木上套用', geng: '直接贴上去嗷', wenyan: '更易'},
    insert: {en: 'Insert', 'zh-cn': '插入 / 添加', geng: '插进去嗷', wenyan: '補入'},
    edit: {en: 'Edit', 'zh-cn': '修改', geng: '改改嗷', wenyan: '修'},
    del: {en: 'Delete', 'zh-cn': '删除', geng: '删掉嗷', wenyan: '刪'},
    on: {en: 'Enabled', 'zh-cn': '已启用', geng: '开着嗷', wenyan: '啟'},
    off: {en: 'Disabled', 'zh-cn': '已停用', geng: '关了嗷', wenyan: '停用'},
    dlgTitle: {en: 'Completion Rule', 'zh-cn': '补全规则编辑', geng: '改补全规则嗷', wenyan: '訂補全之則'},
    addTitle: {en: 'Add Rule', 'zh-cn': '添加补全规则', geng: '加补全规则嗷', wenyan: '增補全之則'},
    detectXml: {en: 'Detected blocks XML (paste)', 'zh-cn': '检测到的积木 XML（粘贴）', geng: '贴检测到的积木 XML 嗷', wenyan: '所測之積木'},
    applyXml: {en: 'Completed blocks XML (paste)', 'zh-cn': '补全后的积木 XML（粘贴）', geng: '贴补全后的积木 XML 嗷', wenyan: '既補之積木'},
    titleField: {en: 'Title', 'zh-cn': '名称', geng: '叫啥嗷', wenyan: '名'},
    preview: {en: 'Completion preview', 'zh-cn': '补全预览', geng: '预览嗷', wenyan: '預覽'},
    mode: {en: 'Mode', 'zh-cn': '方式', geng: '咋整嗷', wenyan: '法'},
    autoMode: {en: 'Auto-detected', 'zh-cn': '自动识别', geng: '自动认出来嗷', wenyan: '自動識'},
    save: {en: 'Save', 'zh-cn': '保存', geng: '存了嗷', wenyan: '存'},
    cancel: {en: 'Cancel', 'zh-cn': '取消', geng: '算了嗷', wenyan: '罷'},
    empty: {en: 'No matching rules', 'zh-cn': '没有匹配的规则', geng: '木有嗷', wenyan: '無'},
    confirmDel: {en: 'Delete this rule?', 'zh-cn': '确定删除这条规则？', geng: '真删嗷？', wenyan: '確刪？'},
    badXml: {en: 'Invalid XML, please check', 'zh-cn': 'XML 无法解析，请检查', geng: 'XML 坏掉了嗷', wenyan: 'XML 不正'},
    hint: {en: 'Paste both snippets; mode auto-detected (same first block = apply on block, otherwise insert).',
        'zh-cn': '粘贴两段积木 XML；自动识别方式（首块相同=在原积木上套用，否则=插入）。',
        geng: '贴两段 XML 嗷，首块一样就贴上去，不然就插进去', wenyan: '貼二XML，首塊同則易，異則補入。'},
    restore: {en: 'Restore defaults', 'zh-cn': '恢复内置规则', geng: '还原嗷', wenyan: '復舊'},
    confirmRestore: {en: 'Restore all built-in rules? Custom rules are kept.', 'zh-cn': '恢复所有内置规则？自定义规则会保留。', geng: '还原内置规则嗷？自定义的留着', wenyan: '復舊則，自定者存。'}
});

const KEY = 'rw:completion-rules';
const DISABLED_KEY = 'rw:completion-rules-disabled';

function gc () {
    return ScratchBlocks && ScratchBlocks.GhostCompletion;
}
// 首次进入若本地无规则，主动触发补全系统写入内置规则（getRules 内部会 loadRules 初始化）
function ensureSeeded () {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) {}
    if (!raw && gc() && typeof gc().getRules === 'function') {
        try { gc().getRules(); } catch (e) {}
    }
}
function loadRules () {
    ensureSeeded();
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
function persist (rules) {
    const disabled = {};
    rules.forEach(r => { if (r.enabled === false) disabled[r.id] = true; });
    try {
        localStorage.setItem(KEY, JSON.stringify(rules.map(r => {
            const c = {...r}; delete c.enabled; return c;
        })));
        localStorage.setItem(DISABLED_KEY, JSON.stringify(disabled));
    } catch (e) { /* ignore */ }
    try { window.dispatchEvent(new Event('rw:completion-rules-changed')); } catch (e) {}
}
function firstOpcode (xml) {
    if (!xml) return '';
    const m = String(xml).match(/<block[^>]*\btype="([^"]+)"/);
    return m ? m[1] : '';
}
function opcodesOf (xml) {
    const out = [];
    const re = /<block[^>]*\btype="([^"]+)"/g;
    let m;
    while ((m = re.exec(String(xml || ''))) && out.length < 14) out.push(m[1]);
    return out;
}
function detectMode (detectXml, applyXml) {
    const a = firstOpcode(detectXml), b = firstOpcode(applyXml);
    return (a && b && a === b) ? 'replace' : 'insert';
}
function getPreviewDataUrl (xml, ghost) {
    try {
        if (gc() && typeof gc().previewDataUrl === 'function') return gc().previewDataUrl(xml, ghost);
    } catch (e) { /* ignore */ }
    return '';
}

/* 自由窗口：主题全部走 CSS 变量，自动适配明暗主题与 --ui-primary 主色 */
const C = {
    accent: 'var(--ui-primary, #75c1c4)',
    fg: 'var(--ui-modal-foreground, #575e75)',
    panel: 'var(--ui-modal-background, #fff)',
    secondary: 'var(--ui-secondary, rgba(127,127,127,.12))',
    tertiary: 'var(--ui-tertiary, rgba(127,127,127,.5))',
    preview: 'var(--ui-tertiary, rgba(127,127,127,.08))'
};

function IconBtn ({title, onClick, children, tone, disabled}) {
    return (
        <button
            type="button"
            title={title}
            disabled={disabled}
            onClick={onClick}
            style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                width: 28, height: 28, padding: 0, border: '1px solid transparent',
                borderRadius: 6, cursor: disabled ? 'default' : 'pointer',
                opacity: disabled ? 0.35 : 1,
                background: tone === 'primary' ? C.accent : 'transparent',
                color: tone === 'primary' ? 'var(--ui-modal-header-foreground, #fff)' : C.fg,
                borderColor: tone === 'primary' ? C.accent : C.tertiary
            }}
        >{children}</button>
    );
}
IconBtn.propTypes = {
    title: PropTypes.string, onClick: PropTypes.func, children: PropTypes.node,
    tone: PropTypes.string, disabled: PropTypes.bool
};

/* ---------------- 编辑弹窗（编辑器自由窗口引擎 WindowedModal） ---------------- */
function RuleDialog ({initial, onSave, onClose}) {
    const [title, setTitle] = useState(initial ? initial.title : '');
    const [detectXml, setDetectXml] = useState(initial ? (initial.detectXml || '') : '');
    const [applyXml, setApplyXml] = useState(initial ? (initial.applyXml || '') : '');
    const [auto, setAuto] = useState(true);
    const [err, setErr] = useState('');
    const mode = auto ? detectMode(detectXml, applyXml) : (initial ? initial.mode : 'replace');

    const preview = useMemo(() => getPreviewDataUrl(applyXml, mode === 'replace'), [applyXml, mode]);

    const save = () => {
        if (!applyXml.trim() || !firstOpcode(applyXml)) { setErr(T('badXml', 'Invalid XML')); return; }
        const a = firstOpcode(applyXml);
        onSave({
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
        });
    };

    return (
        <Modal
            id="completionRuleDialog"
            contentLabel={initial ? T('dlgTitle', 'Completion Rule') : T('addTitle', 'Add Rule')}
            onRequestClose={onClose}
            width={620}
            height={560}
            minWidth={420}
            minHeight={360}
        >
            <div style={{display: 'flex', flexDirection: 'column', height: '100%', boxSizing: 'border-box', color: C.fg}}>
                <div style={{flex: 1, overflow: 'auto', padding: 12}}>
                    <label style={S.label}>{T('titleField', 'Title')}</label>
                    <input style={S.input} value={title} onChange={e => setTitle(e.target.value)} />

                    <label style={S.label}>{T('detectXml', 'Detected blocks XML')}</label>
                    <textarea style={S.textarea} value={detectXml} onChange={e => setDetectXml(e.target.value)}
                        placeholder='<block type="event_whenflagclicked">…</block>' />

                    <label style={S.label}>{T('applyXml', 'Completed blocks XML')}</label>
                    <textarea style={{...S.textarea, minHeight: 110}} value={applyXml} onChange={e => setApplyXml(e.target.value)}
                        placeholder='<block type="event_whenflagclicked">…</block>' />

                    <div style={S.modeRow}>
                        <label style={S.radio}>
                            <input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> {T('autoMode', 'Auto-detected')}
                            <span style={{...S.modeTag, background: C.accent}}>{mode === 'insert' ? T('insert', 'Insert') : T('replace', 'Apply on block')}</span>
                        </label>
                    </div>
                    <div style={S.note}>{T('hint', 'Paste both snippets; mode auto-detected.')}</div>

                    <label style={S.label}>{T('preview', 'Completion preview')}</label>
                    <div style={S.previewBox}>
                        {preview ? <img src={preview} alt="preview" style={{maxWidth: '100%', maxHeight: 200}} /> :
                            <span style={{opacity: .6}}>{applyXml ? T('badXml', 'Invalid XML') : '—'}</span>}
                    </div>
                    {err && <div style={S.err}>{err}</div>}
                </div>
                <div style={S.dlgFoot}>
                    <button style={S.btn} onClick={save}><CheckIcon size={14} /> {T('save', 'Save')}</button>
                    <button style={S.btnGhost} onClick={onClose}><CloseIcon size={14} /> {T('cancel', 'Cancel')}</button>
                </div>
            </div>
        </Modal>
    );
}
RuleDialog.propTypes = {
    initial: PropTypes.object, onSave: PropTypes.func.isRequired, onClose: PropTypes.func.isRequired
};

/* ---------------- 主组件（高级设置左侧栏「代码补全」页） ---------------- */
export default function CompletionTab () {
    const [rules, setRules] = useState(loadRules());
    const [query, setQuery] = useState('');
    const [editing, setEditing] = useState(null); // null=closed, {rule|null}

    const refresh = useCallback(() => setRules(loadRules()), []);

    useEffect(() => {
        const h = () => refresh();
        window.addEventListener('rw:completion-rules-changed', h);
        // 补全系统的 install 走 setTimeout(0)；首次打开页面时可能尚未就绪，
        // 稍后主动触发一次写入内置规则并刷新，确保列表非空。
        const t = setTimeout(() => { ensureSeeded(); refresh(); }, 120);
        return () => {
            clearTimeout(t);
            window.removeEventListener('rw:completion-rules-changed', h);
        };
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
    const restore = () => {
        if (!window.confirm(T('confirmRestore', 'Restore defaults'))) return;
        let builtin = [];
        try {
            if (gc()) builtin = gc().getRules().filter(r => r.builtin);
        } catch (e) {}
        const customs = rules.filter(r => !r.builtin);
        commit([...builtin, ...customs]);
    };

    return (
        <div style={S.root}>
            <div style={S.head}>
                <strong style={S.hTitle}>{T('title', 'Code Completion Rules')} <span style={S.count}>{rules.length}</span></strong>
                <div style={{display: 'flex', gap: 6}}>
                    <IconBtn title={T('restore', 'Restore defaults')} onClick={restore}><ResetIcon size={15} /></IconBtn>
                    <IconBtn title={T('add', 'Add')} tone="primary" onClick={() => setEditing({rule: null})}><PlusIcon size={16} /></IconBtn>
                </div>
            </div>
            <div style={S.searchWrap}>
                <SearchIcon size={15} style={{opacity: .6, flex: '0 0 auto'}} />
                <input style={S.search} value={query} onChange={e => setQuery(e.target.value)} placeholder={T('search', 'Search rules...')} />
            </div>
            <div style={S.list}>
                {filtered.length === 0 && <div style={S.empty}>{T('empty', 'No matching rules')}</div>}
                {filtered.map(r => (
                    <div key={r.id} style={{...S.card, opacity: r.enabled === false ? .5 : 1}}>
                        <div style={S.cardTop}>
                            <span style={S.cardTitle}>{r.title}</span>
                            <span style={{...S.tag, background: r.mode === 'insert' ? 'var(--ui-tertiary, #888)' : C.accent}}>
                                {r.builtin ? T('builtin', 'Built-in') : T('custom', 'Custom')}
                            </span>
                        </div>
                        <div style={S.meta}>
                            <span style={S.opcode}>{r.opcode}</span>
                            <span style={S.metaSmall}>{r.libid} · {r.label}</span>
                        </div>
                        <div style={S.cardActions}>
                            <IconBtn title={r.enabled === false ? T('off', 'Disabled') : T('on', 'Enabled')}
                                onClick={() => toggle(r.id)} tone={r.enabled === false ? undefined : 'primary'}>
                                <PowerIcon size={14} />
                            </IconBtn>
                            <IconBtn title={T('edit', 'Edit')} onClick={() => setEditing({rule: r})}><EditIcon size={14} /></IconBtn>
                            <IconBtn title={T('del', 'Delete')} onClick={() => remove(r)}><DeleteIcon size={14} /></IconBtn>
                        </div>
                    </div>
                ))}
            </div>
            {editing && <RuleDialog initial={editing.rule} onSave={saveRule} onClose={() => setEditing(null)} />}
        </div>
    );
}
CompletionTab.propTypes = {};

const S = {
    root: {display: 'flex', flexDirection: 'column', height: '100%', boxSizing: 'border-box', padding: 10, font: '13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif', color: C.fg},
    head: {display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8},
    hTitle: {fontSize: 14},
    count: {fontWeight: 400, opacity: .6, marginLeft: 4},
    searchWrap: {display: 'flex', alignItems: 'center', gap: 6, border: `1px solid ${C.tertiary}`, borderRadius: 6, padding: '0 8px', marginBottom: 8},
    search: {flex: 1, padding: '7px 2px', border: 'none', outline: 'none', background: 'transparent', color: 'inherit'},
    list: {flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 6},
    empty: {opacity: .6, padding: 16, textAlign: 'center'},
    card: {border: `1px solid ${C.tertiary}`, borderRadius: 8, padding: '8px 10px'},
    cardTop: {display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8},
    cardTitle: {fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    tag: {fontSize: 11, padding: '1px 6px', borderRadius: 10, whiteSpace: 'nowrap', color: 'var(--ui-modal-header-foreground, #fff)'},
    meta: {display: 'flex', alignItems: 'center', gap: 6, marginTop: 5, flexWrap: 'wrap'},
    opcode: {fontFamily: 'monospace', fontSize: 11, color: C.accent},
    metaSmall: {fontSize: 11, opacity: .65, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    cardActions: {display: 'flex', gap: 6, marginTop: 7},
    label: {display: 'block', margin: '10px 0 4px', fontWeight: 600, fontSize: 12},
    input: {width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: 6, border: `1px solid ${C.tertiary}`, background: C.secondary, color: 'inherit'},
    textarea: {width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 6, border: `1px solid ${C.tertiary}`, background: C.secondary, color: 'inherit', fontFamily: 'monospace', fontSize: 12, minHeight: 66, resize: 'vertical'},
    modeRow: {display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap'},
    radio: {fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4},
    modeTag: {fontSize: 11, padding: '1px 6px', borderRadius: 10, color: 'var(--ui-modal-header-foreground, #fff)'},
    note: {fontSize: 11, opacity: .7, marginTop: 8},
    previewBox: {border: `1px dashed ${C.tertiary}`, borderRadius: 8, minHeight: 56, padding: 8, background: C.preview, display: 'flex', alignItems: 'center', justifyContent: 'center'},
    err: {color: '#e53935', fontSize: 12, marginTop: 8},
    dlgFoot: {display: 'flex', gap: 8, justifyContent: 'flex-end', padding: '10px 12px', borderTop: `1px solid ${C.tertiary}`},
    btn: {display: 'inline-flex', alignItems: 'center', gap: 5, border: 'none', background: C.accent, color: 'var(--ui-modal-header-foreground, #fff)', borderRadius: 6, padding: '7px 14px', cursor: 'pointer', fontWeight: 600},
    btnGhost: {display: 'inline-flex', alignItems: 'center', gap: 5, background: 'transparent', color: C.fg, border: `1px solid ${C.tertiary}`, borderRadius: 6, padding: '7px 14px', cursor: 'pointer'}
};
