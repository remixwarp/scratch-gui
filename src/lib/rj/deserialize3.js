/**
 * @fileoverview
 * .rj3 反序列化：嗅探 / 装配 / 构造资源视图。
 *
 * rj3 与 .rj2 的唯一区别是「分片在 zip 里的存放位置」：
 *   - .rj2：manifest.json / tables/*.json / targets/<i>.json /
 *            blocks/<i>.xml / assets/*
 *   - .rj3：RJ-Index/*.json（索引表）/ <角色名>/造型|积木|声音|代码/*
 * 装配出的 projectJSON 与资源裸名与 .rj2 完全一致，因此写入 VM 的链路
 * （loadRJIntoVMProgressive 的流式注入 / 回退）可直接复用。
 */

import JSZip from '@turbowarp/jszip';

import {
    RJ3_MAGIC,
    RJ3_FORMAT_ID,
    RJ3_INDEX_DIR,
    RJ3_COSTUME_DIR,
    RJ3_SOUND_DIR,
    RJ3_CODE_DIR,
    RJ3_BLOCKS_DIR,
    RJ3_BLOCK_XML,
    rj3ManifestFile,
    rj3TableFile,
    RJ_LOAD_STAGES
} from './constants.js';
import {readJSON, readText} from './rj-shared.js';
import {xmlToSb3Blocks} from './xml2blocks.js';

const INDEX_PREFIX = `${RJ3_INDEX_DIR}/`;

/**
 * 判断一个 zip 是否 .rj3（读 RJ-Index/manifest.json 的 format/magic）。
 * @param {JSZip} zip
 * @returns {Promise<boolean>}
 */
export const isRJ3Zip = async zip => {
    try {
        const entry = zip.file(rj3ManifestFile());
        if (!entry) return false;
        const manifest = JSON.parse(await entry.async('string'));
        return Boolean(manifest && (
            manifest.format === RJ3_FORMAT_ID || manifest.magic === RJ3_MAGIC
        ));
    } catch (e) {
        return false;
    }
};

/**
 * 判断是否 .rj3 内容（ArrayBuffer / Uint8Array / Blob）。
 * @param {*} input
 * @returns {Promise<boolean>}
 */
export const isRJ3Content = async input => {
    try {
        const zip = await JSZip.loadAsync(input);
        return await isRJ3Zip(zip);
    } catch (e) {
        return false;
    }
};

/**
 * 从 rj3 的 manifest.directories 里解析角色目录列表（兼容旧版无该字段时按角色表推断）。
 * @param {object} manifest
 * @param {object} targetTable
 * @returns {Array<{index,name,isStage,dir}>}
 */
const resolveDirectories = (manifest, targetTable) => {
    if (Array.isArray(manifest.directories) && manifest.directories.length) {
        return manifest.directories.map((d, i) => ({
            index: typeof d.index === 'number' ? d.index : i,
            name: d.name || `target${i}`,
            isStage: !!d.isStage,
            dir: d.dir
        }));
    }
    const items = (targetTable && targetTable.items) || [];
    return items.map((it, i) => ({
        index: typeof it.index === 'number' ? it.index : i,
        name: it.name || `target${i}`,
        isStage: !!it.isStage,
        dir: it.dir || (manifest.directoryMap && manifest.directoryMap[i])
    })).filter(d => d.dir);
};

/**
 * 构造「长得像 JSZip」的资源视图：按资源裸文件名索引 rj3 中所有
 * 造型/ 与 声音/ 下的文件（scratch-vm 按 md5ext 裸名索取资源）。
 * 同时保留完整路径索引，正则查询也能命中。
 * @param {JSZip} zip
 * @returns {{file: Function, all: Array, byName: Map}}
 */
