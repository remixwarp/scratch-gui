/**
 * @fileoverview
 * rw 命令引擎 —— 面向 AI 的 RemixWarp 作品文件操作（rw编辑器命令规范 v2）。
 *
 * 作品文件树（与 .rj3 / 超级重构一致）：
 *   RJ-Index/ba              索引名称表（标准 Scratch targets 数组）
 *   RJ-Index/manifest.json   项目顶层字段
 *   <角色目录>/代码/meta.json
 *   <角色目录>/积木/blocks.xml
 *   <角色目录>/造型/<md5ext>
 *   <角色目录>/声音/<md5ext>
 *
 * 所有命令返回统一结构 {status, lines:[{text, cls}], data}，
 * status 遵循 HTTP 语义：200/400/404/409/416/422。
 */

import {xmlToSb3Blocks, normalizeBlocksXmlText} from '../rj/xml2blocks.js';

const MAX_OUTPUT = 12000;
const STATUSES = {
    OK: 200,
    BAD: 400,
    NOT_FOUND: 404,
    STALE: 409,
    RANGE: 416,
    NO_CONTEXT: 422
};

// 原始值块类型码（与 rj/xml2blocks.js 一致）
const PRIMITIVE = {
    math_number: 4, math_positive_number: 5, math_whole_number: 6,
    math_integer: 7, math_angle: 8, colour_picker: 9, text: 10,
    event_broadcast_menu: 11, data_variable: 12, data_listcontents: 13
};

const norm = p => String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
const joinPath = (a, b) => {
    const base = norm(a);
    const rel = norm(b);
    if (!rel || rel === '.') return base;
    if (rel === '..') return base.split('/').slice(0, -1).join('/');
    return base ? `${base}/${rel}` : rel;
};
const parentDir = p => norm(p).split('/').slice(0, -1).join('/');

/** rw sprite create / rw costume add 的默认矢量造型（48x48 居中圆形） */
const DEFAULT_COSTUME_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">' +
    '<circle cx="24" cy="24" r="20" fill="#4c97ff" stroke="#ffffff" stroke-width="2"/>' +
    '</svg>';

/** 解析带引号的参数（仅新命令使用，不影响现有命令的空格分词） */
const parseQuotedArgs = args => {
    const raw = (args || []).join(' ').trim();
    const tokens = [];
    let cur = '';
    let quote = null;
    for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (quote) {
            if (ch === quote) quote = null;
            else cur += ch;
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (/\s/.test(ch)) {
            if (cur) { tokens.push(cur); cur = ''; }
        } else {
            cur += ch;
        }
    }
    if (cur) tokens.push(cur);
    return tokens;
};

