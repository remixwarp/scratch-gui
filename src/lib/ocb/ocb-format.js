/**
 * @fileoverview
 * sb3 ↔ OCB 工程结构互转（纯数据，无 DOM / 无 VM）。
 *
 * OCB 工程结构（来自《作品包-ocb.md》 + 《Scratch映射表.md》）：
 *   project.json                 工程描述：窗口 / 模式 / 界面 / 设置 / 角色名单
 *   Sprite/Code/<角色id>.json     每角色完整文档：积木 / 变量 / 数组 / 造型 / 声音 / 位置
 *   Images/ Sounds/ Models/       素材真文件
 *   Extensions/<id>.ocbex         动态扩展
 *   Animations/<名>.ocban         骨骼动画
 *   共享变量 / 数组 / 栈 → project.json 的 stage 对象（OCB 没有「舞台角色」）
 *
 * 可逆性：每个 OCB block 保留 `_sb3` 原始镜像（同 .rj prebuilt 缓存思路），
 * 保证 sb3 → ocb → sb3 全程无损；外部编辑器产出的无镜像 OCB 也能靠反向表尽力还原。
 */

import {
    OCB_FORMAT_ID,
    OCB_FORMAT_VERSION,
    OCB_MAGIC,
    PROJECT_FILE,
    spriteCodeFile,
    imageFile,
    soundFile,
    modelFile,
    extensionFile,
    animationFile,
    cleanPath
} from './ocb-constants.js';
import {
    RENAME, RENAME_REV, INPUT_RENAME, FIELD_RENAME, FIELD_RENAME_REV,
    MENU_INPUTS, MENU_VALUE_RENAME, LIST_INDEX_VALUE,
    mapOpcode, translateMenuValue, untranslateMenuValue,
    isKnownSameNameOpcode
} from './ocb-map.js';

const clone = obj => (typeof structuredClone === 'function'
    ? structuredClone(obj) : JSON.parse(JSON.stringify(obj)));

const countKeys = obj => Object.keys(obj || {}).length;

/**
 * sb3 schema 硬性要求的 meta 字段。OcbEditor 原生包 / 第三方 OCB 的
 * project.json.meta 往往只有界面设置，没有 semver/vm/agent；直接照搬会让
 * vm.loadProject 的 sb3 校验失败（"must have required property 'semver'"）。
 * 这里补齐必需字段，同时原样保留 OCB meta 里的其他信息（如 name）。
 */
const SB3_META_DEFAULTS = {semver: '3.0.0', vm: '0.2.0', agent: 'RemixWarp OCB'};
const normalizeSb3Meta = meta => {
    const out = clone(meta || {});
    if (typeof out.semver !== 'string' || !out.semver) out.semver = SB3_META_DEFAULTS.semver;
    if (typeof out.vm !== 'string' || !out.vm) out.vm = SB3_META_DEFAULTS.vm;
    if (typeof out.agent !== 'string' || !out.agent) out.agent = SB3_META_DEFAULTS.agent;
    return out;
};

/** 造型 / 声音在 sb3 里的真实文件名 */
const costumeFileName = costume => costume.md5ext ||
    `${costume.assetId}.${(costume.dataFormat || 'png').toLowerCase()}`;
const soundFileName = sound => sound.md5ext ||
    `${sound.assetId}.${(sound.dataFormat || 'wav').toLowerCase()}`;

/**
 * 把 sb3 的一个 block 转成 OCB block（四层映射 + 特殊规则 + 原始镜像）。
 * @param {string} id block id
 * @param {object} b sb3 block
 * @returns {{block: object, warning: string|null}}
 */
export const mapBlock = (id, b) => {
    const original = clone(b);
    const scratchOpcode = b.opcode;
    const {opcode, unmapped} = mapOpcode(scratchOpcode);
    const warning = unmapped ? `未映射积木：${scratchOpcode}` : null;

    const out = {
        id,
        opcode,
        // sb3 原始镜像：无损往返的保证
        _sb3: original
    };

    // 顶层结构字段（父子 / 阴影 / 坐标）原样保留
    if (b.next !== undefined) out.next = b.next;
    if (b.parent !== undefined) out.parent = b.parent;
    if (b.shadow !== undefined) out.shadow = b.shadow;
    if (b.x !== undefined) out.x = b.x;
    if (b.y !== undefined) out.y = b.y;
    if (b.mutation) out.mutation = clone(b.mutation);

    const inputRename = INPUT_RENAME[scratchOpcode] || {};
    const menuInputs = MENU_INPUTS[scratchOpcode] || {};
    const inputs = {};
    const menus = {};
    const substacks = {};

    for (const name of Object.keys(b.inputs || {})) {
        const value = b.inputs[name];
        // 子堆栈：sb3 的 [2, blockId] → OCB substacks.SUB / SUB2
        if (name === 'SUBSTACK' || name === 'SUBSTACK2') {
            const key = name === 'SUBSTACK' ? 'SUB' : 'SUB2';
            const blockId = Array.isArray(value) && value[1];
            substacks[key] = blockId || null;
            continue;
        }
        // 菜单输入：移到 menus（渲染层只读 menus），并按菜单值表翻译
        if (Object.prototype.hasOwnProperty.call(menuInputs, name)) {
            const menuKey = menuInputs[name];
            menus[menuKey] = translateMenuValue(menuKey, extractMenuValue(value));
            continue;
        }
        // 普通输入：槽名重命名
        const slot = inputRename[name] || name;
        inputs[slot] = clone(value);
    }

    if (countKeys(inputs)) out.inputs = inputs;
    if (countKeys(menus)) out.menus = menus;
    if (countKeys(substacks)) out.substacks = substacks;

    // field 映射：VARIABLE/LIST 的值取 field[0]（名字），不能取 id
    const fields = {};
    for (const name of Object.keys(b.fields || {})) {
        const fieldVal = b.fields[name];
        const ocbName = FIELD_RENAME[name] || name;
        if (Array.isArray(fieldVal)) {
            fields[ocbName] = translateMenuValue(ocbName, fieldVal[0]);
        } else {
            fields[ocbName] = translateMenuValue(ocbName, fieldVal);
        }
    }
    if (countKeys(fields)) out.fields = fields;

    // 特殊规则：方向角 -90（Scratch 90=右/0=上，OCB 0=右）
    if (scratchOpcode === 'motion_pointindirection' && out.inputs && out.inputs.DEG) {
        out.inputs.DEG = shiftNumericInput(out.inputs.DEG, -90);
    }
    // 特殊规则：sound_playuntildone → audio_play，补 SEC=0
    if (scratchOpcode === 'sound_playuntildone') {
        out.inputs = out.inputs || {};
        if (!out.inputs.SEC) out.inputs.SEC = [1, 0];
    }

    return {block: out, warning};
};