export const buildRJ3AssetIndex = zip => {
    const byName = new Map();
    const all = [];
    const assetDirs = new Set([RJ3_COSTUME_DIR, RJ3_SOUND_DIR, RJ3_CODE_DIR]);
    const names = Object.keys(zip.files);
    for (let i = 0; i < names.length; i++) {
        const fullName = names[i];
        const entry = zip.files[fullName];
        if (entry.dir || fullName.indexOf(INDEX_PREFIX) === 0) continue;
        const parts = fullName.split('/');
        // 形状：<角色>/<造型|声音|代码>/<文件>
        if (parts.length < 3 || !assetDirs.has(parts[1])) continue;
        const bare = parts.slice(2).join('/');
        if (!byName.has(bare)) byName.set(bare, entry);
        if (!byName.has(fullName)) byName.set(fullName, entry);
        all.push({name: fullName, bare, entry});
    }
    return {byName, all};
};

/**
 * 构造 rj3 的 zipView（JSZip 兼容视图），交给 scratch-vm 按需解压资源。
 * @param {object} index buildRJ3AssetIndex 的结果
 */
export const createRJ3AssetZipView = index => ({
    file (nameOrRegex) {
        if (typeof nameOrRegex === 'string') {
            return index.byName.get(nameOrRegex) || null;
        }
        if (nameOrRegex instanceof RegExp) {
            const matches = [];
            for (let i = 0; i < index.all.length; i++) {
                if (nameOrRegex.test(index.all[i].name) || nameOrRegex.test(index.all[i].bare)) {
                    matches.push(index.all[i].entry);
                }
            }
            return matches;
        }
        return null;
    }
});

/**
 * 把 .rj3 zip 装配成与 .rj2 一致的 {projectJSON, assetNames, manifest, tables, title}。
 * @param {JSZip} zip
 * @param {object} [options] {onProgress}
 * @returns {Promise<object>}
 */
