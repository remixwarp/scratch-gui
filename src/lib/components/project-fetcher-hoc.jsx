import React from 'react';
import PropTypes from 'prop-types';
import {intlShape, injectIntl} from 'react-intl';
import bindAll from 'lodash.bindall';
import {connect} from 'react-redux';

import {setProjectUnchanged} from '../../reducers/project-changed.js';
import {
    LoadingStates,
    getIsCreatingNew,
    getIsFetchingWithId,
    getIsLoading,
    getIsShowingProject,
    onFetchedProjectData,
    projectError,
    returnToShowProject,
    setProjectId,
    defaultProjectId
} from '../../reducers/project-state.js';
import {
    activateTab,
    BLOCKS_TAB_INDEX
} from '../../reducers/editor-tab.js';
import {setProjectError} from '../../reducers/tw.js';
import {openInvalidProjectModal} from '../../reducers/modals.js';

import log from '../utils/log.js';
import storage from '../persistence/storage.js';

import JSZip from '@turbowarp/jszip';
import VM from 'scratch-vm';
import {fetchProjectMeta} from './tw-project-meta-fetcher-hoc.jsx';

// TW: Temporary hack for project tokens
const fetchProjectToken = async projectId => {
    if (projectId === '0') {
        return null;
    }
    // Parse ?token=abcdef
    const searchParams = new URLSearchParams(location.search);
    if (searchParams.has('token')) {
        return searchParams.get('token');
    }
    // Parse #1?token=abcdef
    const hashParams = new URLSearchParams(location.hash.split('?')[1]);
    if (hashParams.has('token')) {
        return hashParams.get('token');
    }
    try {
        const metadata = await fetchProjectMeta(projectId);
        return metadata.project_token;
    } catch (e) {
        log.error(e);
        throw new Error('Cannot access project token. Project is probably unshared. See https://docs.turbowarp.org/unshared-projects');
    }
};

// Public CORS proxies. When embedding loads a project from a URL whose server
// does not send an Access-Control-Allow-Origin header, fetch() throws a
// "TypeError: Failed to fetch" which previously took the whole editor down.
// Routing cross-origin requests through a proxy makes embedding work without
// requiring the upstream server to be modified.
//
// Precedence for cross-origin urls:
//   1. Our own same-origin proxy (/api/project-proxy on Cloudflare Workers) —
//      most reliable and private.
//   2. A public CORS proxy (corsproxy.io) — fallback when the own proxy is
//      not deployed on this host.
//   3. Direct request — in case the upstream already sends CORS headers.
const OWN_PROXY_PATH = '/api/project-proxy';
const PUBLIC_PROXY_URL = 'https://corsproxy.io/?url=';

const buildOwnProxyUrl = projectUrl => {
    try {
        const u = new URL(OWN_PROXY_PATH, window.location.origin);
        u.searchParams.set('url', projectUrl);
        return u.toString();
    } catch (e) {
        return null;
    }
};

// Only proxy cross-origin http(s) requests. Same-origin, data: and already-
// proxied URLs are fetched directly.
const isCrossOriginHttpUrl = url => {
    if (!url) return false;
    try {
        const target = new URL(url);
        if (!['http:', 'https:'].includes(target.protocol)) return false;
        const current = new URL(window.location.href);
        return target.origin !== current.origin;
    } catch (e) {
        return false;
    }
};

// True when a response body is clearly HTML rather than project data. Some
// hosts reply with 200 + their index.html when a route is missing (the dev
// server's historyApiFallback, or a Pages site that has not deployed the
// /api/project-proxy function). Feeding that HTML into the project loader
// crashes the editor with "JSON.parse: unexpected character '<'", so we
// detect it here and move on to the next proxy attempt instead.
const looksLikeHtml = (contentType, buffer) => {
    if (contentType && contentType.includes('text/html')) {
        return true;
    }
    if (buffer && buffer.byteLength > 0) {
        // '<' as the first byte is a strong signal of an HTML document
        // (e.g. "<!doctype html>" or "<html>"). Real project data is either a
        // ZIP archive (PK\x03\x04), raw JSON ('{'), or a binary sprite/sb.
        const head = new Uint8Array(buffer.slice(0, Math.min(buffer.byteLength, 8)));
        if (head[0] === 0x3C) { // '<'
            return true;
        }
    }
    return false;
};