/** 从 sb3 input 值里取菜单值（下拉是 [1, 值] 或字段式） */
const extractMenuValue = value => {
    if (Array.isArray(value)) {
        if (value[0] === 1 || value[0] === 2) return value[1];
        return value[1] !== undefined ? value[1] : value[0];
    }
    return value;
};

/** 对 sb3 input [type, value, shadow] 的数值做平移 */
const shiftNumericInput = (input, delta) => {
    if (!Array.isArray(input)) return input;
    const copy = clone(input);
    const v = copy[1];
    if (typeof v === 'number' && !isNaN(v)) copy[1] = v + delta;
    else if (typeof v === 'string' && !isNaN(Number(v))) copy[1] = String(Number(v) + delta);
    return copy;
};

/**
 * OCB block → sb3 block（优先用 _sb3 无损镜像，否则反向表尽力还原）。
 * @param {string} id
 * @param {object} ocbBlock
 * @returns {object} sb3 block
 */
export const unmapBlock = (id, ocbBlock) => {
    // 无损镜像：直接还原（含 all 字段、原始槽名、英文菜单值）
    if (ocbBlock._sb3) return clone(ocbBlock._sb3);

    const out = {id, opcode: RENAME_REV[ocbBlock.opcode] || ocbBlock.opcode};
    for (const key of ['next', 'parent', 'shadow', 'x', 'y', 'mutation']) {
        if (ocbBlock[key] !== undefined) out[key] = clone(ocbBlock[key]);
    }
    const inputs = {};
    for (const slot of Object.keys(ocbBlock.inputs || {})) {
        const oldName = reverseSlotName(out.opcode, slot);
        inputs[oldName] = clone(ocbBlock.inputs[slot]);
    }
    // substacks → SUBSTACK / SUBSTACK2
    if (ocbBlock.substacks) {
        if (ocbBlock.substacks.SUB) inputs.SUBSTACK = [2, ocbBlock.substacks.SUB];
        if (ocbBlock.substacks.SUB2) inputs.SUBSTACK2 = [2, ocbBlock.substacks.SUB2];
        if (out.opcode === 'control_if' && ocbBlock.substacks.SUB2) out.opcode = 'control_if_else';
    }
    // menus → 填回 sb3 的菜单 input（用反向表找输入名）
    for (const menuKey of Object.keys(ocbBlock.menus || {})) {
        const inputName = reverseMenuInput(out.opcode, menuKey);
        const raw = untranslateMenuValue(menuKey, ocbBlock.menus[menuKey]);
        if (inputName) inputs[inputName] = [1, raw];
    }
    if (countKeys(inputs)) out.inputs = inputs;

    const fields = {};
    for (const name of Object.keys(ocbBlock.fields || {})) {
        const oldName = FIELD_RENAME_REV[name] || name;
        const val = ocbBlock.fields[name];
        // 变量 / 列表字段在 sb3 是 [名字, id]，id 未知时留空字符串
        fields[oldName] = (oldName === 'VARIABLE' || oldName === 'LIST')
            ? [val, ''] : [untranslateMenuValue(name, val), null];
    }
    if (countKeys(fields)) out.fields = fields;

    // 方向角逆平移（此分支槽名已还原为 sb3 的 DEGREES）
    if (out.opcode === 'motion_pointindirection') {
        const dirKey = inputs.DEGREES ? 'DEGREES' : (inputs.DEG ? 'DEG' : null);
        if (dirKey) inputs[dirKey] = shiftNumericInput(inputs[dirKey], 90);
    }
    return out;
};

/** 反向槽名：OCB slot → sb3 输入名 */
const reverseSlotName = (scratchOpcode, slot) => {
    const map = INPUT_RENAME[scratchOpcode] || {};
    for (const k of Object.keys(map)) if (map[k] === slot) return k;
    return slot;
};

/** 反向菜单输入：OCB menus 键 → sb3 输入名 */
const reverseMenuInput = (scratchOpcode, menuKey) => {
    const map = MENU_INPUTS[scratchOpcode] || {};
    for (const k of Object.keys(map)) if (map[k] === menuKey) return k;
    // 未命中时用 OCB 键当输入名（同名直通）
    return menuKey;
};

/**
 * 把 sb3 完整 project.json + 资源表拆成 OCB 工程条目列表。
 * @param {object} projectJSON 标准 sb3 project.json
 * @param {Object<string, Uint8Array>} assets 资源表 {文件名: 字节}
 * @param {string} title 作品标题
 * @returns {{entries: Array<{path, content}>, warnings: string[]}}
 */
