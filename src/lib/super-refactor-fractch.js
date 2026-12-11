/**
 * 超级重构 <-> FRACTCH 代码模式桥接层。
 *
 * 从 MistWarp 的 code 模式移植而来，负责：
 *   1. 把当前作品的 project.json + 素材展开成 FRACTCH 文本树（内存 fs）；
 *   2. 用用户在超级重构里编辑的 .fractch 源码覆盖对应角色的 main.fractch；
 *   3. 重新打包成 sb3，交给 VM 载入 —— 保证「超级重构窗口」与「作品」连通；
 *   4. 提供源码检查（Problems）与 opcode 参考（Reference）数据。
 *
 * 仅使用 fractch 0.7.8 已发布的 browser 导出：
 *   convertProject / buildProjectFromBuildDir / toPromiseFs / checkFractch
 */

import JSZip from '@turbowarp/jszip';
import {
    convertProject,
    buildProjectFromBuildDir,
    toPromiseFs,
    checkFractch
} from 'fractch';
import {createMemoryFS} from './fractch-memory-fs.js';

const ROOT = '/project';

const sanitize = name => String(name === null || typeof name === 'undefined' ? '' : name)
    .replace(/[^a-zA-Z0-9-_]/g, '_') || 'target';

const extensionOf = name => {
    const base = String(name).substring(String(name).lastIndexOf('/') + 1);
    const dot = base.lastIndexOf('.');
    return dot > 0 ? base.substring(dot + 1).toLowerCase() : 'dat';
};

/** 把 ArrayBuffer/Blob 形式的 sb3 解成 {projectJson, assets: Map<md5ext, Uint8Array>} */
const readSb3 = async input => {
    let zip;
    if (input instanceof Blob) {
        zip = await JSZip.loadAsync(await input.arrayBuffer());
    } else {
        zip = await JSZip.loadAsync(input);
    }
    const projectEntry = zip.file('project.json');
    if (!projectEntry) throw new Error('sb3 中缺少 project.json');
    const projectJson = JSON.parse(await projectEntry.async('string'));
    const assets = new Map();
    for (const name of Object.keys(zip.files)) {
        const entry = zip.files[name];
        if (entry.dir || name === 'project.json') continue;
        if (name.indexOf('/') !== -1) continue; // 忽略子目录（如 .git 嵌入）
        assets.set(name, new Uint8Array(await entry.async('uint8array')));
    }
    return {projectJson, assets};
};

/**
 * 把源文本应用到作品：返回新的 sb3 ArrayBuffer。
 * @param {object} options
 * @param {object} options.projectJson  当前作品的 project.json
 * @param {Map}    options.assets      当前作品素材 Map<md5ext, Uint8Array>
 * @param {string} options.source      编辑后的 FRACTCH 源码
 * @param {string} options.fileName    当前 .fractch 文件名（用于定位角色，可为空）
 */
const sourceToSb3 = async ({projectJson, assets, source, fileName} = {}) => {
    if (!projectJson || !Array.isArray(projectJson.targets)) {
        throw new Error('作品数据无效');
    }
    // 1. 素材按 md5ext 先放进内存 fs（convertProject 不写素材本体）
    const seed = new Map();
    if (assets) {
        for (const [md5ext, data] of assets) seed.set(md5ext, data);
    }
    const fs = createMemoryFS(seed);
    const vfs = toPromiseFs(fs);

    // 2. 生成完整 fractch 文本树 + manifest
    const converted = await convertProject(projectJson, {outDir: ROOT, fs, config: {}});

    // 3. 把素材复制到 fractch 文本里声明的 assets/<file> 路径
    const writeAssets = async target => {
        const used = new Set();
        for (const asset of [...(target.costumes || []), ...(target.sounds || [])]) {
            const md5ext = asset.md5ext || (asset.assetId && `${asset.assetId}.${asset.dataFormat || ''}`);
            if (!md5ext || !assets || !assets.has(md5ext)) continue;
            const ext = asset.dataFormat || String(md5ext).split('.').pop() || 'dat';
            const base = String(asset.name === null || typeof asset.name === 'undefined' ? 'asset' : asset.name)
                .replace(/[^a-zA-Z0-9-_]/g, '_') || 'asset';
            let file = `${base}.${ext}`;
            let n = 2;
            while (used.has(file)) file = `${base}_${n++}.${ext}`;
            used.add(file);
            await vfs.writeFile(`${ROOT}/assets/${file}`, assets.get(md5ext));
        }
    };
    for (const target of projectJson.targets) await writeAssets(target);

    // 4. 用编辑的源码覆盖对应角色的 main.fractch
    if (typeof source === 'string') {
        let targetName = null;
        if (fileName) {
            const base = String(fileName).split('/').pop().replace(/\.fractch$/i, '');
            const match = projectJson.targets.find(t => sanitize(t.name) === base);
            if (match) targetName = match.name;
        }
        if (!targetName) {
            targetName = (projectJson.targets.find(t => t.isStage) || projectJson.targets[0]).name;
        }
        const tDir = `${ROOT}/${sanitize(targetName)}`;
        await vfs.mkdirp(tDir);
        await vfs.writeFile(`${tDir}/main.fractch`, source);
    }

    // 5. 从文本树重建 project.json + 素材映射
    const built = await buildProjectFromBuildDir({buildDir: ROOT, fs});
    const manifest = built.manifest;

    // 6. 打包成 sb3
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify(manifest));
    const written = new Set();
    for (const [md5ext, rel] of (built.assetFiles || [])) {
        if (written.has(md5ext)) continue;
        written.add(md5ext);
        try {
            const data = await vfs.readFile(`${ROOT}/${rel}`);
            zip.file(md5ext, data instanceof Uint8Array ? data : new Uint8Array(data));
        } catch (e) {
            // 素材缺失时跳过（compilation 仍能产出可载入作品）
        }
    }
    return zip.generateAsync({type: 'uint8array', compression: 'DEFLATE'});
};

