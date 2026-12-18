// 超级重构 —— 可配置化的扩展名 / 外观 / 插件配置
//
// 本模块只放“纯数据 + localStorage 读写”，不依赖 react-intl，避免把含
// { } " 的代码模板放进 defineMessages 触发 ICU 解析错误。界面文案的
// l10n message descriptor 定义在 super-refactor-modal.jsx 中，通过 id 引用。
//
// 配置结构：
// {
//   customCss: string,                       // 用户粘贴的自定义 CSS
//   cssPreset: string,                       // 当前选中的 CSS 预设 id
//   extensionIcons: {[ext]: {kind, value}},   // 每扩展名图标覆盖
//   extensions: [                             // “添加文件窗口”里的卡片（可排序/增删）
//     {
//       ext, label, labelId, desc, descId,
//       enabled, icon:{kind,value},
//       defaultName, defaultContent,
//       editorButtons: [{id,label,labelId,action,payload}],
//       pluginItems: [{id,label,labelId,params:[{key,label,labelId,type,default}]}]
//     }
//   ],
//   pluginParams: {[`${ext}:${itemId}:${key}`]: value}  // 插件传参的持久化值
// }

const CONFIG_KEY = 'mw-super-refactor-config';

// 默认内置按钮 / 界面代码的版本。升级时据此把新版默认项回填到旧配置里（只回填空字段，不覆盖用户改动）。
const DEFAULTS_VERSION = 6;

// 图标：kind = default | emoji | url
const iconDefault = () => ({kind: 'default', value: ''});

// ---- 界面代码（H5）片段：按钮通过全局 api 调用宿主能力，api 由 modal 注入 ----
// 这些片段是普通字符串（含 { } " 也不进 defineMessages，避免 ICU 构建错误）。
const UI_CARD = 'border:1px solid var(--sr-border,#ccc);border-radius:8px;padding:10px;margin:8px 0;background:var(--sr-raised,transparent);color:inherit';
const UI_BTN = 'border:1px solid var(--sr-border,#bbb);border-radius:6px;padding:4px 10px;margin:2px;cursor:pointer;background:var(--sr-accent,#4d97ff);color:#fff';
const UI_INPUT = 'border:1px solid var(--sr-border,#bbb);border-radius:6px;padding:4px 8px;margin:2px;background:var(--sr-input,transparent);color:inherit';

// UI 控件样式：参数面板一律用原生 select / input，改动即时作用于当前文件编辑器。
const UI_SEL = 'border:1px solid var(--sr-border,#bbb);border-radius:6px;padding:3px 8px;margin-left:6px;background:var(--sr-input,transparent);color:inherit';
const UI_ROW = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin:5px 0';

// 针对「当前文件编辑器」的参数面板：这些下拉直接调用宿主的编辑器 api，
// data-opt 用于打开时回填当前值（由 renderUiFrame 的 bridge 注入 OPTS）。
const UI_EDITOR_PARAM_PANEL = [
    `<div style="${UI_CARD}">`,
    '<div style="font-weight:700;margin-bottom:6px">本文件编辑器参数</div>',
    `<label style="${UI_ROW}"><span>字号</span><select data-opt="fontSize" style="${UI_SEL}" onchange="api.setEditorOption('fontSize', Number(this.value))"><option value="12">12</option><option value="13">13</option><option value="14">14</option><option value="16">16</option><option value="18">18</option><option value="20">20</option></select></label>`,
    `<label style="${UI_ROW}"><span>Tab 宽度</span><select data-opt="tabSize" style="${UI_SEL}" onchange="api.setEditorOption('tabSize', Number(this.value))"><option value="2">2</option><option value="4">4</option><option value="8">8</option></select></label>`,
    `<label style="${UI_ROW}"><span>自动换行</span><select data-opt="wordWrap" style="${UI_SEL}" onchange="api.setWordWrap(this.value==='true')"><option value="true">开</option><option value="false">关</option></select></label>`,
    `<label style="${UI_ROW}"><span>行号</span><select data-opt="lineNumbers" style="${UI_SEL}" onchange="api.setEditorOption('lineNumbers', this.value==='true')"><option value="true">开</option><option value="false">关</option></select></label>`,
    `<label style="${UI_ROW}"><span>小地图</span><select data-opt="minimap" style="${UI_SEL}" onchange="api.setEditorOption('minimap', this.value==='true')"><option value="true">开</option><option value="false">关</option></select></label>`,
    `<label style="${UI_ROW}"><span>空白字符</span><select data-opt="renderWhitespace" style="${UI_SEL}" onchange="api.setEditorOption('renderWhitespace', this.value)"><option value="none">不显示</option><option value="selection">选中时</option><option value="all">全部</option></select></label>`,
    `<div style="margin-top:8px"><button style="${UI_BTN}" onclick="api.resetEditorOptions()">恢复默认参数</button></div>`,
    '</div>'
].join('');