export const buildOCBBundle = (projectJSON, assets, title) => {
    const targets = projectJSON.targets || [];
    const warnings = [];
    const entries = [];

    // ---- 角色文档 + 资源重命名 ----
    const roles = [];
    const usedIds = {};
    for (const target of targets) {
        const isStage = !!target.isStage;
        const rawId = target.id || `sprite-${roles.length}`;
        let id = String(rawId).replace(/[^\w-]/g, '_');
        if (usedIds[id]) id = `${id}-${roles.length}`;
        usedIds[id] = true;

        // 积木映射
        const blocks = {};
        for (const blockId of Object.keys(target.blocks || {})) {
            const {block, warning} = mapBlock(blockId, target.blocks[blockId]);
            blocks[blockId] = block;
            if (warning) warnings.push(warning);
        }
        const comments = clone(target.comments || {});

        // 造型 / 声音：转成 OCB 角色内描述（fileName 指向 Images/Sounds）
        const costumes = (target.costumes || []).map(c => ({
            name: c.name,
            fileName: costumeFileName(c),
            dataFormat: c.dataFormat,
            bitmapResolution: c.bitmapResolution,
            rotationCenterX: c.rotationCenterX,
            rotationCenterY: c.rotationCenterY,
            md5ext: c.md5ext
        }));
        const sounds = (target.sounds || []).map(s => ({
            name: s.name,
            fileName: soundFileName(s),
            dataFormat: s.dataFormat,
            format: s.format,
            rate: s.rate,
            sampleCount: s.sampleCount,
            md5ext: s.md5ext
        }));

        const roleDoc = {
            id,
            name: target.name,
            isStage,
            blocks,
            comments,
            variables: clone(target.variables || {}),
            arrays: clone(target.lists || {}),
            costumes,
            sounds,
            currentCostume: target.currentCostume,
            volume: target.volume
        };
        // 角色位置 / 外观（舞台角色跳过）
        for (const key of ['visible', 'x', 'y', 'size', 'direction', 'draggable', 'rotationStyle']) {
            if (target[key] !== undefined) roleDoc[key] = target[key];
        }
        if (isStage) {
            for (const key of ['tempo', 'videoTransparency', 'videoState', 'textToSpeechLanguage']) {
                if (target[key] !== undefined) roleDoc[key] = target[key];
            }
        }

        entries.push({path: spriteCodeFile(id), content: roleDoc});
        roles.push({id, name: target.name, isStage, file: spriteCodeFile(id)});

        // 素材真文件
        for (const c of (target.costumes || [])) {
            const fn = costumeFileName(c);
            if (assets[fn]) entries.push({path: imageFile(fn), binary: assets[fn]});
        }
        for (const s of (target.sounds || [])) {
            const fn = soundFileName(s);
            if (assets[fn]) entries.push({path: soundFile(fn), binary: assets[fn]});
        }
    }

    // ---- 共享变量 / 数组 / 栈 → project.json.stage ----
    // Scratch 把全局变量挂在 stage target 上；OCB 另存到 project.stage。
    const stageTarget = targets.find(t => t.isStage) || {};
    const sharedVars = clone(stageTarget.variables || {});
    const sharedLists = clone(stageTarget.lists || {});
    const sharedBroadcasts = clone(stageTarget.broadcasts || {});

    const project = {
        format: OCB_FORMAT_ID,
        formatVersion: OCB_FORMAT_VERSION,
        magic: OCB_MAGIC,
        meta: clone(projectJSON.meta || {}),
        stage: {
            variables: sharedVars,
            arrays: sharedLists,
            broadcasts: sharedBroadcasts,
            monitors: clone(projectJSON.monitors || []),
            tempo: stageTarget.tempo,
            videoTransparency: stageTarget.videoTransparency,
            videoState: stageTarget.videoState,
            textToSpeechLanguage: stageTarget.textToSpeechLanguage
        },
        roles,
        extensions: clone(projectJSON.extensions || []),
        extensionURLs: clone(projectJSON.extensionURLs || {}),
        monitors: clone(projectJSON.monitors || []),
        resolution: clone(projectJSON.resolution || {width: 480, height: 360})
    };
    if (title && !project.meta.name) project.meta.name = title;

    // project.json 放最前（网页版约定）
    entries.unshift({path: PROJECT_FILE, content: project});

    // ---- 动态扩展 / 动画（若 resources 里带了）----
    for (const name of Object.keys(assets)) {
        if (/\.ocbex$/i.test(name)) {
            entries.push({path: extensionFile(name.replace(/\.ocbex$/i, '')), binary: assets[name]});
        } else if (/\.ocban$/i.test(name)) {
            entries.push({path: animationFile(name.replace(/\.ocban$/i, '')), binary: assets[name]});
        } else if (/\.(glb|gltf|ocb3d)$/i.test(name)) {
            entries.push({path: modelFile(name), binary: assets[name]});
        }
    }

    return {entries, warnings};
};

/** sb3 schema: assetId 必须是 32 位 hex，md5ext 必须是 32位hex.扩展名 */
const HEX32_RE = /^[a-fA-F0-9]{32}$/;
const toHex32 = str => {
    let h1 = 0x811c9dc5, h2 = 0x1000193, h3 = 0x9e3779b9, h4 = 0x85ebca6b;
    const s = String(str || 'asset');
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
        h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
        h3 = Math.imul(h3 ^ (c << 8), 0xc2b2ae35) >>> 0;
        h4 = Math.imul(h4 + c + h1, 0x27d4eb2f) >>> 0;
    }
    const pad = n => ('00000000' + (n >>> 0).toString(16)).slice(-8);
    return pad(h1) + pad(h2) + pad(h3) + pad(h4);
};

/**
 * 把 OCB 造型/声音的 md5ext 规范成 schema 合法的 32位hex.扩展名，
 * 返回 {md5ext, assetId, rename}：rename 是「裸文件名→规范名」，用于同步资源表 key。
 */
const normalizeAssetRef = (md5ext, fileName, defaultExt) => {
    const raw = String(md5ext || fileName || '').split('/').pop();
    const dot = raw.lastIndexOf('.');
    let head = dot > 0 ? raw.slice(0, dot) : raw;
    const ext = dot > 0 ? raw.slice(dot + 1) : defaultExt;
    if (!HEX32_RE.test(head)) head = toHex32(raw || head);
    const normMd5 = `${head}.${ext}`;
    const bare = String(fileName || md5ext || '').split('/').pop();
    return {md5ext: normMd5, assetId: head, rename: bare ? {[bare]: normMd5} : {}};
};

const COSTUME_FORMATS = ['png', 'svg', 'jpeg', 'jpg', 'bmp', 'gif'];
const SOUND_FORMATS = ['wav', 'wave', 'mp3'];
const ROTATION_STYLES = ['all around', "don't rotate", 'left-right'];
const VIDEO_STATES = ['on', 'off', 'on-flipped'];

/**
 * 舞台判定：只认显式的 isStage:true（role 或文档）。
 * ocbe.us.ci 原生编辑器没有「舞台」概念——所有角色都是普通角色，名字叫「舞台」
 * 的也只是普通角色。绝不靠名字猜测把角色当舞台（否则用户角色会莫名变成舞台）。
 * 若整个包都没有舞台，buildSb3FromBundle 会新建一个默认空白 Stage。
 */
const looksLikeStage = (role, doc) => {
    if (doc && doc.isStage === true) return true;
    if (role && role.isStage === true) return true;
    return false;
};

/**
 * 「无造型」目标的空造型：完全空白的 SVG（不含任何可见图形），
 * 满足 schema costumes.minItems=1 且渲染时什么都不显示。
 * 旧版用的 1×1 PNG 实际像素是半透明红色 (255,0,0,127)，会显示成红色问号块，
 * 故改为空 SVG。dataFormat 必须为 'svg'、md5ext 扩展名必须为 .svg。
 */
