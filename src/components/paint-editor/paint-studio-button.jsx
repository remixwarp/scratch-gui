import React from 'react';
import PropTypes from 'prop-types';
import {defineMessages, injectIntl, intlShape} from 'react-intl';

import styles from './paint-studio-button.css';

// Bilup 组织的官方在线编辑器（造型编辑器选项「Bilup」选中后打开的编辑器）。
// 该地址为 Bilup 组织 (github.com/Bilup) 部署的在线编辑器，内含其官方造型编辑器。
const BILUP_EDITOR_URL = 'https://com.bilup.org/editor';

const messages = defineMessages({
    selectEditor: {
        id: 'gui.paintEditor.studio.selectEditor',
        defaultMessage: 'Edit the current costume in Scratch or Bilup',
        description: 'Tooltip on the costume editor selector dropdown'
    },
    editorAriaLabel: {
        id: 'gui.paintEditor.studio.editorAriaLabel',
        defaultMessage: 'Costume editor',
        description: 'aria-label on the costume editor selector'
    },
    scratch: {
        id: 'gui.paintEditor.studio.scratch',
        defaultMessage: 'Scratch',
        description: 'Label for the built-in Scratch paint editor'
    },
    bilup: {
        id: 'gui.paintEditor.studio.bilup',
        defaultMessage: 'Bilup',
        description: 'Label for the Bilup costume editor'
    },
    studioIframeTitle: {
        id: 'gui.paintEditor.studio.iframeTitle',
        defaultMessage: 'Bilup Costume Editor',
        description: 'title attribute of the embedded Bilup editor iframe'
    }
});

/**
 * 造型画板上浮动的「选择编辑器」下拉框（Scratch / Bilup）。
 * - 选 Scratch：使用内置 Scratch 造型编辑器（不显示 iframe）
 * - 选 Bilup：在画板区域打开 Bilup 组织的官方在线编辑器
 *   (https://com.bilup.org/editor)，即下拉框选中「Bilup」后打开的编辑器
 */
class PaintStudioButton extends React.Component {
    constructor (props) {
        super(props);
        this.state = {mode: 'scratch'};
        this.handleModeChange = this.handleModeChange.bind(this);
    }

    handleModeChange (event) {
        this.setState({mode: event.target.value});
    }

    render () {
        const mode = this.state.mode;
        const intl = this.props.intl;
        return (
            <React.Fragment>
                <select
                    className={styles.paintStudioSelect}
                    value={mode}
                    title={intl.formatMessage(messages.selectEditor)}
                    aria-label={intl.formatMessage(messages.editorAriaLabel)}
                    onChange={this.handleModeChange}
                >
                    <option value="scratch">{intl.formatMessage(messages.scratch)}</option>
                    <option value="bilup">{intl.formatMessage(messages.bilup)}</option>
                </select>
                {mode === 'bilup' ? (
                    <iframe
                        className={styles.paintStudioFrame}
                        title={intl.formatMessage(messages.studioIframeTitle)}
                        src={BILUP_EDITOR_URL}
                    />
                ) : null}
            </React.Fragment>
        );
    }
}

PaintStudioButton.propTypes = {
    intl: intlShape
};

export default injectIntl(PaintStudioButton);
