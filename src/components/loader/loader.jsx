import React from 'react';
import {FormattedMessage, injectIntl, intlShape, defineMessages} from 'react-intl';
import {connect} from 'react-redux';
import classNames from 'classnames';
import PropTypes from 'prop-types';
import bindAll from 'lodash.bindall';
import styles from './loader.css';
import {Github, Puzzle, Image as ImageIcon, Music2, Boxes} from 'lucide-react';
import {getLoaderSettings, subscribeToLoaderSettings} from '../../lib/mw/loader-settings';
import {GITHUB_URL} from '../../lib/constants/brand.js';
import {getIsLoadingWithId} from '../../reducers/project-state';
import {RJ_ASSET_PHASE_END} from '../../lib/rj/progress.js';
import topBlock from './top-block.svg';
import middleBlock from './middle-block.svg';
import bottomBlock from './bottom-block.svg';

const mainMessages = {
    'gui.loader.headline': (
        <FormattedMessage
            defaultMessage="Loading Project"
            description="Main loading message"
            id="gui.loader.headline"
        />
    ),
    'gui.loader.creating': (
        <FormattedMessage
            defaultMessage="Creating Project"
            description="Main creating message"
            id="gui.loader.creating"
        />
    )
};

const messages = defineMessages({
    projectData: {
        defaultMessage: 'Loading project …',
        description: 'Appears when loading project data, but not assets yet',
        id: 'tw.loader.projectData'
    },
    downloadingAssets: {
        defaultMessage: 'Downloading assets ({complete}/{total}) …',
        description: 'Appears when loading project assets from a project on a remote website',
        id: 'tw.loader.downloadingAssets'
    },
    loadingAssets: {
        defaultMessage: 'Loading assets ({complete}/{total}) …',
        description: 'Appears when loading project assets from a project file on the user\'s computer',
        id: 'tw.loader.loadingAssets'
    }
});

/**
 * .rj 的阶段文案与百分比都在 src/lib/rj/progress.js 里定义，
 * 这里只负责把 redux 里的进度画出来。
 */
const RJ_PHASE_END = RJ_ASSET_PHASE_END;

const randomMessages = [
    'Also try TurboWarp!',
    'Also try MistWarp!',
    'Also try Bilup!',
    'Also try 02Engine!',
    'Also try AstraEditor!'
];

const DEFAULT_TYPE_STRING = "['‐'⟨";