export const assembleRJ3FromZip = async (zip, options = {}) => {
    const {onProgress} = options;
    const report = (stage, payload) => {
        if (typeof onProgress === 'function') onProgress(Object.assign({stage}, payload));
    };

    const manifest = await readJSON(zip, rj3ManifestFile(), false);
    if (!manifest || (manifest.format !== RJ3_FORMAT_ID && manifest.magic !== RJ3_MAGIC)) {
        throw new Error('这不是一个有效的 .rj3 作品文件');
    }
    report(RJ_LOAD_STAGES.MANIFEST, {manifest});

    // 索引表（与 rj2 同顺序：targets → costumes → sounds/variables）
    const [targetTable, costumeTable, soundTable, variableTable, monitorTable, backdropTable, listTable] =
        await Promise.all([
            readJSON(zip, rj3TableFile('targets'), true),
            readJSON(zip, rj3TableFile('costumes'), true),
            readJSON(zip, rj3TableFile('sounds'), true),
            readJSON(zip, rj3TableFile('variables'), true),
            readJSON(zip, rj3TableFile('monitors'), true),
            readJSON(zip, rj3TableFile('backdrops'), true),
            readJSON(zip, rj3TableFile('lists'), true)
        ]);

    const targetCount = (targetTable && typeof targetTable.count === 'number') ?
        targetTable.count : (manifest.targetCount || 0);
    report(RJ_LOAD_STAGES.TARGETS, {
        targetCount,
        targetTable,
        names: (targetTable && targetTable.items || []).map(it => it.name)
    });
    report(RJ_LOAD_STAGES.COSTUMES, {
        costumeCount: costumeTable ? costumeTable.count : 0,
        backdropCount: backdropTable ? backdropTable.count : (costumeTable ? costumeTable.backdropCount : 0),
        costumeTable
    });
    report(RJ_LOAD_STAGES.SOUNDS_AND_VARIABLES, {
        soundCount: soundTable ? soundTable.count : 0,
        variableCount: variableTable ? variableTable.variableCount : 0,
        listCount: listTable ? listTable.count : (variableTable ? variableTable.listCount : 0),
        soundTable,
        variableTable
    });

    const dirs = resolveDirectories(manifest, targetTable);
    const targets = [];
    for (let i = 0; i < targetCount; i++) {
        const dirInfo = dirs[i];
        const dir = dirInfo && dirInfo.dir;
        let target = null;
        if (dir) {
            const targetFile = `${dir}/${'target'}.json`;
            // rj3 的角色元数据写在索引表 targets.json 的条目里（若存在），
            // 否则从目录里的 blocks.xml 仅能还原积木；这里优先用 targetTable 条目。
            const entry = (targetTable && targetTable.items) ?
                targetTable.items.find(it => (it.index === i) || (it.name === (dirInfo && dirInfo.name))) : null;
            if (entry && entry.target) target = {...entry.target};
            else if (entry) target = {...entry};
            // 兜底：有些导出会在角色目录写 target.json
            const inline = await readJSON(zip, targetFile, true).catch(() => null);
            if (inline && inline.target) target = {...inline.target};
        }
        if (!target) {
            target = {isStage: (dirInfo ? dirInfo.isStage : i === 0), name: (dirInfo ? dirInfo.name : `target${i}`)};
        }

        // 积木 XML：从 <角色>/积木/blocks.xml 读取并还原
        let blocks = {};
        if (dir) {
            const xml = await readText(zip, `${dir}/${RJ3_BLOCKS_DIR}/${RJ3_BLOCK_XML}`);
            try {
                blocks = xml ? xmlToSb3Blocks(xml) : {};
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error(`[rj3] 角色 ${i}(${dir}) 的积木 XML 还原失败：`, e);
            }
        }
        target.blocks = blocks;
        if (!target.comments) target.comments = {};
        targets.push(target);
        report(RJ_LOAD_STAGES.WRITING_TO_EDITOR, {done: i + 1, total: targetCount, percent: 50 + Math.round(((i + 1) / Math.max(1, targetCount)) * 40)});
    }
    report(RJ_LOAD_STAGES.BLOCKS, {loadedBlockFiles: targets.length, blockCount: manifest.blockCount || 0});

    const monitors = (monitorTable && monitorTable.items) || manifest.monitors || [];
    const projectJSON = Object.assign({}, manifest.project || {}, {targets, monitors});
    if (!projectJSON.projectVersion) projectJSON.projectVersion = 3;

    const assetIndex = buildRJ3AssetIndex(zip);
    const assetNames = assetIndex.all.map(item => item.bare);

    report(RJ_LOAD_STAGES.FINISHED, {targetCount, projectJSON});
    return {
        projectJSON,
        assetNames,
        manifest,
        tables: {
            targets: targetTable,
            costumes: costumeTable,
            sounds: soundTable,
            variables: variableTable,
            monitors: monitorTable,
            backdrops: backdropTable,
            lists: listTable
        },
        zipView: createRJ3AssetZipView(assetIndex),
        assetIndex,
        title: manifest.title || null
    };
};

/**
 * 读取 .rj3 并返回 {projectJSON, zipView, getArrayBuffer, ...}。
 * @param {ArrayBuffer|Uint8Array|Blob} input
 * @param {object} [options]
 */
export const loadRJ3Project = async (input, options = {}) => {
    const zip = await JSZip.loadAsync(input);
    const assembled = await assembleRJ3FromZip(zip, options);
    let cachedArrayBuffer = null;
    const getArrayBuffer = async () => {
        if (cachedArrayBuffer) return cachedArrayBuffer;
        const sb3Zip = new JSZip();
        sb3Zip.file('project.json', JSON.stringify(assembled.projectJSON));
        for (let i = 0; i < assembled.assetIndex.all.length; i++) {
            const item = assembled.assetIndex.all[i];
            const data = await item.entry.async('uint8array');
            if (data) sb3Zip.file(item.bare, data);
        }
        cachedArrayBuffer = await sb3Zip.generateAsync({
            type: 'arraybuffer',
            mimeType: 'application/x.scratch.sb3',
            compression: 'DEFLATE'
        });
        return cachedArrayBuffer;
    };
    return {
        projectJSON: assembled.projectJSON,
        zipView: assembled.zipView,
        getArrayBuffer,
        manifest: assembled.manifest,
        tables: assembled.tables,
        title: assembled.title
    };
};
