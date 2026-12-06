/**
 * @fileoverview
 * .rj2 反序列化：判定 / 装配 / 装入 VM。
 * 与 .rj 的区别仅在于积木来自 blocks/<i>.xml（需经 xmlToSb3Blocks 还原），
 * 其余资源视图、VM 装载完全复用 .rj 的实现。
 */

import JSZip from '@turbowarp/jszip';

import {
    RJ_MAGIC,
    RJ2_MAGIC,
    RJ2_FORMAT_ID,
    MANIFEST_FILE,
    RJ_LOAD_STAGES
} from './constants.js';
import {readJSON, readAll} from './rj-shared.js';
import {xmlToSb3Blocks} from './xml2blocks.js';
import {createAssetZipView, buildAssetIndex} from './deserialize.js';

const ASSET_PREFIX = 'assets/';

/**
 * 判断是否 .rj2 内容（解析 manifest 看 format）。
 * @param {ArrayBuffer|Uint8Array|Blob} input 文件内容
 * @returns {Promise<boolean>}
 */
export const isRJ2Content = async input => {
    try {
        const zip = await JSZip.loadAsync(input);
        const entry = zip.file(MANIFEST_FILE);
        if (!entry) return false;
        const manifest = JSON.parse(await entry.async('string'));
        return Boolean(manifest && (
            manifest.format === RJ2_FORMAT_ID || manifest.magic === RJ2_MAGIC
        ));
    } catch (e) {
        return false;
    }
};

/**
 * 把 .rj2 zip 装配成标准 sb3 projectJSON（积木从 XML 还原）。
 * 结构参考 .rj 的 assembleFromZip，tables / targets / assets 一致。
 * @param {JSZip} zip 已加载的 .rj2 容器
 * @param {object} [options] {onProgress}
 * @returns {Promise<object>} {projectJSON, assetNames, manifest, tables, title}
 */
export const assembleRJ2FromZip = async (zip, options = {}) => {
    const {onProgress} = options;
    const report = (stage, payload) => {
        if (typeof onProgress === 'function') onProgress(Object.assign({stage}, payload));
    };

    const manifest = await readJSON(zip, MANIFEST_FILE);
    if (!manifest || (manifest.format !== RJ2_FORMAT_ID && manifest.magic !== RJ2_MAGIC)) {
        throw new Error('这不是一个有效的 .rj2 作品文件');
    }
    report(RJ_LOAD_STAGES.MANIFEST, {manifest});

    const targetTable = await readJSON(zip, 'tables/targets.json');
    const targetCount = targetTable && typeof targetTable.count === 'number' ?
        targetTable.count :
        (manifest.targetCount || ((manifest.files && manifest.files.targets) || []).length);
    report(RJ_LOAD_STAGES.TARGETS, {targetCount, targetTable});

    const [costumeTable, soundTable, variableTable, monitorTable] = await Promise.all([
        readJSON(zip, 'tables/costumes.json', true),
        readJSON(zip, 'tables/sounds.json', true),
        readJSON(zip, 'tables/variables.json', true),
        readJSON(zip, 'tables/monitors.json', true)
    ]);
    // 造型 / 背景名称表单独上报，供加载占位框尽早渲染造型 / 背景缩略
    report(RJ_LOAD_STAGES.COSTUMES, {
        costumeCount: costumeTable ? costumeTable.count : 0,
        backdropCount: costumeTable ? costumeTable.backdropCount : 0,
        costumeTable
    });
    report(RJ_LOAD_STAGES.SOUNDS_AND_VARIABLES, {
        soundCount: soundTable ? soundTable.count : 0,
        variableCount: variableTable ? variableTable.variableCount : 0,
        listCount: variableTable ? variableTable.listCount : 0,
        costumeTable, soundTable, variableTable
    });

    const indices = [];
    for (let i = 0; i < targetCount; i++) indices.push(i);

    // 并行读取 target JSON + 积木 XML
    const tasks = [];
    for (let i = 0; i < indices.length; i++) {
        tasks.push({path: `targets/${i}.json`, kind: 'json', ref: {type: 'target', index: i}});
        tasks.push({path: `blocks/${i}.xml`, kind: 'text', ref: {type: 'blocks', index: i}});
    }
    const results = await readAll(zip, tasks, options.concurrency || 16);

    const targetData = new Map();
    const blockData = new Map();
    for (let i = 0; i < results.length; i++) {
        const item = results[i];
        if (!item || !item.value) continue;
        if (item.ref.type === 'target') targetData.set(item.ref.index, item.value);
        else blockData.set(item.ref.index, item.value);
    }
    report(RJ_LOAD_STAGES.BLOCKS, {
        loadedBlockFiles: blockData.size,
        blockCount: manifest.blockCount || 0
    });

    const targets = indices.map(index => {
        const fileValue = targetData.get(index);
        const target = fileValue && fileValue.target ?
            {...fileValue.target} :
            {isStage: index === 0, name: `target${index}`};
        const xml = blockData.get(index);
        let blocks = {};
        try {
            blocks = xml ? xmlToSb3Blocks(xml) : {};
        } catch (e) {
            // eslint-disable-next-line no-console
            console.error(`[rj2] 角色 ${index} 的积木 XML 还原失败：`, e);
            blocks = {};
        }
        target.blocks = blocks;
        if (!target.comments) target.comments = {};
        return target;
    });

    const monitors = (monitorTable && monitorTable.items) || manifest.monitors || [];
    const projectJSON = Object.assign({}, manifest.project || {}, {targets, monitors});
    if (!projectJSON.projectVersion) projectJSON.projectVersion = 3;

    // 资源裸名列表
    const assetNames = [];
    const names = Object.keys(zip.files);
    for (let i = 0; i < names.length; i++) {
        const fullName = names[i];
        const entry = zip.files[fullName];
        if (entry.dir || fullName.indexOf(ASSET_PREFIX) !== 0) continue;
        assetNames.push(fullName.substring(ASSET_PREFIX.length));
    }

    report(RJ_LOAD_STAGES.FINISHED, {targetCount: targets.length, projectJSON});
    return {
        projectJSON,
        assetNames,
        manifest,
        tables: {
            targets: targetTable,
            costumes: costumeTable,
            sounds: soundTable,
            variables: variableTable,
            monitors: monitorTable
        },
        title: manifest.title || null
    };
};