// Attempt to fetch a project from the given url. Cross-origin urls are tried
// through our own proxy, then a public proxy, then directly. Any attempt that
// returns HTML (e.g. a 200 error page) is treated as a failure so it can never
// reach the project loader.
const fetchProjectBuffer = async projectUrl => {
    if (!isCrossOriginHttpUrl(projectUrl)) {
        // Same-origin or non-http(s): fetch directly.
        const r = await fetch(projectUrl);
        if (!r.ok) {
            throw new Error(`Request returned status ${r.status}`);
        }
        const buffer = await r.arrayBuffer();
        if (looksLikeHtml(r.headers.get('content-type'), buffer)) {
            throw new Error(`Request returned HTML instead of project data (${projectUrl})`);
        }
        return buffer;
    }

    const ownProxyUrl = buildOwnProxyUrl(projectUrl);
    const attempts = [];
    if (ownProxyUrl) attempts.push(ownProxyUrl);
    attempts.push(`${PUBLIC_PROXY_URL}${encodeURIComponent(projectUrl)}`);
    attempts.push(projectUrl);

    let lastError = null;
    for (const url of attempts) {
        try {
            const r = await fetch(url);
            if (!r.ok) {
                throw new Error(`Request returned status ${r.status}`);
            }
            const buffer = await r.arrayBuffer();
            if (looksLikeHtml(r.headers.get('content-type'), buffer)) {
                throw new Error(`Request returned HTML instead of project data (${url})`);
            }
            return buffer;
        } catch (e) {
            lastError = e;
        }
    }
    throw lastError || new Error('Could not fetch project');
};

/* Some third-party project hosts build sb3 files with PHP's json_encode, which
 * serializes an empty associative array as [] instead of {}. The sb3 schema
 * requires objects for targets[].blocks / variables / lists / broadcasts /
 * comments and for every block's inputs / fields / mutation, so scratch-parser
 * rejects the whole project with "Could not parse as a valid SB2 or SB3
 * project.". Its @turbowarp/sb3fix fallback cannot help either, because that
 * throws as soon as target.blocks is not an object. Repair those fields in the
 * fetched archive before the VM ever sees it, so ?project_url= imports of such
 * projects load normally.
 */
const SB3_TARGET_OBJECT_FIELDS = ['variables', 'lists', 'broadcasts', 'blocks', 'comments'];
const SB3_BLOCK_OBJECT_FIELDS = ['inputs', 'fields', 'mutation'];

const isEmptyArray = value => Array.isArray(value) && value.length === 0;

// Returns true when at least one field was repaired. Only empty arrays are
// touched; a non-empty array is left alone so we never destroy real data.
const normalizeEmptyObjectFields = project => {
    let changed = false;
    if (!project || !Array.isArray(project.targets)) return false;
    const fixObjectFields = (object, fields) => {
        if (!object || typeof object !== 'object' || Array.isArray(object)) return;
        for (const field of fields) {
            if (isEmptyArray(object[field])) {
                object[field] = {};
                changed = true;
            }
        }
    };
    for (const target of project.targets) {
        fixObjectFields(target, SB3_TARGET_OBJECT_FIELDS);
        const blocks = target && target.blocks;
        if (blocks && typeof blocks === 'object' && !Array.isArray(blocks)) {
            for (const blockId of Object.keys(blocks)) {
                fixObjectFields(blocks[blockId], SB3_BLOCK_OBJECT_FIELDS);
            }
        }
    }
    // costumes / sounds / monitors / extensions legitimately stay arrays.
    return changed;
};

const isZipBuffer = buffer => {
    if (!buffer || typeof buffer.byteLength !== 'number' || buffer.byteLength < 4) return false;
    const head = new Uint8Array(buffer.slice(0, 4));
    return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
};

/**
 * Normalize non-standard sb3 data fetched from an external URL. The original
 * buffer is returned untouched when no repair is needed (or when the data
 * cannot be parsed), so valid projects never pay the cost of repacking and a
 * failure here can never break a project that would otherwise load.
 * @param {ArrayBuffer} buffer project data
 * @returns {Promise<ArrayBuffer>} repaired or original project data
 */
