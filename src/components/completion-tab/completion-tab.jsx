import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import PropTypes from 'prop-types';
import {makeT} from '../../lib/mw/mw-l10n.js';
import ScratchBlocks from '@remixwarp/scratch-blocks';
import Modal from '../../containers/windowed-modal.jsx';
import {
    Search as SearchIcon, Plus as PlusIcon, Pencil as EditIcon,
    Trash2 as DeleteIcon, Check as CheckIcon, X as CloseIcon,
    Power as PowerIcon, RotateCcw as ResetIcon,
    Download as ExportIcon, Upload as ImportIcon,
    ChevronLeft as PrevIcon, ChevronRight as NextIcon
} from 'lucide-react';

const T = makeT({
    title: {en: 'Code Completion Rules', 'zh-cn': '代码补全规则', geng: '代码补全规则嗷', wenyan: '補全之則', wyw: '代码补全规则', gdzx: '代码补全规则', 'zh-geng': '代码补全规则嗷', zh_geng: '代码补全规则嗷'},
    search: {en: 'Search rules...', 'zh-cn': '搜索规则（标题 / 积木 / opcode）', geng: '搜规则嗷', wenyan: '搜尋', wyw: '搜索规则（标题 / 积木 / opcode）', gdzx: '搜索规则（标题 / 积木 / opcode）', 'zh-geng': '搜规则嗷', zh_geng: '搜规则嗷'},
    add: {en: 'Add', 'zh-cn': '添加', geng: '加一条嗷', wenyan: '增', wyw: '添加', gdzx: '添加', 'zh-geng': '加一条嗷', zh_geng: '加一条嗷'},
    builtin: {en: 'Built-in', 'zh-cn': '内置', geng: '自带嗷', wenyan: '舊', wyw: '内置', gdzx: '内置', 'zh-geng': '自带嗷', zh_geng: '自带嗷'},
    custom: {en: 'Custom', 'zh-cn': '自定义', geng: '自定嗷', wenyan: '新', wyw: '自定义', gdzx: '自定义', 'zh-geng': '自定嗷', zh_geng: '自定嗷'},
    replace: {en: 'Apply on block', 'zh-cn': '在原积木上套用', geng: '直接贴上去嗷', wenyan: '更易', wyw: '在原积木上套用', gdzx: '在原积木上套用', 'zh-geng': '直接贴上去嗷', zh_geng: '直接贴上去嗷'},
    insert: {en: 'Insert', 'zh-cn': '插入 / 添加', geng: '插进去嗷', wenyan: '補入', wyw: '插入 / 添加', gdzx: '插入 / 添加', 'zh-geng': '插进去嗷', zh_geng: '插进去嗷'},
    edit: {en: 'Edit', 'zh-cn': '修改', geng: '改改嗷', wenyan: '修', wyw: '修改', gdzx: '修改', 'zh-geng': '改改嗷', zh_geng: '改改嗷'},
    del: {en: 'Delete', 'zh-cn': '删除', geng: '删掉嗷', wenyan: '刪', wyw: '删除', gdzx: '删除', 'zh-geng': '删掉嗷', zh_geng: '删掉嗷'},
    on: {en: 'Enabled', 'zh-cn': '已启用', geng: '开着嗷', wenyan: '啟', wyw: '已启用', gdzx: '已启用', 'zh-geng': '开着嗷', zh_geng: '开着嗷'},
    off: {en: 'Disabled', 'zh-cn': '已停用', geng: '关了嗷', wenyan: '停用', wyw: '已停用', gdzx: '已停用', 'zh-geng': '关了嗷', zh_geng: '关了嗷'},
    dlgTitle: {en: 'Completion Rule', 'zh-cn': '补全规则编辑', geng: '改补全规则嗷', wenyan: '訂補全之則', wyw: '补全规则编辑', gdzx: '补全规则编辑', 'zh-geng': '改补全规则嗷', zh_geng: '改补全规则嗷'},
    addTitle: {en: 'Add Rule', 'zh-cn': '添加补全规则', geng: '加补全规则嗷', wenyan: '增補全之則', wyw: '添加补全规则', gdzx: '添加补全规则', 'zh-geng': '加补全规则嗷', zh_geng: '加补全规则嗷'},
    detectXml: {en: 'Detected blocks XML (paste)', 'zh-cn': '检测到的积木 XML（粘贴）', geng: '贴检测到的积木 XML 嗷', wenyan: '所測之積木', wyw: '检测到的积木 XML（粘贴）', gdzx: '检测到的积木 XML（粘贴）', 'zh-geng': '贴检测到的积木 XML 嗷', zh_geng: '贴检测到的积木 XML 嗷'},
    applyXml: {en: 'Completion XML (paste, multiple allowed)', 'zh-cn': '补全后的积木 XML（可粘贴多个）', geng: '贴补全后的积木 XML 嗷，可多个', wenyan: '既補之積木', wyw: '补全后的积木 XML（可粘贴多个）', gdzx: '补全后的积木 XML（可粘贴多个）', 'zh-geng': '贴补全后的积木 XML 嗷，可多个', zh_geng: '贴补全后的积木 XML 嗷，可多个'},
    titleField: {en: 'Title', 'zh-cn': '名称', geng: '叫啥嗷', wenyan: '名', wyw: '名称', gdzx: '名称', 'zh-geng': '叫啥嗷', zh_geng: '叫啥嗷'},
    preview: {en: 'Completion preview', 'zh-cn': '补全预览', geng: '预览嗷', wenyan: '預覽', wyw: '补全预览', gdzx: '补全预览', 'zh-geng': '预览嗷', zh_geng: '预览嗷'},
    autoMode: {en: 'Auto-detected', 'zh-cn': '自动识别', geng: '自动认出来嗷', wenyan: '自動識', wyw: '自动识别', gdzx: '自动识别', 'zh-geng': '自动认出来嗷', zh_geng: '自动认出来嗷'},
    save: {en: 'Save', 'zh-cn': '保存', geng: '存了嗷', wenyan: '存', wyw: '保存', gdzx: '保存', 'zh-geng': '存了嗷', zh_geng: '存了嗷'},
    cancel: {en: 'Cancel', 'zh-cn': '取消', geng: '算了嗷', wenyan: '罷', wyw: '取消', gdzx: '取消', 'zh-geng': '算了嗷', zh_geng: '算了嗷'},
    empty: {en: 'No matching rules', 'zh-cn': '没有匹配的规则', geng: '木有嗷', wenyan: '無', wyw: '没有匹配的规则', gdzx: '没有匹配的规则', 'zh-geng': '木有嗷', zh_geng: '木有嗷'},
    confirmDel: {en: 'Delete this rule?', 'zh-cn': '确定删除这条规则？', geng: '真删嗷？', wenyan: '確刪？', wyw: '确定删除这条规则？', gdzx: '确定删除这条规则？', 'zh-geng': '真删嗷？', zh_geng: '真删嗷？'},
    badXml: {en: 'Invalid XML, please check', 'zh-cn': 'XML 无法解析，请检查', geng: 'XML 坏掉了嗷', wenyan: 'XML 不正', wyw: 'XML 无法解析，请检查', gdzx: 'XML 无法解析，请检查', 'zh-geng': 'XML 坏掉了嗷', zh_geng: 'XML 坏掉了嗷'},
    hint: {en: 'Paste detected XML and one or more completion XML snippets; mode auto-detected.',
        'zh-cn': '粘贴检测到的积木与一个或多个补全 XML；自动识别补全方式。',
        geng: '贴检测积木与一堆补全 XML 嗷，方式自动认', wenyan: '貼所測與數補全之XML。', wyw: '粘贴检测到的积木与一个或多个补全 XML；自动识别补全方式。', gdzx: '粘贴检测到的积木与一个或多个补全 XML；自动识别补全方式。', 'zh-geng': '贴检测积木与一堆补全 XML 嗷，方式自动认', zh_geng: '贴检测积木与一堆补全 XML 嗷，方式自动认'},
    restore: {en: 'Restore defaults', 'zh-cn': '恢复内置规则', geng: '还原嗷', wenyan: '復舊', wyw: '恢复内置规则', gdzx: '恢复内置规则', 'zh-geng': '还原嗷', zh_geng: '还原嗷'},
    confirmRestore: {en: 'Restore all built-in rules? Custom rules are kept.', 'zh-cn': '恢复所有内置规则？自定义规则会保留。', geng: '还原内置规则嗷？自定义的留着', wenyan: '復舊則，自定者存。', wyw: '恢复所有内置规则？自定义规则会保留。', gdzx: '恢复所有内置规则？自定义规则会保留。', 'zh-geng': '还原内置规则嗷？自定义的留着', zh_geng: '还原内置规则嗷？自定义的留着'},
    addVariant: {en: 'Add another completion', 'zh-cn': '再加一个补全', geng: '再加一个补全嗷', wenyan: '增一補全', wyw: '再加一个补全', gdzx: '再加一个补全', 'zh-geng': '再加一个补全嗷', zh_geng: '再加一个补全嗷'},
    removeVariant: {en: 'Remove this completion', 'zh-cn': '移除这个补全', geng: '去掉这个补全嗷', wenyan: '去一補全', wyw: '移除这个补全', gdzx: '移除这个补全', 'zh-geng': '去掉这个补全嗷', zh_geng: '去掉这个补全嗷'},
    export: {en: 'Export all (.json)', 'zh-cn': '导出全部（.json）', geng: '全导出嗷', wenyan: '盡出', wyw: '导出全部（.json）', gdzx: '导出全部（.json）', 'zh-geng': '全导出嗷', zh_geng: '全导出嗷'},
    import: {en: 'Import (.json)', 'zh-cn': '导入（.json）', geng: '导入嗷', wenyan: '盡入', wyw: '导入（.json）', gdzx: '导入（.json）', 'zh-geng': '导入嗷', zh_geng: '导入嗷'},
    confirmImport: {en: 'Replace all rules with imported ones?', 'zh-cn': '用导入的规则替换现有全部规则？', geng: '用导入的替换全部嗷？', wenyan: '以所入盡替之？', wyw: '用导入的规则替换现有全部规则？', gdzx: '用导入的规则替换现有全部规则？', 'zh-geng': '用导入的替换全部嗷？', zh_geng: '用导入的替换全部嗷？'},
    importOk: {en: 'Imported {n} rules', 'zh-cn': '已导入 {n} 条规则', geng: '导入了 {n} 条嗷', wenyan: '入 {n} 則', wyw: '已导入 {n} 条规则', gdzx: '已导入 {n} 条规则', 'zh-geng': '导入了 {n} 条嗷', zh_geng: '导入了 {n} 条嗷'},
    importFail: {en: 'Import failed: invalid .json', 'zh-cn': '导入失败：不是有效的 .json', geng: '导入失败嗷，不是有效的 json', wenyan: '入敗，非正 json', wyw: '导入失败：不是有效的 .json', gdzx: '导入失败：不是有效的 .json', 'zh-geng': '导入失败嗷，不是有效的 json', zh_geng: '导入失败嗷，不是有效的 json'},
    exportOk: {en: 'Exported', 'zh-cn': '已导出', geng: '导出了嗷', wenyan: '已出', wyw: '已导出', gdzx: '已导出', 'zh-geng': '导出了嗷', zh_geng: '导出了嗷'},
    completion: {en: 'completion', 'zh-cn': '补全', geng: '补全嗷', wenyan: '補全', wyw: '补全', gdzx: '补全', 'zh-geng': '补全嗷', zh_geng: '补全嗷'},
    variants: {en: ' variants', 'zh-cn': ' 个补全', geng: ' 个补全嗷', wenyan: ' 補全', wyw: ' 个补全', gdzx: ' 个补全', 'zh-geng': ' 个补全嗷', zh_geng: ' 个补全嗷'},
    prev: {en: 'Previous', 'zh-cn': '上一个', geng: '上一个嗷', wenyan: '前', wyw: '上一个', gdzx: '上一个', 'zh-geng': '上一个嗷', zh_geng: '上一个嗷'},
    next: {en: 'Next', 'zh-cn': '下一个', geng: '下一个嗷', wenyan: '後', wyw: '下一个', gdzx: '下一个', 'zh-geng': '下一个嗷', zh_geng: '下一个嗷'},
    matchMode: {en: 'Detection match', 'zh-cn': '补全检测方式', geng: '咋检测嗷', wenyan: '測法', wyw: '补全检测方式', gdzx: '补全检测方式', 'zh-geng': '咋检测嗷', zh_geng: '咋检测嗷'},
    matchExact: {en: 'Exact (XML incl. parameters)', 'zh-cn': '完全一致（XML 含参数全匹配）', geng: '一模一样嗷', wenyan: '全同', wyw: '完全一致（XML 含参数全匹配）', gdzx: '完全一致（XML 含参数全匹配）', 'zh-geng': '一模一样嗷', zh_geng: '一模一样嗷'},
    matchLoose: {en: 'Same block type (parameters may differ)', 'zh-cn': '参数不同（只要积木类型相同）', geng: '积木一样就行嗷', wenyan: '同類即可', wyw: '参数不同（只要积木类型相同）', gdzx: '参数不同（只要积木类型相同）', 'zh-geng': '积木一样就行嗷', zh_geng: '积木一样就行嗷'},
    groups: {en: ' groups', 'zh-cn': ' 组', geng: ' 组嗷', wenyan: ' 組', wyw: ' 组', gdzx: ' 组', 'zh-geng': ' 组嗷', zh_geng: ' 组嗷'},
    customRule: {en: 'Custom rule', 'zh-cn': '自定义规则', geng: '自己整的嗷', wenyan: '自定之則', wyw: '自定义规则', gdzx: '自定义规则', 'zh-geng': '自己整的嗷', zh_geng: '自己整的嗷'},
    customLabel: {en: 'Custom', 'zh-cn': '自定义', geng: '自定嗷', wenyan: '自定', wyw: '自定义', gdzx: '自定义', 'zh-geng': '自定嗷', zh_geng: '自定嗷'}
});

