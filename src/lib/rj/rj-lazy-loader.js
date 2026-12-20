/**
 * @fileoverview
 * .rj / .rj2 作品的「流式（分块增量）加载器」。
 *
 * 与 deserialize.js 里「一次性 deserializeProject」的区别：
 *   - 读取装配阶段：默认走 **Web Worker 子线程** 做 zip 解包 / 分片解析 / 资源解压
 *     （吃满另一个 CPU 核心，主线程不卡），并把分片读取并发调到很高（按核数自适应，
 *     见 PROGRESSIVE_CONCURRENCY_*）。Worker 不可用时自动回退主线程读取。
 *   - 写入编辑器阶段（默认 / 首选）：**流式逐角色注入** —— 每读到一个角色分片就
 *     调用 VM 的 beginProgressiveLoad / parseAndInstallTargetProgressive，把这一个
 *     角色（含带名称的造型/声音空槽位、该角色的积木）真正装进运行时，并立即
 *     emitTargetsUpdate + emitWorkspaceUpdate。于是编辑器里的角色卡片、造型 tab、
 *     声音 tab、脚本区积木会「读一个、长一个」，而且立刻可点选、可操作，而不是
 *     等全部分片读完再一股脑铺满。最后用 finalizeProgressiveLoad 收尾。
 *   - 回退路径：流式注入任一环节失败，自动回退到旧的「整体装配 + 逐 addTarget」路径，
 *     再不行回退到标准 sb3 加载，保证作品一定能打开。
 *
 * 这样：
 *   1) 复用了 scratch-vm 信任的原子解析能力（parseScratchAssets / parseScratchObject），
 *      prebuilt-blocks、monitors、broadcasts、变量作用域、extensionIDs 全部保留；
 *   2) 主线程（逐角色渲染，带 yield）与 Worker 子线程（解压/解析）双核齐用；
 *   3) 编辑器真实组件随读随显（角色卡片 / 造型 / 声音 / 积木灰块逐步出现，可操作）；
 *   4) 每批之间让出主线程，浏览器能持续绘制，彻底消除「导入后界面卡死」。
 */

import JSZip from '@turbowarp/jszip';

import {loadRJProject, loadRJIntoVM, createAssetZipView, buildAssetIndex} from './deserialize.js';
import {loadRJ2Project, loadRJ2IntoVM} from './deserialize2.js';
import {loadRJ3Project, isRJ3Zip, buildRJ3AssetIndex, createRJ3AssetZipView} from './deserialize3.js';
import {xmlToSb3Blocks} from './xml2blocks.js';
import {decodeRJViaWorker} from './rj-worker-client.js';
import {normalizePlatformName, yieldToUI, readJSON, readText} from './rj-shared.js';
import {
    RJ_LOAD_STAGES,
    RJ2_FORMAT_ID,
    RJ2_MAGIC,
    RJ3_FORMAT_ID,
    RJ3_MAGIC,
    RJ3_INDEX_DIR,
    RJ3_BLOCKS_DIR,
    RJ3_BLOCK_XML,
    RJ_FASTLOAD_VERSION,
    MANIFEST_FILE,
    TARGETS_TABLE,
    COSTUMES_TABLE,
    SOUNDS_TABLE,
    VARIABLES_TABLE,
    MONITORS_TABLE,
    targetFile,
    blockFile,
    blockXmlFile,
    prebuiltBlockFile,
    rj3ManifestFile,
    rj3TableFile
} from './constants.js';
import {setCurrentRJ, clearCurrentRJ} from './rj-store.js';

/** 分片读取并发下限：无论几核都至少这么高（远高于原默认 8）。 */
const PROGRESSIVE_CONCURRENCY_MIN = 32;
/** 分片读取并发上限：单 Worker 内的峰值内存（同时 inflate 的分片量）需要被兜住。 */
const PROGRESSIVE_CONCURRENCY_MAX = 64;