const EMPTY_SVG = '<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="1" height="1" viewBox="0 0 1 1"></svg>';
const EMPTY_SVG_BYTES = new TextEncoder().encode(EMPTY_SVG);

/** 是否普通对象（排除数组 / null） */
const isPlainObject = v => v && typeof v === 'object' && !Array.isArray(v);

/**
 * 一个 OCB 条目是否看起来是积木：有字符串 opcode，或其 _sb3 镜像有 opcode。
 * 用这个判断把「积木」与 scripts / stacks / notes 等容器、元数据键区分开。
 */
const looksLikeOcbBlock = v => isPlainObject(v) &&
    ((typeof v.opcode === 'string' && v.opcode.length > 0) ||
        (isPlainObject(v._sb3) && typeof v._sb3.opcode === 'string' && v._sb3.opcode.length > 0));

/** sb3 primitive 数组的合法首项：4-8 数值 / 9 颜色 / 10 文本 / 11 广播 / 12 变量 / 13 列表 */
const SB3_PRIMITIVE_TYPES = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
/**
 * 规范化一个 input 值：sb3 schema 要求它是 [1|2|3, ...]，后续每项必须是
 * 字符串/null（block id）或 primitive 数组 [type∈4..13, value]。
 * 第三方 OCB 可能把数值存成裸数字 [1, 50]，这里包成 [1, [4, '50']]；
 * 无法识别的脏值丢弃整个 input。合规数据原样保留。
 */
const normalizeSb3Input = v => {
    if (!Array.isArray(v) || (v[0] !== 1 && v[0] !== 2 && v[0] !== 3)) return null;
    const out = [v[0]];
    for (let i = 1; i < v.length; i++) {
        const item = v[i];
        if (typeof item === 'string' || item === null) out.push(item);
        else if (Array.isArray(item) && SB3_PRIMITIVE_TYPES.indexOf(item[0]) !== -1) out.push(clone(item));
        else if (typeof item === 'number' && isFinite(item)) out.push([4, String(item)]);
        else if (typeof item === 'boolean') out.push([10, String(item)]);
        else return null; // 无法识别的脏值 → 丢弃整个 input
    }
    return out;
};

/**
 * 对齐 sb3 block schema 的字段类型，产出合法的 sb3 block。
 * 无字符串 opcode 的返回 null（会被丢弃）——这是规避
 * "must have required property 'opcode'" / "must match else schema" 的根本手段。
 * sb3 schema 对 block 的约束：opcode 必为字符串；next/parent 为字符串或 null；
 * inputs 每项是 [1|2|3, ...] 且后续项为 primitive/字符串；fields 为对象；
 * shadow/topLevel 为布尔；x/y 为数字；mutation 为对象。非法值一律修正或剔除。
 */
const sanitizeSb3Block = block => {
    if (!isPlainObject(block)) return null;
    if (typeof block.opcode !== 'string' || !block.opcode) return null;
    const out = {opcode: block.opcode};
    if (typeof block.next === 'string') out.next = block.next;
    if (typeof block.parent === 'string') out.parent = block.parent;
    if (typeof block.shadow === 'boolean') out.shadow = block.shadow;
    if (typeof block.topLevel === 'boolean') out.topLevel = block.topLevel;
    if (typeof block.x === 'number' && isFinite(block.x)) out.x = block.x;
    if (typeof block.y === 'number' && isFinite(block.y)) out.y = block.y;
    if (isPlainObject(block.mutation)) out.mutation = clone(block.mutation);
    out.fields = isPlainObject(block.fields) ? clone(block.fields) : {};
    const inputs = {};
    if (isPlainObject(block.inputs)) {
        for (const name of Object.keys(block.inputs)) {
            const norm = normalizeSb3Input(block.inputs[name]);
            if (norm) inputs[name] = norm;
        }
    }
    out.inputs = inputs;
    return out;
};

/**
 * 从原生 OCB 角色文档里取脚本列表。
 * ocbe.us.ci 原生格式：doc.blocks = {scripts: [{id, x, y, blocks: [ocbBlock, ...]}, ...]}
 * 也兼容 doc.blocks 直接是数组、doc.scripts 直接是数组。
 * @returns {Array|null} 脚本数组；不是原生 scripts 结构时返回 null
 */
const extractOcbScripts = doc => {
    if (!doc) return null;
    const isNative = arr => Array.isArray(arr) && arr.some(s =>
        isPlainObject(s) && Array.isArray(s.blocks) && s.blocks.some(looksLikeOcbBlock));
    const b = doc.blocks;
    if (isNative(b)) return b;
    if (isPlainObject(b) && isNative(b.scripts)) return b.scripts;
    if (isNative(doc.scripts)) return doc.scripts;
    return null;
};

/**
 * 单个 OCB 输入值 → sb3 input 值（[type, ...]）。
 * OCB 原生 inputs 的普通值是标量字符串/数字，菜单值放 menus；这里统一成
 * sb3 的 [1, primitive]（primitive: 4 数值 / 10 文本 / 12 变量 / 13 列表），
 * 嵌套 OCB block（reporter）单独由调用方递归处理。
 */
const ocbScalarToSb3Primitive = val => {
    if (typeof val === 'number' && isFinite(val)) return [4, String(val)];
    if (typeof val === 'boolean') return [10, String(val)];
    return [10, String(val == null ? '' : val)];
};

/**
 * OCB 原生 scripts → sb3 blocks 字典（重建 next/parent/topLevel/x/y）。
 *
 * 关键差异（ocbe.us.ci 原生积木没有 next/parent/topLevel）：
 *   - 脚本是无环链：script.blocks = [hat, b1, b2, ...]，靠数组顺序表达 next；
 *   - 首块 topLevel=true 并带脚本的 x/y；其余块 parent 指向前一块；
 *   - substacks.SUB / SUB2 是嵌套积木数组 → 递归成子链，挂到 SUBSTACK / SUBSTACK2；
 *   - inputs 里若嵌有 ocbBlock（reporter），递归成独立 block 并用 [1, id] 引用；
 *   - opcode 用 RENAME_REV 反查（event_when_run → event_whenflagclicked 等），
 *     control_if + SUB2 → control_if_else；menus 用反表填回 sb3 输入名/字段。
 *
 * 产出的每个 block 经 sanitizeSb3Block 对齐 schema 字段类型。
 */