// SVG 文件专属：渲染源切换（参数） + 通用编辑器参数。
const UI_HTML_SVG = [
    `<div style="${UI_CARD}">`,
    '<div style="font-weight:700;margin-bottom:6px">本文件 · SVG 渲染源</div>',
    `<label style="${UI_ROW}"><span>渲染方式</span><select data-opt="svgRenderSource" style="${UI_SEL}" onchange="api.setSvgRenderSource(this.value, document.getElementById('svgUrl').value)"><option value="inline">内联 SVG</option><option value="dataUrl">Data URL</option><option value="url">图片 URL</option></select></label>`,
    `<div style="margin-top:6px"><input id="svgUrl" data-opt="svgRenderUrl" style="${UI_INPUT};width:100%;box-sizing:border-box" placeholder="图片 URL（渲染方式为图片 URL 时填写）" /></div>`,
    '</div>',
    UI_EDITOR_PARAM_PANEL
].join('');

// HCML 文件专属：映射库模式 + 本地映射管理 + 通用编辑器参数。
// 第二十轮：云端映射库不显示“添加/修改”入口；本地映射库提供“修改映射库”按钮，
// 点击后展开完整映射列表，可修改、删除（含内置默认映射）与添加映射。
const UI_HCML_BTN = 'border:1px solid var(--sr-border,#bbb);border-radius:6px;padding:4px 10px;margin:2px;cursor:pointer;background:var(--sr-accent,#4d97ff);color:#fff';
const UI_HTML_HCML = [
    `<div style="${UI_CARD}">`,
    '<div style="font-weight:700;margin-bottom:6px">本文件 · HCML 映射库</div>',
    `<label style="${UI_ROW}"><span>映射库</span><select id="hcMapMode" data-opt="hcmlMapMode" style="${UI_SEL}" onchange="api.setHcmlMapMode(this.value)"><option value="network">云端映射库</option><option value="local">本地映射库</option></select></label>`,
    // 云端映射库：仅提示，不显示任何添加/修改入口
    '<div id="hcCloudHint" data-hc-cloud style="opacity:.7;font-size:12px;margin-top:6px">云端映射库：转换由网络服务完成，无需管理映射。</div>',
    // 本地映射库：修改映射库按钮 + 可展开的映射管理区
    '<div id="hcLocalBox" data-hc-local style="display:none;margin-top:8px">',
    `<button id="hcEditBtn" style="${UI_HCML_BTN}" onclick="api.toggleHcmlMapEditor()">修改映射库</button>`,
    '<div id="hcEditor" data-hc-editor style="display:none;margin-top:8px">',
    '<div style="opacity:.7;font-size:12px;margin-bottom:6px">列出全部本地映射（含内置默认），可直接修改或删除，也可在下方添加。</div>',
    '<div id="hcMaps" data-map-list style="margin-bottom:6px"></div>',
    `<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center">`,
    `<input id="hcTag" style="${UI_INPUT};flex:1;min-width:90px" placeholder="中文标签，如 按钮" />`,
    `<input id="hcHtml" style="${UI_INPUT};flex:1;min-width:90px" placeholder="HTML 标签，如 button" />`,
    `<button style="${UI_HCML_BTN}" onclick="api.addLocalMap(document.getElementById('hcTag').value, document.getElementById('hcHtml').value)">添加映射</button>`,
    '</div>',
    `<button style="${UI_HCML_BTN};margin-top:6px;opacity:.85" onclick="api.resetLocalMaps()">恢复默认映射</button>`,
    '</div>',
    '</div>',
    '</div>',
    UI_EDITOR_PARAM_PANEL
].join('');

