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
 * 舞台判定：OcbEditor 原生包不一定在角色文档里写 isStage:true，
 * 可能只在 project.json 的 role 上标记，或用名字 'Stage'/'舞台' 表示。
 * 综合所有线索判断，避免「没有 stage」导致 sb3 schema 的 targets[0] 报错。
 */
const looksLikeStage = (role, doc) => {
    if (doc && doc.isStage === true) return true;
    if (role && role.isStage === true) return true;
    const name = String((doc && doc.name) || (role && role.name) || (role && role.id) || '').toLowerCase();
    return name === 'stage' || name === '舞台' || name === '_stage_' || name === 'background';
};

/** 1×1 透明 PNG，作为「无造型」目标的占位，满足 schema costumes.minItems=1 */
const PLACEHOLDER_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const base64ToU8 = b64 => {
    const bytes = (typeof atob === 'function')
        ? atob(b64)
        : Buffer.from(b64, 'base64').toString('binary');
    const out = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) out[i] = bytes.charCodeAt(i);
    return out;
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
        // schema: costumes.minItems=1
        if (!costumes.length) {
            const placeholderId = toHex32(`placeholder-${role.id || role.name}`);
            const md5ext = `${placeholderId}.png`;
            placeholders[md5ext] = true;
            costumes.push({
                name: 'costume', assetId: placeholderId, md5ext,
                dataFormat: 'png', bitmapResolution: 1, rotationCenterX: 0, rotationCenterY: 0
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
        for (const bid of Object.keys(doc.blocks || {})) {
            target.blocks[bid] = unmapBlock(bid, doc.blocks[bid]);
        }
        targets.push(target);
    }

    // 关键兜底：sb3 schema 要求 targets[0] 必为 stage 且名为 'Stage'。
    // 若 OCB 包里没有任何可识别的舞台（原生包常见），把第一个角色提升为 stage，
    // 否则 targets[0] 会被按 sprite 校验而报 name enum 错误。
    if (!targets.some(t => t.isStage)) {
        if (targets.length) {
            targets[0].isStage = true;
            targets[0].name = 'Stage';
            const sd = {tempo: 60, videoTransparency: 50, videoState: 'off', textToSpeechLanguage: null};
            for (const key of Object.keys(sd)) {
                if (targets[0][key] === undefined) targets[0][key] = sd[key];
            }
        } else {
            // 空包：造一个最小 stage，保证 schema 至少有一个 target
            const pid = toHex32('empty-stage');
            targets.push({
                isStage: true, name: 'Stage', blocks: {}, comments: {}, variables: {},
                lists: {}, broadcasts: {},
                costumes: [{name: 'costume', assetId: pid, md5ext: `${pid}.png`,
                    dataFormat: 'png', bitmapResolution: 1, rotationCenterX: 0, rotationCenterY: 0}],
                sounds: [], currentCostume: 0, volume: 100, tempo: 60,
                videoTransparency: 50, videoState: 'off', textToSpeechLanguage: null
            });
            placeholders[`${pid}.png`] = true;
        }
    }
    targets.sort((a, b) => (b.isStage ? 1 : 0) - (a.isStage ? 1 : 0));
    // 排序后再次确保 targets[0] 的命名与 isStage 绝对正确（双保险）
    if (targets[0]) {
        targets[0].isStage = true;
        targets[0].name = 'Stage';
    }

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
    // 占位造型字节
    for (const md5ext of Object.keys(placeholders)) assets[md5ext] = base64ToU8(PLACEHOLDER_PNG);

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
