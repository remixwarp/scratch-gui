/**
 * @fileoverview
 * .rj3 作品序列化 —— 更便于人工 / AI 阅读的「按角色名分文件夹」分片结构。
 *
 * 目录布局（解压后）：
 *   RJ-Index/
 *     manifest.json            总清单（magic/format/各表路径/角色目录映射）
 *     targets.json             角色表
 *     backdrops.json           背景表
 *     costumes.json            造型名称表
 *     sounds.json              声音名称表
 *     variables.json           变量表
 *     lists.json               列表表
 *     monitors.json            监视器表（兼容 .rj/.rj2）
 *   <角色名>/                   舞台固定为「背景」目录
 *     造型/                    造型（舞台为背景）资源文件
 *     积木/blocks.xml          该角色积木 XML（同 .rj2，Blocks#toXML）
 *     声音/                    声音资源文件
 *     代码/meta.json           超级重构预留（当前为空占位，扩展名信息）
 *
 * 表数据完全复用 .rj 的 splitProjectJSON（与 sb3 数据模型无损），积木 XML
 * 复用 scratch-vm 的 Blocks#toXML，因此加载时可还原出与 .rj2 一致的 projectJSON。
 */

import JSZip from '@turbowarp/jszip';

import {
    RJ3_MAGIC,
    RJ3_FORMAT_ID,
    RJ_FORMAT_VERSION,
    RJ_SB3_VERSION,
    RJ3_INDEX_DIR,
    RJ3_COSTUME_DIR,
    RJ3_BLOCKS_DIR,
    RJ3_SOUND_DIR,
    RJ3_CODE_DIR,
    RJ3_BLOCK_XML,
    RJ3_CODE_META,
    rj3TargetDir
} from './constants.js';
import {splitProjectJSON} from './serialize.js';

const APP_NAME = 'TurboWarp';

const decodeText = data => {
    if (typeof data === 'string') return data;
    if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
        return new TextDecoder().decode(data);
    }
    return JSON.stringify(data);
};

/** 资源裸文件名（sb3 中即 md5ext） */
const costumeFileName = costume => {
    if (costume.md5ext) return costume.md5ext;
    return `${costume.assetId}.${(costume.dataFormat || 'png').toLowerCase()}`;
};
const soundFileName = sound => {
    if (sound.md5ext) return sound.md5ext;
    return `${sound.assetId}.${(sound.dataFormat || 'wav').toLowerCase()}`;
};

/**
 * 把某个角色的积木（vm 运行时 Blocks）序列化成 XML 字符串（同 .rj2）。
 */
const targetBlocksToXML = (target, runtimeTarget) => {
    let xml = '';
    try {
        const blocks = runtimeTarget && runtimeTarget.blocks;
        if (blocks && typeof blocks.toXML === 'function') {
            const comments = (runtimeTarget.comments) || (target && target.comments) || {};
            xml = blocks.toXML(comments) || '';
        }
    } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('[rj3] 角色积木转 XML 失败，回退为空 XML：', target && target.name, e);
        xml = '';
    }
    if (!/^\s*<xml[\s>]/i.test(xml)) {
        xml = `<xml xmlns="http://www.w3.org/1999/xhtml">${xml}</xml>`;
    }
    return xml;
};

/**
 * 把 sb3 project.json + 资源 + 每角色积木 XML 打包成 .rj3 zip。
 * @param {object} projectJSON 标准 sb3 project.json
 * @param {object} assets 资源表 {裸文件名: Uint8Array}
 * @param {string[]} blockXmls 每个角色的积木 XML（顺序与 targets 一致）
 * @param {string} title 作品标题
 * @returns {JSZip}
 */
