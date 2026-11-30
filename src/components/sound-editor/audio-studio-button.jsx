import React from 'react';
import PropTypes from 'prop-types';
import {defineMessages, injectIntl, intlShape} from 'react-intl';

import studioHtml from 'scratch-audio/src/studio';
import BilupSoundStudio from '../../lib/bilup-sound-editor/bilup-sound-studio.jsx';
import styles from './audio-studio-button.css';

// Bilup 组织的官方在线编辑器（声音编辑器选项「Bilup」选中后打开的编辑器）。
// 该地址为 Bilup 组织 (github.com/Bilup) 部署的在线编辑器，内含其官方声音编辑器。
// Bilup 组织编辑器的离线本地副本（随本站在 /bilup-editor/ 部署，断网可用），
// 取代此前的在线 iframe https://com.bilup.org/editor。
const BILUP_EDITOR_URL = '/bilup-editor/index.html';

const messages = defineMessages({
    selectEditor: {
        id: 'gui.soundEditor.studio.selectEditor',
        defaultMessage: 'Edit the current sound in Scratch, Bilup, Pulsegrid or Sonora',
        description: 'Tooltip on the audio editor selector dropdown'
    },
    editorAriaLabel: {
        id: 'gui.soundEditor.studio.editorAriaLabel',
        defaultMessage: 'Audio editor',
        description: 'aria-label on the audio editor selector'
    },
    scratch: {
        id: 'gui.soundEditor.studio.scratch',
        defaultMessage: 'Scratch',
        description: 'Label for the built-in Scratch audio editor'
    },
    bilup: {
        id: 'gui.soundEditor.studio.bilup',
        defaultMessage: 'Bilup',
        description: 'Label for the Bilup audio engine'
    },
    pulsegrid: {
        id: 'gui.soundEditor.studio.pulsegrid',
        defaultMessage: 'Pulsegrid',
        description: 'Label for the Pulsegrid audio editor'
    },
    sonora: {
        id: 'gui.soundEditor.studio.sonora',
        defaultMessage: 'Sonora',
        description: 'Label for the Sonora audio editor'
    },
    studioIframeTitle: {
        id: 'gui.soundEditor.studio.iframeTitle',
        defaultMessage: 'Audio Studio',
        description: 'title attribute of the embedded audio studio iframe'
    }
});

/**
 * Convert an ArrayBuffer to base64 without overflowing the call stack on big files.
 */
function arrayBufferToBase64 (ab) {
    try {
        var bytes = new Uint8Array(ab);
        var binary = '';
        var chunk = 0x8000;
        for (var i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(binary);
    } catch (e) {
        return '';
    }
}

/**
 * Inject the current Scratch sound + host theme + host language as seeds directly into
 * the Studio srcDoc. The Studio script (and each embedded editor iframe) reads
 * window.__RW_SEED_WAV__ / __RW_SEED_THEME__ / __RW_SEED_LANG__ synchronously at startup.
 */
function buildSeededDoc (wav, hostTheme, hostLang) {
    if (!wav && !hostTheme && !hostLang) return studioHtml;
    try {
        var seeds = [];
        if (wav) {
            var b64 = wav instanceof ArrayBuffer || ArrayBuffer.isView(wav)
                ? arrayBufferToBase64(wav instanceof ArrayBuffer ? wav : wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength))
                : '';
            if (b64) seeds.push('window.__RW_SEED_WAV__=' + JSON.stringify(b64) + ';');
        }
        if (hostTheme) {
            seeds.push('window.__RW_SEED_THEME__=' + JSON.stringify(hostTheme) + ';');
        }
        if (hostLang) {
            seeds.push('window.__RW_SEED_LANG__=' + JSON.stringify(hostLang) + ';');
        }
        if (!seeds.length) return studioHtml;
        var seed = '<script>' + seeds.join('') + '<\/script>';
        // Place the seed before the first <script> so the Studio bridge sees it.
        return studioHtml.replace('<script>', seed + '<script>');
    } catch (e) {
        return studioHtml;
    }
}

// Derive the editor language ('zh' | 'en') from react-intl locale (zh-cn, zh-CN, ...).
function localeToLang (locale) {
    return typeof locale === 'string' && locale.toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
}