class LoaderComponent extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleAssetProgress',
            'handleProjectLoaded',
            'barInnerRef',
            'messageRef',
            'percentRef'
        ]);
        this.barInnerEl = null;
        this.messageEl = null;
        this.percentEl = null;
        this.ignoreProgress = false;
        this.settings = getLoaderSettings();
        // 优先使用设置里填写的自定义名言，留空时回退到内置 "Also try X!"
        const quotePool = (Array.isArray(this.settings.customQuotes) && this.settings.customQuotes.length > 0) ?
            this.settings.customQuotes : randomMessages;
        this.randomMessage = quotePool[Math.floor(Math.random() * quotePool.length)];
        this._mounted = false;
        // .rj 的 json 分片阶段已经走到的百分比；之后的 VM 资源加载从这里续到 ASSET_PHASE_END
        this.rjBase = 0;

        this.typingTexts = this.getTypingTexts();
        this.textIndex = 0;
        this.state = {
            displayText: ''
        };
        this.typingInterval = null;
        this.unsubscribe = null;
        this.lastUpdateTime = Date.now();
        this.currentIndex = 0;
    }

    componentDidMount () {
        this._mounted = true;
        if (this.props.vm) {
            this.handleAssetProgress(
                this.props.vm.runtime.finishedAssetRequests,
                this.props.vm.runtime.totalAssetRequests
            );
            this.props.vm.on('ASSET_PROGRESS', this.handleAssetProgress);
            this.props.vm.runtime.on('PROJECT_LOADED', this.handleProjectLoaded);
        }
        this.unsubscribe = subscribeToLoaderSettings(this.handleSettingsChange);
        if (this.settings.showTypewriter) {
            this.startTyping();
        }
        this.applyLoadingProgress(this.props.loadingProgress);
    }

    componentDidUpdate (prevProps) {
        if (this.props.loadingProgress !== prevProps.loadingProgress) {
            this.applyLoadingProgress(this.props.loadingProgress);
        }
    }

    componentWillUnmount () {
        this._mounted = false;
        if (this.props.vm) {
            this.props.vm.off('ASSET_PROGRESS', this.handleAssetProgress);
            this.props.vm.runtime.off('PROJECT_LOADED', this.handleProjectLoaded);
        }
        if (this.typingInterval) {
            clearInterval(this.typingInterval);
        }
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
    }

    getTypingTexts () {
        const custom = this.settings.customTypewriter;
        return (Array.isArray(custom) && custom.length > 0) ? custom : [DEFAULT_TYPE_STRING];
    }

    handleSettingsChange = settings => {
        this.settings = settings;
        if (!this._mounted) return;
        if (settings.showTypewriter) {
            this.startTyping();
        } else {
            if (this.typingInterval) {
                clearInterval(this.typingInterval);
                this.typingInterval = null;
            }
            this.setState({displayText: ''});
        }
    };

    startTyping = () => {
        if (this.typingInterval) {
            clearInterval(this.typingInterval);
        }

        this.typingTexts = this.getTypingTexts();
        this.textIndex = 0;
        this.currentIndex = 0;
        this.lastUpdateTime = Date.now();
        if (this._mounted) {
            this.setState({displayText: ''});
        }

        this.typingInterval = setInterval(() => {
            if (!this._mounted) {
                clearInterval(this.typingInterval);
                return;
            }

            const currentText = this.typingTexts[this.textIndex] || '';
            const now = Date.now();
            if (now - this.lastUpdateTime > 3000) {
                this.setState({displayText: currentText});
                this.currentIndex = currentText.length;
                return;
            }

            if (this.currentIndex <= currentText.length) {
                this.setState({displayText: currentText.substring(0, this.currentIndex)});
                this.lastUpdateTime = now;
                this.currentIndex++;
            } else {
                this.setState({displayText: currentText});
                setTimeout(() => {
                    if (!this._mounted) return;
                    this.textIndex = (this.textIndex + 1) % this.typingTexts.length;
                    this.currentIndex = 0;
                    this.lastUpdateTime = Date.now();
                    this.setState({displayText: ''});
                }, 1000);
            }
        }, 150);
    };

    /**
     * 把 redux 里的加载进度反映到界面上。
     * @param {object} progress loadingProgress reducer 的 state
     */
    applyLoadingProgress (progress) {
        if (!progress || this.ignoreProgress) return;
        if (progress.detail && this.messageEl) {
            this.messageEl.textContent = progress.detail;
        }
        if (typeof progress.percent === 'number') {
            this.rjBase = progress.percent;
            this.setBar(progress.percent);
        }
    }

    setBar (percent) {
        const clamped = Math.max(0, Math.min(100, percent));
        if (this.barInnerEl) this.barInnerEl.style.width = `${clamped}%`;
        if (this.percentEl) this.percentEl.textContent = `${Math.round(clamped)}%`;
    }

    handleAssetProgress (finished, total) {
        if (this.ignoreProgress || !this.barInnerEl || !this.messageEl) {
            return;
        }

        if (total === 0) {
            this.setBar(this.rjBase || 0);
            this.messageEl.textContent = this.props.intl.formatMessage(messages.projectData);
        } else {
            // .rj 的 json 阶段已经占到 rjBase，剩下的区间由真实的素材加载进度填满
            const base = this.rjBase || 0;
            const ratio = Math.max(0, Math.min(1, finished / total));
            this.setBar(base + (ratio * (RJ_PHASE_END - base)));
            const message = this.props.isRemote ? messages.downloadingAssets : messages.loadingAssets;
            this.messageEl.textContent = this.props.intl.formatMessage(message, {
                complete: finished,
                total
            });
        }
    }
    handleProjectLoaded () {
        if (this.ignoreProgress || !this.barInnerEl || !this.messageEl) {
            return;
        }

        this.ignoreProgress = true;
        this.setBar(100);
        const zh = this.props.locale === 'zh-cn';
        this.messageEl.textContent = zh ? '作品载入完成。' : 'Project loaded.';
        this.props.vm.runtime.resetProgress();
    }
    barInnerRef (barInner) {
        this.barInnerEl = barInner;
    }
    messageRef (message) {
        this.messageEl = message;
    }
    percentRef (percent) {
        this.percentEl = percent;
    }

    /**
     * .rj / .rj2 分片加载的「紧凑模式」：名称表读完后整屏遮罩变透明，
     * 只保留右上角进度弹窗，并在编辑器区域提前显示角色 / 造型 / 音乐 / 积木占位框。
     * 这些占位框随本次加载结束（Loader 卸载）自动消失。
     */
    renderCompact () {
        const {loadingProgress, locale} = this.props;
        const data = (loadingProgress && loadingProgress.rjData) || {};
        const phase = loadingProgress ? loadingProgress.phase : null;
        const detail = loadingProgress ? loadingProgress.detail : null;
        const percent = loadingProgress && typeof loadingProgress.percent === 'number' ?
            loadingProgress.percent : this.rjBase;
        const zh = locale === 'zh-cn';
        const spriteNames = Array.isArray(data.spriteNames) ? data.spriteNames : [];

        // 角色占位框（含已读到的名称、造型/背景、声音计数）
        const spritePlaceholders = spriteNames.map((s, i) => {
            const item = (s && typeof s === 'object') ? s : {name: String(s)};
            const isStage = !!item.isStage;
            return (
                <div className={styles.phSprite} key={`sp-${i}`}>
                    <div className={styles.phSpriteIcon}><Puzzle size={22} /></div>
                    <div className={styles.phSpriteMeta}>
                        <span className={styles.phSpriteName}>{item.name || (zh ? '角色' : 'Sprite')}</span>
                        <span className={styles.phSpriteSub}>
                            {isStage ? (zh ? '舞台' : 'Stage') : (zh ? '角色' : 'Sprite')}
                            {(item.costumeCount || item.backdropCount) ?
                                ` · ${zh ? '造型' : 'costume'} ${item.costumeCount || 0}` : ''}
                            {item.soundCount ? ` · ${zh ? '声音' : 'sound'} ${item.soundCount}` : ''}
                        </span>
                    </div>
                    <div className={styles.phShimmer} />
                </div>
            );
        });

        // 造型 / 背景占位框
        const backdrops = Array.isArray(data.backdrops) ? data.backdrops : [];
        const costumes = Array.isArray(data.costumes) ? data.costumes : [];
        const visuals = backdrops.concat(costumes);
        const visualPlaceholders = visuals.map((name, i) => (
            <div className={styles.phThumb} key={`v-${i}`} title={name}>
                <ImageIcon size={20} />
                <span className={styles.phThumbLabel}>{name}</span>
            </div>
        ));

        // 声音占位框
        const sounds = Array.isArray(data.sounds) ? data.sounds : [];
        const soundPlaceholders = sounds.map((name, i) => (
            <div className={styles.phSound} key={`s-${i}`} title={name}>
                <Music2 size={16} />
                <span className={styles.phSoundLabel}>{name}</span>
            </div>
        ));

        // 积木链灰色占位 + 积木数量提示（BLOCKS / WRITING_TO_EDITOR 阶段）
        const showBlocks = phase === 'blocks' || phase === 'writingToEditor' ||
            typeof data.blockCount === 'number';
        const blockCount = data.blockCount || 0;
        const loadedFiles = data.loadedBlockFiles || 0;
        const done = data.done;
        const total = data.total;
        const chainLines = Math.min(4, Math.max(1, spriteNames.length || 1));

        return (
            <div className={classNames(styles.compactRoot, {
                [styles.fullscreen]: this.props.isFullScreen
            })}>
                {/* 右上角进度弹窗 */}
                <div className={styles.compactToast}>
                    <div className={styles.compactToastHead}>
                        <Boxes size={16} className={styles.compactToastIcon} />
                        <span className={styles.compactToastTitle}>
                            {zh ? '正在载入作品' : 'Loading project'}
                        </span>
                        <span
                            className={styles.compactToastPercent}
                            ref={this.percentRef}
                        >{Math.round(percent)}%</span>
                    </div>
                    <div className={styles.compactBarOuter}>
                        <div
                            className={styles.compactBarInner}
                            ref={this.barInnerRef}
                            style={{width: `${Math.max(0, Math.min(100, percent))}%`}}
                        />
                    </div>
                    <div className={styles.compactToastDetail} ref={this.messageRef}>
                        {detail || (zh ? '正在准备…' : 'Preparing…')}
                    </div>
                </div>

                {/* 编辑器区域：角色 / 造型 / 音乐占位框（半透明，不拦截交互） */}
                {(spritePlaceholders.length > 0 || visualPlaceholders.length > 0 ||
                    soundPlaceholders.length > 0 || showBlocks) ? (
                    <div className={styles.phPanel}>
                        {spritePlaceholders.length > 0 && (
                            <div className={styles.phSection}>
                                <div className={styles.phSectionTitle}>
                                    <Puzzle size={14} /> {zh ? '角色' : 'Sprites'}
                                </div>
                                <div className={styles.phSpriteList}>{spritePlaceholders}</div>
                            </div>
                        )}
                        {visualPlaceholders.length > 0 && (
                            <div className={styles.phSection}>
                                <div className={styles.phSectionTitle}>
                                    <ImageIcon size={14} /> {zh ? '造型 / 背景' : 'Costumes / Backdrops'}
                                </div>
                                <div className={styles.phThumbRow}>{visualPlaceholders}</div>
                            </div>
                        )}
                        {soundPlaceholders.length > 0 && (
                            <div className={styles.phSection}>
                                <div className={styles.phSectionTitle}>
                                    <Music2 size={14} /> {zh ? '声音' : 'Sounds'}
                                </div>
                                <div className={styles.phSoundRow}>{soundPlaceholders}</div>
                            </div>
                        )}
                        {showBlocks && (
                            <div className={styles.phSection}>
                                <div className={styles.phSectionTitle}>
                                    <Boxes size={14} /> {zh ? '积木' : 'Blocks'}
                                    <span className={styles.phBlockBadge}>
                                        {zh ? '共 ' : ''}{blockCount}{zh ? ' 个积木' : ' blocks'}
                                        {loadedFiles ? ` · ${loadedFiles} ${zh ? '份' : 'files'}` : ''}
                                        {(typeof done === 'number' && typeof total === 'number') ?
                                            ` · ${done}/${total}` : ''}
                                    </span>
                                </div>
                                <div className={styles.phChainWrap}>
                                    {Array.from({length: chainLines}).map((_, i) => (
                                        <div className={styles.phChain} key={`c-${i}`}>
                                            <span className={styles.phChainHat} />
                                            <span className={styles.phChainBar} />
                                            <span className={styles.phChainBarShort} />
                                        </div>
                                    ))}
                                </div>
                                <div className={styles.phBlockHint}>
                                    {zh ? '正在分片多线程载入积木，载入完成后占位将自动消失…' :
                                        'Loading blocks in parallel — placeholders disappear when done…'}
                                </div>
                            </div>
                        )}
                    </div>
                ) : null}
            </div>
        );
    }

    render () {
        const lp = this.props.loadingProgress;
        if (lp && lp.source === 'rj' && lp.compact) {
            return this.renderCompact();
        }
        const body = (
            <div className={styles.container}>
                {this.settings.showTypewriter ? (
                    <div
                        className={styles.typingText}
                        style={{
                            color: '#ffffff',
                            fontSize: '24px',
                            fontWeight: 'bold',
                            minHeight: '30px',
                            letterSpacing: '2px',
                            marginBottom: '15px',
                            display: 'block',
                            zIndex: 100
                        }}
                    >
                        {this.state.displayText}
                    </div>
                ) : null}

                {this.settings.showAnimation ? (
                    <div className={styles.blockAnimation}>
                        <img
                            className={styles.topBlock}
                            src={topBlock}
                            draggable={false}
                        />
                        <img
                            className={styles.middleBlock}
                            src={middleBlock}
                            draggable={false}
                        />
                        <img
                            className={styles.bottomBlock}
                            src={bottomBlock}
                            draggable={false}
                        />
                    </div>
                ) : null}

                {this.settings.showTitle ? (
                    <div className={styles.title}>
                        {mainMessages[this.props.messageId]}
                    </div>
                ) : null}

                <div
                    className={styles.message}
                    hidden={!this.settings.showStatus}
                    ref={this.messageRef}
                />

                <div
                    className={styles.barRow}
                    hidden={!this.settings.showProgress}
                >
                    <div className={styles.barOuter}>
                        <div
                            className={styles.barInner}
                            ref={this.barInnerRef}
                        >
                            <div className={styles.barShimmer} />
                        </div>
                    </div>
                    <span
                        className={styles.percentText}
                        ref={this.percentRef}
                    />
                </div>

                {this.settings.showQuotes ? (
                    <div className={styles.randomMessage}>
                        {this.randomMessage}
                    </div>
                ) : null}

                {this.settings.showGithub ? (
                    <a
                        className={styles.githubCta}
                        href={GITHUB_URL}
                        rel="noopener noreferrer"
                        target="_blank"
                    >
                        <Github size={14} />
                        <FormattedMessage
                            defaultMessage="Follow RemixWarp on GitHub"
                            description="Link on the loading screen to the RemixWarp GitHub organisation"
                            id="mw.loader.github"
                        />
                    </a>
                ) : null}
            </div>
        );

        return (
            <div
                className={classNames(styles.background, {
                    [styles.fullscreen]: this.props.isFullScreen
                })}
            >
                {body}
            </div>
        );
    }
}

LoaderComponent.propTypes = {
    intl: intlShape,
    isFullScreen: PropTypes.bool,
    isRemote: PropTypes.bool,
    messageId: PropTypes.string,
    locale: PropTypes.string,
    loadingProgress: PropTypes.shape({
        phase: PropTypes.string,
        detail: PropTypes.string,
        percent: PropTypes.number
    }),
    vm: PropTypes.shape({
        on: PropTypes.func,
        off: PropTypes.func,
        runtime: PropTypes.shape({
            totalAssetRequests: PropTypes.number,
            finishedAssetRequests: PropTypes.number,
            resetProgress: PropTypes.func,
            on: PropTypes.func,
            off: PropTypes.func
        })
    })
};
LoaderComponent.defaultProps = {
    isFullScreen: false,
    messageId: 'gui.loader.headline'
};

const mapStateToProps = state => ({
    isRemote: getIsLoadingWithId(state.scratchGui.projectState.loadingState),
    // localization-hoc 可能还没挂上 locales reducer，做个兜底
    locale: state.locales ? state.locales.locale : 'en',
    loadingProgress: state.scratchGui.loadingProgress || null,
    vm: state.scratchGui.vm
});

export default connect(mapStateToProps)(injectIntl(LoaderComponent));