// 其他扩展名：仅通用编辑器参数面板。
const UI_HTML_GENERIC = UI_EDITOR_PARAM_PANEL;


// 各默认格式专属参数面板：通用编辑器参数 + 该格式独有设置（都存 uiState[ext]）。
const uiSelectRow = (label, dataOpt, onchange, options) =>
    `<label style="${UI_ROW}"><span>${label}</span><select data-opt="${dataOpt}" style="${UI_SEL}" onchange="${onchange}">${options}</select></label>`;

const UI_HTML_JSON = [
    `<div style="${UI_CARD}">`,
    '<div style="font-weight:700;margin-bottom:6px">本文件 · JSON 专属</div>',
    uiSelectRow('格式化缩进', 'jsonIndent', "api.setExtParam('jsonIndent', Number(this.value))",
        '<option value="2">2 空格</option><option value="4">4 空格</option>'),
    '<div style="opacity:.7;font-size:12px;margin-top:6px">作用于本文件「格式化」按钮与 JSON 文件打开时的缩进。</div>',
    '</div>',
    UI_EDITOR_PARAM_PANEL
].join('');

const UI_HTML_MD = [
    `<div style="${UI_CARD}">`,
    '<div style="font-weight:700;margin-bottom:6px">本文件 · Markdown 专属</div>',
    uiSelectRow('预览正文字号', 'mdFontScale', "api.setExtParam('mdFontScale', Number(this.value))",
        '<option value="80">80%</option><option value="100">100%</option><option value="120">120%</option><option value="140">140%</option>'),
    '<div style="opacity:.7;font-size:12px;margin-top:6px">仅影响本文件的 Markdown 预览正文字号。</div>',
    '</div>',
    UI_EDITOR_PARAM_PANEL
].join('');

const UI_HTML_HTML = [
    `<div style="${UI_CARD}">`,
    '<div style="font-weight:700;margin-bottom:6px">本文件 · HTML 专属</div>',
    '<div style="opacity:.75;font-size:12px">网页文件在预览模式下由 iframe 渲染，可配合下方编辑器参数调整编辑体验。</div>',
    '</div>',
    UI_EDITOR_PARAM_PANEL
].join('');

const UI_HTML_RJF = [
    `<div style="${UI_CARD}">`,
    '<div style="font-weight:700;margin-bottom:6px">本文件 · 流程图专属</div>',
    '<div style="opacity:.75;font-size:12px">RJF 流程图文件使用编辑 / 预览 / 编辑+预览三种模式，可在编辑器顶部切换。</div>',
    '</div>',
    UI_EDITOR_PARAM_PANEL
].join('');

const UI_HTML_FRACTCH = [
    `<div style="${UI_CARD}">`,
    '<div style="font-weight:700;margin-bottom:6px">本文件 · FRACTCH 专属</div>',
    '<div style="opacity:.75;font-size:12px">FRACTCH 代码文件通过编辑器顶部的「检查 / 应用 / 运行」按钮作用于积木工作区。</div>',
    '</div>',
    UI_EDITOR_PARAM_PANEL
].join('');