/**
 * 按 CPU 核数自适应地选择分片读取并发：核越多并发越高，但用上下限兜住峰值内存。
 * @returns {number} 并发上限
 */
const computeConcurrency = () => {
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    return Math.min(PROGRESSIVE_CONCURRENCY_MAX, Math.max(PROGRESSIVE_CONCURRENCY_MIN, cores * 4));
};

/**
 * 嗅探 .rj / .rj2 / .rj3：返回 {zip, manifest, isRJ2, isRJ3, targetCount, ...}。
 * - .rj / .rj2：manifest.json + tables/targets.json，积木在 blocks/<i>.json|xml。
 * - .rj3：MJ-Index/manifest.json + RJ-Index/targets.json，角色数据按角色名分文件夹，
 *   积木在 <角色目录>/积木/blocks.xml。
 * 这里只读体积很小的 manifest + targets 名称表。
 * @param {ArrayBuffer|Uint8Array|Blob} input 文件内容
 * @returns {Promise<object>} 嗅探结果
 */
const sniffRJ = async input => {
    const zip = await JSZip.loadAsync(input);
    const isRJ3 = await isRJ3Zip(zip);
    let manifest;
    let targetTable;
    if (isRJ3) {
        manifest = await readJSON(zip, rj3ManifestFile(), true);
        targetTable = await readJSON(zip, rj3TableFile('targets'), true);
    } else {
        manifest = await readJSON(zip, MANIFEST_FILE, true);
        targetTable = await readJSON(zip, TARGETS_TABLE, true);
    }
    const isRJ2 = Boolean(manifest && (
        manifest.format === RJ2_FORMAT_ID || manifest.magic === RJ2_MAGIC
    ));
    const targetCount = (targetTable && typeof targetTable.count === 'number') ?
        targetTable.count :
        ((manifest && manifest.targetCount) ||
            ((manifest && manifest.files && manifest.files.targets) || []).length || 0);
    return {zip, manifest, isRJ2, isRJ3, targetTable, targetCount};
};

/**
 * 流式逐角色注入：把 .rj / .rj2 的角色分片一个个读出来、一个个装进编辑器。
 *
 * 每注入一个 target 就立即刷新编辑器真实组件：
 *   - emitTargetsUpdate → 角色卡片出现（造型 tab / 声音 tab 的条目随选中角色可用）；
 *   - emitWorkspaceUpdate → 脚本区显示该角色已解析的积木灰块。
 * 造型 / 声音对象由 parseScratchAssets 带名称建好（数据懒解码），因此「先有名称、
 * 再有图像/声音」，正是要的效果。
 *
 * @param {object} vm scratch-vm 实例（需具备 beginProgressiveLoad 等新 API）
 * @param {object} ctx sniffRJ 的结果
 * @param {object} options 选项 {onProgress}
 * @returns {Promise<object>} {projectJSON, zipView}
 */