/**
 * 读取 .rj2 并返回 {projectJSON, zipView, getArrayBuffer, ...}（主线程读分片）。
 * @param {ArrayBuffer|Uint8Array|Blob} input 文件内容
 * @param {object} [options]
 */
export const loadRJ2Project = async (input, options = {}) => {
    const zip = await JSZip.loadAsync(input);
    const assembled = await assembleRJ2FromZip(zip, options);
    const assetIndex = buildAssetIndex(zip);
    const zipView = createAssetZipView(assetIndex);

    let cachedArrayBuffer = null;
    const getArrayBuffer = async () => {
        if (cachedArrayBuffer) return cachedArrayBuffer;
        const sb3Zip = new JSZip();
        sb3Zip.file('project.json', JSON.stringify(assembled.projectJSON));
        for (let i = 0; i < assetIndex.all.length; i++) {
            const item = assetIndex.all[i];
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
        zipView,
        getArrayBuffer,
        manifest: assembled.manifest,
        tables: assembled.tables,
        title: assembled.title
    };
};

/**
 * 把 .rj2 作品直接装进 VM。
 * 先走主线程装配 + deserializeProject（XML 还原），失败时回退标准 sb3。
 * @param {object} vm scratch-vm 实例
 * @param {ArrayBuffer|Uint8Array|Blob} input .rj2 文件内容
 * @param {object} [options] {onProgress}
 */
export const loadRJ2IntoVM = async (vm, input, options = {}) => {
    if (!vm) throw new Error('loadRJ2IntoVM: 缺少 VM 实例');
    const result = await loadRJ2Project(input, options);
    if (typeof vm.deserializeProject === 'function') {
        try {
            if (typeof options.onProgress === 'function') {
                options.onProgress({stage: RJ_LOAD_STAGES.WRITING_TO_EDITOR});
            }
            if (typeof vm.runtime.handleProjectLoaded === 'function') {
                // 由 deserializeProject 内部调用，这里不重复
            }
            await vm.deserializeProject(result.projectJSON, result.zipView);
            if (vm.runtime && typeof vm.runtime.handleProjectLoaded === 'function') {
                vm.runtime.handleProjectLoaded();
            }
            return result;
        } catch (e) {
            // eslint-disable-next-line no-console
            console.warn('[rj2] 快速加载失败，回退标准 sb3：', e);
        }
    }
    await vm.loadProject(await result.getArrayBuffer());
    return result;
};
