import React from 'react';
import PropTypes from 'prop-types';
import {IntlProvider, injectIntl} from 'react-intl';

import {SoundEditor} from './sound-editor-container.jsx';
import VMStub from './vm-stub.js';

// Bilup 声音编辑器的完整文案。Scratch 宿主 l10n 里缺少 mw.soundEditor.* 等 id，
// 因此这里内置中英字典，包一层 IntlProvider 保证永远有译文（跟随宿主语言动态切换）。
const EN_MESSAGES = {
        "gui.soundEditor.sound": "Sound",
        "gui.soundEditor.play": "Play",
        "mw.soundEditor.pause": "Pause",
        "gui.soundEditor.stop": "Stop",
        "mw.soundEditor.toStart": "Go to start",
        "mw.soundEditor.record": "Record at the cursor",
        "mw.soundEditor.stopRecording": "Stop recording",
        "mw.soundEditor.recordingHint": "Recording. Press Stop to add it to the sound.",
        "mw.soundEditor.snap": "Snap the selection to zero crossings, which avoids clicks",
        "mw.soundEditor.addMarker": "Add a marker at the cursor",
        "mw.soundEditor.removeMarker": "Remove this marker",
        "mw.soundEditor.previousMarker": "Go to the previous marker",
        "mw.soundEditor.nextMarker": "Go to the next marker",
        "mw.soundEditor.marker": "Marker at {time}",
        "mw.soundEditor.loop": "Loop playback",
        "gui.soundEditor.copy": "Copy",
        "mw.soundEditor.cut": "Cut",
        "gui.soundEditor.paste": "Paste",
        "gui.soundEditor.copyToNew": "Copy to New",
        "gui.soundEditor.delete": "Delete",
        "mw.soundEditor.trim": "Trim to selection",
        "gui.soundEditor.undo": "Undo",
        "gui.soundEditor.redo": "Redo",
        "mw.soundEditor.zoomIn": "Zoom in",
        "mw.soundEditor.zoomOut": "Zoom out",
        "mw.soundEditor.zoomFit": "Show the whole sound",
        "mw.soundEditor.selectionStart": "Start",
        "mw.soundEditor.selectionEnd": "End",
        "mw.soundEditor.selectionLength": "Length",
        "tw.stereo": "Stereo",
        "tw.mono": "Mono",
        "mw.soundEditor.leftChannel": "L",
        "mw.soundEditor.rightChannel": "R",
        "mw.soundEditor.tools": "Sound tools",
        "mw.soundEditor.group.edit": "Edit",
        "mw.soundEditor.short.trim": "Trim",
        "mw.soundEditor.short.snap": "Snap",
        "mw.soundEditor.short.marker": "Marker",
        "mw.soundEditor.short.previousMarker": "Previous",
        "mw.soundEditor.short.nextMarker": "Next",
        "mw.soundEditor.peakLabel": "Peak",
        "mw.soundEditor.peakValue": "{value} dB",
        "mw.soundEditor.tooLoud": "Too loud",
        "mw.soundEditor.decrease": "Decrease {name}",
        "mw.soundEditor.increase": "Increase {name}",
        "mw.soundEditor.group.volume": "Volume",
        "mw.soundEditor.group.time": "Time",
        "mw.soundEditor.group.effects": "Effects",
        "mw.soundEditor.group.mix": "Mix",
        "mw.soundEditor.tool.gain": "Gain",
        "mw.soundEditor.tool.normalize": "Normalize",
        "gui.soundEditor.fadeIn": "Fade in",
        "gui.soundEditor.fadeOut": "Fade out",
        "gui.soundEditor.mute": "Mute",
        "mw.soundEditor.tool.speed": "Speed",
        "mw.soundEditor.tool.stretch": "Stretch",
        "mw.soundEditor.tool.pitch": "Pitch",
        "gui.soundEditor.reverse": "Reverse",
        "mw.soundEditor.tool.insertSilence": "Insert silence",
        "gui.soundEditor.echo": "Echo",
        "mw.soundEditor.tool.reverb": "Reverb",
        "gui.soundEditor.robot": "Robot",
        "mw.soundEditor.tool.lowpass": "Muffle",
        "mw.soundEditor.tool.highpass": "Thin out",
        "mw.soundEditor.tool.mix": "Mix in a sound",
        "mw.soundEditor.param.db": "Amount",
        "mw.soundEditor.param.target": "Loudest point",
        "mw.soundEditor.param.shape": "Shape",
        "mw.soundEditor.param.shapeLinear": "Straight",
        "mw.soundEditor.param.shapeSmooth": "Smooth",
        "mw.soundEditor.param.percent": "Speed",
        "mw.soundEditor.param.length": "Length",
        "mw.soundEditor.param.semitones": "Semitones",
        "mw.soundEditor.param.seconds": "Duration",
        "mw.soundEditor.param.delay": "Delay",
        "mw.soundEditor.param.feedback": "Repeats",
        "mw.soundEditor.param.size": "Room size",
        "mw.soundEditor.param.mix": "Amount",
        "mw.soundEditor.param.frequency": "Cutoff",
        "mw.soundEditor.param.sourceDb": "Volume",
        "mw.soundEditor.param.source": "Sound",
        "mw.soundEditor.noSources": "Add another sound to this sprite to mix it in.",
        "mw.soundEditor.preview": "Preview",
        "mw.soundEditor.apply": "Apply",
        "mw.soundEditor.appliesSelection": "Applies to the selection.",
        "mw.soundEditor.appliesWhole": "Applies to the whole sound. Drag on the waveform to pick a part.",
        "mw.soundEditor.appliesCursor": "Goes in at the cursor.",
        "mw.soundEditor.mixDragHint": "Goes in at the cursor. You can also drag a sound from the list onto the waveform.",
        "mw.soundEditor.peak": "Peak {value} dB",
        "mw.soundEditor.clipping": "Too loud, will distort",
        "mw.soundEditor.waveform": "Waveform",
        "mw.soundEditor.waveformKeys": "Use the arrow keys to move the cursor, hold Shift with them to select, and press Space to play or pause.",
        "mw.soundEditor.sampleRate": "{rate} kHz",
        "mw.soundEditor.level": "Level",
        "mw.soundEditor.describe.silence": "Replaces the audio with silence.",
        "mw.soundEditor.describe.reverse": "Plays the audio backwards.",
        "mw.soundEditor.describe.robot": "Makes voices sound like a robot.",
    };