/**
 * sb3 opcode → {OCB 菜单键: sb3 field 名}：这些菜单在 Scratch 里是「下拉 field」
 * （渲染成下拉框），必须写进 block.fields[name]=[value,null]；
 * 若误写进 block.inputs 会渲染成可编辑文本框（如「按下 space 键」而非下拉选项）。
 * 未命中的仍走 input（兼容 sensing_keypressed 等 shadow 菜单块——同名 KEY_OPTION 却是 input）。
 * 键为转换后的 sb3 opcode。权威样例见 Scratch 标准 block JSON。
 */
const SB3_FIELD_MENUS = {
    event_whenkeypressed: {KEY_OPTION: 'KEY_OPTION'},
    event_whenbroadcastreceived: {BROADCAST_OPTION: 'BROADCAST_OPTION'},
    event_whenbackdropswitchesto: {BACKDROP: 'BACKDROP'},
    event_whengreaterthan: {WHENGREATERTHAN: 'WHENGREATERTHAN'},
    control_stop: {STOP_OPTION: 'STOP_OPTION'},
    looks_gotofrontback: {FRONT_BACK: 'FRONT_BACK'},
    looks_goforwardbackwardlayers: {FORWARD_BACKWARD: 'FORWARD_BACKWARD'},
    looks_costumenumbername: {NUMBER_NAME: 'NUMBER_NAME'},
    looks_backdropnumbername: {NUMBER_NAME: 'NUMBER_NAME'},
    motion_setrotationstyle: {STYLE: 'STYLE'},
    operator_mathop: {FUNC: 'OPERATOR', OPERATOR: 'OPERATOR'},
    looks_changeeffectby: {EFFECT: 'EFFECT'},
    looks_seteffectto: {EFFECT: 'EFFECT'},
    sound_changeeffectby: {EFFECT: 'EFFECT'},
    sound_seteffectto: {EFFECT: 'EFFECT'}
};

const ocbScriptsToSb3Blocks = (scripts) => {
    const out = {};
    if (!Array.isArray(scripts)) return out;
    const freshId = prefix => `${prefix}_${toHex32(`${prefix}-${Math.random()}-${Object.keys(out).length}`).slice(0, 12)}`;

    // 把一条 OCB 积木链转成 sb3 链，parent 为 parentId，返回首块 id。
    const convertChain = (ocbBlocks, parentId) => {
        let headId = null;
        let prevId = parentId || null;
        for (const ocb of (Array.isArray(ocbBlocks) ? ocbBlocks : [])) {
            if (!looksLikeOcbBlock(ocb)) continue;
            const id = (typeof ocb.id === 'string' && ocb.id) || freshId('b');
            // control_if 在 OCB 里同时表示单分支 if 和 if-else（靠 SUB2 区分），
            // 不能直接用 RENAME_REV（正向表里 control_if_else→control_if 会误伤），
            // 保留原名，稍后按 SUBSTACK2 是否存在决定。
            let opcode = ocb.opcode === 'control_if'
                ? 'control_if'
                : (RENAME_REV[ocb.opcode] || ocb.opcode);
            const block = {
                id,
                opcode,
                parent: prevId,
                next: null,
                shadow: false,
                topLevel: false,
                inputs: {},
                fields: {}
            };

            // 普通输入：标量 → [1, primitive]；嵌套 block → 递归成 [1, childId]
            for (const slot of Object.keys(ocb.inputs || {})) {
                const name = reverseSlotName(opcode, slot);
                const val = ocb.inputs[slot];
                if (looksLikeOcbBlock(val)) {
                    const childId = convertOneBlock(val, id);
                    if (childId) block.inputs[name] = [1, childId];
                } else if (Array.isArray(val)) {
                    const norm = normalizeSb3Input(val);
                    if (norm) block.inputs[name] = norm;
                } else if (val !== null && val !== undefined) {
                    block.inputs[name] = [1, ocbScalarToSb3Primitive(val)];
                }
            }

            // 子堆栈：SUB / SUB2 → SUBSTACK / SUBSTACK2（递归成子链）
            const subs = isPlainObject(ocb.substacks) ? ocb.substacks : {};
            if (Array.isArray(subs.SUB) && subs.SUB.length) {
                const childId = convertChain(subs.SUB, id);
                if (childId) block.inputs.SUBSTACK = [2, childId];
            }
            if (Array.isArray(subs.SUB2) && subs.SUB2.length) {
                const childId = convertChain(subs.SUB2, id);
                if (childId) block.inputs.SUBSTACK2 = [2, childId];
            }
            if (opcode === 'control_if' && block.inputs.SUBSTACK2) {
                opcode = 'control_if_else';
                block.opcode = opcode;
            }

            // 菜单：field 下拉（如 event_whenkeypressed.KEY_OPTION）必须写 fields，
            // 否则会渲染成可编辑文本框；其余走 input（shadow 菜单块场景）。
            const fieldMenus = SB3_FIELD_MENUS[opcode] || {};
            for (const menuKey of Object.keys(ocb.menus || {})) {
                const raw = untranslateMenuValue(menuKey, ocb.menus[menuKey]);
                if (Object.prototype.hasOwnProperty.call(fieldMenus, menuKey)) {
                    block.fields[fieldMenus[menuKey]] = [String(raw), null];
                } else {
                    const inputName = reverseMenuInput(opcode, menuKey);
                    block.inputs[inputName] = [1, ocbScalarToSb3Primitive(raw)];
                }
            }

            // 字段：字段名反向 + 值反翻译（VARIABLE/LIST 用名字，id 留空）
            for (const name of Object.keys(ocb.fields || {})) {
                const oldName = FIELD_RENAME_REV[name] || name;
                const val = ocb.fields[name];
                if (oldName === 'VARIABLE' || oldName === 'LIST') {
                    block.fields[oldName] = [String(val), ''];
                } else {
                    block.fields[oldName] = [untranslateMenuValue(name, val), null];
                }
            }

            // 方向角逆平移（OCB 0=右，sb3 90=右）
            if (opcode === 'motion_pointindirection') {
                const dirKey = block.inputs.DEGREES ? 'DEGREES' : (block.inputs.DEG ? 'DEG' : null);
                if (dirKey) {
                    const p = block.inputs[dirKey][1];
                    if (Array.isArray(p) && p[0] === 4) p[1] = String((Number(p[1]) || 0) + 90);
                }
            }

            const clean = sanitizeSb3Block(block);
            if (!clean) continue;
            out[id] = clean;
            if (headId === null) headId = id;
            if (prevId && out[prevId]) out[prevId].next = id;
            prevId = id;
        }
        return headId;
    };

    // reporter / 嵌套单块：放进出字典，返回其 id（不带 topLevel/x/y）
    const convertOneBlock = (ocb, parentId) => {
        const before = new Set(Object.keys(out));
        const id = convertChain([ocb], parentId);
        if (id && out[id]) { out[id].topLevel = false; delete out[id].x; delete out[id].y; }
        // convertChain 可能同时产出子块；这里只关心首块
        void before;
        return id;
    };

    // 每条脚本：首块 topLevel + 脚本坐标
    for (const script of scripts) {
        if (!isPlainObject(script)) continue;
        const blocks = Array.isArray(script.blocks) ? script.blocks : null;
        if (!blocks || !blocks.length) continue;
        const headId = convertChain(blocks, null);
        if (headId && out[headId]) {
            out[headId].topLevel = true;
            out[headId].parent = null;
            if (typeof script.x === 'number' && isFinite(script.x)) out[headId].x = script.x;
            if (typeof script.y === 'number' && isFinite(script.y)) out[headId].y = script.y;
        }
    }
    return out;
};

