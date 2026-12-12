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
    checkFractch,
    checkProject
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

/**
 * 浅层词法检查：只检查括号/字符串是否闭合。
 * 保留给快速运行时使用；它无法发现「不合规参数 / 未定义块 / 菜单当语句」等问题，
 * 因此「检查」按钮统一改用下面的 checkSourceDeep。
 */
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

/**
 * 深度检查（「检查」按钮实际调用）：在内存 fs 里把源码当作一个目标脚本，
 * 走 fractch 真正的 checkProject —— 它会在 parseFractch 之后校验：
 *   - 不合规 / 多余参数、缺参数、无法解析的语句
 *   - 未知 block / opcode、把下拉菜单当独立语句
 *   - 调用未定义的自定义块、调用参数数量不符
 *   - 变量 / 列表上不存在的方法、重复定义等
 * 这正是用户遇到的「词法检查通过，但应用时积木没应用上」的根因修复。
 *
 * @param {object} options
 * @param {string} options.source    FRACTCH 源码
 * @param {object} [options.projectJson] 当前作品（可选，用于更贴合真实目标）
 * @param {string} [options.targetName]   目标名（默认 main）
 * @returns {Promise<Array<{severity,line,column,message,hint}>>}
 */
const checkSourceDeep = async ({source, projectJson, targetName} = {}) => {
    const text = typeof source === 'string' ? source : '';
    const problems = [];
    try {
        const fs = createMemoryFS(new Map());
        const vfs = toPromiseFs(fs);

        // 用真实作品的目标结构（若提供），否则造一个同名目标
        let targets = (projectJson && Array.isArray(projectJson.targets)) ? projectJson.targets : null;
        let scriptTarget = targetName;
        if (!targets) {
            const name = scriptTarget || 'main';
            targets = [{name, isStage: false, costumes: [], sounds: []}];
            scriptTarget = name;
        }
        if (!scriptTarget) {
            const firstNonStage = targets.find(t => !t.isStage) || targets[0];
            scriptTarget = firstNonStage ? firstNonStage.name : 'Stage';
        }

        // convert 出目录骨架 + manifest（不写素材，语义检查不依赖素材本体）
        const converted = await convertProject({targets, monitors: [], extensions: []},
            {outDir: ROOT, fs, config: {}});
        if (converted && converted.manifest) {
            await vfs.writeFile(`${ROOT}/manifest.json`, JSON.stringify(converted.manifest));
        }

        // 只把当前源码写到目标目标的 main.fractch，其他目标写空脚本，避免重复报错
        const targetDirName = sanitize(scriptTarget);
        for (const t of targets) {
            const dir = `${ROOT}/${sanitize(t.name)}`;
            await vfs.mkdirp(dir);
            await vfs.writeFile(`${dir}/main.fractch`, sanitize(t.name) === targetDirName ? text : '');
        }

        const result = await checkProject({buildDir: ROOT, fs});
        const seen = new Set();
        for (const p of (result && result.problems) || []) {
            const message = p.message || String(p.message || p);
            const key = `${p.line || 1}:${p.col || 0}:${message}`;
            if (seen.has(key)) continue;
            seen.add(key);
            problems.push({
                severity: 'error',
                line: p.line || 1,
                column: p.col || 0,
                message,
                hint: p.hint || ''
            });
        }
    } catch (e) {
        problems.push({severity: 'error', line: 1, column: 1, message: e.message});
    }

    // 深度检查已覆盖词法层，若深度检查本身没产出任何问题，再补一次词法检查兜底
    if (!problems.length) {
        return checkSource(text);
    }
    return problems;
};

