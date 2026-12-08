/**
 * @fileoverview
 * `.ocb` 作品包 — 容器常量与路径工具。
 *
 * 设计遵循《作品包-ocb.md》：
 *   - .ocb 就是标准 ZIP，7-Zip / 资源管理器能直接解开；
 *   - 根目录必须有 project.json（否则 openProjectFile 直接报错）；
 *   - 包内就是工程文件夹本身：Sprite/Code、Images、Sounds、Models、Extensions、Animations；
 *   - 故意不装 Variables/ Arrays/ Logs/（它们是可读副本 / 调试日志，不是数据源）。
 *
 * 本文件是纯数据，无 DOM / 无 VM 依赖，可被主线程与单页面转换页共用。
 */

/** 文件扩展名 */
export const OCB_EXTENSION = '.ocb';

/** 格式标识（写进 project.json.format） */
export const OCB_FORMAT_ID = 'ocb';
export const OCB_FORMAT_VERSION = 1;

/** 容器魔数，用于快速嗅探 */
export const OCB_MAGIC = 'OcbEditor-Project';

/** 根目录工程描述 */
export const PROJECT_FILE = 'project.json';

/** 工程内目录 */
export const SPRITE_CODE_DIR = 'Sprite/Code';
export const IMAGES_DIR = 'Images';
export const SOUNDS_DIR = 'Sounds';
export const MODELS_DIR = 'Models';
export const EXTENSIONS_DIR = 'Extensions';
export const ANIMATIONS_DIR = 'Animations';

/** 跳过目录（不装进包）：可读副本 / 日志 */
export const OCB_SKIP_DIRS = ['Variables', 'Arrays', 'Logs'];

/** 角色文档路径：<角色id>.json */
export const spriteCodeFile = id => `${SPRITE_CODE_DIR}/${id}.json`;

/** 素材路径 */
export const imageFile = name => `${IMAGES_DIR}/${name}`;
export const soundFile = name => `${SOUNDS_DIR}/${name}`;
export const modelFile = name => `${MODELS_DIR}/${name}`;
export const extensionFile = id => `${EXTENSIONS_DIR}/${id}.ocbex`;
export const animationFile = name => `${ANIMATIONS_DIR}/${name}.ocban`;

/**
 * 路径清洗：统一 \\ → /，去掉开头 /，遇到 .. 直接抛错（zip-slip 防护）。
 * 与 main/ocb-ocb.js 的 cleanPath 语义一致。
 * @param {string} p 原始路径
 * @returns {string} 安全路径
 */
export const cleanPath = p => {
    const normalized = String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalized.split('/');
    if (parts.some(part => part === '..')) {
        throw new Error(`非法作品包路径（含 ..）：${p}`);
    }
    return parts.filter(part => part && part !== '.').join('/');
};

/**
 * 生成 DOS 固定时间戳 1980-01-01 00:00（去掉时间戳，产物可比对）。
 * JSZip 的 date 选项接受 Date 对象；用本地午夜构造，避免时区导致日期偏移。
 * @returns {Date} 固定日期
 */
export const fixedDosDate = () => new Date(1980, 0, 1, 0, 0, 0);

/**
 * 判断文件名是否 .ocb 作品文件
 * @param {string} filename 文件名
 * @returns {boolean}
 */
export const isOCBFilename = filename => typeof filename === 'string' &&
    filename.toLowerCase().endsWith(OCB_EXTENSION);

/**
 * 从文件名提取作品标题
 * @param {string} filename 文件名
 * @returns {string}
 */
export const getProjectTitleFromOCBFilename = filename => {
    if (!filename) return '';
    const matches = filename.match(/^(.*)\.(?:sb[23]?|ocb|html)$/i);
    if (!matches) return '';
    return matches[1].substring(0, 100);
};

/**
 * 判断一个路径是否是「故意不装」的目录（根上）
 * @param {string} path zip 内路径
 * @returns {boolean}
 */
export const isSkippedDir = path => {
    const top = String(path || '').split('/')[0];
    return OCB_SKIP_DIRS.indexOf(top) !== -1;
};
