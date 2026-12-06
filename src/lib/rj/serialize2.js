/**
 * @fileoverview
 * .rj2 作品序列化：容器结构与 .rj 一致（zip + manifest + tables + targets + assets），
 * 唯一区别是积木分片从 JSON 改为 **XML**（blocks/<i>.xml）。
 *
 * XML 由 scratch-vm 的 Blocks#toXML(comments) 生成：每个顶层积木链带 x/y 位置，
 * mutation / inputs / fields / next 齐全，因此"像 sb3 一样记录每个积木与积木链的位置"。
 * 这样文件里的积木是纯 XML，便于人工与 AI 直接阅读；加载时再还原成 vm 的 blocks。
 */

import JSZip from '@turbowarp/jszip';

import {
    RJ_MAGIC,
    RJ2_MAGIC,
    RJ2_FORMAT_ID,
    RJ_FORMAT_VERSION,
    RJ_SB3_VERSION,
    MANIFEST_FILE,
    blockXmlFile,
    assetFile
} from './constants.js';
import {splitProjectJSON} from './serialize.js';

const decodeText = data => {
    if (typeof data === 'string') return data;
    if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
        return new TextDecoder().decode(data);
    }
    return JSON.stringify(data);
};

/**
 * 把某个角色的积木（vm 运行时 Blocks）序列化成 XML 字符串。
 * @param {object} target sb3 target（仅用于兜底）
 * @param {object} runtimeTarget vm.runtime 中的原始 target（含 blocks / comments）
 * @returns {string} <xml>…</xml> 字符串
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
        console.warn('[rj2] 角色积木转 XML 失败，回退为空 XML：', target && target.name, e);
        xml = '';
    }
    if (!/^\s*<xml[\s>]/i.test(xml)) {
        xml = `<xml xmlns="http://www.w3.org/1999/xhtml">${xml}</xml>`;
    }
    return xml;
};

/**
 * 把拆分结果写进 zip，得到 .rj2 容器（积木为 XML 分片）。
 * @param {object} parts splitProjectJSON 的结果
 * @param {object} assets 资源表 {文件名: Uint8Array}
 * @param {string} title 作品标题
 * @param {string[]} blockXmls 每个角色的积木 XML 字符串（顺序与 targets 一致）
 * @returns {JSZip} zip 对象
 */
export const buildRJ2Zip = (parts, assets, title, blockXmls) => {
    const zip = new JSZip();
    const manifest = {...parts.manifest};
    manifest.magic = RJ2_MAGIC;
    manifest.format = RJ2_FORMAT_ID;
    manifest.formatVersion = RJ_FORMAT_VERSION;
    // rj2 以 XML 分片作为积木来源，不再带 .rj 的 prebuilt 缓存与 JSON blocks 分片
    if (manifest.files) {
        manifest.files = {...manifest.files};
        delete manifest.files.prebuilt;
        manifest.files.blocksXml = (blockXmls || []).map((_, i) => blockXmlFile(i));
        // 保留 blocks 字段为空数组，表示不再使用 JSON 积木分片
        manifest.files.blocks = [];
    }
    if (title) manifest.title = title;

    const assetNames = Object.keys(assets).map(name => assetFile(name));
    manifest.files = {...manifest.files, assets: assetNames};

    zip.file(MANIFEST_FILE, JSON.stringify(manifest));

    for (const path of Object.keys(parts.tables)) {
        zip.file(path, JSON.stringify(parts.tables[path]));
    }
    for (const file of parts.targetFiles) {
        zip.file(file.path, JSON.stringify(file.content));
    }
    // 积木：XML 分片（替代 .rj 的 JSON 分片）
    for (let i = 0; i < (blockXmls || []).length; i++) {
        zip.file(blockXmlFile(i), blockXmls[i]);
    }
    for (const name of Object.keys(assets)) {
        zip.file(assetFile(name), assets[name]);
    }

    return zip;
};

/**
 * 保存当前作品为 .rj2 字节内容。
 * @param {object} vm scratch-vm 实例
 * @param {string} title 作品标题
 * @returns {Promise<Uint8Array>} .rj2 文件内容
 */
export const saveProjectAsRJ2 = async (vm, title) => {
    if (!vm) {
        throw new Error('saveProjectAsRJ2: 缺少 VM 实例');
    }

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

    const parts = splitProjectJSON(projectJSON);
    const sb3Targets = projectJSON.targets || [];
    const runtimeTargets = (vm.runtime && vm.runtime.targets) ?
        vm.runtime.targets.filter(t => t && t.isOriginal) : [];

    const blockXmls = sb3Targets.map((target, index) =>
        targetBlocksToXML(target, runtimeTargets[index]));

    const zip = buildRJ2Zip(parts, assets, title, blockXmls);
    return zip.generateAsync({
        type: 'uint8array',
        mimeType: 'application/octet-stream',
        compression: 'DEFLATE',
        compressionOptions: {level: 6}
    });
};
