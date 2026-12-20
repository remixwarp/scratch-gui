/**
 * @fileoverview
 * RJ (RemixWarp 作品文件) 容器格式常量定义。
 *
 * .rj 仍然是一个 ZIP 容器，但内部不再是「一个巨大的 project.json + 一堆资源」，
 * 而是拆分成「索引表 + 分角色数据 + 分角色积木 + 资源」的多个 JSON 文件，
 * 这样可以：
 *   1. 先只读取体积很小的名称表就把角色框 / 造型框 / 背景框 / 声音 / 变量渲染出来；
 *   2. 再并行读取每个角色 / 每个造型 / 每个声音 / 每份积木，加快大作品的加载；
 *   3. 加载时把各分片重新拼装成标准 SB3（project.json + 资源），
 *      因此数据模型与 sb3 完全一致，不会丢失任何信息。
 */

/** 容器魔数，用于快速判断一个 zip 是否为本格式 */
export const RJ_MAGIC = 'RemixWarp-RJ-Project';

/** 格式标识 */
export const RJ_FORMAT_ID = 'rj';

/** .rj2 格式标识：积木以 XML 分片存储（含 x/y 位置），其余沿用 .rj 分片结构 */
export const RJ2_FORMAT_ID = 'rj2';
export const RJ2_MAGIC = 'RemixWarp-RJ2-Project';

/**
 * .rj3 格式标识：更便于 AI 阅读的「按角色名分文件夹」分片结构。
 * - 以 RJ- 开头的文件夹（RJ-Index/）存放索引表（角色表/背景表/造型名称表/
 *   声音名称表/变量表/列表表/总清单 manifest.json），加载顺序与 .rj2 一致；
 * - 其余每个文件夹以角色名称命名（舞台用「背景」），内含四个子文件夹：
 *   造型/（背景）、积木/（XML，同 .rj2）、声音/、代码/（超级重构预留）。
 */
export const RJ3_FORMAT_ID = 'rj3';
export const RJ3_MAGIC = 'RemixWarp-RJ3-Project';
export const RJ3_INDEX_DIR = 'RJ-Index';
export const RJ3_STAGE_DIR = '背景';
export const RJ3_COSTUME_DIR = '造型';
export const RJ3_BLOCKS_DIR = '积木';
export const RJ3_SOUND_DIR = '声音';
export const RJ3_CODE_DIR = '代码';
export const RJ3_BLOCK_XML = 'blocks.xml';
export const RJ3_CODE_META = 'meta.json';

/** 格式版本 */
export const RJ_FORMAT_VERSION = 1;

/** 该格式的 SB3 兼容版本 */
export const RJ_SB3_VERSION = 3;

/** 文件扩展名 */
export const RJ_EXTENSION = '.rj';
export const RJ2_EXTENSION = '.rj2';
export const RJ3_EXTENSION = '.rj3';

/** .rj2 积木 XML 分片路径 */
export const blockXmlFile = index => `${BLOCK_DIR}/${index}.xml`;
export const isRJ2Format = format => format === RJ2_FORMAT_ID;

/** .rj3 路径辅助（索引表在 RJ-Index/，角色数据按角色名分文件夹） */
export const rj3ManifestFile = () => `${RJ3_INDEX_DIR}/manifest.json`;
export const rj3TableFile = name => `${RJ3_INDEX_DIR}/${name}.json`;
export const rj3TargetDir = (name, isStage) =>
    `${isStage ? RJ3_STAGE_DIR : sanitizeRJ3Name(name)}`;