const KEY = 'rw:completion-rules';
const DISABLED_KEY = 'rw:completion-rules-disabled';

function gc () {
    return ScratchBlocks && ScratchBlocks.GhostCompletion;
}
function normalizeRule (r) {
    if (!r) return r;
    if (!Array.isArray(r.applyXmls) || !r.applyXmls.length) {
        r.applyXmls = r.applyXml ? [r.applyXml] : [];
    }
    if (!r.applyXml && r.applyXmls.length) r.applyXml = r.applyXmls[0];
    if (r.matchMode !== 'exact') r.matchMode = 'loose';
    return r;
}
const OBSOLETE_LIBIDS = {
    'LIB-003': true, 'LIB-004': true, 'LIB-005': true, 'LIB-011': true, 'LIB-012': true,
    'LIB-016': true, 'LIB-006': true, 'LIB-007': true
};
function isObsolete (r) {
    if (!r) return false;
    if (OBSOLETE_LIBIDS[r.libid]) return true;
    if (/花纹绘制循环/.test(r.title || '')) return true;
    if (r.opcode === 'event_whenbroadcastreceived') return true;
    return false;
}
// 同「检测到的前置积木」的规则合并为一张卡片；成员规则保留在 members 中
function groupKey (r) {
    return (r.libid || 'CUSTOM') + '|' + (r.title || r.id);
}
function groupRules (list) {
    const map = new Map();
    const order = [];
    for (const r of list) {
        const key = groupKey(r);
        let g = map.get(key);
        if (!g) {
            g = {
                key, id: key, title: r.title, label: r.label, libid: r.libid,
                opcode: r.opcode, mode: r.mode, matchMode: r.matchMode || 'loose',
                builtin: !!r.builtin, enabled: true, members: [], applyXmls: [],
                detectXml: r.detectXml || ''
            };
            map.set(key, g); order.push(key);
        }
        g.members.push(r);
        const xmls = (Array.isArray(r.applyXmls) && r.applyXmls.length) ? r.applyXmls : [r.applyXml];
        for (const x of xmls) if (x && g.applyXmls.indexOf(x) < 0) g.applyXmls.push(x);
    }
    for (const key of order) {
        const g = map.get(key);
        g.enabled = g.members.some(m => m.enabled !== false);
        g.applyXml = g.applyXmls[0] || '';
    }
    return order.map(key => map.get(key));
}
// 首次进入若本地无规则，主动触发补全系统写入内置规则并做迁移
function ensureSeeded () {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) {}
    if (gc() && typeof gc().getRules === 'function') {
        try { gc().getRules(); } catch (e) {}
    } else if (!raw) {
        // 补全系统尚未 install，等待其初始化
    }
}
function loadRules () {
    ensureSeeded();
    let rules = [];
    try {
        const raw = localStorage.getItem(KEY);
        if (raw) rules = JSON.parse(raw) || [];
    } catch (e) { /* ignore */ }
    let cleaned = [], changed = false;
    for (const r of rules) {
        if (isObsolete(r)) { changed = true; continue; }
        const before = Array.isArray(r.applyXmls) ? r.applyXmls.length : -1;
        const modeBefore = r.matchMode;
        normalizeRule(r);
        if (before !== r.applyXmls.length || modeBefore !== r.matchMode) changed = true;
        cleaned.push(r);
    }
    if (changed) {
        try { localStorage.setItem(KEY, JSON.stringify(cleaned)); } catch (e) {}
    }
    let disabled = {};
    try { disabled = JSON.parse(localStorage.getItem(DISABLED_KEY) || '{}') || {}; } catch (e) {}
    cleaned.forEach(r => { r.enabled = !disabled[r.id]; });
    return cleaned;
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
function opcodesOf (xmlList) {
    const out = [];
    const list = Array.isArray(xmlList) ? xmlList : [xmlList];
    const re = /<block[^>]*\btype="([^"]+)"/g;
    for (const xml of list) {
        let m;
        while ((m = re.exec(String(xml || ''))) && out.length < 20) {
            if (out.indexOf(m[1]) < 0) out.push(m[1]);
        }
    }
    return out;
}
function detectMode (detectXml, applyXml) {
    const a = firstOpcode(detectXml), b = firstOpcode(applyXml);
    return (a && b && a === b) ? 'replace' : 'insert';
}
function getPreviewDataUrl (detectXml, applyXml) {
    try {
        if (gc() && typeof gc().previewDataUrl === 'function') {
            return gc().previewDataUrl(detectXml, applyXml, true);
        }
    } catch (e) { /* ignore */ }
    return '';
}