const streamRJIntoVM = async (vm, ctx, options = {}) => {
    const {onProgress} = options;
    const {zip, manifest, isRJ2, isRJ3, targetTable, targetCount} = ctx;
    const report = (stage, payload) => {
        if (typeof onProgress === 'function') onProgress(Object.assign({stage}, payload));
    };

    // 构建「长得像 JSZip」的资源视图：scratch-vm 按需解压资源。
    // .rj/.rj2 资源在 assets/；.rj3 资源分散在各角色目录的 造型/声音/ 下。
    const zipView = isRJ3 ?
        createRJ3AssetZipView(buildRJ3AssetIndex(zip)) :
        createAssetZipView(buildAssetIndex(zip));

    // rj3 的目录映射（角色序号 → 角色目录），供空壳 / 积木分片定位
    const rj3Dirs = isRJ3 && Array.isArray(manifest.directories) ? manifest.directories : null;

    // —— 阶段 1~3：体积很小的名称表，先读出来喂给角标 + 让编辑器尽早进入紧凑模式 ——
    const tablePath = name => isRJ3 ? rj3TableFile(name) : `tables/${name}.json`;
    const [costumeTable, soundTable, variableTable, monitorTable] = await Promise.all([
        readJSON(zip, isRJ3 ? tablePath('costumes') : COSTUMES_TABLE, true),
        readJSON(zip, isRJ3 ? tablePath('sounds') : SOUNDS_TABLE, true),
        readJSON(zip, isRJ3 ? tablePath('variables') : VARIABLES_TABLE, true),
        readJSON(zip, isRJ3 ? tablePath('monitors') : MONITORS_TABLE, true)
    ]);
    report(RJ_LOAD_STAGES.MANIFEST, {manifest});
    report(RJ_LOAD_STAGES.TARGETS, {
        targetCount,
        targetTable,
        names: (targetTable && targetTable.items || []).map(item => item.name)
    });
    report(RJ_LOAD_STAGES.COSTUMES, {
        costumeCount: costumeTable ? costumeTable.count : 0,
        backdropCount: costumeTable ? costumeTable.backdropCount : 0,
        costumeTable
    });
    report(RJ_LOAD_STAGES.SOUNDS_AND_VARIABLES, {
        soundCount: soundTable ? soundTable.count : 0,
        variableCount: variableTable ? variableTable.variableCount : 0,
        listCount: variableTable ? variableTable.listCount : 0,
        soundTable,
        variableTable
    });

    // 平台名对齐：避免 PLATFORM_MISMATCH 弹窗阻塞（与既有路径一致）。
    const monitors = (monitorTable && monitorTable.items) || (manifest && manifest.monitors) || [];
    const projectJSON = Object.assign({}, (manifest && manifest.project) || {}, {monitors});
    normalizePlatformName(projectJSON, vm);

    // —— 阶段 4：清场 + 开始流式注入 ——
    // 这几个阶段在流式方案里主要用于角标文案（资源计数），百分比刻意压在 24 以下，
    // 与紧随其后的 WRITING_TO_EDITOR（24→92）保持全程递增，避免进度条倒退。
    report(RJ_LOAD_STAGES.COSTUME_ASSETS, {
        loadedCostumes: (costumeTable && costumeTable.items) ? costumeTable.items.length : 0,
        costumeTotal: (costumeTable && costumeTable.items) ? costumeTable.items.length : 0,
        percent: 18
    });
    report(RJ_LOAD_STAGES.SOUND_ASSETS, {
        loadedSounds: (soundTable && soundTable.items) ? soundTable.items.length : 0,
        soundTotal: (soundTable && soundTable.items) ? soundTable.items.length : 0,
        variableTable,
        percent: 20
    });
    report(RJ_LOAD_STAGES.BLOCKS, {blockCount: (manifest && manifest.blockCount) || 0, percent: 22});

    if (typeof vm.beginProgressiveLoad !== 'function' ||
        typeof vm.parseAndInstallTargetProgressive !== 'function' ||
        typeof vm.finalizeProgressiveLoad !== 'function') {
        throw new Error('当前 scratch-vm 不支持流式逐角色加载');
    }
    const twoPhase = typeof vm.fillTargetBlocksProgressive === 'function';
    vm.beginProgressiveLoad();

    // —— 阶段 A：名称表读完立刻建「空壳角色」——
    // targetFile(i) 里已含造型/声音元数据（带名称、assetId、md5ext）与角色属性，
    // 只是不含 blocks/comments。把 blocks 置空后注入，parseScratchAssets 会建出
    // 「有名称、skinId=null 的空造型槽 + 有名称、data=null 的空声音槽」，于是
    // 角色卡片、造型 tab、声音 tab 立刻全部出现，可点选、可切换；脚本区暂空。
    const shellTargets = [];
    for (let i = 0; i < targetCount; i++) {
        let shellMeta;
        if (isRJ3) {
            // rj3：角色元数据在 targets.json 索引表条目的 .target 里
            const items = (targetTable && targetTable.items) || [];
            const entry = items.find(it => (it && it.index === i)) || items[i] || {};
            shellMeta = entry.target || entry;
        } else {
            // eslint-disable-next-line no-await-in-loop
            const fileValue = await readJSON(zip, targetFile(i), true) || {};
            shellMeta = fileValue.target;
        }
        const shell = Object.assign({}, shellMeta || {
            isStage: i === 0,
            name: `target${i}`
        });
        // 空壳：只保留元数据，积木/评论留给阶段 B 填。
        shell.blocks = {};
        shell.comments = {};
        delete shell.__prebuiltBlocks;

        const shellPercent = 24 + Math.round(((i + 1) / Math.max(1, targetCount)) * 26);
        report(RJ_LOAD_STAGES.WRITING_TO_EDITOR, {
            done: i + 1,
            total: targetCount,
            percent: shellPercent,
            phaseDetail: 'shells'
        });
        // 0 号舞台先注入（emitWorkspaceUpdate 依赖 getTargetForStage 存在）；
        // 空壳阶段只 select 舞台/首个，避免每个角色都切编辑目标造成脚本区闪烁。
        // eslint-disable-next-line no-await-in-loop
        const target = await vm.parseAndInstallTargetProgressive(shell, zipView, {
            index: i,
            select: i === 0,
            total: targetCount
        });
        shellTargets.push(target);
        // 每建一个空壳让出主线程：浏览器绘制角色卡片，界面持续可交互。
        // eslint-disable-next-line no-await-in-loop
        await yieldToUI();
    }

    // —— 阶段 B：逐分片把积木「填进」对应空壳——
    // 每读一份积木分片就灌进一个角色并立即 emitWorkspaceUpdate，脚本区灰块
    // 读到一份显示一份。twoPhase 为 false（旧 VM 无 fill API）时，退化为单阶段：
    // 直接把完整 target 再注入一次（覆盖空壳），保证兼容。
    for (let i = 0; i < targetCount; i++) {
        let blocks = {};
        let comments = {};
        let prebuiltBlocks = null;
        if (isRJ3 || isRJ2) {
            // .rj3 / .rj2：积木来自 XML 分片，主线程 DOMParser 还原。
            // .rj2 在 blocks/<i>.xml；.rj3 在 <角色目录>/积木/blocks.xml。
            // eslint-disable-next-line no-await-in-loop
            const xmlPath = isRJ3 ?
                ((rj3Dirs && rj3Dirs[i] && rj3Dirs[i].dir ? rj3Dirs[i].dir : RJ3_INDEX_DIR) +
                    `/${RJ3_BLOCKS_DIR}/${RJ3_BLOCK_XML}`) :
                blockXmlFile(i);
            // eslint-disable-next-line no-await-in-loop
            const xml = await readText(zip, xmlPath);
            try {
                blocks = xml ? xmlToSb3Blocks(xml) : {};
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error(`[${isRJ3 ? 'rj3' : 'rj2'}] 角色 ${i} 的积木 XML 还原失败：`, e);
            }
        } else {
            // .rj：积木 JSON 分片 + 可选的二次加载加速缓存。
            // eslint-disable-next-line no-await-in-loop
            const blockEntry = await readJSON(zip, blockFile(i), true) || {};
            blocks = blockEntry.blocks || {};
            comments = blockEntry.comments || {};
            // eslint-disable-next-line no-await-in-loop
            const prebuilt = await readJSON(zip, prebuiltBlockFile(i), true);
            if (prebuilt && prebuilt.version === RJ_FASTLOAD_VERSION && prebuilt.blocks) {
                prebuiltBlocks = prebuilt.blocks;
            }
        }

        const blockPercent = 50 + Math.round(((i + 1) / Math.max(1, targetCount)) * 42);
        report(RJ_LOAD_STAGES.WRITING_TO_EDITOR, {
            done: i + 1,
            total: targetCount,
            percent: blockPercent,
            phaseDetail: 'blocks'
        });

        if (twoPhase && prebuiltBlocks) {
            // .rj 二次加载快路径：把已展开的积木表直接挂到 target.blocks._blocks。
            // 评论仍走 fill API 之外的简单挂载（prebuilt 命中时 blockEntry.comments 为空也无妨）。
            const target = shellTargets[i];
            if (target && target.blocks) {
                target.blocks._blocks = prebuiltBlocks;
                if (typeof target.blocks.resetCache === 'function') target.blocks.resetCache();
                for (const cid in comments) {
                    if (Object.prototype.hasOwnProperty.call(comments, cid)) {
                        target.comments[cid] = comments[cid];
                    }
                }
                if (typeof target.blocks.updateTargetSpecificBlocks === 'function') {
                    target.blocks.updateTargetSpecificBlocks(target.isStage);
                }
                vm.editingTarget = target;
                vm.emitTargetsUpdate(false);
                vm.emitWorkspaceUpdate();
                vm.runtime.setEditingTarget(target);
            }
        } else if (twoPhase) {
            // eslint-disable-next-line no-await-in-loop
            await vm.fillTargetBlocksProgressive(
                shellTargets[i] ? shellTargets[i].id : null, blocks, comments, {select: true}
            );
        } else {
            // 旧 VM：无 fill API，重新注入一个「完整 target」覆盖空壳。
            // eslint-disable-next-line no-await-in-loop
            const fileValue = await readJSON(zip, targetFile(i), true) || {};
            const full = Object.assign({}, fileValue.target || {isStage: i === 0, name: `target${i}`});
            full.blocks = prebuiltBlocks || blocks;
            full.comments = comments;
            // eslint-disable-next-line no-await-in-loop
            await vm.parseAndInstallTargetProgressive(full, zipView, {
                index: i, select: true, total: targetCount
            });
        }
        // 每填一份积木让出主线程：浏览器绘制脚本区灰块，界面持续可交互。
        // eslint-disable-next-line no-await-in-loop
        await yieldToUI();
    }

    // —— 阶段 5：收尾（排序 / 监视器 / 扩展存储 / 最终刷新），与标准路径一致 ——
    await vm.finalizeProgressiveLoad(monitors, projectJSON, {selectFirstSprite: true});
    if (vm.runtime && typeof vm.runtime.handleProjectLoaded === 'function') {
        vm.runtime.handleProjectLoaded();
    }
    report(RJ_LOAD_STAGES.FINISHED, {targetCount, percent: 94});
    return {projectJSON, zipView};
};

