import React from 'react';
import PropTypes from 'prop-types';

import {SoundEditor} from './sound-editor-container.jsx';
import VMStub from './vm-stub.js';

/**
 * Bilup 独立声音编辑器块（从 Bilup/scratch-gui 的声音编辑器完整移植）。
 *
 * 与宿主通过 WAV 双向同步：
 *  - 挂载 / soundKey 变化：getStudioWav() -> ArrayBuffer -> decodeAudioData -> AudioBuffer
 *  - 用户编辑后容器 encodeClip 产出 WAV -> onExportWav -> applyStudioWav(wav) 回写宿主
 *
 * 不依赖完整 scratch-vm：用 VMStub 提供 editingTarget/getSoundBuffer，
 * 音频真正写回走 onExportWav。
 */
class BilupSoundStudio extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            audioBuffer: null,
            sampleRate: props.sampleRate || 48000,
            error: null
        };
        this.vm = new VMStub();
        this._alive = true;
        this._lastKey = null;
        this.handleExport = this.handleExport.bind(this);
        this._ctx = null;
    }

    componentDidMount () {
        this._alive = true;
        this.loadWav();
    }

    componentDidUpdate (prevProps) {
        if (prevProps.soundKey !== this.props.soundKey) {
            this.loadWav();
        }
    }

    componentWillUnmount () {
        this._alive = false;
    }

    getContext () {
        if (!this._ctx) {
            const Ctor = window.AudioContext || window.webkitAudioContext;
            if (Ctor) this._ctx = new Ctor();
        }
        return this._ctx;
    }

    loadWav () {
        const key = this.props.soundKey || 'default';
        this._lastKey = key;
        const getWav = this.props.getStudioWav;
        if (typeof getWav !== 'function') return;
        Promise.resolve(getWav()).then(wav => {
            if (!this._alive || key !== this._lastKey) return;
            if (!wav) {
                this.setState({audioBuffer: null, error: null});
                return;
            }
            const ctx = this.getContext();
            if (!ctx) {
                this.setState({error: 'AudioContext unavailable'});
                return;
            }
            // wav 可能是 ArrayBuffer 或 Uint8Array
            const buf = (wav instanceof ArrayBuffer) ? wav :
                (wav && wav.buffer ? wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) : wav);
            ctx.decodeAudioData(buf.slice(0))
                .then(audioBuffer => {
                    if (!this._alive || key !== this._lastKey) return;
                    // 同步给 VM stub，供混音/复制等功能读取
                    this.vm.setSoundBuffer(0, audioBuffer);
                    this.vm.editingTarget.sprite.sounds = [{
                        soundId: key,
                        name: this.props.name || 'sound',
                        assetId: key
                    }];
                    this.setState({audioBuffer, sampleRate: audioBuffer.sampleRate, error: null});
                })
                .catch(() => {
                    if (!this._alive || key !== this._lastKey) return;
                    this.setState({error: 'decode failed'});
                });
        }).catch(() => {
            if (!this._alive || key !== this._lastKey) return;
            this.setState({error: 'load failed'});
        });
    }

    handleExport (wav) {
        if (typeof this.props.applyStudioWav === 'function') {
            this.props.applyStudioWav(wav);
        }
    }

    render () {
        const {audioBuffer, sampleRate} = this.state;
        const {theme, name, soundKey} = this.props;
        const hostTheme = theme && theme.isDark && theme.isDark() ? 'dark' : 'light';
        return (
            <div className="bilup-sound-studio" style={{width: '100%', height: '100%', minHeight: 320}}>
                {this.state.error ? (
                    <div style={{padding: 12, color: '#e00', fontSize: 12}}>{this.state.error}</div>
                ) : null}
                <SoundEditor
                    audioBuffer={audioBuffer}
                    sampleRate={sampleRate}
                    name={name || 'sound'}
                    theme={{theme: hostTheme}}
                    soundId={soundKey || 'default'}
                    soundIndex={0}
                    soundIds={[soundKey || 'default']}
                    soundNames={[name || 'sound']}
                    size={0}
                    isFullScreen={false}
                    vm={this.vm}
                    onExportWav={this.handleExport}
                    onShowImportError={() => {}}
                    onShowRecordingError={() => {}}
                />
            </div>
        );
    }
}

BilupSoundStudio.propTypes = {
    getStudioWav: PropTypes.func,
    applyStudioWav: PropTypes.func,
    soundKey: PropTypes.string,
    name: PropTypes.string,
    sampleRate: PropTypes.number,
    theme: PropTypes.object
};

export default BilupSoundStudio;