/** 从 SVG 的 viewBox / width / height 推断旋转中心 */
const inferRotationCenter = svg => {
    const vb = String(svg || '').match(/viewBox\s*=\s*["']\s*([-\d.]+)[,\s]+([-\d.]+)[,\s]+([-\d.]+)[,\s]+([-\d.]+)\s*["']/i);
    if (vb) return {x: Number(vb[1]) + Number(vb[3]) / 2, y: Number(vb[2]) + Number(vb[4]) / 2};
    const w = String(svg || '').match(/width\s*=\s*["']\s*([\d.]+)/i);
    const h = String(svg || '').match(/height\s*=\s*["']\s*([\d.]+)/i);
    return {x: (w ? Number(w[1]) : 48) / 2, y: (h ? Number(h[1]) : 48) / 2};
};

/** 通过 VM storage 注册 SVG 资源，得到真实 Scratch assetId / md5ext */
const createSvgCostumeAsset = (vm, svg) => {
    const storage = vm && vm.runtime && vm.runtime.storage;
    if (!storage || typeof storage.createAsset !== 'function') return null;
    const fmt = storage.DataFormat && storage.DataFormat.SVG ? storage.DataFormat.SVG : 'svg';
    const asset = storage.createAsset(
        storage.AssetType.ImageVector,
        fmt,
        new TextEncoder().encode(svg),
        null,
        true
    );
    const md5ext = `${asset.assetId}.${fmt}`;
    return {asset, assetId: asset.assetId, md5ext, md5: md5ext, dataFormat: fmt};
};

/** sb3 blocks 对象 -> scratch-blocks XML（优先用 VM 的 Blocks#toXML，回退自实现） */
const escapeXml = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const inputTagName = (blocks, id) => {
    const b = blocks && blocks[id];
    if (!b) return 'value';
    if (PRIMITIVE[b.opcode] || /^(data_|colour_|math_|text$|event_broadcast_menu)/.test(b.opcode)) return 'value';
    if (/^(control_|procedures_call|data_setvariableto|data_changevariableby|data_addtolist|data_deleteoflist|data_insertatlist|data_replaceitemoflist)/.test(b.opcode)) return 'statement';
    return 'value';
};

const serializeNode = (blocks, id, blocksSeen, asShadow) => {
    const b = blocks[id];
    if (!b || blocksSeen.has(id)) return '';
    blocksSeen.add(id);
    const tag = asShadow ? 'shadow' : 'block';
    let attrs = `type="${escapeXml(b.opcode)}" id="${escapeXml(id)}"`;
    if (b.topLevel) attrs += ` x="${Math.round(b.x || 0)}" y="${Math.round(b.y || 0)}"`;
    let inner = '';
    if (b.mutation && typeof b.mutation === 'object') {
        const mutAttrs = Object.keys(b.mutation)
            .filter(k => k !== 'children' && k !== 'xmlns' && b.mutation[k] != null)
            .map(k => `${k}="${escapeXml(b.mutation[k])}"`).join(' ');
        const children = Array.isArray(b.mutation.children) ?
            b.mutation.children.map(c => `<${escapeXml(c.tagName || 'mutation')} ${Object.keys(c).filter(k => k !== 'tagName').map(k => `${k}="${escapeXml(c[k])}"`).join(' ')}/>`).join('') : '';
        inner += `<mutation ${mutAttrs}>${children}</mutation>`;
    }
    Object.keys(b.fields || {}).forEach(name => {
        const f = b.fields[name];
        if (!Array.isArray(f)) return;
        let fa = `name="${escapeXml(name)}"`;
        if (f[1] != null) fa += ` id="${escapeXml(f[1])}"`;
        if (f[2] != null) fa += ` variabletype="${escapeXml(f[2])}"`;
        inner += `<field ${fa}>${escapeXml(f[0])}</field>`;
    });
    const emitRef = ref => {
        if (Array.isArray(ref)) {
            const t = PRIMITIVE[ref[0]] ? Object.keys(PRIMITIVE).find(k => PRIMITIVE[k] === ref[0]) : '';
            if (!t) return '';
            let sa = `type="${t}"`;
            const fieldName = {
                math_number: 'NUM', math_positive_number: 'NUM', math_whole_number: 'NUM',
                math_integer: 'NUM', math_angle: 'NUM', colour_picker: 'COLOUR', text: 'TEXT',
                event_broadcast_menu: 'BROADCAST_OPTION', data_variable: 'VARIABLE', data_listcontents: 'LIST'
            }[t];
            if (ref[2] != null) sa += ` id="${escapeXml(ref[2])}"`;
            return `<shadow ${sa}><field name="${fieldName}">${escapeXml(ref[1])}</field></shadow>`;
        }
        return serializeNode(blocks, ref, blocksSeen, false);
    };
    Object.keys(b.inputs || {}).forEach(name => {
        const inp = b.inputs[name];
        if (!Array.isArray(inp)) return;
        const tagName = inputTagName(blocks, typeof inp[1] === 'string' ? inp[1] : null);
        let content = '';
        if (inp[0] === 1) content = emitRef(inp[1]);
        else if (inp[0] === 2) content = emitRef(inp[1]);
        else if (inp[0] === 3) content = emitRef(inp[1]) + emitRef(inp[2]);
        if (content) inner += `<${tagName} name="${escapeXml(name)}">${content}</${tagName}>`;
    });
    if (b.next) {
        const nextXml = serializeNode(blocks, b.next, blocksSeen, false);
        if (nextXml) inner += `<next>${nextXml}</next>`;
    }
    return `<${tag} ${attrs}>${inner}</${tag}>`;
};

export const blocksToXml = blocks => {
    const seen = new Set();
    const roots = Object.keys(blocks || {}).filter(id => blocks[id] && blocks[id].topLevel);
    const body = roots.map(id => serializeNode(blocks, id, seen, false)).join('');
    return `<xml xmlns="http://www.w3.org/1999/xhtml">${body}</xml>`;
};

/** 扫描 XML 中所有配平的 <block ...>...</block> 段（前序：先外后内，含嵌套层级） */
export const splitBlockSegments = xml => {
    const text = String(xml || '');
    const tagRe = /<(\/?)(block|shadow)\b([^>]*)>/g;
    const stack = [];
    const segs = [];
    let m;
    while ((m = tagRe.exec(text)) !== null) {
        const full = m[0];
        const closing = m[1] === '/';
        const selfClose = !closing && /\/\s*$/.test(m[3]);
        if (closing) {
            const open = stack.pop();
            if (open && open.seg) {
                open.seg.end = m.index + full.length;
                open.seg.content = text.slice(open.seg.start, open.seg.end);
            }
            continue;
        }
        const typeMatch = m[3].match(/\btype="([^"]*)"/);
        const parentFrame = stack.length ? stack[stack.length - 1] : null;
        const parentIndex = parentFrame ?
            (parentFrame.seg ? parentFrame.seg.index : parentFrame.parentIndex) : null;
        if (m[2] === 'block') {
            const seg = {
                index: segs.length + 1,
                level: stack.filter(f => !!f.seg).length,
                type: typeMatch ? typeMatch[1] : '',
                start: m.index,
                end: selfClose ? m.index + full.length : null,
                content: selfClose ? full : '',
                parentIndex
            };
            segs.push(seg);
            if (!selfClose) stack.push({tag: 'block', seg, parentIndex});
        } else {
            stack.push({tag: 'shadow', seg: null, parentIndex});
        }
    }
    return segs;
};

const codeOf = status => (status === 200 ? 'ok' : 'error');

/** 创建 rw 引擎实例 */
export const createRWEngine = (options = {}) => {
    const state = {
        opened: false,
        title: '',
        cwd: '',
        files: {},          // 相对路径 -> 文本
        dirs: new Set(),
        targetTable: [],    // [{index,name,isStage,dir,target}]
        targetIndex: -1,
        segVersion: 0,
        listedVersion: -1,
        dirty: new Set(),
        backups: {},
        undoStack: [],
        originalProject: null,
        project: null,
        vmFingerprint: ''
    };
    const getVm = options.getVm || (() => {
        try {
            const store = window.ReduxStore;
            const vm = store && store.getState().scratchGui.vm;
            if (vm) return vm;
        } catch (e) { /* ignore */ }
        try {
            return window.vm || window.scratchVM || null;
        } catch (e) {
            return null;
        }
    });

    const out = (status, lines, data) => ({
        status,
        lines: Array.isArray(lines) ? lines : [String(lines == null ? '' : lines)],
        data
    });
    const line = (text, cls = 'info') => ({text: String(text), cls});

    /** 计算当前 VM 作品指纹：检测用户在编辑器里的拖动/修改，驱动工作树双向同步 */
    const vmFingerprintOf = vm => {
        try {
            const json = vm.toJSON();
            const str = typeof json === 'string' ? json : JSON.stringify(json);
            let h = 2166136261;
            for (let i = 0; i < str.length; i++) {
                h ^= str.charCodeAt(i);
                h = Math.imul(h, 16777619);
            }
            return `${str.length}:${(h >>> 0).toString(36)}`;
        } catch (e) {
            return '';
        }
    };

    /**
     * 编辑器 → rw 工作树的自动增量同步。
     * 用户在编辑器里拖出积木后 VM 会变化，而 rw 工作树此前只在首次打开时
     * 建一次快照，导致 AI 永远读到旧文件。这里在每条命令前核对指纹：
     * 无未保存 AI 改动且指纹变化时立即重建工作树；dirty 非空时保护 AI 改动。
     */
    const refreshFromVM = (force = false) => {
        const vm = getVm();
        if (!vm || typeof vm.toJSON !== 'function') return null;
        if (state.opened && !force) {
            if (state.dirty.size > 0) return null;
            if (vmFingerprintOf(vm) === state.vmFingerprint) return null;
        }
        const prev = state.targetIndex >= 0 ? state.targetTable[state.targetIndex] : null;
        const prevCwd = state.cwd;
        const err = openFromVM();
        if (err) return err;
        if (prev) {
            const idx = state.targetTable.findIndex(it => it.name === prev.name || it.dir === prev.dir);
            if (idx >= 0) {
                state.targetIndex = idx;
                state.cwd = state.targetTable[idx].dir;
            }
        } else if (prevCwd && state.dirs.has(prevCwd)) {
            state.cwd = prevCwd;
        }
        return null;
    };

    // 编辑器中已有作品（即使没有任何积木）时，自动从当前 VM 同步文件树，
    // 避免 AI 被要求先 rw open 却又无法获取作品上下文的死锁。
    const ensureOpen = () => {
        const err = refreshFromVM(false);
        if (err) return err;
        if (state.opened) return null;
        return out(STATUSES.NO_CONTEXT, [
            line('422 未打开作品。请先在编辑器中打开一个作品', 'error')
        ]);
    };
    const ensureIndex = () => {
        const err = ensureOpen();
        if (err) return err;
        return state.targetTable.length ? null : out(STATUSES.NO_CONTEXT, [
            line('422 未建立索引。请先执行 rw index', 'error')
        ]);
    };

    const addDir = d => {
        let cur = norm(d);
        while (cur) {
            state.dirs.add(cur);
            cur = parentDir(cur);
        }
    };
    const setFile = (path, content) => {
        const p = norm(path);
        addDir(parentDir(p));
        state.files[p] = String(content == null ? '' : content);
    };

    /** 从当前 VM 的作品重建 rw 工作树 */
    const openFromVM = () => {
        const vm = getVm();
        if (!vm || typeof vm.toJSON !== 'function') {
            return out(STATUSES.NO_CONTEXT, [line('422 无法获取 VM', 'error')]);
        }
        let project;
        try {
            project = JSON.parse(vm.toJSON());
        } catch (e) {
            return out(STATUSES.NO_CONTEXT, [line('422 无法读取当前作品：' + e.message, 'error')]);
        }
        state.files = {};
        state.dirs = new Set(['']);
        state.project = project;
        state.originalProject = JSON.parse(JSON.stringify(project));
        state.dirty = new Set();
        state.backups = {};
        state.undoStack = [];
        state.segVersion = 0;
        state.listedVersion = -1;
        state.cwd = '';
        state.targetIndex = -1;
        state.opened = true;

        const runtimeTargets = (vm.runtime && Array.isArray(vm.runtime.targets)) ?
            vm.runtime.targets.filter(t => t && t.isOriginal) : [];
        const targets = project.targets || [];
        state.targetTable = targets.map((t, i) => {
            const isStage = !!t.isStage;
            const dir = isStage ? '背景' : `角色${i}`;
            return {index: i, name: t.name, isStage, dir, target: t};
        });

        // 索引表 RJ-Index/ba（标准 Scratch targets 数组结构）
        setFile('RJ-Index/ba', JSON.stringify(targets, null, 2));
        const extras = {};
        Object.keys(project).forEach(k => {
            if (k !== 'targets' && k !== 'monitors') extras[k] = project[k];
        });
        setFile('RJ-Index/manifest.json', JSON.stringify({
            magic: 'RemixWarp-RJ3-Project', format: 'rj3', title: project.meta && project.meta.name || '',
            monitors: project.monitors || [], project: extras
        }, null, 2));

        state.targetTable.forEach((info, i) => {
            const t = info.target;
            // 按角色名匹配 runtime target，避免过滤/顺序差异导致读到别的角色的积木
            const rt = runtimeTargets.find(x => x && x.sprite &&
                (!!x.isStage === !!info.isStage) &&
                (info.isStage || x.sprite.name === t.name)) || runtimeTargets[i];
            const prefix = info.dir;
            setFile(`${prefix}/代码/meta.json`, JSON.stringify({
                ext: 'sb3', targetIndex: i, name: t.name, isStage: info.isStage,
                note: '超级重构预留目录；可在该目录添加代码文件'
            }, null, 2));
            let xml = '';
            try {
                if (rt && rt.blocks && typeof rt.blocks.toXML === 'function') {
                    xml = rt.blocks.toXML(rt.comments || t.comments || {}) || '';
                }
            } catch (e) { /* fall back */ }
            if (!/^\s*<xml[\s>]/i.test(xml)) xml = blocksToXml(t.blocks || {});
            setFile(`${prefix}/积木/blocks.xml`, xml);
            (t.costumes || []).forEach(c => {
                const name = c.md5ext || `${c.assetId}.${(c.dataFormat || 'png').toLowerCase()}`;
                setFile(`${prefix}/造型/${name}`, '');
            });
            (t.sounds || []).forEach(s => {
                const name = s.md5ext || `${s.assetId}.${(s.dataFormat || 'wav').toLowerCase()}`;
                setFile(`${prefix}/声音/${name}`, '');
            });
        });
        state.title = (project.meta && project.meta.name) || '';
        state.vmFingerprint = vmFingerprintOf(vm);
        return null;
    };

    const resolvePath = p => {
        const raw = norm(p);
        if (!raw) return norm(state.cwd);
        if (raw.startsWith('/')) return raw.replace(/^\/+/, '');
        return joinPath(state.cwd, raw);
    };

    const findFile = p => {
        const abs = resolvePath(p);
        if (Object.prototype.hasOwnProperty.call(state.files, abs)) return abs;
        return null;
    };

    const currentDirInfo = () => {
        const entry = state.targetTable[state.targetIndex];
        return entry ? entry.dir : null;
    };

    /** 读取当前角色的 blocks.xml 路径 */
    const currentBlocksPath = () => {
        const dir = currentDirInfo();
        if (!dir) return null;
        return `${dir}/积木/blocks.xml`;
    };

    /** 新建工作树文件（rw sprite create / rw costume add）并标记待保存 */
    const createFile = (path, content) => {
        const p = norm(path);
        setFile(p, content);
        state.dirty.add(p);
        state.segVersion += 1;
        state.listedVersion = -1;
        return true;
    };

    const commitEdit = (path, newContent) => {
        const p = norm(path);
        if (!Object.prototype.hasOwnProperty.call(state.files, p)) return false;
        state.undoStack.push({path: p, content: state.files[p]});
        if (state.undoStack.length > 100) state.undoStack.shift();
        // 所有对 blocks.xml 的写入统一规范化，保证单根 <xml> 且实体合法，
        // 避免 AI 写入嵌套 <xml> 或未转义 & 后在 rw save 时报「XML 为空」。
        state.files[p] = p.endsWith('/积木/blocks.xml') ?
            normalizeBlocksXmlText(newContent) : String(newContent);
        state.dirty.add(p);
        state.segVersion += 1;
        state.listedVersion = -1;
        return true;
    };

    const statusLine = code => `${code} ${code === 200 ? 'OK' : {
        400: '参数非法', 404: '文件或角色不存在', 409: '段号已失效（未重列就改）',
        416: '字符范围越界', 422: '未打开作品 / 未选角色'
    }[code] || ''}`;

    const reply = (code, lines, data) => out(code, [line(statusLine(code)), ...(lines || [])], data);

    // ---------------- 命令实现 ----------------
    const cmdOpen = args => {
        const arg = args[0];
        const err = openFromVM();
        if (err) return err;
        if (arg && arg !== '.' && !/^https?:/i.test(arg)) {
            // 指定路径：若运行时支持文件选择器/桌面 IPC，则尝试打开
            const api = typeof window !== 'undefined' && window.EditorPreload;
            if (api && typeof api.openLocalProject === 'function') {
                return reply(200, [line(`已请求打开：${arg}`, 'ok'), line('已同步当前作品文件树，执行 rw index 建立索引。')]);
            }
            return reply(200, [line(`rw open ${arg}（当前已从 VM 同步作品文件树）`, 'ok'), line('执行 rw index 建立索引。')]);
        }
        return reply(200, [line('已打开当前作品，执行 rw index 建立索引。', 'ok')]);
    };

    const cmdIndex = () => {
        // rw index 按规范总是重新同步当前编辑器作品，建立「角色名 → 文件夹」映射
        if (state.dirty.size > 0) {
            return reply(409, [line('409 工作区有未保存改动，请先 rw save --all 或 rw undo 后再 rw index', 'error')]);
        }
        const err = openFromVM();
        if (err) return err;
        state.targetTable.forEach((it, i) => {
            state.targetIndex = i;
        });
        state.targetIndex = -1;
        state.segVersion += 1;
        state.listedVersion = -1;
        return reply(200, [
            line('RJ-Index/ba 已读取，角色名 → 文件夹映射：', 'ok'),
            ...state.targetTable.map(it => line(`  ${it.name}${it.isStage ? ' (舞台)' : ''} -> ${it.dir}/`)),
            line(`共 ${state.targetTable.length} 个角色/舞台`)
        ], {targets: state.targetTable});
    };

    const cmdCd = args => {
        const err = ensureOpen();
        if (err) return err;
        const arg = args[0] || '';
        if (!arg || arg === '/') {
            state.cwd = '';
            return reply(200, [line('已回到作品根目录 /', 'ok')]);
        }
        if (arg === '..') {
            state.cwd = parentDir(state.cwd);
            return reply(200, [line(`当前目录：/${state.cwd || ''}`, 'ok')]);
        }
        const abs = resolvePath(arg);
        const asDir = norm(abs);
        if (Object.prototype.hasOwnProperty.call(state.files, asDir)) {
            state.cwd = parentDir(asDir);
            return reply(200, [line(`当前目录：/${state.cwd || ''}`, 'ok')]);
        }
        if (state.dirs.has(asDir)) {
            state.cwd = asDir;
            return reply(200, [line(`当前目录：/${state.cwd || ''}`, 'ok')]);
        }
        return reply(404, [line(`404 目录不存在：${arg}`, 'error')]);
    };

    const cmdTree = args => {
        const err = ensureOpen();
        if (err) return err;
        const depth = Math.max(1, Math.min(5, parseInt(args[0], 10) || 1));
        const base = norm(state.cwd);
        const outLines = [];
        const walk = (dir, level) => {
            const p = dir ? `${dir}/` : '';
            const dirs = [];
            const files = [];
            state.dirs.forEach(d => {
                if (d === dir || !d.startsWith(p)) return;
                const rest = d.slice(p.length);
                if (rest && !rest.includes('/')) dirs.push(rest);
            });
            Object.keys(state.files).forEach(f => {
                if (!f.startsWith(p)) return;
                const rest = f.slice(p.length);
                if (rest && !rest.includes('/')) files.push(rest);
            });
            dirs.sort().forEach(d => {
                outLines.push(line(`${'-'.repeat(level)}${d}`));
                if (level < depth) walk(`${dir ? dir + '/' : ''}${d}`, level + 1);
            });
            files.sort().forEach(f => outLines.push(line(`${'-'.repeat(level)}${f}`)));
        };
        walk(base, 0);
        return reply(200, outLines, {lines: outLines.map(x => x.text)});
    };

    const cmdTarget = args => {
        const err = ensureIndex();
        if (err) return err;
        const sub = (args[0] || 'list').toLowerCase();
        if (sub === 'list') {
            return reply(200, state.targetTable.map(it => line(
                `  #${it.index} ${it.name}  isStage=${it.isStage}  造型=${(it.target.costumes || []).length}  声音=${(it.target.sounds || []).length}  目录=${it.dir}`
            )), {targets: state.targetTable});
        }
        if (sub === 'use') {
            const name = (args.slice(1).join(' ') || args[1] || '').replace(/^["']|["']$/g, '');
            const idx = state.targetTable.findIndex(it => it.name === name || it.dir === name);
            if (idx < 0) return reply(404, [line(`404 角色不存在：${name}`, 'error')]);
            state.targetIndex = idx;
            state.cwd = state.targetTable[idx].dir;
            return reply(200, [line(`当前角色：${state.targetTable[idx].name}（/${state.cwd}）`, 'ok')],
                {index: idx, name: state.targetTable[idx].name});
        }
        if (sub === 'get') {
            const name = args.slice(1).join(' ').replace(/^["']|["']$/g, '');
            const item = state.targetTable.find(it => it.name === name || it.dir === name);
            if (!item) return reply(404, [line(`404 角色不存在：${name}`, 'error')]);
            return reply(200, [line(JSON.stringify(item.target, null, 2))], {target: item.target});
        }
        return reply(400, [line('400 用法：rw target list | use <角色名> | get <角色名>', 'error')]);
    };

    const statusOf = msg => {
        const m = String(msg || '').match(/^(\d{3})\s/);
        return m ? Number(m[1]) : STATUSES.BAD;
    };

    /** 按作品根绝对路径优先、当前目录相对路径其次查找文件 */
    const resolveExistingFile = p => {
        const n = norm(p);
        return Object.prototype.hasOwnProperty.call(state.files, n) ? n : findFile(n);
    };

    /** 解析造型 SVG 来源：省略 → 默认造型；<文件路径>|svg:<路径> → 工作树文件；base64:<...> → 内联 SVG */
    const resolveSvgSource = (source, label) => {
        if (!source) return {svg: DEFAULT_COSTUME_SVG, name: (label || 'costume1').trim() || 'costume1'};
        if (/^base64:/i.test(source)) {
            let svg;
            try {
                const bin = atob(source.slice(7));
                const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
                svg = new TextDecoder().decode(bytes);
            } catch (e) {
                return {error: '400 base64 解码失败：' + e.message};
            }
            if (!/<svg[\s>]/i.test(svg)) return {error: '400 base64 内容不是合法 SVG'};
            return {svg, name: (label || 'costume1').trim() || 'costume1'};
        }
        const p = norm(source.replace(/^svg:/i, ''));
        const found = resolveExistingFile(p);
        if (!found) return {error: `404 造型 SVG 文件不存在：${p}`};
        const svg = state.files[found] || '';
        if (!/<svg[\s>]/i.test(svg)) return {error: `400 文件不是合法 SVG：${p}`};
        const fallbackName = norm(p).split('/').pop().replace(/\.svg$/i, '') || 'costume1';
        return {svg, name: (label || fallbackName).trim() || fallbackName};
    };

    /** 为指定角色索引条目添加一个造型，同步工作树文件与 RJ-Index/ba */
    const addCostumeToTarget = (info, costumeName, source) => {
        const resolved = resolveSvgSource(source, costumeName);
        if (resolved.error) return {error: resolved.error};
        const assetInfo = createSvgCostumeAsset(getVm(), resolved.svg);
        if (!assetInfo) return {error: '422 无法创建造型资源：VM storage 不可用'};
        const center = inferRotationCenter(resolved.svg);
        const costume = {
            name: resolved.name,
            assetId: assetInfo.assetId,
            md5ext: assetInfo.md5ext,
            md5: assetInfo.md5,
            dataFormat: assetInfo.dataFormat,
            rotationCenterX: center.x,
            rotationCenterY: center.y,
            bitmapResolution: 1
        };
        if (!Array.isArray(info.target.costumes)) info.target.costumes = [];
        info.target.costumes.push(costume);
        info.target.currentCostume = info.target.costumes.length - 1;
        const path = `${info.dir}/造型/${assetInfo.md5ext}`;
        createFile(path, resolved.svg);
        commitEdit('RJ-Index/ba', JSON.stringify(state.targetTable.map(x => x.target), null, 2));
        return {costume, path, svg: resolved.svg};
    };

    /** rw sprite create <角色名> [造型名] [SVG文件路径|base64:<base64>] */
    const cmdSpriteCreate = args => {
        const err = ensureOpen();
        if (err) return err;
        const tokens = parseQuotedArgs(args);
        let idx = 0;
        if (tokens[0] && /^(create|add|new)$/i.test(tokens[0])) idx = 1;
        const name = (tokens[idx] || '').trim();
        if (!name) {
            return reply(400, [line('400 用法：rw sprite create <角色名> [造型名] [SVG文件路径|base64:<base64>]', 'error')]);
        }
        if (state.targetTable.some(it => String(it.name).toLowerCase() === name.toLowerCase())) {
            return reply(409, [line(`409 角色已存在：${name}`, 'error')]);
        }
        let cName = tokens[idx + 1] || 'costume1';
        let src = tokens[idx + 2] || '';
        if (!src && (/^base64:/i.test(cName) || /^svg:/i.test(cName) || resolveExistingFile(cName))) {
            src = cName;
            cName = 'costume1';
        }
        const resolved = resolveSvgSource(src, cName);
        if (resolved.error) return reply(statusOf(resolved.error), [line(resolved.error, 'error')]);
        const assetInfo = createSvgCostumeAsset(getVm(), resolved.svg);
        if (!assetInfo) return reply(422, [line('422 无法创建造型资源：VM storage 不可用', 'error')]);
        const center = inferRotationCenter(resolved.svg);
        const layerOrder = state.targetTable.reduce((m, it) => Math.max(m, Number(it.target.layerOrder) || 0), 0) + 1;
        const target = {
            isStage: false, name,
            variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {},
            currentCostume: 0,
            costumes: [{
                name: resolved.name,
                assetId: assetInfo.assetId,
                md5ext: assetInfo.md5ext,
                md5: assetInfo.md5,
                dataFormat: assetInfo.dataFormat,
                rotationCenterX: center.x,
                rotationCenterY: center.y,
                bitmapResolution: 1
            }],
            sounds: [], volume: 100, layerOrder,
            tempo: 60, videoTransparency: 50, videoState: 'on', textToSpeechLanguage: null,
            x: 0, y: 0, size: 100, direction: 90, draggable: false,
            rotationStyle: 'all around', visible: true
        };
        const dir = `角色${state.targetTable.length}`;
        const info = {index: state.targetTable.length, name, isStage: false, dir, target};
        state.targetTable.push(info);
        createFile(`${dir}/代码/meta.json`, JSON.stringify({
            ext: 'sb3', targetIndex: info.index, name, isStage: false
        }, null, 2));
        createFile(`${dir}/积木/blocks.xml`, '<xml xmlns="http://www.w3.org/1999/xhtml"></xml>');
        createFile(`${dir}/造型/${assetInfo.md5ext}`, resolved.svg);
        commitEdit('RJ-Index/ba', JSON.stringify(state.targetTable.map(x => x.target), null, 2));
        state.targetIndex = info.index;
        state.cwd = dir;
        return reply(200, [
            line(`已创建角色 ${name}（/${dir}/），默认造型 ${resolved.name}（${assetInfo.md5ext}）`, 'ok'),
            line('请执行 rw save --all 将新角色应用到编辑器')
        ], {name, dir, md5ext: assetInfo.md5ext, costumeName: resolved.name});
    };

    /** rw costume add <角色名> <造型名> [SVG文件路径|base64:<base64>] */
    const cmdCostumeAdd = args => {
        const err = ensureOpen();
        if (err) return err;
        const tokens = parseQuotedArgs(args);
        if (tokens[0] && /^(add|create|new)$/i.test(tokens[0])) tokens.shift();
        const targetName = (tokens[0] || '').trim();
        if (!targetName) {
            return reply(400, [line('400 用法：rw costume add <角色名> <造型名> [SVG文件路径|base64:<base64>]', 'error')]);
        }
        const info = state.targetTable.find(it =>
            it.name === targetName || it.dir === targetName ||
            String(it.name).toLowerCase() === targetName.toLowerCase());
        if (!info) return reply(404, [line(`404 角色不存在：${targetName}`, 'error')]);
        let cName = tokens[1] || 'costume1';
        let src = tokens[2] || '';
        if (!src && (/^base64:/i.test(cName) || /^svg:/i.test(cName) || resolveExistingFile(cName))) {
            src = cName;
            cName = 'costume1';
        }
        const res = addCostumeToTarget(info, cName, src);
        if (res.error) return reply(statusOf(res.error), [line(res.error, 'error')]);
        return reply(200, [
            line(`已为角色 ${info.name} 添加造型 ${res.costume.name}（${res.costume.md5ext}）`, 'ok'),
            line('请执行 rw save --all 将新造型应用到编辑器')
        ], {target: info.name, costume: res.costume, path: res.path});
    };

    /** 解析命令中明确指定的目录参数：空 / "/" / "." 表示作品根，其余必须是已存在目录 */
    const resolveExistingDir = (arg, label) => {
        const raw = String(arg || '').trim();
        if (!raw || raw === '/' || raw === '.') return {dir: ''};
        const cleaned = norm(raw);
        if (!cleaned || cleaned.split('/').some(seg => seg === '.' || seg === '..')) {
            return {error: `400 ${label}非法：${raw}`};
        }
        const abs = resolvePath(cleaned);
        if (!state.dirs.has(abs)) return {error: `404 ${label}不存在：${raw}`};
        return {dir: abs};
    };

    /** 校验单层文件/文件夹名（不得含路径分隔符或越界段） */
    const checkEntryName = (name, label) => {
        const n = String(name || '').trim();
        if (!n || n === '.' || n === '..' || /[/\\\x00-\x1f]/.test(n)) {
            return `400 ${label}非法：${name || '(空)'}`;
        }
        return null;
    };

    /** 解码 base64:<...> 的可选文件内容（UTF-8） */
    const decodeBase64Content = b64 => {
        try {
            const clean = String(b64 || '').trim();
            if (typeof atob === 'function') {
                const bin = atob(clean);
                const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
                return {content: new TextDecoder('utf-8').decode(bytes)};
            }
            return {content: Buffer.from(clean, 'base64').toString('utf8')};
        } catch (e) {
            return {error: '400 base64 文件内容非法'};
        }
    };

    /** rw file create|add <目录> <文件名> [内容|base64:<base64>] */
    const cmdFileCreate = args => {
        const err = ensureOpen();
        if (err) return err;
        const tokens = parseQuotedArgs(args);
        if (tokens[0] && /^(create|add|new)$/i.test(tokens[0])) tokens.shift();
        const dirArg = tokens[0] || '';
        const name = (tokens[1] || '').trim();
        if (!dirArg || !name) {
            return reply(400, [
                line('400 用法：rw file create <目录> <文件名> [内容|base64:<base64>]（目录用 / 表示作品根）', 'error')
            ]);
        }
        const d = resolveExistingDir(dirArg, '目录');
        if (d.error) return reply(statusOf(d.error), [line(d.error, 'error')]);
        const nameErr = checkEntryName(name, '文件名');
        if (nameErr) return reply(400, [line(nameErr, 'error')]);
        const path = d.dir ? `${d.dir}/${name}` : name;
        if (Object.prototype.hasOwnProperty.call(state.files, path) || state.dirs.has(path)) {
            return reply(409, [line(`409 文件或目录已存在：/${path}`, 'error')]);
        }
        const rawContent = tokens.slice(2).join(' ');
        let content = rawContent;
        if (/^base64:/i.test(rawContent)) {
            const decoded = decodeBase64Content(rawContent.replace(/^base64:/i, ''));
            if (decoded.error) return reply(400, [line(decoded.error, 'error')]);
            content = decoded.content;
        }
        createFile(path, content);
        return reply(200, [
            line(`已在 /${d.dir || ''} 创建文件 ${name}（/${path}，${content.length} 字符）`, 'ok'),
            line('可用 rw edit <文件> ... 继续写入；rw save --all 应用到编辑器')
        ], {path, dir: d.dir, name, content});
    };

    /** rw dir create|add|mkdir <父目录> <文件夹名> */
    const cmdDirCreate = args => {
        const err = ensureOpen();
        if (err) return err;
        const tokens = parseQuotedArgs(args);
        if (tokens[0] && /^(create|add|new|mkdir)$/i.test(tokens[0])) tokens.shift();
        const dirArg = tokens[0] || '';
        const name = (tokens[1] || '').trim();
        if (!dirArg || !name) {
            return reply(400, [
                line('400 用法：rw dir create <父目录> <文件夹名>（父目录用 / 表示作品根）', 'error')
            ]);
        }
        const d = resolveExistingDir(dirArg, '父目录');
        if (d.error) return reply(statusOf(d.error), [line(d.error, 'error')]);
        const nameErr = checkEntryName(name, '文件夹名');
        if (nameErr) return reply(400, [line(nameErr, 'error')]);
        const path = d.dir ? `${d.dir}/${name}` : name;
        if (state.dirs.has(path) || Object.prototype.hasOwnProperty.call(state.files, path)) {
            return reply(409, [line(`409 目录或文件已存在：/${path}`, 'error')]);
        }
        addDir(path);
        return reply(200, [
            line(`已在 /${d.dir || ''} 创建文件夹 ${name}（/${path}）`, 'ok'),
            line('可用 rw cd <目录> 进入，rw file create <目录> <文件名> 在其中创建文件')
        ], {path, dir: d.dir, name});
    };

    const cmdRead = args => {
        const err = ensureOpen();
        if (err) return err;
        const file = args[0];
        const p = findFile(file);
        if (!p) return reply(404, [line(`404 文件不存在：${file}`, 'error')]);
        const content = state.files[p];
        const mode = args[1] || 'all';
        if (mode === 'num') return reply(200, [line(String(content.length))], {num: content.length});
        if (mode === 'all') return reply(200, [line(content)], {content});
        const a = parseInt(mode, 10);
        if (!Number.isFinite(a) || a < 1) return reply(400, [line('400 参数非法', 'error')]);
        const b = args[2] ? parseInt(args[2], 10) : a;
        if (!Number.isFinite(b) || b < a || b > content.length) {
            return reply(416, [line(`416 字符范围越界：${a}-${b}（总长 ${content.length}）`, 'error')]);
        }
        return reply(200, [line(content.slice(a - 1, b))], {content: content.slice(a - 1, b)});
    };

    const cmdEdit = args => {
        const err = ensureOpen();
        if (err) return err;
        const file = args[0];
        const p = findFile(file);
        if (!p) return reply(404, [line(`404 文件不存在：${file}`, 'error')]);
        const content = state.files[p];
        let next = null;
        const op = args[1];
        if (op === 'replace') {
            const rest = args.slice(2).join(' ');
            const idx = rest.indexOf('->');
            if (idx < 0) return reply(400, [line('400 用法：rw edit <文件> replace "旧串" -> "新串"', 'error')]);
            const oldStr = rest.slice(0, idx).trim().replace(/^["']|["']$/g, '');
            const newStr = rest.slice(idx + 2).trim().replace(/^["']|["']$/g, '');
            if (content.includes(oldStr)) {
                next = content.replace(oldStr, newStr);
            } else if (p.endsWith('/积木/blocks.xml') || /<block\b|<xml\b/i.test(oldStr)) {
                // 容错：AI 常把 JSON 转义的 \" 带进 XML 命令或已保存的 blocks.xml，
                // 两侧统一还原引号后再匹配一次，并顺带清理文件中的转义残留。
                const unesc = s => String(s || '').replace(/\\"/g, '"');
                const cleanContent = unesc(content);
                const cleanOld = unesc(oldStr);
                if (cleanOld && cleanContent.includes(cleanOld)) {
                    next = cleanContent.replace(cleanOld, unesc(newStr));
                }
            }
            if (next === null) return reply(404, [line('404 未找到待替换内容', 'error')]);
        } else if (op === 'all') {
            next = args.slice(2).join(' ');
        } else {
            const a = parseInt(op, 10);
            if (!Number.isFinite(a) || a < 1) return reply(400, [line('400 参数非法', 'error')]);
            const mode = args[2];
            if (mode === 'add_before' || mode === 'add_after') {
                const ins = args.slice(3).join(' ');
                if (a > content.length + 1) return reply(416, [line('416 字符范围越界', 'error')]);
                next = mode === 'add_before' ?
                    content.slice(0, a - 1) + ins + content.slice(a - 1) :
                    content.slice(0, a) + ins + content.slice(a);
            } else {
                const b = parseInt(mode, 10);
                const repl = args.slice(3).join(' ');
                if (!Number.isFinite(b) || b < a || b > content.length) {
                    return reply(416, [line('416 字符范围越界', 'error')]);
                }
                next = content.slice(0, a - 1) + repl + content.slice(b);
            }
        }
        if (next === null) return reply(400, [line('400 参数非法', 'error')]);
        commitEdit(p, next);
        return reply(200, [line(`已修改 ${p}。段号与字符偏移已失效，请重新 list 或 read num。`, 'ok')]);
    };

    const segGuard = () => {
        const err = ensureIndex();
        if (err) return err;
        if (state.targetIndex < 0) return reply(422, [line('422 未选角色。请先执行 rw target use <角色名>', 'error')]);
        return null;
    };

    /** 沿 <next> 链找到脚本链尾段（可从链中任意段号出发，先回溯到顶层块再向下找直接 next 子块） */
    const findChainTail = (segs, startSeg) => {
        let top = startSeg;
        while (top && top.parentIndex) {
            const parent = segs.find(s => s.index === top.parentIndex);
            if (!parent) break;
            top = parent;
        }
        let cur = top;
        for (;;) {
            let child = null;
            const content = cur.content;
            let from = 0;
            while (true) {
                const pos = content.indexOf('<next', from);
                if (pos < 0) break;
                const candidate = segs.find(s => s.parentIndex === cur.index &&
                    s.start >= cur.start + pos && s.start < cur.end);
                if (candidate) child = candidate;
                from = pos + 5;
            }
            if (!child) return cur;
            cur = child;
        }
    };

    const cmdSeg = args => {
        const err = segGuard();
        if (err) return err;
        const sub = (args[0] || 'list').toLowerCase();
        const p = currentBlocksPath();
        if (!p || !Object.prototype.hasOwnProperty.call(state.files, p)) {
            return reply(404, [line('404 当前角色 blocks.xml 不存在', 'error')]);
        }
        const xml = state.files[p];
        if (sub === 'list') {
            const segs = splitBlockSegments(xml);
            state.listedVersion = state.segVersion;
            state._segs = segs;
            return reply(200, [
                ...segs.map(s => line(`  #${s.index}${' '.repeat(s.level * 2)}${s.type || '(unknown)'}  层级${s.level}  ${s.content.length}字符  ${s.content.slice(0, 60).replace(/\s+/g, ' ')}`)),
                line(`共 ${segs.length} 段`)
            ], {segments: segs.map(s => ({index: s.index, level: s.level, type: s.type, length: s.content.length}))});
        }
        if (state.listedVersion !== state.segVersion) {
            return reply(409, [line('409 段号已失效（未重列就改）。请先执行 rw seg list', 'error')]);
        }
        const segs = state._segs || splitBlockSegments(xml);
        if (sub === 'append' && !args.slice(2).join(' ').trim()) {
            return reply(400, [line('400 用法：rw seg append <段号> <裸block片段>', 'error')]);
        }
        const num = parseInt(args[1], 10);
        const seg = segs.find(s => s.index === num);
        if (!seg) return reply(404, [line(`404 段号不存在：#${num}`, 'error')]);

        if (sub === 'read') {
            return reply(200, [line(seg.content)], {content: seg.content});
        }
        if (sub === 'replace') {
            const newXml = args.slice(2).join(' ').trim();
            if (!newXml) return reply(400, [line('400 缺少新 XML', 'error')]);
            const next = xml.slice(0, seg.start) + newXml + xml.slice(seg.end);
            commitEdit(p, next);
            return reply(200, [line(`已替换 #${num}。请重新 rw seg list。`, 'ok')]);
        }
        if (sub === 'insert') {
            const where = (args[2] || '').toLowerCase();
            const newXml = args.slice(3).join(' ').trim();
            if (where !== 'before' && where !== 'after') {
                return reply(400, [line('400 用法：rw seg insert <段号> before|after <新XML>', 'error')]);
            }
            const pos = where === 'before' ? seg.start : seg.end;
            commitEdit(p, xml.slice(0, pos) + newXml + xml.slice(pos));
            return reply(200, [line(`已在 #${num} ${where} 插入一段。请重新 rw seg list。`, 'ok')]);
        }
        if (sub === 'append') {
            // 把新积木嵌到该脚本链尾的 <next> 内，而不是插成离散顶层块。
            const newXml = args.slice(2).join(' ').trim();
            if (!newXml) return reply(400, [line('400 用法：rw seg append <段号> <裸block片段>', 'error')]);
            const tail = findChainTail(segs, seg);
            const trimmed = tail.content.trim();
            let next;
            if (/^<block\b[^>]*\/>$/.test(trimmed)) {
                const opened = trimmed.replace(/\/>$/, '>');
                next = xml.slice(0, tail.start) + `${opened}<next>${newXml}</next></block>` + xml.slice(tail.end);
            } else {
                const pos = tail.end - '</block>'.length;
                if (pos < tail.start || tail.content.slice(pos - tail.start) !== '</block>') {
                    return reply(400, [line('400 链尾段结构异常，无法追加 <next>', 'error')]);
                }
                next = xml.slice(0, pos) + `<next>${newXml}</next>` + xml.slice(pos);
            }
            commitEdit(p, next);
            return reply(200, [line(`已将新积木接到 #${seg.index} 所在脚本末尾（链尾 #${tail.index}）。请重新 rw seg list。`, 'ok')]);
        }
        if (sub === 'rm') {
            // 规范 4.5：把被删段的 <next> 内容接到其父级，避免脚本断成两截
            const nextMatch = seg.content.match(/<next>([\s\S]*?)<\/next>\s*$/);
            const parent = seg.parentIndex ? segs.find(s => s.index === seg.parentIndex) : null;
            let next;
            if (nextMatch && parent) {
                const newParentXml = parent.content.replace(/<\/block>\s*$/,
                    `<next>${nextMatch[1]}</next></block>`);
                const a = Math.min(parent.start, seg.start);
                const b = Math.max(parent.end, seg.end);
                let region = xml.slice(a, b).replace(seg.content, '');
                if (region.includes(parent.content)) region = region.replace(parent.content, newParentXml);
                next = xml.slice(0, a) + region + xml.slice(b);
            } else {
                next = xml.slice(0, seg.start) + xml.slice(seg.end);
            }
            commitEdit(p, next);
            return reply(200, [line(`已删除 #${num}。请重新 rw seg list。`, 'ok')]);
        }
        return reply(400, [line('400 用法：rw seg list | read <段号> | replace <段号> <新XML> | insert <段号> before|after <新XML> | append <段号> <新XML> | rm <段号>', 'error')]);
    };

    const cmdVal = args => {
        const err = segGuard();
        if (err) return err;
        if (state.listedVersion !== state.segVersion) {
            return reply(409, [line('409 段号已失效（未重列就改）。请先执行 rw seg list', 'error')]);
        }
        const num = parseInt(args[0], 10);
        const rest = args.slice(1).join(' ');
        const idx = rest.indexOf('->');
        if (idx < 0) return reply(400, [line('400 用法：rw val <段号> <字段名> -> <新值>', 'error')]);
        const field = rest.slice(0, idx).trim();
        const value = rest.slice(idx + 2).trim();
        const segs = state._segs || [];
        const seg = segs.find(s => s.index === num);
        if (!seg) return reply(404, [line(`404 段号不存在：#${num}`, 'error')]);
        const p = currentBlocksPath();
        const xml = state.files[p];
        const fieldRe = new RegExp(`(<field\\b[^>]*\\bname="${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>)([\\s\\S]*?)(</field>)`);
        const segXml = seg.content;
        if (!fieldRe.test(segXml)) return reply(404, [line(`404 段 #${num} 中未找到字段：${field}`, 'error')]);
        const newSeg = segXml.replace(fieldRe, (m, a, b, c) => a + escapeXml(value) + c);
        const next = xml.slice(0, seg.start) + newSeg + xml.slice(seg.end);
        commitEdit(p, next);
        return reply(200, [line(`已将 #${num} 的 ${field} 改为 ${value}。请重新 rw seg list。`, 'ok')]);
    };

    const applyToVM = async () => {
        const vm = getVm();
        if (!vm || typeof vm.toJSON !== 'function') throw new Error('422 无法获取 VM');
        // 以当前 VM 的最新作品为基底合并 AI 改动，避免旧快照覆盖用户在编辑器里
        // 刚拖出的积木，也避免 AI 的应用结果被旧快照吞掉。
        let base;
        try {
            base = JSON.parse(vm.toJSON());
        } catch (e) {
            throw new Error('422 无法读取当前作品：' + e.message);
        }
        const targets = Array.isArray(base.targets) ? base.targets : [];
        // 合并 rw sprite create / rw costume add 对 RJ-Index/ba 的改动：
        // 新角色追加到 base.targets，已有角色同步造型/声音列表，保留 VM 中的积木与实时属性。
        if (state.dirty.has('RJ-Index/ba')) {
            const baTargets = JSON.parse(state.files['RJ-Index/ba'] || '[]');
            if (Array.isArray(baTargets)) {
                baTargets.forEach(bt => {
                    const existing = targets.find(x => x.name === bt.name && !!x.isStage === !!bt.isStage);
                    if (existing) {
                        if (Array.isArray(bt.costumes)) existing.costumes = bt.costumes;
                        if (Array.isArray(bt.sounds)) existing.sounds = bt.sounds;
                    } else {
                        targets.push(JSON.parse(JSON.stringify(bt)));
                    }
                });
                base.targets = targets;
            }
        }
        state.targetTable.forEach(info => {
            const p = `${info.dir}/积木/blocks.xml`;
            if (!state.dirty.has(p)) return;
            const xml = normalizeBlocksXmlText(state.files[p] || '');
            let blocks;
            try {
                blocks = xmlToSb3Blocks(xml);
            } catch (e) {
                throw new Error(`积木 XML 解析失败（${p}）：${e.message}`);
            }
            // 防止损坏/非法 XML 被还原成空积木，直接把编辑器里的积木清空
            if (/<block\b/i.test(xml) && (!blocks || !Object.keys(blocks).length)) {
                throw new Error(`积木 XML 还原为空（${p}）：文件含 <block> 但无法解析出积木，已阻止清空编辑器`);
            }
            const t = targets.find(x => x.name === info.name && !!x.isStage === !!info.isStage);
            if (t) t.blocks = blocks;
        });
        const load = typeof options.applyProject === 'function' ?
            options.applyProject(base) : vm.loadProject(base);
        await load;
        state.project = base;
        state.targetTable.forEach(info => {
            const t = targets.find(x => x.name === info.name && !!x.isStage === !!info.isStage);
            if (t) info.target = t;
        });
        state.vmFingerprint = vmFingerprintOf(vm);
        return base;
    };

    // 把 rw 工作树保存的改动同步回「当前作品原始分片」(rjStore)，
    // 让超级重构代码区 / 详情立即看到 AI 通过 rw 保存的代码，而不是打开时的旧快照。
    // rw 工作树的角色目录是 背景/角色N，而 .rj3 按角色名建目录，按 target index 映射。
    const syncToRJStore = async savedPaths => {
        try {
            const {hasCurrentRJ, getCurrentRJZip, getCurrentRJFormat, setCurrentRJ} =
                await import('../rj/rj-store.js');
            if (!hasCurrentRJ()) return;
            const zip = await getCurrentRJZip();
            if (!zip) return;
            const format = await getCurrentRJFormat();
            let dirMap = null;
            if (format === 'rj3') {
                const entry = zip.file('RJ-Index/manifest.json');
                const mf = entry ? JSON.parse(await entry.async('string')) : null;
                if (mf && Array.isArray(mf.directories)) {
                    dirMap = {};
                    (state.targetTable || []).forEach(info => {
                        const dirInfo = mf.directories[info.index];
                        if (dirInfo && dirInfo.dir) dirMap[info.dir] = dirInfo.dir;
                    });
                }
            }
            const mapPath = p => {
                if (!dirMap) return p;
                const slash = p.indexOf('/');
                const head = slash === -1 ? p : p.slice(0, slash);
                return dirMap[head] ? dirMap[head] + (slash === -1 ? '' : p.slice(slash)) : p;
            };
            let changed = false;
            savedPaths.forEach(p => {
                // 索引表由 rw 工作树单独维护，不直接覆盖 rj3 清单
                if (p.indexOf('RJ-Index/') === 0) return;
                const content = state.files[p];
                if (typeof content !== 'string') return;
                // openFromVM 把造型/声音内容置空占位，不能用空串覆盖真实资源
                if ((p.indexOf('/造型/') !== -1 || p.indexOf('/声音/') !== -1) && !content) return;
                zip.file(mapPath(p), content);
                changed = true;
            });
            if (!changed) return;
            const bytes = await zip.generateAsync({
                type: 'uint8array',
                mimeType: 'application/octet-stream',
                compression: 'DEFLATE',
                compressionOptions: {level: 6}
            });
            setCurrentRJ(bytes);
        } catch (e) {
            // eslint-disable-next-line no-console
            console.warn('[rw] 同步保存到原始分片失败：', e);
        }
    };

    const cmdSave = async args => {
        const err = ensureOpen();
        if (err) return err;
        const target = (args[0] || '--all').trim();
        let paths;
        if (target === '--all') paths = Array.from(state.dirty);
        else if (target === '.') paths = Array.from(state.dirty).filter(p => !state.cwd || p.startsWith(`${state.cwd}/`));
        else {
            const p = findFile(target);
            if (!p) return reply(404, [line(`404 文件不存在：${target}`, 'error')]);
            paths = [p];
        }
        paths = paths.filter(p => state.dirty.has(p));
        if (!paths.length) return reply(200, [line('没有需要保存的更改', 'ok')]);
        // 自动备份：save 前对所有将写回的文件生成 .bak
        paths.forEach(p => {
            state.backups[`${p}.bak`] = state.originalProject ? state.files[p] : '';
        });
        try {
            await applyToVM();
            await syncToRJStore(paths);
            paths.forEach(p => state.dirty.delete(p));
            try {
                if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
                    window.dispatchEvent(new CustomEvent('rw-worktree-saved', {detail: {saved: paths}}));
                }
            } catch (e) { /* UI 事件监听器可选 */ }
            return reply(200, [line(`已保存 ${paths.length} 个文件的更改（已生成 .bak 备份）`, 'ok')], {saved: paths});
        } catch (e) {
            return reply(400, [line(`保存失败：${e.message}`, 'error')]);
        }
    };

    const cmdSearch = args => {
        const err = ensureOpen();
        if (err) return err;
        let limit = 5, page = 1;
        const clean = [];
        for (let i = 0; i < args.length; i++) {
            if (args[i] === '--limit') { limit = Math.max(1, parseInt(args[++i], 10) || 5); continue; }
            if (args[i] === '--page') { page = Math.max(1, parseInt(args[++i], 10) || 1); continue; }
            clean.push(args[i]);
        }
        const scope = (clean[0] || 'all').toLowerCase();
        let keyword = clean[1];
        let onlyFile = null;
        if (scope === 'code' && clean.length >= 3) {
            onlyFile = findFile(clean[1]);
            keyword = clean[2];
        } else {
            keyword = clean[1];
        }
        if (!keyword) return reply(400, [line('400 缺少搜索关键词', 'error')]);
        const kw = keyword.toLowerCase();
        const hits = [];
        Object.keys(state.files).sort().forEach(p => {
            if (onlyFile && p !== onlyFile) return;
            if (scope === 'file') {
                if (p.toLowerCase().includes(kw)) hits.push({file: p, range: null});
                return;
            }
            const text = state.files[p];
            const lower = text.toLowerCase();
            let from = 0, idx;
            while ((idx = lower.indexOf(kw, from)) !== -1) {
                hits.push({file: p, start: idx + 1, end: idx + kw.length, range: [idx + 1, idx + kw.length]});
                from = idx + kw.length;
                if (hits.length > 500) break;
            }
        });
        const total = hits.length;
        const slice = hits.slice((page - 1) * limit, page * limit);
        const lines = slice.map(h => line(h.range ?
            `  ${h.file}  ${h.start}-${h.end}` : `  ${h.file}`));
        lines.push(line(`命中 ${total} 条；第 ${page} 页（每页 ${limit} 条）`));
        return reply(200, lines, {total, page, limit, hits: slice});
    };

    const cmdStatus = () => reply(200, state.dirty.size ?
        Array.from(state.dirty).map(p => line(`  M  ${p}`)) : [line('工作区干净，无改动', 'ok')],
    {changed: Array.from(state.dirty)});

    const cmdDiff = () => {
        const lines = [];
        Array.from(state.dirty).forEach(p => {
            const oldText = state.undoStack.slice().reverse().find(x => x.path === p);
            lines.push(line(`--- ${p} (旧)`, 'cmd'));
            lines.push(line(`+++ ${p} (新)`, 'cmd'));
            if (oldText) lines.push(line(`  - ${oldText.content.slice(0, 200).replace(/\n/g, '\\n')}`, 'error'));
            lines.push(line(`  + ${state.files[p].slice(0, 200).replace(/\n/g, '\\n')}`, 'ok'));
        });
        if (!lines.length) lines.push(line('无改动', 'ok'));
        return reply(200, lines);
    };

    const cmdUndo = () => {
        const err = ensureOpen();
        if (err) return err;
        const last = state.undoStack.pop();
        if (!last) return reply(200, [line('没有可回滚的改动', 'ok')]);
        state.files[last.path] = last.content;
        state.dirty.delete(last.path);
        state.segVersion += 1;
        state.listedVersion = -1;
        return reply(200, [line(`已回滚：${last.path}`, 'ok')]);
    };

    const HELP = {
        open: 'rw open [路径]                    打开作品并同步文件树',
        index: 'rw index                         读取 RJ-Index/ba，建立角色名→文件夹映射',
        cd: 'rw cd xxx | cd ..                 切换作品内目录 / 返回上一层',
        tree: 'rw tree [层数]                    列出当前文件夹文件树（1 层起）',
        target: 'rw target list | use <角色名> | get <角色名>',
        sprite: 'rw sprite create <角色名> [造型名] [SVG文件路径|base64:<base64>]   创建新角色（含默认或指定造型）',
        costume: 'rw costume add <角色名> <造型名> [SVG文件路径|base64:<base64>]  为指定角色添加造型',
        file: 'rw file create <目录> <文件名> [内容|base64:<base64>]   在指定目录创建文件（/ 表示作品根）',
        dir: 'rw dir create <父目录> <文件夹名>                      在指定父目录创建文件夹（/ 表示作品根）',
        read: 'rw read <文件> num|all|N|起点 终点',
        edit: 'rw edit <文件> replace "旧" -> "新" | 起 终 新串 | all 新串 | N add_before|add_after 新串',
        seg: 'rw seg list | read <段号> | replace <段号> <XML> | insert <段号> before|after <XML> | append <段号> <XML> | rm <段号>',
        val: 'rw val <段号> <字段名> -> <新值>',
        save: 'rw save <文件> | . | --all',
        search: 'rw search all|code|file <关键词> [--limit N] [--page N]',
        status: 'rw status                        显示已改动的文件列表',
        diff: 'rw diff                          显示改动前后对比',
        undo: 'rw undo                          回滚上一次改动',
        help: 'rw help [命令]                    显示总览或某命令详细语法'
    };

    const HELP_DETAIL = {
        file: [
            line('rw file create|add <目录> <文件名> [内容|base64:<base64>]', 'ok'),
            line('  <目录>   必填，已存在的工作树目录；/ 或 . 表示作品根；也支持相对当前目录的路径'),
            line('  <文件名> 必填，单层名称（不含 /）；含空格请加引号'),
            line('  [内容]   可选，省略则创建空文件；中文/多行内容可用 base64:<base64> 传入'),
            line('  示例：rw file create / 说明.txt "hello"'),
            line('        rw file create 角色1/代码 main.js "console.log(1)"'),
            line('        rw file create / README.md base64:<base64>'),
            line('  状态码：200 成功；400 参数非法；404 目录不存在；409 文件/目录已存在；422 未打开作品')
        ],
        dir: [
            line('rw dir create|add|mkdir <父目录> <文件夹名>', 'ok'),
            line('  <父目录>  必填，已存在的工作树目录；/ 或 . 表示作品根；也支持相对当前目录的路径'),
            line('  <文件夹名> 必填，单层名称（不含 /）；含空格请加引号'),
            line('  示例：rw dir create / 我的素材'),
            line('        rw dir create 角色1 自定义脚本'),
            line('  后续：rw cd <目录> 进入；rw file create <目录> <文件名> 在其中创建文件'),
            line('  状态码：200 成功；400 参数非法；404 父目录不存在；409 目录/文件已存在；422 未打开作品')
        ],
        seg: [
            line('rw seg list | read <段号> | replace <段号> <新XML> | insert <段号> before|after <新XML>', 'ok'),
            line('rw seg append <段号> <新XML> | rm <段号>'),
            line('  积木是嵌套结构：后续积木必须嵌在前一块的 <next> 内，而不是平铺成离散块。'),
            line('  append <段号> <裸block片段>：把新积木接到该段所在脚本链尾的 <next> 内（推荐用于追加连续积木）'),
            line('  insert <段号> after <新XML>：仅在该段结束后插入一段，常用于插入独立顶层脚本，不会自动串接 next'),
            line('  示例：rw seg append 3 <block type="motion_movesteps"><value name="STEPS"><shadow type="math_number"><field name="NUM">10</field></shadow></value></block>'),
            line('  注意：append / insert / replace 的 <新XML> 都写裸 <block> 片段，不带 <xml> 外壳；写后需重新 rw seg list')
        ]
    };

    const cmdHelp = args => {
        const key = (args[0] || '').toLowerCase().replace(/^rw\s+/, '');
        if (key && HELP_DETAIL[key]) return reply(200, HELP_DETAIL[key]);
        if (key && HELP[key]) {
            return reply(200, [line(HELP[key], 'ok')]);
        }
        if (key) return reply(404, [line(`404 未知命令：${key}`, 'error')]);
        return reply(200, [
            line('rw 编辑器命令（v2）：', 'ok'),
            ...Object.keys(HELP).sort().map(k => line('  ' + HELP[k])),
            line(''),
            line('强制规则：先 rw index → 先 list 后改 → 改完必重数 → 每次 save 自动备份', 'info')
        ]);
    };

    const HANDLERS = {
        open: cmdOpen, index: cmdIndex, cd: cmdCd, tree: cmdTree,
        target: cmdTarget, sprite: cmdSpriteCreate, costume: cmdCostumeAdd,
        file: cmdFileCreate, dir: cmdDirCreate,
        read: cmdRead, edit: cmdEdit, seg: cmdSeg,
        val: cmdVal, save: cmdSave, search: cmdSearch,
        status: cmdStatus, diff: cmdDiff, undo: cmdUndo, help: cmdHelp
    };

    /** 执行一行命令；支持 "rw xxx" 与裸 "help"/"clear" */
    const exec = raw => {
        const trimmed = String(raw || '').trim();
        if (!trimmed) return reply(200, []);
        let parts = trimmed.split(/\s+/);
        if (parts[0].toLowerCase() === 'rw') parts = parts.slice(1);
        const cmd = (parts[0] || '').toLowerCase();
        const args = parts.slice(1);
        if (cmd === 'clear' || cmd === 'cls') return {status: 200, lines: [], clear: true};
        const handler = HANDLERS[cmd];
        if (!handler) return reply(400, [line(`400 未知命令：${cmd}。输入 rw help 查看命令列表`, 'error')]);
        const result = handler(args);
        return result && typeof result.then === 'function' ? result : Promise.resolve(result);
    };

    /** LLM 直连接口（Remix 模式调用） */
    const llmApi = {
        exec,
        getState: () => {
            if (!state.opened) openFromVM();
            return ({
            opened: state.opened, cwd: state.cwd, targetIndex: state.targetIndex,
            targets: state.targetTable.map(t => ({index: t.index, name: t.name, isStage: t.isStage, dir: t.dir})),
            dirty: Array.from(state.dirty), segVersion: state.segVersion
            });
        },
        readFile: path => {
            // LLM 接口统一按作品根绝对路径寻址（也可以传相对当前目录的路径）
            const p = norm(path);
            if (Object.prototype.hasOwnProperty.call(state.files, p)) return state.files[p];
            const found = findFile(path);
            return found ? state.files[found] : null;
        },
        writeFile: (path, content) => {
            const p = norm(path);
            const target = Object.prototype.hasOwnProperty.call(state.files, p) ?
                p : findFile(path);
            if (!target) return false;
            return commitEdit(target, content);
        },
        listFiles: () => Object.keys(state.files),
        setTarget: name => exec(`target use "${name}"`),
        /** 创建新角色（可选造型名与 SVG 来源） */
        createSprite: (name, costumeName, svgSource) => {
            const q = s => `"${String(s || '').replace(/"/g, '\\"')}"`;
            return exec(`sprite create ${q(name)}${costumeName ? ' ' + q(costumeName) : ''}${svgSource ? ' ' + svgSource : ''}`);
        },
        /** 为指定角色添加造型 */
        addCostume: (targetName, costumeName, svgSource) => {
            const q = s => `"${String(s || '').replace(/"/g, '\\"')}"`;
            return exec(`costume add ${q(targetName)}${costumeName ? ' ' + q(costumeName) : ''}${svgSource ? ' ' + svgSource : ''}`);
        },
        /** 在指定目录创建文件（内容用 base64 安全传输，避免空格/引号/换行破坏命令解析） */
        createFile: (dir, name, content) => {
            const q = s => `"${String(s || '')}"`;
            let payload = '';
            if (content !== undefined && content !== null) {
                const bytes = new TextEncoder().encode(String(content));
                let bin = '';
                for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
                const b64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bytes).toString('base64');
                payload = ` base64:${b64}`;
            }
            return exec(`file create ${q(dir)}${name !== undefined && name !== null ? ' ' + q(name) : ''}${payload}`);
        },
        /** 在指定父目录创建文件夹 */
        createDir: (dir, name) => {
            const q = s => `"${String(s || '').replace(/"/g, '\\"')}"`;
            return exec(`dir create ${q(dir)}${name !== undefined && name !== null ? ' ' + q(name) : ''}`);
        },
        /** 修改指定角色/背景的 blocks.xml（整段替换） */
        updateTargetXml: (name, xml) => {
            const item = state.targetTable.find(t => t.name === name || t.dir === name);
            if (!item) return false;
            return commitEdit(`${item.dir}/积木/blocks.xml`, xml);
        },
        /** 向指定角色/背景追加一段积木 XML（插在 </xml> 前） */
        appendBlockXml: (name, blockXml) => {
            const item = state.targetTable.find(t => t.name === name || t.dir === name);
            if (!item) return false;
            const p = `${item.dir}/积木/blocks.xml`;
            const xml = state.files[p] || '<xml xmlns="http://www.w3.org/1999/xhtml"></xml>';
            return commitEdit(p, xml.replace(/<\/xml>\s*$/, `${blockXml}</xml>`));
        },
        save: () => exec('save --all')
    };

    return {state, exec, llmApi, openFromVM, blocksToXml, splitBlockSegments, STATUSES};
};

export default createRWEngine;