const ZH_MESSAGES = {
        "gui.soundEditor.sound": "声音",
        "gui.soundEditor.play": "播放",
        "mw.soundEditor.pause": "暂停",
        "gui.soundEditor.stop": "停止",
        "mw.soundEditor.toStart": "移到开头",
        "mw.soundEditor.record": "在光标处录音",
        "mw.soundEditor.stopRecording": "停止录音",
        "mw.soundEditor.recordingHint": "正在录音。按「停止」将其添加到声音中。",
        "mw.soundEditor.snap": "将选区吸附到过零点，避免出现杂音",
        "mw.soundEditor.addMarker": "在光标处添加标记",
        "mw.soundEditor.removeMarker": "移除此标记",
        "mw.soundEditor.previousMarker": "前往上一个标记",
        "mw.soundEditor.nextMarker": "前往下一个标记",
        "mw.soundEditor.marker": "标记位于 {time}",
        "mw.soundEditor.loop": "循环播放",
        "gui.soundEditor.copy": "复制",
        "mw.soundEditor.cut": "剪切",
        "gui.soundEditor.paste": "粘贴",
        "gui.soundEditor.copyToNew": "复制到新声音",
        "gui.soundEditor.delete": "删除",
        "mw.soundEditor.trim": "保留选区",
        "gui.soundEditor.undo": "撤销",
        "gui.soundEditor.redo": "重做",
        "mw.soundEditor.zoomIn": "放大",
        "mw.soundEditor.zoomOut": "缩小",
        "mw.soundEditor.zoomFit": "显示整段声音",
        "mw.soundEditor.selectionStart": "开始",
        "mw.soundEditor.selectionEnd": "结束",
        "mw.soundEditor.selectionLength": "时长",
        "tw.stereo": "立体声",
        "tw.mono": "单声道",
        "mw.soundEditor.leftChannel": "左",
        "mw.soundEditor.rightChannel": "右",
        "mw.soundEditor.tools": "声音工具",
        "mw.soundEditor.group.edit": "编辑",
        "mw.soundEditor.short.trim": "保留选区",
        "mw.soundEditor.short.snap": "吸附",
        "mw.soundEditor.short.marker": "标记",
        "mw.soundEditor.short.previousMarker": "上一个",
        "mw.soundEditor.short.nextMarker": "下一个",
        "mw.soundEditor.peakLabel": "峰值",
        "mw.soundEditor.peakValue": "{value} 分贝",
        "mw.soundEditor.tooLoud": "音量过大",
        "mw.soundEditor.decrease": "减小{name}",
        "mw.soundEditor.increase": "增大{name}",
        "mw.soundEditor.group.volume": "音量",
        "mw.soundEditor.group.time": "时间",
        "mw.soundEditor.group.effects": "效果",
        "mw.soundEditor.group.mix": "混音",
        "mw.soundEditor.tool.gain": "增益",
        "mw.soundEditor.tool.normalize": "标准化",
        "gui.soundEditor.fadeIn": "淡入",
        "gui.soundEditor.fadeOut": "淡出",
        "gui.soundEditor.mute": "静音",
        "mw.soundEditor.tool.speed": "速度",
        "mw.soundEditor.tool.stretch": "拉伸",
        "mw.soundEditor.tool.pitch": "音高",
        "gui.soundEditor.reverse": "反转",
        "mw.soundEditor.tool.insertSilence": "插入静音",
        "gui.soundEditor.echo": "回声",
        "mw.soundEditor.tool.reverb": "混响",
        "gui.soundEditor.robot": "机器人",
        "mw.soundEditor.tool.lowpass": "低通滤波",
        "mw.soundEditor.tool.highpass": "高通滤波",
        "mw.soundEditor.tool.mix": "混入声音",
        "mw.soundEditor.param.db": "强度",
        "mw.soundEditor.param.target": "最高音量",
        "mw.soundEditor.param.shape": "曲线",
        "mw.soundEditor.param.shapeLinear": "线性",
        "mw.soundEditor.param.shapeSmooth": "平滑",
        "mw.soundEditor.param.percent": "速度",
        "mw.soundEditor.param.length": "时长",
        "mw.soundEditor.param.semitones": "半音",
        "mw.soundEditor.param.seconds": "持续时间",
        "mw.soundEditor.param.delay": "延迟",
        "mw.soundEditor.param.feedback": "重复次数",
        "mw.soundEditor.param.size": "空间大小",
        "mw.soundEditor.param.mix": "强度",
        "mw.soundEditor.param.frequency": "截止频率",
        "mw.soundEditor.param.sourceDb": "音量",
        "mw.soundEditor.param.source": "声音",
        "mw.soundEditor.noSources": "为此角色添加另一个声音即可混入。",
        "mw.soundEditor.preview": "预览",
        "mw.soundEditor.apply": "应用",
        "mw.soundEditor.appliesSelection": "仅应用于选区。",
        "mw.soundEditor.appliesWhole": "应用于整段声音。在波形上拖动以选择一部分。",
        "mw.soundEditor.appliesCursor": "在光标处插入。",
        "mw.soundEditor.mixDragHint": "在光标处插入。也可以从列表中拖动声音到波形上。",
        "mw.soundEditor.peak": "峰值 {value} 分贝",
        "mw.soundEditor.clipping": "音量过大，会失真",
        "mw.soundEditor.waveform": "波形",
        "mw.soundEditor.waveformKeys": "使用方向键移动光标，按住 Shift 可选择，按空格键播放或暂停。",
        "mw.soundEditor.sampleRate": "{rate} 千赫",
        "mw.soundEditor.level": "音量",
        "mw.soundEditor.describe.silence": "将音频替换为静音。",
        "mw.soundEditor.describe.reverse": "反向播放音频。",
        "mw.soundEditor.describe.robot": "让人声听起来像机器人。",
    };

