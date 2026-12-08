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

import {saveProjectAsOCB} from '../lib/ocb/index.js';
import {getProjectTitleFromOCBFilename, OCB_EXTENSION} from '../lib/ocb/ocb-constants.js';

const getProjectFilename = (curTitle, defaultTitle) => {
    let filenameTitle = curTitle;
    if (!filenameTitle || filenameTitle.length === 0) {
        filenameTitle = defaultTitle;
    }
    return `${filenameTitle.substring(0, 100)}${OCB_EXTENSION}`;
};

/**
 * 把当前作品保存为 .ocb 作品包。
 * 用法与 RJDownloader 一致：children(className, saveAsOCB)。
 */
class OCBDownloader extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, ['saveAsOCB']);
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
    async saveAsOCB () {
        if (!this.props.canSaveProject) return;
        this.startedSaving();
        let content;
        try {
            const result = await saveProjectAsOCB(this.props.vm, this.props.projectTitle);
            content = result.content;
            if (result.warnings && result.warnings.length) {
                log.warn('[ocb] 转换警告：', result.warnings);
            }
        } catch (error) {
            log.error('保存 .ocb 失败', error);
            this.props.onShowSaveErrorAlert();
            return;
        }

        try {
            if (this.props.showSaveFilePicker) {
                const handle = await this.props.showSaveFilePicker({
                    suggestedName: this.props.projectFilenameOCB,
                    types: [
                        {
                            description: 'OcbEditor Project (.ocb)',
                            accept: {'application/octet-stream': [OCB_EXTENSION]}
                        }
                    ],
                    excludeAcceptAllOption: true
                });
                const writable = await handle.createWritable();
                await writable.write(content);
                await writable.close();
                const title = getProjectTitleFromOCBFilename(handle.name);
                if (title) this.props.onSetProjectTitle(title);
            } else {
                downloadBlob(this.props.projectFilenameOCB, content);
            }
            this.finishedSaving();
        } catch (e) {
            if (e && e.name === 'AbortError') return;
            log.error(e);
            this.props.onShowSaveErrorAlert();
        }
    }
    render () {
        return this.props.children(this.props.className, this.saveAsOCB);
    }
}

OCBDownloader.propTypes = {
    children: PropTypes.func,
    className: PropTypes.string,
    projectFilenameOCB: PropTypes.string,
    projectTitle: PropTypes.string,
    canSaveProject: PropTypes.bool,
    vm: PropTypes.shape({
        saveProjectSb3: PropTypes.func,
        saveProjectSb3DontZip: PropTypes.func,
        loadProject: PropTypes.func
    }),
    onSaveFinished: PropTypes.func,
    onSetProjectTitle: PropTypes.func,
    onShowSavingAlert: PropTypes.func,
    onShowSaveSuccessAlert: PropTypes.func,
    onShowSaveErrorAlert: PropTypes.func,
    onProjectUnchanged: PropTypes.func,
    showSaveFilePicker: PropTypes.func
};

OCBDownloader.defaultProps = {
    className: '',
    showSaveFilePicker: typeof window !== 'undefined' &&
    typeof window.showSaveFilePicker === 'function' &&
    !navigator.userAgent.includes('Android') ?
        window.showSaveFilePicker.bind(window) :
        null
};

const mapStateToProps = state => ({
    vm: state.scratchGui.vm,
    projectTitle: state.scratchGui.projectTitle,
    canSaveProject: getIsShowingProject(state.scratchGui.projectState.loadingState),
    projectFilenameOCB: getProjectFilename(state.scratchGui.projectTitle, projectTitleInitialState)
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
)(OCBDownloader);