const normalizeProjectBuffer = async buffer => {
    if (!buffer || typeof buffer.byteLength !== 'number') return buffer;

    // Plain project.json (no zip container) is repaired in place too.
    if (!isZipBuffer(buffer)) {
        try {
            const head = new Uint8Array(buffer.slice(0, Math.min(buffer.byteLength, 64)));
            const first = head.find(byte => byte !== 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d);
            if (first !== 0x7B) { // '{'
                return buffer;
            }
            const project = JSON.parse(new TextDecoder().decode(buffer));
            if (!normalizeEmptyObjectFields(project)) return buffer;
            return new TextEncoder().encode(JSON.stringify(project)).buffer;
        } catch (e) {
            return buffer;
        }
    }

    let zip;
    try {
        zip = await JSZip.loadAsync(buffer);
    } catch (e) {
        return buffer;
    }
    const projectFile = zip.file('project.json');
    if (!projectFile) return buffer;
    let project;
    try {
        project = JSON.parse(await projectFile.async('string'));
    } catch (e) {
        return buffer;
    }
    if (!normalizeEmptyObjectFields(project)) return buffer;
    zip.file('project.json', JSON.stringify(project));
    try {
        return await zip.generateAsync({
            type: 'arraybuffer',
            compression: 'DEFLATE',
            compressionOptions: {level: 1}
        });
    } catch (e) {
        return buffer;
    }
};

/**
 * 新建默认空作品时，storage.load(..., DataFormat.JSON) 返回的是纯 project.json，
 * 其中引用的默认造型 / 声音在 storage 的内置资源库里。把它们补进 sb3 zip，
 * 让随后生成的 .rj3 成为自包含的分片作品（下载后也能独立打开）。
 * 任一资源读取失败都不致命：VM 仍可从 builtinHelper 取回内置默认资源。
 * @param {ArrayBuffer} buffer 已规范化的默认项目数据
 * @returns {Promise<ArrayBuffer>} 含默认资源的 sb3 zip；已是 zip 时原样返回
 */
const wrapDefaultProjectAsSb3 = async buffer => {
    if (!buffer || typeof buffer.byteLength !== 'number' || isZipBuffer(buffer)) return buffer;
    let project;
    try {
        project = JSON.parse(new TextDecoder().decode(buffer));
    } catch (e) {
        return buffer;
    }
    const sb3Zip = new JSZip();
    sb3Zip.file('project.json', JSON.stringify(project));
    const assetNames = new Set();
    (project.targets || []).forEach(target => {
        (target.costumes || []).forEach(c => {
            const name = c.md5ext || `${c.assetId}.${(c.dataFormat || 'png').toLowerCase()}`;
            if (name) assetNames.add(name);
        });
        (target.sounds || []).forEach(s => {
            const name = s.md5ext || `${s.assetId}.${(s.dataFormat || 'wav').toLowerCase()}`;
            if (name) assetNames.add(name);
        });
    });
    await Promise.all(Array.from(assetNames).map(async name => {
        const dot = name.lastIndexOf('.');
        const assetId = dot > 0 ? name.slice(0, dot) : name;
        const format = (dot > 0 ? name.slice(dot + 1) : 'svg').toUpperCase();
        const dataFormat = storage.DataFormat[format];
        if (!dataFormat) return;
        const assetType = format === 'SVG' ? storage.AssetType.ImageVector :
            (format === 'WAV' || format === 'MP3' ? storage.AssetType.Sound : storage.AssetType.ImageBitmap);
        try {
            const asset = await storage.load(assetType, assetId, dataFormat);
            if (asset && asset.data) sb3Zip.file(name, asset.data);
        } catch (e) {
            // 内置资源不可用时由 VM 的 builtinHelper 兜底
        }
    }));
    return sb3Zip.generateAsync({
        type: 'arraybuffer',
        compression: 'DEFLATE',
        compressionOptions: {level: 1}
    });
};

/* Higher Order Component to provide behavior for loading projects by id. If
 * there's no id, the default project is loaded.
 * @param {React.Component} WrappedComponent component to receive projectData prop
 * @returns {React.Component} component with project loading behavior
 */
