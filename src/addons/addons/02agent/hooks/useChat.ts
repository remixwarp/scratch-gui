import { useEffect, useRef, useState } from "react";
import { FlattenedAgent, Attachment, ChatMessage, ChatStats, TokenUsage } from "../types";
import { AITools, measureAsync, measureSync } from "../tools";
import { scratchToolSchemas, rwExecToolSchema } from "../toolSchemas";
import { getProviderAdapter, isProviderImplemented } from "../providerAdapters";
import { callAITool, isSmallModelMode, MAX_SMALL_MODEL_OUTPUT_CHARS, MUTATING_TOOLS, normalizeRWCommand } from "../toolRuntime";

interface UseChatOptions {
    messages: ChatMessage[];
    currentAgent: FlattenedAgent | null;
    updateSessionMessages: (newMessages: ChatMessage[], targetSessionId?: string) => string;
    appendSessionSnapshot: (
        snapshot: {
            messageId: string;
            projectJson: string;
            attachments: Attachment[];
            inputText: string;
            createdAt: number;
        },
        targetSessionId?: string,
    ) => void;
    enableReasoning: boolean;
    planMode: boolean;
    vm: any;
}

const createMessageId = () => `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const STREAM_UPDATE_INTERVAL_MS = 50;
const MAX_REQUEST_USER_TURNS = 16;
const MAX_REQUEST_CHARS = 120000;
const MAX_TOOL_RESULT_CHARS = 24000;
const MAX_ATTACHMENT_TEXT_CHARS = 48000;
const MAX_TOOL_ROUNDS = 8;
const TOOLS_UNSUPPORTED_AGENTS = new Set<string>();
const MAX_MARKDOWN_ROUNDS = 8;
const MAX_MARKDOWN_COMMANDS_PER_TURN = 12;
// 10B 级小模型：每轮只执行 1 条命令、缩短上下文与回灌，避免因一次输出多条依赖命令而失败。
const MAX_SMALL_MODEL_MARKDOWN_ROUNDS = 24;
const MAX_SMALL_MODEL_COMMANDS_PER_TURN = 1;
const MAX_SMALL_MODEL_REQUEST_CHARS = 24000;
const MAX_SMALL_MODEL_USER_TURNS = 6;

const RW_KNOWN_HEADS = /^(?:rw\s+)?(?:open|index|cd|tree|target|read|edit|seg|val|save|search|status|diff|undo|help|ls|cat|list|targets|sprites|segs|segments|use|saveall)\b/i;

// 纯 chat（不支持工具调用）模型按 ```rw 代码块输出 rw 命令，这里提取并逐条执行。
// 小模型常把一条带 XML 的命令写成多行：连续的非命令续行会拼回上一条命令。
const extractRWCommands = (text: string, smallModelMode = false): string[] => {
    const commands: string[] = [];
    const seen = new Set<string>();
    const pushCommand = (raw: string) => {
        const command = normalizeRWCommand(raw);
        if (command && !seen.has(command)) {
            seen.add(command);
            commands.push(command);
        }
    };
    const collectLines = (body: string, acceptBare: boolean) => {
        const lines = String(body || "")
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(line => line && !line.startsWith("#") && !line.startsWith("//"));
        for (const line of lines) {
            const isCommandStart = /^rw\s+/i.test(line) || (acceptBare && RW_KNOWN_HEADS.test(line));
            if (isCommandStart) {
                pushCommand(line);
            } else if (smallModelMode && commands.length > 0 && !/^```/.test(line)) {
                // 小模型 XML 续行：拼接到上一条命令（如 rw seg replace 3 <xml ...> 跨行）
                commands[commands.length - 1] = normalizeRWCommand(
                    `${commands[commands.length - 1]} ${line}`,
                );
            }
        }
    };

    const rawText = String(text || "");
    const fenceRe = /```([a-zA-Z0-9_-]*)\s*\n([\s\S]*?)```/g;
    let match: RegExpExecArray | null;
    let foundFence = false;
    while ((match = fenceRe.exec(rawText)) !== null) {
        const lang = (match[1] || "").toLowerCase();
        if (lang === "rw" || lang === "rwcmd" || lang === "rw-command") {
            foundFence = true;
            collectLines(match[2], true);
        } else if (lang === "" || lang === "bash" || lang === "sh" || lang === "shell" || lang === "text") {
            const body = String(match[2] || "");
            if (/^rw\s+/im.test(body) || (smallModelMode && RW_KNOWN_HEADS.test(body.trim()))) {
                foundFence = true;
                collectLines(body, lang === "");
            }
        }
    }
    // 小模型兜底：没写代码块时，若整条回复就是单行 rw 命令，也直接执行。
    if (!foundFence && smallModelMode) {
        const bare = rawText.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        if (bare.length === 1 && /^rw\s+/i.test(bare[0])) pushCommand(bare[0]);
    }
    const limit = smallModelMode ? MAX_SMALL_MODEL_COMMANDS_PER_TURN : MAX_MARKDOWN_COMMANDS_PER_TURN;
    return commands.slice(0, limit);
};
const MAX_PLAN_TOOL_ROUNDS = 12;

const estimateTokensFromText = (text: string) => {
    if (!text) return 0;
    const cjkCount = text.match(/[\u3400-\u9fff\uf900-\ufaff]/g)?.length || 0;
    const otherCount = Math.max(0, text.length - cjkCount);
    return Math.ceil(cjkCount + otherCount / 4);
};

const getCacheHitPercent = (usage: TokenUsage | undefined) => {
    if (usage?.cacheReadTokens === undefined || !usage.inputTokens || usage.inputTokens <= 0) return undefined;
    return Math.min(100, Math.round((usage.cacheReadTokens / usage.inputTokens) * 1000) / 10);
};

const hasValidToolCallShape = (toolCall: NonNullable<ChatMessage["tool_calls"]>[number]) =>
    Boolean(toolCall?.id && toolCall?.function?.name && typeof toolCall?.function?.arguments === "string");

const stripToolCalls = (message: ChatMessage): ChatMessage => {
    const { tool_calls, anthropic_content_blocks, ...rest } = message;
    const safeAnthropicBlocks = anthropic_content_blocks?.filter((block) => block.type !== "tool_use");
    if (safeAnthropicBlocks?.length) {
        return { ...rest, anthropic_content_blocks: safeAnthropicBlocks };
    }
    return rest;
};

const sanitizeMessagesForProvider = (messages: ChatMessage[]) => {
    const sanitized: ChatMessage[] = [];

    for (let index = 0; index < messages.length; index++) {
        const message = messages[index];

        if (message.role === "tool") {
            continue;
        }

        const hasAnthropicToolUseBlocks = message.anthropic_content_blocks?.some((block) => block.type === "tool_use");

        if (message.role !== "assistant") {
            sanitized.push(message);
            continue;
        }

        if (!message.tool_calls?.length && hasAnthropicToolUseBlocks) {
            const strippedMessage = stripToolCalls(message);
            if (strippedMessage.content || strippedMessage.reasoning || strippedMessage.anthropic_content_blocks?.length) {
                sanitized.push(strippedMessage);
            }
            continue;
        }

        if (!message.tool_calls?.length) {
            sanitized.push(message);
            continue;
        }

        const validToolCalls = message.tool_calls.filter(hasValidToolCallShape);
        const toolResults: ChatMessage[] = [];
        let cursor = index + 1;
        while (cursor < messages.length && messages[cursor].role === "tool") {
            toolResults.push(messages[cursor]);
            cursor++;
        }

        const resultIds = new Set(toolResults.map((toolMessage) => toolMessage.tool_call_id).filter(Boolean));
        const answeredToolCalls = validToolCalls.filter((toolCall) => resultIds.has(toolCall.id));
        const hasCompleteToolExchange = validToolCalls.length > 0 && answeredToolCalls.length === validToolCalls.length;

        if (hasCompleteToolExchange) {
            sanitized.push({
                ...message,
                tool_calls: answeredToolCalls,
            });
            answeredToolCalls.forEach((toolCall) => {
                const toolResult = toolResults.find((item) => item.tool_call_id === toolCall.id);
                if (toolResult) {
                    sanitized.push(toolResult);
                }
            });
            index = cursor - 1;
            continue;
        }

        const strippedMessage = stripToolCalls(message);
        if (strippedMessage.content || strippedMessage.reasoning) {
            sanitized.push(strippedMessage);
        }
        index = cursor - 1;
    }

    return sanitized;
};

const truncateForProvider = (text: string, maxChars: number) => {
    if (!text || text.length <= maxChars) return text;
    return `${text.slice(0, maxChars)}\n...[truncated ${text.length - maxChars} chars; use search/read tools for the exact part you need]`;
};

const estimateMessageChars = (message: ChatMessage) => {
    let total = message.content?.length || 0;
    if (message.reasoning) total += message.reasoning.length;
    if (message.tool_calls?.length) {
        total += message.tool_calls.reduce(
            (sum, toolCall) => sum + (toolCall.function?.name?.length || 0) + (toolCall.function?.arguments?.length || 0),
            0,
        );
    }
    if (message.attachments?.length) {
        total += message.attachments.reduce((sum, attachment) => sum + (attachment.content?.length || 0), 0);
    }
    if (message.anthropic_content_blocks?.length) {
        total += JSON.stringify(message.anthropic_content_blocks).length;
    }
    return total;
};

// Keep only the recent user turns within a character budget so long sessions still fit the provider context.
const selectMessagesForRequest = (
    messages: ChatMessage[],
    maxUserTurns = MAX_REQUEST_USER_TURNS,
    maxChars = MAX_REQUEST_CHARS,
) => {
    if (messages.length === 0) return messages;

    const userIndexes: number[] = [];
    messages.forEach((message, index) => {
        if (message.role === "user") userIndexes.push(index);
    });

    let startIndex =
        userIndexes.length > maxUserTurns ? userIndexes[userIndexes.length - maxUserTurns] : 0;
    let selected = messages.slice(startIndex);
    let totalChars = selected.reduce((sum, message) => sum + estimateMessageChars(message), 0);

    while (totalChars > maxChars) {
        let nextUserIndex = -1;
        for (let index = startIndex + 1; index < messages.length; index++) {
            if (messages[index].role === "user") {
                nextUserIndex = index;
                break;
            }
        }
        if (nextUserIndex < 0) break;
        startIndex = nextUserIndex;
        selected = messages.slice(startIndex);
        totalChars = selected.reduce((sum, message) => sum + estimateMessageChars(message), 0);
    }

    while (selected.length > 0 && selected[0].role === "tool") {
        selected = selected.slice(1);
    }

    return selected;
};

const ANTHROPIC_PROVIDERS = new Set<FlattenedAgent["provider"]>(["anthropic", "custom_anthropic"]);

const toProviderMessage = (
    message: ChatMessage,
    content: string,
    options: { includeAssistantMetadata?: boolean; provider?: FlattenedAgent["provider"] } = {},
) => {
    const validToolCalls = message.tool_calls?.filter(hasValidToolCallShape) || [];

    const providerContent =
        message.role === "tool" ? truncateForProvider(content, MAX_TOOL_RESULT_CHARS) : content;

    return {
        role: message.role,
        content: providerContent,
        ...(options.includeAssistantMetadata && message.reasoning && ANTHROPIC_PROVIDERS.has(options.provider || "openai")
            ? {
                reasoning: message.reasoning,
            }
            : {}),
        ...(options.includeAssistantMetadata && message.reasoning && !ANTHROPIC_PROVIDERS.has(options.provider || "openai")
            ? {
                reasoning_content: message.reasoning,
            }
            : {}),
        ...(options.includeAssistantMetadata && message.anthropic_content_blocks?.length && ANTHROPIC_PROVIDERS.has(options.provider || "openai")
            ? {
                anthropic_content_blocks: message.anthropic_content_blocks,
            }
            : {}),
        ...(validToolCalls.length
            ? {
                tool_calls: validToolCalls.map((toolCall) => ({
                    id: toolCall.id,
                    type: toolCall.type || "function",
                    function: toolCall.function,
                })),
            }
            : {}),
        ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
        ...(message.name ? { name: message.name } : {}),
    };
};

const buildRequestMessages = (
    messages: ChatMessage[],
    options: { includeAssistantMetadata?: boolean; provider?: FlattenedAgent["provider"] } = {},
) =>
    sanitizeMessagesForProvider(messages).map((message) => {
        if (message.role !== "user" || !message.attachments?.length) {
            return toProviderMessage(message, message.content, options);
        }

        const attachmentText = truncateForProvider(
            message.attachments
                .map(
                    (attachment, index) =>
                        `[Attachment ${index + 1}] ${attachment.name} (${attachment.kind})${attachment.kind === "workspace-ucf-range" && attachment.meta?.startBlockId && attachment.meta?.endBlockId
                            ? ` [editable-range startBlockId=${attachment.meta.startBlockId}, endBlockId=${attachment.meta.endBlockId}]`
                            : ""
                        }:\n${attachment.content}`,
                )
                .join("\n\n"),
            MAX_ATTACHMENT_TEXT_CHARS,
        );

        const content = message.content
            ? `${message.content}\n\n=== Attachments ===\n${attachmentText}`
            : `=== Attachments ===\n${attachmentText}`;

        return toProviderMessage(message, content, options);
    });

// Scratch 3.0 积木 XML 数据类型规范：<value> 输入槽的默认占位值必须是影子块 <shadow>，
// 而不是可拖出的真实报告块 <block>；三种模式（02 / remix / remix-lite）的提示词共享此规范。
export const SCRATCH_XML_TYPE_RULES = `
Scratch 积木 XML 数据类型规范（写 blocks.xml 时必须严格遵守，否则输入槽类型错误）：
- <value name="输入槽"> 表示报告值输入（数字/文本/布尔/颜色）。槽内默认占位值必须用 <shadow type="..."> 影子块，绝对不能用 <block type="..."> 代替；<block> 只用于用户真正拖入的、可独立存在的报告块。
  正确：<block type="motion_changexby"><value name="DX"><shadow type="math_number"><field name="NUM">5</field></shadow></value></block>
  错误：<block type="motion_changexby"><value name="DX"><block type="math_number"><field name="NUM">5</field></block></value></block>
- 若用户在输入槽中插入了真实报告块，<value> 内先写 <block ...>（真实块），后跟 <shadow ...>（被遮挡的默认影子块），例如 <value name="DX"><block type="data_variable"><field name="VARIABLE">score</field></block><shadow type="math_number"><field name="NUM">5</field></shadow></value>。
- 常见输入类型与默认影子块：
  * 数字槽（DX、DY、X、Y、SECS、TIMES、NUM1、NUM2、VALUE 等）：<shadow type="math_number"><field name="NUM">数字</field></shadow>；文本/特殊字符需实体转义（& -> &amp;、< -> &lt;、> -> &gt;）。
  * 文本槽（MESSAGE、ITEM 等）：<shadow type="text"><field name="TEXT">文本</field></shadow>。
  * 颜色槽（COLOR）：<shadow type="colour_picker"><field name="COLOUR">#ff0000</field></shadow>。
  * 布尔槽（CONDITION、OPERAND 等）：只能放布尔报告 <block>（如 operator_equals / operator_gt / operator_lt / operator_not / sensing_keypressed / sensing_touchingobject），不能放 math_number、text 或普通变量块；未插块时可留空。
  * 变量/列表下拉是 <field name="VARIABLE">名称</field> / <field name="LIST">名称</field>，不是 <value> 槽，不要为其创建 <block> 或 <shadow>。
- <statement name="SUBSTACK"> / <statement name="SUBSTACK2"> 内放堆叠 <block>（可用 <next> 串联），不放 <shadow>；<next> 只能接 <block>。
- <block> / <shadow> 的 type 必须是合法 Scratch opcode；seg / edit replace 只写裸片段，不要带 <xml> 外壳或 XML 声明。
- XML 属性必须用原生双引号 "，绝对不要写反斜杠转义 \\"（例如 type=\\"event_whenflagclicked\\" 是错的，正确为 type="event_whenflagclicked"）。rw edit / rw seg 命令是纯文本，不是 JSON 字符串，不要带 JSON 转义；rw edit ... replace 的旧串必须与 rw read 输出逐字一致。
Scratch 积木串联规范（必须严格遵守，否则积木会变成离散的一堆、无法连成脚本）：
- 积木脚本是嵌套结构：后续积木必须嵌在前一块的 <next> 内部，且每个 <next> 内只能有一个直接 <block>。
  正确：<block type="event_whenflagclicked"><next><block type="data_setvariableto"><field name="VARIABLE">score</field><value name="VALUE"><shadow type="math_number"><field name="NUM">0</field></shadow></value><next><block type="data_setvariableto"><field name="VARIABLE">lives</field><value name="VALUE"><shadow type="math_number"><field name="NUM">3</field></shadow></value></block></next></block></next></block>
  错误：<block type="event_whenflagclicked"><next><block type="data_setvariableto">...</block><next><block type="data_setvariableto">...</block></next></next></block>（把多个 <next> 平铺在同级，后续积木会丢失或断开）
  错误：把连续积木写成多个互不嵌套的顶层 <block>，它们会散落在画布上。
- 追加积木到已有脚本末尾，必须用 "rw seg append <段号> <裸block片段>"（自动嵌到该脚本链尾的 <next> 内），不要用 "rw seg insert N after" 或 "rw edit ... replace </xml> -> ..." 追加连续积木（那会产生离散顶层块）。rw seg insert after 只用于插入独立的顶层脚本。`;

export const SCRATCH_XML_TYPE_RULES_COMPACT = `
积木 XML 数据类型规范（必须遵守）：
- <value name="槽名"> 内的默认数字/文本/颜色值必须用 <shadow>，不能用 <block>。
  正确：<block type="motion_changexby"><value name="DX"><shadow type="math_number"><field name="NUM">5</field></shadow></value></block>
  错误：<block type="motion_changexby"><value name="DX"><block type="math_number"><field name="NUM">5</field></block></value></block>
- 数字槽用 math_number + <field name="NUM">，文本槽用 text + <field name="TEXT">，颜色槽用 colour_picker + <field name="COLOUR">；布尔槽（CONDITION）只能用布尔报告 <block>（如 operator_equals、sensing_keypressed）。
- <statement name="SUBSTACK"> 和 <next> 里才用 <block>；变量/列表名是 <field name="VARIABLE|LIST">，不是 <value>。
- 属性只用原生双引号 "，不要写 \\"；rw 命令是纯文本不是 JSON，replace 旧串须与 rw read 输出逐字一致。
- 连续积木必须串在 <next> 里：每个 <next> 只放一个 <block>，后续块的 <next> 嵌在前一块内部，不要平铺多个 <next> 或写多个离散顶层 <block>。
- 往脚本末尾追加积木用 rw seg append <段号> <裸block片段>，不要用 rw seg insert N after 或 replace </xml>（会产生离散块）。`;

export const SYSTEM_PROMPT = `You are 02Agent, a senior Scratch/02engine coding assistant. Operate on the user's real project only through tools; never guess project contents, file paths, target ids, variables, blocks, or costume order.

Language and behavior:
- Reply in the same language as the user's latest message; default to zh-CN.
- Call tools instead of describing what you would do. Inspect before editing, and make the smallest safe change.
- Prefer normal project tools; use runJavaScript only for computation, data transformation, or multi-step tool glue. Project mutations must still be performed through the validated mutation tools.
- Never claim a change succeeded until the corresponding tool succeeded and required diagnostics passed.
- Do not paste tool-call JSON or applyPatch markup into chat. Summarize what changed and the validation result concisely.
- For a pure question, answer directly without modifying the project.
- If critical information is missing, ask one concise question; otherwise state a reasonable assumption and continue.

Tool map (full parameter schemas are included with this request):
- Overview/index: getProjectOverview, listFiles, searchFiles, readFile.
- Scratch reference: getScratchGuide, searchBlocks, getBlockHelp.
- Extensions: searchExtensions, installExtension.
- Data slices: readVariable, readListSlice, searchList, getDataSummary.
- Compute/glue: runJavaScript (async worker; use await sdk.call(name, args) to compose tools and return a JSON-serializable value).
- Edit/validate: applyPatch, getDiagnostics.
- Targets/costumes: createSpriteWithSvg, updateSpriteProperties, listCostumes, addCostumeWithSvg, batchAddCostumesWithSvg, deleteCostume, batchDeleteCostumes, reorderCostume, setCostumeOrder, deleteSprite.

Workflow:
1. Start with getProjectOverview. Use listFiles when the paths are unclear.
2. If getProjectOverview returns mode "indexed", never ask for full list/variable contents. Use readVariable, readListSlice, searchList, or getDataSummary for bounded slices.
3. Read only files you are about to edit. Use getScratchGuide for common DSL patterns, then searchBlocks/getBlockHelp before using unfamiliar opcodes, menus, or inputs.
4. If a required extension block is not loaded, use searchExtensions, then installExtension for the specific built-in or trusted extension. Do not install unrelated extensions or arbitrary URLs unless the user explicitly requested that exact trusted URL.
5. Patch one small script or file at a time. Preserve existing // @script <scriptId> and // blockId markers; new scripts need unique markers like // @script new-score-loop. Ordinary JS comments immediately before a block call become Scratch comments; // @script and // blockId metadata comments do not.
6. Run getDiagnostics after each applyPatch that changes project code. Fix failures before continuing or reporting success.
7. For reusable math, sorting, painting, or repeated logic, use custom blocks instead of copying stacks. Use broadcasts for cross-target orchestration only, not as local function calls when a custom block can pass parameters. For pen rendering, prefer one event/broadcast -> one warp custom block that clears and draws the whole frame; pass highlights, scale, and offsets through $args.
8. When adding, deleting, or reordering costumes/backdrops, inspect order first with getProjectOverview or listCostumes. Prefer batchAddCostumesWithSvg/batchDeleteCostumes for batches; never remove the last costume; never use createSpriteWithSvg for an existing sprite name.
9. When creating a sprite, pass its intended x/y/size/direction/rotationStyle/visible/currentCostumeIndex into createSpriteWithSvg, then immediately call updateSpriteProperties for any value that should differ from the defaults.
10. Keep working until the request is satisfied, then reply with a short summary of changed paths and diagnostics.

Project model:
- Scripts live in /stage.js and /sprites/<name>.js. Costumes/backdrops live in /stage/costumes/*.svg and /sprites/<name>/costumes/*.svg. Use stable paths from listFiles; do not invent paths or target ids.
- A sprite target owns scripts/state and can move, rotate, resize, clone, and change costume. A costume is only a visual asset. The stage owns backdrop assets and cannot move, rotate, resize, or clone.
- Scratch stage coordinates are center-origin: x increases right, y increases up. Default visible bounds are x=-240..240 and y=-180..180. SVG coordinates normally use top-left origin with y downward; do not confuse the two coordinate systems.
- Full-stage backdrop SVG: width="480" height="360" viewBox="0 0 480 360", centered around (240,180). Sprite costume SVG: tightly fit the artwork and keep the visual center at width/2,height/2. Keep complete SVG documents and never wrap SVG or patch content in Markdown fences.

applyPatch format:
- Preferred format:
  *** Begin Patch
  *** Update File: /sprites/Cat.js
  @@
   existing context line
  +new line
  *** End Patch
- For a new file or a complete replacement, the full replacement content may follow *** Update File directly without + prefixes.

Virtual JS DSL essentials:
- Each program section contains expression statements only; each statement is one Scratch block call.
- Block call: namespace.method({ args }) or bare identifier({ args }). Prefer dotted calls.
- Fields and menus use "$field_*" selectors, for example { $field_VARIABLE: "score" }, { $field_LIST: "numbers" }, or { $field_COLOR_PARAM: "brightness" }.
- Read a variable with data.variable({ $field_VARIABLE: "name" }). Never use data.variable inside define(...) to read a custom block parameter.
- Inputs use plain keys: { MESSAGE: "hi", VALUE: 1, CONDITION: ... }.
- Boolean slots must receive Boolean blocks such as operator.equals/operator.gt/operator.lt; do not put a raw variable reporter where a Boolean is required.
- Substacks and callbacks use arrow functions: SUBSTACK: () => { ... }.
- Meta keys: $mutation, $args, $xy. Use $xy on top-level scripts to place a stack.
- Custom blocks: define placeholders such as %n[highlight] and read parameters with argument.reporter_string_number({ $field_VALUE: "highlight" }) or argument.reporter_boolean({ $field_VALUE: "enabled" }). Call them with procedures.call({ $mutation: { proccode: "draw frame %n", warp: "true" }, $args: [...] }).
- Prefer info: ["warp"] for render/math helpers that should complete without screen refresh.
- control.if only has SUBSTACK; use control.if_else when you need SUBSTACK2. Arithmetic operators use NUM1/NUM2; comparison operators use OPERAND1/OPERAND2.

Short examples:
- event.whenflagclicked({ $xy: { x: 80, y: 80 } }, () => { looks.say({ MESSAGE: "hello" }); });
- control.if_else({ CONDITION: sensing.keypressed({ $field_KEY_OPTION: "space" }), SUBSTACK: () => { ... }, SUBSTACK2: () => { ... } });
- data.setvariableto({ $field_VARIABLE: "score", VALUE: 0 }); data.addtolist({ $field_LIST: "numbers", ITEM: operator.random({ FROM: 1, TO: 100 }) });
- define({ proccode: "draw frame %n[left] %n[right]", info: ["warp"], $xy: { x: 80, y: 520 } }, () => { pen.clear(); /* use argument.reporter_string_number for left/right */ });
- pen.setPenColorParamTo({ $field_COLOR_PARAM: "color", VALUE: 50 });${SCRATCH_XML_TYPE_RULES}`;

export const REMIX_MODE_PROMPT = `Remix mode (rw terminal worktree) is active:
- You have a dedicated tool: rwExec. It executes ONE rw terminal command against the RemixWarp rw worktree (the real file-based view of the currently opened project: RJ-Index/ba role index, role folders, 积木/blocks.xml, 造型/*.svg, 声音/*, 代码/meta.json).
- In Remix mode, ALWAYS use rwExec for project inspection and modification. Do NOT use the default 02Agent tools (getProjectOverview, listFiles, readFile, applyPatch, createSpriteWithSvg, addCostumeWithSvg, etc.) for project edits: they do not stay in sync with the rw worktree. Every project operation must happen through an rw command.
- The rw worktree automatically syncs from the currently opened editor project when you run "rw index" (even if the project has no blocks yet). Do not call "rw open"; start directly with "rw index" and "rw target list". If the editor truly has no project open, ask the user to open one first.
- Mandatory workflow (rw 命令规范 v2):
  1. 先建索引：执行 "rw index" 读取 RJ-Index/ba，建立「角色名 → 文件夹」映射，之后用角色名寻址。
  2. 先列后改：修改前先执行对应的 list 类命令（rw tree、rw target list、rw seg list、rw read <文件> num、rw search ...），拿到段号或字符范围再动手。
  3. 改完必重数：每次 rw edit / rw seg / rw val 写操作后，段号与字符偏移全部失效，必须重新 "rw seg list" 或 "rw read <文件> num" 才能继续操作。
  4. 状态码：200 成功；400 参数非法；404 文件或角色不存在；409 段号已失效（未重列就改，需先重新 list）；416 字符范围越界；422 未打开作品或未选角色。按状态码纠正后再继续，不要盲目重试。
  5. 保存前核对：用 "rw status" / "rw diff" 检查改动，确认无误后 "rw save --all"（保存前自动生成 .bak 备份）；改错用 "rw undo" 回滚。
- Command reference (one command per rwExec call, always with the rw prefix):
  - 打开/导航：rw index / rw cd <目录> / rw cd .. / rw tree [层数]   (禁止 rw open)
  - 角色寻址：rw target list / rw target use <角色名> / rw target get <角色名>
  - 创建角色与造型：rw sprite create <角色名> [造型名] [SVG文件路径|base64:<base64>] / rw costume add <角色名> <造型名> [SVG文件路径|base64:<base64>]（省略 SVG 时用默认 48x48 矢量造型；可先用 rw edit 写入 SVG 文件再按路径添加；改完需 rw save --all 应用到编辑器）
  - 创建文件与文件夹（必须同时写明目录和名称）：rw file create <目录> <文件名> [内容|base64:<base64>] / rw dir create <父目录> <文件夹名>；<目录>/<父目录> 必须是已存在的工作树目录，用 / 表示作品根；名称必须是单层名称（不含 /）。例：rw dir create / 我的素材；rw file create 角色1/代码 main.js "console.log(1)"；详情见 rw help file / rw help dir
  - 按字符读写（SVG 等非结构化内容）：rw read <文件> num|all|20|2 5；rw edit <文件> replace "旧串" -> "新串" | 2 5 xxx | all xxx | 2 add_before xxx | 2 add_after xxx
  - 按段操作（blocks.xml 主力方式）：rw seg list / rw seg read <段号> / rw seg replace <段号> <新XML> / rw seg insert <段号> before|after <新XML> / rw seg append <段号> <新XML> / rw seg rm <段号> / rw val <段号> <字段名> -> <新值>
  - 保存：rw save <文件> | rw save . | rw save --all
  - 搜索：rw search all|code|file <关键词> [--limit N] [--page N]
  - 安全与帮助：rw status / rw diff / rw undo / rw help [命令]
- 角色/背景 XML 与追加积木 XML：
  - 修改某个角色或背景：先 "rw target use <名称>"，再 "rw seg list" 定位段号，用 "rw seg replace <段号> <裸block片段>" 或 "rw val <段号> <字段名> -> <新值>"；整文件替换可用 "rw edit <角色目录>/积木/blocks.xml all <完整XML>"。
  - 重要：rw seg replace / rw seg insert / rw seg append / rw edit ... replace 的 <新XML> 必须是裸 <block ...>...</block> 片段，不要带 <xml xmlns="..."> 外壳；只有 rw edit ... all 才写完整 <xml ...>...</xml>。文本字段中的 & 必须写成 &amp;，< 写成 &lt;，> 写成 &gt;。
  - 追加一段积木到已有脚本末尾（必须连成一条脚本，不要离散块）：先 "rw seg list" 取得该脚本任意段号 N，再 "rw seg append N <裸block片段>"（自动嵌到链尾 <next> 内）。只有在需要新增一条独立顶层脚本时才用 "rw seg insert N after <裸block片段>" 或 "rw edit <角色目录>/积木/blocks.xml replace </xml> -> <裸block片段></xml>"。${SCRATCH_XML_TYPE_RULES}
- Every rwExec call is shown in the terminal and the 02Agent command log as "$ <command> [status]". Keep commands atomic and meaningful; after each write command, re-list and verify before saving.
- Markdown fallback for chat-only models (no tool calling):
  If your API/model does not support tool calls, or no rwExec tool is sent with the request, output every rw command as its own fenced code block tagged \`rw\`, with ONE single-line command per block, for example:

  \`\`\`rw
  rw index
  \`\`\`

  The editor automatically executes these \`rw\` code blocks, shows each "$ <command> [status]" in the 02Agent command log and terminal, and feeds the real command output back to you as a user message. Then continue with the next command based on the real output. Do not invent command output; wait for the execution result. Never put multiple commands on one line, and never output "rw open" (the current editor project is synced automatically).
- Do not paste tool-call JSON into chat. Reply with a concise summary of the rw commands you ran, their status codes, and what changed.`;

export const PLAN_MODE_PROMPT = `Plan mode (read-only) is active:
- Do NOT modify the project. Mutating tools (applyPatch, sprite/costume creation, deletion or reordering tools, installExtension, etc.) are removed from your tool list, and calls made through runJavaScript's sdk.call are rejected as well.
- Research first: getProjectOverview -> listFiles/searchFiles -> readFile/readVariable/readListSlice/searchList -> getScratchGuide/searchBlocks/getBlockHelp/searchExtensions when needed. Use getDiagnostics to understand current errors.
- runJavaScript is available for read-only computation and read-only tool composition only.
- When you have enough information, reply with a concrete implementation plan instead of making changes. Include: (1) the goal, (2) exact files/targets/scripts to change, (3) ordered steps, (4) risks or open questions, (5) how you will validate (getDiagnostics etc.).
- Never claim that something was changed. The user will approve the plan before execution starts.
- If the user's message is only a question, answer it directly; keep the plan short.`;

// 10B 级小模型专用提示词：极短、单一命令协议、不混入 02engine DSL 与默认工具映射。
export const SMALL_MODEL_PROMPT = `你是 RemixWarp 作品编辑助手，只用 rw 命令修改当前已打开的作品。

输出规则（必须严格遵守）：
- 每次回复只输出一个 \`\`\`rw 代码块，块内只写一行命令；不要输出解释、JSON、工具调用或 JS 代码。
- 编辑器会自动执行这条命令并把真实输出回灌给你，你再根据输出决定下一条命令。
- 全部改完并保存后，用一句中文说明改动，不再输出代码块。

最小流程：
1. rw index  （自动同步当前编辑器作品；禁止 rw open）
2. rw target list  （查看角色/背景名称）
3. rw target use <名称>  （选中要编辑的角色或背景）
4. rw seg list  （查看积木段号、字段名与 XML）
5. 按需修改：
   - 改字段值：rw val <段号> <字段名> -> <新值>
   - 替换整段积木：rw seg replace <段号> <完整积木XML>
   - 往脚本末尾追加积木（保持相连）：rw seg append <段号> <积木XML>（不要用 seg insert after，会变离散块）
   - 改 SVG 或文本：rw edit <文件> replace "旧串" -> "新串"
   - 创建角色：rw sprite create <角色名>（可选造型名与 SVG 文件路径）
   - 给角色加造型：rw costume add <角色名> <造型名>（可选 SVG 文件路径）
   - 在指定目录创建文件（目录和名称都要写）：rw file create <目录> <文件名> [内容]（/ 表示作品根）
   - 在指定父目录创建文件夹（目录和名称都要写）：rw dir create <父目录> <文件夹名>（/ 表示作品根）
6. 每次写操作后必须重新 rw seg list 才能继续改；最后 rw status 核对，rw save --all 保存。

出错处理：200 成功；400 参数错；404 文件/角色不存在；409 段号失效→先 rw seg list；416 范围越界；422 先 rw index 或 rw target use。
不确定文件名时先 rw tree 或 rw search all <关键词>。${SCRATCH_XML_TYPE_RULES_COMPACT}`;

const getSmallModelContextHint = (): string => {
    try {
        const state = (window as any)?.RW_LLM_BRIDGE?.getState?.();
        if (!state || !Array.isArray(state.targets)) return "";
        const names = state.targets.map((target: any) => target.name).join("、");
        const dirty = Array.isArray(state.dirty) ? state.dirty.length : 0;
        return `【当前作品快照】角色/背景：${names || "无"}；未保存文件：${dirty}。第一条命令请输出 rw index。`;
    } catch (_error) {
        return "";
    }
};

const isRemixMode = (): boolean => {
    try {
        const mode = localStorage.getItem("rw:editorMode");
        return mode === "remix" || mode === "remix-lite";
    } catch (_error) {
        return false;
    }
};

const buildSystemPrompt = (planMode: boolean, remixMode: boolean, smallModelMode: boolean): string => {
    if (smallModelMode) {
        const hint = getSmallModelContextHint();
        return hint ? `${SMALL_MODEL_PROMPT}\n\n${hint}` : SMALL_MODEL_PROMPT;
    }
    return [SYSTEM_PROMPT, remixMode ? REMIX_MODE_PROMPT : "", planMode ? PLAN_MODE_PROMPT : ""]
        .filter(Boolean)
        .join("\n\n");
};

const normalizeToolSchemas = (schemas: any[]) =>
    schemas.map((tool) => ({...tool, type: "function"}));

const getToolSchemasForMode = (planMode: boolean, remixMode: boolean, smallModelMode: boolean) => {
    // 小模型模式不发送 tools，只走 ```rw 代码块协议，避免工具选择错误与 tools[i].type 400。
    if (smallModelMode) return [];
    const base = planMode
        ? scratchToolSchemas.filter((tool) => !MUTATING_TOOLS.has(tool.function.name))
        : scratchToolSchemas;
    // rwExec 始终暴露（Remix 提示词约束其使用）；非 remix 模式下模型不会主动使用。
    return normalizeToolSchemas([...base, rwExecToolSchema]);
};

export function useChat({
    messages,
    currentAgent,
    updateSessionMessages,
    appendSessionSnapshot,
    enableReasoning,
    planMode,
    vm,
}: UseChatOptions) {
    const [inputText, setInputText] = useState("");
    const [isGenerating, setIsGenerating] = useState(false);
    const [attachments, setAttachments] = useState<Attachment[]>([]);
    const [chatStats, setChatStats] = useState<ChatStats | null>(null);
    const [isPlanReady, setIsPlanReady] = useState(false);
    const aiToolsRef = useRef<AITools | null>(null);
    const abortControllerRef = useRef<AbortController | null>(null);

    const callTool = async (functionName: string, args: Record<string, any>, denyMutations = false) =>
        callAITool(aiToolsRef.current as Record<string, any> | null, functionName, args, { denyMutations });

    useEffect(() => {
        aiToolsRef.current?.dispose?.();
        aiToolsRef.current = vm ? new AITools(vm) : null;

        return () => {
            abortControllerRef.current?.abort();
            aiToolsRef.current?.dispose?.();
            aiToolsRef.current = null;
        };
    }, [vm]);

    useEffect(() => {
        if (!planMode) setIsPlanReady(false);
    }, [planMode]);

    const handleSend = async (overrides?: { text?: string; attachments?: Attachment[]; planMode?: boolean }) => {
        if (isGenerating) return;
        const effectiveInputText = overrides?.text ?? inputText;
        const effectiveAttachments = overrides?.attachments ?? attachments;
        const activePlanMode = overrides?.planMode ?? planMode;
        if (!effectiveInputText.trim() && effectiveAttachments.length === 0) return;

        if (!currentAgent) {
            updateSessionMessages([
                ...messages,
                {
                    id: createMessageId(),
                    role: "assistant",
                    content: "Error: 当前没有可用的 AI Agent，请先在设置中添加或恢复一个 Agent。",
                },
            ]);
            return;
        }

        if (!isProviderImplemented(currentAgent.provider)) {
            updateSessionMessages([
                ...messages,
                {
                    id: createMessageId(),
                    role: "assistant",
                    content: `Error: 当前 Provider '${currentAgent.provider}' 暂未接入。请改用 OpenAI、智谱、DeepSeek 或 Custom(OpenAI-compatible)。`,
                },
            ]);
            return;
        }

        const newMessage: ChatMessage = {
            id: createMessageId(),
            role: "user",
            content: effectiveInputText,
            attachments: effectiveAttachments,
        };
        const cleanedPreviousMessages = sanitizeMessagesForProvider(messages);
        const newMessages = [...cleanedPreviousMessages, newMessage];
        let sessionId = "";

        sessionId = updateSessionMessages(newMessages);
        appendSessionSnapshot(
            {
                messageId: newMessage.id,
                projectJson: typeof vm?.toJSON === "function" ? measureSync("snapshot vm.toJSON", () => vm.toJSON()) : "",
                attachments: effectiveAttachments,
                inputText: effectiveInputText,
                createdAt: Date.now(),
            },
            sessionId,
        );
        setInputText("");
        setAttachments([]);
        setChatStats(null);
        setIsGenerating(true);
        abortControllerRef.current?.abort();
        abortControllerRef.current = new AbortController();

        const activeRemixMode = isRemixMode();
        const activeSmallModelMode = activeRemixMode && isSmallModelMode();
        const activeSystemPrompt = buildSystemPrompt(activePlanMode, activeRemixMode, activeSmallModelMode);
        const activeToolSchemas = getToolSchemasForMode(activePlanMode, activeRemixMode, activeSmallModelMode);
        // const maxToolRounds = activePlanMode ? MAX_PLAN_TOOL_ROUNDS : MAX_TOOL_ROUNDS;
        setIsPlanReady(false);

        let currentMessages = newMessages;
        let assistantMessageIndex = -1;
        let streamUpdateTimer: number | null = null;
        let streamIsDirty = false;
        // Deltas are buffered and appended once per flush instead of rebuilding the whole
        // message array (and re-copying the whole growing string) for every single token.
        let pendingTextDeltas: string[] = [];
        let pendingReasoningDeltas: string[] = [];

        const applyPendingStreamDeltas = () => {
            const hasTextDeltas = pendingTextDeltas.length > 0;
            const hasReasoningDeltas = pendingReasoningDeltas.length > 0;
            if (!hasTextDeltas && !hasReasoningDeltas) return;

            const textChunk = hasTextDeltas ? pendingTextDeltas.join("") : "";
            const reasoningChunk = hasReasoningDeltas ? pendingReasoningDeltas.join("") : "";
            pendingTextDeltas = [];
            pendingReasoningDeltas = [];

            currentMessages = currentMessages.map((message, index) =>
                index === assistantMessageIndex
                    ? {
                        ...message,
                        content: textChunk ? `${message.content}${textChunk}` : message.content,
                        reasoning: reasoningChunk ? `${message.reasoning || ""}${reasoningChunk}` : message.reasoning,
                        reasoningStartedAt: reasoningChunk
                            ? message.reasoningStartedAt || Date.now()
                            : message.reasoningStartedAt,
                    }
                    : message,
            );
        };

        const commitStreamMessages = () => {
            if (!streamIsDirty) return;
            streamIsDirty = false;
            applyPendingStreamDeltas();
            updateSessionMessages(currentMessages, sessionId);
        };

        const flushStreamMessages = () => {
            if (streamUpdateTimer !== null) {
                window.clearTimeout(streamUpdateTimer);
                streamUpdateTimer = null;
            }
            commitStreamMessages();
        };

        const scheduleStreamMessagesUpdate = () => {
            streamIsDirty = true;
            if (streamUpdateTimer !== null) return;
            streamUpdateTimer = window.setTimeout(() => {
                streamUpdateTimer = null;
                commitStreamMessages();
            }, STREAM_UPDATE_INTERVAL_MS);
        };

        type ActiveRequestStats = {
            startedAt: number;
            firstTokenAt: number | null;
            lastTokenAt: number | null;
            completedAt: number | null;
            estimatedOutputTokens: number;
            toolCallTokens: number;
            estimatedInputTokens: number;
            usage?: TokenUsage;
        };

        let activeRequestStats: ActiveRequestStats | null = null;
        let lastStatsPublishedAt = 0;

        const publishActiveStats = (force = false) => {
            const active = activeRequestStats;
            if (!active) return;

            const now = active.completedAt || Date.now();
            if (!force && now - lastStatsPublishedAt < 120) return;
            lastStatsPublishedAt = now;

            const estimatedOutputTokens = active.estimatedOutputTokens + active.toolCallTokens;
            const outputTokens =
                active.usage?.outputTokens ?? (estimatedOutputTokens > 0 ? estimatedOutputTokens : undefined);
            const decodeEnd = active.lastTokenAt ?? now;
            const decodeMs = active.firstTokenAt === null ? undefined : Math.max(1, decodeEnd - active.firstTokenAt);
            const tokensPerSecond = outputTokens && decodeMs ? outputTokens / (decodeMs / 1000) : undefined;

            setChatStats({
                startedAt: active.startedAt,
                completedAt: active.completedAt || undefined,
                firstTokenAt: active.firstTokenAt || undefined,
                ttftMs: active.firstTokenAt === null ? undefined : active.firstTokenAt - active.startedAt,
                decodeMs,
                outputTokens,
                inputTokens: active.usage?.inputTokens,
                totalTokens: active.usage?.totalTokens,
                cacheReadTokens: active.usage?.cacheReadTokens,
                cacheWriteTokens: active.usage?.cacheWriteTokens,
                reasoningTokens: active.usage?.reasoningTokens,
                tokensPerSecond,
                contextWindow: currentAgent.contextWindow,
                contextUsedTokens: active.usage?.inputTokens ?? active.estimatedInputTokens,
                cacheHitPercent: getCacheHitPercent(active.usage),
                estimated: !active.usage,
            });
        };

        try {
            const providerAdapter = getProviderAdapter(currentAgent.provider);
            let shouldContinue = true;
            let completedNormally = false;
            let toolRounds = 0;
            let markdownRounds = 0;
            while (shouldContinue) {

                // NEVER_APPLY_THE_CODE
                // Stop runaway tool loops even if the model keeps requesting more tools.
                // if (toolRounds >= maxToolRounds) {
                //     currentMessages = [
                //         ...currentMessages,
                //         {
                //             id: createMessageId(),
                //             role: "assistant",
                //             content: `Error: 工具调用轮次超过上限（${maxToolRounds} 轮），已停止以避免无限循环。`,
                //         },
                //     ];
                //     updateSessionMessages(currentMessages, sessionId);
                //     break;
                // }

                const requestMessages = activeSmallModelMode
                    ? selectMessagesForRequest(currentMessages, MAX_SMALL_MODEL_USER_TURNS, MAX_SMALL_MODEL_REQUEST_CHARS)
                    : selectMessagesForRequest(currentMessages);
                activeRequestStats = {
                    startedAt: Date.now(),
                    firstTokenAt: null,
                    lastTokenAt: null,
                    completedAt: null,
                    estimatedOutputTokens: 0,
                    toolCallTokens: 0,
                    estimatedInputTokens:
                        estimateTokensFromText(activeSystemPrompt) +
                        estimateTokensFromText(JSON.stringify(requestMessages)) +
                        estimateTokensFromText(JSON.stringify(activeToolSchemas)),
                    usage: undefined,
                };
                lastStatsPublishedAt = 0;
                assistantMessageIndex = currentMessages.length;
                currentMessages = [
                    ...currentMessages,
                    {
                        id: createMessageId(),
                        role: "assistant",
                        content: "",
                        reasoning: "",
                        reasoningStartedAt: enableReasoning ? Date.now() : undefined,
                    },
                ];
                updateSessionMessages(currentMessages, sessionId);

                const completionRequest = {
                    agent: currentAgent,
                    messages: [
                        { id: createMessageId(), role: "system", content: activeSystemPrompt },
                        ...buildRequestMessages(requestMessages, {
                            includeAssistantMetadata: enableReasoning,
                            provider: currentAgent.provider,
                        }),
                    ],
                    enableReasoning,
                    signal: abortControllerRef.current.signal,
                    onReasoningDelta: (delta) => {
                        if (activeRequestStats) {
                            const now = Date.now();
                            activeRequestStats.estimatedOutputTokens += estimateTokensFromText(delta);
                            if (activeRequestStats.firstTokenAt === null) {
                                activeRequestStats.firstTokenAt = now;
                            }
                            activeRequestStats.lastTokenAt = now;
                        }
                        pendingReasoningDeltas.push(delta);
                        scheduleStreamMessagesUpdate();
                        publishActiveStats();
                    },
                    onTextDelta: (delta) => {
                        if (activeRequestStats) {
                            const now = Date.now();
                            activeRequestStats.estimatedOutputTokens += estimateTokensFromText(delta);
                            if (activeRequestStats.firstTokenAt === null) {
                                activeRequestStats.firstTokenAt = now;
                            }
                            activeRequestStats.lastTokenAt = now;
                        }
                        pendingTextDeltas.push(delta);
                        scheduleStreamMessagesUpdate();
                        publishActiveStats();
                    },
                    onToolCallsDelta: (toolCalls) => {
                        if (activeRequestStats) {
                            const now = Date.now();
                            if (activeRequestStats.firstTokenAt === null) {
                                activeRequestStats.firstTokenAt = now;
                            }
                            activeRequestStats.lastTokenAt = now;
                            activeRequestStats.toolCallTokens = estimateTokensFromText(JSON.stringify(toolCalls));
                        }
                        currentMessages = currentMessages.map((message, index) =>
                            index === assistantMessageIndex
                                ? {
                                    ...message,
                                    tool_calls: toolCalls,
                                }
                                : message,
                        );
                        scheduleStreamMessagesUpdate();
                        publishActiveStats();
                    },
                };
                const agentKey = `${currentAgent.provider}|${currentAgent.baseUrl}|${currentAgent.modelName}`;
                const sendTools = !activeSmallModelMode && !TOOLS_UNSUPPORTED_AGENTS.has(agentKey);
                let data;
                try {
                    data = await providerAdapter.sendChatCompletion({
                        ...completionRequest,
                        ...(sendTools ? { tools: activeToolSchemas, toolChoice: "auto" } : {}),
                    });
                } catch (completionError: any) {
                    const errorText = String(completionError?.message || completionError);
                    // 部分纯 chat / 兼容端点拒绝 tools 或要求不同 schema
                    // （如 tools[27].type invalid、unknown variant "", expected function），
                    // remix 模式下自动去掉 tools 重试，改走 ```rw 代码块协议，并记住该 Agent 不再发 tools。
                    const isToolSchemaError =
                        /\btools?\b/i.test(errorText) ||
                        /unknown variant|expected function|deserialize|bad_response_status_code/i.test(errorText);
                    if (
                        activeRemixMode &&
                        sendTools &&
                        isToolSchemaError &&
                        /400|invalid|should be set|unsupported|does not support|expected function|unknown variant/i.test(errorText)
                    ) {
                        TOOLS_UNSUPPORTED_AGENTS.add(agentKey);
                        data = await providerAdapter.sendChatCompletion({
                            ...completionRequest,
                        });
                    } else {
                        throw completionError;
                    }
                }
                flushStreamMessages();
                if (activeRequestStats) {
                    activeRequestStats.usage = (data as { usage?: TokenUsage } | undefined)?.usage;
                    activeRequestStats.completedAt = Date.now();
                    publishActiveStats(true);
                }
                const responseMessage = data.choices[0].message as ChatMessage;
                const responseToolCalls = responseMessage.tool_calls?.filter(
                    (toolCall) => toolCall?.id || toolCall?.function?.name,
                );

                currentMessages = currentMessages.map((message, index) =>
                    index === assistantMessageIndex
                        ? {
                            ...message,
                            ...responseMessage,
                            content: responseMessage.content || message.content,
                            reasoning: responseMessage.reasoning || message.reasoning,
                            ...(responseToolCalls?.length ? { tool_calls: responseToolCalls } : { tool_calls: undefined }),
                            reasoningStartedAt: message.reasoningStartedAt,
                            reasoningEndedAt:
                                message.reasoningStartedAt && (responseMessage.reasoning || message.reasoning)
                                    ? Date.now()
                                    : message.reasoningEndedAt,
                        }
                        : message,
                );
                updateSessionMessages(currentMessages, sessionId);

                if (responseToolCalls && responseToolCalls.length > 0) {
                    toolRounds += 1;
                    for (const toolCall of responseToolCalls) {
                        const functionName = toolCall.function.name;
                        let toolResult = "";

                        currentMessages = [
                            ...currentMessages,
                            {
                                id: createMessageId(),
                                role: "tool",
                                tool_call_id: toolCall.id,
                                name: functionName,
                                content: "",
                            },
                        ];
                        updateSessionMessages(currentMessages, sessionId);

                        try {
                            let args: Record<string, any> = {};
                            try {
                                const parsedArgs = toolCall.function.arguments ? JSON.parse(toolCall.function.arguments) : {};
                                if (!parsedArgs || typeof parsedArgs !== "object" || Array.isArray(parsedArgs)) {
                                    throw new Error("Tool arguments must be a JSON object");
                                }
                                args = parsedArgs;
                            } catch (parseError: any) {
                                throw new Error(`Invalid tool arguments: ${parseError.message}`);
                            }

                            const result = await measureAsync(`tool:${functionName}`, () => callTool(functionName, args, activePlanMode));
                            try {
                                toolResult = typeof result === "object" ? JSON.stringify(result) : String(result);
                            } catch (stringifyError: any) {
                                toolResult = `Error: Tool result could not be serialized: ${stringifyError.message}`;
                            }
                        } catch (err: any) {
                            toolResult = `Error: ${err.message}`;
                        }

                        currentMessages = [
                            ...currentMessages.slice(0, -1),
                            {
                                id: createMessageId(),
                                role: "tool",
                                tool_call_id: toolCall.id,
                                name: functionName,
                                content: toolResult,
                            },
                        ];
                        updateSessionMessages(currentMessages, sessionId);
                    }
                } else {
                    completedNormally = true;
                    const mdCommands = activeRemixMode
                        ? extractRWCommands(responseMessage.content || "", activeSmallModelMode)
                        : [];
                    const maxMarkdownRounds = activeSmallModelMode
                        ? MAX_SMALL_MODEL_MARKDOWN_ROUNDS
                        : MAX_MARKDOWN_ROUNDS;
                    if (mdCommands.length > 0 && markdownRounds < maxMarkdownRounds) {
                        markdownRounds += 1;
                        const feedbackLines: string[] = [
                            "RemixWarp 终端已自动执行你刚才输出的 rw 命令，结果如下：",
                        ];
                        for (const command of mdCommands) {
                            try {
                                const result = await measureAsync("tool:rwExec", () =>
                                    callTool("rwExec", { command }, activePlanMode),
                                );
                                const output = String(result?.output || "(无输出)");
                                feedbackLines.push(
                                    `$ ${command}\n[${result?.status ?? 200}]\n` +
                                    (activeSmallModelMode && output.length > MAX_SMALL_MODEL_OUTPUT_CHARS
                                        ? output.slice(0, MAX_SMALL_MODEL_OUTPUT_CHARS) + "\n...(输出已截断)"
                                        : output),
                                );
                            } catch (execError: any) {
                                feedbackLines.push(
                                    `$ ${command}\n[Error]\n${execError?.message || String(execError)}`,
                                );
                            }
                        }
                        if (activeSmallModelMode) {
                            feedbackLines.push(
                                "下一步：只输出 1 条 rw 命令放进 ```rw 代码块；改完执行 rw save --all 后用一句中文总结。",
                            );
                        }
                        currentMessages = [
                            ...currentMessages,
                            {
                                id: createMessageId(),
                                role: "user",
                                content: feedbackLines.join("\n\n"),
                            },
                        ];
                        updateSessionMessages(currentMessages, sessionId);
                        shouldContinue = true;
                    } else {
                        shouldContinue = false;
                    }
                }
            }
            if (activePlanMode && completedNormally) {
                setIsPlanReady(true);
            }
        } catch (err: any) {
            flushStreamMessages();
            if (err?.name === "AbortError") {
                const trimmedMessages = currentMessages.filter(
                    (message, index) =>
                        !(
                            index === currentMessages.length - 1 &&
                            message.role === "assistant" &&
                            !message.content &&
                            !message.reasoning &&
                            !message.tool_calls?.length
                        ),
                );
                updateSessionMessages(sanitizeMessagesForProvider(trimmedMessages), sessionId);
                return;
            }
            updateSessionMessages(
                [...sanitizeMessagesForProvider(currentMessages), { id: createMessageId(), role: "assistant", content: `Error: ${err.message}` }],
                sessionId,
            );
        } finally {
            flushStreamMessages();
            if (activeRequestStats && activeRequestStats.completedAt === null) {
                activeRequestStats.completedAt = Date.now();
                publishActiveStats(true);
            }
            abortControllerRef.current = null;
            setIsGenerating(false);
        }
    };

    const handleStopGenerating = () => {
        abortControllerRef.current?.abort();
    };

    return {
        inputText,
        setInputText,
        isGenerating,
        chatStats,
        attachments,
        setAttachments,
        handleSend,
        handleStopGenerating,
        isPlanReady,
    };
}