// opcode 参考表（MistWarp code 模式 Reference 面板）。点击条目会把代码插入编辑器光标处。
// 覆盖 Scratch 9 大分类 + 自制积木 / 列表 / 克隆 / 画笔，语法均经 fractch 0.7.8 parse 校验。
const REFERENCE_GROUPS = [
    {
        kind: 'events',
        items: [
            {name: 'when flag clicked', detail: 'when flag', opcode: 'event_whenflagclicked', insert: 'when flag {\n  \n}'},
            {name: 'when key pressed', detail: 'when key KEY', opcode: 'event_whenkeypressed', insert: 'when key space {\n  \n}'},
            {name: 'when clicked', detail: 'when clicked', opcode: 'event_whenthisspriteclicked', insert: 'when clicked {\n  \n}'},
            {name: 'when backdrop changes', detail: 'when backdrop "NAME"', opcode: 'event_whenbackdropswitchesto', insert: 'when backdrop "背景1" {\n  \n}'},
            {name: 'when broadcast', detail: 'when broadcast NAME', opcode: 'event_whenbroadcastreceived', insert: 'when broadcast "消息1" {\n  \n}'},
            {name: 'when clone starts', detail: 'when clone', opcode: 'control_start_as_clone', insert: 'when clone {\n  \n}'},
            {name: 'broadcast', detail: 'broadcast MESSAGE', opcode: 'event_broadcast', insert: 'broadcast "消息1";'},
            {name: 'broadcast and wait', detail: 'broadcast_wait MESSAGE', opcode: 'event_broadcastandwait', insert: 'broadcast_wait "消息1";'}
        ]
    },
    {
        kind: 'motion',
        items: [
            {name: 'move', detail: 'move STEPS', opcode: 'motion_movesteps', insert: 'move 10;'},
            {name: 'turn right', detail: 'turn DEGREES', opcode: 'motion_turnright', insert: 'turn 15;'},
            {name: 'turn left', detail: 'turn_left DEGREES', opcode: 'motion_turnleft', insert: 'turn_left 15;'},
            {name: 'go to x,y', detail: 'goto X, Y', opcode: 'motion_gotoxy', insert: 'goto 0, 0;'},
            {name: 'glide to x,y', detail: 'glideXY X, Y, SECS', opcode: 'motion_glidesecstoxy', insert: 'glideXY 0, 0, 1;'},
            {name: 'go to mouse', detail: 'goto_mouse', opcode: 'motion_gotomouse', insert: 'goto_mouse;'},
            {name: 'go to random', detail: 'goto_random', opcode: 'motion_gotorandom', insert: 'goto_random;'},
            {name: 'point in direction', detail: 'point DIRECTION', opcode: 'motion_pointindirection', insert: 'point 90;'},
            {name: 'point towards mouse', detail: 'point_towards_mouse', opcode: 'motion_pointtowards', insert: 'point_towards_mouse;'},
            {name: 'change x', detail: 'change_x DX', opcode: 'motion_changexby', insert: 'change_x 10;'},
            {name: 'set x', detail: 'set_x X', opcode: 'motion_setx', insert: 'set_x 0;'},
            {name: 'change y', detail: 'change_y DY', opcode: 'motion_changeyby', insert: 'change_y 10;'},
            {name: 'set y', detail: 'set_y Y', opcode: 'motion_sety', insert: 'set_y 0;'},
            {name: 'if on edge bounce', detail: 'if_on_edge_bounce', opcode: 'motion_ifonedgebounce', insert: 'if_on_edge_bounce;'},
            {name: 'set rotation style', detail: 'set_rotation_style STYLE', opcode: 'motion_setrotationstyle', insert: 'set_rotation_style "all around";'}
        ]
    },
    {
        kind: 'looks',
        items: [
            {name: 'say', detail: 'say MESSAGE', opcode: 'looks_say', insert: 'say "你好";'},
            {name: 'say for seconds', detail: 'say MESSAGE for SECS', opcode: 'looks_sayforsecs', insert: 'say "你好" for 2;'},
            {name: 'think', detail: 'think MESSAGE', opcode: 'looks_think', insert: 'think "…";'},
            {name: 'show', detail: 'show', opcode: 'looks_show', insert: 'show;'},
            {name: 'hide', detail: 'hide', opcode: 'looks_hide', insert: 'hide;'},
            {name: 'switch costume', detail: 'costume COSTUME', opcode: 'looks_switchcostumeto', insert: 'costume "造型1";'},
            {name: 'next costume', detail: 'next_costume', opcode: 'looks_nextcostume', insert: 'next_costume;'},
            {name: 'switch backdrop', detail: 'backdrop BACKDROP', opcode: 'looks_switchbackdropto', insert: 'backdrop "背景1";'},
            {name: 'change size', detail: 'change_size CHANGE', opcode: 'looks_changesizeby', insert: 'change_size 10;'},
            {name: 'set size', detail: 'set_size SIZE', opcode: 'looks_setsizeto', insert: 'set_size 100;'},
            {name: 'change graphic effect', detail: 'change_effect EFFECT by VALUE', opcode: 'looks_changeeffectby', insert: 'change_effect "color" by 25;'},
            {name: 'set graphic effect', detail: 'set_effect EFFECT to VALUE', opcode: 'looks_seteffectto', insert: 'set_effect "color" to 50;'},
            {name: 'clear graphic effects', detail: 'clear_effects', opcode: 'looks_cleargraphiceffects', insert: 'clear_effects;'},
            {name: 'go to front', detail: 'go_front', opcode: 'looks_gotofrontback', insert: 'go_front;'},
            {name: 'go back layers', detail: 'go_backward NUM', opcode: 'looks_goforwardbackwardlayers', insert: 'go_backward 1;'}
        ]
    },
    {
        kind: 'sound',
        items: [
            {name: 'play sound', detail: 'play_sound SOUND', opcode: 'sound_play', insert: 'play_sound "声音1";'},
            {name: 'play until done', detail: 'play_sound_until_done SOUND', opcode: 'sound_playuntildone', insert: 'play_sound_until_done "声音1";'},
            {name: 'stop all sounds', detail: 'stop_all_sounds', opcode: 'sound_stopallsounds', insert: 'stop_all_sounds;'},
            {name: 'change volume', detail: 'change_volume VOLUME', opcode: 'sound_changevolumeby', insert: 'change_volume 10;'},
            {name: 'set volume', detail: 'set_volume VOLUME', opcode: 'sound_setvolumeto', insert: 'set_volume 100;'},
            {name: 'change pitch effect', detail: 'change_sound_effect', opcode: 'sound_changeeffectby', insert: 'change_sound_effect "pitch" by 10;'},
            {name: 'clear sound effects', detail: 'clear_sound_effects', opcode: 'sound_cleareffects', insert: 'clear_sound_effects;'}
        ]
    },
    {
        kind: 'sensing',
        items: [
            {name: 'touching?', detail: 'touching TARGET', opcode: 'sensing_touchingobject', insert: 'touching "_mouse_";'},
            {name: 'touching color?', detail: 'touchingcolor COLOR', opcode: 'sensing_touchingcolor', insert: 'touchingcolor "#ff0000";'},
            {name: 'key pressed?', detail: 'keypressed KEY', opcode: 'sensing_keypressed', insert: 'keypressed "space";'},
            {name: 'mouse down?', detail: 'mouseDown', opcode: 'sensing_mousedown', insert: 'mouse_down;'},
            {name: 'mouse x', detail: 'mouseX', opcode: 'sensing_mousex', insert: 'mouse_x;'},
            {name: 'mouse y', detail: 'mouseY', opcode: 'sensing_mousey', insert: 'mouse_y;'},
            {name: 'ask and wait', detail: 'ask QUESTION', opcode: 'sensing_askandwait', insert: 'ask "你的名字?";'},
            {name: 'answer', detail: 'answer', opcode: 'sensing_answer', insert: 'answer;'},
            {name: 'reset timer', detail: 'reset_timer', opcode: 'sensing_resettimer', insert: 'reset_timer;'},
            {name: 'timer', detail: 'timer', opcode: 'sensing_timer', insert: 'timer;'},
            {name: 'current costume #', detail: 'costumeNumber', opcode: 'sensing_costumenumbername', insert: 'costume_number;'},
            {name: 'join', detail: 'join(A, B)', opcode: 'operator_join', insert: 'join("a", "b");'},
            {name: 'letter of', detail: 'letter N of STRING', opcode: 'operator_letter_of', insert: 'letter 1 of "abc";'},
            {name: 'length of', detail: 'length STRING', opcode: 'operator_length', insert: 'length "abc";'}
        ]
    },
    {
        kind: 'operators',
        items: [
            {name: 'add', detail: 'A + B', opcode: 'operator_add', insert: '1 + 2;'},
            {name: 'subtract', detail: 'A - B', opcode: 'operator_subtract', insert: '5 - 3;'},
            {name: 'multiply', detail: 'A * B', opcode: 'operator_multiply', insert: '2 * 4;'},
            {name: 'divide', detail: 'A / B', opcode: 'operator_divide', insert: '8 / 2;'},
            {name: 'random', detail: 'random FROM to TO', opcode: 'operator_random', insert: 'random 1 to 10;'},
            {name: 'greater than', detail: 'A > B', opcode: 'operator_gt', insert: '5 > 3;'},
            {name: 'less than', detail: 'A < B', opcode: 'operator_lt', insert: '2 < 4;'},
            {name: 'equals', detail: 'A == B', opcode: 'operator_equals', insert: '1 == 1;'},
            {name: 'and', detail: 'A and B', opcode: 'operator_and', insert: 'true and false;'},
            {name: 'or', detail: 'A or B', opcode: 'operator_or', insert: 'true or false;'},
            {name: 'not', detail: 'not A', opcode: 'operator_not', insert: 'not false;'},
            {name: 'contains', detail: 'contains(STRING, PART)', opcode: 'operator_contains', insert: 'contains("abc", "b");'},
            {name: 'mod', detail: 'A mod B', opcode: 'operator_mod', insert: '7 mod 3;'},
            {name: 'round', detail: 'round A', opcode: 'operator_round', insert: 'round 3.6;'}
        ]
    },
    {
        kind: 'control',
        items: [
            {name: 'forever', detail: 'forever', opcode: 'control_forever', insert: 'forever {\n  \n}'},
            {name: 'if', detail: 'if CONDITION', opcode: 'control_if', insert: 'if true {\n  \n}'},
            {name: 'if else', detail: 'if CONDITION else', opcode: 'control_if_else', insert: 'if true {\n  \n} else {\n  \n}'},
            {name: 'repeat', detail: 'repeat TIMES', opcode: 'control_repeat', insert: 'repeat 10 {\n  \n}'},
            {name: 'repeat until', detail: 'until CONDITION', opcode: 'control_repeat_until', insert: 'until true {\n  \n}'},
            {name: 'while', detail: 'while CONDITION', opcode: 'control_while', insert: 'while true {\n  \n}'},
            {name: 'wait', detail: 'wait SECONDS', opcode: 'control_wait', insert: 'wait 1;'},
            {name: 'wait until', detail: 'wait_until CONDITION', opcode: 'control_wait_until', insert: 'wait_until true;'},
            {name: 'stop script', detail: 'stop all', opcode: 'control_stop', insert: 'stop all;'},
            {name: 'create clone', detail: 'clone', opcode: 'control_create_clone_of', insert: 'clone _myself_;'},
            {name: 'delete clone', detail: 'delete_clone', opcode: 'control_delete_this_clone', insert: 'delete_clone;'}
        ]
    },
    {
        kind: 'variables',
        items: [
            {name: 'declare variable', detail: 'var NAME = VALUE', opcode: 'data_variable', insert: 'var score = 0;'},
            {name: 'set variable', detail: 'NAME = VALUE', opcode: 'data_setvariableto', insert: 'score = 10;'},
            {name: 'change variable', detail: 'NAME += VALUE', opcode: 'data_changevariableby', insert: 'score += 1;'},
            {name: 'show variable', detail: 'show_variable NAME', opcode: 'data_showvariable', insert: 'show_variable score;'},
            {name: 'hide variable', detail: 'hide_variable NAME', opcode: 'data_hidevariable', insert: 'hide_variable score;'}
        ]
    },
    {
        kind: 'lists',
        items: [
            {name: 'declare list', detail: 'lists NAME[]', opcode: 'data_listcontents', insert: 'lists ["queue"].clear();' },
            {name: 'append to list', detail: 'append(LIST, ITEM)', opcode: 'data_addtolist', insert: 'append(queue, "a");'},
            {name: 'delete from list', detail: 'delete(LIST, INDEX)', opcode: 'data_deleteoflist', insert: 'delete(queue, 1);'},
            {name: 'insert into list', detail: 'insert(LIST, INDEX, ITEM)', opcode: 'data_insertatlist', insert: 'insert(queue, 1, "a");'},
            {name: 'get list item', detail: 'item(LIST, INDEX)', opcode: 'data_itemoflist', insert: 'item(queue, 1);'},
            {name: 'list length', detail: 'length(LIST)', opcode: 'data_lengthoflist', insert: 'length(queue);'},
            {name: 'list contains', detail: 'hasItem(LIST, ITEM)', opcode: 'data_listcontainsitem', insert: 'hasItem(queue, "a");'},
            {name: 'clear list', detail: 'clear(LIST)', opcode: 'data_deletealloflist', insert: 'clear(queue);'}
        ]
    },
    {
        kind: 'myBlocks',
        items: [
            {name: 'define block', detail: 'def @NAME(ARGS)', opcode: 'procedures_definition', insert: 'def @greet(name) {\n  say name;\n}'},
            {name: 'call block', detail: '@NAME(ARGS)', opcode: 'procedures_call', insert: '@greet("hello");'}
        ]
    },
    {
        kind: 'pen',
        items: [
            {name: 'pen down', detail: 'pen_down', opcode: 'pen_penDown', insert: 'pen_down;'},
            {name: 'pen up', detail: 'pen_up', opcode: 'pen_penUp', insert: 'pen_up;'},
            {name: 'erase all', detail: 'pen_clear', opcode: 'pen_clear', insert: 'pen_clear;'},
            {name: 'stamp', detail: 'stamp', opcode: 'pen_stamp', insert: 'stamp;'}
        ]
    }
];