function messagesForLocale (locale, hostMessages) {
    const base = Object.assign({}, EN_MESSAGES, hostMessages || {});
    if (typeof locale === 'string' && locale.toLowerCase().indexOf('zh') === 0) {
        return Object.assign(base, ZH_MESSAGES);
    }
    return base;
}

/**
 * Bilup 独立声音编辑器块（从 Bilup/scratch-gui 的声音编辑器完整移植）。
 *
 * 与宿主通过 WAV 双向同步：
 *  - 挂载 / soundKey 变化 / rw:sound-updated：getStudioWav() -> ArrayBuffer -> decodeAudioData -> AudioBuffer
 *  - 用户编辑后容器 encodeClip 产出 WAV -> onExportWav -> applyStudioWav(wav) 回写宿主
 *
 * 主题：跟随宿主深浅色，向波形区注入对应的 CSS 变量，避免浅色模式下出现深色块。
 * 翻译：内置中英字典 + IntlProvider，动态跟随宿主语言。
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
        this.handleSoundUpdated = this.handleSoundUpdated.bind(this);
        this._ctx = null;
    }

    componentDidMount () {
        this._alive = true;
        this.loadWav();
        // Scratch 原生编辑 / 切换卡片后宿主会广播；实时重新读取当前选中声音。
        window.addEventListener('rw:sound-updated', this.handleSoundUpdated);
    }

    componentDidUpdate (prevProps) {
        if (prevProps.soundKey !== this.props.soundKey) {
            // 切换卡片：先清空上一条声音的 buffer，杜绝旧波形残留；loadWav 里
            // 的 key 校验会丢弃仍在飞行的旧 decode 结果，只采纳当前卡片。
            this.setState({audioBuffer: null, error: null});
            this.loadWav();
        }
    }

    componentWillUnmount () {
        this._alive = false;
        window.removeEventListener('rw:sound-updated', this.handleSoundUpdated);
    }

    handleSoundUpdated () {
        // 自己回写时避免把同一份音频再读回来形成回环。
        if (this._exporting) return;
        this.loadWav();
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
            this._exporting = true;
            const r = this.props.applyStudioWav(wav);
            Promise.resolve(r).then(() => { this._exporting = false; }).catch(() => { this._exporting = false; });
        }
    }

    render () {
        const {audioBuffer, sampleRate} = this.state;
        const {theme, name, soundKey, intl} = this.props;
        const hostTheme = theme && typeof theme.isDark === 'function'
            ? (theme.isDark() ? 'dark' : 'light')
            : (theme && theme.theme === 'dark' ? 'dark' : 'light');
        const locale = intl && intl.locale ? intl.locale : 'en';
        const messages = messagesForLocale(locale, intl && intl.messages);
        // 波形颜色走 CSS 变量，随宿主主题切换，避免浅色模式出现深色块。
        const waveVars = hostTheme === 'dark'
            ? {'--sound-wave': '#a98bf0', '--sound-axis': 'rgba(255, 255, 255, 0.16)'}
            : {'--sound-wave': '#7b3fbf', '--sound-axis': 'rgba(0, 0, 0, 0.16)'};
        return (
            <IntlProvider key={locale + '-' + hostTheme} locale={locale} defaultLocale="en" messages={messages}>
                <div
                    className={'bilup-sound-studio bilup-sound-' + hostTheme}
                    style={Object.assign({width: '100%', height: '100%', minHeight: 320}, waveVars)}
                >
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
            </IntlProvider>
        );
    }
}

BilupSoundStudio.propTypes = {
    getStudioWav: PropTypes.func,
    applyStudioWav: PropTypes.func,
    soundKey: PropTypes.string,
    name: PropTypes.string,
    sampleRate: PropTypes.number,
    theme: PropTypes.object,
    intl: PropTypes.object
};

export default injectIntl(BilupSoundStudio);
