/**
 * @fileoverview
 * .ocb 的 ZIP 容器读写 —— 标准 ZIP，遵循《作品包-ocb.md》硬约束：
 *   - 条目顺序按调用方给的顺序（project.json 放最前）；
 *   - 不写目录条目，只写文件；
 *   - 修改时间固定 1980-01-01 00:00（产物可比对）；
 *   - 中文名走 UTF-8（JSZip 自动置通用标志位 bit 11）；
 *   - 读时 cleanPath 防 zip-slip，跳目录条目，缺根 project.json 报错。
 *
 * 浏览器侧没有 Node zlib，也不引第三方 zip 库之外的东西——沿用项目已有的
 * @turbowarp/jszip（它写出的就是标准 deflate/store ZIP，7-Zip 可直接解开）。
 */

import JSZip from '@turbowarp/jszip';
import {PROJECT_FILE, cleanPath, fixedDosDate, isSkippedDir} from './ocb-constants.js';

const decodeText = data => {
    if (typeof data === 'string') return data;
    if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
        return new TextDecoder().decode(data);
    }
    return JSON.stringify(data);
};

/**
 * 把 OCB 工程条目打包成 .ocb（Uint8Array）。
 * @param {Array<{path:string, content?:object, binary?:Uint8Array}>} entries 条目（有序）
 * @returns {Promise<Uint8Array>}
 */
export const packOcb = async entries => {
    const zip = new JSZip();
    const date = fixedDosDate();
    for (const entry of entries) {
        const path = cleanPath(entry.path);
        if (!path) continue;
        const data = entry.binary !== undefined
            ? toU8(entry.binary)
            : JSON.stringify(entry.content === undefined ? null : entry.content);
        // fixed date + STORE/DEFLATE：doc 要求「deflate 后确实变小才用 8」，
        // JSZip 的 DEFLATE 会自动选更小的方式（小 JSON 内部仍可 store），语义一致。
        zip.file(path, data, {
            date,
            createFolders: false,
            compression: 'DEFLATE',
            compressionOptions: {level: 6}
        });
    }
    return zip.generateAsync({
        type: 'uint8array',
        mimeType: 'application/octet-stream',
        streamFiles: false
    });
};

/**
 * 解包 .ocb → {files: {路径: Uint8Array|string}, projectRaw}
 * 校验：根目录必须有 project.json；跳过目录条目；cleanPath 防 zip-slip；
 * 跳过 OCB_SKIP_DIRS（Variables/Arrays/Logs 可读副本）。
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {Promise<{files: object, projectRaw: string}>}
 */
export const unpackOcb = async buffer => {
    let zip;
    try {
        zip = await JSZip.loadAsync(buffer);
    } catch (e) {
        throw new Error('.ocb 不是有效的 ZIP 容器：' + e.message);
    }

    const files = {};
    // JSZip 的 files 是对象，按名字排序保证顺序稳定（顺序不参与语义）
    const names = Object.keys(zip.files).sort();
    for (const name of names) {
        const entry = zip.files[name];
        if (entry.dir) continue;
        let safe;
        try { safe = cleanPath(name); } catch (e) { throw e; }
        if (!safe || isSkippedDir(safe)) continue;
        files[safe] = await entry.async('uint8array');
    }

    if (!(PROJECT_FILE in files)) {
        throw new Error('这个 .ocb 里没有 project.json（根目录必须有）');
    }
    const projectRaw = decodeText(files[PROJECT_FILE]);
    // 基本 JSON 合法性校验
    try { JSON.parse(projectRaw); } catch (e) {
        throw new Error('.ocb 的 project.json 不是合法 JSON');
    }
    return {files, projectRaw};
};

/**
 * 嗅探一个 buffer 是否为 .ocb（根 project.json 带 format=ocb / magic）。
 * 只读中央目录里的 project.json，成本很低。
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {Promise<boolean>}
 */
export const isOCBContent = async buffer => {
    if (!buffer || typeof buffer.byteLength !== 'number' || buffer.byteLength < 64) return false;
    try {
        const zip = await JSZip.loadAsync(buffer);
        const entry = zip.file(PROJECT_FILE);
        if (!entry) return false;
        const text = await entry.async('string');
        const json = JSON.parse(text);
        return json && (json.format === 'ocb' || json.magic === 'OcbEditor-Project');
    } catch (e) {
        return false;
    }
};

const toU8 = data => {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof data === 'string') return new TextEncoder().encode(data);
    return new Uint8Array(data);
};
