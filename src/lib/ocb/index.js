/**
 * @fileoverview
 * .ocb 作品包对外 API（供 scratch-gui 四处入口使用）。
 *
 *   saveProjectAsOCB(vm, title)      当前作品 → .ocb 字节
 *   loadOCBIntoVM(vm, buffer, opts)  .ocb → 标准 sb3 → vm.loadProject（可渐进上报进度）
 *   ocbToSb3Buffer(buffer)           .ocb → sb3 zip 字节（供 ?project_url= / 单页面）
 *   isOCBContent(buffer)             嗅探
 *   ocbProjectFromBuffer(buffer)     .ocb → 工程描述（供 UI 显示标题等）
 */

import JSZip from '@turbowarp/jszip';
import {packOcb, unpackOcb, isOCBContent} from './ocb-zip.js';
import {buildOCBBundle, buildSb3FromBundle, sb3PartsFromSb3Files} from './ocb-format.js';
import {PROJECT_FILE} from './ocb-constants.js';

const PROGRESS = {
    UNPACK: 8, BUILD: 22, PACK_SB3: 90, DONE: 96
};

/**
 * 从 vm 取出标准 sb3 的 {project.json, assets}（不落 zip）。
 */
const getSb3Parts = async vm => {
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
    return sb3PartsFromSb3Files(files);
};

/**
 * 把 {projectJSON, assets} 打成标准 sb3 zip（Uint8Array）。
 */
export const packSb3 = async (projectJSON, assets) => {
    const zip = new JSZip();
    zip.file(PROJECT_FILE, JSON.stringify(projectJSON));
    for (const name of Object.keys(assets || {})) {
        zip.file(name, assets[name]);
    }
    return zip.generateAsync({
        type: 'uint8array',
        mimeType: 'application/octet-stream',
        compression: 'DEFLATE',
        compressionOptions: {level: 6}
    });
};

/**
 * 保存当前作品为 .ocb 字节。
 * @param {object} vm
 * @param {string} title
 * @returns {Promise<{content: Uint8Array, warnings: string[]}>}
 */
export const saveProjectAsOCB = async (vm, title) => {
    if (!vm) throw new Error('saveProjectAsOCB: 缺少 VM 实例');
    const {projectJSON, assets} = await getSb3Parts(vm);
    if (title) {
        projectJSON.meta = projectJSON.meta || {};
        if (!projectJSON.meta.name) projectJSON.meta.name = title;
    }
    const {entries, warnings} = buildOCBBundle(projectJSON, assets, title);
    const content = await packOcb(entries);
    return {content, warnings};
};

/**
 * .ocb → sb3 {projectJSON, assets}。
 */
export const ocbToSb3Parts = async buffer => {
    const {files} = await unpackOcb(buffer);
    return buildSb3FromBundle(files);
};

/**
 * .ocb → 标准 sb3 zip 字节（供 ?project_url= / 单页面兼容性转换）。
 */
export const ocbToSb3Buffer = async buffer => {
    const {projectJSON, assets} = await ocbToSb3Parts(buffer);
    return packSb3(projectJSON, assets);
};

/**
 * 读 .ocb 的 project.json（工程描述：角色名单 / 设置 / 标题）。
 */
export const ocbProjectFromBuffer = async buffer => {
    const {projectRaw} = await unpackOcb(buffer);
    return JSON.parse(projectRaw);
};

/**
 * 直接把 .ocb 装进 VM（转成标准 sb3 后走 vm.loadProject）。
 * @param {object} vm
 * @param {ArrayBuffer|Uint8Array} buffer
 * @param {{onProgress?: Function}} opts
 * @returns {Promise<void>}
 */
export const loadOCBIntoVM = async (vm, buffer, opts) => {
    const onProgress = (opts && opts.onProgress) || (() => {});
    if (!vm) throw new Error('loadOCBIntoVM: 缺少 VM 实例');
    onProgress({stage: 'unpack', percent: PROGRESS.UNPACK});
    const {projectJSON, assets} = await ocbToSb3Parts(buffer);
    onProgress({stage: 'build', percent: PROGRESS.BUILD});
    const sb3 = await packSb3(projectJSON, assets);
    onProgress({stage: 'pack', percent: PROGRESS.PACK_SB3});
    await vm.loadProject(sb3);
    onProgress({stage: 'done', percent: PROGRESS.DONE});
};

export {packOcb, unpackOcb, isOCBContent} from './ocb-zip.js';
export {buildOCBBundle, buildSb3FromBundle} from './ocb-format.js';
export {
    OCB_EXTENSION, OCB_FORMAT_ID, OCB_MAGIC, OCB_FORMAT_VERSION,
    isOCBFilename, getProjectTitleFromOCBFilename
} from './ocb-constants.js';