/**
 * 只把 FRACTCH 源码编译成 blocks 应用到指定目标，完整保留造型/声音/变量/坐标等其它数据。
 *
 * 与 sourceToSb3 的区别：sourceToSb3 走 convert→build 整条往返并用 build 产出的
 * manifest 直接重建作品，build 末尾的 pruneUnusedAssets / 默认造型补全 / 素材
 * 路径重排会改动造型，导致应用后造型丢失或错位。本函数只借 build 产出正确的
 * blocks（变量/广播/自制积木映射都在 build 内处理好了），再把 blocks 合并回
 * 原始 project.json，其余字段一律使用原始值，最后用原始素材打包成 sb3。
 *
 * @param {object}   options
 * @param {object}   options.projectJson  当前作品的原始 project.json
 * @param {Map}      options.assets       原始素材 Map<md5ext, Uint8Array>
 * @param {string}   options.source       编辑后的 FRACTCH 源码
 * @param {string[]} options.targetNames  要应用到的目标名列表（角色可多个 / 背景 Stage）
 * @returns {Promise<Uint8Array>} 新的 sb3 字节
 */
const applyCodeToTargets = async ({projectJson, assets, source, targetNames} = {}) => {
    if (!projectJson || !Array.isArray(projectJson.targets)) {
        throw new Error('作品数据无效');
    }
    const names = Array.isArray(targetNames) ? targetNames.filter(Boolean) : [];
    if (!names.length) throw new Error('未选择要应用的目标');
    const available = new Set(projectJson.targets.map(t => t.name));
    const chosen = names.filter(n => available.has(n));
    if (!chosen.length) throw new Error('所选目标不存在于当前作品');

    // 用原始 project.json + 素材建立内存 fs，让 convert 生成完整文本树
    const seed = new Map();
    if (assets) for (const [md5ext, data] of assets) seed.set(md5ext, data);
    const fs = createMemoryFS(seed);
    const vfs = toPromiseFs(fs);

    const converted = await convertProject(projectJson, {outDir: ROOT, fs, config: {}});

    // 关键：把 convert 产出的原始 manifest 写入 fs，让 build 用它做目标名映射，
    // 否则 build 只能从目录名反推目标，中文角色名会被 sanitize 成 "__1" 而错位。
    await vfs.writeFile(`${ROOT}/manifest.json`, JSON.stringify(converted.manifest));

    // 素材写到 convert 期望的 <Target>/assets/<name>.<ext>（仅为让 build 解析造型引用，
    // 真正的素材仍全部来自原始 assets，见最后打包）
    for (const t of projectJson.targets) {
        const td = `${ROOT}/${sanitize(t.name)}`;
        await vfs.mkdirp(`${td}/assets`);
        const used = new Set();
        for (const a of [...(t.costumes || []), ...(t.sounds || [])]) {
            const md5ext = a.md5ext || (a.assetId && `${a.assetId}.${a.dataFormat || ''}`);
            if (!md5ext || !assets || !assets.has(md5ext)) continue;
            const ext = a.dataFormat || String(md5ext).split('.').pop() || 'dat';
            const base = String(a.name === null || typeof a.name === 'undefined' ? 'asset' : a.name)
                .replace(/[^a-zA-Z0-9-_]/g, '_') || 'asset';
            let file = `${base}.${ext}`;
            let n = 2;
            while (used.has(file)) file = `${base}_${n++}.${ext}`;
            used.add(file);
            await vfs.writeFile(`${td}/assets/${file}`, assets.get(md5ext));
        }
    }

    // 用同一份源码覆盖每个选中目标的 main.fractch，让 build 为每个目标产出编译后的 blocks
    for (const name of chosen) {
        await vfs.mkdirp(`${ROOT}/${sanitize(name)}`);
        await vfs.writeFile(`${ROOT}/${sanitize(name)}/main.fractch`, source);
    }

    const built = await buildProjectFromBuildDir({buildDir: ROOT, fs});

    // 只把编译后的 blocks 合并回原始 project.json；造型/声音/变量/坐标等全部保留原值
    const result = JSON.parse(JSON.stringify(projectJson));
    for (const name of chosen) {
        const builtTarget = (built.manifest.targets || []).find(t => t.name === name);
        const origTarget = result.targets.find(t => t.name === name);
        if (builtTarget && origTarget) {
            origTarget.blocks = builtTarget.blocks || {};
        }
    }

    // 用原始素材打包：md5ext 保持原样，造型必然完整
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify(result));
    if (assets) {
        for (const [md5ext, data] of assets) {
            zip.file(md5ext, data instanceof Uint8Array ? data : new Uint8Array(data));
        }
    }
    return zip.generateAsync({type: 'uint8array', compression: 'DEFLATE'});
};