export const rj3CostumeFile = (dir, fileName) => `${dir}/${RJ3_COSTUME_DIR}/${fileName}`;
export const rj3BlockFile = dir => `${dir}/${RJ3_BLOCKS_DIR}/${RJ3_BLOCK_XML}`;
export const rj3SoundFile = (dir, fileName) => `${dir}/${RJ3_SOUND_DIR}/${fileName}`;
export const rj3CodeFile = dir => `${dir}/${RJ3_CODE_DIR}/${RJ3_CODE_META}`;
/** 角色名做文件夹名时替换掉文件系统非法字符，空格保留以便 AI 阅读 */
export const sanitizeRJ3Name = name => String(name || 'target')
    .replace(/[\\/:*?"<>|]/g, '_').trim() || 'target';
export const isRJ3Format = format => format === RJ3_FORMAT_ID;

/** 目录 / 文件名常量 —— 解压之后「很多 json 文件」就来自这些目录 */
export const MANIFEST_FILE = 'manifest.json';
export const TABLE_DIR = 'tables';
export const TARGET_DIR = 'targets';
export const BLOCK_DIR = 'blocks';
export const ASSET_DIR = 'assets';

export const TARGETS_TABLE = `${TABLE_DIR}/targets.json`;
export const COSTUMES_TABLE = `${TABLE_DIR}/costumes.json`;
export const SOUNDS_TABLE = `${TABLE_DIR}/sounds.json`;
export const VARIABLES_TABLE = `${TABLE_DIR}/variables.json`;
export const MONITORS_TABLE = `${TABLE_DIR}/monitors.json`;

export const targetFile = index => `${TARGET_DIR}/${index}.json`;
export const blockFile = index => `${BLOCK_DIR}/${index}.json`;
export const assetFile = fileName => `${ASSET_DIR}/${fileName}`;

/**
 * 二次加载加速缓存的版本号。
 * 我们把「已经展开、运行时就绪」的积木表（即 scratch-vm 中 target.blocks._blocks）
 * 直接存进 .rj 的 blocks/prebuilt/<index>.json，下次加载时跳过
 * deserializeBlocks + 逐积木 createBlock，直接当 _blocks 用。
 * 一旦 scratch-vm 的积木内部结构（_blocks 形态）发生变化，就在这里 +1，
 * 旧缓存会被 loader 判定为失效并回退到标准路径，保证向后兼容。
 */
export const RJ_FASTLOAD_VERSION = 1;

/**
 * 二次加载加速缓存：每个角色一份「已展开积木表」的存储路径。
 * @param {number} index 角色序号
 * @returns {string} 该角色预构建积木表的相对路径
 */
export const prebuiltBlockFile = index => `${BLOCK_DIR}/prebuilt/${index}.json`;

/** 加载阶段，用于进度回调 */
export const RJ_LOAD_STAGES = {
    MANIFEST: 'manifest',
    TARGETS: 'targets',
    COSTUMES: 'costumes',
    SOUNDS_AND_VARIABLES: 'soundsAndVariables',
    COSTUME_ASSETS: 'costumeAssets',
    SOUND_ASSETS: 'soundAssets',
    BLOCKS: 'blocks',
    /** 数据装配完成，正在把角色 / 积木写入编辑器 */
    WRITING_TO_EDITOR: 'writingToEditor',
    FINISHED: 'finished'
};

/**
 * 从文件名中提取作品标题
 * @param {string} filename 文件名
 * @returns {string} 标题，无法识别时返回空字符串
 */
export const getProjectTitleFromFilename = filename => {
    if (!filename) return '';
    const matches = filename.match(/^(.*)\.(?:sb[23]?|rj3?|html)$/);
    if (!matches) return '';
    return matches[1].substring(0, 100);
};

/**
 * 判断文件名是否为 .rj / .rj2 作品文件
 * @param {string} filename 文件名
 * @returns {boolean} 是否是 .rj 或 .rj2 文件
 */
export const isRJFilename = filename => typeof filename === 'string' &&
    (filename.toLowerCase().endsWith(RJ_EXTENSION) ||
     filename.toLowerCase().endsWith(RJ2_EXTENSION) ||
     filename.toLowerCase().endsWith(RJ3_EXTENSION));

/** 判断文件名是否为 .rj2 作品文件 */
export const isRJ2Filename = filename => typeof filename === 'string' && filename.toLowerCase().endsWith(RJ2_EXTENSION);

/** 判断文件名是否为 .rj3 作品文件 */
export const isRJ3Filename = filename => typeof filename === 'string' && filename.toLowerCase().endsWith(RJ3_EXTENSION);
