import PropTypes from 'prop-types';
import React from 'react';
import {connect} from 'react-redux';
import {defineMessages, FormattedMessage, injectIntl} from 'react-intl';
import bindAll from 'lodash.bindall';
import {
    ChevronDown,
    ChevronRight,
    File,
    FileAudio,
    CircleX,
    AlertTriangle,
    Info,
    Eraser,
    ChevronUp,
    FileCode,
    FileImage,
    FileText,
    Folder,
    FolderOpen,
    Settings,
    Terminal,
    BookOpen,
    ListTree,
    Search,
    Play
} from 'lucide-react';
// FRACTCH：把 Scratch 作品与人类可读文本互相转换（0.7.8 browser 导出）
// convertProject / buildProjectFromBuildDir / toPromiseFs 与 git 工作区共用同一套 API。
import {
    convertProject,
    buildProjectFromBuildDir,
    toPromiseFs,
    checkFractch
} from 'fractch';
import {getReference as getFractchReference, getCompletionSignatures} from '../lib/super-refactor-fractch.js';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import JSZip from '@turbowarp/jszip';
import {closeSuperRefactorModal} from '../reducers/modals';
import {activateTab, BLOCKS_TAB_INDEX} from '../reducers/editor-tab';
import {LoadingState} from '../reducers/project-state';
import Modal from './windowed-modal.jsx';
import Button from '../components/button/button.jsx';
import VM from 'scratch-vm';
import {hasCurrentRJ, getCurrentRJZip, getCurrentRJRaw, getCurrentRJFormat, setCurrentRJ} from '../lib/rj/rj-store.js';
import {mapLimit} from '../lib/rj/rj-shared.js';
import {
    RFD_DEFAULT_TEXT,
    RFD_LEGEND_ITEMS,
    appendRfdFlow,
    clearRfdConnections,
    connectRfdHotspots,
    isRjfFileName,
    renderRfdSvg
} from '../lib/super-refactor-rfd.js';
import './super-refactor-modal.css';

// 超级重构可配置化设置（扩展名 / 外观 / 插件 / 自定义 CSS）
import {
    CONFIG_KEY as SR_CONFIG_KEY,
    UI_I18N as SR_UI_I18N,
    DEFAULT_EXTENSIONS,
    ICON_PRESETS as SR_ICON_PRESETS,
    CSS_PRESETS as SR_CSS_PRESETS,
    BUTTON_PRESETS as SR_BUTTON_PRESETS,
    DIALOG_PRESETS as SR_DIALOG_PRESETS,
    PREVIEW_PRESETS as SR_PREVIEW_PRESETS,
    defaultConfig as srDefaultConfig,
    normalizeConfig as srNormalizeConfig,
    loadConfig as srLoadConfig,
    saveConfig as srSaveConfig,
    findExtension as srFindExtension,
    iconCssValue as srIconCssValue,
    iconDefault as srIconDefault,
    getUiState as srGetUiState,
    extToCode as srExtToCode,
    codeToExt as srCodeToExt
} from '../lib/super-refactor-config.js';
// HCML 本地映射表：不依赖网络服务，直接在浏览器内完成中文标签 -> HTML 的转换
import {hcmlToHtml, TAG_MAP, ATTR_MAP} from '../lib/hcml/hcml-convert.js';

// FRACTCH 默认代码模板含 { } " 等 ICU 特殊字符，不能放进 defineMessages，
// 否则会被 babel-plugin-react-intl 当 ICU 模板解析导致构建失败；作为普通常量处理。
const FRACTCH_DEFAULT_TEXT = 'when flag {\n  say "Hello from FRACTCH!";\n}\n';

// 超级重构窗口的界面文案（走 react-intl，便于翻译）
const messages = defineMessages({
    title: {
        id: 'mw.superRefactor.title',
        defaultMessage: '代码',
        description: 'Title of the super refactor window'
    },
    settingsTitle: {
        id: 'mw.superRefactor.settingsTitle',
        defaultMessage: '超级重构设置',
        description: 'Title of the super refactor settings window'
    },
    fileCount: {
        id: 'mw.superRefactor.fileCount',
        defaultMessage: '共 {count} 个文件',
        description: 'Total number of files in the project'
    },
    filteredFileCount: {
        id: 'mw.superRefactor.filteredFileCount',
        defaultMessage: '{filtered} / {total} 个文件',
        description: 'Number of files matching the search out of the total'
    },
    searchPlaceholder: {
        id: 'mw.superRefactor.searchPlaceholder',
        defaultMessage: '搜索文件...',
        description: 'Placeholder of the file search input'
    },
    clearSearch: {
        id: 'mw.superRefactor.clearSearch',
        defaultMessage: '清除',
        description: 'Button that clears the file search'
    },
    noMatchingFiles: {
        id: 'mw.superRefactor.noMatchingFiles',
        defaultMessage: '没有找到匹配的文件',
        description: 'Shown when the file search has no results'
    },
    createButtonTitle: {
        id: 'mw.superRefactor.createButtonTitle',
        defaultMessage: '在选中文件所在目录新建文件',
        description: 'Tooltip of the new file button'
    },
    refresh: {
        id: 'mw.superRefactor.refresh',
        defaultMessage: '刷新',
        description: 'Button that reloads the file list'
    },
    refreshed: {
        id: 'mw.superRefactor.refreshed',
        defaultMessage: '已刷新！',
        description: 'Status message after refreshing the file list'
    },
    applyToProject: {
        id: 'mw.superRefactor.applyToProject',
        defaultMessage: '应用到作品',
        description: 'Button that applies the edited file to the project'
    },
    cannotApply: {
        id: 'mw.superRefactor.cannotApply',
        defaultMessage: '不可应用',
        description: 'Shown when the current file cannot be applied to the project'
    },
    downloadProject: {
        id: 'mw.superRefactor.downloadProject',
        defaultMessage: '下载项目',
        description: 'Button that downloads the project'
    },
    close: {
        id: 'mw.superRefactor.close',
        defaultMessage: '关闭',
        description: 'Button that closes the super refactor window'
    },
    rename: {
        id: 'mw.superRefactor.rename',
        defaultMessage: '重命名',
        description: 'Context menu item that renames a file'
    },
    typeImage: {
        id: 'mw.superRefactor.typeImage',
        defaultMessage: '图片',
        description: 'File type label for images'
    },
    typeSound: {
        id: 'mw.superRefactor.typeSound',
        defaultMessage: '声音',
        description: 'File type label for sounds'
    },
    typeFile: {
        id: 'mw.superRefactor.typeFile',
        defaultMessage: '文件',
        description: 'File type label for other files'
    },
    modeEdit: {
        id: 'mw.superRefactor.modeEdit',
        defaultMessage: '编辑',
        description: 'Flow chart mode: edit only'
    },
    modePreview: {
        id: 'mw.superRefactor.modePreview',
        defaultMessage: '预览',
        description: 'Flow chart mode: preview only'
    },
    modeEditPreview: {
        id: 'mw.superRefactor.modeEditPreview',
        defaultMessage: '编辑+预览',
        description: 'Flow chart mode: edit and preview side by side'
    },
    showCode: {
        id: 'mw.superRefactor.showCode',
        defaultMessage: '显示代码',
        description: 'Button that switches to the code view'
    },
    showPreview: {
        id: 'mw.superRefactor.showPreview',
        defaultMessage: '显示预览',
        description: 'Button that switches to the preview view'
    },
    svgPreviewError: {
        id: 'mw.superRefactor.svgPreviewError',
        defaultMessage: '无法预览SVG',
        description: 'Shown when the SVG file has no content to preview'
    },
    imagePreviewError: {
        id: 'mw.superRefactor.imagePreviewError',
        defaultMessage: '无法预览图片',
        description: 'Shown when the image file has no content to preview'
    },
    unsupportedEdit: {
        id: 'mw.superRefactor.unsupportedEdit',
        defaultMessage: '此文件类型不支持编辑',
        description: 'Shown when the selected file type cannot be edited'
    },
    mdEmpty: {
        id: 'mw.superRefactor.mdEmpty',
        defaultMessage: '暂无内容',
        description: 'Shown when a Markdown file is empty'
    },
    // FRACTCH 代码模式（从 MistWarp code 模式移植到超级重构）
    createTypeFractchDesc: {
        id: 'mw.superRefactor.createType.fractchDesc',
        defaultMessage: 'Scratch 文本源码文件（FRACTCH DSL），可编写代码并应用到作品',
        description: 'Description of the FRACTCH option in the new file dialog'
    },
    createDefaultFractchName: {
        id: 'mw.superRefactor.createDefault.fractchName',
        defaultMessage: '新建脚本',
        description: 'Default file name for a new FRACTCH file'
    },
    typeFractch: {
        id: 'mw.superRefactor.typeFractch',
        defaultMessage: 'FRACTCH 代码',
        description: 'File type label for FRACTCH files'
    },
    fractchProblems: {
        id: 'mw.superRefactor.fractch.problems',
        defaultMessage: '问题',
        description: 'Code mode panel tab listing problems in the FRACTCH source'
    },
    fractchOutput: {
        id: 'mw.superRefactor.fractch.output',
        defaultMessage: '输出',
        description: 'Code mode panel tab listing output messages'
    },
    fractchReference: {
        id: 'mw.superRefactor.fractch.reference',
        defaultMessage: '参考',
        description: 'Code mode panel tab listing the opcode reference'
    },
    fractchNoProblems: {
        id: 'mw.superRefactor.fractch.noProblems',
        defaultMessage: '没有发现问题',
        description: 'Shown in the code mode Problems panel when there are none'
    },
    fractchNoOutput: {
        id: 'mw.superRefactor.fractch.noOutput',
        defaultMessage: '暂无输出',
        description: 'Shown in the code mode Output panel when it is empty'
    },
    fractchRun: {
        id: 'mw.superRefactor.fractch.run',
        defaultMessage: '运行',
        description: 'Button that runs the FRACTCH scripts by applying them and starting the green flag'
    },
    fractchApplyCode: {
        id: 'mw.superRefactor.fractch.applyCode',
        defaultMessage: '应用代码',
        description: 'Button that packs the FRACTCH source into the current project'
    },
    fractchCheck: {
        id: 'mw.superRefactor.fractch.check',
        defaultMessage: '检查',
        description: 'Button that checks the FRACTCH source for problems'
    },
    fractchReferenceSearch: {
        id: 'mw.superRefactor.fractch.referenceSearch',
        defaultMessage: '搜索积木或 opcode…',
        description: 'Placeholder of the code mode reference search input'
    },
    fractchReferenceEmpty: {
        id: 'mw.superRefactor.fractch.referenceEmpty',
        defaultMessage: '没有匹配的积木',
        description: 'Shown when the code mode reference search has no results'
    },
    fractchReferenceInsert: {
        id: 'mw.superRefactor.fractch.referenceInsert',
        defaultMessage: '点击插入 {name}',
        description: 'Tooltip of a reference item that inserts the opcode into the editor'
    },
    fractchLineColumn: {
        id: 'mw.superRefactor.fractch.lineColumn',
        defaultMessage: '第 {line} 行，第 {column} 列',
        description: 'Location of a problem in the FRACTCH source'
    },
    fractchClearOutput: {
        id: 'mw.superRefactor.fractch.clearOutput',
        defaultMessage: '清空输出',
        description: 'Button that clears the code mode output panel'
    },
    fractchHidePanel: {
        id: 'mw.superRefactor.fractch.hidePanel',
        defaultMessage: '隐藏面板',
        description: 'Button that hides the code mode panel'
    },
    fractchShowPanel: {
        id: 'mw.superRefactor.fractch.showPanel',
        defaultMessage: '显示面板',
        description: 'Button that shows the code mode panel'
    },
    fractchApplySuccess: {
        id: 'mw.superRefactor.fractch.applySuccess',
        defaultMessage: '✓ 代码已应用到作品！',
        description: 'Status message after FRACTCH code was applied to the project'
    },
    fractchApplyFail: {
        id: 'mw.superRefactor.fractch.applyFail',
        defaultMessage: '✗ 应用失败：{reason}',
        description: 'Status message after FRACTCH code failed to apply'
    },
    fractchCheckOk: {
        id: 'mw.superRefactor.fractch.checkOk',
        defaultMessage: '✓ 检查通过，没有发现问题',
        description: 'Status message after the FRACTCH source passed checking'
    },
    fractchCheckProblems: {
        id: 'mw.superRefactor.fractch.checkProblems',
        defaultMessage: '发现 {count} 个问题',
        description: 'Status message showing how many problems were found'
    },
    fractchRunning: {
        id: 'mw.superRefactor.fractch.running',
        defaultMessage: '已运行（绿旗脚本）',
        description: 'Status message after the FRACTCH scripts were run'
    },
    fractchNeedApplyFirst: {
        id: 'mw.superRefactor.fractch.needApplyFirst',
        defaultMessage: '请先把 FRACTCH 代码应用到作品，再运行',
        description: 'Hint shown when run is pressed before applying the code'
    },
    fractchProblemCount: {
        id: 'mw.superRefactor.fractch.problemCount',
        defaultMessage: '{count} 个问题',
        description: 'Problem count badge in the code mode explorer'
    },
    rootDirectory: {
        id: 'mw.superRefactor.rootDirectory',
        defaultMessage: '（根目录）',
        description: 'Label of the project root when creating a new file'
    },
    // 新建文件
    createMenuTitle: {
        id: 'mw.superRefactor.createMenuTitle',
        defaultMessage: '新建文件',
        description: 'Title of the new file dialog'
    },
    createMenuTargetDir: {
        id: 'mw.superRefactor.createMenuTargetDir',
        defaultMessage: '将在当前目录 {dir} 下创建',
        description: 'Directory where the new file will be created'
    },
    createTypeSvgDesc: {
        id: 'mw.superRefactor.createType.svgDesc',
        defaultMessage: '可缩放矢量图形，适合角色造型与图标，支持代码与预览切换',
        description: 'Description of the SVG option in the new file dialog'
    },
    createTypeJsonDesc: {
        id: 'mw.superRefactor.createType.jsonDesc',
        defaultMessage: '结构化数据文件，适合配置、作品数据与 .rj 分片',
        description: 'Description of the JSON option in the new file dialog'
    },
    createTypeMdDesc: {
        id: 'mw.superRefactor.createType.mdDesc',
        defaultMessage: '文档说明文件，支持 Markdown 渲染预览',
        description: 'Description of the Markdown option in the new file dialog'
    },
    createTypeRfdDesc: {
        id: 'mw.superRefactor.createType.rfdDesc',
        defaultMessage: '流程图描述文件，支持代码编辑与图形预览',
        description: 'Description of the RFD option in the new file dialog'
    },
    createTypeImportDesc: {
        id: 'mw.superRefactor.createType.importDesc',
        defaultMessage: '从本机选择文件，直接导入到当前目录',
        description: 'Description of the import file option in the new file dialog'
    },
    createTypeBlankDesc: {
        id: 'mw.superRefactor.createType.blankDesc',
        defaultMessage: '创建一个空文件，输入名称时按扩展名自动启用对应预览',
        description: 'Description of the blank file option in the new file dialog'
    },
    createTypeHtmlDesc: {
        id: 'mw.superRefactor.createType.htmlDesc',
        defaultMessage: '标准网页文件，支持代码编辑与页面预览',
        description: 'Description of the HTML option in the new file dialog'
    },
    createTypeHcmlDesc: {
        id: 'mw.superRefactor.createType.hcmlDesc',
        defaultMessage: '中文标签网页（HyperChinese Markup Language），预览通过 HCML 服务转换',
        description: 'Description of the HCML option in the new file dialog'
    },
    extPreviewAvailable: {
        id: 'mw.superRefactor.createType.extPreviewAvailable',
        defaultMessage: '.{ext} 可预览',
        description: 'Hint shown while naming a blank file when its extension supports preview'
    },
    createDefaultSvgName: {
        id: 'mw.superRefactor.createDefault.svgName',
        defaultMessage: '新建图形',
        description: 'Default file name for a new SVG file'
    },
    createDefaultJsonName: {
        id: 'mw.superRefactor.createDefault.jsonName',
        defaultMessage: '新建数据',
        description: 'Default file name for a new JSON file'
    },
    createDefaultMdName: {
        id: 'mw.superRefactor.createDefault.mdName',
        defaultMessage: '新建文档',
        description: 'Default file name for a new Markdown file'
    },
    createDefaultRfdName: {
        id: 'mw.superRefactor.createDefault.rfdName',
        defaultMessage: 'Remix Jit Flowchart',
        description: 'Default file name for a new RJF file'
    },
    createDefaultMdContent: {
        id: 'mw.superRefactor.createDefault.mdContent',
        defaultMessage: '# 新文档\n\n在这里编写 Markdown 内容。\n',
        description: 'Default content of a new Markdown file'
    },
    createDefaultHtmlName: {
        id: 'mw.superRefactor.createDefault.htmlName',
        defaultMessage: '新建网页',
        description: 'Default file name for a new HTML file'
    },
    createDefaultHcmlName: {
        id: 'mw.superRefactor.createDefault.hcmlName',
        defaultMessage: '新建中文网页',
        description: 'Default file name for a new HCML file'
    },
    // 新建文件弹窗里两个动作的标题与标签
    createTypeImportTitle: {
        id: 'mw.superRefactor.createType.importTitle',
        defaultMessage: '导入文件',
        description: 'Title of the import file action in the new file dialog'
    },
    createTypeBlankTitle: {
        id: 'mw.superRefactor.createType.blankTitle',
        defaultMessage: '新建空白文件',
        description: 'Title of the blank file action in the new file dialog'
    },
    createActionImportTag: {
        id: 'mw.superRefactor.createType.importTag',
        defaultMessage: '本地文件',
        description: 'Small tag shown next to the import file action'
    },
    createActionBlankTag: {
        id: 'mw.superRefactor.createType.blankTag',
        defaultMessage: '自定义后缀',
        description: 'Small tag shown next to the blank file action'
    },
    // HCML 预览的状态提示
    hcmlConverting: {
        id: 'mw.superRefactor.preview.hcmlConverting',
        defaultMessage: 'HCML 转换中…',
        description: 'Loading hint while the HCML preview is being converted'
    },
    hcmlConvertFailed: {
        id: 'mw.superRefactor.preview.hcmlConvertFailed',
        defaultMessage: 'HCML 转换失败：{error}',
        description: 'Error hint shown when the HCML convert API fails'
    },
    // HCML 映射表来源切换（网络映射表 / 本地映射表）
    hcmlMapNetwork: {
        id: 'mw.superRefactor.hcmlMap.network',
        defaultMessage: '网络映射表',
        description: 'Label on the HCML map-mode button when using the remote convert API'
    },
    hcmlMapLocal: {
        id: 'mw.superRefactor.hcmlMap.local',
        defaultMessage: '本地映射表',
        description: 'Label on the HCML map-mode button when using the built-in local map'
    },
    hcmlMapModeTitle: {
        id: 'mw.superRefactor.hcmlMap.title',
        // eslint-disable-next-line max-len
        defaultMessage: '映射表的转换：当前{current}，点击切换为{next}。本地映射表内置 {tags} 个标签、{attrs} 个属性，不联网即可转换',
        description: 'Tooltip of the HCML map-mode toggle button'
    },
    // 新建空白文件的命名
    fileNamePlaceholder: {
        id: 'mw.superRefactor.createType.fileNamePlaceholder',
        defaultMessage: '输入文件名，如 demo.svg',
        description: 'Placeholder of the full file name input for a blank file'
    },
    untitledFileName: {
        id: 'mw.superRefactor.createType.untitledFileName',
        defaultMessage: '未命名',
        description: 'Base name used for a newly created blank file'
    },
    // 应用 / 下载的提示消息
    readOnlyShard: {
        id: 'mw.superRefactor.message.readOnlyShard',
        defaultMessage: '.rj 分片文件为只读预览，请用「保存 .rj」重新生成',
        description: 'Shown when trying to apply a read-only .rj shard'
    },
    projectUpdated: {
        id: 'mw.superRefactor.message.projectUpdated',
        defaultMessage: '✓ 项目已更新！',
        description: 'Status message after applying project.json'
    },
    updateFailed: {
        id: 'mw.superRefactor.message.updateFailed',
        defaultMessage: '✗ 更新失败: {reason}',
        description: 'Status message when applying project.json fails'
    },
    svgUpdated: {
        id: 'mw.superRefactor.message.svgUpdated',
        defaultMessage: '✓ SVG造型已更新！',
        description: 'Status message after applying an SVG costume'
    },
    costumeNotFound: {
        id: 'mw.superRefactor.message.costumeNotFound',
        defaultMessage: '✗ 未找到对应的造型或目标',
        description: 'Status message when the target costume cannot be found'
    },
    onlyJsonSvgApplicable: {
        id: 'mw.superRefactor.message.onlyJsonSvg',
        defaultMessage: '只有 project.json 和 SVG 可以应用到作品',
        description: 'Status message when the file cannot be applied'
    },
    formatError: {
        id: 'mw.superRefactor.message.formatError',
        defaultMessage: '✗ 格式错误: {reason}',
        description: 'Status message when the content cannot be parsed'
    },
    shardApplied: {
        id: 'mw.superRefactor.message.shardApplied',
        defaultMessage: '✓ 分片已应用到作品！',
        description: 'Status message after applying a .rj shard'
    },
    applyFailed: {
        id: 'mw.superRefactor.message.applyFailed',
        defaultMessage: '✗ 应用失败: {reason}',
        description: 'Status message when applying a .rj shard fails'
    },
    writtenToRj: {
        id: 'mw.superRefactor.message.writtenToRj',
        defaultMessage: '✓ 已写入 .rj 作品，下载时会一并打包',
        description: 'Status message after writing a new file into the .rj archive'
    },
    writtenToProject: {
        id: 'mw.superRefactor.message.writtenToProject',
        defaultMessage: '✓ 已写入作品，下载项目时会一并打包',
        description: 'Status message after saving a new file for the sb3 project'
    },
    rjDownloadedWithExtras: {
        id: 'mw.superRefactor.message.rjDownloadedWithExtras',
        defaultMessage: '已下载 .rj 文件（含新建文件）！',
        description: 'Status message after downloading a .rj file including new files'
    },
    rjDownloaded: {
        id: 'mw.superRefactor.message.rjDownloaded',
        defaultMessage: '已下载 .rj 文件！',
        description: 'Status message after downloading the .rj file'
    },
    rjDownloadFailed: {
        id: 'mw.superRefactor.message.rjDownloadFailed',
        defaultMessage: '下载 .rj 失败',
        description: 'Status message when downloading the .rj file fails'
    },
    sb3DownloadedWithExtras: {
        id: 'mw.superRefactor.message.sb3DownloadedWithExtras',
        defaultMessage: '已下载作品（含新建文件）！',
        description: 'Status message after downloading the sb3 project including new files'
    },
    projectDownloaded: {
        id: 'mw.superRefactor.message.projectDownloaded',
        defaultMessage: '已下载项目文件！',
        description: 'Status message after downloading project.json'
    },
    jsonDownloadError: {
        id: 'mw.superRefactor.message.jsonDownloadError',
        defaultMessage: 'JSON格式错误，无法下载',
        description: 'Status message when project.json is invalid'
    },
    readFailed: {
        id: 'mw.superRefactor.message.readFailed',
        defaultMessage: '读取失败: {reason}',
        description: 'Shown as the content of a file that could not be read from the .rj archive'
    },
    // 设置窗口
    settingsFileList: {
        id: 'mw.superRefactor.settings.fileList',
        defaultMessage: '文件列表显示',
        description: 'Settings section: file list display mode'
    },
    settingTreeView: {
        id: 'mw.superRefactor.settings.treeView',
        defaultMessage: '树状结构（新版）',
        description: 'Settings: tree file view'
    },
    settingListView: {
        id: 'mw.superRefactor.settings.listView',
        defaultMessage: '平铺列表（旧版）',
        description: 'Settings: flat file list view'
    },
    settingsEditorVersion: {
        id: 'mw.superRefactor.settings.editorVersion',
        defaultMessage: '编辑器版本',
        description: 'Settings section: editor version'
    },
    settingMonacoEditor: {
        id: 'mw.superRefactor.settings.monacoEditor',
        defaultMessage: '新版编辑器（Monaco）',
        description: 'Settings: use the Monaco editor'
    },
    settingBuiltinEditor: {
        id: 'mw.superRefactor.settings.builtinEditor',
        defaultMessage: '旧版编辑器（内置）',
        description: 'Settings: use the built-in editor'
    },
    settingsMonacoOptions: {
        id: 'mw.superRefactor.settings.monacoOptions',
        defaultMessage: '新版编辑器选项',
        description: 'Settings section: Monaco editor options'
    },
    settingMinimap: {
        id: 'mw.superRefactor.settings.minimap',
        defaultMessage: '侧边代码预览（小地图）',
        description: 'Monaco option: minimap'
    },
    settingFolding: {
        id: 'mw.superRefactor.settings.folding',
        defaultMessage: '代码折叠',
        description: 'Monaco option: code folding'
    },
    settingFoldingControls: {
        id: 'mw.superRefactor.settings.foldingControls',
        defaultMessage: '折叠控件',
        description: 'Monaco option: where folding controls are shown'
    },
    settingFoldingAlways: {
        id: 'mw.superRefactor.settings.foldingAlways',
        defaultMessage: '始终显示',
        description: 'Monaco option value: always show folding controls'
    },
    settingFoldingMouseover: {
        id: 'mw.superRefactor.settings.foldingMouseover',
        defaultMessage: '悬停显示',
        description: 'Monaco option value: show folding controls on hover'
    },
    settingBreadcrumbs: {
        id: 'mw.superRefactor.settings.breadcrumbs',
        defaultMessage: '顶部面包屑导航',
        description: 'Monaco option: breadcrumbs'
    },
    settingStickyScroll: {
        id: 'mw.superRefactor.settings.stickyScroll',
        defaultMessage: '吸顶滚动（固定当前作用域）',
        description: 'Monaco option: sticky scroll'
    },
    settingLineNumbers: {
        id: 'mw.superRefactor.settings.lineNumbers',
        defaultMessage: '显示行号',
        description: 'Monaco option: line numbers'
    },
    settingIndentGuides: {
        id: 'mw.superRefactor.settings.indentGuides',
        defaultMessage: '缩进参考线',
        description: 'Monaco option: indentation guides'
    },
    settingHighlightActiveLine: {
        id: 'mw.superRefactor.settings.highlightActiveLine',
        defaultMessage: '高亮当前行',
        description: 'Monaco option: highlight the active line'
    },
    settingSmoothScrolling: {
        id: 'mw.superRefactor.settings.smoothScrolling',
        defaultMessage: '平滑滚动',
        description: 'Monaco option: smooth scrolling'
    },
    settingMouseWheelZoom: {
        id: 'mw.superRefactor.settings.mouseWheelZoom',
        defaultMessage: 'Ctrl + 滚轮缩放字号',
        description: 'Monaco option: zoom the font with Ctrl and the mouse wheel'
    },
    settingFontSize: {
        id: 'mw.superRefactor.settings.fontSize',
        defaultMessage: '字号',
        description: 'Monaco option: font size'
    },
    settingTabSize: {
        id: 'mw.superRefactor.settings.tabSize',
        defaultMessage: 'Tab 宽度',
        description: 'Monaco option: tab size'
    },
    settingWhitespace: {
        id: 'mw.superRefactor.settings.whitespace',
        defaultMessage: '空白字符',
        description: 'Monaco option: render whitespace'
    },
    settingWhitespaceNone: {
        id: 'mw.superRefactor.settings.whitespaceNone',
        defaultMessage: '不显示',
        description: 'Monaco option value: never render whitespace'
    },
    settingWhitespaceSelection: {
        id: 'mw.superRefactor.settings.whitespaceSelection',
        defaultMessage: '选中区域',
        description: 'Monaco option value: render whitespace in the selection only'
    },
    settingWhitespaceAll: {
        id: 'mw.superRefactor.settings.whitespaceAll',
        defaultMessage: '全部',
        description: 'Monaco option value: always render whitespace'
    },
    settingResetDefaults: {
        id: 'mw.superRefactor.settings.resetDefaults',
        defaultMessage: '恢复默认',
        description: 'Button that restores the default Monaco options'
    },
    done: {
        id: 'mw.superRefactor.done',
        defaultMessage: '完成',
        description: 'Button that closes the settings window'
    },

    // ---- 设置面板：左侧栏导航 ----
    settingsNavGeneral: {
        id: 'mw.superRefactor.settings.nav.general',
        defaultMessage: '通用',
        description: 'Settings sidebar group: general'
    },
    settingsNavFiles: {
        id: 'mw.superRefactor.settings.nav.files',
        defaultMessage: '文件',
        description: 'Settings sidebar group: files'
    },
    settingsNavPlugins: {
        id: 'mw.superRefactor.settings.nav.plugins',
        defaultMessage: '插件',
        description: 'Settings sidebar group: plugins'
    },
    settingsPageEditor: {
        id: 'mw.superRefactor.settings.page.editor',
        defaultMessage: '编辑器',
        description: 'Settings page: editor'
    },
    settingsPageAppearance: {
        id: 'mw.superRefactor.settings.page.appearance',
        defaultMessage: '外观',
        description: 'Settings page: appearance'
    },
    settingsPageAddFile: {
        id: 'mw.superRefactor.settings.page.addFile',
        defaultMessage: '添加文件窗口',
        description: 'Settings page: add file window'
    },
    settingsPageCode: {
        id: 'mw.superRefactor.settings.page.code',
        defaultMessage: '配置代码',
        description: 'Settings page: pure code configuration'
    },
    settingsPagePluginPlaza: {
        id: 'mw.superRefactor.settings.page.pluginPlaza',
        defaultMessage: '插件广场',
        description: 'Settings page: embedded Super Refactor plugin plaza'
    },
    settingsSearchPlaceholder: {
        id: 'mw.superRefactor.settings.searchPlaceholder',
        defaultMessage: '搜索设置…',
        description: 'Settings search box placeholder'
    },
    settingsResetAll: {
        id: 'mw.superRefactor.settings.resetAll',
        defaultMessage: '恢复全部默认设置',
        description: 'Button to reset all super refactor settings'
    },
    settingsResetAllConfirm: {
        id: 'mw.superRefactor.settings.resetAllConfirm',
        defaultMessage: '确定恢复全部默认设置？自定义 CSS、图标与插件配置将被清除。',
        description: 'Confirm text for resetting all settings'
    },
    // ---- 外观页 ----
    appearanceTitle: {
        id: 'mw.superRefactor.settings.appearance.title',
        defaultMessage: '外观',
        description: 'Appearance settings title'
    },
    appearanceCustomCss: {
        id: 'mw.superRefactor.settings.appearance.customCss',
        defaultMessage: '自定义 CSS',
        description: 'Appearance: custom CSS label'
    },
    appearanceCustomCssHint: {
        id: 'mw.superRefactor.settings.appearance.customCssHint',
        defaultMessage: '粘贴 CSS 样式以修改整个编辑器的外观，可作用于 .super-refactor-root 内的任意元素。',
        description: 'Appearance: custom CSS hint'
    },
    appearanceCssPreset: {
        id: 'mw.superRefactor.settings.appearance.cssPreset',
        defaultMessage: 'CSS 预设',
        description: 'Appearance: CSS preset label'
    },
    appearanceCssApply: {
        id: 'mw.superRefactor.settings.appearance.cssApply',
        defaultMessage: '应用预设',
        description: 'Appearance: apply CSS preset button'
    },
    appearanceCssApplied: {
        id: 'mw.superRefactor.settings.appearance.cssApplied',
        defaultMessage: '预设已应用，可继续编辑下方样式',
        description: 'Appearance: preset applied hint'
    },
    appearanceIcons: {
        id: 'mw.superRefactor.settings.appearance.icons',
        defaultMessage: '文件扩展名图标',
        description: 'Appearance: extension icons section'
    },
    appearanceIconsHint: {
        id: 'mw.superRefactor.settings.appearance.iconsHint',
        defaultMessage: '为每个扩展名更换文件列表中显示在名称前的图标。支持 emoji、图片 URL 或上传文件。',
        description: 'Appearance: extension icons hint'
    },
    iconPreset: {
        id: 'mw.superRefactor.settings.appearance.iconPreset',
        defaultMessage: '图标预设',
        description: 'Appearance: icon preset label'
    },
    iconPreview: {
        id: 'mw.superRefactor.settings.appearance.iconPreview',
        defaultMessage: '当前图标',
        description: 'Appearance: current icon preview label'
    },
    iconKindDefault: {
        id: 'mw.superRefactor.settings.appearance.iconKindDefault',
        defaultMessage: '默认',
        description: 'Icon kind: default'
    },
    iconKindEmoji: {
        id: 'mw.superRefactor.settings.appearance.iconKindEmoji',
        defaultMessage: 'Emoji',
        description: 'Icon kind: emoji'
    },
    iconKindUrl: {
        id: 'mw.superRefactor.settings.appearance.iconKindUrl',
        defaultMessage: '图片 URL',
        description: 'Icon kind: url'
    },
    iconUrlPlaceholder: {
        id: 'mw.superRefactor.settings.appearance.iconUrlPlaceholder',
        defaultMessage: 'https://example.com/icon.png',
        description: 'Icon URL input placeholder'
    },
    iconUpload: {
        id: 'mw.superRefactor.settings.appearance.iconUpload',
        defaultMessage: '上传',
        description: 'Icon upload button'
    },
    iconUseUrl: {
        id: 'mw.superRefactor.settings.appearance.iconUseUrl',
        defaultMessage: '使用 URL',
        description: 'Use icon URL button'
    },
    iconReset: {
        id: 'mw.superRefactor.settings.appearance.iconReset',
        defaultMessage: '恢复默认图标',
        description: 'Reset icon button'
    },
    iconUploadTitle: {
        id: 'mw.superRefactor.settings.appearance.iconUploadTitle',
        defaultMessage: '更换“{ext}”图标',
        description: 'Icon upload window title'
    },
    iconUploadTabFile: {
        id: 'mw.superRefactor.settings.appearance.iconUploadTabFile',
        defaultMessage: '上传文件',
        description: 'Icon upload: file tab'
    },
    iconUploadTabUrl: {
        id: 'mw.superRefactor.settings.appearance.iconUploadTabUrl',
        defaultMessage: '使用 URL',
        description: 'Icon upload: URL tab'
    },
    iconUploadFileHint: {
        id: 'mw.superRefactor.settings.appearance.iconUploadFileHint',
        defaultMessage: '选择一张图片作为该扩展名的图标（PNG / SVG / GIF）。',
        description: 'Icon upload: file hint'
    },
    iconUploadUrlHint: {
        id: 'mw.superRefactor.settings.appearance.iconUploadUrlHint',
        defaultMessage: '粘贴一个图片地址作为该扩展名的图标。',
        description: 'Icon upload: URL hint'
    },
    iconUploadConfirm: {
        id: 'mw.superRefactor.settings.appearance.iconUploadConfirm',
        defaultMessage: '确定',
        description: 'Icon upload: confirm'
    },
    // ---- 添加文件窗口页 ----
    addFileTitle: {
        id: 'mw.superRefactor.settings.addFile.title',
        defaultMessage: '添加文件窗口',
        description: 'Add file window settings title'
    },
    addFileHint: {
        id: 'mw.superRefactor.settings.addFile.hint',
        defaultMessage: '调整“+”新建文件窗口中每个卡片的位置、开关与内容，也可添加新的文件扩展名。',
        description: 'Add file settings hint'
    },
    addFileEnabled: {
        id: 'mw.superRefactor.settings.addFile.enabled',
        defaultMessage: '启用',
        description: 'Add file: enabled label'
    },
    addFileMoveUp: {
        id: 'mw.superRefactor.settings.addFile.moveUp',
        defaultMessage: '上移',
        description: 'Add file: move up'
    },
    addFileMoveDown: {
        id: 'mw.superRefactor.settings.addFile.moveDown',
        defaultMessage: '下移',
        description: 'Add file: move down'
    },
    addFileGotoIcon: {
        id: 'mw.superRefactor.settings.addFile.gotoIcon',
        defaultMessage: '转到外观设置该扩展名图标',
        description: 'Add file: jump to appearance icon settings'
    },
    addFileLabel: {
        id: 'mw.superRefactor.settings.addFile.label',
        defaultMessage: '框内标题',
        description: 'Add file: card title label'
    },
    addFileDescLabel: {
        id: 'mw.superRefactor.settings.addFile.desc',
        defaultMessage: '描述',
        description: 'Add file: card description label'
    },
    addFileDefaultName: {
        id: 'mw.superRefactor.settings.addFile.defaultName',
        defaultMessage: '默认文件名称（不含扩展名）',
        description: 'Add file: default file name'
    },
    addFileDefaultContent: {
        id: 'mw.superRefactor.settings.addFile.defaultContent',
        defaultMessage: '默认文件内容',
        description: 'Add file: default file content'
    },
    addFileAddNew: {
        id: 'mw.superRefactor.settings.addFile.addNew',
        defaultMessage: '添加新文件类型',
        description: 'Add file: add new type button'
    },
    addFileNewExt: {
        id: 'mw.superRefactor.settings.addFile.newExt',
        defaultMessage: '扩展名（不含点）',
        description: 'Add file: new extension field'
    },
    addFileRemove: {
        id: 'mw.superRefactor.settings.addFile.remove',
        defaultMessage: '删除',
        description: 'Add file: remove type button'
    },
    addFileEditorButtons: {
        id: 'mw.superRefactor.settings.addFile.editorButtons',
        defaultMessage: '编辑器顶部按钮',
        description: 'Add file: editor toolbar buttons section'
    },
    addFilePluginItems: {
        id: 'mw.superRefactor.settings.addFile.pluginItems',
        defaultMessage: '插件下拉框按钮',
        description: 'Add file: plugin dropdown items section'
    },
    addFileAddButton: {
        id: 'mw.superRefactor.settings.addFile.addButton',
        defaultMessage: '添加按钮',
        description: 'Add file: add button'
    },
    addFileButtonLabel: {
        id: 'mw.superRefactor.settings.addFile.buttonLabel',
        defaultMessage: '按钮名称',
        description: 'Add file: button label field'
    },
    addFileButtonAction: {
        id: 'mw.superRefactor.settings.addFile.buttonAction',
        defaultMessage: '点击动作',
        description: 'Add file: button action field'
    },
    addFileButtonPayload: {
        id: 'mw.superRefactor.settings.addFile.buttonPayload',
        defaultMessage: '动作参数 / 代码',
        description: 'Add file: button payload field'
    },
    addFileActionInsert: {
        id: 'mw.superRefactor.settings.addFile.actionInsert',
        defaultMessage: '插入代码',
        description: 'Button action: insert code'
    },
    addFileActionCheck: {
        id: 'mw.superRefactor.settings.addFile.actionCheck',
        defaultMessage: '检查代码',
        description: 'Button action: check code'
    },
    addFileActionApply: {
        id: 'mw.superRefactor.settings.addFile.actionApply',
        defaultMessage: '应用到积木',
        description: 'Button action: apply code'
    },
    addFileActionRun: {
        id: 'mw.superRefactor.settings.addFile.actionRun',
        defaultMessage: '运行代码',
        description: 'Button action: run code'
    },
    addFileParamKey: {
        id: 'mw.superRefactor.settings.addFile.paramKey',
        defaultMessage: '参数名',
        description: 'Plugin param: key'
    },
    addFileParamLabel: {
        id: 'mw.superRefactor.settings.addFile.paramLabel',
        defaultMessage: '参数说明',
        description: 'Plugin param: label'
    },
    addFileParamType: {
        id: 'mw.superRefactor.settings.addFile.paramType',
        defaultMessage: '类型',
        description: 'Plugin param: type'
    },
    addFileParamDefault: {
        id: 'mw.superRefactor.settings.addFile.paramDefault',
        defaultMessage: '默认值',
        description: 'Plugin param: default'
    },
    addFileAddParam: {
        id: 'mw.superRefactor.settings.addFile.addParam',
        defaultMessage: '添加参数',
        description: 'Add plugin param'
    },
    addFileRemoveParam: {
        id: 'mw.superRefactor.settings.addFile.removeParam',
        defaultMessage: '删除参数',
        description: 'Remove plugin param'
    },
    // ---- 插件页 ----
    pluginsTitle: {
        id: 'mw.superRefactor.settings.plugins.title',
        defaultMessage: '插件',
        description: 'Plugins settings title'
    },
    pluginsHint: {
        id: 'mw.superRefactor.settings.plugins.hint',
        defaultMessage: '管理每个默认扩展名的按钮与代码参数。删除扩展名会同时移除其 tab；新增扩展名会新增 tab。',
        description: 'Plugins settings hint'
    },
    pluginsNoCode: {
        id: 'mw.superRefactor.settings.plugins.noCode',
        defaultMessage: '该扩展名页面还没有配置代码。',
        description: 'Plugin page: no code hint'
    },
    pluginsNoCodeGoto: {
        id: 'mw.superRefactor.settings.plugins.noCodeGoto',
        defaultMessage: '转到“文件 → 添加文件窗口”配置',
        description: 'Plugin page: goto add-file settings'
    },
    pluginsParams: {
        id: 'mw.superRefactor.settings.plugins.params',
        defaultMessage: '代码参数',
        description: 'Plugin page: code params'
    },
    pluginsSave: {
        id: 'mw.superRefactor.settings.plugins.save',
        defaultMessage: '保存参数',
        description: 'Plugin page: save params'
    },
    pluginsSaved: {
        id: 'mw.superRefactor.settings.plugins.saved',
        defaultMessage: '参数已保存',
        description: 'Plugin page: params saved'
    },
    pluginsParamEmpty: {
        id: 'mw.superRefactor.settings.plugins.paramEmpty',
        defaultMessage: '此插件没有可配置的参数。',
        description: 'Plugin page: no params'
    },
    // ---- 插件下拉与参数窗口 ----
    pluginMenuLabel: {
        id: 'mw.superRefactor.pluginMenu.label',
        defaultMessage: '插件',
        description: 'Editor plugin dropdown label'
    },
    pluginParamWindowTitle: {
        id: 'mw.superRefactor.pluginParam.title',
        defaultMessage: '设置“{name}”参数',
        description: 'Plugin param window title'
    },
    pluginParamWindowSave: {
        id: 'mw.superRefactor.pluginParam.save',
        defaultMessage: '保存',
        description: 'Plugin param window save'
    },
    pluginParamWindowCancel: {
        id: 'mw.superRefactor.pluginParam.cancel',
        defaultMessage: '取消',
        description: 'Plugin param window cancel'
    },
    // .rfd 流程图
    rfdDisplayTitle: {
        id: 'mw.superRefactor.rfd.displayTitle',
        defaultMessage: '调整预览中显示的内容范围',
        description: 'Tooltip of the flow chart display range selector'
    },
    rfdDisplayBoth: {
        id: 'mw.superRefactor.rfd.displayBoth',
        defaultMessage: '点ID 连接点',
        description: 'Flow chart display: show point IDs and hotspots'
    },
    rfdDisplayId: {
        id: 'mw.superRefactor.rfd.displayId',
        defaultMessage: '点ID',
        description: 'Flow chart display: show point IDs only'
    },
    rfdDisplayHotspot: {
        id: 'mw.superRefactor.rfd.displayHotspot',
        defaultMessage: '连接点',
        description: 'Flow chart display: show hotspots only'
    },
    rfdDisplayNone: {
        id: 'mw.superRefactor.rfd.displayNone',
        defaultMessage: '均不显示',
        description: 'Flow chart display: show neither point IDs nor hotspots'
    },
    rfdAddFlow: {
        id: 'mw.superRefactor.rfd.addFlow',
        defaultMessage: '新增流程',
        description: 'Button that appends a new flow to the .rfd file'
    },
    rfdClearConnections: {
        id: 'mw.superRefactor.rfd.clearConnections',
        defaultMessage: '清除连线',
        description: 'Button that removes all connections from the .rfd file'
    },
    rfdDownloadSvg: {
        id: 'mw.superRefactor.rfd.downloadSvg',
        defaultMessage: '下载 SVG',
        description: 'Button that downloads the rendered flow chart as SVG'
    },
    rfdPendingHint: {
        id: 'mw.superRefactor.rfd.pendingHint',
        defaultMessage: '再点一个热点完成连线',
        description: 'Hint shown after selecting the start hotspot of a connection'
    },
    rfdPreviewError: {
        id: 'mw.superRefactor.rfd.previewError',
        defaultMessage: '无法预览流程图，请检查 .rfd 内容',
        description: 'Shown when the .rfd content cannot be rendered'
    },
    rfdLegend: {
        id: 'mw.superRefactor.rfd.legend',
        defaultMessage: '描述',
        description: 'Title of the .rfd syntax legend panel'
    },
    legendOval: {
        id: 'mw.superRefactor.rfd.legend.oval',
        defaultMessage: '椭圆 · 开始 / 结束',
        description: 'Legend: oval shape'
    },
    legendRect: {
        id: 'mw.superRefactor.rfd.legend.rect',
        defaultMessage: '矩形 · 处理 / 语句',
        description: 'Legend: rectangle shape'
    },
    legendDiamond: {
        id: 'mw.superRefactor.rfd.legend.diamond',
        defaultMessage: '菱形 · 判断',
        description: 'Legend: diamond shape'
    },
    legendPara: {
        id: 'mw.superRefactor.rfd.legend.para',
        defaultMessage: '平行四边形 · 输入 / 输出',
        description: 'Legend: parallelogram shape'
    },
    legendComment: {
        id: 'mw.superRefactor.rfd.legend.comment',
        defaultMessage: '虚线框 · 注释',
        description: 'Legend: comment box'
    },
    legendAssignSingle: {
        id: 'mw.superRefactor.rfd.legend.assignSingle',
        defaultMessage: '命名为 1，并连接到 2',
        description: 'Legend: assign a point ID and connect to one target'
    },
    legendAssignMulti: {
        id: 'mw.superRefactor.rfd.legend.assignMulti',
        defaultMessage: '命名为 1，同时连接 2、3、4…',
        description: 'Legend: assign a point ID and connect to several targets'
    },
    legendPorts: {
        id: 'mw.superRefactor.rfd.legend.ports',
        defaultMessage: '左 / 右 / 下 / 上，: 后为 ID，- 后为目标 ID',
        description: 'Legend: port and connection marks'
    },
    legendSeparator: {
        id: 'mw.superRefactor.rfd.legend.separator',
        defaultMessage: '流程分隔（三个减号或空行）',
        description: 'Legend: flow separator'
    },
    legendEscape: {
        id: 'mw.superRefactor.rfd.legend.escape',
        defaultMessage: '自动连接；反斜杠转义 \\\\, \\\\: \\\\-',
        description: 'Legend: automatic connection and escaping'
    },
    fractchApplyTargetTitle: {
        id: 'mw.superRefactor.fractch.applyTargetTitle',
        defaultMessage: '选择应用目标',
        description: 'Title of the dialog to choose which target the code is applied to'
    },
    fractchApplyTargetHint: {
        id: 'mw.superRefactor.fractch.applyTargetHint',
        defaultMessage: '选择要把这段代码应用到哪些角色或背景。只会替换所选目标的脚本，造型、声音等其它内容保持不变。',
        description: 'Hint text in the apply-target dialog'
    },
    fractchApplyStageLabel: {
        id: 'mw.superRefactor.fractch.applyStageLabel',
        defaultMessage: '背景（Stage）',
        description: 'Label for the stage in the apply-target dialog'
    },
    fractchApplySpritesLabel: {
        id: 'mw.superRefactor.fractch.applySpritesLabel',
        defaultMessage: '角色',
        description: 'Label for sprites in the apply-target dialog'
    },
    fractchApplyConfirm: {
        id: 'mw.superRefactor.fractch.applyConfirm',
        defaultMessage: '应用到所选目标',
        description: 'Confirm button in the apply-target dialog'
    },
    fractchApplyCancel: {
        id: 'mw.superRefactor.fractch.applyCancel',
        defaultMessage: '取消',
        description: 'Cancel button in the apply-target dialog'
    },
    fractchApplyNoTarget: {
        id: 'mw.superRefactor.fractch.applyNoTarget',
        defaultMessage: '请先选择至少一个目标',
        description: 'Message when no target is selected in the apply-target dialog'
    },
    fractchApplyModeCurrent: {
        id: 'mw.superRefactor.fractch.applyModeCurrent',
        defaultMessage: '应用到当前所选角色',
        description: 'Apply code to the currently selected character (radio option)'
    },
    fractchApplyModeCurrentHint: {
        id: 'mw.superRefactor.fractch.applyModeCurrentHint',
        defaultMessage: '把代码应用到当前编辑文件对应的角色（或背景），只替换脚本，保留造型。',
        description: 'Hint for apply-to-current radio option'
    },
    fractchApplyModeChoose: {
        id: 'mw.superRefactor.fractch.applyModeChoose',
        defaultMessage: '选择应用',
        description: 'Choose targets to apply to (radio option)'
    },
    fractchApplySelectAll: {
        id: 'mw.superRefactor.fractch.applySelectAll',
        defaultMessage: '全选',
        description: 'Select all targets button'
    },
    fractchApplySelectNone: {
        id: 'mw.superRefactor.fractch.applySelectNone',
        defaultMessage: '全不选',
        description: 'Deselect all targets button'
    },
    fractchApplyCheckFail: {
        id: 'mw.superRefactor.fractch.applyCheckFail',
        defaultMessage: '检查未通过，共 {count} 个问题，已取消应用。请先在“问题”面板修复。',
        description: 'Message shown when apply is blocked by check errors'
    },
    createTypeFolderTitle: {
        id: 'mw.superRefactor.create.folder.title',
        defaultMessage: '新建文件夹',
        description: 'New folder action title'
    },
    createTypeFolderDesc: {
        id: 'mw.superRefactor.create.folder.desc',
        defaultMessage: '在当前目录下创建一个新文件夹，用于整理文件。',
        description: 'New folder action description'
    },
    createDefaultFolderName: {
        id: 'mw.superRefactor.create.folder.defaultName',
        defaultMessage: '新建文件夹',
        description: 'Default name for a new folder'
    },
    createActionFolderTag: {
        id: 'mw.superRefactor.create.folder.tag',
        defaultMessage: 'FOLDER',
        description: 'Tag shown on the new-folder action card'
    },
    completionTypeReporter: {
        id: 'mw.superRefactor.completion.type.reporter',
        defaultMessage: '报告器',
        description: 'Code completion type label: value/reporting block'
    },
    completionTypeCommand: {
        id: 'mw.superRefactor.completion.type.command',
        defaultMessage: '命令',
        description: 'Code completion type label: command/statement block'
    },
    completionTypeHat: {
        id: 'mw.superRefactor.completion.type.hat',
        defaultMessage: '帽子',
        description: 'Code completion type label: hat/event block'
    },
    completionTypeBoolean: {
        id: 'mw.superRefactor.completion.type.boolean',
        defaultMessage: '布尔值',
        description: 'Code completion type label: boolean block'
    },

    // ---- 第十三轮：纯代码配置模式 ----
    codeConfigTitle: {
        id: 'mw.superRefactor.settings.code.title',
        defaultMessage: '配置代码',
        description: 'Code-based configuration editor title'
    },
    codeConfigHint: {
        id: 'mw.superRefactor.settings.code.hint',
        defaultMessage: '直接编辑扩展名配置代码，可插入按钮 / 弹窗 / 预览预设，然后点“全部应用”一次写入。',
        description: 'Code-based configuration hint'
    },
    codeUiHtmlTitle: {
        id: 'mw.superRefactor.settings.code.uiHtml',
        defaultMessage: '界面代码（H5）',
        description: 'H5 UI code editor label'
    },
    codeUiHtmlHint: {
        id: 'mw.superRefactor.settings.code.uiHtmlHint',
        defaultMessage: '用 HTML 编写该扩展名编辑页面的界面；保存后在本扩展名编辑器中渲染。',
        description: 'H5 UI code hint'
    },
    codePresetGroupButton: {
        id: 'mw.superRefactor.settings.code.presetGroupButton',
        defaultMessage: '按钮点击',
        description: 'Preset group: button click'
    },
    codePresetGroupDialog: {
        id: 'mw.superRefactor.settings.code.presetGroupDialog',
        defaultMessage: '弹窗',
        description: 'Preset group: dialog'
    },
    codePresetGroupPreview: {
        id: 'mw.superRefactor.settings.code.presetGroupPreview',
        defaultMessage: '预览',
        description: 'Preset group: preview'
    },
    codeInsertPreset: {
        id: 'mw.superRefactor.settings.code.insertPreset',
        defaultMessage: '插入',
        description: 'Insert selected preset into code'
    },
    codeApplyAll: {
        id: 'mw.superRefactor.settings.code.applyAll',
        defaultMessage: '全部应用',
        description: 'Apply all edited config code'
    },
    codeReload: {
        id: 'mw.superRefactor.settings.code.reload',
        defaultMessage: '重新载入',
        description: 'Reload config code from saved settings'
    },
    codeApplied: {
        id: 'mw.superRefactor.settings.code.applied',
        defaultMessage: '已应用全部配置。',
        description: 'Config applied success hint'
    },
    codeInvalid: {
        id: 'mw.superRefactor.settings.code.invalid',
        defaultMessage: '代码不是合法的 JSON 配置，请检查后重试。',
        description: 'Config code invalid hint'
    },
    codeExtMismatch: {
        id: 'mw.superRefactor.settings.code.extMismatch',
        defaultMessage: '代码中的扩展名与所选扩展名不一致，已按所选扩展名保存。',
        description: 'Config ext mismatch hint'
    },
    codeEditForExt: {
        id: 'mw.superRefactor.settings.code.editForExt',
        defaultMessage: '编辑 .{ext} 的界面代码',
        description: 'Edit H5 UI code for extension'
    },
    newExtPlaceholder: {
        id: 'mw.superRefactor.settings.code.newExtPlaceholder',
        defaultMessage: '输入新扩展名，例如 txt',
        description: 'New extension inline input placeholder'
    },
    newExtAdd: {
        id: 'mw.superRefactor.settings.code.newExtAdd',
        defaultMessage: '添加扩展名',
        description: 'Add extension button'
    },
    newExtInvalid: {
        id: 'mw.superRefactor.settings.code.newExtInvalid',
        defaultMessage: '扩展名无效或已存在。',
        description: 'New extension invalid hint'
    },
    resetArmed: {
        id: 'mw.superRefactor.settings.code.resetArmed',
        defaultMessage: '再点一次确认恢复',
        description: 'Second-click confirm label for reset all'
    },
    pluginGoEditUi: {
        id: 'mw.superRefactor.settings.code.pluginGoEditUi',
        defaultMessage: '前往文件设置编辑界面代码',
        description: 'Go edit UI code from plugin page'
    },
    codePresetTag: {
        id: 'mw.superRefactor.settings.code.presetTag',
        defaultMessage: '预设用',
        description: 'Tag marking a dropdown as preset picker'
    },
    codeToolbarTitle: {
        id: 'mw.superRefactor.settings.code.toolbarTitle',
        defaultMessage: '上栏按钮',
        description: 'Toolbar buttons code block title'
    },
    codeToolbarSelectPreset: {
        id: 'mw.superRefactor.settings.code.toolbarSelectPreset',
        defaultMessage: '选择按钮预设…',
        description: 'Toolbar preset dropdown placeholder'
    },
    codeUiSelectPreset: {
        id: 'mw.superRefactor.settings.code.uiSelectPreset',
        defaultMessage: '选择界面预设…',
        description: 'UI preset dropdown placeholder'
    },
    codeClear: {
        id: 'mw.superRefactor.settings.code.clear',
        defaultMessage: '清空',
        description: 'Clear a code box'
    },
    codeClearArmed: {
        id: 'mw.superRefactor.settings.code.clearArmed',
        defaultMessage: '再点一次确认清空',
        description: 'Second-click confirm to clear'
    },
    customCodeTitle: {
        id: 'mw.superRefactor.settings.code.customCodeTitle',
        defaultMessage: '自定义代码',
        description: 'Custom code blocks section title'
    },
    customCodeAdd: {
        id: 'mw.superRefactor.settings.code.customCodeAdd',
        defaultMessage: '新建',
        description: 'Add a new custom code block'
    },
    customCodeHint: {
        id: 'mw.superRefactor.settings.code.customCodeHint',
        defaultMessage: '新建任意语言的代码框；当本扩展名的文件被打开进入编辑状态时，JavaScript 代码会自动运行。',
        description: 'Custom code blocks hint'
    },
    customCodeNamePlaceholder: {
        id: 'mw.superRefactor.settings.code.customCodeNamePlaceholder',
        defaultMessage: '代码名称（可选）',
        description: 'Custom code block name placeholder'
    },
    customCodeRemove: {
        id: 'mw.superRefactor.settings.code.customCodeRemove',
        defaultMessage: '删除',
        description: 'Remove custom code block'
    },
    codePreviewTitle: {
        id: 'mw.superRefactor.settings.code.previewTitle',
        defaultMessage: '预览',
        description: 'Preview section title at bottom of code config'
    },
    // ---- 第十六轮：真代码按钮 / 界面代码 / 映射库 ----
    actPreview: {
        id: 'mw.superRefactor.act.preview',
        defaultMessage: '预览',
        description: 'Action button: show preview'
    },
    actCode: {
        id: 'mw.superRefactor.act.code',
        defaultMessage: '代码',
        description: 'Action button: show code'
    },
    actFormat: {
        id: 'mw.superRefactor.act.format',
        defaultMessage: '格式化',
        description: 'Action button: format content'
    },
    actCopy: {
        id: 'mw.superRefactor.act.copy',
        defaultMessage: '复制',
        description: 'Action button: copy content'
    },
    actClear: {
        id: 'mw.superRefactor.act.clear',
        defaultMessage: '清空',
        description: 'Action button: clear editor content'
    },
    actRenderSource: {
        id: 'mw.superRefactor.act.renderSource',
        defaultMessage: '渲染源',
        description: 'Action button: switch SVG render source'
    },
    actMapLib: {
        id: 'mw.superRefactor.act.mapLib',
        defaultMessage: '映射库',
        description: 'Action button: show HCML map library UI'
    },
    actView: {
        id: 'mw.superRefactor.act.view',
        defaultMessage: '视图',
        description: 'Action dropdown: view switch'
    },
    presetPreviewPair: {
        id: 'mw.superRefactor.preset.previewPair',
        defaultMessage: '预览 + 代码（两个按钮）',
        description: 'Preset: two buttons preview and code'
    },
    presetToolbarTrio: {
        id: 'mw.superRefactor.preset.toolbarTrio',
        defaultMessage: '格式化 / 复制 / 清空（三个按钮）',
        description: 'Preset: three buttons format copy clear'
    },
    presetViewDropdown: {
        id: 'mw.superRefactor.preset.viewDropdown',
        defaultMessage: '视图下拉框（下拉示例）',
        description: 'Preset: view dropdown example'
    },
    presetSourceDropdown: {
        id: 'mw.superRefactor.preset.sourceDropdown',
        defaultMessage: 'SVG 渲染源下拉框',
        description: 'Preset: svg source dropdown'
    },
    presetUiSvg: {
        id: 'mw.superRefactor.preset.uiSvg',
        defaultMessage: 'SVG 渲染源切换界面',
        description: 'Preset: svg source UI code'
    },
    presetUiHcml: {
        id: 'mw.superRefactor.preset.uiHcml',
        defaultMessage: 'HCML 映射库 + 本地映射界面',
        description: 'Preset: hcml map UI code'
    },
    presetUiTools: {
        id: 'mw.superRefactor.preset.uiTools',
        defaultMessage: '通用编辑工具按钮',
        description: 'Preset: generic editor tools UI code'
    },
    codeUiFrameTitle: {
        id: 'mw.superRefactor.settings.code.uiFrameTitle',
        defaultMessage: '界面（在插件中可见，可直接交互）',
        description: 'UI frame section title in plugin panel'
    },
    codeUiFrameHint: {
        id: 'mw.superRefactor.settings.code.uiFrameHint',
        defaultMessage: '这是该扩展名自己编写的界面代码；按钮调用 api 即可操作编辑器。',
        description: 'UI frame hint'
    },
    codeActionFailed: {
        id: 'mw.superRefactor.settings.code.actionFailed',
        defaultMessage: '按钮代码执行出错：{error}',
        description: 'Shown when a button code throws'
    },
    // ---- 第二十二轮：扩展名插件包（导入 / 导出） ----
    importPluginPackage: {
        id: 'mw.superRefactor.settings.code.importPluginPackage',
        defaultMessage: '导入插件包',
        description: 'Import an extension plugin package'
    },
    exportPluginPackage: {
        id: 'mw.superRefactor.settings.code.exportPluginPackage',
        defaultMessage: '导出插件包',
        description: 'Export current extension as a plugin package'
    },
    pluginImportSuccess: {
        id: 'mw.superRefactor.settings.code.pluginImportSuccess',
        defaultMessage: '插件包已导入：.{ext}',
        description: 'Plugin imported success hint'
    },
    pluginImportReplaced: {
        id: 'mw.superRefactor.settings.code.pluginImportReplaced',
        defaultMessage: '插件包已导入并覆盖原有扩展名：.{ext}',
        description: 'Plugin imported and overwrote existing extension'
    },
    pluginImportInvalid: {
        id: 'mw.superRefactor.settings.code.pluginImportInvalid',
        defaultMessage: '插件包无效或格式不正确。',
        description: 'Plugin package invalid hint'
    },
    pluginExportSuccess: {
        id: 'mw.superRefactor.settings.code.pluginExportSuccess',
        defaultMessage: '插件包已导出：.{ext}',
        description: 'Plugin exported success hint'
    },
    pluginPackageHint: {
        id: 'mw.superRefactor.settings.code.pluginPackageHint',
        defaultMessage: '导入插件包会自动新增对应扩展名（含图标）；导出会把当前扩展名的页面代码、按钮代码、图标等全部打包成一个 zip 内的 json。',
        description: 'Plugin package feature hint'
    }
});

// 第二十二轮：扩展名插件包文件格式标识
const SR_PLUGIN_FORMAT = 'sr-ext-plugin';
const SR_PLUGIN_VERSION = 1;

// 与 RFD_LEGEND_ITEMS 的顺序一一对应
const RFD_LEGEND_MESSAGE_KEYS = [
    'legendOval',
    'legendRect',
    'legendDiamond',
    'legendPara',
    'legendComment',
    'legendAssignSingle',
    'legendAssignMulti',
    'legendPorts',
    'legendSeparator',
    'legendEscape'
];

// 超过该字节数的文件不做逐 token 语法高亮与逐行行号渲染，避免打开卡顿
const LARGE_CONTENT_THRESHOLD = 150000;

// 超级重构窗口的界面偏好（文件树/旧版列表、编辑器版本、Monaco 选项）
const SUPER_REFACTOR_SETTINGS_KEY = 'mw-super-refactor-settings';

// 超级重构里新建的文件不属于 sb3 / .rj 结构，按作品 id 存在本地
const EXTRA_STORAGE_PREFIX = 'mw-super-refactor-extra:';

// 未保存的新作品 projectId 固定为 '0'，用页面级随机 token 区分不同的新作品，
// 避免上一个新作品里建的文件被下一个新作品复用
const createNewProjectToken = () =>
    `new-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
let newProjectToken = createNewProjectToken();
const isUnsavedProjectId = id => id === null || typeof id === 'undefined' ||
    String(id) === '' || String(id) === '0';

// .rj / .rj2 包内属于格式本身的路径，其余条目视为用户新建的文件
const RJ_STANDARD_PREFIXES = ['tables/', 'targets/', 'blocks/', 'assets/'];
// .rj3：索引表在 RJ-Index/，角色按目录分 积木/ 代码/ 造型/ 声音/
const isStandardRJ3Path = path => path.indexOf('RJ-Index/') === 0 ||
    path.indexOf('/积木/') !== -1 ||
    path.indexOf('/代码/') !== -1 ||
    path.indexOf('/造型/') !== -1 ||
    path.indexOf('/声音/') !== -1;
const isStandardRJPath = (path, format) => format === 'rj3' ?
    isStandardRJ3Path(path) :
    (path === 'manifest.json' || RJ_STANDARD_PREFIXES.some(prefix => path.startsWith(prefix)));

// 「默认可操作后缀」：新建空白文件或导入文件时，取文件名最后一个点后面的
// 后缀来匹配。命中即用对应类型渲染，其中支持预览的类型会自动出现预览按钮。
const SUPPORTED_EXTS = {
    svg: 'svg', json: 'json', md: 'md', rjf: 'rfd', rfd: 'rfd',
    html: 'html', htm: 'html', hcml: 'hcml', fractch: 'fractch',
    png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', bmp: 'image', webp: 'image',
    wav: 'sound', mp3: 'sound', ogg: 'sound', m4a: 'sound',
    txt: 'text', css: 'text', js: 'text', jsx: 'text', ts: 'text', tsx: 'text',
    xml: 'text', csv: 'text', yml: 'text', yaml: 'text', py: 'text', c: 'text',
    cpp: 'text', h: 'text', java: 'text', sh: 'text', ini: 'text', conf: 'text', log: 'text'
};

// 其中有「代码 / 预览」切换的类型（.rfd 有自己的三模式按钮，不在此列）
const PREVIEWABLE_EXTS = {
    svg: 'svg', md: 'md', html: 'html', htm: 'html', hcml: 'hcml'
};

const HCML_CONVERT_API = 'https://hcml-api.rewp.de5.net/convert';
// 内置本地映射表规模（显示在按钮 title 里，便于确认映射表已随客户端打包）
const HCML_TAG_COUNT = Object.keys(TAG_MAP).length;
const HCML_ATTR_COUNT = Object.keys(ATTR_MAP).length;

// 第二十轮：把内置 TAG_MAP / ATTR_MAP 展开成 [{tag,html}] 列表，
// 供「修改映射库」面板一次性列出全部映射（含内置默认），支持逐条改 / 删。
// 同名中文标签只保留首次（TAG_MAP 优先于 ATTR_MAP），顺序稳定。
const getHcmlBuiltinMaps = () => {
    const seen = Object.create(null);
    const maps = [];
    [TAG_MAP, ATTR_MAP].forEach(dict => {
        Object.keys(dict || {}).forEach(tag => {
            if (seen[tag]) return;
            seen[tag] = true;
            maps.push({tag, html: String(dict[tag]), builtin: true});
        });
    });
    return maps;
};

// 第二十一轮：H5 面板语言。'auto' 取当前编辑器语言，其余按用户显式选择。
// Scratch 语言标签可能为 zh-cn / zh_CN / en / wenyan / geng / zh-geng / wyw 等，
// 归一到 UI_I18N 支持的 en / zh-cn / wenyan / geng；无译文回退中文。
const normalizeUiLocale = locator => {
    const raw = String(locator || '').toLowerCase().replace(/_/g, '-');
    if (raw.indexOf('en') === 0) return 'en';
    if (raw.indexOf('wenyan') === 0 || raw.indexOf('wyw') === 0) return 'wenyan';
    if (raw.indexOf('geng') >= 0 || raw.indexOf('gdzx') >= 0) return 'geng';
    return 'zh-cn';
};

// 映射库每行的「保存修改 / 删除」图标（内联 SVG，随主题 currentColor）。
const ICON_MAP_SAVE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>';
const ICON_MAP_DELETE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>';

const extOfFileName = name => {
    const base = String(name || '').split('/').pop();
    const idx = base.lastIndexOf('.');
    return idx > 0 && idx < base.length - 1 ? base.substring(idx + 1).toLowerCase() : '';
};

const fileTypeOfName = name => SUPPORTED_EXTS[extOfFileName(name)] || 'text';

const previewKindOfName = name => PREVIEWABLE_EXTS[extOfFileName(name)] || null;

// HTML 预览：直接把源码交给 iframe 渲染，sandbox 保证脚本不能访问父页面
const HtmlPreview = ({source, colors}) => (
    <iframe
        title="HTML preview"
        srcDoc={source || ''}
        sandbox="allow-scripts allow-popups"
        style={{
            flex: 1,
            minHeight: 0,
            width: '100%',
            border: `1px solid ${colors.border}`,
            borderRadius: '0 0 4px 4px',
            background: '#ffffff'
        }}
        frameBorder="0"
    />
);

// HCML 预览：把中文标签源码 POST 给转换服务，拿到标准 HTML 后再渲染
class HcmlPreview extends React.Component {
    constructor (props) {
        super(props);
        this.state = {html: '', error: '', loading: true};
        this._cancelled = false;
    }

    componentDidMount () {
        this.convert(this.props.source, this.props.mapMode, this.props.localMaps);
    }

    componentDidUpdate (prevProps) {
        // 源码变化或映射表模式切换都要重新转换，保证预览与当前状态一致
        if (prevProps.source !== this.props.source || prevProps.mapMode !== this.props.mapMode ||
            prevProps.localMaps !== this.props.localMaps) {
            this.convert(this.props.source, this.props.mapMode, this.props.localMaps);
        }
    }

    componentWillUnmount () {
        this._cancelled = true;
    }

    convert (source, mapMode, localMaps) {
        this._cancelled = false;
        this.setState({html: '', error: '', loading: true});
        let text = source || '';

        // 本地映射表：完全在浏览器内转换，不走网络，链路不依赖外部服务
        if (mapMode === 'local') {
            try {
                // 先应用用户自定义的本地映射：把自定义中文标签替换为对应 HTML 标签
                (localMaps || []).forEach(m => {
                    if (!m || !m.tag || !m.html) return;
                    const open = new RegExp('<' + m.tag + '(?=[\\s>/])', 'g');
                    const close = new RegExp('</' + m.tag + '>', 'g');
                    text = text.replace(open, '<' + m.html).replace(close, '</' + m.html + '>');
                });
                // 空源码也给一份最小可渲染 HTML，保证 iframe 链路始终完整
                const html = hcmlToHtml(text) ||
                    '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body></body></html>';
                if (!this._cancelled) this.setState({html, error: '', loading: false});
            } catch (error) {
                if (!this._cancelled) this.setState({html: '', error: error.message, loading: false});
            }
            return;
        }

        fetch(HCML_CONVERT_API, {
            method: 'POST',
            headers: {'Content-Type': 'text/plain;charset=utf-8'},
            body: text
        })
            .then(response => {
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                return response.text();
            })
            .then(html => {
                if (!this._cancelled) this.setState({html, error: '', loading: false});
            })
            .catch(error => {
                if (!this._cancelled) this.setState({html: '', error: error.message, loading: false});
            });
    }

    render () {
        const {colors} = this.props;
        const frameStyle = {
            flex: 1,
            minHeight: 0,
            width: '100%',
            border: `1px solid ${colors.border}`,
            borderRadius: '0 0 4px 4px',
            background: '#ffffff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
            boxSizing: 'border-box'
        };
        if (this.state.loading) {
            return (
                <div style={{...frameStyle, color: colors.textSecondary, fontSize: '13px'}}>
                    <FormattedMessage {...messages.hcmlConverting} />
                </div>
            );
        }
        if (this.state.error) {
            return (
                <div style={{
                    ...frameStyle,
                    color: '#e5534b',
                    fontSize: '12px',
                    fontFamily: 'monospace',
                    whiteSpace: 'pre-wrap'
                }}>
                    <FormattedMessage
                        {...messages.hcmlConvertFailed}
                        values={{error: this.state.error}}
                    />
                </div>
            );
        }
        return (
            <iframe
                title="HCML preview"
                srcDoc={this.state.html}
                sandbox="allow-scripts allow-popups"
                style={{...frameStyle, padding: 0, display: 'block'}}
                frameBorder="0"
            />
        );
    }
}

// 新建文件弹窗最前面的两个动作
const CREATE_ACTIONS = [
    {
        id: 'import',
        label: messages.createTypeImportTitle,
        tag: messages.createActionImportTag,
        desc: messages.createTypeImportDesc
    },
    {
        id: 'blank',
        label: messages.createTypeBlankTitle,
        tag: messages.createActionBlankTag,
        desc: messages.createTypeBlankDesc
    },
    {
        id: 'folder',
        label: messages.createTypeFolderTitle,
        tag: messages.createActionFolderTag,
        desc: messages.createTypeFolderDesc
    }
];

// 「+」新建菜单的文件类型
const CREATE_FILE_TYPES = [
    {ext: 'svg', label: 'SVG', desc: messages.createTypeSvgDesc},
    {ext: 'json', label: 'JSON', desc: messages.createTypeJsonDesc},
    {ext: 'md', label: 'Markdown', desc: messages.createTypeMdDesc},
    {ext: 'rjf', label: 'Remix Jit Flowchart', desc: messages.createTypeRfdDesc},
    {ext: 'fractch', label: 'FRACTCH', desc: messages.createTypeFractchDesc},
    {ext: 'html', label: 'HTML', desc: messages.createTypeHtmlDesc},
    {ext: 'hcml', label: 'HCML', desc: messages.createTypeHcmlDesc}
];

const CREATE_FILE_DEFAULTS = {
    svg: {
        prefix: messages.createDefaultSvgName,
        content: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">\n' +
            '    <rect x="10" y="10" width="80" height="80" fill="#4d97ff"/>\n' +
            '</svg>\n'
    },
    json: {
        prefix: messages.createDefaultJsonName,
        content: '{}'
    },
    md: {
        prefix: messages.createDefaultMdName,
        content: messages.createDefaultMdContent
    },
    rjf: {
        prefix: messages.createDefaultRfdName,
        content: RFD_DEFAULT_TEXT
    },
    fractch: {
        prefix: messages.createDefaultFractchName,
        content: FRACTCH_DEFAULT_TEXT
    },
    html: {
        prefix: messages.createDefaultHtmlName,
        content: `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <title>新网页</title>
</head>
<body>
    <h1>你好，世界！</h1>
    <p>在这里编写 HTML，点击「显示预览」查看页面效果。</p>
</body>
</html>
`
    },
    hcml: {
        prefix: messages.createDefaultHcmlName,
        content: `<超文本标记语言文档>
  <头部>
    <标题>新网页</标题>
  </头部>
  <主体>
    <一级标题>你好，世界！</一级标题>
    <段落>在这里用中文标签编写网页，预览时会通过 HCML 服务转换成 HTML。</段落>
  </主体>
</超文本标记语言文档>
`
    }
};

const splitFileName = name => {
    const path = String(name || '');
    const slash = path.lastIndexOf('/');
    return {
        dir: slash === -1 ? '' : path.substring(0, slash + 1),
        base: slash === -1 ? path : path.substring(slash + 1)
    };
};

const filePrefixOf = name => splitFileName(name).base.replace(/\.[^.]+$/, '');

const DEFAULT_EDITOR_OPTIONS = {
    minimap: true,
    folding: true,
    foldingControls: 'always',
    breadcrumbs: true,
    stickyScroll: true,
    lineNumbers: true,
    indentationGuides: true,
    highlightActiveLine: true,
    smoothScrolling: true,
    mouseWheelZoom: true,
    fontSize: 13,
    tabSize: 4,
    renderWhitespace: 'selection'
};

const loadSuperRefactorSettings = () => {
    try {
        const raw = localStorage.getItem(SUPER_REFACTOR_SETTINGS_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
        return {};
    }
};

// ---------------------------------------------------------------------------
// .rj 分片视图辅助函数：当前作品是 .rj 时，文件面板直接列出 .rj 内部
// 真实的分片文件（manifest / tables / targets / blocks / assets），
// 而不是把已加载的 VM 重新序列化成 sb3 视图。
// ---------------------------------------------------------------------------
const RJ_IMAGE_EXTS = ['png', 'bmp', 'jpeg', 'jpg', 'gif', 'webp'];
const RJ_IMAGE_MIME = {
    png: 'image/png',
    bmp: 'image/bmp',
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp'
};

const rjExtOf = path => {
    const idx = path.lastIndexOf('.');
    return idx === -1 ? '' : path.substring(idx + 1).toLowerCase();
};

// 展示顺序：清单 → 名称表/索引表 → 角色数据/代码 → 积木 → 二次加载缓存 → 资源 → 其它
// 兼容 .rj / .rj2（tables/、targets/、blocks/、assets/）与 .rj3（RJ-Index/、<角色>/积木|代码|造型|声音/）
const rjPathRank = path => {
    if (path === 'manifest.json' || path === 'RJ-Index/manifest.json') return 0;
    if (path.indexOf('RJ-Index/') === 0) return 1;
    if (path.indexOf('tables/') === 0) return 1;
    if (path.indexOf('/代码/') !== -1) return 2;
    if (path.indexOf('targets/') === 0) return 2;
    if (path.indexOf('blocks/prebuilt/') === 0) return 4;
    if (path.indexOf('blocks/') === 0) return 3;
    if (path.indexOf('/积木/') !== -1) return 3;
    if (path.indexOf('assets/') === 0) return 5;
    if (path.indexOf('/造型/') !== -1 || path.indexOf('/声音/') !== -1) return 5;
    return 6;
};

const rjNumericSuffix = path => {
    const m = path.match(/(\d+)\.json$/);
    return m ? parseInt(m[1], 10) : -1;
};

const rjPathCompare = (a, b) => {
    const rankDiff = rjPathRank(a) - rjPathRank(b);
    if (rankDiff !== 0) return rankDiff;
    const na = rjNumericSuffix(a);
    const nb = rjNumericSuffix(b);
    if (na !== -1 && nb !== -1 && na !== nb) return na - nb;
    return a < b ? -1 : (a > b ? 1 : 0);
};

const uint8ArrayToDataURL = (u8, mime) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('读取图片数据失败'));
    reader.readAsDataURL(new Blob([u8], {type: mime}));
});

class SuperRefactorModalContainer extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleClose',
            'handleFileChange',
            'selectFile',
            'handleRefresh',
            'handleRWWorktreeSaved',
            'applyChanges',
            'refreshStage',
            'downloadProject',
            'saveBlobAs',
            'getProjectFiles',
            'toggleViewMode',
            'toggleHcmlMapMode',
            'handleEditorScroll',
            'handleEditorKeyDown',
            'handleMonacoMessage',
            'sendToMonacoIframe',
            'handleWindowResize',
            'openSettings',
            'closeSettings',
            'toggleNavGroup',
            'setFileViewMode',
            'setEditorVersion',
            'setEditorOption',
            'resetEditorOptions',
            'setWordWrapFromApi',
            'currentExtNameOfEditor',
            'getEditorOptionsForExt',
            'saveEditorOptionsForExt',
            'setEditorOptionForExt',
            'resetEditorOptionsForExt',
            'toggleFolder',
            'openCreateMenu',
            'closeCreateMenu',
            'handleCreateFileOfType',
            'startRenameFile',
            'handleRenameValueChange',
            'handleRenameKeyDown',
            'commitRename',
            'handleCreateAction',
            'createBlankFile',
            'handleImportFiles',
            'openFileContextMenu',
            'closeFileContextMenu',
            'renderFileLabel',
            'setRfdMode',
            'handleRfdDisplayChange',
            'toggleRfdLegend',
            'handleRfdPreviewClick',
            'handleRfdAddFlow',
            'handleRfdClearConnections',
            'handleRfdDownloadSvg',
            'updateRfdContent',
            'saveExtraFiles',
            'loadStoredExtraFiles',
            'withStoredExtraFiles',
            'getFractchBridge',
            'getProjectForFractch',
            'fractchCheck',
            'fractchApply',
            'fractchRun',
            'setFractchPanelTab',
            'toggleFractchPanel',
            'clearFractchOutput',
            'insertFractchSnippet',
            'renderFractchPanel',
            'renderFractchEditor',
            'checkSourceDeep',
            'setFractchApplyMode',
            'selectAllFractchApplyTargets',
            'selectNoneFractchApplyTargets',
            'createFolder',
            'getThemePrimaryColor',
            'renderCreateMenuWindow',
            'renderFractchApplyTargetWindow',
            'updateConfig',
            'resetAllConfig',
            'setAppearancePage',
            'setCustomCss',
            'applyCssPreset',
            'applyIconPreset',
            'openIconUploadWindow',
            'closeIconUploadWindow',
            'handleIconFileUpload',
            'setIconKind',
            'setIconValue',
            'resetIcon',
            'confirmIconUpload',
            'setAddFileEnabled',
            'moveExtension',
            'updateExtensionField',
            'addNewExtension',
            'removeExtension',
            'addEditorButton',
            'updateEditorButton',
            'removeEditorButton',
            'addPluginItem',
            'updatePluginItem',
            'removePluginItem',
            'addPluginParam',
            'updatePluginParam',
            'removePluginParam',
            'gotoAppearanceIcon',
            'gotoAddFileForExt',
            'setPluginPageExt',
            'savePluginParamValue',
            'openPluginParamWindow',
            'closePluginParamWindow',
            'setPluginParamDraftValue',
            'savePluginParamWindow',
            'handlePluginButtonAction',
            'toggleUrlPreview',
            'injectCustomCss',
            // 第十三轮：纯代码配置模式
            'openCodeConfig',
            'setCodeConfigExt',
            'setConfigCode',
            'setConfigCodeUiHtml',
            'setCodePresetGroup',
            'applyCodePreset',
            'applyConfigCode',
            'reloadConfigCode',
            'setNewExtDraft',
            'addNewExtensionInline',
            'confirmResetAll',
            // 第十四轮：两类代码框 + 预设下拉 + 自定义代码块
            'insertToolbarPreset',
            'insertUiPreset',
            'addCustomCode',
            'updateCustomCode',
            'removeCustomCode',
            'clearCodeBox',
            'renderCodePreview',
            // 第十六轮：真代码按钮 / 界面代码 / 浮动应用
            'handlePluginDropdownAction',
            'updateUiState',
            'buildSrApi',
            'runActionCode',
            'setEditorContentByApi',
            'formatEditorContentByApi',
            'copyEditorContentByApi',
            'renderUiFrame',
            // 第二十二轮：扩展名插件包导入 / 导出
            'exportPluginPackage',
            'triggerPluginImport',
            'handlePluginImportFile',
            // 第二十四轮：跨窗口实例同步配置（新建扩展名等）
            'handleConfigStorage',
            // 第二十五轮：超级重构插件广场（iframe 通信 + 导入插件包）
            'handlePluginPlazaMessage',
            'importPluginFromPlaza',
            'forwardGithubReadForPlaza'
        ]);

        const savedSettings = loadSuperRefactorSettings();
        const savedConfig = srLoadConfig();

        this.state = {
            files: [],
            currentFile: 0,
            content: '',
            message: '',
            searchQuery: '',
            filteredFiles: [],
            viewMode: 'code', // code or preview for SVG
            urlPreviewUrl: '', // 第二十四轮：插件按钮嵌入的 URL 预览地址（如 BFPP ?code=），空表示不显示
            // HCML 预览使用的映射表：network = 网络转换服务 / local = 内置本地映射表
            hcmlMapMode: 'network',
            wordWrap: savedSettings.wordWrap !== false, // 自动换行（可由参数面板改动并持久化）
            // 文件面板显示方式：tree = 新版树状结构，list = 旧版平铺列表
            fileViewMode: savedSettings.fileViewMode === 'list' ? 'list' : 'tree',
            // 编辑器版本：新版 Monaco / 旧版内置编辑器（默认新版）
            useMonacoEditor: savedSettings.useMonacoEditor !== false,
            editorOptions: Object.assign({}, DEFAULT_EDITOR_OPTIONS, savedSettings.editorOptions || {}),
            monacoIframeReady: false, // iframe 中的 Monaco 是否就绪
            monacoIframeKey: 0, // 重新打开窗口时强制重建 iframe
            settingsVisible: false, // 设置自由窗口是否打开
            collapsedFolders: {}, // 树状结构中已折叠的文件夹路径
            // .rfd 流程图：编辑 / 预览 / 编辑+预览，以及描述面板、热点连线的显示范围
            rfdMode: 'both',
            rfdLegendOpen: true,
            rfdDisplay: 'both', // both | id | hotspot | none
            rfdPending: null, // 已点选的起点热点 {blockId, side}
            // FRACTCH 代码模式（从 MistWarp code 模式移植）
            fractchPanelOpen: true,
            fractchPanelTab: 'problems', // problems | output | reference
            fractchProblems: [],
            fractchOutput: [],
            fractchReferenceQuery: '',
            fractchApplied: false,
            fractchApplyTargetVisible: false, // 应用目标选择弹窗
            fractchApplyMode: 'current',      // current = 应用到当前所选角色 / choose = 选择应用
            fractchApplyStage: false,         // choose 模式：是否应用到背景（Stage）
            fractchApplySprites: [],          // choose 模式：应用到的角色名列表
            fractchApplyRunAfter: false,      // 应用后是否点绿旗
            modalInstanceKey: 0,              // 每次关闭后递增，强制窗口实例重建，避免二次打不开
            // 新建文件的类型选择弹窗、文件重命名、右键菜单
            createMenuVisible: false,
            renamingFileId: null,
            renameValue: '',
            renameWholeName: false, // 输入框接受完整文件名（含扩展名）
            fileContextMenu: null, // {x, y, fileId}
            // 新设置面板（高级设置式左侧栏）：srConfig 存所有可配置项
            srConfig: savedConfig,
            settingsGroup: 'general', // general | files | plugins
            settingsPage: 'editor',   // editor | appearance | addfile（通用/files 组内页面）
            collapsedNavGroups: {},   // 左栏分组独立折叠状态（与 settingsGroup 解耦，参考高级设置）
            settingsQuery: '',
            pluginPageExt: '',        // 插件组当前选中的扩展名
            iconUploadExt: '',        // 正在更换图标的扩展名
            iconUploadVisible: false,
            iconUploadTab: 'file',    // file | url
            iconUploadUrl: '',
            iconUploadPreview: null,  // {kind, value} 待确认
            cssPresetApplied: false,
            pluginParamWindow: null,  // {ext, itemId, draft:{}}
            pluginSavedFlash: false,
            // ---- 第十三轮：纯代码配置模式 ----
            configCodeExt: '',        // 代码配置当前选中的扩展名
            configCode: '',           // 上栏按钮代码编辑区（editorButtons 的 JSON 数组文本）
            configCodeUiHtml: '',     // 插件界面 H5 代码编辑区
            configCodeByExt: {},      // {ext: {code, uiHtml, customCodes}} 暂存所有扩展名的编辑
            configCustomCodes: [],    // 当前扩展名的自定义代码块 [{id,name,language,code}]
            clearArmed: '',           // 清空二次确认标记：toolbar | ui | custom:<id>
            configCodeFlash: '',      // applied | invalid | mismatch | newExtInvalid
            // 第十六轮：按扩展名的界面运行时状态（svg 渲染源 / hcml 映射库 + 本地映射）
            srUiState: (savedConfig.uiState && typeof savedConfig.uiState === 'object') ? savedConfig.uiState : {},
            pluginUiKey: 0,           // 插件面板界面 iframe 重建计数
            srUiFrameVisible: false,  // 代码配置页「显示界面」切换
            newExtDraft: '',          // 内联新增扩展名输入
            resetArmed: false,        // 恢复默认二次确认
            modalWidth: Math.min(1100, window.innerWidth - 60),
            modalHeight: Math.min(700, window.innerHeight - 80)
        };
        
        this.monacoIframeRef = React.createRef();
        this.modalRootRef = React.createRef();
        this.importFileInputRef = React.createRef();
        this.pluginImportInputRef = React.createRef();
        this._monacoReadySource = null;
    }

    componentDidMount () {
        this.loadProjectFiles();
        this.applyThemeToWindow();
        this.injectCustomCss();
        window.addEventListener('resize', this.handleWindowResize);
        window.addEventListener('message', this.handleMonacoMessage);
        // 第二十四轮：两个 SuperRefactorModal 实例（嵌入 tab + 浮动窗口）各自持有一份
        // srConfig。一个实例新建/导入扩展名后写 localStorage，另一个实例的 srConfig 仍是旧的，
        // 于是「插件列表里找不到新建的 tab」。用 storage 事件让另一实例即时重载配置。
        window.addEventListener('storage', this.handleConfigStorage);
        // 第二十五轮：超级重构插件广场 iframe 的 postMessage 通信
        window.addEventListener('message', this.handlePluginPlazaMessage);
        // remix 模式 AI / rw 终端执行 rw save 后，刷新代码区以显示刚保存的代码
        window.addEventListener('rw-worktree-saved', this.handleRWWorktreeSaved);
    }

    // rw 工作树保存后重新读取当前作品文件；若正在查看刚保存的文件则保持定位
    handleRWWorktreeSaved (e) {
        if (this._cancelled) return;
        const current = this.state.files[this.state.currentFile];
        const currentName = current && (current.originalName || current.name);
        const saved = (e && e.detail && Array.isArray(e.detail.saved)) ? e.detail.saved : [];
        Promise.resolve(this.loadProjectFiles()).then(() => {
            const targetName = saved.find(p => p === currentName) || saved[0] || currentName;
            if (!targetName) return;
            const idx = this.state.filteredFiles.findIndex(f => (f.originalName || f.name) === targetName);
            if (idx >= 0) this.selectFile(idx);
        }).catch(() => {});
    }

    // 另一窗口实例写入 super-refactor 配置时，同步本实例的 srConfig / srUiState。
    handleConfigStorage (e) {
        if (!e || e.key !== 'mw-super-refactor-config' || !e.newValue) return;
        try {
            const cfg = srLoadConfig();
            this.setState({
                srConfig: cfg,
                srUiState: (cfg.uiState && typeof cfg.uiState === 'object') ? cfg.uiState : {},
                collapsedNavGroups: Object.assign({}, this.state.collapsedNavGroups, {plugins: false})
            });
        } catch (err) { /* 忽略损坏的配置 */ }
    }

    componentDidUpdate (prevProps) {
        // 关闭主窗口时：收起设置窗口，并递增 key 让 Modal 实例在下次打开时彻底重建，
        // 规避窗口系统 hide/destroy 后复用 stale 窗口导致“再次点击打不开”的问题。
        if (prevProps.visible === true && this.props.visible === false) {
            this.setState(prevState => ({
                settingsVisible: false,
                createMenuVisible: false,
                fractchApplyTargetVisible: false,
                modalInstanceKey: prevState.modalInstanceKey + 1
            }));
        }
        if (prevProps.visible === false && this.props.visible === true && !this.props.embedded) {
            // 浮动窗口由菜单/快捷键/命令面板打开：不切 tab（它是独立窗口），
            // 只重建 Monaco iframe 并重新读取当前作品的文件列表。
            this.setState(prevState => ({
                monacoIframeReady: false,
                monacoIframeKey: prevState.monacoIframeKey + 1
            }));
            this.loadProjectFiles();
        }

        if (prevProps.theme !== this.props.theme) {
            this.applyThemeToWindow();
        }

        // 切换作品：本地新建文件按作品隔离，需要重新读取
        if (prevProps.projectId !== this.props.projectId) {
            this.handleProjectSwitch(
                prevProps.projectId,
                this.props.projectId,
                prevProps.loadingState === LoadingState.CREATING_NEW
            );
        }
        
        // 主题变化时更新 Monaco iframe
        if (this.state.useMonacoEditor && this.state.monacoIframeReady) {
            const isDarkTheme = this.props.theme && typeof this.props.theme.isDark === 'function' ? this.props.theme.isDark() : false;
            this.sendToMonacoIframe({
                type: 'monaco-set-theme',
                theme: isDarkTheme ? 'vs-dark' : 'vs-light'
            });
        }
    }

    componentWillUnmount () {
        window.removeEventListener('resize', this.handleWindowResize);
        window.removeEventListener('message', this.handleMonacoMessage);
        window.removeEventListener('storage', this.handleConfigStorage);
        window.removeEventListener('message', this.handlePluginPlazaMessage);
        window.removeEventListener('rw-worktree-saved', this.handleRWWorktreeSaved);
        clearTimeout(this._codeFlashTimer);
        clearTimeout(this._resetArmTimer);
    }

    handleWindowResize () {
        this.setState({
            modalWidth: Math.min(1100, window.innerWidth - 60),
            modalHeight: Math.min(700, window.innerHeight - 80)
        });
    }

    applyThemeToWindow () {
        const {theme} = this.props;
        const isDarkTheme = theme && typeof theme.isDark === 'function' ? theme.isDark() : false;
        

        
        // 延迟执行以确保窗口已创建
        setTimeout(() => {
            const windowElements = document.querySelectorAll(
                '#superRefactorModal, #superRefactorSettingsModal'
            );
            windowElements.forEach(windowElement => {
                if (isDarkTheme) {
                    windowElement.classList.add('dark-theme');
                    windowElement.style.background = 'var(--ui-secondary)';
                    windowElement.style.color = 'var(--text-primary)';

                    // 标题栏也变成纯黑，避免窗口顶部仍是灰色
                    const headerElement = windowElement.querySelector('.addon-window-header');
                    if (headerElement) {
                        headerElement.style.background = 'var(--ui-secondary)';
                        headerElement.style.borderBottomColor = 'var(--ui-modal-inset, var(--text-primary))';
                    }

                    // 同时也设置内部元素的样式
                    const contentElement = windowElement.querySelector('.addon-window-content');
                    if (contentElement) {
                        contentElement.style.background = 'var(--ui-secondary)';
                        contentElement.style.color = 'var(--text-primary)';
                    }
                    const modalContentElement = windowElement.querySelector('.modal-window-content');
                    if (modalContentElement) {
                        modalContentElement.style.background = 'var(--ui-secondary)';
                    }

                    // 设置输入框和文本区域的样式（文本编辑器区域保持原有深色）
                    const inputs = windowElement.querySelectorAll('input, textarea');
                    inputs.forEach(input => {
                        input.style.background = 'var(--ui-modal-inset, var(--ui-secondary))';
                        input.style.color = 'var(--text-primary)';
                        input.style.borderColor = 'var(--ui-modal-inset, var(--text-primary))';
                    });

                } else {
                    windowElement.classList.remove('dark-theme');
                    windowElement.style.background = '';
                    windowElement.style.color = '';

                    const headerElement = windowElement.querySelector('.addon-window-header');
                    if (headerElement) {
                        headerElement.style.background = '';
                        headerElement.style.borderBottomColor = '';
                    }
                    
                    // 移除内部元素的样式
                    const contentElement = windowElement.querySelector('.addon-window-content');
                    if (contentElement) {
                        contentElement.style.background = '';
                        contentElement.style.color = '';
                    }
                    const modalContentElement = windowElement.querySelector('.modal-window-content');
                    if (modalContentElement) {
                        modalContentElement.style.background = '';
                    }
                    
                    // 移除输入框和文本区域的样式
                    const inputs = windowElement.querySelectorAll('input, textarea');
                    inputs.forEach(input => {
                        input.style.background = '';
                        input.style.color = '';
                        input.style.borderColor = '';
                    });
                }
            });
        }, 100);
    }

    // 从项目中获取所有文件（JSON、图片、声音等）
    getProjectFiles () {
        const files = [];
        
        if (!this.props.vm) return files;
        
        const runtime = this.props.vm.runtime;
        if (!runtime) return files;

        // 1. 项目JSON
        const projectJson = this.props.vm.toJSON();
        if (projectJson) {
            files.push({
                id: 'project.json',
                name: 'project.json',
                type: 'json',
                content: projectJson,
                size: projectJson.length
            });
        }

        // 2. 获取所有角色的造型和声音
        const targets = runtime.targets || [];
        targets.forEach((target, targetIndex) => {
            const targetName = target.getName ? target.getName() : `target_${targetIndex}`;
            const isStage = target.isStage;

            // 获取造型
            const costumes = target.getCostumes ? target.getCostumes() : [];
            costumes.forEach((costume, costumeIndex) => {
                if (costume.asset) {
                    const ext = costume.asset.dataFormat || 'png';
                    const fileName = isStage 
                        ? `stage/${costume.name}.${ext}`
                        : `${targetName}/costumes/${costume.name}.${ext}`;
                    
                    // 处理不同类型的资产
                    let content = null;
                    let type = 'image';
                    
                    if (ext.toLowerCase() === 'svg') {
                        // SVG 文件应该是文本
                        type = 'svg';
                        if (typeof costume.asset.data === 'string') {
                            content = costume.asset.data;
                        } else if (costume.asset.data) {
                            // 如果是 ArrayBuffer，尝试转换为字符串
                            try {
                                content = new TextDecoder('utf-8').decode(costume.asset.data);
                            } catch (e) {
                                console.error('转换 SVG 失败:', e);
                            }
                        }
                    } else {
                        // 其他图片格式
                        type = 'image';
                        if (costume.asset.data) {
                            // 确保是 Base64 字符串
                            if (typeof costume.asset.data === 'string' && costume.asset.data.startsWith('data:')) {
                                content = costume.asset.data;
                            } else {
                                console.error('图片资产格式不支持预览:', costume.asset.data);
                            }
                        }
                    }
                    
                    files.push({
                        id: `target:${target.id}:costume:${costumeIndex}:asset:${costume.asset.id}`,
                        name: fileName,
                        type: type,
                        content: content,
                        size: content ? content.length : 0,
                        assetType: costume.asset.assetType ? costume.asset.assetType.name : 'image',
                        costume: costume,
                        targetId: target.id,
                        costumeIndex: costumeIndex,
                        isStage: isStage
                    });
                }
            });

            // 获取声音
            const sounds = target.getSounds ? target.getSounds() : [];
            sounds.forEach((sound, soundIndex) => {
                if (sound.asset) {
                    const ext = sound.asset.dataFormat || 'wav';
                    const fileName = isStage
                        ? `stage/sounds/${sound.name}.${ext}`
                        : `${targetName}/sounds/${sound.name}.${ext}`;
                    
                    files.push({
                        id: `target:${target.id}:sound:${soundIndex}:asset:${sound.asset.id}`,
                        name: fileName,
                        type: 'sound',
                        content: sound.asset.data,
                        size: sound.asset.data ? sound.asset.data.length : 0,
                        assetType: sound.asset.assetType ? sound.asset.assetType.name : 'sound',
                        targetId: target.id,
                        isStage: isStage
                    });
                }
            });
        });

        return files;
    }

    async loadProjectFiles () {
        // 当前打开的是 .rj：直接展示 .rj 内部真实的分片文件结构，
        // 而不是把已加载的 VM 重新序列化成 sb3 视图。
        if (hasCurrentRJ()) {
            try {
                await this.loadRJFiles();
                return;
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error('读取 .rj 分片失败，回退到 sb3 视图：', e);
            }
        }

        const files = this.withStoredExtraFiles(this.getProjectFiles());
        
        if (files.length > 0) {
            let content = files[0].content;
            // 如果是JSON文件，自动格式化显示
            if (files[0].type === 'json') {
                content = this.formatJSON(content);
            }
            
            this.setState({
                files: files,
                filteredFiles: files,
                currentFile: 0,
                content: content
            });
        }
    }

    /**
     * 列出当前 .rj / .rj2 / .rj3 内部的真实分片文件（只读预览）：
     *   .rj/.rj2：manifest.json、tables/*.json、targets/*.json、blocks/*、assets/*
     *   .rj3：RJ-Index/*.json、<角色>/积木/blocks.xml、<角色>/代码/meta.json、
     *         <角色>/造型/*、<角色>/声音/*
     */
    async loadRJFiles () {
        const zip = await getCurrentRJZip();
        if (!zip) throw new Error('.rj 数据不可用');

        const format = await getCurrentRJFormat();
        const paths = Object.keys(zip.files).filter(p => !zip.files[p].dir);
        paths.sort(rjPathCompare);

        const buildFile = async path => {
            const entry = zip.file(path);
            if (!entry) return null;
            const ext = rjExtOf(path);
            // 包内不属于 .rj / .rj2 / .rj3 格式结构的条目 = 之前新建并写到作品里的文件，
            // 读出来后按可编辑的新建文件复用
            const custom = !isStandardRJPath(path, format);
            const flags = custom ? {readOnly: false, custom: true} : {readOnly: true};
            try {
                if (ext === 'json') {
                    const text = await entry.async('string');
                    return {id: path, name: path, type: 'json', content: text, size: text.length, ...flags};
                }
                if (ext === 'svg') {
                    const text = await entry.async('string');
                    return {id: path, name: path, type: 'svg', content: text, size: text.length, ...flags};
                }
                if (RJ_IMAGE_EXTS.indexOf(ext) !== -1) {
                    const u8 = await entry.async('uint8array');
                    const dataURL = await uint8ArrayToDataURL(u8, RJ_IMAGE_MIME[ext] || 'image/png');
                    return {id: path, name: path, type: 'image', content: dataURL, size: u8.byteLength, ...flags};
                }
                if (ext === 'wav' || ext === 'mp3') {
                    const u8 = await entry.async('uint8array');
                    return {id: path, name: path, type: 'sound', content: u8, size: u8.byteLength, ...flags};
                }
                const text = await entry.async('string');
                return {id: path, name: path, type: 'text', content: text, size: text.length, ...flags};
            } catch (e) {
                return {
                    id: path,
                    name: path,
                    type: 'text',
                    content: this.t(messages.readFailed, {reason: e.message}),
                    size: 0,
                    ...flags
                };
            }
        };

        // 分批并行读取，避免超大作品一次性解压全部资源把内存打爆
        const results = await mapLimit(paths, 8, buildFile);
        const files = this.withStoredExtraFiles(results.filter(Boolean));

        if (files.length > 0) {
            let content = files[0].content;
            if (files[0].type === 'json') {
                content = this.formatJSON(content);
            }
            this.setState({
                files,
                filteredFiles: files,
                currentFile: 0,
                content
            });
        }
    }

    handleClose () {
        this.props.onClose(!!this.props.embedded);
    }

    // 界面文案统一从这里取，便于翻译
    t (descriptor, values) {
        return this.props.intl.formatMessage(descriptor, values);
    }

    handleRefresh () {
        this.loadProjectFiles();
        this.setState({ message: this.t(messages.refreshed) });
        setTimeout(() => this.setState({ message: '' }), 2000);
    }

    // 作品切换：进入新作品换 token，新作品保存出真实 id 后迁移本地文件
    handleProjectSwitch (prevId, nextId, savedNewProject) {
        const prevUnsaved = isUnsavedProjectId(prevId);
        const nextUnsaved = isUnsavedProjectId(nextId);
        if (prevUnsaved && !nextUnsaved) {
            // 只有「新作品保存后拿到 id」才迁移；打开已有作品不能继承新作品里建的文件
            if (savedNewProject) this.migrateSessionExtrasToProject(nextId);
        } else if (!prevUnsaved && nextUnsaved) {
            newProjectToken = createNewProjectToken();
        }
    }

    handleFileChange (e) {
        const content = e.target.value;
        const files = [...this.state.files];
        files[this.state.currentFile].content = content;
        this.setState({files, content}, () => {
            if (files[this.state.currentFile].custom) this.saveExtraFiles();
        });
    }

    // -----------------------------------------------------------------------
    // 新建 / 重命名文件
    // -----------------------------------------------------------------------
    getExtraStorageKey () {
        const projectId = this.props.projectId;
        if (isUnsavedProjectId(projectId)) {
            // 新作品用本次页面会话的 token，换作品后不会读到别的作品里建的文件
            return `${EXTRA_STORAGE_PREFIX}${newProjectToken}`;
        }
        return `${EXTRA_STORAGE_PREFIX}project:${projectId}`;
    }

    // 新作品保存出真实 id 后，把本次新作品里建的文件迁到该作品名下
    migrateSessionExtrasToProject (projectId) {
        if (isUnsavedProjectId(projectId)) return;
        try {
            const fromKey = `${EXTRA_STORAGE_PREFIX}${newProjectToken}`;
            const toKey = `${EXTRA_STORAGE_PREFIX}project:${projectId}`;
            const raw = localStorage.getItem(fromKey);
            if (!raw || localStorage.getItem(toKey)) return;
            localStorage.setItem(toKey, raw);
            localStorage.removeItem(fromKey);
        } catch (e) {
            // localStorage 不可用时忽略
        }
    }

    // 新建的文件不属于 sb3 / .rj 结构，按作品 id 存到本地，刷新后仍能找回
    loadStoredExtraFiles () {
        const normalize = list => {
            if (!Array.isArray(list)) return [];
            return list
                .filter(item => item && typeof item.name === 'string')
                .map((item, index) => {
                    const content = typeof item.content === 'string' ? item.content : '';
                    return {
                        id: `extra:${item.name}:${index}`,
                        name: item.name,
                        // 旧版本只存 .rfd，没有 type 字段
                        type: typeof item.type === 'string' ? item.type : 'rfd',
                        content,
                        size: content.length,
                        custom: true
                    };
                });
        };
        try {
            const raw = localStorage.getItem(this.getExtraStorageKey());
            if (raw) return normalize(JSON.parse(raw));
            // 兼容旧版本的 .rfd 存储键（只对已保存的作品生效，新作品不再复用）
            if (isUnsavedProjectId(this.props.projectId)) return [];
            const legacy = localStorage.getItem(`mw-super-refactor-rfd:${this.props.projectId}`);
            return legacy ? normalize(JSON.parse(legacy)) : [];
        } catch (e) {
            return [];
        }
    }

    withStoredExtraFiles (files) {
        const list = Array.isArray(files) ? files.slice() : [];
        const existing = {};
        list.forEach(file => {
            existing[file.name] = true;
        });
        this.loadStoredExtraFiles().forEach(file => {
            if (!existing[file.name]) list.push(file);
        });
        return list;
    }

    saveExtraFiles () {
        try {
            const stored = this.state.files
                .filter(file => file.custom)
                .map(file => ({name: file.name, type: file.type, content: file.content}));
            localStorage.setItem(this.getExtraStorageKey(), JSON.stringify(stored));
        } catch (e) {
            // 隐私模式下 localStorage 可能不可用，忽略即可
        }
    }

    filterFiles (files, query) {
        const keyword = String(query || '').toLowerCase();
        return files.filter(file => file.name.toLowerCase().includes(keyword));
    }

    // 新建文件的目录：与当前选中文件同目录
    getCurrentDirectory () {
        const current = this.state.files[this.state.currentFile];
        return splitFileName(current ? current.name : '').dir;
    }

    openCreateMenu () {
        this.setState({createMenuVisible: true});
    }

    closeCreateMenu () {
        this.setState({createMenuVisible: false});
    }

    // 新建文件弹窗最前面的两个动作
    handleCreateAction (action) {
        if (action === 'import') {
            if (this.importFileInputRef.current) this.importFileInputRef.current.click();
            return;
        }
        if (action === 'blank') this.createBlankFile();
        if (action === 'folder') this.createFolder();
    }

    // 在当前目录下新建文件夹（用 .keep 占位文件让文件树渲染出空目录）
    createFolder () {
        const files = this.state.files;
        const dir = this.getCurrentDirectory();
        const usedNames = {};
        files.forEach(file => { usedNames[file.name] = true; });
        const base = this.t(messages.createDefaultFolderName);
        let folderName = base;
        let seq = 2;
        while (usedNames[`${dir}${folderName}/.keep`]) {
            folderName = `${base}${seq}`;
            seq++;
        }
        const name = `${dir}${folderName}/.keep`;
        const newFile = {
            id: `extra:${name}:${Date.now()}`,
            name,
            type: 'text',
            content: '',
            size: 0,
            custom: true
        };
        const nextFiles = files.concat(newFile);
        this.setState({
            files: nextFiles,
            filteredFiles: this.filterFiles(nextFiles, this.state.searchQuery),
            searchQuery: '',
            createMenuVisible: false,
            viewMode: 'code'
        }, () => {
            this.saveExtraFiles();
        });
    }

    // 创建一个没有名称的空文件，随后输入框等待用户输入完整文件名
    createBlankFile () {
        const files = this.state.files;
        const dir = this.getCurrentDirectory();
        const usedNames = {};
        files.forEach(file => {
            usedNames[file.name] = true;
        });
        const untitled = this.t(messages.untitledFileName);
        let name = `${dir}${untitled}`;
        let seq = 2;
        while (usedNames[name]) {
            name = `${dir}${untitled}${seq}`;
            seq++;
        }
        const newFile = {
            id: `extra:${name}:${Date.now()}`,
            name,
            type: 'text',
            content: '',
            size: 0,
            custom: true
        };
        const nextFiles = files.concat(newFile).map(file => Object.assign({}, file, {
            selected: file.id === newFile.id
        }));
        this.setState({
            files: nextFiles,
            filteredFiles: nextFiles,
            searchQuery: '',
            currentFile: nextFiles.findIndex(file => file.id === newFile.id),
            content: '',
            rfdPending: null,
            createMenuVisible: false,
            renamingFileId: newFile.id,
            renameValue: '',
            renameWholeName: true,
            viewMode: 'code'
        }, () => {
            this.saveExtraFiles();
        });
    }

    // 导入本机文件到当前目录（与新建文件一样按作品存到本地，刷新后仍在）
    handleImportFiles (e) {
        const input = e.target;
        const list = Array.from(input.files || []);
        input.value = ''; // 允许重复选择同一个文件
        if (!list.length) return;

        const dir = this.getCurrentDirectory();
        const usedNames = {};
        this.state.files.forEach(file => {
            usedNames[file.name] = true;
        });
        const uniqueName = fileName => {
            const dot = fileName.lastIndexOf('.');
            const stem = dot > 0 ? fileName.substring(0, dot) : fileName;
            const suffix = dot > 0 ? fileName.substring(dot) : '';
            let candidate = fileName;
            let seq = 2;
            while (usedNames[`${dir}${candidate}`]) {
                candidate = `${stem}-${seq}${suffix}`;
                seq++;
            }
            usedNames[`${dir}${candidate}`] = true;
            return candidate;
        };
        const readOne = file => new Promise(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => resolve('');
            if (fileTypeOfName(file.name) === 'image') reader.readAsDataURL(file);
            else reader.readAsText(file);
        });

        Promise.all(list.map(file => {
            const safeName = file.name.replace(/[\\/]/g, '_');
            const name = `${dir}${uniqueName(safeName)}`;
            return readOne(file).then(content => ({
                id: `extra:${name}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
                name,
                type: fileTypeOfName(name),
                content,
                size: content.length,
                custom: true
            }));
        })).then(imported => {
            const firstId = imported[0].id;
            const nextFiles = this.state.files.concat(imported).map(file => Object.assign({}, file, {
                selected: file.id === firstId
            }));
            const firstIndex = nextFiles.findIndex(file => file.id === firstId);
            this.setState({
                files: nextFiles,
                filteredFiles: nextFiles,
                searchQuery: '',
                currentFile: firstIndex,
                content: nextFiles[firstIndex] ? nextFiles[firstIndex].content : '',
                createMenuVisible: false,
                renamingFileId: null,
                renameValue: '',
                renameWholeName: false,
                viewMode: 'code'
            }, () => {
                this.saveExtraFiles();
                if (this.state.useMonacoEditor && this.state.monacoIframeReady) this.sendMonacoInit();
            });
        });
    }

    // 按类型在当前目录下创建文件，随后文件名变成输入框等待用户命名
    handleCreateFileOfType (ext) {
        const builtinDefaults = CREATE_FILE_DEFAULTS[ext];
        const configured = srFindExtension(this.state.srConfig, ext);
        if (!builtinDefaults && !configured) return;

        const files = this.state.files;
        const dir = this.getCurrentDirectory();
        const usedNames = {};
        files.forEach(file => {
            usedNames[file.name] = true;
        });
        // 配置里的默认文件名称优先
        const customName = configured && configured.defaultName;
        const basePrefix = customName || (builtinDefaults ? this.t(builtinDefaults.prefix) : ext);
        let prefix = basePrefix;
        let name = `${dir}${prefix}.${ext}`;
        let seq = 2;
        while (usedNames[name]) {
            prefix = `${basePrefix}${seq}`;
            name = `${dir}${prefix}.${ext}`;
            seq++;
        }

        // 配置里的默认文件内容优先
        let content;
        if (configured && typeof configured.defaultContent === 'string') {
            content = configured.defaultContent.replace(/\r\n/g, '\n');
        } else if (builtinDefaults) {
            content = builtinDefaults.content.id ? this.t(builtinDefaults.content) : builtinDefaults.content;
        } else {
            content = '';
        }
        const newFile = {
            id: `extra:${name}:${Date.now()}`,
            name,
            type: ext,
            content,
            size: content.length,
            custom: true
        };
        const nextFiles = files.concat(newFile).map(file => Object.assign({}, file, {
            selected: file.id === newFile.id
        }));

        this.setState({
            files: nextFiles,
            filteredFiles: nextFiles,
            searchQuery: '',
            currentFile: nextFiles.findIndex(file => file.id === newFile.id),
            content,
            rfdPending: null,
            createMenuVisible: false,
            renamingFileId: newFile.id,
            renameValue: prefix,
            renameWholeName: false,
            viewMode: 'code'
        }, () => {
            this.saveExtraFiles();
            if (this.state.useMonacoEditor && this.state.monacoIframeReady) this.sendMonacoInit();
        });
    }

    startRenameFile (fileId) {
        const file = this.state.files.find(item => item.id === fileId);
        if (!file) return;
        this.setState({
            fileContextMenu: null,
            renamingFileId: fileId,
            renameValue: filePrefixOf(file.name)
        });
    }

    handleRenameValueChange (e) {
        this.setState({renameValue: e.target.value});
    }

    handleRenameKeyDown (e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            this.commitRename();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            this.setState({renamingFileId: null, renameValue: '', renameWholeName: false});
        }
    }

    // 失焦或回车提交：只改前缀，目录与扩展名保持不变
    commitRename () {
        const {renamingFileId, renameValue, files} = this.state;
        if (!renamingFileId) return;
        const index = files.findIndex(file => file.id === renamingFileId);
        if (index === -1) {
            this.setState({renamingFileId: null, renameValue: ''});
            return;
        }

        const file = files[index];

        // 新建空白文件：输入框里是完整文件名（含扩展名）。提交时取最后一个
        // 点后面的后缀与默认可操作后缀比对，命中即用对应类型渲染，并自动
        // 出现该类型的预览按钮。
        if (this.state.renameWholeName) {
            const wholeName = renameValue.replace(/[\\/]/g, '').trim();
            const {dir: targetDir} = splitFileName(file.name);
            if (!wholeName) {
                // 未输入名称则保留占位文件，之后仍可再次重命名
                this.setState({renamingFileId: null, renameValue: '', renameWholeName: false});
                return;
            }
            const usedNames = {};
            files.forEach(item => {
                if (item.id !== file.id) usedNames[item.name] = true;
            });
            const dot = wholeName.lastIndexOf('.');
            const stem = dot > 0 ? wholeName.substring(0, dot) : wholeName;
            const suffix = dot > 0 ? wholeName.substring(dot) : '';
            let name = `${targetDir}${wholeName}`;
            let seq = 2;
            while (usedNames[name]) {
                name = `${targetDir}${stem}-${seq}${suffix}`;
                seq++;
            }
            const nextFiles = files.map(item => (item.id === file.id
                ? Object.assign({}, item, {
                    name,
                    type: fileTypeOfName(name),
                    originalName: item.originalName || item.name
                })
                : item));
            this.setState({
                files: nextFiles,
                filteredFiles: this.filterFiles(nextFiles, this.state.searchQuery),
                renamingFileId: null,
                renameValue: '',
                renameWholeName: false,
                viewMode: 'code'
            }, () => {
                if (file.custom) this.saveExtraFiles();
                if (this.state.useMonacoEditor && this.state.monacoIframeReady) this.sendMonacoInit();
            });
            return;
        }

        const {dir, base} = splitFileName(file.name);
        const dotIndex = base.lastIndexOf('.');
        const ext = dotIndex > 0 ? base.substring(dotIndex + 1) : '';
        const prefix = renameValue.replace(/[\\/]/g, '').trim();
        if (!prefix || prefix === filePrefixOf(file.name)) {
            this.setState({renamingFileId: null, renameValue: ''});
            return;
        }

        const usedNames = {};
        files.forEach(item => {
            if (item.id !== file.id) usedNames[item.name] = true;
        });
        const suffix = ext ? `.${ext}` : '';
        let name = `${dir}${prefix}${suffix}`;
        let seq = 2;
        while (usedNames[name]) {
            name = `${dir}${prefix}-${seq}${suffix}`;
            seq++;
        }

        // 记住原始路径：project.json / .rj 分片改名后仍要写回原位
        const nextFiles = files.map(item => (item.id === file.id
            ? Object.assign({}, item, {name, originalName: item.originalName || item.name})
            : item));
        this.setState({
            files: nextFiles,
            filteredFiles: this.filterFiles(nextFiles, this.state.searchQuery),
            renamingFileId: null,
            renameValue: ''
        }, () => {
            if (file.custom) this.saveExtraFiles();
        });
    }

    openFileContextMenu (e, fileId) {
        e.preventDefault();
        e.stopPropagation();
        const root = this.modalRootRef.current;
        let x = e.clientX;
        let y = e.clientY;
        if (root) {
            const rect = root.getBoundingClientRect();
            x = Math.max(4, Math.min(e.clientX - rect.left, rect.width - 130));
            y = Math.max(4, Math.min(e.clientY - rect.top, rect.height - 50));
        }
        this.setState({fileContextMenu: {x, y, fileId}});
    }

    closeFileContextMenu () {
        this.setState({fileContextMenu: null});
    }

    // 文件名（重命名时变成前缀输入框 + 固定扩展名）
    // showPath：扁平列表显示完整路径，树状结构只显示文件名
    renderFileLabel (file, colors, showPath) {
        const {dir, base} = splitFileName(file.name);
        if (this.state.renamingFileId !== file.id) {
            return (
                <span style={{overflow: 'hidden', textOverflow: 'ellipsis'}}>
                    {showPath ? file.name : base}
                </span>
            );
        }

        const wholeName = this.state.renameWholeName;
        const dotIndex = base.lastIndexOf('.');
        const ext = wholeName ? '' : (dotIndex > 0 ? base.substring(dotIndex) : '');
        const typedExt = wholeName ? extOfFileName(this.state.renameValue) : '';
        return (
            <span style={{display: 'inline-flex', alignItems: 'center', gap: '2px', minWidth: 0}}>
                {showPath && dir && (
                    <span style={{flexShrink: 0, fontSize: '11px', color: colors.textSecondary}}>{dir}</span>
                )}
                <input
                    autoFocus
                    value={this.state.renameValue}
                    placeholder={wholeName ? this.t(messages.fileNamePlaceholder) : ''}
                    onClick={e => e.stopPropagation()}
                    onChange={this.handleRenameValueChange}
                    onBlur={this.commitRename}
                    onKeyDown={this.handleRenameKeyDown}
                    onFocus={e => e.target.select()}
                    style={{
                        width: wholeName ? '150px' : '110px',
                        minWidth: 0,
                        padding: '1px 4px',
                        fontFamily: 'monospace',
                        fontSize: '12px',
                        color: colors.text,
                        background: colors.editorBg,
                        border: '1px solid var(--sr-accent)',
                        borderRadius: '6px',
                        outline: 'none'
                    }}
                />
                {!wholeName && (
                    <span style={{flexShrink: 0, fontSize: '11px', color: colors.textSecondary}}>{ext}</span>
                )}
                {wholeName && PREVIEWABLE_EXTS[typedExt] && (
                    <span style={{flexShrink: 0, fontSize: '11px', color: 'var(--sr-accent)'}}>
                        {this.t(messages.extPreviewAvailable, {ext: typedExt})}
                    </span>
                )}
            </span>
        );
    }

    // -----------------------------------------------------------------------
    // .rfd 流程图
    // -----------------------------------------------------------------------
    setRfdMode (rfdMode) {
        if (rfdMode === this.state.rfdMode) return;
        this.setState({rfdMode, rfdPending: null});
    }

    handleRfdDisplayChange (e) {
        const rfdDisplay = e.target.value;
        const canConnect = rfdDisplay === 'both' || rfdDisplay === 'hotspot';
        this.setState({rfdDisplay, rfdPending: canConnect ? this.state.rfdPending : null});
    }

    toggleRfdLegend () {
        this.setState(prevState => ({rfdLegendOpen: !prevState.rfdLegendOpen}));
    }

    // 写回 .rfd 文本：同步内存文件、本地存储和 Monaco 内容
    updateRfdContent (nextText, done) {
        const files = [...this.state.files];
        if (!files[this.state.currentFile]) return;
        files[this.state.currentFile].content = nextText;
        this.setState({files, content: nextText}, () => {
            this.saveExtraFiles();
            if (this.state.useMonacoEditor && this.state.monacoIframeReady) {
                this.sendToMonacoIframe({type: 'monaco-set-content', content: nextText});
            }
            if (done) done();
        });
    }

    // 点热点连线：第一次点起点，第二次点终点后写回文本
    handleRfdPreviewClick (e) {
        const target = e.target;
        if (!target || typeof target.getAttribute !== 'function') return;
        const blockId = target.getAttribute('data-block-id');
        const side = target.getAttribute('data-side');
        if (!blockId || !side) return;

        const pending = this.state.rfdPending;
        if (!pending) {
            this.setState({rfdPending: {blockId, side}});
            return;
        }
        if (pending.blockId === blockId && pending.side === side) {
            this.setState({rfdPending: null});
            return;
        }

        const nextText = connectRfdHotspots(this.state.content, pending, {blockId, side});
        if (!nextText) {
            this.setState({rfdPending: {blockId, side}});
            return;
        }
        this.updateRfdContent(nextText, () => this.setState({rfdPending: null}));
    }

    handleRfdAddFlow () {
        this.setState({rfdPending: null});
        this.updateRfdContent(appendRfdFlow(this.state.content));
    }

    handleRfdClearConnections () {
        this.setState({rfdPending: null});
        this.updateRfdContent(clearRfdConnections(this.state.content));
    }

    handleRfdDownloadSvg () {
        const {svg} = renderRfdSvg(this.state.content, {
            dark: false,
            showHotspot: false,
            showId: true
        });
        const blob = new Blob([svg], {type: 'image/svg+xml;charset=utf-8'});
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const currentName = this.state.files[this.state.currentFile]
            ? this.state.files[this.state.currentFile].name
            : 'flow';
        a.download = `${currentName.replace(/\.(rjf|rfd)$/i, '') || 'flow'}.svg`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    handleEditorScroll (e) {
        const lineNumbers = e.target.parentElement.previousElementSibling;
        const syntaxHighlight = e.target.previousElementSibling;
        
        if (lineNumbers) {
            lineNumbers.scrollTop = e.target.scrollTop;
        }
        
        if (syntaxHighlight) {
            syntaxHighlight.scrollTop = e.target.scrollTop;
            syntaxHighlight.scrollLeft = e.target.scrollLeft;
        }
    }

    handleEditorKeyDown (e) {
        // 支持Tab键缩进
        if (e.key === 'Tab') {
            e.preventDefault();
            const start = e.target.selectionStart;
            const end = e.target.selectionEnd;
            const value = e.target.value;
            
            const newValue = value.substring(0, start) + '    ' + value.substring(end);
            e.target.value = newValue;
            e.target.selectionStart = e.target.selectionEnd = start + 4;
            
            this.handleFileChange({target: e.target});
        }
    }

    // 切换到 Monaco 编辑器（iframe 方式）
    setEditorVersion (useMonacoEditor) {
        if (useMonacoEditor === this.state.useMonacoEditor) return;
        this.setState(prevState => ({
            useMonacoEditor,
            monacoIframeReady: false,
            monacoIframeKey: useMonacoEditor ? prevState.monacoIframeKey + 1 : prevState.monacoIframeKey
        }), () => this.saveSettings());
    }

    openSettings () {
        this.setState({settingsVisible: true});
    }

    closeSettings () {
        this.setState({settingsVisible: false});
    }

    saveSettings () {
        try {
            localStorage.setItem(SUPER_REFACTOR_SETTINGS_KEY, JSON.stringify({
                fileViewMode: this.state.fileViewMode,
                useMonacoEditor: this.state.useMonacoEditor,
                editorOptions: this.state.editorOptions,
                wordWrap: this.state.wordWrap
            }));
        } catch (e) {
            // 隐私模式下 localStorage 可能不可用，忽略即可
        }
    }

    setFileViewMode (fileViewMode) {
        if (fileViewMode === this.state.fileViewMode) return;
        this.setState({fileViewMode}, () => this.saveSettings());
    }

    setEditorOption (key, value) {
        this.setState(prevState => ({
            editorOptions: Object.assign({}, prevState.editorOptions, {[key]: value})
        }), () => {
            this.saveSettings();
            this.sendMonacoOptions();
        });
    }

    resetEditorOptions () {
        this.setState({editorOptions: Object.assign({}, DEFAULT_EDITOR_OPTIONS)}, () => {
            this.saveSettings();
            this.sendMonacoOptions();
        });
    }

    // 供界面参数面板（api.setWordWrap）调用：即时作用于编辑器并持久化。
    setWordWrapFromApi (wordWrap) {
        if (this.state.wordWrap === !!wordWrap) return;
        this.setState({wordWrap: !!wordWrap}, () => {
            this.saveSettings();
            this.sendMonacoOptions();
        });
    }

    // ---- 编辑器参数按扩展名隔离 -------------------------------------------
    // 每个扩展名在 uiState[ext].editorOptions 里保存自己那套编辑器参数，
    // 切换文件时加载对应扩展名的参数，避免“改一个扩展名影响所有文件”。
    getEditorOptionsForExt (ext) {
        const ui = srGetUiState({uiState: this.state.srUiState}, ext || '');
        return Object.assign({}, DEFAULT_EDITOR_OPTIONS, {wordWrap: true}, ui.editorOptions || {});
    }

    saveEditorOptionsForExt (ext, opts) {
        const clean = Object.assign({}, opts);
        if (!ext) {
            this.setState({editorOptions: clean, wordWrap: clean.wordWrap !== false}, () => {
                this.saveSettings();
                this.sendMonacoOptions();
            });
            return;
        }
        const next = Object.assign({}, this.state.srUiState);
        const cur = srGetUiState({uiState: next}, ext);
        next[ext] = Object.assign({}, cur, {editorOptions: clean});
        this.setState({
            srUiState: next,
            editorOptions: Object.assign({}, clean),
            wordWrap: clean.wordWrap !== false
        }, () => {
            this.updateConfig(cfg => Object.assign({}, cfg, {uiState: next}));
            this.saveSettings();
            this.sendMonacoOptions();
        });
    }

    setEditorOptionForExt (ext, optKey, value) {
        const opts = this.getEditorOptionsForExt(ext);
        opts[optKey] = value;
        this.saveEditorOptionsForExt(ext, opts);
    }

    resetEditorOptionsForExt (ext) {
        this.saveEditorOptionsForExt(ext, Object.assign({}, DEFAULT_EDITOR_OPTIONS, {wordWrap: true}));
    }

    // 把界面选项转换成 Monaco 的 updateOptions 参数
    getMonacoOptionPayload () {
        const options = this.state.editorOptions;
        return {
            minimap: {
                enabled: !!options.minimap,
                renderCharacters: true,
                maxColumn: 120
            },
            breadcrumbs: {
                enabled: !!options.breadcrumbs,
                showFileKind: true,
                showSymbol: true
            },
            stickyScroll: {enabled: !!options.stickyScroll},
            guides: {
                indentation: !!options.indentationGuides,
                highlightActiveIndentation: !!options.indentationGuides
            },
            folding: !!options.folding,
            foldingHighlight: !!options.folding,
            showFoldingControls: options.folding ? options.foldingControls : 'never',
            lineNumbers: options.lineNumbers ? 'on' : 'off',
            renderLineHighlight: options.highlightActiveLine ? 'all' : 'none',
            smoothScrolling: !!options.smoothScrolling,
            mouseWheelZoom: !!options.mouseWheelZoom,
            fontSize: Number(options.fontSize) || DEFAULT_EDITOR_OPTIONS.fontSize,
            tabSize: Number(options.tabSize) || DEFAULT_EDITOR_OPTIONS.tabSize,
            renderWhitespace: options.renderWhitespace || 'selection',
            wordWrap: this.state.wordWrap ? 'on' : 'off'
        };
    }

    sendMonacoOptions () {
        if (!this.state.useMonacoEditor || !this.state.monacoIframeReady) return;
        this.sendToMonacoIframe({
            type: 'monaco-set-options',
            options: this.getMonacoOptionPayload()
        });
    }

    // 构建 FRACTCH 代码补全数据（含参数签名、类型标签、l10n 中文描述）
    // 传给 Monaco iframe 后由 iframe 内的 completion provider 使用。
    buildCompletionPayload () {
        const typeMessages = {
            reporter: messages.completionTypeReporter,
            command: messages.completionTypeCommand,
            hat: messages.completionTypeHat,
            boolean: messages.completionTypeBoolean
        };
        const signatures = getCompletionSignatures();
        return signatures.map(sig => ({
            label: sig.label,
            params: sig.params,
            type: sig.type,
            typeLabel: this.t(typeMessages[sig.type] || messages.completionTypeReporter),
            description: this.props.intl.formatMessage({
                id: `mw.superRefactor.completion.${sig.label}`,
                defaultMessage: sig.desc,
                description: `FRACTCH completion description for ${sig.label}`
            })
        }));
    }

    // 向 Monaco iframe 发送初始化消息
    sendMonacoInit () {
        if (!this.state.useMonacoEditor) return;
        const {content, wordWrap} = this.state;
        const currentFileObj = this.state.files[this.state.currentFile];
        let language = 'plaintext';
        if (currentFileObj) {
            if (currentFileObj.type === 'json') language = 'json';
            else if (currentFileObj.type === 'svg') language = 'xml';
            else if (currentFileObj.type === 'md') language = 'markdown';
            else if (currentFileObj.name.endsWith('.js') || currentFileObj.name.endsWith('.jsx')) language = 'javascript';
            else if (currentFileObj.name.endsWith('.ts') || currentFileObj.name.endsWith('.tsx')) language = 'typescript';
            else if (currentFileObj.name.endsWith('.css')) language = 'css';
            else if (currentFileObj.type === 'fractch') language = 'fractch';
            else if (/\.(html|htm|hcml|xml)$/i.test(currentFileObj.name)) language = 'html';
        }
        const isDarkTheme = this.props.theme && typeof this.props.theme.isDark === 'function' ? this.props.theme.isDark() : false;

        this.sendToMonacoIframe({
            type: 'monaco-init',
            content: content || '',
            language: language,
            theme: isDarkTheme ? 'vs-dark' : 'vs-light',
            wordWrap: wordWrap ? 'on' : 'off',
            options: this.getMonacoOptionPayload(),
            completions: language === 'fractch' ? this.buildCompletionPayload() : null
        });
    }

    // 向 Monaco iframe 发送消息
    sendToMonacoIframe (data) {
        if (this.monacoIframeRef.current && this.monacoIframeRef.current.contentWindow) {
            this.monacoIframeRef.current.contentWindow.postMessage(data, '*');
        }
    }

    // 处理来自 Monaco iframe 的消息
    handleMonacoMessage (event) {
        const data = event.data;
        if (!data || !data.type) return;

        switch (data.type) {
            case 'monaco-ready': {
                // 不同 iframe 实例（切换文件类型/切换编辑器版本）会重新就绪，
                // 用 message source 区分，避免同一个 iframe 重复初始化。
                const iframeWindow = this.monacoIframeRef.current &&
                    this.monacoIframeRef.current.contentWindow;
                if (iframeWindow && event.source !== iframeWindow) break;
                if (this._monacoReadySource === event.source) break;
                this._monacoReadySource = event.source;
                this.setState({ monacoIframeReady: true }, () => {
                    this.sendMonacoInit();
                });
                break;
            }

            case 'monaco-content-change':
                if (data.content !== undefined) {
                    const files = [...this.state.files];
                    if (files[this.state.currentFile]) {
                        files[this.state.currentFile].content = data.content;
                    }
                    this.setState({ content: data.content, files }, () => {
                        if (files[this.state.currentFile] && files[this.state.currentFile].custom) {
                            this.saveExtraFiles();
                        }
                    });
                }
                break;

            // 第十六轮：界面代码 iframe 里的按钮通过 postMessage 调用宿主 api
            case 'sr-ui-call': {
                const ext = data.ext || this.state.configCodeExt || '';
                const api = this.buildSrApi(ext);
                const fn = api[data.name];
                if (typeof fn === 'function') {
                    try { fn.apply(api, data.args || []); }
                    catch (err) { this.setState({message: '✗ ' + (err && err.message ? err.message : String(err))}); }
                }
                break;
            }
        }
    }

    // 更新某扩展名的运行时 UI 状态，并持久化到 srConfig.uiState。
    // 第二十一轮：改为函数式 setState，避免同一事件里连续调用时后一次基于旧 state
    // 覆盖前一次写入（这正是「添加映射后本地映射表丢失 / 链路不通」的根因）。
    updateUiState (ext, patch) {
        if (!ext) return;
        this.setState(prev => {
            const next = Object.assign({}, prev.srUiState);
            next[ext] = Object.assign({}, srGetUiState({uiState: next}, ext), patch || {});
            return {srUiState: next, pluginUiKey: prev.pluginUiKey + 1};
        }, () => {
            this.updateConfig(cfg => Object.assign({}, cfg, {uiState: this.state.srUiState}));
        });
    }

    // 第二十轮：HCML 本地映射的「当前有效完整列表」。
    // 未初始化时返回内置默认（展开 TAG_MAP/ATTR_MAP）；一旦用户点过「修改映射库」
    // 并增删改，就把完整列表写入 hcmlLocalMaps 并置 initialized，之后的删改都生效。
    getHcmlMapsForExt (ext) {
        const ui = srGetUiState({uiState: this.state.srUiState}, ext || 'hcml');
        if (ui.hcmlMapsInitialized && Array.isArray(ui.hcmlLocalMaps)) {
            return ui.hcmlLocalMaps.slice();
        }
        return getHcmlBuiltinMaps();
    }

    setHcmlMapsForExt (ext, maps, extraPatch) {
        const clean = (Array.isArray(maps) ? maps : []).map(m => ({
            tag: String((m && m.tag) || '').trim(),
            html: String((m && m.html) || '').trim()
        })).filter(m => m.tag && m.html);
        // extraPatch 让「添加映射」能在同一次 setState 里同时切到 local 模式，
        // 保证添加后本地映射表与模式一起生效（链路通）。
        this.updateUiState(ext || 'hcml', Object.assign(
            {hcmlLocalMaps: clean, hcmlMapsInitialized: true},
            extraPatch || {}
        ));
    }

    // 构建供按钮代码 / 界面代码使用的受控 api。所有方法都作用于当前编辑器与当前扩展名。
    buildSrApi (ext) {
        const self = this;
        const key = () => ext || self.state.configCodeExt || '';
        const ui = () => srGetUiState({uiState: self.state.srUiState}, key());
        return {
            getExtension: () => key(),
            getContent: () => self.state.content || '',
            setViewMode: mode => self.setState({viewMode: mode === 'preview' ? 'preview' : 'code'}),
            getViewMode: () => self.state.viewMode,
            toggleViewMode: () => self.toggleViewMode(),
            // 第二十四轮：把一段 URL 作为 iframe 嵌入「代码编辑器所在位置」（纯预览，不可编辑）；
            // 再次调用同一个按钮会回到代码编辑器。典型用法：把编辑器里的代码编码进 ?code= 参数。
            setUrlPreview: url => self.setState({urlPreviewUrl: String(url || ''), viewMode: 'preview'}),
            getUrlPreview: () => self.state.urlPreviewUrl || '',
            toggleUrlPreview: url => self.toggleUrlPreview(url),
            clearUrlPreview: () => self.setState({urlPreviewUrl: '', viewMode: 'code'}),
            setContent: text => self.setEditorContentByApi(String(text === undefined || text === null ? '' : text)),
            insertText: text => {
                const files = [...self.state.files];
                const addition = String(text === undefined || text === null ? '' : text);
                const next = (self.state.content || '') + addition;
                self.setState({content: next}, () => self.setEditorContentByApi(next));
                return files;
            },
            clearContent: () => self.setEditorContentByApi(''),
            format: () => self.formatEditorContentByApi(),
            copy: () => self.copyEditorContentByApi(),
            // SVG 渲染源：inline | dataUrl | url
            setSvgRenderSource: (source, url) => {
                const src = ['inline', 'dataUrl', 'url'].indexOf(source) >= 0 ? source : 'inline';
                self.updateUiState(key(), {
                    svgRenderSource: src,
                    svgRenderUrl: url === undefined ? ui().svgRenderUrl : String(url || '')
                });
            },
            getSvgRenderSource: () => ui().svgRenderSource || 'inline',
            // HCML 映射库：local | network
            setHcmlMapMode: mode => self.updateUiState(key(), {hcmlMapMode: mode === 'local' ? 'local' : 'network'}),
            getHcmlMapMode: () => ui().hcmlMapMode || 'network',
            // 第二十轮：本地映射管理（默认映射也展开为可编辑列表）。
            // 首次增删改会以内置默认列表为基础整体写入，之后所有操作作用于该完整列表。
            getLocalMaps: () => self.getHcmlMapsForExt(key()),
            addLocalMap: (tag, html) => {
                const t = String(tag || '').trim();
                const h = String(html || '').trim();
                if (!t || !h) return;
                const maps = self.getHcmlMapsForExt(key()).filter(m => m.tag !== t).concat({tag: t, html: h});
                // 一次写入同时落库映射表 + 切到本地模式，保证保存链路即时生效。
                self.setHcmlMapsForExt(key(), maps, {hcmlMapMode: 'local'});
            },
            removeLocalMap: tag => {
                const t = String(tag || '').trim();
                self.setHcmlMapsForExt(key(), self.getHcmlMapsForExt(key()).filter(m => m.tag !== t));
            },
            updateLocalMap: (oldTag, newTag, newHtml) => {
                const oldT = String(oldTag || '').trim();
                const nTag = String(newTag || '').trim();
                const nHtml = String(newHtml || '').trim();
                if (!oldT || !nTag || !nHtml) return;
                const maps = self.getHcmlMapsForExt(key()).map(m =>
                    m.tag === oldT ? {tag: nTag, html: nHtml} : m);
                self.setHcmlMapsForExt(key(), maps);
            },
            resetLocalMaps: () => {
                self.updateUiState(key(), {hcmlLocalMaps: [], hcmlMapsInitialized: false});
            },
            // 展开/收起「修改映射库」编辑区（存到 uiState，iframe 重建后仍保持）
            toggleHcmlMapEditor: () => self.updateUiState(key(), {hcmlMapEditorOpen: !ui().hcmlMapEditorOpen}),
            // 第二十一轮：H5 面板语言切换。'auto' 跟随编辑器当前语言；其余为用户显式选择。
            // 写入 uiState 会触发 iframe 重建，bridge 用新语言回填所有 data-i18n 文案。
            setUiLocale: loc => {
                const allowed = ['auto', 'zh-cn', 'en', 'wenyan', 'geng'];
                const value = allowed.indexOf(loc) >= 0 ? loc : 'auto';
                self.updateUiState(key(), {uiLocale: value});
            },
            getUiLocale: () => ui().uiLocale || 'auto',
            // 各格式专属参数：存到 uiState[ext]，按扩展名隔离
            getExtParam: (paramKey, fallback) => {
                const v = ui()[paramKey];
                return v === undefined ? fallback : v;
            },
            setExtParam: (paramKey, value) => self.updateUiState(key(), {[paramKey]: value}),
            // 针对「当前文件编辑器」的参数改动：按扩展名隔离存储（uiState[ext].editorOptions）
            getEditorOption: optKey => self.getEditorOptionsForExt(key())[optKey],
            getEditorOptions: () => self.getEditorOptionsForExt(key()),
            setEditorOption: (optKey, value) => {
                if (optKey === 'wordWrap') value = !!value;
                self.setEditorOptionForExt(key(), optKey, value);
            },
            resetEditorOptions: () => self.resetEditorOptionsForExt(key()),
            setWordWrap: value => self.setEditorOptionForExt(key(), 'wordWrap', !!value),
            // 打开设置里的界面代码框（跳到文件 > 配置代码 对应扩展名）
            showUI: () => self.setState({
                settingsVisible: true, settingsGroup: 'files', settingsPage: 'code',
                configCodeExt: key(), pluginPageExt: key(), srUiFrameVisible: true
            }, () => self.reloadConfigCode()),
            message: text => self.setState({message: String(text || '')})
        };
    }

    // 执行一段按钮代码：注入受控 api（不提供 window/document，避免随意操作页面）
    runActionCode (code, ext) {
        if (!code) return;
        try {
            /* eslint-disable no-new-func */
            new Function('api', String(code))(this.buildSrApi(ext));
            /* eslint-enable no-new-func */
        } catch (err) {
            this.setState({message: this.t(messages.codeActionFailed, {error: err && err.message ? err.message : String(err)})});
        }
    }

    setEditorContentByApi (text) {
        const files = [...this.state.files];
        if (files[this.state.currentFile]) files[this.state.currentFile].content = text;
        this.setState({content: text, files}, () => {
            if (files[this.state.currentFile] && files[this.state.currentFile].custom) this.saveExtraFiles();
        });
    }

    // 当前打开文件对应的扩展名（供 api 读取按扩展名隔离的参数）
    currentExtNameOfEditor () {
        const f = this.state.files && this.state.files[this.state.currentFile];
        return (f && (extOfFileName(f.name) || f.type)) || '';
    }

    formatEditorContentByApi () {
        const trimmed = (this.state.content || '').trim();
        if (!trimmed) return;
        try {
            const ui = srGetUiState({uiState: this.state.srUiState}, this.currentExtNameOfEditor());
            const indent = Number(ui.jsonIndent) === 4 ? 4 : 2;
            const formatted = JSON.stringify(JSON.parse(trimmed), null, indent);
            this.setEditorContentByApi(formatted);
        } catch (err) {
            this.setState({message: this.t(messages.codeActionFailed, {error: err && err.message ? err.message : String(err)})});
        }
    }

    copyEditorContentByApi () {
        const text = this.state.content || '';
        try {
            if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).catch(() => {});
            }
            this.setState({message: this.t(messages.actCopy) + ' ✓'});
        } catch (err) { /* 剪贴板不可用时静默 */ }
    }

    formatJSON (jsonString) {
        if (typeof jsonString !== 'string') return jsonString;
        // vm.toJSON() 输出的已经是格式化 JSON，直接复用，避免大项目重复 parse/stringify
        if (/\n\s{2}/.test(jsonString)) return jsonString;
        try {
            const parsed = JSON.parse(jsonString);
            return JSON.stringify(parsed, null, 2);
        } catch (e) {
            return jsonString;
        }
    }

    compressJSON (jsonString) {
        try {
            const parsed = JSON.parse(jsonString);
            return JSON.stringify(parsed);
        } catch (e) {
            return jsonString;
        }
    }

    highlightSyntax (code, type) {
        if (!code) return '';
        // 大文件跳过高亮，避免生成大量 span 节点导致界面卡顿
        if (code.length > LARGE_CONTENT_THRESHOLD) {
            return String(code)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;');
        }

        const vsCodeColors = {
            background: '#1e1e1e',
            foreground: '#cccccc',
            comment: '#6a9955',
            keyword: '#569cd6',
            string: '#ce9178',
            number: '#b5cea8',
            functionName: '#dcdcaa',
            className: '#4ec9b0',
            attributeName: '#9cdcfe',
            tagName: '#569cd6',
            operator: '#d4d4d4',
            punctuation: '#808080',
            property: '#9cdcfe',
            meta: '#858585'
        };
        
        const escapeHtml = str => str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        
        if (type === 'json') {
            let processed = escapeHtml(code);
            processed = processed.replace(/"([^"]+)"(?=\s*:)/g, `<span style="color: ${vsCodeColors.property};">"$1"</span>`);
            processed = processed.replace(/:\s*("[^"]*")/g, `<span style="color: ${vsCodeColors.punctuation};">:</span> <span style="color: ${vsCodeColors.string};">$1</span>`);
            processed = processed.replace(/:\s*(\d+\.?\d*)/g, `<span style="color: ${vsCodeColors.punctuation};">:</span> <span style="color: ${vsCodeColors.number};">$1</span>`);
            processed = processed.replace(/:\s*(true|false|null)/g, `<span style="color: ${vsCodeColors.punctuation};">:</span> <span style="color: ${vsCodeColors.keyword};">$1</span>`);
            processed = processed.replace(/\{|\}|\[|\]/g, `<span style="color: ${vsCodeColors.punctuation};">$&</span>`);
            processed = processed.replace(/,/g, `<span style="color: ${vsCodeColors.punctuation};">,</span>`);
            return processed;
        } else if (type === 'svg' || type === 'xml') {
            let processed = escapeHtml(code);
            
            processed = processed.replace(/(#[0-9a-fA-F]{3,6})/g, `<span style="color: ${vsCodeColors.string};">$1</span>`);
            processed = processed.replace(/(rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\))/g, `<span style="color: ${vsCodeColors.string};">$1</span>`);
            processed = processed.replace(/(rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*[0-9.]+\s*\))/g, `<span style="color: ${vsCodeColors.string};">$1</span>`);
            
            processed = processed.replace(/\b(\d+\.?\d*)\b/g, `<span style="color: ${vsCodeColors.number};">$1</span>`);
            
            processed = processed.replace(/&lt;(\w+)([^&gt;]*)&gt;/g, (match, tagName, attributes) => {
                const attrRegex = /([\w:-]+)(\s*=\s*)("[^"]*"|'[^']*'|\w+)?/g;
                let processedAttributes = attributes.replace(attrRegex, (m, name, eq, val) => {
                    let result = `<span style="color: ${vsCodeColors.attributeName};">${name}</span>`;
                    if (eq) {
                        result += `<span style="color: ${vsCodeColors.punctuation};">${eq}</span>`;
                        if (val) {
                            result += `<span style="color: ${vsCodeColors.string};">${val}</span>`;
                        }
                    }
                    return result;
                });
                
                return `<span style="color: ${vsCodeColors.tagName};">&lt;${tagName}${processedAttributes}&gt;</span>`;
            });
            
            processed = processed.replace(/&lt;\/(\w+)&gt;/g, `<span style="color: ${vsCodeColors.tagName};">&lt;/$1&gt;</span>`);
            processed = processed.replace(/&lt;\?([^&gt;]+)\?&gt;/g, `<span style="color: ${vsCodeColors.meta};">$&</span>`);
            processed = processed.replace(/&lt;\!\-\-([\s\S]*?)\-\-&gt;/g, `<span style="color: ${vsCodeColors.comment};">$&</span>`);
            
            return processed;
        } else if (type === 'html') {
            let processed = escapeHtml(code);
            
            processed = processed.replace(/&lt;(\w+)([^&gt;]*)&gt;/g, (match, tagName, attributes) => {
                const attrRegex = /([\w:-]+)(\s*=\s*)("[^"]*"|'[^']*'|\w+)?/g;
                let processedAttributes = attributes.replace(attrRegex, (m, name, eq, val) => {
                    let result = `<span style="color: ${vsCodeColors.attributeName};">${name}</span>`;
                    if (eq) {
                        result += `<span style="color: ${vsCodeColors.punctuation};">${eq}</span>`;
                        if (val) {
                            result += `<span style="color: ${vsCodeColors.string};">${val}</span>`;
                        }
                    }
                    return result;
                });
                
                return `<span style="color: ${vsCodeColors.tagName};">&lt;${tagName}${processedAttributes}&gt;</span>`;
            });
            
            processed = processed.replace(/&lt;\/(\w+)&gt;/g, `<span style="color: ${vsCodeColors.tagName};">&lt;/$1&gt;</span>`);
            processed = processed.replace(/&lt;\!\-\-([\s\S]*?)\-\-&gt;/g, `<span style="color: ${vsCodeColors.comment};">$&</span>`);
            
            const jsxRegex = /(\{[\s\S]*?\})/g;
            processed = processed.replace(jsxRegex, (match) => {
                let jsContent = match.slice(1, -1);
                jsContent = this.highlightSyntax(jsContent, 'jsx');
                return `<span style="color: ${vsCodeColors.punctuation};">{</span>${jsContent}<span style="color: ${vsCodeColors.punctuation};">}</span>`;
            });
            
            return processed;
        } else if (type === 'jsx' || type === 'javascript') {
            let processed = escapeHtml(code);
            
            const keywords = ['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'new', 'class', 'extends', 'import', 'export', 'from', 'async', 'await', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'in', 'of', 'with', 'delete', 'void', 'this', 'super', 'static', 'get', 'set', 'type', 'interface', 'implements', 'private', 'protected', 'public', 'abstract', 'declare', 'namespace', 'module', 'require', 'yield', 'enum', 'package', 'as', 'async', 'of', 'from'];
            
            keywords.forEach(keyword => {
                const regex = new RegExp(`\\b(${keyword})\\b`, 'g');
                processed = processed.replace(regex, `<span style="color: ${vsCodeColors.keyword};">$1</span>`);
            });
            
            processed = processed.replace(/\b(true|false|null|undefined|NaN|Infinity)\b/g, `<span style="color: ${vsCodeColors.keyword};">$1</span>`);
            processed = processed.replace(/\b(\d+\.?\d*)\b/g, `<span style="color: ${vsCodeColors.number};">$1</span>`);
            processed = processed.replace(/("[^"]*"|'[^']*'|`[^`]*`)/g, `<span style="color: ${vsCodeColors.string};">$1</span>`);
            processed = processed.replace(/(\/\/.*$)/gm, `<span style="color: ${vsCodeColors.comment};">$1</span>`);
            processed = processed.replace(/\/\*[\s\S]*?\*\//g, `<span style="color: ${vsCodeColors.comment};">$&</span>`);
            processed = processed.replace(/\b([A-Z][a-zA-Z0-9]*)\b/g, `<span style="color: ${vsCodeColors.className};">$1</span>`);
            processed = processed.replace(/\b([a-z][a-zA-Z0-9]*)\s*(?=\()/g, `<span style="color: ${vsCodeColors.functionName};">$1</span>`);
            processed = processed.replace(/(\{|\}|\[|\]|\(|\))/g, `<span style="color: ${vsCodeColors.punctuation};">$1</span>`);
            processed = processed.replace(/(\+|\-|\*|\/|%|=|==|===|!=|!==|>|<|>=|<=|&&|\|\||!|\?:|\.)/g, `<span style="color: ${vsCodeColors.operator};">$1</span>`);
            
            return processed;
        } else if (type === 'css') {
            let processed = escapeHtml(code);
            
            processed = processed.replace(/(#[0-9a-fA-F]{3,6})/g, `<span style="color: ${vsCodeColors.string};">$1</span>`);
            processed = processed.replace(/(rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\))/g, `<span style="color: ${vsCodeColors.string};">$1</span>`);
            processed = processed.replace(/(rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*[0-9.]+\s*\))/g, `<span style="color: ${vsCodeColors.string};">$1</span>`);
            
            processed = processed.replace(/\b([a-z-]+)\s*(?=:)/g, `<span style="color: ${vsCodeColors.property};">$1</span>`);
            processed = processed.replace(/:\s*([^;]+)/g, (match, value) => {
                let result = `<span style="color: ${vsCodeColors.punctuation};">:</span> `;
                const valueParts = value.trim().split(/(\b[\w-]+\b|\d+\.?\d*)/g);
                valueParts.forEach(part => {
                    if (/^(auto|none|inherit|initial|unset|revert|revert-layer)$/.test(part)) {
                        result += `<span style="color: ${vsCodeColors.keyword};">${part}</span>`;
                    } else if (/^\d+/.test(part)) {
                        result += `<span style="color: ${vsCodeColors.number};">${part}</span>`;
                    } else if (/^[a-z-]+$/.test(part)) {
                        result += `<span style="color: ${vsCodeColors.string};">${part}</span>`;
                    } else {
                        result += part;
                    }
                });
                return result;
            });
            
            processed = processed.replace(/\/\*[\s\S]*?\*\//g, `<span style="color: ${vsCodeColors.comment};">$&</span>`);
            processed = processed.replace(/\{\s*$/gm, `<span style="color: ${vsCodeColors.punctuation};">{</span>`);
            processed = processed.replace(/^\s*\}/gm, `<span style="color: ${vsCodeColors.punctuation};">}</span>`);
            processed = processed.replace(/;/g, `<span style="color: ${vsCodeColors.punctuation};">;</span>`);
            
            return processed;
        }
        
        return escapeHtml(code);
    }

    getLineNumbers (code) {
        // 大文件只生成一个占位，避免每行一个 div 导致 DOM 爆炸
        if ((code || '').length > LARGE_CONTENT_THRESHOLD) {
            return '<div style="padding: 0 10px; text-align: right; color: #666; font-size: 13px; line-height: 1.5;">…</div>';
        }
        const lines = (code || '').split('\n').length;
        let numbers = '';
        for (let i = 1; i <= lines; i++) {
            numbers += `<div style="padding: 0 10px; text-align: right; color: #666; font-size: 13px; line-height: 1.5;">${i}</div>`;
        }
        return numbers;
    }

    selectFile (index) {
        const {filteredFiles} = this.state;
        const selected = filteredFiles[index];
        if (!selected || !selected.id) return;

        // 用唯一 id 匹配，避免重名文件（多角色同名/同名造型）时选错
        const selectedId = selected.id;

        const files = this.state.files.map((file, i) => ({
            ...file,
            selected: file.id === selectedId
        }));

        const fullIndex = files.findIndex(f => f.id === selectedId);
        if (fullIndex === -1) return;

        let content = files[fullIndex].content;
        // 切换文件：取该文件扩展名对应的一套编辑器参数（按扩展名隔离）
        const switchedExt = extOfFileName(files[fullIndex].name) || files[fullIndex].type || '';
        const switchedOpts = this.getEditorOptionsForExt(switchedExt);

        // 如果是JSON文件，自动格式化显示
        if (files[fullIndex].type === 'json') {
            content = this.formatJSON(content);
        }

        this.setState({
            files,
            currentFile: fullIndex,
            content: content,
            editorOptions: Object.assign({}, switchedOpts),
            wordWrap: switchedOpts.wordWrap !== false,
            viewMode: 'code',
            urlPreviewUrl: '',
            rfdPending: null,
            // 切换文件后需要重新应用 FRACTCH 代码
            fractchProblems: [],
            fractchOutput: [],
            fractchApplied: false
        }, () => {
            // 文件切换后：应用该扩展名的编辑器参数，再更新 Monaco iframe
            if (this.state.useMonacoEditor && this.state.monacoIframeReady) {
                this.sendMonacoInit();
                this.sendMonacoOptions();
            }
            // 扩展名配置里设置的自定义 javascript 代码块，在文件打开进入编辑状态时自动运行
            this.runExtensionAutoCodes(files[fullIndex]);
        });
    }

    handleSearchChange (e) {
        const query = e.target.value.toLowerCase();
        const {files} = this.state;

        const filtered = files.filter(file =>
            file.name.toLowerCase().includes(query)
        );

        this.setState({
            searchQuery: e.target.value,
            filteredFiles: filtered
        });
    }

    clearSearch () {
        this.setState({
            searchQuery: '',
            filteredFiles: this.state.files
        });
    }

    // 主动刷新舞台：超级重构直接改 VM 数据，不经过 vm-manager-hoc 的
    // loadProject，历史上只能等 frameLoop 的下一帧；一旦帧循环被 quit()
    // 停掉就永远不重绘，只能点绿旗。这里显式请求一次重绘，保证立即生效。
    refreshStage () {
        const vm = this.props.vm;
        if (!vm) return;
        if (vm.runtime && typeof vm.runtime.requestRedraw === 'function') {
            vm.runtime.requestRedraw();
        }
        // 皮肤加载可能是异步的：先画一帧，再在下一个事件循环补一帧。
        const draw = () => {
            if (vm.renderer && typeof vm.renderer.draw === 'function') {
                vm.renderer.draw();
            }
        };
        draw();
        setTimeout(draw);
    }

    // 应用修改到VM
    applyChanges () {
        const {files, currentFile} = this.state;
        const file = files[currentFile];
        if (!file) return;

        // FRACTCH 代码文件：打包成 sb3 并载入 VM（复用 code 模式的应用逻辑）
        const isFractchFile = file.type === 'fractch' || /\.fractch$/i.test(file.name || '');
        if (isFractchFile) {
            this.fractchApply({});
            return;
        }

        // .rj 分片文件：把修改写回 .rj 压缩包后重新载入 VM。
        // 分片不是 sb3 形态，无法像 project.json 那样直接 loadProject。
        if (file.readOnly) {
            // .rj3 的角色积木是 <角色>/积木/blocks.xml（text 分片），
            // 之前「应用」按钮只放行 json/svg，导致 AI 改完 blocks.xml 点应用毫无效果。
            const isRJ3BlockXml = hasCurrentRJ() &&
                /(^|\/)积木\/blocks\.xml$/i.test(file.originalName || file.name || '');
            if (hasCurrentRJ() && (file.type === 'json' || file.type === 'svg' || isRJ3BlockXml)) {
                this.applyRJShard(file);
                return;
            }
            this.setState({message: this.t(messages.readOnlyShard)});
            setTimeout(() => this.setState({message: ''}), 3000);
            return;
        }

        // 新建的本地文件：写入作品压缩包（.rj 立即写入；sb3 在下载项目时打包）
        if (file.custom) {
            this.applyCustomFile(file);
            return;
        }

        try {
            if ((file.originalName || file.name) === 'project.json') {
                // 压缩JSON回一行
                const compressedContent = this.compressJSON(file.content);
                const newData = JSON.parse(compressedContent);
                
                if (this.props.vm) {
                    this.props.vm.loadProject(newData).then(() => {
                        this.refreshStage();
                        this.setState({ message: this.t(messages.projectUpdated) });
                        setTimeout(() => this.setState({ message: '' }), 3000);
                    }).catch(err => {
                        this.setState({ message: this.t(messages.updateFailed, {reason: err.message}) });
                        setTimeout(() => this.setState({ message: '' }), 5000);
                    });
                }
            } else if (file.type === 'svg' && file.costume && file.targetId) {
                // 更新SVG造型 - 使用存储的 targetId 和 costumeIndex 直接定位
                if (this.props.vm) {
                    const runtime = this.props.vm.runtime;
                    if (runtime) {
                        // 直接通过 targetId 找到对应的目标
                        const target = runtime.targets.find(t => t.id === file.targetId);
                        if (target) {
                            // 使用存储的 costumeIndex 或 asset.id 匹配
                            const spriteCostumes = target.sprite ? target.sprite.costumes : target.getCostumes();
                            let costumeIndex = file.costumeIndex;
                            if (typeof costumeIndex !== 'number' || !spriteCostumes[costumeIndex]) {
                                // fallback: 用 asset.id 查找
                                costumeIndex = spriteCostumes.findIndex(c => c.asset && c.asset.id === file.costume.asset.id);
                            }
                            if (typeof costumeIndex === 'number' && costumeIndex !== -1) {
                                // 把 SVG 文本转成 UTF-8 ArrayBuffer (scratch-storage Asset 期望的 data 类型)
                                const svgText = file.content;
                                const svgBytes = new TextEncoder().encode(svgText);
                                const svgArrayBuffer = svgBytes.buffer.slice(svgBytes.byteOffset, svgBytes.byteOffset + svgBytes.byteLength);

                                // 直接更新 costume asset
                                const costume = spriteCostumes[costumeIndex];
                                if (costume && costume.asset) {
                                    // 关键: setData 的第二个参数是 format，不传就会抛
                                    //   "Data provided without specifying its format"
                                    // 对 SVG 造型来说 dataFormat 固定是 'svg'
                                    if (typeof costume.asset.setData === 'function') {
                                        costume.asset.setData(svgArrayBuffer, 'svg');
                                    } else {
                                        // 直接赋值的兜底 — 同步更新 data / dataFormat / assetId
                                        costume.asset.data = svgArrayBuffer;
                                        // 如果旧 asset 已有 dataFormat 属性，强制写回 'svg'
                                        if ('dataFormat' in costume.asset) {
                                            costume.asset.dataFormat = 'svg';
                                        }
                                        // 让 scratch-storage 重新 hash 出新的 assetId / md5
                                        if (typeof costume.asset.update === 'function') {
                                            costume.asset.update();
                                        }
                                    }
                                }

                                // 强制设置 editingTarget 并尝试用 updateSvg 触发渲染更新
                                const originalEditingTarget = this.props.vm.editingTarget;
                                this.props.vm.editingTarget = target;
                                try {
                                    if (typeof target.setCostume === 'function') {
                                        target.setCostume(costumeIndex);
                                    }
                                    // 调用 updateSvg 以触发完整的更新流程 (可选, 有的 VM 版本没有)
                                    if (typeof this.props.vm.updateSvg === 'function') {
                                        this.props.vm.updateSvg(
                                            costumeIndex,
                                            svgText,
                                            file.costume.rotationCenterX,
                                            file.costume.rotationCenterY
                                        );
                                    }
                                } finally {
                                    this.props.vm.editingTarget = originalEditingTarget;
                                }

                                // 刷新舞台：refreshSvg 只重建 skin，还要主动画一帧
                                if (typeof this.props.vm.refreshSvg === 'function') {
                                    this.props.vm.refreshSvg(costumeIndex);
                                } else if (target.renderer && typeof target.renderer.updateDrawable === 'function') {
                                    target.renderer.updateDrawable();
                                }
                                this.refreshStage();

                                this.setState({ message: this.t(messages.svgUpdated) });
                                setTimeout(() => this.setState({ message: '' }), 3000);
                                return;
                            }
                        }
                    }
                }
                this.setState({ message: this.t(messages.costumeNotFound) });
                setTimeout(() => this.setState({ message: '' }), 5000);
            } else {
                this.setState({ message: this.t(messages.onlyJsonSvgApplicable) });
                setTimeout(() => this.setState({ message: '' }), 3000);
            }
        } catch (e) {
            this.setState({ message: this.t(messages.formatError, {reason: e.message}) });
            setTimeout(() => this.setState({ message: '' }), 5000);
        }
    }

    // 把 .rj 分片的修改写回压缩包，并用 .rj 加载器重新载入作品
    async applyRJShard (file) {
        if (!this.props.vm) return;
        try {
            const shardPath = file.originalName || file.name;
            // JSON / 积木 XML 先校验，避免把损坏的分片写回后整个作品无法载入
            if (file.type === 'json') JSON.parse(file.content);
            if (/(^|\/)积木\/blocks\.xml$/i.test(shardPath || '')) {
                const text = String(file.content || '');
                if (!/^\s*<xml[\s>]/i.test(text)) throw new Error('blocks.xml 缺少 <xml> 根节点');
                if (typeof DOMParser !== 'undefined' &&
                    new DOMParser().parseFromString(text, 'application/xml').getElementsByTagName('parsererror').length) {
                    throw new Error('blocks.xml 不是合法的 XML');
                }
            }

            const zip = await getCurrentRJZip();
            if (!zip) throw new Error('.rj 数据不可用');

            zip.file(shardPath, file.content);
            const buffer = await zip.generateAsync({
                type: 'arraybuffer',
                compression: 'DEFLATE'
            });
            // 同步更新 rjStore 原始字节，否则下载 / 详情仍读到旧分片
            setCurrentRJ(buffer);

            const {loadRJIntoVMProgressive} = await import('../lib/rj/rj-lazy-loader.js');
            await loadRJIntoVMProgressive(this.props.vm, buffer, {});
            this.refreshStage();
            // 通知 rw 工作树：编辑器已从最新 rj3 分片重建，避免下次命令读到旧快照
            try {
                window.dispatchEvent(new CustomEvent('rw-worktree-saved', {detail: {saved: [shardPath]}}));
            } catch (e) { /* UI 事件监听器可选 */ }

            this.setState({message: this.t(messages.shardApplied)});
            setTimeout(() => this.setState({message: ''}), 3000);
        } catch (e) {
            this.setState({message: this.t(messages.applyFailed, {reason: e.message})});
            setTimeout(() => this.setState({message: ''}), 5000);
        }
    }

    // 触发浏览器下载
    saveBlobAs (blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    // 新建的本地文件写入作品压缩包
    async applyCustomFile (file) {
        if (hasCurrentRJ()) {
            try {
                const zip = await getCurrentRJZip();
                if (zip) {
                    zip.file(file.name, file.content);
                    this.saveExtraFiles();
                    this.setState({message: this.t(messages.writtenToRj)});
                    setTimeout(() => this.setState({message: ''}), 3000);
                    return;
                }
            } catch (e) {
                // 写入压缩包失败时退回仅本地保存
            }
        }
        this.saveExtraFiles();
        this.setState({message: this.t(messages.writtenToProject)});
        setTimeout(() => this.setState({message: ''}), 3000);
    }

    // 下载项目
    async downloadProject () {
        const customFiles = this.state.files.filter(file => file.custom);

        // .rj / .rj2 模式：有新建文件时从 zip 重新生成，保证新文件一并打包
        if (hasCurrentRJ()) {
            try {
                // .rj2 / .rj3 的积木是 XML 分片且目录结构不同，必须用对应后缀
                const rjFormat = await getCurrentRJFormat();
                const rjFilename = rjFormat === 'rj3' ? 'project.rj3' :
                    (rjFormat === 'rj2' ? 'project.rj2' : 'project.rj');
                if (customFiles.length > 0) {
                    const zip = await getCurrentRJZip();
                    if (zip) {
                        customFiles.forEach(file => zip.file(file.name, file.content));
                        const blob = await zip.generateAsync({type: 'blob', compression: 'DEFLATE'});
                        this.saveBlobAs(blob, rjFilename);
                        this.setState({message: this.t(messages.rjDownloadedWithExtras)});
                        setTimeout(() => this.setState({message: ''}), 3000);
                        return;
                    }
                }
                // 没有新建文件时直接下载当前 .rj/.rj2 原始文件，保持分片结构不变
                const raw = getCurrentRJRaw();
                if (raw) {
                    this.saveBlobAs(new Blob([raw], {type: 'application/octet-stream'}), rjFilename);
                    this.setState({message: this.t(messages.rjDownloaded)});
                    setTimeout(() => this.setState({message: ''}), 3000);
                }
            } catch (e) {
                this.setState({message: this.t(messages.rjDownloadFailed)});
                setTimeout(() => this.setState({message: ''}), 5000);
            }
            return;
        }

        // sb3：有新建文件时打包成完整作品，新文件作为额外条目写入
        if (customFiles.length > 0 && this.props.vm && typeof this.props.vm.saveProjectSb3 === 'function') {
            try {
                const buffer = await this.props.vm.saveProjectSb3('arraybuffer');
                const zip = await JSZip.loadAsync(buffer);
                customFiles.forEach(file => zip.file(file.name, file.content));
                const blob = await zip.generateAsync({
                    type: 'blob',
                    compression: 'DEFLATE',
                    mimeType: 'application/x.scratch.sb3'
                });
                this.saveBlobAs(blob, 'project.sb3');
                this.setState({message: this.t(messages.sb3DownloadedWithExtras)});
                setTimeout(() => this.setState({message: ''}), 3000);
                return;
            } catch (e) {
                // 打包失败时继续按原来的方式下载 project.json
            }
        }

        const {files} = this.state;
        const projectFile = files.find(f => (f.originalName || f.name) === 'project.json');

        if (projectFile) {
            try {
                const data = JSON.parse(projectFile.content);
                this.saveBlobAs(
                    new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}),
                    'project.json'
                );
                this.setState({message: this.t(messages.projectDownloaded)});
                setTimeout(() => this.setState({message: ''}), 3000);
            } catch (e) {
                this.setState({message: this.t(messages.jsonDownloadError)});
                setTimeout(() => this.setState({message: ''}), 5000);
            }
        }
    }

    // 获取文件图标（复用编辑器图标库 lucide-react）
    // 外观设置里的扩展名图标覆盖优先：支持 emoji / 图片 URL，其余回退到内置分类图标。
    getFileIcon (type, name) {
        const custom = (ext => {
            if (!ext) return null;
            const override = this.state.srConfig && this.state.srConfig.extensionIcons[ext];
            return srIconCssValue(override);
        })(extOfFileName(name || '') || type);
        if (custom) {
            if (custom.kind === 'emoji') {
                return <span className="sr-row-icon sr-row-icon-custom" data-type={type || 'file'}>{custom.value}</span>;
            }
            return (
                <span className="sr-row-icon sr-row-icon-custom" data-type={type || 'file'}>
                    <img src={custom.value} alt="" draggable={false} />
                </span>
            );
        }
        // 对齐 mistwarp 变量管理器：图标按类别着色，颜色由 CSS .sr-row-icon[data-type] 提供
        switch (type) {
            case 'json': return <span className="sr-row-icon" data-type="json"><FileCode size={14} /></span>;
            case 'rfd': case 'rjf': return <span className="sr-row-icon" data-type="rfd"><FileCode size={14} /></span>;
            case 'fractch': return <span className="sr-row-icon" data-type="fractch"><FileCode size={14} /></span>;
            case 'md': return <span className="sr-row-icon" data-type="md"><FileText size={14} /></span>;
            case 'image': return <span className="sr-row-icon" data-type="image"><FileImage size={14} /></span>;
            case 'svg': return <span className="sr-row-icon" data-type="svg"><FileImage size={14} /></span>;
            case 'sound': return <span className="sr-row-icon" data-type="sound"><FileAudio size={14} /></span>;
            default: return <span className="sr-row-icon" data-type="file"><File size={14} /></span>;
        }
    }

    // 切换预览/代码模式
    toggleViewMode () {
        this.setState(prevState => ({
            viewMode: prevState.viewMode === 'preview' ? 'code' : 'preview'
        }));
    }

    // 第二十四轮：把 URL 作为 iframe 嵌入编辑器位置 / 再点一次回到代码编辑器。
    // 已显示预览时再次调用直接收起（忽略新传入的 url），实现「同一个按钮来回切换」。
    toggleUrlPreview (url) {
        this.setState(prevState => {
            if (prevState.urlPreviewUrl) {
                return {urlPreviewUrl: '', viewMode: 'code'};
            }
            return {urlPreviewUrl: String(url || ''), viewMode: 'preview'};
        });
    }

    // -----------------------------------------------------------------------
    // 第二十五轮：超级重构插件广场 iframe 通信（channel: rwc-plugin-plaza）
    // 插件广场页 https://rw-c.pages.dev/plugin-plaza/ 通过 postMessage 与编辑器通信：
    //   plazaReady         广场就绪 → 回传语言 + 主题信息
    //   forwardGithubRead  广场通过编辑器匿名读取 GitHub（规避 iframe CORS）
    //   loadPlugin         广场请求把某个插件包导入到超级重构配置
    // -----------------------------------------------------------------------
    handlePluginPlazaMessage (e) {
        if (!e.data || e.data.channel !== 'rwc-plugin-plaza') return;
        const {type, data} = e.data;
        const source = e.source;
        const reply = (msgType, payload) => {
            if (source && !source.closed) {
                try { source.postMessage({channel: 'rwc-plugin-plaza', type: msgType, data: payload}, '*'); }
                catch (err) { /* 跨源 postMessage 失败时忽略 */ }
            }
        };

        switch (type) {
            case 'plazaReady': {
                const locale = (this.props.intl && this.props.intl.locale) || 'zh-cn';
                const isDarkTheme = this.props.theme && typeof this.props.theme.isDark === 'function' ?
                    this.props.theme.isDark() : false;
                reply('editorLocale', {locale});
                reply('editorThemeInfo', {theme: {isDark: isDarkTheme, displayName: isDarkTheme ? '深色' : '浅色'}});
                break;
            }
            case 'forwardGithubRead':
                if (data && data.path) {
                    this.forwardGithubReadForPlaza(data.path, data.requestId, reply);
                }
                break;
            case 'loadPlugin':
                if (data && data.pluginURL) {
                    this.importPluginFromPlaza(data, reply);
                }
                break;
            default:
                break;
        }
    }

    // 广场通过编辑器匿名读取 rwc 仓库内容（无 Authorization，不触发 CORS 预检）。
    forwardGithubReadForPlaza (path, requestId, reply) {
        fetch(`https://api.github.com/repos/remixwarp/rwc${path}`, {
            headers: {'Accept': 'application/vnd.github.v3+json'}
        })
            .then(res => {
                if (!res.ok) throw new Error(`GitHub API ${res.status}`);
                return res.json();
            })
            .then(result => reply('forwardGithubResponse', {requestId, result}))
            .catch(err => reply('forwardGithubResponse', {requestId, error: err.message}));
    }

    // 广场点插件卡片 → 编辑器 fetch 插件包 zip → 解出 plugin.json → 走既有导入链路写回配置。
    importPluginFromPlaza (data, reply) {
        const pluginId = data.pluginId || '';
        const name = data.name || '';
        const done = (success, error) => reply('pluginLoaded', {pluginId, name, success, error});
        fetch(data.pluginURL)
            .then(res => {
                if (!res.ok) throw new Error(`下载插件包失败 (${res.status})`);
                return res.arrayBuffer();
            })
            .then(buf => JSZip.loadAsync(buf))
            .then(zip => {
                const names = Object.keys(zip.files).filter(n => !zip.files[n].dir);
                const jsonName = names.find(n => /plugin\.json$/i.test(n)) || names.find(n => /\.json$/i.test(n));
                if (!jsonName) throw new Error('插件包缺少 plugin.json');
                return zip.files[jsonName].async('string');
            })
            .then(text => {
                const parsed = JSON.parse(text);
                if (!parsed || parsed.format !== SR_PLUGIN_FORMAT) throw new Error('plugin.json 格式不合法');
                this.applyPluginPackage(parsed);
                done(true, '');
            })
            .catch(err => done(false, err.message));
    }

    // 切换 HCML 预览使用的映射表：网络转换服务 <-> 内置本地映射表
    toggleHcmlMapMode () {
        const cur = this.buildSrApi('hcml').getHcmlMapMode();
        this.updateUiState('hcml', {hcmlMapMode: cur === 'network' ? 'local' : 'network'});
    }

    // -----------------------------------------------------------------------
    // 文件树（.rj / .sb3 的文件名本身就是用 / 分隔的路径）
    // -----------------------------------------------------------------------
    buildFileTree (files) {
        const root = {name: '', path: '', folders: new Map(), files: []};

        files.forEach((file, index) => {
            const parts = String(file.name || '').split('/').filter(part => part.length > 0);
            let node = root;

            for (let i = 0; i < parts.length - 1; i++) {
                const folderName = parts[i];
                const folderPath = parts.slice(0, i + 1).join('/');
                let child = node.folders.get(folderName);
                if (!child) {
                    child = {name: folderName, path: folderPath, folders: new Map(), files: []};
                    node.folders.set(folderName, child);
                }
                node = child;
            }

            node.files.push({
                name: parts.length > 0 ? parts[parts.length - 1] : String(file.name || ''),
                file,
                index
            });
        });

        return root;
    }

    toggleFolder (path) {
        this.setState(prevState => ({
            collapsedFolders: Object.assign({}, prevState.collapsedFolders, {
                [path]: !prevState.collapsedFolders[path]
            })
        }));
    }

    renderFileTreeNodes (node, depth, forceExpand, currentFileObj, colors) {
        const rows = [];

        const folders = Array.from(node.folders.values()).sort((a, b) => {
            const rankDiff = rjPathRank(a.path) - rjPathRank(b.path);
            if (rankDiff !== 0) return rankDiff;
            return a.name.localeCompare(b.name);
        });

        folders.forEach(folder => {
            const collapsed = !forceExpand && !!this.state.collapsedFolders[folder.path];
            rows.push(
                <div
                    key={`folder:${folder.path}`}
                    onClick={() => this.toggleFolder(folder.path)}
                    title={folder.path}
                    className="sr-row sr-folder-row"
                    style={{paddingLeft: `${10 + (depth * 14)}px`}}
                >
                    {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    {collapsed ? <Folder size={14} /> : <FolderOpen size={14} />}
                    <span style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                    }}>
                        {folder.name}
                    </span>
                </div>
            );

            if (!collapsed) {
                rows.push(...this.renderFileTreeNodes(
                    folder, depth + 1, forceExpand, currentFileObj, colors
                ));
            }
        });

        const indent = 10 + (depth * 14) + (node.path ? 16 : 0);
        node.files.forEach(leaf => {
            const {file, index} = leaf;
            const isSelected = !!(currentFileObj && file.id === currentFileObj.id);
            rows.push(
                <div
                    key={`file:${file.id}:${index}`}
                    className={`sr-row${isSelected ? ' sr-selected' : ''}`}
                    onClick={() => this.selectFile(index)}
                    onContextMenu={e => this.openFileContextMenu(e, file.id)}
                    title={file.name}
                    style={{paddingLeft: `${indent}px`}}
                >
                    <span style={{display: 'flex', alignItems: 'center', flexShrink: 0}}>
                        {this.getFileIcon(file.type, file.name)}
                    </span>
                    <span className="sr-row-name">{this.renderFileLabel(file, colors)}</span>
                </div>
            );
        });

        return rows;
    }

    renderFileTree (colors) {
        const {filteredFiles, currentFile, files, searchQuery} = this.state;
        const currentFileObj = files[currentFile];

        if (filteredFiles.length === 0) {
            return (
                <div style={{
                    padding: '20px',
                    textAlign: 'center',
                    color: 'var(--sr-muted)',
                    fontSize: '13px'
                }}>
                    {this.t(messages.noMatchingFiles)}
                </div>
            );
        }

        const root = this.buildFileTree(filteredFiles);
        // 搜索时强制展开所有目录，保证命中的文件可见
        const forceExpand = searchQuery.length > 0;

        return this.renderFileTreeNodes(root, 0, forceExpand, currentFileObj, colors);
    }

    // -----------------------------------------------------------------------
    // 设置自由窗口
    // -----------------------------------------------------------------------
    // -----------------------------------------------------------------------
    // 可配置化设置：外观 / 添加文件窗口 / 插件 / 自定义 CSS
    // -----------------------------------------------------------------------

    // 把自定义 CSS 注入到 <head>，作用于整个编辑器（含内嵌 tab 与同文档自由窗口）。
    injectCustomCss () {
        try {
            const id = 'mw-super-refactor-custom-css';
            let style = document.getElementById(id);
            if (!style) {
                style = document.createElement('style');
                style.id = id;
                (document.head || document.documentElement).appendChild(style);
            }
            style.textContent = (this.state.srConfig && this.state.srConfig.customCss) || '';
        } catch (e) { /* DOM 不可用时忽略 */ }
    }

    // 统一更新 srConfig 的入口：支持对象或函数，写 localStorage 并重注入 CSS。
    updateConfig (patch) {
        this.setState(prevState => {
            const next = typeof patch === 'function' ? patch(prevState.srConfig) : Object.assign({}, prevState.srConfig, patch);
            srSaveConfig(next);
            return {srConfig: next};
        }, () => this.injectCustomCss());
    }

    // 更新 extensions 数组的便捷方法
    updateExtensions (mapper) {
        this.updateConfig(cfg => Object.assign({}, cfg, {
            extensions: mapper(cfg.extensions || [])
        }));
    }

    // ---- 第十三轮：纯代码配置模式 ----
    // 打开代码配置：定位到某个扩展名并载入其配置代码与 H5 界面代码。
    openCodeConfig (ext) {
        const extensions = this.state.srConfig.extensions || [];
        const target = ext || this.state.configCodeExt ||
            (extensions[0] && extensions[0].ext) || '';
        this.setState({
            settingsGroup: 'files',
            settingsPage: 'addfile',
            pluginPageExt: target,
            configCodeExt: target
        }, () => this.reloadConfigCode());
    }

    // 把当前编辑区内容暂存进 configCodeByExt（切换扩展名 / 全部应用前调用）。
    stashCurrentCode () {
        const ext = this.state.configCodeExt;
        if (!ext) return {};
        return Object.assign({}, this.state.configCodeByExt, {
            [ext]: {
                code: this.state.configCode,
                uiHtml: this.state.configCodeUiHtml,
                customCodes: this.state.configCustomCodes
            }
        });
    }

    // 切换代码配置选中的扩展名：暂存当前编辑，载入目标扩展名代码。
    setCodeConfigExt (ext) {
        if (ext === this.state.configCodeExt) return;
        const stash = this.stashCurrentCode();
        this.setState({
            configCodeByExt: stash,
            configCodeExt: ext,
            pluginPageExt: ext,
            configCodeFlash: '',
            clearArmed: ''
        }, () => this.reloadConfigCode());
    }

    setConfigCode (code) {
        this.setState({configCode: code, configCodeFlash: '', clearArmed: ''});
    }

    setConfigCodeUiHtml (code) {
        this.setState({configCodeUiHtml: code, clearArmed: ''});
    }

    // 兼容旧方法：保留占位（预设分类已取消，改由两个专门的预设下拉处理）。
    setCodePresetGroup () { /* noop: 预设分组已取消 */ }
    applyCodePreset () { /* noop: 请用 insertToolbarPreset / insertUiPreset */ }

    // 解析上栏按钮代码文本为数组（宽容：非法时返回 null）。
    parseToolbarCode (text) {
        try {
            const arr = JSON.parse(text);
            return Array.isArray(arr) ? arr : null;
        } catch (e) {
            return null;
        }
    }

    // 上栏按钮预设下拉：选中后把「真代码按钮」插入代码框。支持 single / group / dropdown。
    insertToolbarPreset (e) {
        const id = e && e.target ? e.target.value : '';
        if (!id) return;
        const preset = SR_BUTTON_PRESETS.find(p => p.id === id) ||
            SR_DIALOG_PRESETS.find(p => p.id === id);
        if (!preset) return;
        let arr = this.parseToolbarCode(this.state.configCode);
        if (!arr) arr = [];
        const stamp = () => Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36);
        const normalize = (b, pid) => Object.assign({}, b, {
            id: b.id ? `${b.id}-${stamp()}` : `preset-${pid}-${stamp()}`
        });
        let added;
        if (preset.kind === 'group' && Array.isArray(preset.buttons)) {
            added = preset.buttons.map(b => normalize(b, preset.id));
        } else if (preset.kind === 'dropdown' && preset.button) {
            added = [normalize(preset.button, preset.id)];
        } else if (preset.kind === 'single' && preset.button) {
            added = [normalize(preset.button, preset.id)];
        } else if (preset.action) {
            added = [normalize({
                label: preset.label, labelId: preset.labelId,
                action: preset.action, payload: preset.payload || ''
            }, preset.id)];
        } else {
            added = [normalize({
                label: preset.label, labelId: preset.labelId, action: 'dialog',
                params: JSON.parse(JSON.stringify(preset.params || []))
            }, preset.id)];
        }
        arr = arr.concat(added);
        this.setState({configCode: JSON.stringify(arr, null, 2), configCodeFlash: ''});
        if (e && e.target) e.target.value = '';
    }

    // 插件界面预设下拉：选中后把 H5 片段追加到界面代码框末尾。
    insertUiPreset (e) {
        const id = e && e.target ? e.target.value : '';
        if (!id) return;
        const preset = SR_PREVIEW_PRESETS.find(p => p.id === id) ||
            SR_BUTTON_PRESETS.find(p => p.id === id);
        if (!preset) return;
        const snippet = preset.html || '';
        this.setState({
            configCodeUiHtml: (this.state.configCodeUiHtml ? this.state.configCodeUiHtml + '\n' : '') + snippet
        });
        if (e && e.target) e.target.value = '';
    }

    // ---- 自定义代码块：可新建任意语言代码，文件打开编辑时自动运行 ----
    addCustomCode () {
        const block = {
            id: `code-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`,
            name: '', language: 'javascript', code: ''
        };
        this.setState({configCustomCodes: (this.state.configCustomCodes || []).concat(block)});
    }

    updateCustomCode (id, field, value) {
        this.setState({
            configCustomCodes: (this.state.configCustomCodes || []).map(block =>
                block.id === id ? Object.assign({}, block, {[field]: value}) : block)
        });
    }

    removeCustomCode (id) {
        this.setState({
            configCustomCodes: (this.state.configCustomCodes || []).filter(block => block.id !== id),
            clearArmed: ''
        });
    }

    // 清空二次确认：第一次点击置标记，再次点击（3 秒内）才真正清空。
    clearCodeBox (which, id) {
        const key = which === 'custom' ? `custom:${id}` : which;
        if (this.state.clearArmed !== key) {
            this.setState({clearArmed: key});
            clearTimeout(this._clearArmTimer);
            this._clearArmTimer = setTimeout(() => this.setState({clearArmed: ''}), 3000);
            return;
        }
        clearTimeout(this._clearArmTimer);
        this.setState({clearArmed: ''});
        if (which === 'toolbar') {
            this.setState({configCode: '[]', configCodeFlash: ''});
        } else if (which === 'ui') {
            this.setState({configCodeUiHtml: ''});
        } else if (which === 'custom') {
            this.updateCustomCode(id, 'code', '');
        }
    }

    // 预览：把插件界面 H5 代码包进一个隔离的 iframe srcDoc（不执行脚本）。
    // 界面代码渲染器：把 H5 包进 iframe，并注入 api 桥接（postMessage → 宿主 buildSrApi）。
    // 这样界面里的按钮（如 svg 换渲染源、hcml 切映射库 / 增删本地映射）真正可用。
    renderUiFrame (html, ext, keySuffix, frameClass) {
        const state = srGetUiState({uiState: this.state.srUiState}, ext || '');
        // 第二十轮：注入当前有效完整映射列表（未初始化时为内置默认展开），
        // 供「修改映射库」面板逐条展示与编辑（含内置默认）。
        const maps = JSON.stringify(this.getHcmlMapsForExt(ext || ''));
        // 第二十一轮：H5 面板语言。用户显式选择优先，'auto' 跟随当前编辑器语言。
        const chosenLocale = state.uiLocale || 'auto';
        const editorLocale = this.props.intl && this.props.intl.locale;
        const effectiveLocale = chosenLocale === 'auto' ? normalizeUiLocale(editorLocale) : chosenLocale;
        const i18nTable = JSON.stringify(Object.assign(
            {'zh-cn': {}, en: {}, wenyan: {}, geng: {}},
            SR_UI_I18N || {}
        ));
        // H5 参数面板在隔离 iframe 里运行，需注入主题变量才会适配暗色 / 亮色模式。
        const frameDark = !!(this.props.theme && typeof this.props.theme.isDark === 'function' && this.props.theme.isDark());
        const themeVars = frameDark
            ? '--sr-border:#4a4a55;--sr-input:#2b2b33;--sr-raised:#25252c;--sr-surface:#1e1e24;--sr-accent:#5b9dff;--sr-text:#e6e6ea;--sr-muted:#9aa0aa;color-scheme:dark;'
            : '--sr-border:#d5d5dd;--sr-input:#ffffff;--sr-raised:#f4f4f7;--sr-surface:#ffffff;--sr-accent:#2f7de1;--sr-text:#24242a;--sr-muted:#6b6b75;color-scheme:light;';
        // 当前编辑器参数快照：注入 iframe，供“针对本文件的编辑器参数”面板回填控件当前值。
        const optsSnapshot = JSON.stringify(Object.assign({}, this.getEditorOptionsForExt(ext || ''), state));
        const bridge = [
            '<script>',
            '(function(){',
            '  var EXT=' + JSON.stringify(ext || '') + ';',
            '  var MAPS=' + maps + ';',
            '  var OPTS=' + optsSnapshot + ';',
            '  var LOCALE=' + JSON.stringify(effectiveLocale) + ';',
            '  var I18N=' + i18nTable + ';',
            '  var CHOSEN_LOCALE=' + JSON.stringify(chosenLocale) + ';',
            '  var ICON_SAVE=' + JSON.stringify(ICON_MAP_SAVE) + ';',
            '  var ICON_DELETE=' + JSON.stringify(ICON_MAP_DELETE) + ';',
            '  function call(n){var a=Array.prototype.slice.call(arguments,1);parent.postMessage({type:"sr-ui-call",ext:EXT,name:n,args:a},"*");}',
            '  window.api={',
            '    setViewMode:function(m){call("setViewMode",m);},',
            '    getViewMode:function(){call("getViewMode");},',
            '    toggleViewMode:function(){call("toggleViewMode");},',
            '    setUrlPreview:function(u){call("setUrlPreview",u);},',
            '    getUrlPreview:function(){call("getUrlPreview");},',
            '    toggleUrlPreview:function(u){call("toggleUrlPreview",u);},',
            '    clearUrlPreview:function(){call("clearUrlPreview");},',
            '    setContent:function(t){call("setContent",t);},',
            '    getContent:function(){call("getContent");},',
            '    insertText:function(t){call("insertText",t);},',
            '    clearContent:function(){call("clearContent");},',
            '    format:function(){call("format");},',
            '    copy:function(){call("copy");},',
            '    setSvgRenderSource:function(s,u){call("setSvgRenderSource",s,u);},',
            '    getSvgRenderSource:function(){call("getSvgRenderSource");},',
            '    setHcmlMapMode:function(m){call("setHcmlMapMode",m);},',
            '    getHcmlMapMode:function(){call("getHcmlMapMode");},',
            '    addLocalMap:function(t,h){call("addLocalMap",t,h);},',
            '    removeLocalMap:function(t){call("removeLocalMap",t);},',
            '    getLocalMaps:function(){return MAPS.slice();},',
            '    updateLocalMap:function(o,t,h){call("updateLocalMap",o,t,h);},',
            '    resetLocalMaps:function(){call("resetLocalMaps");},',
            '    toggleHcmlMapEditor:function(){call("toggleHcmlMapEditor");},',
            '    setUiLocale:function(l){call("setUiLocale",l);},',
            '    getUiLocale:function(){return CHOSEN_LOCALE;},',
            '    showUI:function(){call("showUI");},',
            '    message:function(t){call("message",t);},',
            '    getEditorOptions:function(){return OPTS;},',
            '    getEditorOption:function(k){return OPTS[k];},',
            '    setEditorOption:function(k,v){call("setEditorOption",k,v);OPTS[k]=v;},',
            '    resetEditorOptions:function(){call("resetEditorOptions");},',
            '    setWordWrap:function(v){call("setWordWrap",v);OPTS.wordWrap=!!v;},',
            '    getExtParam:function(k,d){return (k in OPTS)?OPTS[k]:d;},',
            '    setExtParam:function(k,v){call("setExtParam",k,v);OPTS[k]=v;}',
            '  };',
            '  function tr(key){',
            '    var table=I18N[LOCALE]||{};',
            '    return (key in table&&table[key])?table[key]:key;',
            '  }',
            '  function renderMaps(){',
            '    var box=document.querySelector("[data-map-list]");',
            '    if(!box)return;',
            '    box.innerHTML="";',
            '    MAPS.forEach(function(m){',
            '      var row=document.createElement("div");',
            '      row.style.cssText="display:flex;gap:4px;align-items:center;margin:3px 0;flex-wrap:wrap";',
            '      var tag=document.createElement("input");',
            '      tag.value=m.tag;tag.style.cssText="flex:1;min-width:80px;border:1px solid var(--sr-border,#bbb);border-radius:5px;padding:3px 6px;background:var(--sr-input,transparent);color:inherit";',
            '      var arrow=document.createElement("span");arrow.textContent="→";arrow.style.cssText="opacity:.5";',
            '      var html=document.createElement("input");',
            '      html.value=m.html;html.style.cssText="flex:1;min-width:80px;border:1px solid var(--sr-border,#bbb);border-radius:5px;padding:3px 6px;background:var(--sr-input,transparent);color:inherit";',
            '      var save=document.createElement("button");',
            '      save.innerHTML=ICON_SAVE;save.title=tr("保存修改");',
            '      save.style.cssText="cursor:pointer;border:1px solid var(--sr-border,#bbb);border-radius:5px;padding:3px 6px;line-height:0;background:var(--sr-accent,#4d97ff);color:#fff";',
            '      save.onclick=function(){api.updateLocalMap(m.tag,tag.value.trim(),html.value.trim());};',
            '      var del=document.createElement("button");',
            '      del.innerHTML=ICON_DELETE;del.title=tr("删除映射");',
            '      del.style.cssText="cursor:pointer;border:1px solid var(--sr-border,#bbb);border-radius:5px;padding:3px 6px;line-height:0;background:transparent;color:#e5534b";',
            '      del.onclick=function(){api.removeLocalMap(m.tag);};',
            '      row.appendChild(tag);row.appendChild(arrow);row.appendChild(html);row.appendChild(save);row.appendChild(del);box.appendChild(row);',
            '    });',
            '    if(!MAPS.length){var em=document.createElement("div");em.textContent=tr("（暂无映射）");em.style.cssText="opacity:.6;font-size:12px";box.appendChild(em);}',
            '  }',
            '  function applyHcmlMode(){',
            '    var mode=(OPTS.hcmlMapMode||"network");',
            '    var cloud=document.querySelector("[data-hc-cloud]");',
            '    var local=document.querySelector("[data-hc-local]");',
            '    var editor=document.querySelector("[data-hc-editor]");',
            '    var btn=document.getElementById("hcEditBtn");',
            '    var open=!!OPTS.hcmlMapEditorOpen;',
            '    if(cloud)cloud.style.display=(mode==="local")?"none":"block";',
            '    if(local)local.style.display=(mode==="local")?"block":"none";',
            '    if(editor)editor.style.display=(mode==="local"&&open)?"block":"none";',
            '    if(btn)btn.textContent=tr(open?"收起映射库":"修改映射库");',
            '  }',
            '  function applyI18n(){',
            '    var textEls=document.querySelectorAll("[data-i18n]");',
            '    for(var i=0;i<textEls.length;i++){var el=textEls[i],k=el.getAttribute("data-i18n");',
            '      var v=tr(k);if(v!==k)el.textContent=v;}',
            '    var phEls=document.querySelectorAll("[data-i18n-ph]");',
            '    for(var j=0;j<phEls.length;j++){var pe=phEls[j],pk=pe.getAttribute("data-i18n-ph");',
            '      var pv=tr(pk);if(pv!==pk)pe.setAttribute("placeholder",pv);}',
            '  }',
            '  function applyOpts(){',
            '    var els=document.querySelectorAll("[data-opt]");',
            '    for(var i=0;i<els.length;i++){var el=els[i],k=el.getAttribute("data-opt");',
            '      if(!(k in OPTS)||OPTS[k]===undefined)continue;',
            '      if(el.type==="checkbox"){el.checked=!!OPTS[k];}',
            '      else{el.value=String(OPTS[k]);}',
            '    }',
            '  }',
            '  document.addEventListener("DOMContentLoaded",function(){renderMaps();applyOpts();applyHcmlMode();applyI18n();});',
            '  if(document.readyState!=="loading"){renderMaps();applyOpts();applyHcmlMode();applyI18n();}',
            '})();',
            '</script>'
        ].join('\n');
        const src = [
            '<!DOCTYPE html><html><head><meta charset="utf-8">',
            '<style>:root{' + themeVars + '}html,body{margin:0;padding:8px;font-family:system-ui,sans-serif;font-size:13px;color:var(--sr-text,#24242a);background:var(--sr-surface,transparent)}',
            'button,input,select{color:var(--sr-text,#24242a)}',
            '#sr-ui-call-btn{display:none}</style>',
            '</head><body>',
            html || '',
            bridge,
            '</body></html>'
        ].join('');
        return (
            <iframe
                key={'ui-' + (ext || '') + '-' + (keySuffix || '') + '-' + this.state.pluginUiKey}
                className={frameClass || 'sr-code-preview-frame'}
                title={'ui-frame-' + (ext || 'code')}
                sandbox="allow-scripts allow-forms allow-popups"
                srcDoc={src}
            />
        );
    }

    renderCodePreview () {
        return this.renderUiFrame(this.state.configCodeUiHtml || '', this.state.configCodeExt, 'code', 'sr-code-preview-frame');
    }

    // 全部应用：把上栏按钮 JSON、界面 H5、自定义代码块一次性写回当前扩展名配置。
    applyConfigCode () {
        const ext = this.state.configCodeExt;
        const buttons = this.parseToolbarCode(this.state.configCode);
        if (!ext || buttons === null) {
            this.setState({configCodeFlash: 'invalid'});
            clearTimeout(this._codeFlashTimer);
            this._codeFlashTimer = setTimeout(() => this.setState({configCodeFlash: ''}), 2600);
            return;
        }
        // 先暂存当前编辑，再把所有暂存扩展名的编辑合并写回。
        const stash = this.stashCurrentCode();
        const extensions = (this.state.srConfig.extensions || []).map(item => {
            const edited = stash[item.ext];
            if (!edited) return item;
            const nextButtons = item.ext === ext ? buttons :
                (this.parseToolbarCode(edited.code) || item.editorButtons || []);
            return Object.assign({}, item, {
                editorButtons: nextButtons,
                uiHtml: typeof edited.uiHtml === 'string' ? edited.uiHtml : (item.uiHtml || ''),
                customCodes: Array.isArray(edited.customCodes) ? edited.customCodes : (item.customCodes || [])
            });
        });
        this.updateConfig(cfg => Object.assign({}, cfg, {extensions}));
        this.setState({configCodeByExt: {}, configCodeFlash: 'applied'},
            () => this.injectCustomCss());
        clearTimeout(this._codeFlashTimer);
        this._codeFlashTimer = setTimeout(() => this.setState({configCodeFlash: ''}), 2200);
    }

    reloadConfigCode () {
        const extensions = this.state.srConfig.extensions || [];
        let ext = this.state.configCodeExt;
        if (!ext || !srFindExtension(this.state.srConfig, ext)) {
            ext = (extensions[0] && extensions[0].ext) || '';
        }
        if (!ext) {
            this.setState({configCode: '[]', configCodeUiHtml: '', configCustomCodes: [], configCodeExt: ''});
            return;
        }
        const obj = srFindExtension(this.state.srConfig, ext);
        const staged = this.state.configCodeByExt[ext];
        this.setState({
            configCodeExt: ext,
            pluginPageExt: ext,
            configCode: staged && typeof staged.code === 'string' ?
                staged.code : JSON.stringify(obj.editorButtons || [], null, 2),
            configCodeUiHtml: staged && typeof staged.uiHtml === 'string' ? staged.uiHtml : (obj.uiHtml || ''),
            configCustomCodes: staged && Array.isArray(staged.customCodes) ?
                staged.customCodes : JSON.parse(JSON.stringify(obj.customCodes || [])),
            clearArmed: ''
        });
    }

    // ---- 第二十二轮：扩展名插件包（导入 / 导出） ----
    // 插件包 = 一个 zip，内含 plugin.json。plugin.json 完整保存某扩展名的所有信息：
    // 扩展名本体字段 + 页面代码(uiHtml) + 按钮代码(editorButtons) + 插件项 + 自定义代码块
    // + 图标(extensionIcons[ext]) + 运行时 UI 状态(uiState[ext])。导入时据此完整还原。

    // 导出当前在「配置代码」里选中的扩展名为插件包。
    // 用当前编辑区内容覆盖已保存配置，做到所见即所得（用户改了代码还没点全部应用也能导出）。
    exportPluginPackage () {
        const ext = this.state.configCodeExt;
        const cfg = this.state.srConfig;
        const obj = srFindExtension(cfg, ext);
        if (!ext || !obj) {
            this.setState({configCodeFlash: 'pluginImportInvalid'});
            return;
        }
        const stash = this.stashCurrentCode();
        const edited = stash[ext] || {};
        const parsedButtons = typeof edited.code === 'string' ? this.parseToolbarCode(edited.code) : null;
        const payload = {
            format: SR_PLUGIN_FORMAT,
            version: SR_PLUGIN_VERSION,
            exportedAt: new Date().toISOString(),
            // 扩展名本体 + 三类代码（页面 / 按钮 / 自定义）+ 插件项，全部带上
            extension: Object.assign({}, obj, {
                ext,
                editorButtons: parsedButtons || obj.editorButtons || [],
                uiHtml: typeof edited.uiHtml === 'string' ? edited.uiHtml : (obj.uiHtml || ''),
                customCodes: Array.isArray(edited.customCodes) ? edited.customCodes : (obj.customCodes || [])
            }),
            // 图标（外观页配置的那份）与运行时 UI 状态一并打包
            extensionIcon: (cfg.extensionIcons && cfg.extensionIcons[ext]) || obj.icon || srIconDefault(),
            uiState: (cfg.uiState && cfg.uiState[ext]) || {}
        };
        const zip = new JSZip();
        zip.file('plugin.json', JSON.stringify(payload, null, 2));
        zip.generateAsync({type: 'uint8array', compression: 'DEFLATE'}).then(bytes => {
            // 文件名与 MIME 都是 zip，浏览器不会重复追加后缀。
            this.saveBlobAs(new Blob([bytes], {type: 'application/zip'}), `${ext}.zip`);
            this.setState({configCodeFlash: 'pluginExportSuccess', pluginFlashExt: ext});
            clearTimeout(this._codeFlashTimer);
            this._codeFlashTimer = setTimeout(() => this.setState({configCodeFlash: '', pluginFlashExt: ''}), 3200);
        }).catch(() => {
            this.setState({configCodeFlash: 'pluginImportInvalid'});
        });
    }

    // 点击「导入插件包」：触发隐藏 file input
    triggerPluginImport () {
        if (this.pluginImportInputRef && this.pluginImportInputRef.current) {
            this.pluginImportInputRef.current.value = '';
            this.pluginImportInputRef.current.click();
        }
    }

    // 解析并导入插件包：支持 .zip（内含 plugin.json）或直接 .json。
    handlePluginImportFile (e) {
        const input = e && e.target;
        const file = input && input.files && input.files[0];
        if (input) input.value = '';
        if (!file) return;
        const done = payload => this.applyPluginPackage(payload);
        const fail = () => {
            this.setState({configCodeFlash: 'pluginImportInvalid'});
            clearTimeout(this._codeFlashTimer);
            this._codeFlashTimer = setTimeout(() => this.setState({configCodeFlash: ''}), 3200);
        };
        const reader = new FileReader();
        reader.onerror = fail;
        reader.onload = () => {
            const buf = reader.result;
            // 先当 zip 解（JSZip 对非 zip 会抛错，再回退当纯 json 文本）
            Promise.resolve()
                .then(() => JSZip.loadAsync(buf))
                .then(zip => {
                    const names = Object.keys(zip.files).filter(n => !zip.files[n].dir);
                    const jsonName = names.find(n => /plugin\.json$/i.test(n)) || names.find(n => /\.json$/i.test(n));
                    if (!jsonName) throw new Error('NO_JSON');
                    return zip.files[jsonName].async('string');
                })
                .then(text => {
                    const parsed = JSON.parse(text);
                    if (!parsed || parsed.format !== SR_PLUGIN_FORMAT) throw new Error('BAD_FORMAT');
                    done(parsed);
                })
                .catch(() => {
                    // 回退：直接把文件当纯 json 文本读
                    try {
                        const text = new TextDecoder().decode(buf);
                        const parsed = JSON.parse(text);
                        if (!parsed || parsed.format !== SR_PLUGIN_FORMAT) throw new Error('BAD_FORMAT');
                        done(parsed);
                    } catch (err) {
                        fail();
                    }
                });
        };
        reader.readAsArrayBuffer(file);
    }

    // 把已解析的插件包写回配置：扩展名已存在则覆盖，否则新增；图标与 uiState 一并还原。
    applyPluginPackage (payload) {
        const raw = payload.extension || {};
        const ext = String(raw.ext || '').trim().toLowerCase()
            .replace(/^\./, '').replace(/[^a-z0-9_-]/g, '');
        if (!ext) {
            this.setState({configCodeFlash: 'pluginImportInvalid'});
            return;
        }
        const item = Object.assign({}, raw, {
            ext,
            label: typeof raw.label === 'string' && raw.label ? raw.label : ext.toUpperCase(),
            labelId: typeof raw.labelId === 'string' ? raw.labelId : '',
            desc: typeof raw.desc === 'string' ? raw.desc : '',
            descId: typeof raw.descId === 'string' ? raw.descId : '',
            enabled: raw.enabled !== false,
            icon: (raw.icon && typeof raw.icon === 'object') ? raw.icon : srIconDefault(),
            defaultName: typeof raw.defaultName === 'string' ? raw.defaultName : 'untitled',
            defaultContent: typeof raw.defaultContent === 'string' ? raw.defaultContent : '',
            uiHtml: typeof raw.uiHtml === 'string' ? raw.uiHtml : '',
            editorButtons: Array.isArray(raw.editorButtons) ? raw.editorButtons : [],
            pluginItems: Array.isArray(raw.pluginItems) ? raw.pluginItems : [],
            customCodes: Array.isArray(raw.customCodes) ? raw.customCodes : []
        });
        const existed = (this.state.srConfig.extensions || []).some(x => x.ext === ext);
        const icon = (payload.extensionIcon && typeof payload.extensionIcon === 'object') ?
            payload.extensionIcon : srIconDefault();
        const uiState = (payload.uiState && typeof payload.uiState === 'object') ? payload.uiState : null;
        this.updateConfig(cfg => {
            const list = (cfg.extensions || []).filter(x => x.ext !== ext).concat(item);
            const extensionIcons = Object.assign({}, cfg.extensionIcons, {[ext]: icon});
            const nextUiState = Object.assign({}, cfg.uiState);
            if (uiState) nextUiState[ext] = uiState;
            return Object.assign({}, cfg, {
                extensions: list,
                extensionIcons,
                uiState: nextUiState
            });
        });
        this.setState(prev => ({
            configCodeExt: ext,
            pluginPageExt: ext,
            pluginFlashExt: ext,
            settingsGroup: 'plugins',
            settingsPage: 'plugin',
            configCodeFlash: existed ? 'pluginImportReplaced' : 'pluginImportSuccess',
            collapsedNavGroups: Object.assign({}, prev.collapsedNavGroups, {plugins: false})
        }), () => this.reloadConfigCode());
        clearTimeout(this._codeFlashTimer);
        this._codeFlashTimer = setTimeout(() => this.setState({configCodeFlash: '', pluginFlashExt: ''}), 3200);
    }

    // 当某个扩展名的文件被打开进入编辑状态时，自动运行该扩展名配置的自定义代码。
    // 仅执行 language 为 javascript/js 的代码块，其他语言交由编辑器按语言高亮，不自动执行。
    runExtensionAutoCodes (file) {
        const name = file && file.name ? String(file.name) : '';
        const ext = extOfFileName(name);
        if (!ext) return;
        const obj = srFindExtension(this.state.srConfig, ext);
        if (!obj || !Array.isArray(obj.customCodes)) return;
        obj.customCodes.forEach(block => {
            const lang = String(block.language || '').toLowerCase();
            if (lang !== 'javascript' && lang !== 'js') return;
            if (!block.code) return;
            try {
                /* eslint-disable no-new-func */
                new Function('file', 'api', block.code)(
                    file,
                    {setState: s => this.setState(s), dispatch: this.props.dispatch, srConfig: this.state.srConfig}
                );
                /* eslint-enable no-new-func */
            } catch (e) {
                // 自动运行失败不应阻断打开文件；静默忽略（用户可在配置里修正代码）。
            }
        });
    }

    resetAllConfig () {
        // 不用 window.confirm：改为应用内二次确认，避免调用浏览器弹窗 API。
        if (!this.state.resetArmed) {
            this.setState({resetArmed: true});
            clearTimeout(this._resetArmTimer);
            this._resetArmTimer = setTimeout(() => this.setState({resetArmed: false}), 3000);
            return;
        }
        clearTimeout(this._resetArmTimer);
        this.setState({resetArmed: false});
        try { localStorage.removeItem(SR_CONFIG_KEY); } catch (e) { /* ignore */ }
        this.setState({
            srConfig: srDefaultConfig(),
            srUiState: {},
            pluginUiKey: this.state.pluginUiKey + 1,
            cssPresetApplied: false,
            pluginPageExt: '',
            settingsQuery: '',
            configCodeExt: '',
            configCode: '',
            configCodeUiHtml: '',
            configCodeFlash: ''
        }, () => this.injectCustomCss());
    }

    // 供外部/按钮显式调用的“确认恢复”（当前与 resetAllConfig 同一逻辑）
    confirmResetAll () {
        this.resetAllConfig();
    }

    setAppearancePage (settingsPage) {
        this.setState({settingsGroup: 'general', settingsPage: settingsPage || 'editor'});
    }

    // 左栏分组标题：
    //  - 切到「未选中的组」：展开该组 + 切换右侧正文到该组默认页（保证子项，含自定义扩展名，能显示出来）；
    //  - 点「已选中的组」：纯折叠/展开切换（保留“点已选组也能收起”的行为）。
    // 注意：collapsedNavGroups 初值为空，若用 !undefined 判断会把首次点击误判为“收起”，
    // 导致切到插件组时子项列表（含自定义扩展名）不显示——这是本次修复的关键。
    toggleNavGroup (groupId) {
        this.setState(prev => {
            const isSwitching = prev.settingsGroup !== groupId;
            const next = {collapsedNavGroups: Object.assign({}, prev.collapsedNavGroups)};
            if (isSwitching) {
                next.collapsedNavGroups[groupId] = false; // 切换过去必定展开
                next.settingsGroup = groupId;
                next.settingsPage = groupId === 'general' ? 'editor' : (groupId === 'files' ? 'code' : 'plugin');
                if (groupId === 'plugins' && !prev.pluginPageExt) {
                    const first = (prev.srConfig.extensions || [])[0];
                    if (first) next.pluginPageExt = first.ext;
                }
            } else if (groupId !== 'plugins') {
                // 插件/扩展分组的 tab 始终可见（新建/导入的扩展名不会被折叠隐藏），
                // 因此点击该分组标题只切换正文与选中项，不再折叠它。其余分组照常折叠。
                next.collapsedNavGroups[groupId] = !prev.collapsedNavGroups[groupId];
            }
            return next;
        }, () => {
            if (this.state.settingsGroup === 'files' && !this.state.collapsedNavGroups.files) {
                this.reloadConfigCode();
            }
        });
    }

    setCustomCss (customCss) {
        this.updateConfig(cfg => Object.assign({}, cfg, {customCss, cssPreset: ''}));
    }

    applyCssPreset (presetId) {
        const preset = SR_CSS_PRESETS.find(item => item.id === presetId) || SR_CSS_PRESETS[0];
        this.updateConfig(cfg => Object.assign({}, cfg, {customCss: preset.css, cssPreset: presetId}));
        this.setState({cssPresetApplied: true});
    }

    applyIconPreset (presetId) {
        const preset = SR_ICON_PRESETS.find(item => item.id === presetId);
        this.updateConfig(cfg => Object.assign({}, cfg, {
            iconPreset: presetId,
            extensionIcons: preset ? Object.assign({}, cfg.extensionIcons, preset.icons) : cfg.extensionIcons
        }));
    }

    // ---- 图标更换自由窗口 ----
    openIconUploadWindow (ext) {
        this.setState({
            iconUploadExt: ext,
            iconUploadVisible: true,
            iconUploadTab: 'file',
            iconUploadUrl: '',
            iconUploadPreview: null
        });
    }

    closeIconUploadWindow () {
        this.setState({iconUploadVisible: false, iconUploadExt: '', iconUploadPreview: null, iconUploadUrl: ''});
    }

    setIconKind (ext, kind) {
        this.updateConfig(cfg => {
            const current = cfg.extensionIcons[ext] || {kind: 'default', value: ''};
            // 切换类型时尽量保留已填写的值（尤其是 URL 输入框里的内容）
            const value = (kind === 'default') ? '' : (current.value || '');
            return Object.assign({}, cfg, {
                extensionIcons: Object.assign({}, cfg.extensionIcons, {[ext]: {kind, value}})
            });
        });
        this.setState({cssPresetApplied: false});
    }

    setIconValue (ext, value) {
        const current = (this.state.srConfig.extensionIcons[ext]) || {kind: 'emoji', value: ''};
        this.updateConfig(cfg => Object.assign({}, cfg, {
            extensionIcons: Object.assign({}, cfg.extensionIcons, {[ext]: {kind: current.kind || 'emoji', value}})
        }));
    }

    resetIcon (ext) {
        this.updateConfig(cfg => {
            const icons = Object.assign({}, cfg.extensionIcons);
            delete icons[ext];
            return Object.assign({}, cfg, {extensionIcons: icons});
        });
    }

    handleIconFileUpload (ext, file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => this.setState({iconUploadPreview: {kind: 'url', value: reader.result}});
        reader.onerror = () => this.setState({iconUploadPreview: null});
        reader.readAsDataURL(file);
    }

    confirmIconUpload () {
        const ext = this.state.iconUploadExt;
        const preview = this.state.iconUploadPreview || (
            this.state.iconUploadUrl ? {kind: 'url', value: this.state.iconUploadUrl} : null
        );
        if (ext && preview) {
            this.updateConfig(cfg => Object.assign({}, cfg, {
                extensionIcons: Object.assign({}, cfg.extensionIcons, {[ext]: preview})
            }));
            this.setState({cssPresetApplied: false});
        }
        this.closeIconUploadWindow();
    }

    // ---- 添加文件窗口：开关 / 排序 / 字段编辑 ----
    setAddFileEnabled (ext, enabled) {
        this.updateExtensions(list => list.map(item => item.ext === ext ? Object.assign({}, item, {enabled}) : item));
    }

    moveExtension (ext, delta) {
        this.updateExtensions(list => {
            const idx = list.findIndex(item => item.ext === ext);
            const target = idx + delta;
            if (idx === -1 || target < 0 || target >= list.length) return list;
            const next = list.slice();
            const tmp = next[idx];
            next[idx] = next[target];
            next[target] = tmp;
            return next;
        });
    }

    updateExtensionField (ext, field, value) {
        this.updateExtensions(list => list.map(item => item.ext === ext ? Object.assign({}, item, {[field]: value}) : item));
    }

    addNewExtension () {
        // 兼容旧调用：直接用当前内联草稿新增。真正输入在设置面板内联输入框完成，
        // 不使用 window.prompt，避免调用浏览器输入 API。
        this.addNewExtensionInline();
    }

    setNewExtDraft (value) {
        this.setState({newExtDraft: value});
    }

    addNewExtensionInline () {
        const ext = String(this.state.newExtDraft || '').trim().toLowerCase()
            .replace(/^\./, '').replace(/[^a-z0-9_-]/g, '');
        if (!ext || (this.state.srConfig.extensions || []).some(item => item.ext === ext)) {
            this.setState({configCodeFlash: 'newExtInvalid'});
            clearTimeout(this._codeFlashTimer);
            this._codeFlashTimer = setTimeout(() => this.setState({configCodeFlash: ''}), 2200);
            return;
        }
        const newItem = {
            ext, label: ext.toUpperCase(), desc: '',
            enabled: true, icon: srIconDefault(),
            defaultName: 'untitled', defaultContent: '', uiHtml: '',
            editorButtons: [], pluginItems: []
        };
        this.updateExtensions(list => list.concat(newItem));
        // 确保左栏「插件/扩展」分组处于展开态，否则新建的扩展名 tab 会被折叠隐藏，用户“找不到”。
        this.setState(prev => ({
            newExtDraft: '',
            pluginPageExt: ext,
            configCodeExt: ext,
            configCodeFlash: '',
            collapsedNavGroups: Object.assign({}, prev.collapsedNavGroups, {plugins: false})
        }), () => this.reloadConfigCode());
    }

    removeExtension (ext) {
        this.updateExtensions(list => list.filter(item => item.ext !== ext));
        this.updateConfig(cfg => {
            const icons = Object.assign({}, cfg.extensionIcons);
            delete icons[ext];
            return Object.assign({}, cfg, {extensionIcons: icons});
        });
        if (this.state.pluginPageExt === ext) this.setState({pluginPageExt: ''});
    }

    // ---- 编辑器顶部按钮 ----
    addEditorButton (ext) {
        const button = {id: `btn-${Date.now().toString(36)}`, label: this.t(messages.addFileButtonLabel), action: 'insert', payload: ''};
        this.updateExtensions(list => list.map(item => item.ext === ext ?
            Object.assign({}, item, {editorButtons: (item.editorButtons || []).concat(button)}) : item));
    }

    updateEditorButton (ext, id, field, value) {
        this.updateExtensions(list => list.map(item => item.ext === ext ?
            Object.assign({}, item, {editorButtons: (item.editorButtons || []).map(btn =>
                btn.id === id ? Object.assign({}, btn, {[field]: value}) : btn)}) : item));
    }

    removeEditorButton (ext, id) {
        this.updateExtensions(list => list.map(item => item.ext === ext ?
            Object.assign({}, item, {editorButtons: (item.editorButtons || []).filter(btn => btn.id !== id)}) : item));
    }

    // ---- 插件下拉框按钮 ----
    addPluginItem (ext) {
        const item = {id: `plugin-${Date.now().toString(36)}`, label: this.t(messages.addFileButtonLabel), params: []};
        this.updateExtensions(list => list.map(x => x.ext === ext ?
            Object.assign({}, x, {pluginItems: (x.pluginItems || []).concat(item)}) : x));
    }

    updatePluginItem (ext, id, field, value) {
        this.updateExtensions(list => list.map(x => x.ext === ext ?
            Object.assign({}, x, {pluginItems: (x.pluginItems || []).map(p =>
                p.id === id ? Object.assign({}, p, {[field]: value}) : p)}) : x));
    }

    removePluginItem (ext, id) {
        this.updateExtensions(list => list.map(x => x.ext === ext ?
            Object.assign({}, x, {pluginItems: (x.pluginItems || []).filter(p => p.id !== id)}) : x));
    }

    addPluginParam (ext, itemId) {
        const param = {key: 'param', label: this.t(messages.addFileParamLabel), type: 'text', default: ''};
        this.updateExtensions(list => list.map(x => x.ext === ext ?
            Object.assign({}, x, {pluginItems: (x.pluginItems || []).map(p =>
                p.id === itemId ? Object.assign({}, p, {params: (p.params || []).concat(param)}) : p)}) : x));
    }

    updatePluginParam (ext, itemId, index, field, value) {
        this.updateExtensions(list => list.map(x => x.ext === ext ?
            Object.assign({}, x, {pluginItems: (x.pluginItems || []).map(p =>
                p.id === itemId ? Object.assign({}, p, {params: (p.params || []).map((prm, i) =>
                    i === index ? Object.assign({}, prm, {[field]: value}) : prm)}) : p)}) : x));
    }

    removePluginParam (ext, itemId, index) {
        this.updateExtensions(list => list.map(x => x.ext === ext ?
            Object.assign({}, x, {pluginItems: (x.pluginItems || []).map(p =>
                p.id === itemId ? Object.assign({}, p, {params: (p.params || []).filter((prm, i) => i !== index)}) : p)}) : x));
    }

    // ---- 跳转 ----
    gotoAppearanceIcon (ext) {
        this.setState({settingsGroup: 'general', settingsPage: 'appearance', pluginPageExt: ext});
    }

    gotoAddFileForExt (ext) {
        // 插件里每个扩展名的界面，统一到「文件 > 配置代码」里对应扩展名的代码框编辑
        this.setState({
            settingsGroup: 'files', settingsPage: 'code',
            pluginPageExt: ext, configCodeExt: ext
        }, () => this.reloadConfigCode());
    }

    setPluginPageExt (ext) {
        // 必须同时把 settingsPage 置为非 code，否则文件组的「配置代码」tab 会因
        // settingsPage === 'code' 仍然高亮；这也保证左栏每次只亮一个 tab。
        this.setState({settingsGroup: 'plugins', settingsPage: 'plugin', pluginPageExt: ext});
    }

    savePluginParamValue (ext, itemId, key, value) {
        this.updateConfig(cfg => Object.assign({}, cfg, {
            pluginParams: Object.assign({}, cfg.pluginParams, {[`${ext}:${itemId}:${key}`]: value})
        }));
    }

    // ---- 插件参数自由窗口 ----
    openPluginParamWindow (ext, item) {
        const draft = {};
        (item.params || []).forEach(param => {
            const storeKey = `${ext}:${item.id}:${param.key}`;
            draft[param.key] = (this.state.srConfig.pluginParams || {})[storeKey] !== undefined ?
                this.state.srConfig.pluginParams[storeKey] : param.default;
        });
        this.setState({pluginParamWindow: {ext, itemId: item.id, item, draft}});
    }

    closePluginParamWindow () {
        this.setState({pluginParamWindow: null});
    }

    setPluginParamDraftValue (key, value) {
        this.setState(prevState => prevState.pluginParamWindow ? ({
            pluginParamWindow: Object.assign({}, prevState.pluginParamWindow, {
                draft: Object.assign({}, prevState.pluginParamWindow.draft, {[key]: value})
            })
        }) : {});
    }

    savePluginParamWindow () {
        const win = this.state.pluginParamWindow;
        if (!win) return;
        this.updateConfig(cfg => {
            const params = Object.assign({}, cfg.pluginParams);
            Object.keys(win.draft).forEach(key => {
                params[`${win.ext}:${win.itemId}:${key}`] = win.draft[key];
            });
            return Object.assign({}, cfg, {pluginParams: params});
        });
        this.closePluginParamWindow();
    }

    // ---- 编辑器/插件按钮点击后的响应链路 ----
    handlePluginButtonAction (button, ext) {
        const payload = button.payload || '';
        switch (button.action) {
            case 'check':
                this.fractchCheck();
                break;
            case 'apply':
                this.fractchApply();
                break;
            case 'run':
                this.fractchRun();
                break;
            // 真代码按钮：执行按钮里写的 JS（注入受控 api）
            case 'code':
                this.runActionCode(button.code || '', ext);
                break;
            case 'clear':
                this.setEditorContentByApi('');
                break;
            case 'copy':
                this.copyEditorContentByApi();
                break;
            case 'format':
                // 兼容旧配置里的老式 action:'format' 按钮，走真实 api 格式化
                this.formatEditorContentByApi();
                break;
            case 'insert':
            default: {
                let text = payload;
                // 支持 {{param}} 占位：读取插件传参后替换，实现“传参后响应”的链路
                text = String(text || '').replace(/\{\{([^}]+)\}\}/g, (m, key) => {
                    const k = String(key).trim();
                    const value = (this.state.srConfig.pluginParams || {})[`${ext}:plugin:${k}`];
                    return value !== undefined ? String(value) : m;
                });
                if (text) {
                    this.setState(prevState => ({
                        content: (prevState.content || '') + text
                    }), () => this.handleFileChange({target: {value: this.state.content}}));
                }
                break;
            }
        }
    }

    // 下拉式按钮：选中一个 option 后执行其 value 里的代码
    handlePluginDropdownAction (event, button, ext) {
        const code = event && event.target ? event.target.value : '';
        if (code) this.runActionCode(code, ext);
        if (event && event.target) event.target.value = '';
    }

    renderSettingRadio (name, label, checked, onSelect) {
        return (
            <label style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '7px 0',
                fontSize: '13px',
                cursor: 'pointer'
            }}>
                <input
                    type="radio"
                    name={name}
                    checked={checked}
                    onChange={onSelect}
                    style={{cursor: 'pointer'}}
                />
                <span>{label}</span>
            </label>
        );
    }

    renderSettingToggle (label, checked, onChange) {
        return (
            <label key={label} style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '7px 0',
                fontSize: '13px',
                cursor: 'pointer'
            }}>
                <span>{label}</span>
                <input
                    type="checkbox"
                    checked={!!checked}
                    onChange={e => onChange(e.target.checked)}
                    style={{width: '16px', height: '16px', cursor: 'pointer'}}
                />
            </label>
        );
    }

    renderSettingSelect (label, value, options, onChange, colors) {
        return (
            <label key={label} style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '7px 0',
                fontSize: '13px'
            }}>
                <span>{label}</span>
                <select
                    value={value}
                    onChange={e => onChange(e.target.value)}
                    style={{
                        padding: '4px 8px',
                        border: `1px solid ${colors.inputBorder}`,
                        borderRadius: '3px',
                        background: colors.inputBg,
                        color: colors.text,
                        fontSize: '12px'
                    }}
                >
                    {options.map(option => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                </select>
            </label>
        );
    }

    // 设置项辅助渲染（单选：文字紧跟焦点框，参考插件设置的紧凑样式）
    renderSettingRadioLocal (name, label, checked, onSelect) {
        return (
            <label className="sr-set-radio" key={name + '-' + label}>
                <input type="radio" name={name} checked={checked} onChange={onSelect} />
                <span>{label}</span>
            </label>
        );
    }

    renderSettingToggleLocal (label, checked, onChange) {
        return (
            <label className="sr-set-row" key={label}>
                <span>{label}</span>
                <input type="checkbox" checked={!!checked} onChange={e => onChange(e.target.checked)} />
            </label>
        );
    }

    renderSettingSelectLocal (label, value, options, onChange) {
        return (
            <label className="sr-set-row" key={label}>
                <span>{label}</span>
                <select value={value} onChange={e => onChange(e.target.value)}>
                    {options.map(option => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                </select>
            </label>
        );
    }

    renderSettingsWindow () {
        const {theme} = this.props;
        const isDarkTheme = theme && typeof theme.isDark === 'function' ? theme.isDark() : false;
        const {fileViewMode, useMonacoEditor, editorOptions, srConfig, settingsGroup,
            settingsPage, settingsQuery, pluginPageExt,
            configCodeExt, configCode, configCodeUiHtml, configCodeFlash,
            configCustomCodes, clearArmed, newExtDraft, resetArmed} = this.state;

        // 主题主色：设置面板里所有“浅蓝/强调色”统一读取当前主题主色，而非固定色值。
        const primary = this.getThemePrimaryColor();

        // ---- 通用 > 编辑器：复用现有设置控件 ----
        const editorPage = (
            <div className="sr-set-section">
                <div className="sr-set-section-title">{this.t(messages.settingsFileList)}</div>
                {this.renderSettingRadioLocal('tree-file-view', this.t(messages.settingTreeView),
                    fileViewMode === 'tree', () => this.setFileViewMode('tree'))}
                {this.renderSettingRadioLocal('tree-file-view', this.t(messages.settingListView),
                    fileViewMode === 'list', () => this.setFileViewMode('list'))}

                <div className="sr-set-section-title">{this.t(messages.settingsEditorVersion)}</div>
                {this.renderSettingRadioLocal('editor-version', this.t(messages.settingMonacoEditor),
                    useMonacoEditor, () => this.setEditorVersion(true))}
                {this.renderSettingRadioLocal('editor-version', this.t(messages.settingBuiltinEditor),
                    !useMonacoEditor, () => this.setEditorVersion(false))}

                {useMonacoEditor && (
                    <React.Fragment>
                        <div className="sr-set-section-title">{this.t(messages.settingsMonacoOptions)}</div>
                        {this.renderSettingToggleLocal(this.t(messages.settingMinimap), editorOptions.minimap,
                            value => this.setEditorOption('minimap', value))}
                        {this.renderSettingToggleLocal(this.t(messages.settingFolding), editorOptions.folding,
                            value => this.setEditorOption('folding', value))}
                        {editorOptions.folding && this.renderSettingSelectLocal(this.t(messages.settingFoldingControls),
                            editorOptions.foldingControls,
                            [
                                {value: 'always', label: this.t(messages.settingFoldingAlways)},
                                {value: 'mouseover', label: this.t(messages.settingFoldingMouseover)}
                            ],
                            value => this.setEditorOption('foldingControls', value))}
                        {this.renderSettingToggleLocal(this.t(messages.settingBreadcrumbs), editorOptions.breadcrumbs,
                            value => this.setEditorOption('breadcrumbs', value))}
                        {this.renderSettingToggleLocal(this.t(messages.settingStickyScroll), editorOptions.stickyScroll,
                            value => this.setEditorOption('stickyScroll', value))}
                        {this.renderSettingToggleLocal(this.t(messages.settingLineNumbers), editorOptions.lineNumbers,
                            value => this.setEditorOption('lineNumbers', value))}
                        {this.renderSettingToggleLocal(this.t(messages.settingIndentGuides), editorOptions.indentationGuides,
                            value => this.setEditorOption('indentationGuides', value))}
                        {this.renderSettingToggleLocal(this.t(messages.settingHighlightActiveLine), editorOptions.highlightActiveLine,
                            value => this.setEditorOption('highlightActiveLine', value))}
                        {this.renderSettingToggleLocal(this.t(messages.settingSmoothScrolling), editorOptions.smoothScrolling,
                            value => this.setEditorOption('smoothScrolling', value))}
                        {this.renderSettingToggleLocal(this.t(messages.settingMouseWheelZoom), editorOptions.mouseWheelZoom,
                            value => this.setEditorOption('mouseWheelZoom', value))}
                        {this.renderSettingSelectLocal(this.t(messages.settingFontSize), String(editorOptions.fontSize),
                            ['12', '13', '14', '16', '18', '20'].map(v => ({value: v, label: v})),
                            value => this.setEditorOption('fontSize', Number(value)))}
                        {this.renderSettingSelectLocal(this.t(messages.settingTabSize), String(editorOptions.tabSize),
                            ['2', '4', '8'].map(v => ({value: v, label: v})),
                            value => this.setEditorOption('tabSize', Number(value)))}
                        {this.renderSettingSelectLocal(this.t(messages.settingWhitespace), editorOptions.renderWhitespace,
                            [
                                {value: 'none', label: this.t(messages.settingWhitespaceNone)},
                                {value: 'selection', label: this.t(messages.settingWhitespaceSelection)},
                                {value: 'all', label: this.t(messages.settingWhitespaceAll)}
                            ],
                            value => this.setEditorOption('renderWhitespace', value))}
                        <div className="sr-set-actions">
                            <button className="sr-set-btn" onClick={this.resetEditorOptions}>
                                {this.t(messages.settingResetDefaults)}
                            </button>
                        </div>
                    </React.Fragment>
                )}
            </div>
        );

        // ---- 通用 > 外观：自定义 CSS + 预设 + 每扩展名图标 ----
        const appearancePage = (
            <div className="sr-set-section">
                <div className="sr-set-section-title">{this.t(messages.appearanceCustomCss)}</div>
                <div className="sr-set-hint">{this.t(messages.appearanceCustomCssHint)}</div>
                <div className="sr-set-inline">
                    <select
                        value={srConfig.cssPreset || 'none'}
                        onChange={e => this.applyCssPreset(e.target.value)}
                    >
                        {SR_CSS_PRESETS.map(preset => (
                            <option key={preset.id} value={preset.id}>
                                {preset.labelId ? this.t({id: preset.labelId, defaultMessage: preset.label}) : preset.label}
                            </option>
                        ))}
                    </select>
                    <button className="sr-set-btn" onClick={() => this.applyCssPreset(srConfig.cssPreset || 'none')}>
                        {this.t(messages.appearanceCssApply)}
                    </button>
                </div>
                {this.state.cssPresetApplied && (
                    <div className="sr-set-hint success">{this.t(messages.appearanceCssApplied)}</div>
                )}
                <textarea
                    className="sr-set-textarea sr-set-css-area"
                    value={srConfig.customCss || ''}
                    onChange={e => this.setCustomCss(e.target.value)}
                    spellCheck={false}
                    placeholder="/* CSS */"
                />

                <div className="sr-set-section-title">{this.t(messages.appearanceIcons)}</div>
                <div className="sr-set-hint">{this.t(messages.appearanceIconsHint)}</div>
                <div className="sr-set-inline">
                    <label>{this.t(messages.iconPreset)}</label>
                    <select value={srConfig.iconPreset || ''} onChange={e => this.applyIconPreset(e.target.value)}>
                        <option value="">—</option>
                        {SR_ICON_PRESETS.map(preset => (
                            <option key={preset.id} value={preset.id}>
                                {preset.labelId ? this.t({id: preset.labelId, defaultMessage: preset.label}) : preset.label}
                            </option>
                        ))}
                    </select>
                </div>
                <div className="sr-icon-list">
                    {(srConfig.extensions || []).map(ext => {
                        const icon = srConfig.extensionIcons[ext.ext];
                        const kind = icon ? icon.kind : 'default';
                        const preview = icon && icon.value;
                        return (
                            <div className="sr-icon-row" key={ext.ext}>
                                <div className="sr-icon-row-head">
                                    <span className="sr-icon-preview">
                                        {kind === 'emoji' && preview ? preview :
                                            (kind === 'url' && preview ? <img src={preview} alt="" /> :
                                                this.getFileIcon(ext.ext, `file.${ext.ext}`))}
                                    </span>
                                    <span className="sr-icon-ext">.{ext.ext}</span>
                                    <span className="sr-icon-label">
                                        {ext.labelId ? this.t({id: ext.labelId, defaultMessage: ext.label}) : ext.label}
                                    </span>
                                </div>
                                <div className="sr-icon-row-controls">
                                    <button className={'sr-set-btn' + (kind === 'default' ? ' active' : '')}
                                        onClick={() => this.resetIcon(ext.ext)}>
                                        {this.t(messages.iconKindDefault)}
                                    </button>
                                    <button className="sr-set-btn" onClick={() => this.openIconUploadWindow(ext.ext)}>
                                        {this.t(messages.iconUpload)}
                                    </button>
                                    <input
                                        className="sr-icon-url-input"
                                        value={(kind === 'url' && preview) ? preview : ''}
                                        placeholder={this.t(messages.iconUrlPlaceholder)}
                                        onChange={e => this.setIconValue(ext.ext, e.target.value)}
                                        onKeyDown={e => { if (e.key === 'Enter') this.setIconKind(ext.ext, 'url'); }}
                                    />
                                    <button className="sr-set-btn" onClick={() => this.setIconKind(ext.ext, 'url')}>
                                        {this.t(messages.iconUseUrl)}
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        );

        // ---- 文件 > 纯代码配置：仅两类代码框 + 自定义代码块 + 预览 ----
        const presetLabel = (label, opts) => (
            <label className="sr-code-preset-select">
                <span className="sr-code-preset-tag">{this.t(messages.codePresetTag)}</span>
                <select value="" onChange={opts.onChange}>
                    <option value="">{label}</option>
                    {opts.list.map(p => (
                        <option key={p.id} value={p.id}>
                            {p.labelId ? this.t({id: p.labelId, defaultMessage: p.label}) : p.label}
                        </option>
                    ))}
                </select>
            </label>
        );

        const codeConfigPage = (
            <div className="sr-set-section sr-code-config">
                <div className="sr-set-section-title">{this.t(messages.codeConfigTitle)}</div>
                <div className="sr-set-hint">{this.t(messages.codeConfigHint)}</div>

                {/* 第二十二轮：插件包导入 / 导出。导入置顶，导出针对当前选中扩展名。 */}
                <div className="sr-plugin-package-bar">
                    <button className="sr-set-btn primary" onClick={this.triggerPluginImport}>
                        {this.t(messages.importPluginPackage)}
                    </button>
                    <input
                        ref={this.pluginImportInputRef}
                        type="file"
                        accept=".zip,.json,application/zip,application/json"
                        style={{display: 'none'}}
                        onChange={this.handlePluginImportFile}
                    />
                    <span className="sr-plugin-package-hint">{this.t(messages.pluginPackageHint)}</span>
                </div>

                {/* 扩展名页签：切到哪就在哪个扩展名下编辑 */}
                <div className="sr-plugin-tabs">
                    {(srConfig.extensions || []).map(ext => (
                        <button key={ext.ext}
                            className={'sr-plugin-tab' + (ext.ext === configCodeExt ? ' active' : '')}
                            onClick={() => this.setCodeConfigExt(ext.ext)}>
                            {ext.ext}
                        </button>
                    ))}
                </div>

                {/* 代码框一：上栏按钮 */}
                <div className="sr-code-block">
                    <div className="sr-code-block-head">
                        <span className="sr-code-block-title">{this.t(messages.codeToolbarTitle)}</span>
                        {presetLabel(this.t(messages.codeToolbarSelectPreset), {
                            list: SR_BUTTON_PRESETS.concat(SR_DIALOG_PRESETS),
                            onChange: this.insertToolbarPreset
                        })}
                    </div>
                    <textarea
                        className="sr-set-textarea sr-code-area"
                        value={configCode}
                        onChange={e => this.setConfigCode(e.target.value)}
                        spellCheck={false}
                        placeholder="[ ]"
                    />
                    <div className="sr-code-block-actions">
                        <button className={'sr-set-btn' + (clearArmed === 'toolbar' ? ' danger' : '')}
                            onClick={() => this.clearCodeBox('toolbar')}>
                            {clearArmed === 'toolbar' ? this.t(messages.codeClearArmed) : this.t(messages.codeClear)}
                        </button>
                    </div>
                </div>

                {/* 代码框二：插件界面（H5） */}
                <div className="sr-code-block">
                    <div className="sr-code-block-head">
                        <span className="sr-code-block-title">{this.t(messages.codeUiHtmlTitle)}</span>
                        {presetLabel(this.t(messages.codeUiSelectPreset), {
                            list: SR_PREVIEW_PRESETS,
                            onChange: this.insertUiPreset
                        })}
                    </div>
                    <div className="sr-set-hint">{this.t(messages.codeUiHtmlHint)}</div>
                    <textarea
                        className="sr-set-textarea sr-code-area sr-code-ui-area"
                        value={configCodeUiHtml}
                        onChange={e => this.setConfigCodeUiHtml(e.target.value)}
                        spellCheck={false}
                        placeholder="<!-- HTML -->"
                    />
                    <div className="sr-code-block-actions">
                        <button className={'sr-set-btn' + (clearArmed === 'ui' ? ' danger' : '')}
                            onClick={() => this.clearCodeBox('ui')}>
                            {clearArmed === 'ui' ? this.t(messages.codeClearArmed) : this.t(messages.codeClear)}
                        </button>
                    </div>
                </div>

                {/* 自定义代码块：新建任意语言代码，文件打开时自动运行 */}
                <div className="sr-code-block">
                    <div className="sr-code-block-head">
                        <span className="sr-code-block-title">{this.t(messages.customCodeTitle)}</span>
                        <button className="sr-set-btn" onClick={this.addCustomCode}>
                            + {this.t(messages.customCodeAdd)}
                        </button>
                    </div>
                    <div className="sr-set-hint">{this.t(messages.customCodeHint)}</div>
                    {(configCustomCodes || []).map(block => (
                        <div className="sr-custom-code" key={block.id}>
                            <div className="sr-custom-code-head">
                                <input className="sr-custom-code-name"
                                    value={block.name || ''}
                                    placeholder={this.t(messages.customCodeNamePlaceholder)}
                                    onChange={e => this.updateCustomCode(block.id, 'name', e.target.value)} />
                                <select className="sr-custom-code-lang"
                                    value={block.language || 'javascript'}
                                    onChange={e => this.updateCustomCode(block.id, 'language', e.target.value)}>
                                    <option value="javascript">JavaScript</option>
                                    <option value="html">HTML</option>
                                    <option value="css">CSS</option>
                                    <option value="json">JSON</option>
                                    <option value="text">Text</option>
                                </select>
                            </div>
                            <textarea
                                className="sr-set-textarea sr-code-area sr-custom-code-area"
                                value={block.code || ''}
                                onChange={e => this.updateCustomCode(block.id, 'code', e.target.value)}
                                spellCheck={false}
                                placeholder="// code"
                            />
                            <div className="sr-code-block-actions">
                                <button className={'sr-set-btn' + (clearArmed === 'custom:' + block.id ? ' danger' : '')}
                                    onClick={() => this.clearCodeBox('custom', block.id)}>
                                    {clearArmed === 'custom:' + block.id ?
                                        this.t(messages.codeClearArmed) : this.t(messages.codeClear)}
                                </button>
                                <button className="sr-set-btn danger" onClick={() => this.removeCustomCode(block.id)}>
                                    {this.t(messages.customCodeRemove)}
                                </button>
                            </div>
                        </div>
                    ))}
                </div>

                {/* 预览：放在代码最下面，带标题 */}
                <div className="sr-code-block sr-code-preview-block">
                    <div className="sr-code-block-head">
                        <span className="sr-code-block-title">{this.t(messages.codePreviewTitle)}</span>
                    </div>
                    {this.renderCodePreview()}
                </div>

                {configCodeFlash === 'applied' && (
                    <div className="sr-set-hint success">{this.t(messages.codeApplied)}</div>
                )}
                {configCodeFlash === 'invalid' && (
                    <div className="sr-set-hint error">{this.t(messages.codeInvalid)}</div>
                )}
                {configCodeFlash === 'newExtInvalid' && (
                    <div className="sr-set-hint error">{this.t(messages.newExtInvalid)}</div>
                )}

                {/* 新增扩展名：内联输入，不再用浏览器 prompt */}
                <div className="sr-set-inline sr-new-ext">
                    <input value={newExtDraft} placeholder={this.t(messages.newExtPlaceholder)}
                        onChange={e => this.setNewExtDraft(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') this.addNewExtensionInline(); }} />
                    <button className="sr-set-btn" onClick={this.addNewExtensionInline}>
                        {this.t(messages.newExtAdd)}
                    </button>
                </div>

                {/* 操作按钮条：随内容滚动，置于配置内容最底部，不再 sticky 浮在半路穿模 */}
                <div className="sr-set-actions sr-code-apply-sticky">
                    <button className="sr-set-btn primary" onClick={this.applyConfigCode}>
                        {this.t(messages.codeApplyAll)}
                    </button>
                    <button className="sr-set-btn" onClick={this.reloadConfigCode}>
                        {this.t(messages.codeReload)}
                    </button>
                    <button className="sr-set-btn" onClick={this.exportPluginPackage}>
                        {this.t(messages.exportPluginPackage)}
                        {configCodeExt ? ` (.${configCodeExt})` : ''}
                    </button>
                    {configCodeFlash === 'applied' && (
                        <span className="sr-apply-flash success">{this.t(messages.codeApplied)}</span>
                    )}
                    {configCodeFlash === 'invalid' && (
                        <span className="sr-apply-flash error">{this.t(messages.codeInvalid)}</span>
                    )}
                    {configCodeFlash === 'pluginExportSuccess' && (
                        <span className="sr-apply-flash success">
                            {this.t(messages.pluginExportSuccess, {ext: this.state.pluginFlashExt || configCodeExt})}
                        </span>
                    )}
                    {configCodeFlash === 'pluginImportSuccess' && (
                        <span className="sr-apply-flash success">
                            {this.t(messages.pluginImportSuccess, {ext: this.state.pluginFlashExt || configCodeExt})}
                        </span>
                    )}
                    {configCodeFlash === 'pluginImportReplaced' && (
                        <span className="sr-apply-flash success">
                            {this.t(messages.pluginImportReplaced, {ext: this.state.pluginFlashExt || configCodeExt})}
                        </span>
                    )}
                    {configCodeFlash === 'pluginImportInvalid' && (
                        <span className="sr-apply-flash error">{this.t(messages.pluginImportInvalid)}</span>
                    )}
                </div>
            </div>
        );

        // ---- 插件：按扩展名 tab 管理代码参数 ----
        const pluginExt = pluginPageExt || ((srConfig.extensions || [])[0] && srConfig.extensions[0].ext);
        const pluginExtObj = srFindExtension(srConfig, pluginExt);
        const pluginPage = (
            <div className="sr-set-section sr-plugin-page-full">
                {/* 顶部扩展名页签已移除：扩展名切换统一由左栏「扩展/插件」分组承担，
                    让该扩展名的 H5 界面（api 参数面板）全屏占满右侧内容区。 */}
                {pluginExtObj ? (
                    <div className="sr-plugin-body sr-plugin-ui-solo">
                        {/* 该扩展名的独立界面：完全等于「文件 > 配置代码 > 插件界面」里配置的 H5 代码，
                            原样搬到这里、所见即所得，不掺杂按钮预览 / 参数卡片等其它内容。 */}
                        {pluginExtObj.uiHtml && pluginExtObj.uiHtml.trim() ? (
                            this.renderUiFrame(pluginExtObj.uiHtml, pluginExtObj.ext, 'plugin', 'sr-plugin-ui-frame')
                        ) : (
                            <div className="sr-plugin-empty">
                                <p>{this.t(messages.pluginsNoCode)}</p>
                                <button className="sr-set-btn primary" onClick={() => this.gotoAddFileForExt(pluginExtObj.ext)}>
                                    {this.t(messages.pluginsNoCodeGoto)}
                                </button>
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="sr-plugin-empty">
                        <p>{this.t(messages.pluginsNoCode)}</p>
                        <button className="sr-set-btn primary" onClick={this.addNewExtension}>
                            + {this.t(messages.addFileAddNew)}
                        </button>
                    </div>
                )}
            </div>
        );

        // ---- 第二十五轮：文件组 > 插件广场（内嵌部署好的页面）----
        const PLUGIN_PLAZA_URL = 'https://rw-c.pages.dev/plugin-plaza/';
        const pluginPlazaPage = (
            <div className="sr-set-section sr-plugin-plaza-page">
                <iframe
                    key="sr-plugin-plaza-frame"
                    src={PLUGIN_PLAZA_URL}
                    title={this.t(messages.settingsPagePluginPlaza)}
                    className="sr-plugin-plaza-frame"
                    frameBorder="0"
                    allow="clipboard-read; clipboard-write"
                />
            </div>
        );

        // ---- 根据 settingsGroup / settingsPage 选择正文 ----
        let pageContent;
        if (settingsGroup === 'general') {
            pageContent = settingsPage === 'appearance' ? appearancePage : editorPage;
        } else if (settingsGroup === 'files') {
            // 文件组：配置代码 / 插件广场（内嵌部署页）
            pageContent = settingsPage === 'pluginplaza' ? pluginPlazaPage : codeConfigPage;
        } else {
            pageContent = pluginPage;
        }

        // 搜索过滤（按 group 名称与页面标题）——仅做导航层过滤提示，配置本身仍全部可见。
        const groups = [
            {id: 'general', label: this.t(messages.settingsNavGeneral)},
            {id: 'files', label: this.t(messages.settingsNavFiles)},
            {id: 'plugins', label: this.t(messages.settingsNavPlugins)}
        ];
        const visibleGroups = settingsQuery.trim() ?
            groups.filter(g => g.label.toLowerCase().indexOf(settingsQuery.trim().toLowerCase()) !== -1) : groups;

        return (
            <Modal
                id="superRefactorSettingsModal"
                contentLabel={this.t(messages.settingsTitle)}
                visible={!!(this.props.embedded || this.props.visible) && this.state.settingsVisible}
                className={`super-refactor-modal ${isDarkTheme ? 'dark-theme' : ''}`}
                onRequestClose={this.closeSettings}
                showHeader
                width={900}
                height={Math.min(680, window.innerHeight - 100)}
            >
                <div className="sr-settings-shell" style={{'--sr-accent-runtime': primary}}>
                    <aside className="sr-settings-sidebar">
                        <div className="sr-search-container">
                            <input className="sr-settings-search" value={settingsQuery}
                                placeholder={this.t(messages.settingsSearchPlaceholder)}
                                onChange={e => this.setState({settingsQuery: e.target.value})} />
                            <span className="sr-search-button" aria-hidden="true" />
                        </div>
                        <nav className="sr-settings-nav">
                            {visibleGroups.map(group => (
                                    <div className="sr-nav-group" key={group.id}>
                                        <button className={'sr-nav-group-title' + (settingsGroup === group.id ? ' active' : '')}
                                            aria-expanded={group.id === 'plugins' || !this.state.collapsedNavGroups[group.id]}
                                            onClick={() => this.toggleNavGroup(group.id)}>
                                            <span className={'sr-nav-caret' + ((group.id === 'plugins' ? false : this.state.collapsedNavGroups[group.id]) ? ' collapsed' : '')}>
                                                <ChevronDown size={14} />
                                            </span>
                                            <span className="sr-nav-label">{group.label}</span>
                                        </button>
                                        {/* 第二十四轮：插件/扩展分组的扩展名 tab 始终渲染，
                                            不再受折叠状态影响——新建/导入的扩展名一定能看到。
                                            general/files 分组仍保留折叠能力。 */}
                                        {(!this.state.collapsedNavGroups[group.id] || group.id === 'plugins') && (
                                            <div className="sr-nav-children">
                                                {group.id === 'general' && (
                                                    <React.Fragment>
                                                        <button className={'sr-nav-child' + (settingsGroup === 'general' && settingsPage === 'editor' ? ' active' : '')}
                                                            onClick={() => this.setState({settingsGroup: 'general', settingsPage: 'editor'})}>
                                                            <span className="sr-nav-icon"><Settings size={18} /></span>
                                                            <span className="sr-nav-label">{this.t(messages.settingsPageEditor)}</span>
                                                        </button>
                                                        <button className={'sr-nav-child' + (settingsGroup === 'general' && settingsPage === 'appearance' ? ' active' : '')}
                                                            onClick={() => this.setState({settingsGroup: 'general', settingsPage: 'appearance'})}>
                                                            <span className="sr-nav-icon"><FileCode size={18} /></span>
                                                            <span className="sr-nav-label">{this.t(messages.settingsPageAppearance)}</span>
                                                        </button>
                                                    </React.Fragment>
                                                )}
                                                {group.id === 'files' && (
                                                    <React.Fragment>
                                                        <button className={'sr-nav-child' + (settingsGroup === 'files' && settingsPage === 'code' ? ' active' : '')}
                                                            onClick={() => this.setState({settingsGroup: 'files', settingsPage: 'code'}, () => this.reloadConfigCode())}>
                                                            <span className="sr-nav-icon"><FileCode size={18} /></span>
                                                            <span className="sr-nav-label">{this.t(messages.settingsPageCode)}</span>
                                                        </button>
                                                        {/* 第二十五轮：文件组 > 插件广场（内嵌 rw-c.pages.dev 部署页） */}
                                                        <button className={'sr-nav-child' + (settingsGroup === 'files' && settingsPage === 'pluginplaza' ? ' active' : '')}
                                                            onClick={() => this.setState({settingsGroup: 'files', settingsPage: 'pluginplaza'})}>
                                                            <span className="sr-nav-icon"><BookOpen size={18} /></span>
                                                            <span className="sr-nav-label">{this.t(messages.settingsPagePluginPlaza)}</span>
                                                        </button>
                                                    </React.Fragment>
                                                )}
                                                {group.id === 'plugins' && (srConfig.extensions || []).map(ext => (
                                                    <button key={ext.ext}
                                                        className={'sr-nav-child' + (settingsGroup === 'plugins' && pluginPageExt === ext.ext ? ' active' : '')}
                                                        onClick={() => this.setPluginPageExt(ext.ext)}>
                                                        <span className="sr-nav-icon"><Terminal size={18} /></span>
                                                        <span className="sr-nav-label">.{ext.ext}</span>
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                ))}
                        </nav>
                    </aside>
                    <div className="sr-settings-content">
                        <div className={'sr-settings-content-scroll' + ((settingsGroup === 'plugins' || settingsPage === 'pluginplaza') ? ' sr-content-plugin-full' : '')}>{pageContent}</div>
                        <div className="sr-settings-content-footer">
                            <button
                                className={'sr-footer-btn' + (resetArmed ? ' danger' : '')}
                                onClick={this.resetAllConfig}>
                                {resetArmed ? this.t(messages.resetArmed) : this.t(messages.settingsResetAll)}
                            </button>
                            <button className="sr-footer-btn primary" onClick={this.closeSettings}>
                                {this.t(messages.done)}
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>
        );
    }

    // 图标更换自由窗口：上传文件 / 使用 URL 两种方式替换某扩展名的图标。
    renderIconUploadWindow () {
        const {theme} = this.props;
        const isDarkTheme = theme && typeof theme.isDark === 'function' ? theme.isDark() : false;
        const {iconUploadExt, iconUploadTab, iconUploadUrl, iconUploadPreview} = this.state;
        const primary = this.getThemePrimaryColor();
        return (
            <Modal
                id="superRefactorIconUploadModal"
                contentLabel={this.t(messages.iconUploadTitle, {ext: '.' + iconUploadExt})}
                visible={!!this.state.iconUploadVisible}
                className={`super-refactor-modal ${isDarkTheme ? 'dark-theme' : ''}`}
                onRequestClose={this.closeIconUploadWindow}
                showHeader
                width={460}
                height={Math.min(460, window.innerHeight - 120)}
            >
                <div className="sr-set-section" style={{padding: '16px 20px', height: 'calc(100% - 40px)', overflow: 'auto'}}>
                    <div className="sr-set-section-title">{this.t(messages.iconUploadTitle, {ext: '.' + iconUploadExt})}</div>
                    <div className="sr-seg" style={{marginBottom: 12}}>
                        <button className={'sr-seg-btn' + (iconUploadTab === 'file' ? ' active' : '')}
                            style={iconUploadTab === 'file' ? {borderBottomColor: primary} : {}}
                            onClick={() => this.setState({iconUploadTab: 'file'})}>
                            {this.t(messages.iconUploadTabFile)}
                        </button>
                        <button className={'sr-seg-btn' + (iconUploadTab === 'url' ? ' active' : '')}
                            style={iconUploadTab === 'url' ? {borderBottomColor: primary} : {}}
                            onClick={() => this.setState({iconUploadTab: 'url'})}>
                            {this.t(messages.iconUploadTabUrl)}
                        </button>
                    </div>
                    <div className="sr-icon-upload-preview">
                        {iconUploadPreview && iconUploadPreview.kind === 'url' ? (
                            <img src={iconUploadPreview.value} alt="" />
                        ) : (iconUploadPreview && iconUploadPreview.kind === 'emoji') ? (
                            <span style={{fontSize: 32}}>{iconUploadPreview.value}</span>
                        ) : (
                            this.getFileIcon(iconUploadExt, `file.${iconUploadExt}`)
                        )}
                    </div>
                    {iconUploadTab === 'file' ? (
                        <div className="sr-icon-upload-body">
                            <div className="sr-set-hint">{this.t(messages.iconUploadFileHint)}</div>
                            <input
                                type="file"
                                accept="image/png,image/svg+xml,image/gif,image/jpeg,image/webp"
                                onChange={e => this.handleIconFileUpload(iconUploadExt, e.target.files && e.target.files[0])}
                            />
                        </div>
                    ) : (
                        <div className="sr-icon-upload-body">
                            <div className="sr-set-hint">{this.t(messages.iconUploadUrlHint)}</div>
                            <input className="sr-icon-url-input" value={iconUploadUrl}
                                placeholder={this.t(messages.iconUrlPlaceholder)}
                                onChange={e => {
                                    this.setState({iconUploadUrl: e.target.value});
                                    if (e.target.value) this.setState({iconUploadPreview: {kind: 'url', value: e.target.value}});
                                }} />
                        </div>
                    )}
                    <div className="sr-set-actions" style={{marginTop: 16, justifyContent: 'flex-end'}}>
                        <button className="sr-set-btn" onClick={this.closeIconUploadWindow}>
                            {this.t(messages.pluginParamWindowCancel)}
                        </button>
                        <button className="sr-set-btn primary" onClick={this.confirmIconUpload}
                            disabled={!iconUploadPreview && !iconUploadUrl}>
                            {this.t(messages.iconUploadConfirm)}
                        </button>
                    </div>
                </div>
            </Modal>
        );
    }

    // 插件参数自由窗口：为某个插件按钮的传参项填写值，保存后写入 srConfig.pluginParams。
    renderPluginParamWindow () {
        const {theme} = this.props;
        const isDarkTheme = theme && typeof theme.isDark === 'function' ? theme.isDark() : false;
        const win = this.state.pluginParamWindow;
        if (!win) return null;
        return (
            <Modal
                id="superRefactorPluginParamModal"
                contentLabel={this.t(messages.pluginParamWindowTitle, {name: win.item.label || win.item.id})}
                visible={!!win}
                className={`super-refactor-modal ${isDarkTheme ? 'dark-theme' : ''}`}
                onRequestClose={this.closePluginParamWindow}
                showHeader
                width={480}
                height={Math.min(520, window.innerHeight - 120)}
            >
                <div className="sr-set-section" style={{padding: '16px 20px', height: 'calc(100% - 40px)', overflow: 'auto'}}>
                    <div className="sr-set-section-title">
                        {this.t(messages.pluginParamWindowTitle, {name: win.item.label || win.item.id})}
                    </div>
                    {(win.item.params || []).length === 0 ? (
                        <div className="sr-set-hint">{this.t(messages.pluginsParamEmpty)}</div>
                    ) : (
                        (win.item.params || []).map(param => (
                            <label className="sr-field" key={param.key}>
                                <span>{param.label || param.key}</span>
                                {param.type === 'checkbox' ? (
                                    <input type="checkbox" checked={!!win.draft[param.key]}
                                        onChange={e => this.setPluginParamDraftValue(param.key, e.target.checked)} />
                                ) : (
                                    <input value={win.draft[param.key] === undefined ? '' : win.draft[param.key]}
                                        onChange={e => this.setPluginParamDraftValue(param.key, e.target.value)} />
                                )}
                            </label>
                        ))
                    )}
                    <div className="sr-set-actions" style={{marginTop: 16, justifyContent: 'flex-end'}}>
                        <button className="sr-set-btn" onClick={this.closePluginParamWindow}>
                            {this.t(messages.pluginParamWindowCancel)}
                        </button>
                        <button className="sr-set-btn primary" onClick={this.savePluginParamWindow}>
                            {this.t(messages.pluginParamWindowSave)}
                        </button>
                    </div>
                </div>
            </Modal>
        );
    }

    // 纯文本编辑区：沿用超级重构当前选用的编辑器（Monaco / 内置）
    renderTextEditorPane (colors, keyPrefix) {
        const {content, wordWrap} = this.state;
        if (this.state.useMonacoEditor) {
            return (
                <iframe
                    key={`${keyPrefix}-${this.state.monacoIframeKey}`}
                    ref={this.monacoIframeRef}
                    src="/monaco-editor-iframe.html"
                    style={{
                        flex: 1,
                        minHeight: 0,
                        width: '100%',
                        border: 'none',
                        background: colors.editorBg,
                        pointerEvents: 'auto'
                    }}
                    frameBorder="0"
                />
            );
        }
        return (
            <textarea
                value={content}
                onChange={this.handleFileChange}
                onKeyDown={this.handleEditorKeyDown}
                spellCheck="false"
                style={{
                    flex: 1,
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '15px',
                    fontFamily: "Consolas, 'Courier New', monospace",
                    fontSize: '13px',
                    lineHeight: '1.5',
                    resize: 'none',
                    outline: 'none',
                    border: 'none',
                    background: colors.editorBg,
                    color: colors.text,
                    whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                    wordWrap: wordWrap ? 'break-word' : 'normal',
                    overflow: 'auto'
                }}
            />
        );
    }

    // .rfd 的预览区：直接渲染 SVG，点击热点可以连线
    renderRfdPreview (colors, isDarkTheme) {
        const {content, rfdDisplay, rfdPending} = this.state;
        const showHotspot = rfdDisplay === 'both' || rfdDisplay === 'hotspot';
        const showId = rfdDisplay === 'both' || rfdDisplay === 'id';
        let rendered = {svg: '', width: 0, height: 0};
        try {
            rendered = renderRfdSvg(content, {
                dark: isDarkTheme,
                showHotspot,
                showId,
                pending: rfdPending
            });
        } catch (e) {
            rendered = {svg: '', width: 0, height: 0};
        }

        const toolbarButtonStyle = {
            padding: '4px 8px',
            background: colors.buttonBg,
            color: colors.text,
            border: `1px solid ${colors.border}`,
            borderRadius: '3px',
            cursor: 'pointer',
            fontSize: '10px',
            whiteSpace: 'nowrap'
        };

        return (
            <div style={{
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                minWidth: 0
            }}>
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    flexWrap: 'wrap',
                    padding: '6px 10px',
                    borderBottom: `1px solid ${colors.border}`,
                    background: colors.headerBg,
                    flexShrink: 0
                }}>
                    <select
                        value={rfdDisplay}
                        onChange={this.handleRfdDisplayChange}
                        title={this.t(messages.rfdDisplayTitle)}
                        style={{
                            padding: '4px 6px',
                            background: colors.inputBg,
                            color: colors.text,
                            border: `1px solid ${colors.inputBorder}`,
                            borderRadius: '3px',
                            cursor: 'pointer',
                            fontSize: '10px'
                        }}
                    >
                        <option value="both">{this.t(messages.rfdDisplayBoth)}</option>
                        <option value="id">{this.t(messages.rfdDisplayId)}</option>
                        <option value="hotspot">{this.t(messages.rfdDisplayHotspot)}</option>
                        <option value="none">{this.t(messages.rfdDisplayNone)}</option>
                    </select>
                    <button onClick={this.handleRfdAddFlow} style={toolbarButtonStyle}>
                        {this.t(messages.rfdAddFlow)}
                    </button>
                    <button onClick={this.handleRfdClearConnections} style={toolbarButtonStyle}>
                        {this.t(messages.rfdClearConnections)}
                    </button>
                    <button onClick={this.handleRfdDownloadSvg} style={toolbarButtonStyle}>
                        {this.t(messages.rfdDownloadSvg)}
                    </button>
                    {rfdPending && (
                        <span style={{fontSize: '11px', color: colors.textSecondary}}>
                            {this.t(messages.rfdPendingHint)}
                        </span>
                    )}
                </div>
                <div style={{
                    flex: 1,
                    minHeight: 0,
                    overflow: 'auto',
                    padding: '20px',
                    background: isDarkTheme ? '#1b1b1b' : '#fafbfc'
                }}>
                    {rendered.svg ? (
                        <div
                            onClick={this.handleRfdPreviewClick}
                            style={{display: 'inline-block'}}
                            dangerouslySetInnerHTML={{__html: rendered.svg}}
                        />
                    ) : (
                        <div style={{color: colors.textSecondary, fontSize: '13px'}}>
                            {this.t(messages.rfdPreviewError)}
                        </div>
                    )}
                </div>
            </div>
        );
    }

    // .rfd 的语法描述，编辑和预览模式下都保留
    renderRfdLegend (colors) {
        const {rfdLegendOpen} = this.state;
        return (
            <div style={{
                flexShrink: 0,
                borderTop: `1px solid ${colors.border}`,
                background: colors.background
            }}>
                <button
                    onClick={this.toggleRfdLegend}
                    style={{
                        display: 'block',
                        width: '100%',
                        padding: '6px 14px',
                        background: 'transparent',
                        color: colors.textSecondary,
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: '11px',
                        textAlign: 'left'
                    }}
                >
                    {this.t(messages.rfdLegend)} {rfdLegendOpen ? '▾' : '▸'}
                </button>
                {rfdLegendOpen && (
                    <div style={{
                        padding: '0 14px 10px',
                        maxHeight: '30vh',
                        overflow: 'auto',
                        fontSize: '12px',
                        lineHeight: 1.9,
                        color: colors.textSecondary
                    }}>
                        {RFD_LEGEND_ITEMS.map((item, index) => (
                            <div key={item.code} style={{display: 'flex', gap: '10px'}}>
                                <code style={{
                                    flexShrink: 0,
                                    minWidth: '90px',
                                    fontFamily: 'monospace',
                                    color: colors.text
                                }}>
                                    {item.code}
                                </code>
                                <span>{this.t(messages[RFD_LEGEND_MESSAGE_KEYS[index]])}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        );
    }

    renderRfdEditor (colors, isDarkTheme) {
        const {rfdMode} = this.state;
        const codePane = (
            <div style={{
                flex: 1,
                minWidth: 0,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column'
            }}>
                {this.renderTextEditorPane(colors, 'monaco-rfd')}
            </div>
        );

        let body;
        if (rfdMode === 'edit') {
            body = codePane;
        } else if (rfdMode === 'preview') {
            body = this.renderRfdPreview(colors, isDarkTheme);
        } else {
            body = (
                <div style={{flex: 1, minHeight: 0, display: 'flex'}}>
                    {codePane}
                    <div style={{width: '1px', background: colors.border, flexShrink: 0}} />
                    <div style={{
                        flex: 1,
                        minWidth: 0,
                        minHeight: 0,
                        display: 'flex',
                        flexDirection: 'column'
                    }}>
                        {this.renderRfdPreview(colors, isDarkTheme)}
                    </div>
                </div>
            );
        }

        return (
            <div style={{
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                border: `1px solid ${colors.border}`,
                borderRadius: '0 0 4px 4px',
                overflow: 'hidden',
                background: colors.editorBg
            }}>
                {body}
                {this.renderRfdLegend(colors)}
            </div>
        );
    }

    // Markdown 预览：复用项目里已有的 react-markdown + remark-gfm
    renderMarkdownPreview (colors, isDarkTheme) {
        const {content} = this.state;
        const mdUi = srGetUiState({uiState: this.state.srUiState}, this.currentExtNameOfEditor());
        const mdFontScale = Number(mdUi.mdFontScale) || 100;
        const codeBg = 'var(--sr-raised)';
        const borderColor = 'var(--sr-border)';
        const components = {
            h1: ({children}) => (
                <h1 style={{
                    fontSize: '1.8em',
                    borderBottom: `2px solid ${borderColor}`,
                    paddingBottom: '8px',
                    margin: '0.6em 0'
                }}>{children}</h1>
            ),
            h2: ({children}) => (
                <h2 style={{
                    fontSize: '1.5em',
                    borderBottom: `1px solid ${borderColor}`,
                    paddingBottom: '6px',
                    margin: '0.6em 0'
                }}>{children}</h2>
            ),
            h3: ({children}) => <h3 style={{fontSize: '1.25em', margin: '0.6em 0'}}>{children}</h3>,
            p: ({children}) => <p style={{margin: '0.8em 0', lineHeight: 1.7}}>{children}</p>,
            code: ({inline, children}) => inline ? (
                <code style={{
                    background: codeBg,
                    padding: '2px 6px',
                    borderRadius: '4px',
                    fontFamily: 'monospace',
                    fontSize: '0.92em'
                }}>{children}</code>
            ) : (
                <code style={{fontFamily: 'monospace'}}>{children}</code>
            ),
            pre: ({children}) => (
                <pre style={{
                    background: codeBg,
                    padding: '12px',
                    borderRadius: '6px',
                    overflow: 'auto'
                }}>{children}</pre>
            ),
            ul: ({children}) => <ul style={{margin: '0.8em 0', paddingLeft: '24px'}}>{children}</ul>,
            ol: ({children}) => <ol style={{margin: '0.8em 0', paddingLeft: '24px'}}>{children}</ol>,
            li: ({children}) => <li style={{margin: '4px 0'}}>{children}</li>,
            blockquote: ({children}) => (
                <blockquote style={{
                    borderLeft: '4px solid #4c97ff',
                    margin: '0.8em 0',
                    padding: '8px 16px',
                    background: isDarkTheme ? '#233044' : '#f5f9ff',
                    color: colors.textSecondary
                }}>{children}</blockquote>
            ),
            a: ({href, children}) => (
                <a href={href} style={{color: 'var(--sr-accent)'}} target="_blank" rel="noopener noreferrer">{children}</a>
            ),
            table: ({children}) => (
                <table style={{borderCollapse: 'collapse', margin: '0.8em 0'}}>{children}</table>
            ),
            th: ({children}) => (
                <th style={{
                    border: `1px solid ${borderColor}`,
                    padding: '6px 10px',
                    background: codeBg
                }}>{children}</th>
            ),
            td: ({children}) => (
                <td style={{border: `1px solid ${borderColor}`, padding: '6px 10px'}}>{children}</td>
            ),
            hr: () => <hr style={{border: 'none', borderTop: `1px solid ${borderColor}`, margin: '1em 0'}} />
        };

        return (
            <div style={{
                flex: 1,
                minHeight: 0,
                overflow: 'auto',
                padding: '20px 24px',
                border: `1px solid ${colors.border}`,
                borderRadius: '0 0 4px 4px',
                background: colors.background,
                color: colors.text,
                fontSize: Math.round(13 * mdFontScale / 100) + 'px',
                lineHeight: 1.7
            }}>
                {content ? (
                    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
                        {content}
                    </ReactMarkdown>
                ) : (
                    <div style={{color: colors.textSecondary}}>{this.t(messages.mdEmpty)}</div>
                )}
            </div>
        );
    }

    // ==================== FRACTCH 代码模式（从 MistWarp code 模式移植）====================

    // 懒加载桥接层，避免在未使用 FRACTCH 时增加首屏开销
    async getFractchBridge () {
        if (!this._fractchBridge) {
            this._fractchBridge = await import('../lib/super-refactor-fractch.js');
        }
        return this._fractchBridge;
    }

    // 读取当前作品 project.json + 素材，供 FRACTCH 打包使用
    async getProjectForFractch (preferVM = false) {
        const bridge = await this.getFractchBridge();
        let projectJson = null;
        let assets = new Map();

        // 应用代码时必须用 VM 的权威 project.json（造型/声音等原始数据都在这里），
        // 不读超级重构里可能改过的 project.json 文本，确保造型不被编辑态污染。
        if (!preferVM) {
            const projectFile = this.state.files.find(f => (f.originalName || f.name) === 'project.json');
            if (projectFile && projectFile.content) {
                try {
                    projectJson = JSON.parse(this.compressJSON(projectFile.content));
                } catch (e) {
                    projectJson = null;
                }
            }
        }

        // 素材从 VM 当前 sb3 读取
        if (this.props.vm && typeof this.props.vm.saveProjectSb3 === 'function') {
            try {
                const buffer = await this.props.vm.saveProjectSb3('arraybuffer');
                const parsed = await bridge.readSb3(buffer);
                if (!projectJson) projectJson = parsed.projectJson;
                assets = parsed.assets;
            } catch (e) {
                // 读取失败时仍用 project.json 降级
            }
        }
        if (!projectJson) throw new Error('无法读取当前作品数据');
        return {projectJson, assets};
    }

    // 用 fractch 真正的编译级检查验证源码（能发现不合规参数 / 未定义块 / 菜单误用等，
    // 避免“检查通过但应用时积木没应用上”）
    async checkSourceDeep () {
        const bridge = await this.getFractchBridge();
        // 从当前文件名推断目标名，让检查贴合真实目标
        let targetName = null;
        const currentFileObj = this.state.files[this.state.currentFile];
        if (currentFileObj) {
            const base = String(currentFileObj.name).split('/').pop().replace(/\.fractch$/i, '');
            if (base) targetName = base;
        }
        // 尽量用 VM 当前作品的目标结构，让变量/列表/角色引用检查更准确
        let projectJson = null;
        try {
            if (this.props.vm && typeof this.props.vm.saveProjectSb3 === 'function') {
                const buffer = await this.props.vm.saveProjectSb3('arraybuffer');
                const parsed = await bridge.readSb3(buffer);
                projectJson = parsed.projectJson;
            }
        } catch (e) { /* 读取失败时降级为单目标检查 */ }
        return bridge.checkSourceDeep({source: this.state.content, projectJson, targetName});
    }

    // 检查源码，把 Problems 填进面板
    async fractchCheck () {
        const problems = await this.checkSourceDeep();
        this.setState({
            fractchProblems: problems,
            fractchPanelOpen: true,
            fractchPanelTab: 'problems',
            message: problems.length ?
                this.t(messages.fractchProblemCount, {count: problems.length}) :
                this.t(messages.fractchCheckOk)
        });
        setTimeout(() => this.setState({message: ''}), 3000);
    }

    // 把 FRACTCH 源码打包成 sb3 并载入 VM —— 超级重构与作品的连通核心
    // 点击“应用”/“运行”：先弹出目标选择弹窗，让用户决定代码应用到哪些角色/背景
    fractchApply ({run = false} = {}) {
        // 从当前作品读取目标列表（角色可多个，背景 Stage 唯一）
        let stage = null;
        const sprites = [];
        try {
            const projectFile = this.state.files.find(f => (f.originalName || f.name) === 'project.json');
            let projectJson = null;
            if (projectFile && projectFile.content) {
                projectJson = JSON.parse(this.compressJSON(projectFile.content));
            }
            if (!projectJson && this.props.vm && this.props.vm.runtime && Array.isArray(this.props.vm.runtime.targets)) {
                projectJson = {targets: this.props.vm.runtime.targets.map(t => ({
                    name: t.getName ? t.getName() : t.name,
                    isStage: !!t.isStage
                }))};
            }
            for (const t of (projectJson && projectJson.targets) || []) {
                if (t.isStage) stage = (t.name || 'Stage');
                else if (t.name) sprites.push(t.name);
            }
        } catch (e) {
            // 读取失败时仍允许手动从 VM 兜底
        }
        if (!stage && this.props.vm && this.props.vm.runtime && Array.isArray(this.props.vm.runtime.targets)) {
            for (const t of this.props.vm.runtime.targets) {
                const name = t.getName ? t.getName() : t.name;
                if (t.isStage && !stage) stage = name || 'Stage';
                else if (!t.isStage && name && sprites.indexOf(name) === -1) sprites.push(name);
            }
        }

        // 默认选中当前 .fractch 文件名对应的目标；找不到则默认全选角色 + 背景
        const currentFileObj = this.state.files[this.state.currentFile];
        let defaultSprites = sprites.slice();
        let defaultStage = true;
        if (currentFileObj) {
            const base = String(currentFileObj.name).split('/').pop().replace(/\.fractch$/i, '');
            if (base && sprites.indexOf(base) !== -1) defaultSprites = [base];
            else if (base && stage && base === stage) { defaultSprites = []; defaultStage = true; }
        }
        if (!defaultSprites.length && !defaultStage) defaultSprites = sprites.slice();

        this.setState({
            fractchApplyTargetVisible: true,
            fractchApplyMode: 'current',
            fractchApplyStage: defaultStage,
            fractchApplySprites: defaultSprites,
            fractchApplyRunAfter: !!run,
            fractchApplyTargets: {stage, sprites}
        });
    }

    // 切换应用模式：选「选择应用」时自动取消「应用到当前所选角色」
    setFractchApplyMode (mode) {
        this.setState({fractchApplyMode: mode});
    }

    selectAllFractchApplyTargets () {
        const targets = this.state.fractchApplyTargets || {stage: null, sprites: []};
        this.setState({
            fractchApplyStage: true,
            fractchApplySprites: (targets.sprites || []).slice()
        });
    }

    selectNoneFractchApplyTargets () {
        this.setState({fractchApplyStage: false, fractchApplySprites: []});
    }

    toggleFractchApplyTarget (name, kind) {
        if (kind === 'stage') {
            this.setState(prev => ({fractchApplyStage: !prev.fractchApplyStage}));
        } else {
            this.setState(prev => ({
                fractchApplySprites: prev.fractchApplySprites.indexOf(name) !== -1
                    ? prev.fractchApplySprites.filter(n => n !== name)
                    : [...prev.fractchApplySprites, name]
            }));
        }
    }

    closeFractchApplyDialog () {
        this.setState({fractchApplyTargetVisible: false});
    }

    // 真正执行应用：只替换所选目标的 blocks，保留造型/声音等全部原始数据
    async doFractchApply () {
        const {fractchApplyMode, fractchApplyStage, fractchApplySprites, fractchApplyRunAfter} = this.state;
        const targetNames = [];

        if (fractchApplyMode === 'current') {
            // 应用到当前编辑文件对应的目标（角色或背景）
            const currentFileObj = this.state.files[this.state.currentFile];
            let currentName = null;
            if (currentFileObj) {
                const base = String(currentFileObj.name).split('/').pop().replace(/\.fractch$/i, '');
                const targets = this.state.fractchApplyTargets || {stage: null, sprites: []};
                if (base && (targets.sprites || []).indexOf(base) !== -1) currentName = base;
                else if (base && targets.stage && base === targets.stage) currentName = targets.stage;
            }
            if (currentName) targetNames.push(currentName);
            else {
                // 找不到对应目标时，退回到当前勾选的目标
                if (fractchApplyStage && this.state.fractchApplyTargets && this.state.fractchApplyTargets.stage) {
                    targetNames.push(this.state.fractchApplyTargets.stage);
                }
                for (const n of fractchApplySprites) targetNames.push(n);
            }
        } else {
            // 选择应用：使用勾选的背景 + 角色
            if (fractchApplyStage && this.state.fractchApplyTargets && this.state.fractchApplyTargets.stage) {
                targetNames.push(this.state.fractchApplyTargets.stage);
            }
            for (const n of fractchApplySprites) targetNames.push(n);
        }
        if (!targetNames.length) {
            this.setState({message: this.t(messages.fractchApplyNoTarget)});
            setTimeout(() => this.setState({message: ''}), 3000);
            return;
        }

        const bridge = await this.getFractchBridge();
        try {
            // 应用前先做编译级检查：有问题就阻止应用，避免“刷新了项目但积木没应用上”
            const problems = await this.checkSourceDeep();
            const errors = (problems || []).filter(p => p.severity === 'error');
            if (errors.length) {
                this.setState({
                    fractchProblems: problems,
                    fractchApplyTargetVisible: false,
                    fractchPanelOpen: true,
                    fractchPanelTab: 'problems',
                    message: this.t(messages.fractchApplyCheckFail, {count: errors.length})
                });
                setTimeout(() => this.setState({message: ''}), 5000);
                return;
            }

            const {projectJson, assets} = await this.getProjectForFractch(true);
            const bytes = await bridge.applyCodeToTargets({
                projectJson,
                assets,
                source: this.state.content,
                targetNames
            });
            const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            if (this.props.vm) {
                await this.props.vm.loadProject(buffer);
                this.refreshStage();
            }
            this.setState({
                fractchApplied: true,
                fractchApplyTargetVisible: false,
                fractchPanelOpen: true,
                fractchPanelTab: 'output',
                fractchOutput: [{
                    id: `apply-${Date.now()}`,
                    text: this.t(messages.fractchApplySuccess),
                    severity: 'info',
                    time: Date.now()
                }],
                message: this.t(messages.fractchApplySuccess)
            });

            if (fractchApplyRunAfter && this.props.vm) {
                try {
                    if (typeof this.props.vm.greenFlag === 'function') await this.props.vm.greenFlag();
                    this.setState({message: this.t(messages.fractchRunning)});
                } catch (e) { /* 绿旗失败不影响应用成功 */ }
            }
            setTimeout(() => this.setState({message: ''}), 3000);
        } catch (e) {
            const problem = {severity: 'error', line: 1, column: 1, message: e.message};
            this.setState({
                fractchProblems: [problem],
                fractchApplyTargetVisible: false,
                fractchPanelOpen: true,
                fractchPanelTab: 'problems',
                message: this.t(messages.fractchApplyFail, {reason: e.message})
            });
            setTimeout(() => this.setState({message: ''}), 5000);
        }
    }

    // 运行：先应用（弹窗选目标）再点绿旗
    fractchRun () {
        this.fractchApply({run: true});
    }

    setFractchPanelTab (tab) {
        this.setState({fractchPanelTab: tab, fractchPanelOpen: true});
    }

    toggleFractchPanel () {
        this.setState({fractchPanelOpen: !this.state.fractchPanelOpen});
    }

    clearFractchOutput () {
        this.setState({fractchOutput: []});
    }

    // 读取当前主题的“主色”（强调色 accent）。
    // 注意：不能读 --ui-primary —— 暗色主题下它是 #111111（近黑背景色），
    // 把它当文字/选中色用就会出现“暗色模式下文字是黑色”的问题。
    // 真正的主色是 accent：优先从当前 Theme 实例的 guiColors.looks-secondary / motion-primary 取，
    // 其次从 <html> 上的 --looks-secondary / --motion-primary 取；最后才用中性兜底色，不写死浅蓝。
    // 用于文件扩展名、radio / checkbox 选中态、按钮强调色。
    getThemePrimaryColor () {
        try {
            const theme = this.props.theme;
            if (theme && typeof theme.getGuiColors === 'function') {
                const g = theme.getGuiColors();
                if (g) {
                    const accent = g['looks-secondary'] || g['motion-primary'] || g['extensions-primary'];
                    if (accent && String(accent).trim()) return String(accent).trim();
                }
            }
            const root = document.documentElement;
            const cs = window.getComputedStyle ? window.getComputedStyle(root) : null;
            const names = ['--looks-secondary', '--motion-primary', '--editorTheme3-motion-primary',
                '--extensions-primary', '--link-color'];
            for (const name of names) {
                let value = '';
                if (cs && cs.getPropertyValue) value = cs.getPropertyValue(name);
                if (!value && root && root.style && root.style.getPropertyValue) value = root.style.getPropertyValue(name);
                if (value && value.trim() && !value.trim().startsWith('var(')) return value.trim();
            }
        } catch (e) { /* 读取失败时用兜底色 */ }
        // 兜底同样优先取主题 CSS 变量，避免任何固定浅蓝色写死在代码里。
        try {
            const cs = window.getComputedStyle ? window.getComputedStyle(document.documentElement) : null;
            if (cs && cs.getPropertyValue) {
                const v = cs.getPropertyValue('--looks-secondary');
                if (v && v.trim() && !v.trim().startsWith('var(')) return v.trim();
            }
        } catch (e) { /* ignore */ }
        // 主题变量完全不可用时的最终中性兜底（不是浅蓝）
        return 'currentColor';
    }

    // 新建文件自由窗口：把原来的内联弹窗改为编辑器统一的自由窗口引擎
    renderCreateMenuWindow () {
        const {theme} = this.props;
        const isDarkTheme = theme && typeof theme.isDark === 'function' ? theme.isDark() : false;
        const primary = this.getThemePrimaryColor();
        const colors = {
            background: 'var(--sr-surface)',
            text: 'var(--sr-text)',
            textSecondary: 'var(--sr-muted)',
            border: 'var(--sr-border)',
            headerBg: 'var(--sr-raised)',
            inputBg: 'var(--sr-input)',
            inputBorder: 'var(--sr-border)',
            buttonBg: 'var(--sr-raised)',
            primary: 'var(--sr-accent)'
        };
        return (
            <Modal
                id="superRefactorCreateModal"
                contentLabel={this.t(messages.createMenuTitle)}
                visible={!!(this.props.embedded || this.props.visible) && this.state.createMenuVisible}
                className={`super-refactor-modal ${isDarkTheme ? 'dark-theme' : ''}`}
                onRequestClose={this.closeCreateMenu}
                showHeader
                width={560}
                height={Math.min(560, window.innerHeight - 100)}
            >
                <div style={{
                    height: 'calc(100% - 40px)', overflow: 'auto',
                    padding: '16px 20px', boxSizing: 'border-box',
                    background: colors.background, color: colors.text
                }}>
                    <div style={{fontSize: '12px', color: colors.textSecondary, marginBottom: '14px'}}>
                        {this.t(messages.createMenuTargetDir, {
                            dir: this.getCurrentDirectory() || this.t(messages.rootDirectory)
                        })}
                    </div>
                    <input
                        ref={this.importFileInputRef}
                        type="file"
                        multiple
                        style={{display: 'none'}}
                        onChange={this.handleImportFiles}
                    />
                    <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px'}}>
                        {CREATE_ACTIONS.map(item => (
                            <button
                                key={item.id}
                                onClick={() => this.handleCreateAction(item.id)}
                                style={{
                                    display: 'flex', flexDirection: 'column', gap: '6px',
                                    padding: '12px', textAlign: 'left',
                                    background: colors.buttonBg, color: colors.text,
                                    border: `1px solid ${colors.border}`, borderRadius: '6px', cursor: 'pointer'
                                }}
                            >
                                <span style={{display: 'flex', alignItems: 'baseline', gap: '6px'}}>
                                    <span style={{fontSize: '14px', fontWeight: 'bold'}}>{this.t(item.label)}</span>
                                    <span style={{fontSize: '11px', color: primary}}>{this.t(item.tag)}</span>
                                </span>
                                <span style={{fontSize: '11px', color: colors.textSecondary, lineHeight: 1.5}}>
                                    {this.t(item.desc)}
                                </span>
                            </button>
                        ))}
                        {(this.state.srConfig.extensions || []).filter(item => item.enabled !== false).map(item => (
                            <button
                                key={item.ext}
                                onClick={() => this.handleCreateFileOfType(item.ext)}
                                style={{
                                    display: 'flex', flexDirection: 'column', gap: '6px',
                                    padding: '12px', textAlign: 'left',
                                    background: colors.headerBg, color: colors.text,
                                    border: `1px solid ${colors.border}`, borderRadius: '6px', cursor: 'pointer'
                                }}
                            >
                                <span style={{display: 'flex', alignItems: 'baseline', gap: '6px'}}>
                                    <span style={{fontSize: '14px', fontWeight: 'bold'}}>
                                        {item.labelId ? this.t({id: item.labelId, defaultMessage: item.label}) : item.label}
                                    </span>
                                    <span style={{fontSize: '11px', color: primary}}>.{item.ext}</span>
                                </span>
                                <span style={{fontSize: '11px', color: colors.textSecondary, lineHeight: 1.5}}>
                                    {item.descId ? this.t({id: item.descId, defaultMessage: item.desc}) : item.desc}
                                </span>
                            </button>
                        ))}
                    </div>
                </div>
            </Modal>
        );
    }

    // 应用目标选择自由窗口：两个单选框 —— 「应用到当前所选角色」/「选择应用」。
    // 选「选择应用」后，第一个单选自动取消，下方出现背景+角色的多选框选择区，
    // 右上角有「全选 / 全不选」。选中态使用当前主题主色。
    renderFractchApplyTargetWindow () {
        const {theme} = this.props;
        const isDarkTheme = theme && typeof theme.isDark === 'function' ? theme.isDark() : false;
        const colors = {
            background: 'var(--sr-surface)',
            text: 'var(--sr-text)',
            textSecondary: 'var(--sr-muted)',
            border: 'var(--sr-border)',
            headerBg: 'var(--sr-raised)',
            inputBg: 'var(--sr-input)',
            inputBorder: 'var(--sr-border)',
            buttonBg: 'var(--sr-raised)',
            primary: 'var(--sr-accent)'
        };
        const primary = this.getThemePrimaryColor();
        const {fractchApplyMode, fractchApplyTargets, fractchApplyStage, fractchApplySprites} = this.state;
        const stage = fractchApplyTargets && fractchApplyTargets.stage;
        const sprites = (fractchApplyTargets && fractchApplyTargets.sprites) || [];
        const isChoose = fractchApplyMode === 'choose';

        const radioRow = (value, label, hint) => (
            <label key={value} style={{
                display: 'flex', alignItems: 'flex-start', gap: '10px',
                padding: '10px 12px', marginBottom: '8px',
                border: `1px solid ${fractchApplyMode === value ? primary : colors.border}`,
                borderRadius: '6px',
                background: fractchApplyMode === value ? (isDarkTheme ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)') : 'transparent',
                cursor: 'pointer'
            }}>
                <input
                    type="radio"
                    name="fractch-apply-mode"
                    checked={fractchApplyMode === value}
                    onChange={() => this.setFractchApplyMode(value)}
                    style={{marginTop: '2px', width: '16px', height: '16px', accentColor: primary, cursor: 'pointer', flexShrink: 0}}
                />
                <span style={{display: 'flex', flexDirection: 'column', gap: '2px'}}>
                    <span style={{fontSize: '13px', fontWeight: 'bold', color: fractchApplyMode === value ? primary : colors.text}}>{label}</span>
                    {hint && <span style={{fontSize: '11px', color: colors.textSecondary, lineHeight: 1.5}}>{hint}</span>}
                </span>
            </label>
        );

        const checkRow = (label, checked, onChange) => (
            <label key={label} style={{
                display: 'flex', alignItems: 'center', gap: '8px',
                padding: '7px 10px', border: `1px solid ${colors.border}`,
                borderRadius: '4px', cursor: 'pointer', fontSize: '12px', color: colors.text
            }}>
                <input
                    type="checkbox"
                    checked={!!checked}
                    onChange={onChange}
                    style={{width: '16px', height: '16px', accentColor: primary, cursor: 'pointer', flexShrink: 0}}
                />
                <span>{label}</span>
            </label>
        );

        return (
            <Modal
                id="superRefactorApplyTargetModal"
                contentLabel={this.t(messages.fractchApplyTargetTitle)}
                visible={!!(this.props.embedded || this.props.visible) && this.state.fractchApplyTargetVisible}
                className={`super-refactor-modal ${isDarkTheme ? 'dark-theme' : ''}`}
                onRequestClose={this.closeFractchApplyDialog}
                showHeader
                width={480}
                height={Math.min(520, window.innerHeight - 100)}
            >
                <div style={{
                    height: 'calc(100% - 40px)', overflow: 'auto',
                    padding: '16px 20px', boxSizing: 'border-box',
                    background: colors.background, color: colors.text
                }}>
                    <div style={{fontSize: '12px', color: colors.textSecondary, lineHeight: 1.6, marginBottom: '14px'}}>
                        {this.t(messages.fractchApplyTargetHint)}
                    </div>

                    {radioRow('current', this.t(messages.fractchApplyModeCurrent), this.t(messages.fractchApplyModeCurrentHint))}
                    {radioRow('choose', this.t(messages.fractchApplyModeChoose))}

                    {isChoose && (
                        <div style={{
                            marginTop: '10px', padding: '12px',
                            border: `1px solid ${colors.border}`, borderRadius: '6px',
                            background: isDarkTheme ? '#181818' : '#fafafa'
                        }}>
                            <div style={{display: 'flex', alignItems: 'center', marginBottom: '10px'}}>
                                <span style={{fontSize: '12px', fontWeight: 'bold', flex: 1}}>
                                    {this.t(messages.fractchApplyModeChoose)}
                                </span>
                                <button
                                    onClick={() => this.selectAllFractchApplyTargets()}
                                    style={{padding: '3px 8px', marginRight: '6px', border: `1px solid ${colors.border}`, borderRadius: '4px', background: colors.buttonBg, color: primary, fontSize: '11px', cursor: 'pointer'}}
                                >
                                    {this.t(messages.fractchApplySelectAll)}
                                </button>
                                <button
                                    onClick={() => this.selectNoneFractchApplyTargets()}
                                    style={{padding: '3px 8px', border: `1px solid ${colors.border}`, borderRadius: '4px', background: colors.buttonBg, color: colors.text, fontSize: '11px', cursor: 'pointer'}}
                                >
                                    {this.t(messages.fractchApplySelectNone)}
                                </button>
                            </div>
                            <div style={{display: 'flex', flexDirection: 'column', gap: '6px'}}>
                                {stage && checkRow(
                                    `${this.t(messages.fractchApplyStageLabel)}: ${stage}`,
                                    fractchApplyStage,
                                    () => this.toggleFractchApplyTarget(stage, 'stage')
                                )}
                                {sprites.map(name => checkRow(
                                    name,
                                    fractchApplySprites.indexOf(name) !== -1,
                                    () => this.toggleFractchApplyTarget(name, 'sprite')
                                ))}
                            </div>
                        </div>
                    )}

                    <div style={{display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '18px'}}>
                        <button
                            onClick={() => this.closeFractchApplyDialog()}
                            style={{padding: '7px 16px', border: `1px solid ${colors.border}`, borderRadius: '4px', background: colors.buttonBg, color: colors.text, fontSize: '12px', cursor: 'pointer'}}
                        >
                            {this.t(messages.fractchApplyCancel)}
                        </button>
                        <button
                            onClick={() => this.doFractchApply()}
                            style={{padding: '7px 16px', border: 'none', borderRadius: '4px', background: primary, color: 'var(--sr-accent-foreground)', fontSize: '12px', cursor: 'pointer'}}
                        >
                            {this.t(messages.fractchApplyConfirm)}
                        </button>
                    </div>
                </div>
            </Modal>
        );
    }

    // 点击参考条目：把代码片段插入编辑器（通过 Monaco iframe 的 content-change 机制）
    insertFractchSnippet (snippet) {
        const next = (this.state.content || '') + (this.state.content && !/\n$/.test(this.state.content) ? '\n' : '') + snippet + '\n';
        const files = [...this.state.files];
        if (files[this.state.currentFile]) files[this.state.currentFile].content = next;
        this.setState({content: next, files}, () => {
            if (this.state.useMonacoEditor && this.state.monacoIframeReady) {
                this.sendToMonacoIframe({type: 'monaco-set-content', content: next});
            }
            const currentFileObj = this.state.files[this.state.currentFile];
            if (currentFileObj && currentFileObj.custom) this.saveExtraFiles();
        });
    }

    // Code 模式面板：Problems / Output / Reference 三个标签
    renderFractchPanel (colors, isDarkTheme) {
        const {fractchPanelOpen, fractchPanelTab, fractchProblems, fractchOutput, fractchReferenceQuery} = this.state;
        const problems = fractchProblems || [];
        const output = fractchOutput || [];
        const query = (fractchReferenceQuery || '').trim().toLowerCase();
        const groups = getFractchReference().map(group => ({
            ...group,
            items: group.items.filter(item => !query ||
                item.name.toLowerCase().includes(query) ||
                item.opcode.toLowerCase().includes(query) ||
                item.detail.toLowerCase().includes(query))
        })).filter(group => group.items.length);

        const tabButton = (tab, label, Icon) => (
            <button
                key={tab}
                onClick={() => this.setFractchPanelTab(tab)}
                style={{
                    display: 'inline-flex', alignItems: 'center', gap: '4px',
                    padding: '5px 10px', border: 'none',
                    borderBottom: fractchPanelTab === tab && fractchPanelOpen ? `2px solid ${colors.primary || 'var(--sr-accent)'}` : '2px solid transparent',
                    background: 'transparent', color: fractchPanelTab === tab ? colors.text : colors.textSecondary,
                    fontSize: '12px', fontWeight: fractchPanelTab === tab ? 'bold' : 'normal', cursor: 'pointer'
                }}
            >
                <Icon size={13} />
                {label}
                {tab === 'problems' && problems.length ? (
                    <span style={{background: 'var(--sr-danger)', color: 'var(--sr-accent-foreground)', borderRadius: '8px', padding: '0 5px', fontSize: '10px'}}>
                        {problems.length}
                    </span>
                ) : null}
            </button>
        );

        const severityIcon = severity => {
            if (severity === 'error') return <CircleX size={13} color="var(--sr-danger)" />;
            if (severity === 'warning') return <AlertTriangle size={13} color="var(--sr-warning)" />;
            return <Info size={13} color="var(--sr-info)" />;
        };

        return (
            <div style={{borderTop: `1px solid ${colors.border}`, background: colors.headerBg, flexShrink: 0}}>
                <div style={{display: 'flex', alignItems: 'center', gap: '4px', padding: '0 6px'}}>
                    {tabButton('problems', this.t(messages.fractchProblems), ListTree)}
                    {tabButton('output', this.t(messages.fractchOutput), Terminal)}
                    {tabButton('reference', this.t(messages.fractchReference), BookOpen)}
                    <span style={{flex: 1}} />
                    {fractchPanelOpen && fractchPanelTab === 'output' && output.length > 0 && (
                        <button
                            onClick={() => this.clearFractchOutput()}
                            title={this.t(messages.fractchClearOutput)}
                            style={{background: 'transparent', border: 'none', color: colors.textSecondary, cursor: 'pointer', padding: '4px'}}
                        >
                            <Eraser size={13} />
                        </button>
                    )}
                    <button
                        onClick={() => this.toggleFractchPanel()}
                        title={this.t(fractchPanelOpen ? messages.fractchHidePanel : messages.fractchShowPanel)}
                        style={{background: 'transparent', border: 'none', color: colors.textSecondary, cursor: 'pointer', padding: '4px'}}
                    >
                        {fractchPanelOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                    </button>
                </div>
                {fractchPanelOpen && (
                    <div style={{height: '150px', overflow: 'auto', background: colors.background, borderTop: `1px solid ${colors.border}`}}>
                        {fractchPanelTab === 'problems' ? (
                            problems.length ? (
                                <ul style={{listStyle: 'none', margin: 0, padding: '4px 0'}}>
                                    {problems.map((p, i) => (
                                        <li key={i} style={{display: 'flex', alignItems: 'center', gap: '6px', padding: '3px 10px', fontSize: '12px', color: colors.text}}>
                                            {severityIcon(p.severity)}
                                            <span>{p.message}</span>
                                            <span style={{marginLeft: 'auto', color: colors.textSecondary}}>
                                                {this.t(messages.fractchLineColumn, {line: p.line, column: p.column})}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <div style={{padding: '10px', color: colors.textSecondary, fontSize: '12px'}}>
                                    {this.t(messages.fractchNoProblems)}
                                </div>
                            )
                        ) : fractchPanelTab === 'output' ? (
                            output.length ? (
                                <ul style={{listStyle: 'none', margin: 0, padding: '4px 0'}}>
                                    {output.map(o => (
                                        <li key={o.id} style={{display: 'flex', alignItems: 'center', gap: '6px', padding: '3px 10px', fontSize: '12px', color: colors.text}}>
                                            {severityIcon(o.severity)}
                                            <span>{o.text}</span>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <div style={{padding: '10px', color: colors.textSecondary, fontSize: '12px'}}>
                                    {this.t(messages.fractchNoOutput)}
                                </div>
                            )
                        ) : (
                            <div style={{padding: '6px 10px'}}>
                                <label style={{display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px'}}>
                                    <Search size={13} />
                                    <input
                                        value={fractchReferenceQuery || ''}
                                        onChange={e => this.setState({fractchReferenceQuery: e.target.value})}
                                        placeholder={this.t(messages.fractchReferenceSearch)}
                                        style={{flex: 1, padding: '4px 6px', background: colors.inputBg, color: colors.text, border: `1px solid ${colors.border}`, borderRadius: '3px', fontSize: '12px'}}
                                    />
                                </label>
                                {groups.length ? groups.map(group => (
                                    <div key={group.kind} style={{marginBottom: '6px'}}>
                                        <div style={{fontSize: '11px', color: colors.textSecondary, textTransform: 'uppercase'}}>{group.kind}</div>
                                        {group.items.map(item => (
                                            <button
                                                key={`${group.kind}:${item.opcode}`}
                                                onClick={() => this.insertFractchSnippet(item.insert)}
                                                title={this.t(messages.fractchReferenceInsert, {name: item.name})}
                                                style={{display: 'flex', gap: '8px', width: '100%', textAlign: 'left', padding: '2px 6px', background: 'transparent', border: 'none', color: colors.text, cursor: 'pointer', fontSize: '12px'}}
                                            >
                                                <code>{item.detail}</code>
                                                <span style={{marginLeft: 'auto', color: colors.textSecondary, fontSize: '10px'}}>{item.opcode}</span>
                                            </button>
                                        ))}
                                    </div>
                                )) : (
                                    <div style={{color: colors.textSecondary, fontSize: '12px'}}>{this.t(messages.fractchReferenceEmpty)}</div>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>
        );
    }

    // FRACTCH 编辑器：用超级重构自带的 Monaco 代码编辑器 + 下方 code 模式面板
    renderFractchEditor (colors, isDarkTheme) {
        return (
            <div style={{flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', border: `1px solid ${colors.border}`, borderRadius: '0 0 4px 4px', overflow: 'hidden'}}>
                <div style={{flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column'}}>
                    {this.renderTextEditorPane(colors, 'monaco-fractch')}
                </div>
                <div style={{display: 'flex', gap: '6px', padding: '6px', borderTop: `1px solid ${colors.border}`, background: colors.headerBg}}>
                    <button onClick={() => this.fractchCheck()} style={{display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '5px 12px', border: `1px solid ${colors.border}`, borderRadius: '6px', background: colors.buttonBg, color: colors.text, fontSize: '12px', cursor: 'pointer'}} className="sr-button">
                        {this.t(messages.fractchCheck)}
                    </button>
                    <button onClick={() => this.fractchApply({})} style={{display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '5px 12px', border: `1px solid ${colors.border}`, borderRadius: '6px', background: colors.buttonBg, color: colors.text, fontSize: '12px', cursor: 'pointer'}} className="sr-button">
                        {this.t(messages.fractchApplyCode)}
                    </button>
                    <button onClick={() => this.fractchRun()} style={{display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '5px 12px', border: 'none', borderRadius: '6px', background: 'var(--sr-accent)', color: 'var(--sr-accent-foreground)', fontSize: '12px', cursor: 'pointer'}} className="sr-button sr-button-primary">
                        <Play size={12} />
                        {this.t(messages.fractchRun)}
                    </button>
                </div>
                {this.renderFractchPanel(colors, isDarkTheme)}
            </div>
        );
    }

    render () {
        const {visible, theme, embedded} = this.props;
        const {files, currentFile, content, message, searchQuery, filteredFiles, viewMode, wordWrap,
            fileViewMode, urlPreviewUrl} = this.state;
        const currentFileObj = files[currentFile];
        const currentFileName = currentFileObj ? currentFileObj.name : '';
        // 重命名后仍按原始路径判断是否可以应用
        const currentOriginalName = currentFileObj ? (currentFileObj.originalName || currentFileObj.name) : '';
        const currentFileType = currentFileObj ? currentFileObj.type : '';
        // 第十六轮：当前扩展名的运行时 UI 状态（svg 渲染源 / hcml 映射库）
        // 注意：必须放在 currentFileName / currentFileType 声明之后，避免暂时性死区。
        const _uiExt = extOfFileName(currentFileName || '') || currentFileType || '';
        const _ui = srGetUiState({uiState: this.state.srUiState}, _uiExt);
        const hcmlMapMode = _ui.hcmlMapMode || this.state.hcmlMapMode || 'network';
        const hcmlLocalMaps = _ui.hcmlLocalMaps || [];
        const svgRenderSource = _ui.svgRenderSource || 'inline';
        const svgRenderUrl = _ui.svgRenderUrl || '';
        // 大文件使用纯文本编辑器，避免高亮/行号 DOM 过多导致卡顿
        const largeContent = typeof content === 'string' && content.length > LARGE_CONTENT_THRESHOLD;

        // 判断是否为深色主题
        const isDarkTheme = theme && typeof theme.isDark === 'function' ? theme.isDark() : false;
        
        // 主题颜色
        const colors = {
            background: 'var(--sr-surface)',
            text: 'var(--sr-text)',
            textSecondary: 'var(--sr-muted)',
            border: 'var(--sr-border)',
            headerBg: 'var(--sr-raised)',
            inputBg: 'var(--sr-input)',
            inputBorder: 'var(--sr-border)',
            buttonBg: 'var(--sr-raised)',
            buttonHover: 'var(--sr-hover)',
            // 文本编辑器区域跟随工作台表面色（Monaco 自身主题独立）
            editorBg: 'var(--sr-input)',
            primary: 'var(--sr-accent)'
        };

        // 是否可以编辑（新建/导入的自定义文件按后缀处理，未知后缀当普通文本）
        const canEdit = currentFileType === 'json' || currentFileType === 'svg' ||
            currentFileType === 'rjf' || currentFileType === 'rfd' || currentFileType === 'md' ||
            currentFileType === 'html' || currentFileType === 'hcml' || currentFileType === 'fractch' ||
            (!!currentFileObj && !!currentFileObj.custom &&
                currentFileType !== 'image' && currentFileType !== 'sound');
        // 是否可以应用（.rj 的 JSON 分片可写回压缩包后重新载入；新建的本地文件写入作品压缩包；
        // .fractch 可把文本打包成 sb3 载入 VM）
        const canApply = (!!currentFileObj && !!currentFileObj.custom) ||
            currentFileType === 'fractch' ||
            currentOriginalName === 'project.json' ||
            (currentFileType === 'svg' && !!currentFileObj &&
                (!!currentFileObj.costume || (currentFileObj.readOnly && hasCurrentRJ()))) ||
            (hasCurrentRJ() && currentFileType === 'json');
        // 取文件名最后一个点后的后缀，与默认可操作后缀匹配，确定预览类型
        const previewKind = previewKindOfName(currentFileName) || PREVIEWABLE_EXTS[currentFileType] || null;
        // 是否是SVG文件
        const isSvg = currentFileType === 'svg' || /\.svg$/i.test(currentFileName);
        // 是否是 Markdown 文件
        const isMd = currentFileType === 'md' || /\.md$/i.test(currentFileName);
        // 是否是 .rfd 流程图描述文件
        const isRfd = currentFileType === 'rjf' || currentFileType === 'rfd' || isRjfFileName(currentFileName);
        // 是否是 FRACTCH 代码文件（code 模式：代码编辑器 + 问题/输出/参考面板）
        const isFractch = currentFileType === 'fractch' || /\.fractch$/i.test(currentFileName);
        // 当前文件扩展名对应的可配置对象（编辑器顶部按钮 / 插件下拉按钮来源）
        const currentExtName = extOfFileName(currentFileName) || currentFileType || '';
        const currentExtObj = srFindExtension(this.state.srConfig, currentExtName);
        // 「代码 / 预览」切换按钮已改为纯配置驱动：由上栏按钮配置代码里那一个
        // 预览按钮（code: api.toggleViewMode()）提供，不再硬编码，避免重复按钮。

        // 内嵌模式：直接铺满「代码」tab 面板，不再套浮动自由窗口引擎。
        // 浮动模式（visible 由 modal state 控制）保留给菜单/快捷键入口。
        const isEmbedded = !!embedded;
        const Shell = isEmbedded ? 'div' : Modal;
        const shellProps = isEmbedded ? {
            id: 'superRefactorModal',
            className: `super-refactor-modal ${isDarkTheme ? 'dark-theme' : ''}`,
            style: {width: '100%', height: '100%', position: 'relative', overflow: 'hidden'}
        } : {
            key: this.state.modalInstanceKey,
            id: 'superRefactorModal',
            contentLabel: this.t(messages.title),
            visible: !!visible,
            className: `super-refactor-modal ${isDarkTheme ? 'dark-theme' : ''}`,
            onRequestClose: this.handleClose,
            showHeader: false,
            width: this.state.modalWidth,
            height: this.state.modalHeight
        };

        return (
            <Shell {...shellProps}>
                <div
                    ref={this.modalRootRef}
                    className="super-refactor-root"
                    style={{padding: isEmbedded ? '16px 20px' : '20px', background: colors.background, color: colors.text}}>
                    <div className="sr-topbar">
                        <div className="sr-topbar-left">
                            {files.length > 0 && (
                                <div className="sr-filecount">
                                    {this.t(messages.fileCount, {count: files.length})}
                                </div>
                            )}
                            {message && (
                                <div className={'sr-message ' + (message.includes('✓') ? 'success' : message.includes('✗') ? 'error' : '')}>
                                    {message}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="sr-workspace">
                        {/* 文件列表 */}
                        <div className="sr-sidebar">
                            {/* 搜索框 */}
                            <div className="sr-sidebar-head">
                                <div className="sr-search-row">
                                    <input
                                        type="text"
                                        placeholder={this.t(messages.searchPlaceholder)}
                                        value={searchQuery}
                                        onChange={this.handleSearchChange}
                                        className="sr-search-input"
                                    />
                                    <button
                                        onClick={this.openCreateMenu}
                                        title={this.t(messages.createButtonTitle)}
                                        className="sr-search-add"
                                    >
                                        +
                                    </button>
                                    {searchQuery && (
                                        <button
                                            onClick={this.clearSearch}
                                            className="sr-search-clear"
                                        >
                                            {this.t(messages.clearSearch)}
                                        </button>
                                    )}
                                </div>
                                <div className="sr-filter-count">
                                    {this.t(messages.filteredFileCount, {
                                        filtered: filteredFiles.length,
                                        total: files.length
                                    })}
                                </div>
                            </div>

                            {/* 文件列表：树状结构 / 旧版平铺列表 */}
                            <div className="sr-list">
                                {fileViewMode === 'tree' ? this.renderFileTree(colors) : (
                                    filteredFiles.length === 0 ? (
                                        <div className="sr-list-empty">
                                            {this.t(messages.noMatchingFiles)}
                                        </div>
                                    ) : (
                                        filteredFiles.map((file, index) => {
                                            const isSelected = !!(currentFileObj && file.id === currentFileObj.id);

                                            return (
                                                <div
                                                key={index}
                                                className={`sr-row${isSelected ? ' sr-selected' : ''}`}
                                                onClick={() => this.selectFile(index)}
                                                onContextMenu={e => this.openFileContextMenu(e, file.id)}
                                                title={file.name}
                                            >
                                                    <span style={{display: 'flex', alignItems: 'center', flexShrink: 0}}>
                        {this.getFileIcon(file.type, file.name)}
                    </span>
                                                    <span className="sr-row-name">
                                                        {this.renderFileLabel(file, colors, true)}
                                                    </span>
                                                </div>
                                            );
                                        })
                                    )
                                )}
                            </div>
                        </div>

                        {/* 编辑器/预览区 */}
                        <div className="sr-editor">
                            <div className="sr-editor-head">
                                <span className="sr-editor-title">{currentFileName}</span>
                                <div className="sr-editor-head-right">
                                    {/* 由「文件 → 添加文件窗口」配置的编辑器顶部按钮 */}
                                    {currentExtObj && (currentExtObj.editorButtons || []).length > 0 && (
                                        <span className="sr-config-buttons">
                                            {(currentExtObj.editorButtons || []).map(btn => {
                                                const btnLabel = btn.labelId ?
                                                    this.t({id: btn.labelId, defaultMessage: btn.label || ''}) : btn.label;
                                                if (btn.action === 'dropdown' && Array.isArray(btn.options)) {
                                                    return (
                                                        <select
                                                            key={btn.id}
                                                            className="sr-config-btn sr-config-dropdown"
                                                            title={btnLabel}
                                                            value=""
                                                            onChange={e => this.handlePluginDropdownAction(e, btn, currentExtObj.ext)}
                                                        >
                                                            <option value="">{btnLabel} ▾</option>
                                                            {btn.options.map((opt, oi) => (
                                                                <option key={oi} value={opt.value}>{opt.label}</option>
                                                            ))}
                                                        </select>
                                                    );
                                                }
                                                return (
                                                    <button
                                                        key={btn.id}
                                                        className="sr-set-btn sr-config-btn"
                                                        title={btn.code || btn.payload || ''}
                                                        onClick={() => this.handlePluginButtonAction(btn, currentExtObj.ext)}
                                                    >
                                                        {btnLabel}
                                                    </button>
                                                );
                                            })}
                                        </span>
                                    )}
                                    {/* 由插件配置生成的下拉：原生 select，点选后浏览器自动收起，不遮挡下方 tab */}
                                    {currentExtObj && (currentExtObj.pluginItems || []).length > 0 && (
                                        <select
                                            className="sr-config-btn sr-config-dropdown sr-plugin-menu-select"
                                            value=""
                                            title={this.t(messages.pluginMenuLabel)}
                                            onChange={e => {
                                                const item = (currentExtObj.pluginItems || []).find(it => it.id === e.target.value);
                                                if (item) this.openPluginParamWindow(currentExtObj.ext, item);
                                            }}>
                                            <option value="">{this.t(messages.pluginMenuLabel)} ▾</option>
                                            {(currentExtObj.pluginItems || []).map(item => (
                                                <option key={item.id} value={item.id}>{item.label}</option>
                                            ))}
                                        </select>
                                    )}
                                    {currentFileObj && (
                                        <span className="sr-type-chip">
                                            {currentFileObj.type === 'json' ? 'JSON' : 
                                             currentFileObj.type === 'svg' ? 'SVG' :
                                             currentFileObj.type === 'rjf' || currentFileObj.type === 'rfd' ? 'RJF' :
                                             currentFileObj.type === 'fractch' ? 'FRACTCH' :
                                             currentFileObj.type === 'md' ? 'MD' :
                                             currentFileObj.type === 'html' ? 'HTML' :
                                             currentFileObj.type === 'hcml' ? 'HCML' :
                                             currentFileObj.type === 'image' ? this.t(messages.typeImage) : 
                                             currentFileObj.type === 'sound' ? this.t(messages.typeSound) :
                                             this.t(messages.typeFile)}
                                            {currentFileObj.size ? ` (${Math.round(currentFileObj.size / 1024)} KB)` : ''}
                                        </span>
                                    )}
                                    {previewKind === 'hcml' && (
                                        <button
                                            onClick={this.toggleHcmlMapMode}
                                            title={this.t(messages.hcmlMapModeTitle, {
                                                current: hcmlMapMode === 'local' ?
                                                    this.t(messages.hcmlMapLocal) : this.t(messages.hcmlMapNetwork),
                                                next: hcmlMapMode === 'local' ?
                                                    this.t(messages.hcmlMapNetwork) : this.t(messages.hcmlMapLocal),
                                                tags: HCML_TAG_COUNT,
                                                attrs: HCML_ATTR_COUNT
                                            })}
                                            className={'sr-seg-btn' + (hcmlMapMode === 'local' ? ' active' : '')}
                                        >
                                            {hcmlMapMode === 'local' ?
                                                this.t(messages.hcmlMapLocal) : this.t(messages.hcmlMapNetwork)}
                                        </button>
                                    )}
                                    {isRfd ? (
                                        <div className="sr-seg">
                                            {[
                                                ['edit', this.t(messages.modeEdit)],
                                                ['preview', this.t(messages.modePreview)],
                                                ['both', this.t(messages.modeEditPreview)]
                                            ].map(([mode, label]) => (
                                                <button
                                                    key={mode}
                                                    onClick={() => this.setRfdMode(mode)}
                                                    className={'sr-seg-btn' + (this.state.rfdMode === mode ? ' active' : '')}
                                                >
                                                    {label}
                                                </button>
                                            ))}
                                        </div>
                                    ) : null}
                                    {/* 预览切换按钮不再硬编码：「代码即按钮」，完全由上栏按钮配置代码驱动。
                                        默认扩展名的 editorButtons 里那一个预览按钮
                                        （code: api.toggleViewMode()）就是唯一的预览入口；
                                        删掉该段代码按钮即消失，重复写一遍即出现两个。 */}
                                </div>
                            </div>

                            {/* 第二十四轮：插件按钮把 URL 作为 iframe 嵌入「代码编辑器所在位置」。
                                例如 BFPP 预览：把编辑器里的代码编码进 ?code=，打开在线纯预览；
                                再点一次同一个按钮，toggleUrlPreview 收起 iframe 回到代码编辑器。 */}
                            {viewMode === 'preview' && urlPreviewUrl ? (
                                <iframe
                                    key={'urlpreview-' + urlPreviewUrl}
                                    src={urlPreviewUrl}
                                    title="URL Preview"
                                    style={{
                                        flex: 1,
                                        minHeight: 0,
                                        width: '100%',
                                        border: `1px solid ${colors.border}`,
                                        borderRadius: '0 0 4px 4px',
                                        background: '#fff'
                                    }}
                                    frameBorder="0"
                                    sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-downloads"
                                />
                            ) : isRfd ? (
                                this.renderRfdEditor(colors, isDarkTheme)
                            ) : isMd ? (
                                viewMode === 'code' ? (
                                    <div style={{
                                        flex: 1,
                                        minHeight: 0,
                                        display: 'flex',
                                        flexDirection: 'column',
                                        border: `1px solid ${colors.border}`,
                                        borderRadius: '0 0 4px 4px',
                                        overflow: 'hidden'
                                    }}>
                                        {this.renderTextEditorPane(colors, 'monaco-md')}
                                    </div>
                                ) : (
                                    this.renderMarkdownPreview(colors, isDarkTheme)
                                )
                            ) : isSvg ? (
                                viewMode === 'code' ? (
                                    this.state.useMonacoEditor ? (
                                        // Monaco 编辑器 iframe
                                        <iframe
                                            key={`monaco-svg-${this.state.monacoIframeKey}`}
                                            ref={this.monacoIframeRef}
                                            src="/monaco-editor-iframe.html"
                                            style={{
                                                flex: 1,
                                                minHeight: 0,
                                                border: `1px solid ${colors.border}`,
                                                borderRadius: '0 0 4px 4px',
                                                width: '100%',
                                                pointerEvents: 'auto'
                                            }}
                                            frameBorder="0"
                                        />
                                    ) : largeContent ? (
                                        <textarea
                                            value={content}
                                            onChange={this.handleFileChange}
                                            onKeyDown={this.handleEditorKeyDown}
                                            spellCheck="false"
                                            style={{
                                                flex: 1,
                                                width: '100%',
                                                boxSizing: 'border-box',
                                                padding: '15px',
                                                fontFamily: "Consolas, 'Courier New', monospace",
                                                fontSize: '13px',
                                                lineHeight: '1.5',
                                                resize: 'none',
                                                outline: 'none',
                                                border: `1px solid ${colors.border}`,
                                                borderRadius: '0 0 4px 4px',
                                                background: colors.editorBg,
                                                color: colors.text,
                                                whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                                                wordWrap: wordWrap ? 'break-word' : 'normal',
                                                overflow: 'auto'
                                            }}
                                        />
                                    ) : (
                                        <div style={{
                                            flex: 1,
                                            display: 'flex',
                                            border: `1px solid ${colors.border}`,
                                            borderRadius: '0 0 4px 4px',
                                            overflow: 'hidden',
                                            position: 'relative'
                                        }}>
                                            <div style={{
                                                width: '40px',
                                                background: colors.editorBg,
                                                borderRight: `1px solid ${colors.border}`,
                                                overflow: 'hidden'
                                            }} dangerouslySetInnerHTML={{ __html: this.getLineNumbers(content) }} />
                                            <div style={{
                                                flex: 1,
                                                position: 'relative',
                                                overflow: 'hidden'
                                            }}>
                                                <div style={{
                                                    position: 'absolute',
                                                    top: 0,
                                                    left: 0,
                                                    right: 0,
                                                    bottom: 0,
                                                    padding: '15px',
                                                    fontFamily: "Consolas, 'Courier New', monospace",
                                                    fontSize: '13px',
                                                    lineHeight: '1.5',
                                                    whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                                                    wordWrap: wordWrap ? 'break-word' : 'normal',
                                                    overflow: 'auto',
                                                    pointerEvents: 'none',
                                                    color: colors.text
                                                }} dangerouslySetInnerHTML={{ __html: this.highlightSyntax(content, 'svg') }} />
                                                <textarea
                                                    value={content}
                                                    onChange={this.handleFileChange}
                                                    onKeyDown={this.handleEditorKeyDown}
                                                    onScroll={this.handleEditorScroll}
                                                    style={{
                                                        position: 'absolute',
                                                        top: 0,
                                                        left: 0,
                                                        right: 0,
                                                        bottom: 0,
                                                        padding: '15px',
                                                        fontFamily: "Consolas, 'Courier New', monospace",
                                                        fontSize: '13px',
                                                        lineHeight: '1.5',
                                                        resize: 'none',
                                                        outline: 'none',
                                                        background: 'transparent',
                                                        color: 'transparent',
                                                        caretColor: colors.text,
                                                        border: 'none',
                                                        whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                                                        wordWrap: wordWrap ? 'break-word' : 'normal',
                                                        overflow: 'auto'
                                                    }}
                                                    spellCheck="false"
                                                />
                                            </div>
                                        </div>
                                    )
                                ) : (
                                    <div style={{
                                        flex: 1,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        border: `1px solid ${colors.border}`,
                                        borderRadius: '0 0 4px 4px',
                                        background: colors.headerBg,
                                        overflow: 'hidden'
                                    }}>
                                        <div style={{
                                            flex: 1,
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            overflow: 'auto',
                                            margin: '20px'
                                        }}>
                                            {content ? (
                                                <div style={{
                                                    maxWidth: '100%',
                                                    maxHeight: '100%'
                                                }}>
                                                    {svgRenderSource === 'dataUrl' ? (
                                                        <img
                                                            alt="svg"
                                                            style={{maxWidth: '100%', maxHeight: '100%'}}
                                                            src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(content)}
                                                        />
                                                    ) : svgRenderSource === 'url' ? (
                                                        svgRenderUrl ? (
                                                            <img alt="svg" style={{maxWidth: '100%', maxHeight: '100%'}} src={svgRenderUrl} />
                                                        ) : (
                                                            <svg dangerouslySetInnerHTML={{ __html: content }} />
                                                        )
                                                    ) : (
                                                        <svg dangerouslySetInnerHTML={{ __html: content }} />
                                                    )}
                                                </div>
                                            ) : (
                                                <div style={{color: 'var(--sr-muted)'}}>{this.t(messages.svgPreviewError)}</div>
                                            )}
                                        </div>
                                    </div>
                                )
                            ) : (previewKind === 'html' || previewKind === 'hcml') ? (
                                viewMode === 'code' ? (
                                    <div style={{
                                        flex: 1,
                                        minHeight: 0,
                                        display: 'flex',
                                        flexDirection: 'column',
                                        border: `1px solid ${colors.border}`,
                                        borderRadius: '0 0 4px 4px',
                                        overflow: 'hidden'
                                    }}>
                                        {this.renderTextEditorPane(colors, `monaco-${previewKind}`)}
                                    </div>
                                ) : previewKind === 'hcml' ? (
                                    <HcmlPreview
                                        source={content}
                                        colors={colors}
                                        mapMode={hcmlMapMode}
                                        localMaps={hcmlLocalMaps}
                                    />
                                ) : (
                                    <HtmlPreview source={content} colors={colors} />
                                )
                            ) : isFractch ? (
                                this.renderFractchEditor(colors, isDarkTheme)
                            ) : canEdit ? (
                                this.state.useMonacoEditor ? (
                                    // Monaco 编辑器 iframe
                                    <iframe
                                        key={`monaco-file-${this.state.monacoIframeKey}`}
                                        ref={this.monacoIframeRef}
                                        src="/monaco-editor-iframe.html"
                                        style={{
                                            flex: 1,
                                            minHeight: 0,
                                            border: `1px solid ${colors.border}`,
                                            borderRadius: '0 0 4px 4px',
                                            width: '100%',
                                            pointerEvents: 'auto'
                                        }}
                                        frameBorder="0"
                                    />
                                ) : largeContent ? (
                                    <textarea
                                        value={content}
                                        onChange={this.handleFileChange}
                                        onKeyDown={this.handleEditorKeyDown}
                                        spellCheck="false"
                                        style={{
                                            flex: 1,
                                            width: '100%',
                                            boxSizing: 'border-box',
                                            padding: '15px',
                                            fontFamily: "Consolas, 'Courier New', monospace",
                                            fontSize: '13px',
                                            lineHeight: '1.5',
                                            resize: 'none',
                                            outline: 'none',
                                            border: `1px solid ${colors.border}`,
                                            borderRadius: '0 0 4px 4px',
                                            background: colors.inputBg,
                                            color: colors.text,
                                            whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                                            wordWrap: wordWrap ? 'break-word' : 'normal',
                                            overflow: 'auto'
                                        }}
                                    />
                                ) : (
                                    <div style={{
                                        flex: 1,
                                        display: 'flex',
                                        border: `1px solid ${colors.border}`,
                                        borderRadius: '0 0 4px 4px',
                                        overflow: 'hidden',
                                        position: 'relative'
                                    }}>
                                        <div style={{
                                            width: '40px',
                                            background: colors.headerBg,
                                            borderRight: `1px solid ${colors.border}`,
                                            overflow: 'hidden'
                                        }} dangerouslySetInnerHTML={{ __html: this.getLineNumbers(content) }} />
                                        <div style={{
                                            flex: 1,
                                            position: 'relative',
                                            overflow: 'hidden'
                                        }}>
                                            <div style={{
                                                position: 'absolute',
                                                top: 0,
                                                left: 0,
                                                right: 0,
                                                bottom: 0,
                                                padding: '15px',
                                                fontFamily: "Consolas, 'Courier New', monospace",
                                                fontSize: '13px',
                                                lineHeight: '1.5',
                                                whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                                                wordWrap: wordWrap ? 'break-word' : 'normal',
                                                overflow: 'auto',
                                                pointerEvents: 'none',
                                                color: colors.text
                                            }} dangerouslySetInnerHTML={{ __html: this.highlightSyntax(content, 'json') }} />
                                            <textarea
                                                value={content}
                                                onChange={this.handleFileChange}
                                                onKeyDown={this.handleEditorKeyDown}
                                                onScroll={this.handleEditorScroll}
                                                style={{
                                                    position: 'absolute',
                                                    top: 0,
                                                    left: 0,
                                                    right: 0,
                                                    bottom: 0,
                                                    padding: '15px',
                                                    fontFamily: "Consolas, 'Courier New', monospace",
                                                    fontSize: '13px',
                                                    lineHeight: '1.5',
                                                    resize: 'none',
                                                    outline: 'none',
                                                    background: 'transparent',
                                                    color: 'transparent',
                                                    caretColor: colors.text,
                                                    border: 'none',
                                                    whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                                                    wordWrap: wordWrap ? 'break-word' : 'normal',
                                                    overflow: 'auto'
                                                }}
                                                spellCheck="false"
                                            />
                                    </div>
                                </div>
                            )
                            ) : currentFileType === 'image' ? (
                                <div style={{
                                    flex: 1,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    border: `1px solid ${colors.border}`,
                                    borderRadius: '0 0 4px 4px',
                                    background: colors.headerBg,
                                    overflow: 'auto'
                                }}>
                                    {content ? (
                                        <img 
                                            src={content} 
                                            alt={currentFileName}
                                            style={{
                                                maxWidth: '100%',
                                                maxHeight: '100%',
                                                objectFit: 'contain'
                                            }}
                                        />
                                    ) : (
                                        <div style={{color: 'var(--sr-muted)'}}>{this.t(messages.imagePreviewError)}</div>
                                    )}
                                </div>
                            ) : (
                                <div style={{
                                    flex: 1,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    border: `1px solid ${colors.border}`,
                                    borderRadius: '0 0 4px 4px',
                                    background: colors.headerBg,
                                    color: colors.textSecondary
                                }}>
                                    {this.t(messages.unsupportedEdit)}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* 按钮：固定在窗口底部 */}
                    <div className="super-refactor-footer">
                        <Button
                            className="super-refactor-footer-button sr-footer-btn"
                            onClick={this.handleRefresh}
                        >
                            {this.t(messages.refresh)}
                        </Button>
                        <Button
                            className="super-refactor-footer-button sr-footer-btn primary"
                            onClick={this.applyChanges}
                            disabled={!canApply}
                        >
                            {canApply ? this.t(messages.applyToProject) : this.t(messages.cannotApply)}
                        </Button>
                        <Button
                            className="super-refactor-footer-button sr-footer-btn"
                            onClick={this.downloadProject}
                        >
                            {this.t(messages.downloadProject)}
                        </Button>
                        <Button
                            className="super-refactor-footer-button sr-footer-btn"
                            onClick={this.handleClose}
                        >
                            {this.t(messages.close)}
                        </Button>
                        <button
                            className="super-refactor-footer-settings sr-footer-btn sr-footer-icon sr-icon-button"
                            onClick={this.openSettings}
                            title={this.t(messages.settingsTitle)}
                        >
                            <Settings size={17} />
                        </button>
                    </div>
                    {/* 文件右键菜单 */}
                    {this.state.fileContextMenu && (
                        <div
                            onClick={this.closeFileContextMenu}
                            onContextMenu={e => {
                                e.preventDefault();
                                this.closeFileContextMenu();
                            }}
                            style={{
                                position: 'absolute',
                                top: 0,
                                left: 0,
                                right: 0,
                                bottom: 0,
                                zIndex: 70,
                                background: 'transparent'
                            }}
                        >
                            <div
                                onClick={e => e.stopPropagation()}
                                style={{
                                    position: 'absolute',
                                    top: `${this.state.fileContextMenu.y}px`,
                                    left: `${this.state.fileContextMenu.x}px`,
                                    minWidth: '120px',
                                    background: colors.background,
                                    border: `1px solid ${colors.border}`,
                                    borderRadius: '4px',
                                    padding: '4px',
                                    boxShadow: '0 6px 18px rgba(0,0,0,0.25)'
                                }}
                            >
                                <button
                                    onClick={() => this.startRenameFile(this.state.fileContextMenu.fileId)}
                                    style={{
                                        display: 'block',
                                        width: '100%',
                                        padding: '6px 10px',
                                        textAlign: 'left',
                                        background: 'transparent',
                                        border: 'none',
                                        color: colors.text,
                                        fontSize: '12px',
                                        cursor: 'pointer'
                                    }}
                                >
                                    {this.t(messages.rename)}
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                {/* 新建文件自由窗口（独立浮动窗口） */}
                {this.state.createMenuVisible && this.renderCreateMenuWindow()}

                {/* 应用目标选择自由窗口（独立浮动窗口） */}
                {this.state.fractchApplyTargetVisible && this.renderFractchApplyTargetWindow()}

                {/* 设置自由窗口（独立浮动窗口） */}
                {this.state.settingsVisible && this.renderSettingsWindow()}

                {/* 图标更换自由窗口 */}
                {this.state.iconUploadVisible && this.renderIconUploadWindow()}

                {/* 插件参数自由窗口 */}
                {this.state.pluginParamWindow && this.renderPluginParamWindow()}
            </Shell>
        );
    }
}

SuperRefactorModalContainer.propTypes = {
    visible: PropTypes.bool,
    embedded: PropTypes.bool,
    onClose: PropTypes.func,
    vm: PropTypes.instanceOf(VM),
    theme: PropTypes.object,
    projectId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    loadingState: PropTypes.string,
    intl: PropTypes.object
};

const mapStateToProps = state => ({
    visible: state.scratchGui.modals.superRefactorModal,
    vm: state.scratchGui.vm,
    theme: state.scratchGui.theme.theme,
    projectId: state.scratchGui.projectState.projectId,
    loadingState: state.scratchGui.projectState.loadingState
});

const mapDispatchToProps = dispatch => ({
    // 关闭时：内嵌版（代码 tab）切回积木 tab；浮动窗口版只关闭自身、不影响 tab。
    onClose: embedded => {
        dispatch(closeSuperRefactorModal());
        if (embedded) dispatch(activateTab(BLOCKS_TAB_INDEX));
    }
});

export default injectIntl(connect(
    mapStateToProps,
    mapDispatchToProps
)(SuperRefactorModalContainer));