// 内置扩展名默认模板。labelId / descId 对应 super-refactor-modal.jsx 中的 message id。
// editorButtons 现在是「真代码按钮」：action:'code' + code 是一段 JS，运行时注入受控 api 执行。
const DEFAULT_EXTENSIONS = [
    {
        ext: 'svg', label: 'SVG', labelId: 'mw.superRefactor.ext.svg',
        desc: '可预览的矢量图形', descId: 'mw.superRefactor.ext.svgDesc',
        enabled: true, icon: {kind: 'default', value: ''},
        defaultName: 'image',
        defaultContent: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">\n  <rect x="10" y="10" width="80" height="80" fill="var(--looks-secondary, #4d97ff)"/>\n</svg>\n',
        editorButtons: [
            {id: 'preview', label: '预览', labelId: 'mw.superRefactor.act.preview', action: 'code', code: 'api.toggleViewMode();'}
        ],
        uiHtml: UI_HTML_SVG, pluginItems: []
    },
    {
        ext: 'json', label: 'JSON', labelId: 'mw.superRefactor.ext.json',
        desc: '项目数据 / 通用数据文件', descId: 'mw.superRefactor.ext.jsonDesc',
        enabled: true, icon: {kind: 'default', value: ''},
        defaultName: 'data', defaultContent: '{}',
        editorButtons: [
            {id: 'format', label: '格式化', labelId: 'mw.superRefactor.act.format', action: 'code', code: 'api.format();'},
            {id: 'copy', label: '复制', labelId: 'mw.superRefactor.act.copy', action: 'code', code: 'api.copy();'},
            {id: 'clear', label: '清空', labelId: 'mw.superRefactor.act.clear', action: 'code', code: 'api.clearContent();'}
        ],
        uiHtml: UI_HTML_JSON, pluginItems: []
    },
    {
        ext: 'md', label: 'Markdown', labelId: 'mw.superRefactor.ext.md',
        desc: '带预览的文档', descId: 'mw.superRefactor.ext.mdDesc',
        enabled: true, icon: {kind: 'default', value: ''},
        defaultName: 'readme', defaultContent: '# 标题\n\n在这里编写文档。\n',
        editorButtons: [
            {id: 'preview', label: '预览', labelId: 'mw.superRefactor.act.preview', action: 'code', code: 'api.toggleViewMode();'}
        ],
        uiHtml: UI_HTML_MD, pluginItems: []
    },
    {
        ext: 'rjf', label: 'Remix Jit Flowchart', labelId: 'mw.superRefactor.ext.rjf',
        desc: '可预览的流程图描述文件', descId: 'mw.superRefactor.ext.rjfDesc',
        enabled: true, icon: {kind: 'default', value: ''},
        defaultName: 'flow', defaultContent: '',
        editorButtons: [
            {id: 'preview', label: '预览', labelId: 'mw.superRefactor.act.preview', action: 'code', code: 'api.toggleViewMode();'}
        ],
        uiHtml: UI_HTML_RJF, pluginItems: []
    },
    {
        ext: 'fractch', label: 'FRACTCH', labelId: 'mw.superRefactor.ext.fractch',
        desc: '代码模式：可检查 / 应用到积木', descId: 'mw.superRefactor.ext.fractchDesc',
        enabled: true, icon: {kind: 'default', value: ''},
        defaultName: 'main', defaultContent: 'when flag {\n  say "Hello from FRACTCH!";\n}\n',
        editorButtons: [
            {id: 'check', label: '检查', labelId: 'mw.superRefactor.ext.fractch.btnCheck', action: 'check', payload: ''},
            {id: 'apply', label: '应用', labelId: 'mw.superRefactor.ext.fractch.btnApply', action: 'apply', payload: ''},
            {id: 'run', label: '运行', labelId: 'mw.superRefactor.ext.fractch.btnRun', action: 'run', payload: ''}
        ],
        uiHtml: UI_HTML_FRACTCH,
        pluginItems: [
            {
                id: 'snippet', label: '插入代码片段', labelId: 'mw.superRefactor.ext.fractch.pluginSnippet',
                params: [
                    {key: 'text', label: '代码内容', labelId: 'mw.superRefactor.ext.fractch.paramText', type: 'text', default: 'say "你好";'},
                    {key: 'newline', label: '末尾换行', labelId: 'mw.superRefactor.ext.fractch.paramNewline', type: 'checkbox', default: true}
                ]
            }
        ]
    },
    {
        ext: 'html', label: 'HTML', labelId: 'mw.superRefactor.ext.html',
        desc: '可在 iframe 中预览的网页', descId: 'mw.superRefactor.ext.htmlDesc',
        enabled: true, icon: {kind: 'default', value: ''},
        defaultName: 'index',
        defaultContent: '<!DOCTYPE html>\n<html lang="zh-CN">\n<head><meta charset="UTF-8"><title>新网页</title></head>\n<body><h1>你好，世界！</h1></body>\n</html>\n',
        editorButtons: [
            {id: 'preview', label: '预览', labelId: 'mw.superRefactor.act.preview', action: 'code', code: 'api.toggleViewMode();'}
        ],
        uiHtml: UI_HTML_HTML, pluginItems: []
    },
    {
        ext: 'hcml', label: 'HCML', labelId: 'mw.superRefactor.ext.hcml',
        desc: '用中文标签编写的网页', descId: 'mw.superRefactor.ext.hcmlDesc',
        enabled: true, icon: {kind: 'default', value: ''},
        defaultName: 'index',
        defaultContent: '<超文本标记语言文档>\n  <头部><标题>新网页</标题></头部>\n  <主体><一级标题>你好，世界！</一级标题></主体>\n</超文本标记语言文档>\n',
        editorButtons: [
            {id: 'preview', label: '预览', labelId: 'mw.superRefactor.act.preview', action: 'code', code: 'api.toggleViewMode();'}
        ],
        uiHtml: UI_HTML_HCML, pluginItems: []
    }
];

// 图标预设（外观页一键套用的一组 emoji 图标）
const ICON_PRESETS = [
    {
        id: 'emoji-classic',
        label: '经典表情',
        labelId: 'mw.superRefactor.iconPreset.emojiClassic',
        icons: {
            svg: {kind: 'emoji', value: '🖼️'},
            json: {kind: 'emoji', value: '📦'},
            md: {kind: 'emoji', value: '📝'},
            rjf: {kind: 'emoji', value: '🔀'},
            fractch: {kind: 'emoji', value: '🟩'},
            html: {kind: 'emoji', value: '🌐'},
            hcml: {kind: 'emoji', value: '🇨🇳'}
        }
    },
    {
        id: 'emoji-color',
        label: '彩色方块',
        labelId: 'mw.superRefactor.iconPreset.emojiColor',
        icons: {
            svg: {kind: 'emoji', value: '🟧'},
            json: {kind: 'emoji', value: '🟦'},
            md: {kind: 'emoji', value: '🟨'},
            rjf: {kind: 'emoji', value: '🟪'},
            fractch: {kind: 'emoji', value: '🟩'},
            html: {kind: 'emoji', value: '🟥'},
            hcml: {kind: 'emoji', value: '🟫'}
        }
    },
    {
        id: 'system',
        label: '系统默认',
        labelId: 'mw.superRefactor.iconPreset.system',
        icons: {}
    }
];

// CSS 预设：每个都是一段可直接粘贴到自定义 CSS 的样式
const CSS_PRESETS = [
    {
        id: 'none',
        label: '无（默认主题）',
        labelId: 'mw.superRefactor.cssPreset.none',
        css: ''
    },
    {
        id: 'compact',
        label: '紧凑布局',
        labelId: 'mw.superRefactor.cssPreset.compact',
        css: '.super-refactor-root { padding: 8px 12px !important; }\n.sr-row { padding: 3px 8px !important; }\n.sr-editor-head { min-height: 30px !important; }'
    },
    {
        id: 'rounded',
        label: '圆角柔和',
        labelId: 'mw.superRefactor.cssPreset.rounded',
        css: '.super-refactor-root button, .super-refactor-root input, .super-refactor-root select { border-radius: 10px !important; }\n.sr-row { border-radius: 10px !important; }'
    },
    {
        id: 'high-contrast',
        label: '高对比边框',
        labelId: 'mw.superRefactor.cssPreset.highContrast',
        css: '.sr-row, .super-refactor-root input, .super-refactor-root select { border: 1px solid var(--sr-accent) !important; }\n.sr-row.sr-selected { outline: 2px solid var(--sr-accent); }'
    },
    {
        id: 'hide-tree',
        label: '平铺文件列表',
        labelId: 'mw.superRefactor.cssPreset.hideTree',
        css: '.sr-folder-row { display: none !important; }'
    }
];

// ---- 纯代码配置预设 ----
// 每个预设直接给出一段「真代码按钮」定义。kind:
//   single   → 插入单个按钮（button 字段）
//   group    → 一次插入多个按钮（buttons 数组）
//   dropdown → 插入一个「下拉框」按钮（button 带 options，运行时渲染成 select）
// 文案的 l10n descriptor 在 super-refactor-modal.jsx 中按 labelId 引用。
const BUTTON_PRESETS = [
    {
        id: 'previewPair', label: '预览 + 代码（两个按钮）', labelId: 'mw.superRefactor.preset.previewPair',
        kind: 'group',
        buttons: [
            {id: 'preview', label: '预览', labelId: 'mw.superRefactor.act.preview', action: 'code', code: 'api.setViewMode("preview");'},
            {id: 'code', label: '代码', labelId: 'mw.superRefactor.act.code', action: 'code', code: 'api.setViewMode("code");'}
        ]
    },
    {
        id: 'toolbarTrio', label: '格式化 / 复制 / 清空（三个按钮）', labelId: 'mw.superRefactor.preset.toolbarTrio',
        kind: 'group',
        buttons: [
            {id: 'format', label: '格式化', labelId: 'mw.superRefactor.act.format', action: 'code', code: 'api.format();'},
            {id: 'copy', label: '复制', labelId: 'mw.superRefactor.act.copy', action: 'code', code: 'api.copy();'},
            {id: 'clear', label: '清空', labelId: 'mw.superRefactor.act.clear', action: 'code', code: 'api.clearContent();'}
        ]
    },
    {
        id: 'viewDropdown', label: '视图下拉框（下拉示例）', labelId: 'mw.superRefactor.preset.viewDropdown',
        kind: 'dropdown',
        button: {
            id: 'viewSelect', label: '视图', labelId: 'mw.superRefactor.act.view', action: 'dropdown',
            options: [
                {label: '代码', value: 'api.setViewMode("code");'},
                {label: '预览', value: 'api.setViewMode("preview");'}
            ]
        }
    },
    {
        id: 'sourceDropdown', label: 'SVG 渲染源下拉框', labelId: 'mw.superRefactor.preset.sourceDropdown',
        kind: 'dropdown',
        button: {
            id: 'sourceSelect', label: '渲染源', labelId: 'mw.superRefactor.act.renderSource', action: 'dropdown',
            options: [
                {label: '内联 SVG', value: 'api.setSvgRenderSource("inline");'},
                {label: 'Data URL', value: 'api.setSvgRenderSource("dataUrl");'},
                {label: '图片 URL', value: 'api.setSvgRenderSource("url");'}
            ]
        }
    },
    {
        id: 'insert', label: '插入代码', labelId: 'mw.superRefactor.preset.btnInsert',
        kind: 'single',
        button: {id: 'insert', label: '插入代码', labelId: 'mw.superRefactor.preset.btnInsert', action: 'insert', payload: 'say "你好";'}
    },
    {
        id: 'clear', label: '清空内容', labelId: 'mw.superRefactor.preset.btnClear',
        kind: 'single',
        button: {id: 'clear', label: '清空', labelId: 'mw.superRefactor.act.clear', action: 'code', code: 'api.clearContent();'}
    }
];

// 弹窗式插件项（带参数），保留兼容。
const DIALOG_PRESETS = [
    {
        id: 'textDialog', label: '文本输入弹窗', labelId: 'mw.superRefactor.preset.dlgText',
        params: [{key: 'text', label: '内容', labelId: 'mw.superRefactor.preset.paramText', type: 'text', default: 'say "你好";'}]
    },
    {
        id: 'confirmDialog', label: '确认弹窗', labelId: 'mw.superRefactor.preset.dlgConfirm',
        params: [{key: 'confirm', label: '确认', labelId: 'mw.superRefactor.preset.paramConfirm', type: 'checkbox', default: true}]
    },
    {
        id: 'numberDialog', label: '数值弹窗', labelId: 'mw.superRefactor.preset.dlgNumber',
        params: [{key: 'count', label: '数量', labelId: 'mw.superRefactor.preset.paramCount', type: 'number', default: 10}]
    },
    {
        id: 'snippetDialog', label: '代码片段弹窗', labelId: 'mw.superRefactor.preset.dlgSnippet',
        params: [
            {key: 'text', label: '代码', labelId: 'mw.superRefactor.preset.paramText', type: 'text', default: 'say "你好";'},
            {key: 'newline', label: '末尾换行', labelId: 'mw.superRefactor.preset.paramNewline', type: 'checkbox', default: true}
        ]
    }
];

// 界面代码预设：整段 H5（含调用 api 的交互按钮），选中即填入界面代码框。
const PREVIEW_PRESETS = [
    {id: 'svgSource', label: 'SVG 渲染源切换', labelId: 'mw.superRefactor.preset.uiSvg', html: UI_HTML_SVG},
    {id: 'hcmlMaps', label: 'HCML 映射库 + 本地映射', labelId: 'mw.superRefactor.preset.uiHcml', html: UI_HTML_HCML},
    {id: 'genericTools', label: '编辑器参数面板', labelId: 'mw.superRefactor.preset.uiTools', html: UI_HTML_GENERIC},
    {id: 'jsonPanel', label: 'JSON 专属参数面板', labelId: 'mw.superRefactor.preset.uiJson', html: UI_HTML_JSON},
    {id: 'mdPanel', label: 'Markdown 专属参数面板', labelId: 'mw.superRefactor.preset.uiMd', html: UI_HTML_MD},
    {id: 'htmlCard', label: 'HTML 卡片', labelId: 'mw.superRefactor.preset.previewCard',
        html: '<div style="padding:12px;border:1px solid var(--sr-border,#ccc);border-radius:8px">预览内容</div>'},
    {id: 'image', label: '图片预览', labelId: 'mw.superRefactor.preset.previewImage',
        html: '<img alt="preview" style="max-width:100%" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'/%3E" />'},
    {id: 'table', label: '表格预览', labelId: 'mw.superRefactor.preset.previewTable',
        html: '<table border="1" cellpadding="6"><tr><th>列</th></tr><tr><td>值</td></tr></table>'},
    {id: 'markdown', label: 'Markdown 预览', labelId: 'mw.superRefactor.preset.previewMarkdown',
        html: '<h1>标题</h1><p>在这里编写文档。</p>'},
    {id: 'flow', label: '流程图预览', labelId: 'mw.superRefactor.preset.previewFlow',
        html: '<div style="display:flex;gap:8px;align-items:center"><span>开始</span><span>→</span><span>结束</span></div>'}
];

const clone = value => JSON.parse(JSON.stringify(value));

const defaultConfig = () => ({
    customCss: '',
    cssPreset: 'none',
    extensionIcons: {},
    iconPreset: '',
    extensions: clone(DEFAULT_EXTENSIONS),
    // 运行时 UI 状态（按扩展名）：svg 渲染源、hcml 映射库模式与本地映射表
    uiState: {},
    pluginParams: {}
});

// 默认运行时 UI 状态：给每个内置扩展名一套初始界面状态。
const defaultUiStateFor = ext => {
    if (ext === 'svg') return {svgRenderSource: 'inline', svgRenderUrl: ''};
    if (ext === 'hcml') return {hcmlMapMode: 'network', hcmlLocalMaps: []};
    // 各格式专属参数默认值（按扩展名隔离存于 uiState[ext]）
    if (ext === 'json') return {jsonIndent: 2};
    if (ext === 'md') return {mdFontScale: 100};
    return {};
};

// 合并默认值，保证升级 / 缺字段时结构完整
const normalizeConfig = (raw) => {
    const base = defaultConfig();
    if (!raw || typeof raw !== 'object') return base;
    const out = Object.assign({}, base, raw);
    out.extensionIcons = (raw.extensionIcons && typeof raw.extensionIcons === 'object') ? raw.extensionIcons : {};
    out.pluginParams = (raw.pluginParams && typeof raw.pluginParams === 'object') ? raw.pluginParams : {};
    out.uiState = (raw.uiState && typeof raw.uiState === 'object') ? raw.uiState : {};
    // 扩展名列表：保留用户自定义顺序与字段，补齐缺省字段
    if (Array.isArray(raw.extensions)) {
        out.extensions = raw.extensions.map(item => {
            const merged = Object.assign({}, item);
            if (!merged.icon || typeof merged.icon !== 'object') merged.icon = iconDefault();
            if (!Array.isArray(merged.editorButtons)) merged.editorButtons = [];
            if (!Array.isArray(merged.pluginItems)) merged.pluginItems = [];
            if (typeof merged.uiHtml !== 'string') merged.uiHtml = '';
            // 自定义代码块：{id, name, language, code}，文件打开编辑时按语言自动运行
            if (!Array.isArray(merged.customCodes)) merged.customCodes = [];
            // 默认按钮 / 界面代码回填：仅对内置扩展名、且当前为空的字段生效，
            // 不覆盖用户已编辑的内容（用 _uiVersion 标记回填版本）。
            const builtIn = DEFAULT_EXTENSIONS.find(d => d.ext === merged.ext);
            if (builtIn && (raw._uiVersion || 0) < DEFAULTS_VERSION) {
                // 默认扩展名的按钮完全由默认代码定义；升级时整体替换，确保 api 按钮真实可用、
                // 且每个默认扩展名只有它本来的那一个按钮（如 HTML 仅「预览」）。
                if (builtIn.editorButtons) {
                    merged.editorButtons = clone(builtIn.editorButtons);
                }
                // 默认界面代码改为“针对本文件的编辑器参数面板”，随版本整体刷新，
                // 让旧配置也能看到新版参数面板（用户自定义扩展名不受影响）。
                if (builtIn.uiHtml) {
                    merged.uiHtml = builtIn.uiHtml;
                }
            }
            return merged;
        });
        out._uiVersion = DEFAULTS_VERSION;
    }
    return out;
};

// 取某扩展名的运行时 UI 状态（含默认值），写入时整体回写 uiState。
const getUiState = (config, ext) => {
    const all = (config && config.uiState) || {};
    return Object.assign({}, defaultUiStateFor(ext), all[ext] || {});
};

const loadConfig = () => {
    try {
        const raw = localStorage.getItem(CONFIG_KEY);
        if (!raw) return defaultConfig();
        return normalizeConfig(JSON.parse(raw));
    } catch (e) {
        return defaultConfig();
    }
};

const saveConfig = config => {
    try {
        localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
        return true;
    } catch (e) {
        return false;
    }
};

const findExtension = (config, ext) =>
    (config.extensions || []).find(item => item.ext === ext);

const iconCssValue = icon => {
    if (!icon || icon.kind === 'default') return null;
    if (icon.kind === 'emoji') return {kind: 'emoji', value: icon.value};
    if (icon.kind === 'url' && icon.value) return {kind: 'url', value: icon.value};
    return null;
};

// 把一个扩展名对象序列化为可编辑的“纯代码”文本（JSON）。
// 用户可在设置面板里直接改这段文本，再点“全部应用”批量写回。
const extToCode = ext => {
    const clean = {
        ext: ext.ext,
        label: ext.label || '',
        desc: ext.desc || '',
        enabled: ext.enabled !== false,
        defaultName: ext.defaultName || '',
        defaultContent: ext.defaultContent || '',
        uiHtml: ext.uiHtml || '',
        editorButtons: ext.editorButtons || [],
        pluginItems: ext.pluginItems || []
    };
    try { return JSON.stringify(clean, null, 2); } catch (e) { return '{}'; }
};

// 解析“纯代码”文本为扩展名对象。返回 {ok, value, error}。
// 宽容处理：缺字段用默认值补齐，只要求合法 JSON 对象且 ext 存在。
const codeToExt = (code, fallbackExt) => {
    let parsed;
    try {
        parsed = JSON.parse(code);
    } catch (e) {
        return {ok: false, error: e && e.message ? e.message : String(e)};
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {ok: false, error: 'NOT_OBJECT'};
    }
    const ext = String(parsed.ext || fallbackExt || '').trim().toLowerCase().replace(/^\./, '').replace(/[^a-z0-9_-]/g, '');
    if (!ext) return {ok: false, error: 'NO_EXT'};
    const value = Object.assign({}, parsed, {
        ext,
        enabled: parsed.enabled !== false,
        uiHtml: typeof parsed.uiHtml === 'string' ? parsed.uiHtml : '',
        editorButtons: Array.isArray(parsed.editorButtons) ? parsed.editorButtons : [],
        pluginItems: Array.isArray(parsed.pluginItems) ? parsed.pluginItems : [],
        icon: (parsed.icon && typeof parsed.icon === 'object') ? parsed.icon : iconDefault()
    });
    return {ok: true, value};
};

export {
    CONFIG_KEY,
    DEFAULT_EXTENSIONS,
    ICON_PRESETS,
    CSS_PRESETS,
    BUTTON_PRESETS,
    DIALOG_PRESETS,
    PREVIEW_PRESETS,
    defaultConfig,
    normalizeConfig,
    loadConfig,
    saveConfig,
    findExtension,
    iconCssValue,
    iconDefault,
    getUiState,
    extToCode,
    codeToExt
};