/* 自由窗口：主题全部走 CSS 变量，自动适配明暗主题与 --ui-primary 主色 */
const C = {
    accent: 'var(--ui-primary, #4c97ff)',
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
    const [applyXmls, setApplyXmls] = useState(
        initial ? (Array.isArray(initial.applyXmls) && initial.applyXmls.length
            ? initial.applyXmls.slice() : [initial.applyXml || '']) : ['']);
    const [variant, setVariant] = useState(0);
    const [auto, setAuto] = useState(true);
    const [matchMode, setMatchMode] = useState(initial ? (initial.matchMode || 'loose') : 'loose');
    const [err, setErr] = useState('');

    const variants = applyXmls.length ? applyXmls : [''];
    const safeVariant = Math.min(variant, variants.length - 1);
    const mode = auto ? detectMode(detectXml, variants[safeVariant] || '') : (initial ? initial.mode : 'replace');

    // 预览：实心原积木 + 虚线补全积木；每个补全变体一张，可在预览下方左右切换
    const previews = useMemo(() => variants.map(x => getPreviewDataUrl(detectXml, x)),
        [detectXml, variants.join('\u0000')]);

    const setVariantXml = (i, value) => {
        const next = variants.slice(); next[i] = value; setApplyXmls(next);
    };
    const addVariant = () => { setApplyXmls(variants.concat([''])); setVariant(variants.length); };
    const removeVariant = (i) => {
        if (variants.length <= 1) { setApplyXmls(['']); setVariant(0); return; }
        const next = variants.slice(); next.splice(i, 1);
        setApplyXmls(next); setVariant(Math.max(0, Math.min(safeVariant, next.length - 1)));
    };

    const save = () => {
        const cleaned = variants.map(x => String(x || '').trim()).filter(Boolean);
        if (!cleaned.length || cleaned.some(x => !firstOpcode(x))) {
            setErr(T('badXml', 'Invalid XML')); return;
        }
        const a = firstOpcode(cleaned[0]);
        onSave({
            id: initial ? initial.id : ('custom-' + Date.now().toString(36)),
            libid: initial ? initial.libid : 'CUSTOM',
            title: title.trim() || (initial ? initial.title : T('customRule', 'Custom rule')),
            label: initial ? initial.label : T('customLabel', 'Custom'),
            opcode: firstOpcode(detectXml) || a,
            mode: mode,
            matchMode: matchMode,
            ops: opcodesOf(cleaned),
            detectXml: detectXml.trim() || ('<block xmlns="http://www.w3.org/1999/xhtml" type="' + a + '"></block>'),
            applyXml: cleaned[0],
            applyXmls: cleaned,
            builtin: initial ? initial.builtin : false,
            enabled: true
        });
    };

    const previewSrc = previews[safeVariant];
    const hasSwitch = variants.length > 1;

    return (
        <Modal
            id="completionRuleDialog"
            contentLabel={initial ? T('dlgTitle', 'Completion Rule') : T('addTitle', 'Add Rule')}
            onRequestClose={onClose}
            width={640}
            height={620}
            minWidth={440}
            minHeight={420}
        >
            <div style={{display: 'flex', flexDirection: 'column', height: '100%', boxSizing: 'border-box', color: C.fg}}>
                <div style={{flex: 1, overflow: 'auto', padding: 12}}>
                    <label style={S.label}>{T('titleField', 'Title')}</label>
                    <input style={S.input} value={title} onChange={e => setTitle(e.target.value)} />

                    <label style={S.label}>{T('detectXml', 'Detected blocks XML')}</label>
                    <textarea style={S.textarea} value={detectXml} onChange={e => setDetectXml(e.target.value)}
                        placeholder='<block type="event_whenflagclicked">…</block>' />

                    <label style={S.label}>{T('applyXml', 'Completion XML')}</label>
                    {variants.map((x, i) => (
                        <div key={i} style={{display: 'flex', gap: 6, alignItems: 'flex-start', marginBottom: 6}}>
                            <span style={{...S.variantTag, background: C.accent}}>{i + 1}</span>
                            <textarea style={{...S.textarea, minHeight: 72, marginTop: 0}}
                                value={x} onChange={e => setVariantXml(i, e.target.value)}
                                placeholder='<block type="event_whenflagclicked">…</block>' />
                            <IconBtn title={T('removeVariant', 'Remove')} onClick={() => removeVariant(i)}>
                                <CloseIcon size={14} />
                            </IconBtn>
                        </div>
                    ))}
                    <button style={S.linkBtn} onClick={addVariant}><PlusIcon size={13} /> {T('addVariant', 'Add another completion')}</button>

                    <label style={S.label}>{T('matchMode', 'Detection match')}</label>
                    <select style={S.input} value={matchMode} onChange={e => setMatchMode(e.target.value)}>
                        <option value="loose">{T('matchLoose', 'Same block type')}</option>
                        <option value="exact">{T('matchExact', 'Exact')}</option>
                    </select>

                    <div style={S.modeRow}>
                        <label style={S.radio}>
                            <input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> {T('autoMode', 'Auto-detected')}
                            <span style={{...S.modeTag, background: C.accent}}>{mode === 'insert' ? T('insert', 'Insert') : T('replace', 'Apply on block')}</span>
                        </label>
                    </div>
                    <div style={S.note}>{T('hint', 'Paste detected XML and completions.')}</div>

                    <label style={S.label}>{T('preview', 'Completion preview')}</label>
                    <div style={S.previewBox}>
                        {previewSrc ? <img src={previewSrc} alt="preview" style={{maxWidth: '100%', maxHeight: 200, objectFit: 'contain'}} /> :
                            <span style={{opacity: .6}}>{variants[safeVariant] ? T('badXml', 'Invalid XML') : '—'}</span>}
                    </div>
                    {hasSwitch && (
                        <div style={S.switcher}>
                            <IconBtn title={T('prev', 'Previous')} disabled={safeVariant <= 0}
                                onClick={() => setVariant(Math.max(0, safeVariant - 1))}><PrevIcon size={14} /></IconBtn>
                            <span style={S.switchCount}>{safeVariant + 1} / {variants.length} {T('variants', ' variants')}</span>
                            <IconBtn title={T('next', 'Next')} disabled={safeVariant >= variants.length - 1}
                                onClick={() => setVariant(Math.min(variants.length - 1, safeVariant + 1))}><NextIcon size={14} /></IconBtn>
                        </div>
                    )}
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
    const [editing, setEditing] = useState(null);
    const [toast, setToast] = useState('');
    const fileRef = useRef(null);

    const refresh = useCallback(() => setRules(loadRules()), []);

    useEffect(() => {
        const h = () => refresh();
        window.addEventListener('rw:completion-rules-changed', h);
        const t = setTimeout(() => { ensureSeeded(); refresh(); }, 120);
        return () => {
            clearTimeout(t);
            window.removeEventListener('rw:completion-rules-changed', h);
        };
    }, [refresh]);

    useEffect(() => {
        if (!toast) return undefined;
        const t = setTimeout(() => setToast(''), 2600);
        return () => clearTimeout(t);
    }, [toast]);

    const grouped = useMemo(() => groupRules(rules), [rules]);
    const filtered = useMemo(() => {
        const source = grouped;
        const q = query.trim().toLowerCase();
        if (!q) return source;
        return source.filter(r =>
            (r.title || '').toLowerCase().includes(q) ||
            (r.label || '').toLowerCase().includes(q) ||
            (r.libid || '').toLowerCase().includes(q) ||
            (r.opcode || '').toLowerCase().includes(q) ||
            (r.ops || []).some(o => o.toLowerCase().includes(q)) ||
            (r.members || []).some(m => (m.ops || []).some(o => o.toLowerCase().includes(q)))
        );
    }, [grouped, query]);

    const commit = (next) => { setRules(next); persist(next); };
    const toggle = (group) => {
        const ids = new Set((group.members || [group]).map(m => m.id));
        const turnOn = group.enabled === false;
        commit(rules.map(r => ids.has(r.id) ? {...r, enabled: turnOn} : r));
    };
    const remove = (group) => {
        if (!window.confirm(T('confirmDel', 'Delete this rule?'))) return;
        const ids = new Set((group.members || [group]).map(m => m.id));
        commit(rules.filter(x => !ids.has(x.id)));
    };
    const saveRule = (rule) => {
        const members = editing && editing.members ? editing.members : null;
        // 多成员合并：保留首成员的 id（不用组键，避免 |/中文 id），enabled 显式取当前组状态
        const baseId = members && members.length ? members[0].id : rule.id;
        const enabled = members && members.length ? members.every(m => m.enabled === false) === false : true;
        const merged = {...rule, id: baseId, enabled};
        let next;
        if (members && members.length) {
            const ids = new Set(members.map(m => m.id));
            next = []; let placed = false;
            for (const r of rules) {
                if (!ids.has(r.id)) { next.push(r); continue; }
                if (!placed) { next.push(merged); placed = true; }
            }
            if (!placed) next.unshift(merged);
        } else {
            const exists = rules.some(x => x.id === merged.id);
            next = exists ? rules.map(x => x.id === merged.id ? merged : x) : [merged, ...rules];
        }
        commit(next);
        setEditing(null);
    };
    const restore = () => {
        if (!window.confirm(T('confirmRestore', 'Restore defaults'))) return;
        let builtin = [];
        try {
            if (gc()) builtin = gc().getRules().filter(r => r.builtin).map(normalizeRule);
        } catch (e) {}
        const customs = rules.filter(r => !r.builtin);
        commit([...builtin, ...customs]);
    };

    const exportJson = () => {
        try {
            const payload = {
                format: 'rw-completion-rules',
                version: 2,
                exportedAt: new Date().toISOString(),
                rules: rules.map(r => {
                    const c = {...r}; delete c.enabled; return c;
                })
            };
            const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json;charset=utf-8'});
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'completion-rules-' + Date.now() + '.json';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
            setToast(T('exportOk', 'Exported'));
        } catch (e) { setToast(String(e && e.message || e)); }
    };

    const importJson = async (file) => {
        if (!file) return;
        try {
            const text = await file.text();
            const data = JSON.parse(text);
            if (!Array.isArray(data) && (!data || data.format !== 'rw-completion-rules')) {
                throw new Error('bad format');
            }
            const incoming = (Array.isArray(data) ? data : data.rules);
            if (!Array.isArray(incoming)) throw new Error('bad format');
            if (!window.confirm(T('confirmImport', 'Replace all rules?'))) return;
            const normalized = incoming.filter(r => !isObsolete(r)).map(r => normalizeRule({...r, enabled: true}));
            commit(normalized);
            setToast(T('importOk', 'Imported {n} rules').replace('{n}', String(normalized.length)));
        } catch (e) { setToast(T('importFail', 'Import failed')); }
    };

    return (
        <div style={S.root}>
            <div style={S.head}>
                <strong style={S.hTitle}>{T('title', 'Code Completion Rules')} <span style={S.count}>{grouped.length}{T('groups', ' groups')}</span></strong>
                <div style={{display: 'flex', gap: 6}}>
                    <IconBtn title={T('export', 'Export .json')} onClick={exportJson}><ExportIcon size={15} /></IconBtn>
                    <IconBtn title={T('import', 'Import .json')} onClick={() => fileRef.current && fileRef.current.click()}><ImportIcon size={15} /></IconBtn>
                    <input ref={fileRef} type="file" accept=".json,application/json"
                        style={{display: 'none'}} onChange={e => { importJson(e.target.files && e.target.files[0]); e.target.value = ''; }} />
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
                {filtered.map(g => (
                    <div key={g.key} style={{...S.card, opacity: g.enabled === false ? .5 : 1}}>
                        <div style={S.cardTop}>
                            <span style={S.cardTitle}>{g.title}</span>
                            <span style={{...S.tag, background: g.mode === 'insert' ? 'var(--ui-tertiary, #888)' : C.accent}}>
                                {g.builtin ? T('builtin', 'Built-in') : T('custom', 'Custom')}
                            </span>
                        </div>
                        <div style={S.meta}>
                            <span style={S.opcode}>{g.opcode}</span>
                            <span style={S.metaSmall}>{g.libid} · {g.label}</span>
                            {g.applyXmls.length > 1 && (
                                <span style={S.variantCountTag}>×{g.applyXmls.length}</span>
                            )}
                            {g.matchMode === 'exact' && <span style={S.exactTag}>{T('matchExact', 'Exact')}</span>}
                        </div>
                        <div style={S.cardActions}>
                            <IconBtn title={g.enabled === false ? T('off', 'Disabled') : T('on', 'Enabled')}
                                onClick={() => toggle(g)} tone={g.enabled === false ? undefined : 'primary'}>
                                <PowerIcon size={14} />
                            </IconBtn>
                            <IconBtn title={T('edit', 'Edit')} onClick={() => setEditing({rule: g, members: g.members})}>
                                <EditIcon size={14} />
                            </IconBtn>
                            <IconBtn title={T('del', 'Delete')} onClick={() => remove(g)}><DeleteIcon size={14} /></IconBtn>
                        </div>
                    </div>
                ))}
            </div>
            {toast && <div style={S.toast}>{toast}</div>}
            {editing && <RuleDialog initial={editing.rule} onSave={saveRule} onClose={() => setEditing(null)} />}
        </div>
    );
}
CompletionTab.propTypes = {};

const S = {
    root: {display: 'flex', flexDirection: 'column', height: '100%', boxSizing: 'border-box', padding: 10, font: '13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif', color: C.fg, position: 'relative'},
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
    variantCountTag: {fontSize: 11, padding: '0 6px', borderRadius: 10, border: `1px solid ${C.tertiary}`, color: C.accent},
    exactTag: {fontSize: 11, padding: '0 6px', borderRadius: 10, border: `1px solid ${C.accent}`, color: C.accent},
    cardActions: {display: 'flex', gap: 6, marginTop: 7},
    label: {display: 'block', margin: '10px 0 4px', fontWeight: 600, fontSize: 12},
    input: {width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: 6, border: `1px solid ${C.tertiary}`, background: C.secondary, color: 'inherit'},
    textarea: {flex: 1, boxSizing: 'border-box', padding: 8, borderRadius: 6, border: `1px solid ${C.tertiary}`, background: C.secondary, color: 'inherit', fontFamily: 'monospace', fontSize: 12, minHeight: 66, resize: 'vertical', width: '100%'},
    variantTag: {flex: '0 0 auto', minWidth: 20, height: 20, borderRadius: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: 'var(--ui-modal-header-foreground, #fff)', marginTop: 8},
    linkBtn: {display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 4, padding: '4px 2px', border: 'none', background: 'transparent', color: C.accent, fontSize: 12, cursor: 'pointer'},
    modeRow: {display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap'},
    radio: {fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4},
    modeTag: {fontSize: 11, padding: '1px 6px', borderRadius: 10, color: 'var(--ui-modal-header-foreground, #fff)'},
    note: {fontSize: 11, opacity: .7, marginTop: 8},
    previewBox: {border: `1px dashed ${C.tertiary}`, borderRadius: 8, minHeight: 56, padding: 8, background: C.preview, display: 'flex', alignItems: 'center', justifyContent: 'center'},
    switcher: {display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 6},
    switchCount: {fontSize: 11, opacity: .8, minWidth: 70, textAlign: 'center'},
    err: {color: '#e53935', fontSize: 12, marginTop: 8},
    dlgFoot: {display: 'flex', gap: 8, justifyContent: 'flex-end', padding: '10px 12px', borderTop: `1px solid ${C.tertiary}`},
    btn: {display: 'inline-flex', alignItems: 'center', gap: 5, border: 'none', background: C.accent, color: 'var(--ui-modal-header-foreground, #fff)', borderRadius: 6, padding: '7px 14px', cursor: 'pointer', fontWeight: 600},
    btnGhost: {display: 'inline-flex', alignItems: 'center', gap: 5, background: 'transparent', color: C.fg, border: `1px solid ${C.tertiary}`, borderRadius: 6, padding: '7px 14px', cursor: 'pointer'},
    toast: {position: 'absolute', bottom: 8, left: 10, right: 10, padding: '6px 10px', borderRadius: 6, background: C.accent, color: 'var(--ui-modal-header-foreground, #fff)', fontSize: 12, textAlign: 'center'}
};

export {T};