/**
 * 把「标准 installTargets」改写成「逐角色 + 每批让出主线程」的版本。
 * 仅替换了 addTarget 循环里插入的 yield，其余收尾逻辑与原 installTargets 完全一致。
 * （流式路径失败时的回退用。）
 * @param {object} vm scratch-vm 实例
 * @param {Array} targets 待安装的角色（含舞台）
 * @param {object} extensions 扩展信息 {extensionIDs, extensionURLs}
 * @param {boolean} wholeProject 是否整项目
 * @returns {Promise<void>} 所有角色安装完成
 */
const installTargetsProgressively = async (vm, targets, extensions, wholeProject) => {
    const runtime = vm.runtime;

    // 等异步扩展就绪 + 加载本项目用到的扩展（与原 installTargets 一致）
    await vm.extensionManager.allAsyncExtensionsLoaded();
    await vm._loadExtensions(extensions.extensionIDs, extensions.extensionURLs);

    const filteredTargets = targets.filter(target => !!target);

    const seenSpriteNames = new Set(
        runtime.targets
            .filter(target => target && target.isSprite && target.isSprite())
            .map(target => target.getName())
            .filter(name => name)
    );

    const total = filteredTargets.length;

    // 逐角色添加进运行时，每添加一个让出主线程 —— 消除卡死 + 逐步显示。
    for (let i = 0; i < filteredTargets.length; i++) {
        const target = filteredTargets[i];
        runtime.addTarget(target);
        target.updateAllDrawableProperties();

        // 保证角色名唯一（与原 installTargets 一致）
        if (target.isSprite && target.isSprite()) {
            const name = target.getName();
            if (name && seenSpriteNames.has(name)) {
                vm.renameSprite(target.id, name);
            }
            seenSpriteNames.add(target.getName());
        }

        // 上报进度：编辑器里角色一个一个出现，用户看到「一步步导入」
        if (typeof vm._rjProgress === 'function') {
            vm._rjProgress({
                stage: RJ_LOAD_STAGES.WRITING_TO_EDITOR,
                done: i + 1,
                total
            });
        }

        // 让出主线程：浏览器有机会绘制，进度条 / 角色列表持续更新，不再假死。
        // eslint-disable-next-line no-await-in-loop
        await yieldToUI();
    }

    // —— 以下收尾逻辑与原 installTargets 完全一致 ——
    runtime.executableTargets.sort((a, b) => a.layerOrder - b.layerOrder);
    filteredTargets.forEach(target => {
        delete target.layerOrder;
    });

    if (wholeProject && filteredTargets.length > 1) {
        // eslint-disable-next-line require-atomic-updates
        vm.editingTarget = filteredTargets[1];
    } else {
        // eslint-disable-next-line require-atomic-updates
        vm.editingTarget = filteredTargets[0];
    }

    if (wholeProject) {
        runtime.parseProjectOptions();
    }

    vm.emitTargetsUpdate(false /* Don't emit project change */);
    vm.emitWorkspaceUpdate();
    runtime.setEditingTarget(vm.editingTarget);
    if (runtime.ioDevices && runtime.ioDevices.cloud) {
        runtime.ioDevices.cloud.setStage(runtime.getTargetForStage());
    }

    // 首屏已可交互：后台并发补齐其余造型（与原 deserializeProject 一致）
    vm._backgroundPreloadCostumes(filteredTargets);
};