/**
 * 声音效果控制行里的「编辑器选择」下拉框（Scratch / Bilup / Pulsegrid / Sonora）。
 * - 常驻显示：无论 Scratch 原生还是外部编辑器，都能随时切换（行内控件，不遮挡文字）
 * - 选 Scratch：关闭嵌入式编辑器，回到 Scratch 原生波形编辑
 * - 选 Bilup / Pulsegrid / Sonora：在左侧声音面板内嵌显示对应编辑器（不遮挡右侧舞台）
 * - 打开时把当前 Scratch 声音 + 宿主主题以「内联种子」写进 Studio srcDoc，启动即加载
 * - 编辑后回传 WAV 写回 Scratch（双向同步）；Scratch 原生编辑后广播刷新 Studio
 * - Studio 内下拉框选 Scratch 会回传 studio:close，这里同步复位
 * - Bilup 模式：在左侧声音面板内嵌 Bilup 组织的官方在线编辑器
 *   (https://com.bilup.org/editor)，即下拉框选中「Bilup」后打开的编辑器
 */
const STUDIO_MODES = ['scratch', 'bilup', 'pulsegrid', 'sonora'];

class AudioStudioButton extends React.Component {
    constructor (props) {
        super(props);
        // RW: 恢复上次选择的音乐编辑器，刷新/下次打开时直接进入该编辑器，
        // 不再总是回到默认 Scratch。与造型侧 rw_paint_mode 呼应。
        var savedMode = 'scratch';
        try {
            var sm = localStorage.getItem('rw_sound_mode');
            if (STUDIO_MODES.indexOf(sm) >= 0) savedMode = sm;
        } catch (e) { /* ignore */ }
        this.state = {mode: savedMode, seededDoc: null, docVersion: 0, keySound: props.soundKey || ''};
        this.handleModeChange = this.handleModeChange.bind(this);
        this.handleMessage = this.handleMessage.bind(this);
        this.pushCurrentSound = this.pushCurrentSound.bind(this);
        this.frameRef = null;
    }

    _persistMode (mode) {
        try { localStorage.setItem('rw_sound_mode', mode); } catch (e) { /* ignore */ }
    }

    componentDidMount () {
        window.addEventListener('message', this.handleMessage);
        // Scratch 原生声音被编辑（效果/裁剪等）时，把最新 WAV 推给已打开的 Studio，
        // 实现 Scratch -> Studio 方向实时同步。Studio 自己回写时由 _applying 抑制回环。
        window.addEventListener('rw:sound-updated', this.pushCurrentSound);
    }

    componentDidUpdate (prevProps, prevState) {
        // 切换声音卡片：Scratch 一次只编辑一条声音，切换后编辑器必须换成新卡片的声音，
        // 并且之前加载的那条要消失（不能累积）。父组件不会重建本组件，iframe 会残留旧声音。
        // 做法：用当前卡片声音重新构造 srcDoc，并递增 docVersion 作为 iframe 的 key，
        // 强制 React 卸载旧 iframe、挂载全新 Studio 实例 —— 旧音频随之彻底清除。
        const currKey = this.props.soundKey || '';
        const prevKey = prevProps.soundKey || '';
        const currTheme = this.props.theme;
        const prevTheme = prevProps.theme;
        const themeChanged = currTheme !== prevTheme && this.state.mode !== 'scratch';
        if (currKey !== prevKey || themeChanged) {
            if (this.state.mode === 'scratch' && currKey === prevKey) {
                // 只主题变了且没打开 Studio —— 没什么好推的
                return;
            }
            if (currKey !== prevKey && this.state.mode === 'scratch') {
                // 编辑器没打开，只记录新 key，下次打开时用当前声音。
                this.setState({keySound: currKey});
                return;
            }
            const apply = wav => {
                this.setState(prev => ({
                    keySound: currKey,
                    seededDoc: buildSeededDoc(wav, this._getHostTheme(), this._getLang()),
                    docVersion: prev.docVersion + 1
                }), () => {
                    this._syncLookAndFeel();
                    this.postToStudio({type: 'studio:mode', mode: this.state.mode});
                });
            };
            // getStudioWav 此时已指向新选中的卡片，取它的音频作为新 seed。
            const promise = this.props.getStudioWav ? this.props.getStudioWav() : null;
            if (promise && typeof promise.then === 'function') {
                promise.then(apply).catch(() => apply(null));
            } else {
                apply(null);
            }
        } else {
            // 语言单独变化：不重建 iframe（避免打断编辑），直接把新语言推给已打开的
            // Studio / 子编辑器。这样切换宿主语言时两个新编辑器即时跟随。
            const prevLang = localeToLang(prevProps.intl && prevProps.intl.locale);
            const currLang = this._getLang();
            if (prevLang !== currLang && this.state.mode !== 'scratch') {
                this._syncLookAndFeel();
            }
        }
    }

