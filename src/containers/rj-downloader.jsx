import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import {connect} from 'react-redux';

import {projectTitleInitialState, setProjectTitle} from '../reducers/project-title';
import downloadBlob from '../lib/utils/download-blob';
import {setProjectUnchanged} from '../reducers/project-changed';
import {showStandardAlert, showAlertWithTimeout} from '../reducers/alerts';
import {getIsShowingProject} from '../reducers/project-state';
import log from '../lib/utils/log';

import {saveProjectAsRJ} from '../lib/rj/serialize.js';
import {saveProjectAsRJ2} from '../lib/rj/serialize2.js';
import {saveProjectAsRJ3} from '../lib/rj/serialize3.js';
import {getProjectTitleFromFilename, RJ_EXTENSION, RJ2_EXTENSION, RJ3_EXTENSION} from '../lib/rj/constants.js';

const getProjectFilename = (curTitle, defaultTitle, extension) => {
    let filenameTitle = curTitle;
    if (!filenameTitle || filenameTitle.length === 0) {
        filenameTitle = defaultTitle;
    }
    return `${filenameTitle.substring(0, 100)}${extension || RJ_EXTENSION}`;
};

/**
 * 把当前作品保存为 RemixWarp 作品文件（.rj / .rj2）。
 * 用法与 SB3Downloader 类似，children 依次收到 (className, saveAsRJ, saveAsRJ2)：
 *
 * <RJDownloader>{(className, saveAsRJ, saveAsRJ2) => (
 *     <MenuItem onClick={saveAsRJ} />
 * )}</RJDownloader>
 *
 * .rj2 与 .rj 同为分片 zip 容器，区别在于积木分片是 XML（含 x/y 位置），
 * 更便于人工 / AI 阅读，加载时再还原成编辑器里的积木。
 */
class RJDownloader extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'saveAsRJ',
            'saveAsRJ2',
            'saveAsRJ3'
        ]);
    }
    startedSaving () {
        this.props.onShowSavingAlert();
    }
    finishedSaving () {
        this.props.onProjectUnchanged();
        this.props.onShowSaveSuccessAlert();
        if (this.props.onSaveFinished) {
            this.props.onSaveFinished();
        }
    }
    /**
     * 公共保存流程：format 决定序列化器与文件后缀。
     * @param {'rj'|'rj2'|'rj3'} format 作品格式
     * @param {string} filename 目标文件名
     */
    async saveAsFormat (format, filename) {
        if (!this.props.canSaveProject) {
            return;
        }
        this.startedSaving();
        let content;
        try {
            content = format === 'rj3' ?
                await saveProjectAsRJ3(this.props.vm, this.props.projectTitle) :
                (format === 'rj2' ?
                    await saveProjectAsRJ2(this.props.vm, this.props.projectTitle) :
                    await saveProjectAsRJ(this.props.vm, this.props.projectTitle));
        } catch (error) {
            log.error(`保存 .${format} 失败`, error);
            this.props.onShowSaveErrorAlert();
            return;
        }

        try {
            if (this.props.showSaveFilePicker) {
                const extension = format === 'rj3' ? RJ3_EXTENSION :
                    (format === 'rj2' ? RJ2_EXTENSION : RJ_EXTENSION);
                const description = format === 'rj3' ?
                    'RemixWarp RJ3 Project (AI-friendly folders)' :
                    (format === 'rj2' ?
                        'RemixWarp RJ2 Project (XML blocks)' :
                        'RemixWarp RJ Project');
                const handle = await this.props.showSaveFilePicker({
                    suggestedName: filename,
                    types: [
                        {
                            description,
                            accept: {
                                'application/octet-stream': [extension]
                            }
                        }
                    ],
                    excludeAcceptAllOption: true
                });
                const writable = await handle.createWritable();
                await writable.write(content);
                await writable.close();
                const title = getProjectTitleFromFilename(handle.name);
                if (title) {
                    this.props.onSetProjectTitle(title);
                }
            } else {
                downloadBlob(filename, content);
            }
            this.finishedSaving();
        } catch (e) {
            // 用户在文件选择框里点了取消
            if (e && e.name === 'AbortError') {
                return;
            }
            log.error(e);
            this.props.onShowSaveErrorAlert();
        }
    }
    saveAsRJ () {
        return this.saveAsFormat('rj', this.props.projectFilenameRJ);
    }
    saveAsRJ2 () {
        return this.saveAsFormat('rj2', this.props.projectFilenameRJ2);
    }
    saveAsRJ3 () {
        return this.saveAsFormat('rj3', this.props.projectFilenameRJ3);
    }
    render () {
        return this.props.children(
            this.props.className,
            this.saveAsRJ,
            this.saveAsRJ2,
            this.saveAsRJ3
        );
    }
}

RJDownloader.propTypes = {
    children: PropTypes.func,
    className: PropTypes.string,
    projectFilenameRJ: PropTypes.string,
    projectFilenameRJ2: PropTypes.string,
    projectFilenameRJ3: PropTypes.string,
    projectTitle: PropTypes.string,
    canSaveProject: PropTypes.bool,
    vm: PropTypes.shape({
        saveProjectSb3: PropTypes.func,
        saveProjectSb3DontZip: PropTypes.func
    }),
    onSaveFinished: PropTypes.func,
    onSetProjectTitle: PropTypes.func,
    onShowSavingAlert: PropTypes.func,
    onShowSaveSuccessAlert: PropTypes.func,
    onShowSaveErrorAlert: PropTypes.func,
    onProjectUnchanged: PropTypes.func,
    showSaveFilePicker: PropTypes.func
};

RJDownloader.defaultProps = {
    className: '',
    showSaveFilePicker: typeof showSaveFilePicker === 'function' && !navigator.userAgent.includes('Android') ?
        window.showSaveFilePicker.bind(window) :
        null
};

const mapStateToProps = state => ({
    vm: state.scratchGui.vm,
    projectTitle: state.scratchGui.projectTitle,
    canSaveProject: getIsShowingProject(state.scratchGui.projectState.loadingState),
    projectFilenameRJ: getProjectFilename(state.scratchGui.projectTitle, projectTitleInitialState, RJ_EXTENSION),
    projectFilenameRJ2: getProjectFilename(state.scratchGui.projectTitle, projectTitleInitialState, RJ2_EXTENSION),
    projectFilenameRJ3: getProjectFilename(state.scratchGui.projectTitle, projectTitleInitialState, RJ3_EXTENSION)
});

const mapDispatchToProps = dispatch => ({
    onSetProjectTitle: title => dispatch(setProjectTitle(title)),
    onShowSavingAlert: () => showAlertWithTimeout(dispatch, 'saving'),
    onShowSaveSuccessAlert: () => showAlertWithTimeout(dispatch, 'twSaveToDiskSuccess'),
    onShowSaveErrorAlert: () => dispatch(showStandardAlert('savingError')),
    onProjectUnchanged: () => dispatch(setProjectUnchanged())
});

export default connect(
    mapStateToProps,
    mapDispatchToProps
)(RJDownloader);