/**
 * 通用 sb3 积木规范化器——一次性和通用地规避所有 block 级 schema 错误。
 *
 * OCB 原生包角色文档的 blocks 字段不一定是干净的 {id: block}，可能混入
 * scripts / stacks / notes 等容器或元数据键（用户实际报错：blocks['scripts']
 * 无 opcode）。老逻辑把每个 key 都当积木 unmap，没有 opcode 的容器被转成
 * {id, opcode: undefined}，序列化后缺 opcode → schema 报错。
 *
 * 这里在解包出口统一做三件事：
 *   1. 展开：数组 / 嵌套容器递归提取其中的真积木（不丢数据）；
 *   2. 过滤：无字符串 opcode 的条目一律丢弃；
 *   3. 规范：保留下来的积木对齐 sb3 block schema 字段类型。
 * 于是无论包里塞了哪种键、哪种结构，产出的 target.blocks 都只含合法积木。
 *
 * @param {*} rawBlocks doc.blocks（对象 / 数组 / 混合）
 * @param {number} depth 递归深度上限（防脏数据过深）
 * @returns {Object<string, object>} 干净的 sb3 blocks 字典
 */
const normalizeSb3Blocks = (rawBlocks, depth = 0) => {
    const out = {};
    if (depth > 5 || rawBlocks == null) return out;
    // 数组：逐项展开
    if (Array.isArray(rawBlocks)) {
        for (const item of rawBlocks) Object.assign(out, normalizeSb3Blocks(item, depth + 1));
        return out;
    }
    if (!isPlainObject(rawBlocks)) return out;
    // 本身是一块积木
    if (looksLikeOcbBlock(rawBlocks)) {
        const id = (typeof rawBlocks.id === 'string' && rawBlocks.id) ||
            (rawBlocks._sb3 && rawBlocks._sb3.id) ||
            `blk_${toHex32(JSON.stringify(rawBlocks)).slice(0, 12)}`;
        const clean = sanitizeSb3Block(unmapBlock(id, rawBlocks));
        if (clean) out[id] = clean;
        return out;
    }
    // 容器：逐 key 递归。key 可能是 blockId，也可能是 scripts / stacks 等
    for (const key of Object.keys(rawBlocks)) {
        const val = rawBlocks[key];
        if (looksLikeOcbBlock(val)) {
            const clean = sanitizeSb3Block(unmapBlock(key, val));
            if (clean) out[key] = clean;
        } else if (isPlainObject(val) || Array.isArray(val)) {
            Object.assign(out, normalizeSb3Blocks(val, depth + 1));
        }
        // 标量元数据（字符串 / 数字 / bool / null）直接丢弃
    }
    return out;
};

/**
 * 把任意值归一为「字典对象」（schema 要求 comments/variables/lists/broadcasts 必为 object）。
 * OCB 原生包这些字段常塞成数组 / 字符串 / null，clone(doc.x || {}) 会原样保留非法类型，
 * 触发 "must be object"。这里统一转成 {} 并逐条清洗。
 */
const asSb3Dict = (raw, itemSanitizer) => {
    const out = {};
    if (!isPlainObject(raw)) return out; // 数组/字符串/null → 空对象
    for (const key of Object.keys(raw)) {
        const val = raw[key];
        if (itemSanitizer) {
            const clean = itemSanitizer(val);
            if (clean !== null && clean !== undefined) out[key] = clean;
        } else {
            out[key] = val;
        }
    }
    return out;
};

/** comment 子项：必须是对象且有字符串 text（schema required: text） */
const sanitizeSb3Comment = v => {
    if (!isPlainObject(v)) return null;
    if (typeof v.text !== 'string') return null;
    const out = {text: v.text};
    if (typeof v.blockId === 'string' || v.blockId === null) out.blockId = v.blockId;
    if (typeof v.minimized === 'boolean') out.minimized = v.minimized;
    for (const k of ['x', 'y', 'width', 'height']) {
        if (typeof v[k] === 'number' && isFinite(v[k])) out[k] = v[k];
    }
    return out;
};

