/**
 * @fileoverview
 * XML -> sb3 JSON blocks 转换器（.rj2 加载核心）。
 *
 * .rj2 的积木分片是 scratch-vm Blocks#toXML() 生成的标准 scratch-blocks XML
 * （顶层 <block> 带 x/y，mutation/inputs/fields/next 齐全）。本模块把它还原成
 * scratch-vm deserializeProject 能直接吃的 sb3 blocks 对象：
 *   - 普通块 -> {opcode,next,parent,inputs,fields,shadow,topLevel,x,y(,mutation,comment)}
 *   - 原始值块（math_number/text/...）-> [常量, 值(, id)] 压缩数组
 *   - inputs 用 [1,block] / [2,block] / [3,block,shadow] 关系码
 * 这样"XML 直接变成编辑器里的积木"对用户完全透明，文件里始终是纯 XML。
 *
 * 只依赖 DOMParser，主线程与 Worker 均可运行。
 */

// sb3 原始值块常量（与 scratch-vm sb3.js 保持一致）
const PRIMITIVE_INFO = {
    math_number: [4, 'NUM'],
    math_positive_number: [5, 'NUM'],
    math_whole_number: [6, 'NUM'],
    math_integer: [7, 'NUM'],
    math_angle: [8, 'NUM'],
    colour_picker: [9, 'COLOUR'],
    text: [10, 'TEXT'],
    event_broadcast_menu: [11, 'BROADCAST_OPTION'],
    data_variable: [12, 'VARIABLE'],
    data_listcontents: [13, 'LIST']
};
const INPUT_SAME_BLOCK_SHADOW = 1;
const INPUT_BLOCK_NO_SHADOW = 2;
const INPUT_DIFF_BLOCK_SHADOW = 3;

const nodeName = node => (node && node.nodeName ? node.nodeName : '').replace(/^.*:/, '').toLowerCase();

let _uidCounter = 0;
const makeId = () => `rj2_${Date.now().toString(36)}_${(_uidCounter++).toString(36)}`;

const attr = (node, name) => {
    if (!node || !node.getAttribute) return null;
    let v = node.getAttribute(name);
    if (v === null) {
        // 兼容带命名空间的属性
        try { v = node.getAttributeNS('http://www.w3.org/1999/xhtml', name); } catch (e) { v = null; }
    }
    return v;
};

const XML_NS = 'http://www.w3.org/1999/xhtml';

/**
 * 容错规范化积木 XML：AI 通过 rw edit / rw seg 写入时经常出现
 * BOM、<?xml ...?> 声明、未转义的 &、以及嵌套 <xml> 外壳，
 * 这些都会让 application/xml 解析失败并被还原成 {}（保存时报「XML 为空」）。
 * 这里统一剥掉容器外壳、修复实体，保证始终是单一 <xml> 根。
 */