const ProjectFetcherHOC = function (WrappedComponent) {
    class ProjectFetcherComponent extends React.Component {
        constructor (props) {
            super(props);
            bindAll(this, [
                'fetchProject'
            ]);
            storage.setProjectHost(props.projectHost);
            storage.setProjectToken(props.projectToken);
            storage.setAssetHost(props.assetHost);
            storage.setTranslatorFunction(props.intl.formatMessage);
            // props.projectId might be unset, in which case we use our default;
            // or it may be set by an even higher HOC, and passed to us.
            // Either way, we now know what the initial projectId should be, so
            // set it in the redux store.
            if (
                props.projectId !== '' &&
                props.projectId !== null &&
                typeof props.projectId !== 'undefined'
            ) {
                this.props.setProjectId(props.projectId.toString());
                // 在构造函数中立即开始获取项目数据，无需等待 componentDidUpdate。
                // 这样 projectFetcher 的第一次渲染还未完成时，网络请求就已经发出，
                // 节省一个完整的 React 渲染周期（约 10-50ms）。
                const id = props.projectId.toString();
                const loadingState = (id === '0') ? LoadingState.FETCHING_NEW_DEFAULT : LoadingState.FETCHING_WITH_ID;
                this._fetchStarted = true;
                this.fetchProject(id, loadingState);
            }
        }
        componentDidUpdate (prevProps) {
            if (prevProps.projectHost !== this.props.projectHost) {
                storage.setProjectHost(this.props.projectHost);
            }
            if (prevProps.projectToken !== this.props.projectToken) {
                storage.setProjectToken(this.props.projectToken);
            }
            if (prevProps.assetHost !== this.props.assetHost) {
                storage.setAssetHost(this.props.assetHost);
            }
            if (this.props.isFetchingWithId && !prevProps.isFetchingWithId) {
                // 如果构造函数已启动获取，跳过（避免重复请求）
                if (this._fetchStarted) {
                    this._fetchStarted = false;
                    return;
                }
                this.fetchProject(this.props.reduxProjectId, this.props.loadingState);
            }
            if (this.props.isShowingProject && !prevProps.isShowingProject) {
                this.props.onProjectUnchanged();
            }
            if (this.props.isShowingProject && (prevProps.isLoadingProject || prevProps.isCreatingNew)) {
                this.props.onActivateTab(BLOCKS_TAB_INDEX);
            }
        }
        /**
         * ?project_url= 可能指向 RemixWarp 的 .rj / .rj2 分片作品文件。
         * vm.loadProject 只认识标准 sb3，因此这里先嗅探内容：
         *   - rj2：积木为 XML 分片，主线程装配后转成 sb3 buffer；
         *   - rj ：JSON 分片，同样转成 sb3 buffer；
         * 同时记录原始字节，令「超级重构」面板依旧能看到分片结构。
         * 非 rj 内容原样返回，走既有 normalizeProjectBuffer 流程。
         * @param {ArrayBuffer} buffer fetch 到的项目数据
         * @returns {Promise<ArrayBuffer>} 可被 vm.loadProject 加载的数据
         */
        async maybeConvertRJUrlBuffer (buffer) {
            if (!buffer || typeof buffer.byteLength !== 'number') return buffer;
            // ?project_url= 指向 .ocb 作品包时，先转成标准 sb3 buffer。
            try {
                const ocb = await import('../ocb/index.js');
                if (await ocb.isOCBContent(buffer)) {
                    return await ocb.ocbToSb3Buffer(buffer);
                }
            } catch (e) {
                log.warn('[ocb] project_url 内容嗅探/转换失败，按原样交给后续流程：', e);
            }
            try {
                const [deserialize2, deserialize, deserialize3, rjStore] = await Promise.all([
                    import('../rj/deserialize2.js'),
                    import('../rj/deserialize.js'),
                    import('../rj/deserialize3.js'),
                    import('../rj/rj-store.js')
                ]);
                let isRJ3 = false;
                let isRJ2 = false;
                let isRJ = false;
                try { isRJ3 = await deserialize3.isRJ3Content(buffer); } catch (e) { /* ignore */ }
                if (!isRJ3) { try { isRJ2 = await deserialize2.isRJ2Content(buffer); } catch (e) { /* ignore */ } }
                if (!isRJ3 && !isRJ2) { try { isRJ = await deserialize.isRJContent(buffer); } catch (e) { /* ignore */ } }
                if (!isRJ3 && !isRJ2 && !isRJ) return buffer;

                // 记录原始 rj/rj2/rj3 内容，超级重构面板据此展示真实分片结构。
                rjStore.setCurrentRJ(buffer);
                const result = isRJ3 ?
                    await deserialize3.loadRJ3Project(buffer) :
                    (isRJ2 ?
                        await deserialize2.loadRJ2Project(buffer) :
                        await deserialize.loadRJProject(buffer));
                return await result.getArrayBuffer();
            } catch (e) {
                log.warn('[rj] project_url 内容嗅探/转换失败，按原样交给 VM：', e);
                return buffer;
            }
        }
        fetchProject (projectId, loadingState) {
            // tw: clear and stop the VM before fetching
            // these will also happen later after the project is fetched, but fetching may take a while and
            // the project shouldn't be running while fetching the new project
            this.props.vm.clear();
            this.props.vm.quit();

            let assetPromise;
            // In case running in node...
            let projectUrl = typeof URLSearchParams === 'undefined' ?
                null :
                new URLSearchParams(location.search).get('project_url');
            if (projectUrl) {
                if (
                    !projectUrl.startsWith('http:') &&
                    !projectUrl.startsWith('https:') &&
                    !projectUrl.startsWith('data:')
                ) {
                    projectUrl = `https://${projectUrl}`;
                }
                // Third-party sb3 exporters sometimes emit [] where the sb3
                // schema wants {}. Repair the archive before handing it to the
                // VM, otherwise the whole project is rejected by scratch-parser.
                assetPromise = fetchProjectBuffer(projectUrl)
                    .then(buffer => this.maybeConvertRJUrlBuffer(buffer))
                    .then(normalizeProjectBuffer)
                    .then(buffer => ({data: buffer}));
            } else if (projectId === '0') {
                // Default project is bundled; no network request needed.
                // 「文件 → 新建」支持选择初始作品格式：新建 .sb3 或新建 .rj3。
                // 新建 .rj3 时把默认空 sb3 直接转成 rj3 分片结构并记录原始字节，
                // 让超级重构 / rw 工作树 / 文件写入从第一个空作品起就按 rj3 运作。
                assetPromise = storage.load(storage.AssetType.Project, projectId, storage.DataFormat.JSON)
                    .then(async data => {
                        let newFormat = 'sb3';
                        try {
                            newFormat = localStorage.getItem('rw:newProjectFormat') || 'sb3';
                            localStorage.removeItem('rw:newProjectFormat');
                            localStorage.setItem('rw:projectFormat', newFormat);
                        } catch (e) { /* ignore */ }
                        const [deserialize3, serialize3, rjStore] = await Promise.all([
                            import('../rj/deserialize3.js'),
                            import('../rj/serialize3.js'),
                            import('../rj/rj-store.js')
                        ]);
                        if (newFormat !== 'rj3') {
                            rjStore.clearCurrentRJ();
                            return data;
                        }
                        try {
                            const sb3Buffer = await normalizeProjectBuffer(data);
                            // 默认空作品是纯 project.json，补上内置默认资源后再转 rj3
                            const sb3ZipBuffer = await wrapDefaultProjectAsSb3(sb3Buffer);
                            const rj3Bytes = await serialize3.buildRJ3ZipFromSB3Buffer(sb3ZipBuffer, 'Untitled');
                            rjStore.setCurrentRJ(rj3Bytes);
                            const loaded = await deserialize3.loadRJ3Project(rj3Bytes);
                            return await loaded.getArrayBuffer();
                        } catch (e) {
                            log.warn('[rj3] 新建 rj3 空作品失败，回退为 sb3：', e);
                            rjStore.clearCurrentRJ();
                            try { localStorage.setItem('rw:projectFormat', 'sb3'); } catch (e2) { /* ignore */ }
                            return data;
                        }
                    });
            } else {
                // Public Scratch projects do NOT require a token to download.
                // The previous code waited for a cross-origin metadata round-trip
                // (fetchProjectMeta -> trampoline.turbowarp.org) BEFORE starting the
                // actual project download, adding a full extra network latency to
                // every project load. We now start the download immediately and only
                // fall back to fetching a token (for unshared projects) if the
                // no-token download fails with an auth error.
                storage.setProjectToken(null);
                assetPromise = storage.load(storage.AssetType.Project, projectId, storage.DataFormat.JSON)
                    .catch(err => {
                        const needsToken = err && (
                            `${err}`.includes('403') ||
                            `${err}`.includes('401') ||
                            `${err}`.includes('token') ||
                            `${err}`.includes('unshared')
                        );
                        if (!needsToken) {
                            throw err;
                        }
                        return fetchProjectToken(projectId)
                            .then(token => {
                                storage.setProjectToken(token);
                                return storage.load(storage.AssetType.Project, projectId, storage.DataFormat.JSON);
                            });
                    });
            }

            return assetPromise
                .then(projectAsset => {
                    if (projectAsset) {
                        this.props.onFetchedProjectData(projectAsset.data, loadingState);
                    } else {
                        // Treat failure to load as an error
                        // Throw to be caught by catch later on
                        throw new Error('Could not find project');
                    }
                })
                .catch(err => {
                    if (projectUrl) {
                        // Loading a project from an external URL failed (e.g. the
                        // server did not allow CORS). Show a friendly modal instead
                        // of throwing inside render() which would crash the editor.
                        this.props.onReturnToShow();
                        this.props.onSetProjectError(err);
                        this.props.onOpenInvalidProjectModal();
                        log.error(err);
                    } else {
                        this.props.onError(err);
                        log.error(err);
                    }
                });
        }
        render () {
            const {
                /* eslint-disable no-unused-vars */
                assetHost,
                intl,
                isLoadingProject: isLoadingProjectProp,
                loadingState,
                onActivateTab,
                onError: onErrorProp,
                onFetchedProjectData: onFetchedProjectDataProp,
                onProjectUnchanged,
                onReturnToShow,
                onSetProjectError,
                projectHost,
                projectId,
                reduxProjectId,
                setProjectId: setProjectIdProp,
                /* eslint-enable no-unused-vars */
                isFetchingWithId: isFetchingWithIdProp,
                ...componentProps
            } = this.props;
            return (
                <WrappedComponent
                    fetchingProject={isFetchingWithIdProp}
                    {...componentProps}
                />
            );
        }
    }
    ProjectFetcherComponent.propTypes = {
        assetHost: PropTypes.string,
        canSave: PropTypes.bool,
        intl: intlShape.isRequired,
        isCreatingNew: PropTypes.bool,
        isFetchingWithId: PropTypes.bool,
        isLoadingProject: PropTypes.bool,
        isShowingProject: PropTypes.bool,
        loadingState: PropTypes.oneOf(LoadingStates),
        onActivateTab: PropTypes.func,
        onError: PropTypes.func,
        onFetchedProjectData: PropTypes.func,
        onOpenInvalidProjectModal: PropTypes.func,
        onProjectUnchanged: PropTypes.func,
        onReturnToShow: PropTypes.func,
        onSetProjectError: PropTypes.func,
        projectHost: PropTypes.string,
        projectToken: PropTypes.string,
        projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
        reduxProjectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
        setProjectId: PropTypes.func,
        vm: PropTypes.instanceOf(VM)
    };
    ProjectFetcherComponent.defaultProps = {
        assetHost: 'https://rw-asset.pages.dev',
        projectHost: 'https://projects.scratch.mit.edu'
    };

    const mapStateToProps = state => ({
        isCreatingNew: getIsCreatingNew(state.scratchGui.projectState.loadingState),
        isFetchingWithId: getIsFetchingWithId(state.scratchGui.projectState.loadingState),
        isLoadingProject: getIsLoading(state.scratchGui.projectState.loadingState),
        isShowingProject: getIsShowingProject(state.scratchGui.projectState.loadingState),
        loadingState: state.scratchGui.projectState.loadingState,
        reduxProjectId: state.scratchGui.projectState.projectId,
        vm: state.scratchGui.vm
    });
    const mapDispatchToProps = dispatch => ({
        onActivateTab: tab => dispatch(activateTab(tab)),
        onError: error => dispatch(projectError(error)),
        onFetchedProjectData: (projectData, loadingState) =>
            dispatch(onFetchedProjectData(projectData, loadingState)),
        setProjectId: projectId => dispatch(setProjectId(projectId)),
        onProjectUnchanged: () => dispatch(setProjectUnchanged()),
        onOpenInvalidProjectModal: () => dispatch(openInvalidProjectModal()),
        onReturnToShow: () => dispatch(returnToShowProject()),
        onSetProjectError: error => dispatch(setProjectError(error))
    });
    // Allow incoming props to override redux-provided props. Used to mock in tests.
    const mergeProps = (stateProps, dispatchProps, ownProps) => Object.assign(
        {}, stateProps, dispatchProps, ownProps
    );
    return injectIntl(connect(
        mapStateToProps,
        mapDispatchToProps,
        mergeProps
    )(ProjectFetcherComponent));
};

export {
    ProjectFetcherHOC as default
};