/** 检查 FRACTCH 源码，返回统一格式的问题列表 */
const checkSource = source => {
    try {
        const result = checkFractch(typeof source === 'string' ? source : '');
        const raw = Array.isArray(result) ? result : (result && result.errors) || [];
        return raw.map(item => ({
            severity: item.severity || (item.type === 'warning' ? 'warning' : 'error'),
            line: item.line || (item.loc && item.loc.line) || 1,
            column: item.col || item.column || (item.loc && item.loc.column) || 1,
            message: item.message || String(item)
        }));
    } catch (e) {
        return [{severity: 'error', line: 1, column: 1, message: e.message}];
    }
};

// 常用 opcode 参考表（MistWarp code 模式 Reference 面板的核心子集）。
// 点击条目会把左侧文本插入编辑器光标处。
const REFERENCE_GROUPS = [
    {
        kind: 'motion',
        items: [
            {name: 'move', detail: 'move STEPS', opcode: 'motion_movesteps', insert: 'move 10;'},
            {name: 'turn right', detail: 'turn right DEGREES', opcode: 'motion_turnright', insert: 'turn right 15;'},
            {name: 'go to', detail: 'goto X,Y', opcode: 'motion_gotoxy', insert: 'goto 0, 0;'},
            {name: 'point in direction', detail: 'pointindirection DIRECTION', opcode: 'motion_pointindirection', insert: 'point in direction 90;'}
        ]
    },
    {
        kind: 'looks',
        items: [
            {name: 'say', detail: 'say MESSAGE', opcode: 'looks_say', insert: 'say "你好";'},
            {name: 'think', detail: 'think MESSAGE', opcode: 'looks_think', insert: 'think "…";'},
            {name: 'switch costume', detail: 'costume COSTUME', opcode: 'looks_switchcostumeto', insert: 'costume "造型1";'},
            {name: 'show', detail: 'show', opcode: 'looks_show', insert: 'show;'}
        ]
    },
    {
        kind: 'events',
        items: [
            {name: 'when flag clicked', detail: 'when flag', opcode: 'event_whenflagclicked', insert: 'when flag {\n  \n}'},
            {name: 'when key pressed', detail: 'when key KEY', opcode: 'event_whenkeypressed', insert: 'when key space {\n  \n}'},
            {name: 'broadcast', detail: 'broadcast MESSAGE', opcode: 'event_broadcast', insert: 'broadcast 消息1;'}
        ]
    },
    {
        kind: 'control',
        items: [
            {name: 'forever', detail: 'forever', opcode: 'control_forever', insert: 'forever {\n  \n}'},
            {name: 'if', detail: 'if CONDITION', opcode: 'control_if', insert: 'if true {\n  \n}'},
            {name: 'repeat', detail: 'repeat TIMES', opcode: 'control_repeat', insert: 'repeat 10 {\n  \n}'},
            {name: 'wait', detail: 'wait SECONDS', opcode: 'control_wait', insert: 'wait 1;'}
        ]
    }
];

const getReference = () => REFERENCE_GROUPS;

export {
    readSb3,
    sourceToSb3,
    applyCodeToTargets,
    checkSource,
    getReference
};
export default {
    readSb3,
    sourceToSb3,
    applyCodeToTargets,
    checkSource,
    getReference
};