/** variable 子项：[name, scalarVal]，scalarVal 为 string/number/bool */
const sanitizeSb3Variable = v => {
    if (!Array.isArray(v) || v.length < 2 || typeof v[0] !== 'string') return null;
    const val = v[1];
    if (!(typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')) return null;
    const out = [v[0], val];
    if (v[2] === true) out.push(true); // 云变量
    return out;
};

/** list 子项：[name, [scalarVal...]] */
const sanitizeSb3List = v => {
    if (!Array.isArray(v) || v.length < 2 || typeof v[0] !== 'string' || !Array.isArray(v[1])) return null;
    const contents = v[1].filter(x => typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean');
    return [v[0], contents];
};

/** broadcast 子项：字符串 */
const sanitizeSb3Broadcast = v => (typeof v === 'string' ? v : null);

/** 归一为数组（costumes / sounds） */
const asSb3Array = v => (Array.isArray(v) ? clone(v) : []);

/**
 * 通用 target 规范化层——在 buildSb3FromBundle 出口对整个 target 的所有字段做类型清洗，
 * 一次性规避所有 target 级 schema 错误（comments/variables/lists/broadcasts 必须是 object、
 * costumes/sounds 必须是 array、数值/枚举字段类型）。与前一轮的 normalizeSb3Blocks 配套，
 * 从此不再针对单个字段打补丁。
 */
const sanitizeSb3Target = target => {
    if (!isPlainObject(target)) return null;
    // 四个必为 object 的字典字段（本次报错 comments 就是这里）
    target.comments = asSb3Dict(target.comments, sanitizeSb3Comment);
    target.variables = asSb3Dict(target.variables, sanitizeSb3Variable);
    target.lists = asSb3Dict(target.lists, sanitizeSb3List);
    target.broadcasts = asSb3Dict(target.broadcasts, sanitizeSb3Broadcast);
    // blocks 已是 normalizeSb3Blocks 产出的对象，兜底保证
    if (!isPlainObject(target.blocks)) target.blocks = {};
    // 两个必为 array 的字段；costumes.minItems=1
    target.costumes = asSb3Array(target.costumes);
    target.sounds = asSb3Array(target.sounds);
    // 数值字段：整数 / 有限数
    if (!Number.isInteger(target.currentCostume) || target.currentCostume < 0) target.currentCostume = 0;
    if (typeof target.volume !== 'number' || !isFinite(target.volume)) target.volume = 100;
    if (target.isStage) {
        if (typeof target.tempo !== 'number' || !isFinite(target.tempo)) target.tempo = 60;
        if (typeof target.videoTransparency !== 'number' || !isFinite(target.videoTransparency)) target.videoTransparency = 50;
        if (VIDEO_STATES.indexOf(target.videoState) === -1) target.videoState = 'off';
    } else {
        for (const k of ['x', 'y', 'size', 'direction']) {
            if (typeof target[k] !== 'number' || !isFinite(target[k])) {
                target[k] = (k === 'size' ? 100 : (k === 'direction' ? 90 : 0));
            }
        }
        if (ROTATION_STYLES.indexOf(target.rotationStyle) === -1) target.rotationStyle = 'all around';
        if (typeof target.visible !== 'boolean') target.visible = true;
        if (typeof target.draggable !== 'boolean') target.draggable = false;
    }
    return target;
};

/**
 * OCB 工程条目列表 → 标准 sb3 {projectJSON, assets}，供 vm.loadProject 使用。
 * 全面对齐 scratch-parser sb3 schema：targets[0] 必为 stage、stage.name='Stage'、
 * isStage 布尔枚举、assetId/md5ext 正则、rotationStyle/videoState 枚举、costumes≥1。
 * @param {Object<string, Uint8Array|string>} files 已解包的 {路径: 内容}
 * @returns {{projectJSON: object, assets: Object<string, Uint8Array>}}
 */
export const buildSb3FromBundle = files => {
    const projectOCB = JSON.parse(decode(files[PROJECT_FILE]));
    const roles = projectOCB.roles || [];
    const targets = [];
    const assetRenames = {}; // OCB 裸文件名 → 规范化 md5ext
    const placeholders = {}; // 需要注入占位 PNG 的 md5ext

    for (const role of roles) {
        const path = cleanPath(role.file || spriteCodeFile(role.id));
        const doc = JSON.parse(decode(files[path]));

        const costumes = (doc.costumes || []).map(c => {
            const ref = normalizeAssetRef(c.md5ext || c.fileName, c.fileName, 'png');
            Object.assign(assetRenames, ref.rename);
            const fmt = COSTUME_FORMATS.indexOf(c.dataFormat) !== -1 ? c.dataFormat : 'png';
            return {
                name: c.name || 'costume',
                assetId: ref.assetId,
                md5ext: ref.md5ext,
                dataFormat: fmt,
                bitmapResolution: c.bitmapResolution,
                rotationCenterX: c.rotationCenterX,
                rotationCenterY: c.rotationCenterY
            };
        });
        // schema: costumes.minItems=1 —— 无造型用空 SVG（渲染为空，非红色问号块）
        if (!costumes.length) {
            const placeholderId = toHex32(`placeholder-${role.id || role.name}`);
            const md5ext = `${placeholderId}.svg`;
            placeholders[md5ext] = true;
            costumes.push({
                name: 'costume', assetId: placeholderId, md5ext,
                dataFormat: 'svg', bitmapResolution: 1, rotationCenterX: 0, rotationCenterY: 0
            });
        }

        const sounds = (doc.sounds || []).map(s => {
            const ref = normalizeAssetRef(s.md5ext || s.fileName, s.fileName, 'wav');
            Object.assign(assetRenames, ref.rename);
            const fmt = SOUND_FORMATS.indexOf(s.dataFormat) !== -1 ? s.dataFormat : 'wav';
            return {
                name: s.name || 'sound',
                assetId: ref.assetId,
                md5ext: ref.md5ext,
                dataFormat: fmt,
                format: s.format,
                rate: s.rate,
                sampleCount: s.sampleCount
            };
        });

        const isStage = looksLikeStage(role, doc);
        const rot = ROTATION_STYLES.indexOf(doc.rotationStyle) !== -1
            ? doc.rotationStyle : 'all around';
        const target = {
            isStage,
            // 关键：stage 名必须是 'Stage'（schema enum）；sprite 名不能是 '_stage_'
            name: isStage ? 'Stage' : (doc.name && doc.name !== '_stage_' ? doc.name : (role.id || 'Sprite')),
            blocks: {},
            comments: clone(doc.comments || {}),
            variables: clone(doc.variables || {}),
            lists: clone(doc.arrays || {}),
            broadcasts: {},
            costumes,
            sounds,
            currentCostume: typeof doc.currentCostume === 'number' ? doc.currentCostume : 0,
            volume: typeof doc.volume === 'number' ? doc.volume : 100,
            visible: doc.visible !== undefined ? !!doc.visible : true,
            x: typeof doc.x === 'number' ? doc.x : 0,
            y: typeof doc.y === 'number' ? doc.y : 0,
            size: typeof doc.size === 'number' ? doc.size : 100,
            direction: typeof doc.direction === 'number' ? doc.direction : 90,
            draggable: doc.draggable !== undefined ? !!doc.draggable : false,
            rotationStyle: rot
        };
        if (isStage) {
            const videoState = VIDEO_STATES.indexOf(doc.videoState) !== -1
                ? doc.videoState : 'off';
            const stageDefaults = {
                tempo: 60, videoTransparency: 50, textToSpeechLanguage: null
            };
            for (const key of Object.keys(stageDefaults)) {
                target[key] = doc[key] !== undefined ? doc[key] : stageDefaults[key];
            }
            // videoState 是枚举，必须始终用归一化后的值，不能被原始非法值覆盖
            target.videoState = videoState;
            // 舞台的共享变量以 project.stage 为准（避免与角色文档重复）
            target.variables = clone((projectOCB.stage || {}).variables || target.variables);
            target.lists = clone((projectOCB.stage || {}).arrays || target.lists);
            target.broadcasts = clone((projectOCB.stage || {}).broadcasts || {});
        }
        // 积木解包分两条路：
        //   1) ocbe.us.ci 原生包：积木在 blocks.scripts，是无 next/topLevel 的脚本数组 →
        //      用 ocbScriptsToSb3Blocks 重建链（否则 VM 只认 topLevel 块，会一块都不显示）；
        //   2) 本编辑器导出的包（带 _sb3 镜像的 {id: block}）：用旧摊平逻辑无损还原。
        const scripts = extractOcbScripts(doc);
        if (scripts && scripts.length) {
            Object.assign(target.blocks, ocbScriptsToSb3Blocks(scripts));
        } else {
            Object.assign(target.blocks, normalizeSb3Blocks(doc.blocks));
        }
        targets.push(sanitizeSb3Target(target));
    }

    // 关键兜底：sb3 schema 要求 targets[0] 必为 stage 且名为 'Stage'。
    // ocbe.us.ci 原生包没有舞台概念，若包里没有任何显式 isStage 的角色，
    // 新建一个「默认空白舞台」——绝不把用户角色提升为舞台（那样角色会莫名消失变成背景）。
    if (!targets.some(t => t.isStage)) {
        const pid = toHex32('blank-stage');
        targets.unshift({
            isStage: true, name: 'Stage', blocks: {}, comments: {}, variables: {},
            lists: {}, broadcasts: {},
            costumes: [{name: '背景', assetId: pid, md5ext: `${pid}.svg`,
                dataFormat: 'svg', bitmapResolution: 1, rotationCenterX: 0, rotationCenterY: 0}],
            sounds: [], currentCostume: 0, volume: 100, layerOrder: 0, tempo: 60,
            videoTransparency: 50, videoState: 'off', textToSpeechLanguage: null
        });
        placeholders[`${pid}.svg`] = true;
    }
    targets.sort((a, b) => (b.isStage ? 1 : 0) - (a.isStage ? 1 : 0));
    // 舞台一定排首位；这里只做合法性兜底，不再改动任何角色的 isStage/name。
    if (targets[0] && !targets[0].isStage) {
        // 极端情况：排序没把舞台排上来，补一个空白舞台到首位
        const pid = toHex32('blank-stage-fallback');
        targets.unshift({
            isStage: true, name: 'Stage', blocks: {}, comments: {}, variables: {},
            lists: {}, broadcasts: {},
            costumes: [{name: '背景', assetId: pid, md5ext: `${pid}.svg`,
                dataFormat: 'svg', bitmapResolution: 1, rotationCenterX: 0, rotationCenterY: 0}],
            sounds: [], currentCostume: 0, volume: 100, layerOrder: 0, tempo: 60,
            videoTransparency: 50, videoState: 'off', textToSpeechLanguage: null
        });
        placeholders[`${pid}.svg`] = true;
    }
    // 出口统一再清洗一次所有 target（覆盖提升为 stage 的角色 / 空包造的 stage），
    // 保证任何路径产出的 target 字段类型都合法。
    for (let i = 0; i < targets.length; i++) targets[i] = sanitizeSb3Target(targets[i]);

    const stage = projectOCB.stage || {};
    const projectJSON = {
        targets,
        monitors: clone(projectOCB.monitors || stage.monitors || []),
        extensions: clone(projectOCB.extensions || []),
        extensionURLs: clone(projectOCB.extensionURLs || {}),
        // 关键：补齐 sb3 schema 必需的 semver/vm/agent，否则 vm.loadProject 校验失败
        meta: normalizeSb3Meta(projectOCB.meta),
        resolution: clone(projectOCB.resolution || {width: 480, height: 360})
    };
    if (stage.tempo !== undefined) projectJSON.tempo = stage.tempo;

    // 素材：把 Images/ Sounds/ Models/ 下的文件按「规范化后的 md5ext」收集（与 costume/sound 一致）
    const assets = {};
    for (const name of Object.keys(files)) {
        if (!/\.(png|jpg|jpeg|gif|svg|bmp|wav|mp3|ogg|glb|gltf|ocb3d)$/i.test(name)) continue;
        const base = name.split('/').pop();
        const key = assetRenames[base] || base;
        assets[key] = toU8(files[name]);
    }
    // 占位造型字节：全部为完全空白的 SVG（无造型目标显示为空，非红色问号块）
    for (const md5ext of Object.keys(placeholders)) assets[md5ext] = EMPTY_SVG_BYTES;

    return {projectJSON, assets};
};

/** 解包内容 → Uint8Array */
const toU8 = data => {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof data === 'string') return new TextEncoder().encode(data);
    return new Uint8Array(data);
};

/** 内容 → 字符串 */
const decode = data => {
    if (typeof data === 'string') return data;
    return new TextDecoder().decode(toU8(data));
};

/**
 * 把 sb3 的 {project.json, 资源} 打成一个可喂给 vm.saveProjectSb3 风格的 sb3 zip 结构
 * 这里返回 {projectJSON, assets} 的扁平对象，组装 zip 由 index.js / 单页面负责。
 */
export const sb3PartsFromSb3Files = files => {
    const projectJSON = JSON.parse(decode(files[PROJECT_FILE]));
    const assets = {};
    for (const name of Object.keys(files)) {
        if (name === PROJECT_FILE) continue;
        assets[name.split('/').pop()] = toU8(files[name]);
    }
    return {projectJSON, assets};
};

export {clone};
