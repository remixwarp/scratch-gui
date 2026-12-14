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

// 图标：kind = default | emoji | url
const iconDefault = () => ({kind: 'default', value: ''});

// 内置扩展名默认模板。labelId / descId 对应 super-refactor-modal.jsx 中的 message id。
const DEFAULT_EXTENSIONS = [
    {
        ext: 'svg',
        label: 'SVG',
        labelId: 'mw.superRefactor.ext.svg',
        desc: '可预览的矢量图形',
        descId: 'mw.superRefactor.ext.svgDesc',
        enabled: true,
        icon: {kind: 'default', value: ''},
        defaultName: 'image',
        defaultContent: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">\n  <rect x="10" y="10" width="80" height="80" fill="var(--looks-secondary, #4d97ff)"/>\n</svg>\n',
        editorButtons: [],
        pluginItems: []
    },
    {
        ext: 'json',
        label: 'JSON',
        labelId: 'mw.superRefactor.ext.json',
        desc: '项目数据 / 通用数据文件',
        descId: 'mw.superRefactor.ext.jsonDesc',
        enabled: true,
        icon: {kind: 'default', value: ''},
        defaultName: 'data',
        defaultContent: '{}',
        editorButtons: [],
        pluginItems: []
    },
    {
        ext: 'md',
        label: 'Markdown',
        labelId: 'mw.superRefactor.ext.md',
        desc: '带预览的文档',
        descId: 'mw.superRefactor.ext.mdDesc',
        enabled: true,
        icon: {kind: 'default', value: ''},
        defaultName: 'readme',
        defaultContent: '# 标题\n\n在这里编写文档。\n',
        editorButtons: [],
        pluginItems: []
    },
    {
        ext: 'rjf',
        label: 'Remix Jit Flowchart',
        labelId: 'mw.superRefactor.ext.rjf',
        desc: '可预览的流程图描述文件',
        descId: 'mw.superRefactor.ext.rjfDesc',
        enabled: true,
        icon: {kind: 'default', value: ''},
        defaultName: 'flow',
        defaultContent: '',
        editorButtons: [],
        pluginItems: []
    },
    {
        ext: 'fractch',
        label: 'FRACTCH',
        labelId: 'mw.superRefactor.ext.fractch',
        desc: '代码模式：可检查 / 应用到积木',
        descId: 'mw.superRefactor.ext.fractchDesc',
        enabled: true,
        icon: {kind: 'default', value: ''},
        defaultName: 'main',
        defaultContent: 'when flag {\n  say "Hello from FRACTCH!";\n}\n',
        editorButtons: [
            {id: 'check', label: '检查', labelId: 'mw.superRefactor.ext.fractch.btnCheck', action: 'check', payload: ''},
            {id: 'apply', label: '应用', labelId: 'mw.superRefactor.ext.fractch.btnApply', action: 'apply', payload: ''},
            {id: 'run', label: '运行', labelId: 'mw.superRefactor.ext.fractch.btnRun', action: 'run', payload: ''}
        ],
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
        ext: 'html',
        label: 'HTML',
        labelId: 'mw.superRefactor.ext.html',
        desc: '可在 iframe 中预览的网页',
        descId: 'mw.superRefactor.ext.htmlDesc',
        enabled: true,
        icon: {kind: 'default', value: ''},
        defaultName: 'index',
        defaultContent: '<!DOCTYPE html>\n<html lang="zh-CN">\n<head><meta charset="UTF-8"><title>新网页</title></head>\n<body><h1>你好，世界！</h1></body>\n</html>\n',
        editorButtons: [],
        pluginItems: []
    },
    {
        ext: 'hcml',
        label: 'HCML',
        labelId: 'mw.superRefactor.ext.hcml',
        desc: '用中文标签编写的网页',
        descId: 'mw.superRefactor.ext.hcmlDesc',
        enabled: true,
        icon: {kind: 'default', value: ''},
        defaultName: 'index',
        defaultContent: '<超文本标记语言文档>\n  <头部><标题>新网页</标题></头部>\n  <主体><一级标题>你好，世界！</一级标题></主体>\n</超文本标记语言文档>\n',
        editorButtons: [],
        pluginItems: []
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

const clone = value => JSON.parse(JSON.stringify(value));

const defaultConfig = () => ({
    customCss: '',
    cssPreset: 'none',
    extensionIcons: {},
    iconPreset: '',
    extensions: clone(DEFAULT_EXTENSIONS),
    pluginParams: {}
});

// 合并默认值，保证升级 / 缺字段时结构完整
const normalizeConfig = (raw) => {
    const base = defaultConfig();
    if (!raw || typeof raw !== 'object') return base;
    const out = Object.assign({}, base, raw);
    out.extensionIcons = (raw.extensionIcons && typeof raw.extensionIcons === 'object') ? raw.extensionIcons : {};
    out.pluginParams = (raw.pluginParams && typeof raw.pluginParams === 'object') ? raw.pluginParams : {};
    // 扩展名列表：保留用户自定义顺序与字段，补齐缺省字段
    if (Array.isArray(raw.extensions)) {
        out.extensions = raw.extensions.map(item => {
            const merged = Object.assign({}, item);
            if (!merged.icon || typeof merged.icon !== 'object') merged.icon = iconDefault();
            if (!Array.isArray(merged.editorButtons)) merged.editorButtons = [];
            if (!Array.isArray(merged.pluginItems)) merged.pluginItems = [];
            return merged;
        });
    }
    return out;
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

export {
    CONFIG_KEY,
    DEFAULT_EXTENSIONS,
    ICON_PRESETS,
    CSS_PRESETS,
    defaultConfig,
    normalizeConfig,
    loadConfig,
    saveConfig,
    findExtension,
    iconCssValue,
    iconDefault
};