const getReference = () => REFERENCE_GROUPS;

// ---------------------------------------------------------------------------
// FRACTCH 代码补全签名表（对齐 MistWarp code 模式的补全效果）
// 每项：[显示名, 参数类型数组, 块类型, 中文描述]
//   - 显示名 = 补全候选的 label（即插入的函数名）
//   - 参数类型数组用于补全列表里的 "(NUM, ITEM)" 签名，以及插入后的 ${n:TYPE} 占位符
//   - 块类型 reporter / command / hat / boolean 作为右侧类型标签（走 l10n）
//   - 中文描述作为补全项的文档（走 l10n，见 super-refactor-modal.jsx 的 completionDoc* messages）
// fractch 0.7.8 没有 MistWarp 定制版的 languageReference() API，因此这里内置一份权威表。
// 语法均经 fractch 0.7.8 parseFractch 校验。
const COMPLETION_SIGNATURES = [
    // 数学运算（reporter）—— 截图中的 abs / acos / asin / atan 等
    ['abs', ['NUM'], 'reporter', '返回数字的绝对值'],
    ['acos', ['NUM'], 'reporter', '返回反余弦值（0 到 180 度）'],
    ['asin', ['NUM'], 'reporter', '返回反正弦值（-90 到 90 度）'],
    ['atan', ['NUM'], 'reporter', '返回反正切值（-90 到 90 度）'],
    ['sqrt', ['NUM'], 'reporter', '返回数字的平方根'],
    ['sin', ['DEG'], 'reporter', '返回角度的正弦值'],
    ['cos', ['DEG'], 'reporter', '返回角度的余弦值'],
    ['tan', ['DEG'], 'reporter', '返回角度的正切值'],
    ['ln', ['NUM'], 'reporter', '返回数字的自然对数'],
    ['log', ['NUM'], 'reporter', '返回以 10 为底的对数'],
    ['exp', ['NUM'], 'reporter', '返回 e 的指定次幂'],
    ['floor', ['NUM'], 'reporter', '向下取整'],
    ['ceiling', ['NUM'], 'reporter', '向上取整'],
    ['round', ['NUM'], 'reporter', '四舍五入到最接近的整数'],
    ['mod', ['NUM', 'DIV'], 'reporter', '返回除法的余数'],
    ['random', ['FROM', 'TO'], 'reporter', '返回范围内的随机数'],
    ['min', ['A', 'B'], 'reporter', '返回两个数中较小的那个'],
    ['max', ['A', 'B'], 'reporter', '返回两个数中较大的那个'],
    ['clamp', ['VALUE', 'MIN', 'MAX'], 'reporter', '把数值限制在最小值和最大值之间'],
    ['pi', [], 'reporter', '圆周率常量（约 3.14159）'],
    // 字符串运算（reporter）
    ['join', ['A', 'B'], 'reporter', '把两段文本连接成一段'],
    ['letter', ['N', 'STRING'], 'reporter', '返回文本的第 N 个字符'],
    ['length', ['STRING'], 'reporter', '返回文本的字符数'],
    ['contains', ['STRING', 'PART'], 'reporter', '判断文本是否包含指定片段'],
    ['replace', ['STRING', 'OLD', 'NEW'], 'reporter', '把文本中的旧片段替换成新片段'],
    ['trim', ['STRING'], 'reporter', '去除文本首尾的空白字符'],
    ['upper', ['STRING'], 'reporter', '把文本转换成大写'],
    ['lower', ['STRING'], 'reporter', '把文本转换成小写'],
    ['index_of', ['STRING', 'PART'], 'reporter', '返回片段在文本中首次出现的位置'],
    // 列表（command / reporter）
    ['append', ['LIST', 'ITEM'], 'command', '在列表末尾添加一项'],
    ['delete', ['LIST', 'INDEX'], 'command', '删除列表中的指定项'],
    ['insert', ['LIST', 'INDEX', 'ITEM'], 'command', '在列表的指定位置插入一项'],
    ['item', ['LIST', 'INDEX'], 'reporter', '返回列表中的指定项'],
    ['list_length', ['LIST'], 'reporter', '返回列表的项数'],
    ['hasItem', ['LIST', 'ITEM'], 'reporter', '判断列表是否包含指定项'],
    ['clear', ['LIST'], 'command', '清空列表中的所有项'],
    // 感知（reporter / command）
    ['answer', [], 'reporter', '用户上一次回答的内容'],
    ['ask', ['QUESTION'], 'command', '提出问题并等待用户输入'],
    ['mouseX', [], 'reporter', '鼠标指针的 x 坐标'],
    ['mouseY', [], 'reporter', '鼠标指针的 y 坐标'],
    ['mouseDown', [], 'reporter', '鼠标按键是否被按下'],
    ['timer', [], 'reporter', '计时器已经运行的秒数'],
    ['keyPressed', ['KEY'], 'reporter', '指定按键是否被按下'],
    ['touching', ['TARGET'], 'reporter', '是否碰到指定角色、边缘或鼠标'],
    ['distanceTo', ['TARGET'], 'reporter', '到指定角色或鼠标的距离'],
    ['loudness', [], 'reporter', '当前麦克风检测到的音量'],
    ['costumeNumber', [], 'reporter', '当前造型的编号'],
    ['backdropName', [], 'reporter', '当前背景的名称'],
    // 外观
    ['say', ['MESSAGE'], 'command', '在角色上方显示说话气泡'],
    ['think', ['MESSAGE'], 'command', '在角色上方显示思考气泡'],
    ['show', [], 'command', '显示当前角色'],
    ['hide', [], 'command', '隐藏当前角色'],
    ['change_size', ['CHANGE'], 'command', '按百分比改变角色大小'],
    ['set_size', ['SIZE'], 'command', '把角色大小设为指定百分比'],
    ['size', [], 'reporter', '当前角色的大小百分比'],
    ['change_effect', ['EFFECT', 'VALUE'], 'command', '改变图形特效的数值'],
    ['clear_effects', [], 'command', '清除所有图形特效'],
    // 运动
    ['move', ['STEPS'], 'command', '让角色前进指定步数'],
    ['turn', ['DEGREES'], 'command', '让角色顺时针旋转指定角度'],
    ['turn_left', ['DEGREES'], 'command', '让角色逆时针旋转指定角度'],
    ['goto', ['X', 'Y'], 'command', '把角色移动到指定坐标'],
    ['goto_mouse', [], 'command', '把角色移动到鼠标指针处'],
    ['glide', ['X', 'Y', 'SECS'], 'command', '在指定秒内滑行到坐标'],
    ['point', ['DIRECTION'], 'command', '让角色面向指定方向'],
    ['change_x', ['DX'], 'command', '改变角色的 x 坐标'],
    ['set_x', ['X'], 'command', '设定角色的 x 坐标'],
    ['change_y', ['DY'], 'command', '改变角色的 y 坐标'],
    ['set_y', ['Y'], 'command', '设定角色的 y 坐标'],
    ['xPosition', [], 'reporter', '角色当前的 x 坐标'],
    ['yPosition', [], 'reporter', '角色当前的 y 坐标'],
    ['direction', [], 'reporter', '角色当前面向的方向'],
    ['if_on_edge_bounce', [], 'command', '碰到舞台边缘时反弹'],
    // 控制
    ['forever', [], 'hat', '让其中的代码一直重复执行'],
    ['if', ['CONDITION'], 'hat', '条件成立时执行一次其中的代码'],
    ['if else', ['CONDITION'], 'hat', '条件成立与不成立时分别执行代码'],
    ['repeat', ['TIMES'], 'hat', '把其中的代码重复指定次数'],
    ['while', ['CONDITION'], 'hat', '条件成立时持续重复其中的代码'],
    ['until', ['CONDITION'], 'hat', '一直重复直到条件成立'],
    ['wait', ['SECONDS'], 'command', '等待指定的秒数'],
    ['wait_until', ['CONDITION'], 'command', '等待直到条件成立'],
    ['stop', [], 'command', '停止所有脚本'],
    ['clone', [], 'command', '创建当前角色的克隆体'],
    ['delete_clone', [], 'command', '删除当前克隆体'],
    // 事件
    ['when flag', [], 'hat', '点击绿旗时启动脚本'],
    ['when clicked', [], 'hat', '角色被点击时启动脚本'],
    ['when key', ['KEY'], 'hat', '按下指定按键时启动脚本'],
    ['broadcast', ['MESSAGE'], 'command', '向所有角色广播一条消息'],
    ['broadcast_wait', ['MESSAGE'], 'command', '广播消息并等待接收方执行完毕'],
    // 变量与自定义积木
    ['var', ['NAME', 'VALUE'], 'command', '声明一个变量并赋初值'],
    ['show_variable', ['NAME'], 'command', '在舞台上显示变量'],
    ['hide_variable', ['NAME'], 'command', '隐藏舞台上的变量'],
    ['def', ['NAME', 'ARGS'], 'hat', '定义一个自制积木'],
    // 画笔
    ['pen_down', [], 'command', '落下画笔，移动时留下痕迹'],
    ['pen_up', [], 'command', '抬起画笔'],
    ['pen_clear', [], 'command', '清除舞台上的所有画笔痕迹'],
    ['stamp', [], 'command', '在舞台上盖下角色的印记'],
    // 素材（截图中的 assets 系列）
    ['assets_allnames', [], 'reporter', '返回项目中所有素材的名称'],
    ['assets_get', ['NAME'], 'reporter', '按名称获取一个素材'],
    ['assets_load', ['NAME'], 'command', '加载指定素材'],
    ['assets_unload', ['NAME'], 'command', '卸载指定素材'],
    ['assets_check', ['NAME'], 'reporter', '检查素材是否存在'],
    // 声音
    ['play_sound', ['SOUND'], 'command', '播放指定声音'],
    ['play_sound_until_done', ['SOUND'], 'command', '播放声音并等待播放完毕'],
    ['stop_all_sounds', [], 'command', '停止所有正在播放的声音'],
    ['change_volume', ['CHANGE'], 'command', '按数值改变音量'],
    ['set_volume', ['VOLUME'], 'command', '把音量设为指定值'],
    ['volume', [], 'reporter', '当前的音量百分比']
];

// 把签名表转换为补全项对象；docKey 用于 l10n 描述（见 modal 的 completionDoc* messages）
const getCompletionSignatures = () => COMPLETION_SIGNATURES.map(entry => ({
    label: entry[0],
    params: entry[1],
    type: entry[2],
    desc: entry[3]
}));

export {
    readSb3,
    sourceToSb3,
    applyCodeToTargets,
    checkSource,
    checkSourceDeep,
    getReference,
    getCompletionSignatures
};
export default {
    readSb3,
    sourceToSb3,
    applyCodeToTargets,
    checkSource,
    checkSourceDeep,
    getReference,
    getCompletionSignatures
};
