export default {
    name: '02Agent',
    description: '02A 政策插件：基于 Gandi IDE AI assistant 二次开发的 AI 助手，可编写 Scratch 代码（使用编辑器窗口引擎）',
    credits: [
        {
            name: '白猫@CCW',
            link: 'https://www.ccw.site/student/6173f57f48cf8f4796fc860e'
        },
        {
            name: '酷可@CCW',
            link: 'https://www.ccw.site/student/610b508176415b2f27e0f851'
        },
        {
            name: 'PPN-design',
            link: 'https://github.com/ddguan2010/'
        }
    ],
    tags: ['editor', 'codeEditor'],
    enabledByDefault: true,
    userscripts: [
        {
            url: 'userscript.js',
            matches: ['projects']
        }
    ]
};