    componentWillUnmount () {
        window.removeEventListener('message', this.handleMessage);
        window.removeEventListener('rw:sound-updated', this.pushCurrentSound);
    }

    _getHostTheme () {
        const t = this.props.theme;
        if (t && typeof t.isDark === 'function') return t.isDark() ? 'dark' : 'light';
        if (t && typeof t.theme === 'string') return t.theme === 'dark' ? 'dark' : 'light';
        return 'light';
    }

    // Current editor language, derived from react-intl locale. Drives both the
    // seed (before iframe scripts run) and the live postMessage sync.
    _getLang () {
        return localeToLang(this.props.intl && this.props.intl.locale);
    }

    // Push theme + language to the shell; the shell relays theme to its child
    // editors and the child i18n runtimes listen for studio:set-lang directly.
    _syncLookAndFeel () {
        this.postToStudio({type: 'studio:theme', theme: this._getHostTheme()});
        this.postToStudio({type: 'studio:set-lang', lang: this._getLang()});
    }

    postToStudio (msg) {
        if (this.frameRef && this.frameRef.contentWindow) {
            try {
                this.frameRef.contentWindow.postMessage(msg, '*');
            } catch (e) {
                // ignore
            }
        }
    }

    handleMessage (event) {
        const d = event.data;
        if (!d || typeof d !== 'object') return;
        if (!this.frameRef || event.source !== this.frameRef.contentWindow) return;
        if (d.type === 'studio:close') {
            this._persistMode('scratch');
            this.setState({mode: 'scratch', seededDoc: null});
        } else if (d.type === 'studio:ready') {
            // Seed is already embedded in the srcDoc; still push once to cover
            // the case where the user edited Scratch sound before Studio finished loading.
            this.pushCurrentSound();
            this.postToStudio({type: 'studio:mode', mode: this.state.mode});
            this._syncLookAndFeel();
        } else if (d.type === 'studio:mode') {
            if (STUDIO_MODES.indexOf(d.mode) >= 0) {
                // Internal dropdown changed; keep srcDoc stable so the embedded seed stays valid.
                this._persistMode(d.mode);
                this.setState({mode: d.mode});
            }
        } else if (d.type === 'studio:wav-update') {
            if (d.wav && this.props.applyStudioWav) {
                // 标记「正在应用 Studio 回写」，避免 submitNewSamples 发出的
                // rw:sound-updated 事件把同一份音频再推回 Studio 形成回环。
                this._applying = true;
                const result = this.props.applyStudioWav(d.wav);
                Promise.resolve(result).then(() => {
                    setTimeout(() => { this._applying = false; }, 0);
                }).catch(() => { this._applying = false; });
            }
        }
    }

    pushCurrentSound () {
        // 仅在嵌入式 Studio 打开、且不是正在应用其回写时推送。
        // bilup 模式加载的是 Bilup 组织在线编辑器，不通过 postMessage 接收内置 Studio 种子。
        if (this._applying || this.state.mode === 'scratch' || this.state.mode === 'bilup') return;
        if (!this.props.getStudioWav) return;
        const promise = this.props.getStudioWav();
        if (!promise || typeof promise.then !== 'function') return;
        promise.then(wav => {
            if (wav) {
                this.postToStudio({type: 'studio:load-wav', wav, name: 'scratch-sound.wav'});
            }
        }).catch(() => {});
    }

    handleModeChange (event) {
        const mode = event.target.value;
        // 选 Scratch：回到 Scratch 原生波形编辑器，关闭嵌入式编辑器
        if (mode === 'scratch') {
            this._persistMode('scratch');
            this.setState({mode: 'scratch', seededDoc: null});
            return;
        }
        // 选 Bilup：打开 Bilup 组织的官方在线编辑器（不使用内联 studioHtml，
        // 而是让 iframe 直接加载 Bilup 编辑器地址）。
        if (mode === 'bilup') {
            this._persistMode('bilup');
            this.setState(prev => ({
                mode: 'bilup',
                seededDoc: null,
                docVersion: prev.docVersion + 1
            }));
            return;
        }
        // Build the seeded srcDoc from the CURRENT Scratch sound before mounting
        // the iframe, so the very first script run has the audio + theme available.
        // Increment docVersion so every "enter" mounts a brand-new Studio instance
        // carrying only the current sound card's audio (previous one is gone).
        const apply = wav => {
            this._persistMode(mode);
            this.setState(prev => ({
                mode,
                keySound: this.props.soundKey || '',
                seededDoc: buildSeededDoc(wav, this._getHostTheme(), this._getLang()),
                docVersion: prev.docVersion + 1
            }), () => {
                this.postToStudio({type: 'studio:mode', mode});
                this._syncLookAndFeel();
            });
        };
        const promise = this.props.getStudioWav ? this.props.getStudioWav() : null;
        if (promise && typeof promise.then === 'function') {
            promise.then(apply).catch(() => apply(null));
        } else {
            apply(null);
        }
    }