export const buildRJ3Zip = (projectJSON, assets, blockXmls, title) => {
    const parts = splitProjectJSON(projectJSON);
    const targets = projectJSON.targets || [];
    const zip = new JSZip();

    // ---- 1) 索引表（RJ-Index/）----
    const indexDir = zip.folder(RJ3_INDEX_DIR);
    // 背景表：舞台的造型即背景
    const stage = targets.find(t => t.isStage) || null;
    const backdrops = {
        count: stage ? (stage.costumes || []).length : 0,
        items: (stage ? stage.costumes || [] : []).map((c, i) => ({
            index: i,
            name: c.name,
            assetId: c.assetId,
            md5ext: costumeFileName(c),
            dataFormat: c.dataFormat,
            bitmapResolution: c.bitmapResolution,
            rotationCenterX: c.rotationCenterX,
            rotationCenterY: c.rotationCenterY
        }))
    };
    // 列表表：单独抽出（变量表里也含 list，但按用户要求单列一份）
    const lists = {count: 0, items: []};
    targets.forEach(t => {
        const ls = t.lists || {};
        Object.keys(ls).forEach(id => {
            const v = ls[id];
            const values = Array.isArray(v) && Array.isArray(v[1]) ? v[1] : [];
            lists.items.push({
                id,
                name: Array.isArray(v) ? v[0] : v,
                targetName: t.name,
                values,
                length: values.length
            });
        });
    });
    lists.count = lists.items.length;

    // manifest：保留 rj 兼容字段，额外记录 rj3 的目录映射
    const manifest = Object.assign({}, parts.manifest, {
        magic: RJ3_MAGIC,
        format: RJ3_FORMAT_ID,
        formatVersion: RJ_FORMAT_VERSION,
        sb3Version: RJ_SB3_VERSION,
        app: APP_NAME,
        createdAt: new Date().toISOString(),
        targetCount: targets.length,
        backdropCount: backdrops.count,
        listCount: lists.count
    });
    if (title) manifest.title = title;
    manifest.project = manifest.project || {};

    // 每个角色目录名映射（便于加载器 / AI 快速定位）
    manifest.directories = targets.map((t, i) => ({
        index: i,
        name: t.name,
        isStage: !!t.isStage,
        dir: rj3TargetDir(t.name, !!t.isStage),
        costumeDir: RJ3_COSTUME_DIR,
        blocksFile: `${RJ3_BLOCKS_DIR}/${RJ3_BLOCK_XML}`,
        soundDir: RJ3_SOUND_DIR,
        codeDir: RJ3_CODE_DIR
    }));

    // 角色表条目携带「完整 target（除 blocks/comments）」——rj3 角色目录里
    // 没有 target.json，角色的造型/声音/变量/位置等元数据全靠这张表带出，
    // 这样加载时建出的空壳角色与 .rj2 完全一致（无损）。
    const baseTargetTable = parts.tables['tables/targets.json'];
    const targetTable = Object.assign({}, baseTargetTable, {
        items: baseTargetTable.items.map((it, i) => {
            const t = targets[i] || {};
            const full = Object.assign({}, t);
            delete full.blocks;
            delete full.comments;
            return Object.assign({}, it, {target: full});
        })
    });

    indexDir.file('manifest.json', JSON.stringify(manifest));
    indexDir.file('targets.json', JSON.stringify(targetTable));
    indexDir.file('backdrops.json', JSON.stringify(backdrops));
    indexDir.file('costumes.json', JSON.stringify(parts.tables['tables/costumes.json']));
    indexDir.file('sounds.json', JSON.stringify(parts.tables['tables/sounds.json']));
    indexDir.file('variables.json', JSON.stringify(parts.tables['tables/variables.json']));
    indexDir.file('lists.json', JSON.stringify(lists));
    indexDir.file('monitors.json', JSON.stringify(parts.tables['tables/monitors.json']));

    // ---- 2) 每个角色目录 ----
    targets.forEach((target, index) => {
        const dir = rj3TargetDir(target.name, !!target.isStage);
        const root = zip.folder(dir);
        const costumes = root.folder(RJ3_COSTUME_DIR);
        const sounds = root.folder(RJ3_SOUND_DIR);
        const blocksDir = root.folder(RJ3_BLOCKS_DIR);
        const codeDir = root.folder(RJ3_CODE_DIR);

        // 造型 / 背景资源
        (target.costumes || []).forEach(c => {
            const name = costumeFileName(c);
            if (assets[name] !== undefined) costumes.file(name, assets[name]);
        });
        // 声音资源
        (target.sounds || []).forEach(s => {
            const name = soundFileName(s);
            if (assets[name] !== undefined) sounds.file(name, assets[name]);
        });
        // 积木 XML
        blocksDir.file(RJ3_BLOCK_XML, (blockXmls && blockXmls[index]) || '');
        // 代码占位（超级重构预留）：记录扩展名与角色信息，便于 AI 阅读
        codeDir.file(RJ3_CODE_META, JSON.stringify({
            ext: 'sb3',
            targetIndex: index,
            name: target.name,
            isStage: !!target.isStage,
            note: '超级重构预留目录；可在该目录添加代码文件'
        }, null, 2));
    });

    return zip;
};