/**
 * 回退路径（旧的整体装配 + 逐 addTarget）：流式失败时使用。
 * 装配 projectJSON + zipView，替换 installTargets 后走 vm.deserializeProject。
 * @param {object} vm scratch-vm 实例
 * @param {object} ctx sniffRJ 结果
 * @param {object} options 选项（concurrency / onProgress）
 * @returns {Promise<object>} {projectJSON, zipView}
 */
const assembleFallbackIntoVM = async (vm, ctx, options = {}) => {
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
    const concurrency = options.concurrency || computeConcurrency();
    const isRJ2 = ctx.isRJ2;
    const isRJ3 = ctx.isRJ3;

    // 1) 装配 projectJSON + zipView。
    let projectJSON;
    let zipView;
    if (isRJ3) {
        onProgress({stage: RJ_LOAD_STAGES.BLOCKS, detail: 'RJ3-XML'});
        const rj3 = await loadRJ3Project(options._input, {concurrency, onProgress});
        projectJSON = rj3.projectJSON;
        zipView = rj3.zipView;
    } else if (isRJ2) {
        onProgress({stage: RJ_LOAD_STAGES.BLOCKS, detail: 'XML'});
        const rj2 = await loadRJ2Project(options._input, {concurrency, onProgress});
        projectJSON = rj2.projectJSON;
        zipView = rj2.zipView;
    } else {
        try {
            const decoded = await decodeRJViaWorker(vm, options._input, {concurrency, onProgress});
            projectJSON = decoded.projectJSON;
            zipView = decoded.zipView;
        } catch (workerErr) {
            // eslint-disable-next-line no-console
            console.warn('[rj] Worker 并行读分片失败，回退主线程读分片：', workerErr);
            const main = await loadRJProject(options._input, {concurrency, onProgress});
            projectJSON = main.projectJSON;
            zipView = main.zipView;
        }
    }
    normalizePlatformName(projectJSON, vm);

    // 2) 临时把 installTargets 换成「逐角色 + 让出主线程」版本，再调用信任的
    //    deserializeProject（它内部会 clear + sb3.deserialize + 我们的 installTargets）。
    const originalInstall = vm.installTargets;
    vm._rjProgress = onProgress;
    vm.installTargets = (targets, extensions, wholeProject) =>
        installTargetsProgressively(vm, targets, extensions, wholeProject);

    try {
        await vm.deserializeProject(projectJSON, zipView);
        if (vm.runtime && typeof vm.runtime.handleProjectLoaded === 'function') {
            vm.runtime.handleProjectLoaded();
        }
        return {projectJSON, zipView};
    } catch (error) {
        // 渐进路径失败 → 还原 installTargets 并回退到标准流程
        // eslint-disable-next-line no-console
        console.warn('[rj] 渐进式安装失败，回退到标准加载流程：', error);
        vm.installTargets = originalInstall;
        clearCurrentRJ();
        if (isRJ3) {
            // rj3 没有独立的 loadRJ3IntoVM，直接用已装配好的 projectJSON + zipView
            // 走标准反序列化（此时 installTargets 已还原为原生实现）。
            await vm.deserializeProject(projectJSON, zipView);
            if (vm.runtime && typeof vm.runtime.handleProjectLoaded === 'function') {
                vm.runtime.handleProjectLoaded();
            }
        } else if (isRJ2) {
            await loadRJ2IntoVM(vm, options._input, options);
        } else {
            await loadRJIntoVM(vm, options._input, options);
        }
        return {projectJSON, zipView};
    } finally {
        // 无论成功失败都还原，避免影响后续的普通加载 / Sprite 上传等流程。
        if (vm.installTargets !== originalInstall) {
            vm.installTargets = originalInstall;
        }
        vm._rjProgress = null;
    }
};