    render () {
        const mode = this.state.mode;
        const embedded = mode !== 'scratch';
        const doc = this.state.seededDoc || studioHtml;
        const intl = this.props.intl;
        // 内联兜底样式：即使 CSS module 类名缺失，下拉框也一定可见（用户反馈"根本不显示"）。
        // 关键：.embed 是 position:absolute; inset:0; z-index:40，会把普通流里的 select
        // 整个盖住。这里必须让 select 自身抬升到 z-index 41 才能浮在打开的音乐编辑器之上，
        // 保证任何模式下都能切换编辑器。否则一进入 Bilup 等嵌入式编辑器下拉框就消失。
        // Pulsegrid/Sonora 内部已有一栏编辑器切换（toolSel），外层浮动下拉框在
        // 这两个模式下隐藏，避免重复；Scratch/Bilup 没有内部切换栏，保留浮动下拉框。
        const outerSelectVisible = mode === 'scratch' || mode === 'bilup';
        const selectStyle = {
            position: 'relative',
            zIndex: 41,
            display: outerSelectVisible ? 'inline-block' : 'none',
            flex: '0 0 auto',
            alignSelf: 'center',
            maxWidth: 'none',
            minWidth: 88,
            padding: '2px 4px',
            fontSize: '0.7rem',
            lineHeight: 1.2,
            color: this._getHostTheme() === 'dark' ? '#e8eaec' : '#20242a',
            background: this._getHostTheme() === 'dark' ? '#2b2c2e' : '#ffffff',
            border: '1px solid rgba(127,127,127,.6)',
            borderRadius: 4,
            cursor: 'pointer',
            outline: 'none'
        };
        const embedStyle = {background: this._getHostTheme() === 'dark' ? '#1a1c1f' : '#ffffff'};
        return (
            <React.Fragment>
                <select
                    className={styles.studioSelect}
                    style={selectStyle}
                    value={mode}
                    title={intl.formatMessage(messages.selectEditor)}
                    aria-label={intl.formatMessage(messages.editorAriaLabel)}
                    onChange={this.handleModeChange}
                >
                    <option value="scratch">{intl.formatMessage(messages.scratch)}</option>
                    <option value="bilup">{intl.formatMessage(messages.bilup)}</option>
                    <option value="pulsegrid">{intl.formatMessage(messages.pulsegrid)}</option>
                    <option value="sonora">{intl.formatMessage(messages.sonora)}</option>
                </select>
                {mode === 'bilup' ? (
                    <div className={styles.embed} style={embedStyle}>
                        <BilupSoundStudio
                            getStudioWav={this.props.getStudioWav}
                            applyStudioWav={this.props.applyStudioWav}
                            soundKey={this.props.soundKey}
                            name={this.props.name}
                            theme={this.props.theme}
                        />
                    </div>
                ) : embedded ? (
                    <div className={styles.embed} style={embedStyle}>
                        <iframe
                            key={this.state.docVersion}
                            ref={ref => {
                                this.frameRef = ref;
                            }}
                            className={styles.frame}
                            title={intl.formatMessage(messages.studioIframeTitle)}
                            srcDoc={doc}
                            onLoad={() => {
                                this.postToStudio({type: 'studio:mode', mode});
                                this._syncLookAndFeel();
                            }}
                        />
                    </div>
                ) : null}
            </React.Fragment>
        );
    }
}

AudioStudioButton.propTypes = {
    getStudioWav: PropTypes.func,
    applyStudioWav: PropTypes.func,
    soundKey: PropTypes.string,
    name: PropTypes.string,
    theme: PropTypes.object,
    intl: intlShape
};

export default injectIntl(AudioStudioButton);