/**
 * 把任意 sb3 字节流（例如首次打开/新建的默认空作品）直接转换为 .rj3 分片包。
 * 用于「文件 → 新建 → 新建 .rj3」：让空作品一开始就是 rj3 结构，
 * 超级重构与 rw 工作树从第一步起就按 rj3 分片读写，而不是 sb3 视图。
 * @param {ArrayBuffer|Uint8Array} sb3Buffer sb3 项目字节
 * @param {string} title 作品标题
 * @returns {Promise<Uint8Array>} .rj3 字节内容
 */
export const buildRJ3ZipFromSB3Buffer = async (sb3Buffer, title) => {
    // 新建默认作品来自 storage.load(..., DataFormat.JSON)，它是纯 project.json，
    // 不是 zip 容器；两种输入都要能构建出真正的 .rj3 分片结构。
    if (typeof Blob !== 'undefined' && sb3Buffer instanceof Blob) {
        sb3Buffer = await sb3Buffer.arrayBuffer();
    }
    const head = sb3Buffer && typeof sb3Buffer.slice === 'function' ?
        new Uint8Array(sb3Buffer.slice(0, 4)) : null;
    const isZip = head && head[0] === 0x50 && head[1] === 0x4b &&
        (head[2] === 0x03 || head[2] === 0x05 || head[2] === 0x07) &&
        (head[3] === 0x04 || head[3] === 0x06 || head[3] === 0x08);
    let projectJSON;
    const assets = {};
    if (isZip) {
        const zip = await JSZip.loadAsync(sb3Buffer);
        const projectEntry = zip.file('project.json');
        if (!projectEntry) throw new Error('buildRJ3ZipFromSB3Buffer: sb3 中缺少 project.json');
        projectJSON = JSON.parse(await projectEntry.async('string'));
        for (const name of Object.keys(zip.files)) {
            if (zip.files[name].dir || name === 'project.json') continue;
            assets[name] = await zip.files[name].async('uint8array');
        }
    } else {
        let text;
        if (typeof sb3Buffer === 'string') text = sb3Buffer;
        else if (sb3Buffer instanceof Uint8Array || sb3Buffer instanceof ArrayBuffer) {
            text = new TextDecoder().decode(sb3Buffer);
        } else {
            text = decodeText(sb3Buffer);
        }
        projectJSON = JSON.parse(text);
    }
    if (!projectJSON || !Array.isArray(projectJSON.targets)) {
        throw new Error('buildRJ3ZipFromSB3Buffer: 无效的 project.json');
    }
    const blockXmls = (projectJSON.targets || []).map(() =>
        '<xml xmlns="http://www.w3.org/1999/xhtml"></xml>');
    const rj3Zip = buildRJ3Zip(projectJSON, assets, blockXmls, title);
    return rj3Zip.generateAsync({
        type: 'uint8array',
        mimeType: 'application/octet-stream',
        compression: 'DEFLATE',
        compressionOptions: {level: 6}
    });
};

/**
 * 保存当前作品为 .rj3 字节内容。
 * @param {object} vm scratch-vm 实例
 * @param {string} title 作品标题
 * @returns {Promise<Uint8Array>}
 */
export const saveProjectAsRJ3 = async (vm, title) => {
    if (!vm) throw new Error('saveProjectAsRJ3: 缺少 VM 实例');

    let files;
    if (typeof vm.saveProjectSb3DontZip === 'function') {
        files = vm.saveProjectSb3DontZip();
    } else {
        const buffer = await vm.saveProjectSb3('arraybuffer');
        const zip = await JSZip.loadAsync(buffer);
        files = {};
        for (const name of Object.keys(zip.files)) {
            if (zip.files[name].dir) continue;
            files[name] = await zip.files[name].async('uint8array');
        }
    }

    const projectJSON = JSON.parse(decodeText(files['project.json']));
    const assets = {};
    for (const name of Object.keys(files)) {
        if (name === 'project.json') continue;
        assets[name] = files[name];
    }
    if (title) {
        projectJSON.meta = projectJSON.meta || {};
        if (!projectJSON.meta.name) projectJSON.meta.name = title;
    }

    const sb3Targets = projectJSON.targets || [];
    const runtimeTargets = (vm.runtime && vm.runtime.targets) ?
        vm.runtime.targets.filter(t => t && t.isOriginal) : [];
    const blockXmls = sb3Targets.map((target, index) =>
        targetBlocksToXML(target, runtimeTargets[index]));

    const zip = buildRJ3Zip(projectJSON, assets, blockXmls, title);
    return zip.generateAsync({
        type: 'uint8array',
        mimeType: 'application/octet-stream',
        compression: 'DEFLATE',
        compressionOptions: {level: 6}
    });
};