/**
 * 渐进式（流式）把 .rj / .rj2 作品装进 VM。
 *
 * 首选流式逐角色注入：角色卡片 / 造型 / 声音 / 积木随读随显、可操作；
 * 失败自动回退整体装配 + 逐 addTarget，再失败回退标准 sb3，保证一定能打开。
 *
 * @param {object} vm scratch-vm 实例
 * @param {ArrayBuffer|Uint8Array|Blob} input .rj / .rj2 文件内容
 * @param {object} options 选项
 * @param {Function} [options.onProgress] 进度回调 ({stage, ...})
 * @param {number} [options.concurrency] 分片读取并发上限（默认按核数自适应）
 * @param {boolean} [options.stream=true] 是否使用流式逐角色注入（默认开）
 * @returns {Promise<object>} {projectJSON, zipView}
 */
export const loadRJIntoVMProgressive = async (vm, input, options = {}) => {
    if (!vm) {
        throw new Error('loadRJIntoVMProgressive: 缺少 VM 实例');
    }

    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
    const concurrency = options.concurrency || computeConcurrency();

    // 记录当前打开的 .rj / .rj2 原始内容（「超级重构」等面板依赖它）
    setCurrentRJ(input);

    // 嗅探 manifest 区分 .rj 与 .rj2，并读取体积很小的名称表。
    let ctx;
    try {
        ctx = await sniffRJ(input);
    } catch (e) {
        // 嗅探失败：交给回退路径各自处理。
        ctx = {zip: null, manifest: null, isRJ2: false, targetTable: null, targetCount: 0};
    }

    // 首选：流式逐角色注入，读一个装一个、编辑器真实组件随读随显。
    if (options.stream !== false && ctx.zip) {
        try {
            return await streamRJIntoVM(vm, ctx, options);
        } catch (streamErr) {
            // eslint-disable-next-line no-console
            console.warn('[rj] 流式逐角色注入失败，回退到整体装配路径：', streamErr);
        }
    }

    // 回退：整体装配 + 逐 addTarget（把 input 透传给回退函数）。
    return assembleFallbackIntoVM(vm, ctx, Object.assign({}, options, {
        concurrency,
        onProgress,
        _input: input
    }));
};

export default loadRJIntoVMProgressive;