export const normalizeBlocksXmlText = raw => {
    let s = String(raw == null ? '' : raw).replace(/^\uFEFF/, '').trim();
    if (!s) return `<xml xmlns="${XML_NS}"></xml>`;
    s = s.replace(/^<\?xml[\s\S]*?\?>\s*/i, '');
    s = s.replace(/^<!DOCTYPE[\s\S]*?>\s*/i, '');
    // 修复 AI 把 JSON 字符串转义带进 XML 属性造成的字面 \"（XML 中该转义非法，
    // 会让 type=\"event_whenflagclicked\" 变成带反斜杠的积木类型而渲染失败）
    s = s.replace(/\\"/g, '"');
    // 修复未转义的 &，保留已有实体与数字字符引用
    s = s.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
    // 剥掉所有 <xml ...> / </xml> 外壳（含 AI 误写入的嵌套根）
    s = s.replace(/<\/?xml(?:\s[^>]*)?>/gi, '').trim();
    return `<xml xmlns="${XML_NS}">${s}</xml>`;
};

/** 解析一段规范化后的 XML 文本为 DOM Document */
const parseXml = xmlText => {
    const text = normalizeBlocksXmlText(xmlText);
    if (typeof DOMParser === 'undefined') {
        throw new Error('xml2blocks: 当前环境缺少 DOMParser');
    }
    return new DOMParser().parseFromString(text, 'application/xml');
};

/** 直接子元素过滤 */
const childElements = node => {
    const out = [];
    for (let i = 0; i < node.childNodes.length; i++) {
        if (node.childNodes[i].nodeType === 1) out.push(node.childNodes[i]);
    }
    return out;
};

/**
 * 把一段积木 XML（<xml>…</xml>）转换成 sb3 blocks 对象。
 * @param {string} xmlText XML 文本
 * @returns {object} blockId -> block JSON（已按 sb3 压缩）
 */
export const xmlToSb3Blocks = xmlText => {
    const doc = parseXml(xmlText || '<xml/>');
    if (!doc || doc.getElementsByTagName('parsererror').length) {
        return {};
    }
    const root = doc.documentElement;
    // 第一遍：收集所有 <block>/<shadow> 节点，建立 id -> 原始描述
    const raw = {};           // id -> {node, isShadow, fields, mutation, inputRefs, nextRef, commentId}
    const orderedIds = [];

    const collect = node => {
        const nm = nodeName(node);
        if (nm !== 'block' && nm !== 'shadow') return;
        let id = attr(node, 'id');
        if (!id || Object.prototype.hasOwnProperty.call(raw, id)) id = makeId();
        const isShadow = nm === 'shadow';
        const desc = {
            id,
            node,
            isShadow,
            type: attr(node, 'type') || '',
            fields: {},
            mutation: null,
            inputRefs: [],   // {name, blockId, shadowId}
            nextRef: null,
            commentId: null,
            hasParent: false,
            hasExplicitX: attr(node, 'x') !== null,
            explicitPos: attr(node, 'x') !== null || attr(node, 'y') !== null,
            topLevel: attr(node, 'x') !== null || attr(node, 'y') !== null,
            x: parseFloat(attr(node, 'x') || '0') || 0,
            y: parseFloat(attr(node, 'y') || '0') || 0
        };
        raw[id] = desc;
        orderedIds.push(id);

        const kids = childElements(node);
        for (let i = 0; i < kids.length; i++) {
            const c = kids[i];
            const cn = nodeName(c);
            if (cn === 'field') {
                const name = attr(c, 'name') || '';
                const value = c.textContent || '';
                const fieldId = attr(c, 'id');
                const varType = attr(c, 'variabletype');
                const f = {name, value};
                if (fieldId !== null) f.id = fieldId;
                if (varType !== null) f.variableType = varType;
                desc.fields[name] = f;
            } else if (cn === 'mutation') {
                desc.mutation = mutationFromDom(c);
            } else if (cn === 'value' || cn === 'statement') {
                const name = attr(c, 'name') || '';
                const blocks = childElements(c).filter(k => /^(block|shadow)$/.test(nodeName(k)));
                const ref = {name, blockId: null, shadowId: null};
                for (let j = 0; j < blocks.length; j++) {
                    const b = blocks[j];
                    const bid = ensureCollected(b);
                    if (raw[bid]) raw[bid].hasParent = true;
                    if (nodeName(b) === 'shadow') ref.shadowId = bid;
                    else if (!ref.blockId) ref.blockId = bid;
                    else ref.shadowId = bid;
                }
                // 只有一个 shadow，没有独立 block -> 同一块（未遮挡 shadow）
                if (!ref.blockId && ref.shadowId) ref.blockId = ref.shadowId;
                desc.inputRefs.push(ref);
            } else if (cn === 'next') {
                // 容错：AI 常把后续积木写成平铺的 <next><block A/><next><block B/></next></next>
                // 或 <next><block A/><block B/></next>，而不是把 B 嵌套在 A 的 <next> 内。
                // 按文档顺序把该 <next> 下所有 <block>/<shadow> 与嵌套 <next> 内的块串成
                // 一条 next 链，避免后续积木丢失或变成离散顶层块。
                const chain = [];
                const walkNext = container => {
                    const kids = childElements(container);
                    for (let k = 0; k < kids.length; k++) {
                        const kk = kids[k];
                        const kn = nodeName(kk);
                        if (kn === 'block' || kn === 'shadow') chain.push(kk);
                        else if (kn === 'next') walkNext(kk);
                    }
                };
                walkNext(c);
                let prevId = desc.id;
                for (let j = 0; j < chain.length; j++) {
                    const nid = ensureCollected(chain[j]);
                    if (raw[nid]) raw[nid].hasParent = true;
                    if (raw[prevId]) raw[prevId].nextRef = nid;
                    prevId = nid;
                }
            } else if (cn === 'comment') {
                desc.commentId = attr(c, 'id');
            }
        }
        return id;
    };

    const ensureCollected = node => {
        let id = attr(node, 'id');
        if (id && Object.prototype.hasOwnProperty.call(raw, id)) return id;
        // 无 id 的 <block>/<shadow>（AI 生成的裸 XML 常见）必须返回 collect 自身创建的 id；
        // 不能用 orderedIds 最后一项，因为 collect 递归子节点后最后一项已是更深层块，
        // 会让 <next> 指错块、整条脚本散成离散顶层块。
        return collect(node);
    };

    // 收集所有顶层块
    const topKids = childElements(root);
    for (let i = 0; i < topKids.length; i++) collect(topKids[i]);

    // 自动布局：AI 通过 rw seg insert / rw edit ... replace 追加的顶层 <block>
    // 通常不带 x/y；若仅凭 x/y 判定 topLevel，这些块会进入 VM 却不被
    // scratch-vm 的 blocks.toXML() 输出，表现为「积木数量增加但积木区不渲染」。
    // 这里按结构判定：没有父块（既非 next 目标，也非 input 子块）的块即顶层脚本，
    // 并为缺坐标的顶层块自动分配不与现有脚本重叠的 (x, y)。
    const allDescs = orderedIds.map(id => raw[id]).filter(Boolean);
    const topDescs = allDescs.filter(d => !d.hasParent);
    const positioned = topDescs.filter(d => d.explicitPos);
    const withX = positioned.filter(d => d.hasExplicitX);
    let baseX = withX.length ? Math.min(...withX.map(d => d.x)) : 40;
    let nextY = positioned.length ? Math.max(...positioned.map(d => d.y)) + 160 : 40;
    topDescs.forEach(d => {
        if (!d.explicitPos) {
            d.x = baseX;
            d.y = nextY;
            nextY += 160;
            d.explicitPos = true;
        }
        d.topLevel = true;
    });
    allDescs.forEach(d => {
        if (d.hasParent) d.topLevel = false;
    });

    // 第二遍：自底向上生成 sb3 表示；原始值块压成数组
    const built = {}; // id -> object | array
    const building = {};
    const build = id => {
        if (Object.prototype.hasOwnProperty.call(built, id)) return built[id];
        if (building[id]) return null; // 防御环
        building[id] = true;
        const desc = raw[id];
        if (!desc) { building[id] = false; return null; }

        // 原始值块（如 math_number）压成 [常量, 值, id?]
        const prim = PRIMITIVE_INFO[desc.type];
        if (prim) {
            const f = desc.fields[prim[1]] || {value: ''};
            const arr = [prim[0], f.value];
            if (desc.type === 'event_broadcast_menu' || desc.type === 'data_variable' ||
                desc.type === 'data_listcontents') {
                if (f.id !== undefined) arr.push(f.id);
                if (desc.topLevel) {
                    arr.push(Math.round(desc.x));
                    arr.push(Math.round(desc.y));
                }
            }
            built[id] = arr;
            building[id] = false;
            return arr;
        }

        const block = {
            opcode: desc.type,
            next: desc.nextRef,
            parent: null,
            inputs: {},
            fields: {},
            shadow: desc.isShadow,
            topLevel: !!desc.topLevel
        };
        if (desc.topLevel) {
            block.x = Math.round(desc.x);
            block.y = Math.round(desc.y);
        } else {
            block.topLevel = false;
        }
        if (desc.mutation) block.mutation = desc.mutation;
        if (desc.commentId) block.comment = desc.commentId;

        for (const name in desc.fields) {
            const f = desc.fields[name];
            const arr = [f.value];
            if (f.id !== undefined) arr.push(f.id);
            block.fields[name] = arr;
        }
        for (let i = 0; i < desc.inputRefs.length; i++) {
            const ref = desc.inputRefs[i];
            const b = ref.blockId ? build(ref.blockId) : null;
            const s = ref.shadowId ? build(ref.shadowId) : null;
            const bRef = ref.blockId;   // 原始值块被内联成数组后，用数组本身作为引用
            const sRef = ref.shadowId;
            const bVal = (b && Array.isArray(b)) ? b : bRef;
            const sVal = (s && Array.isArray(s)) ? s : sRef;
            if (!bVal && !sVal) continue;
            if (bVal && sVal && bVal === sVal) {
                block.inputs[ref.name] = [INPUT_SAME_BLOCK_SHADOW, bVal];
            } else if (sVal && !bVal) {
                block.inputs[ref.name] = [INPUT_SAME_BLOCK_SHADOW, sVal];
            } else if (!sVal) {
                block.inputs[ref.name] = [INPUT_BLOCK_NO_SHADOW, bVal];
            } else {
                block.inputs[ref.name] = [INPUT_DIFF_BLOCK_SHADOW, bVal, sVal];
            }
        }

        built[id] = block;
        building[id] = false;
        return block;
    };

    for (let i = 0; i < orderedIds.length; i++) build(orderedIds[i]);

    // 第三遍：设置 parent 指针（next / input 引用的块）
    const setParents = id => {
        const val = built[id];
        if (!val || Array.isArray(val) || typeof val !== 'object') return;
        if (val.next && built[val.next] && !Array.isArray(built[val.next])) {
            built[val.next].parent = id;
            setParents(val.next);
        }
        for (const name in val.inputs) {
            const desc = val.inputs[name];
            for (let i = 1; i < desc.length; i++) {
                const ref = desc[i];
                if (typeof ref === 'string' && built[ref] && !Array.isArray(built[ref])) {
                    built[ref].parent = id;
                    setParents(ref);
                }
            }
        }
    };
    for (let i = 0; i < orderedIds.length; i++) setParents(orderedIds[i]);

    // 只保留非内联的普通块（原始值块已作为数组内联到 input，不需要独立条目）
    const result = {};
    for (let i = 0; i < orderedIds.length; i++) {
        const id = orderedIds[i];
        if (Array.isArray(built[id])) continue;
        if (built[id]) result[id] = built[id];
    }
    return result;
};

/** mutation DOM -> 对象 */
const mutationFromDom = node => {
    const m = {tagName: 'mutation', children: []};
    for (let i = 0; i < node.attributes.length; i++) {
        const a = node.attributes[i];
        const nm = a.name.replace(/^.*:/, '');
        if (nm === 'xmlns') continue;
        m[nm] = a.value;
    }
    const kids = childElements(node).filter(k => nodeName(k) === 'mutation');
    for (let i = 0; i < kids.length; i++) m.children.push(mutationFromDom(kids[i]));
    return m;
};

export default xmlToSb3Blocks;
