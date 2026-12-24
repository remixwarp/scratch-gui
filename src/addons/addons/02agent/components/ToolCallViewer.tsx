import {t} from "../l10n";
import * as React from "react";
import toolStyles from "../ui/ToolCalls.module.less";
import { ChatMessage, ToolCall } from "../types";

interface ToolCallViewerProps {
  toolCalls: ToolCall[];
  toolResults?: ChatMessage[];
}

type ToolCallStatus = "running" | "success" | "error";
type DiffLineKind = "add" | "delete" | "context" | "meta";

interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldLine?: number;
  newLine?: number;
}

interface DiffFile {
  path: string;
  added: number;
  deleted: number;
  lines: DiffLine[];
  truncated: boolean;
}

interface ToolEntry {
  id: string;
  name: string;
  args: any;
  rawArguments: string;
  formattedArguments: string;
  result?: any;
  rawResult: string;
  formattedResult: string;
  status: ToolCallStatus;
  summary: string;
}

const MAX_DIFF_LINES = 180;

const safeParseJson = (value: string) => {
  if (!value) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

const tryFormatJson = (value: string) => {
  if (!value) return "";
  const parsed = safeParseJson(value);
  return parsed === undefined ? value : JSON.stringify(parsed, null, 2);
};

const stringifyCompact = (value: unknown) => {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

const getToolCallStatus = (result?: ChatMessage): ToolCallStatus => {
  if (!result) return "running";
  if (result.content.startsWith("Error:")) return "error";

  const parsed = safeParseJson(result.content);
  if (parsed && typeof parsed === "object" && "success" in parsed) {
    return parsed.success ? "success" : "error";
  }

  return "success";
};

const asArray = (value: any) => (Array.isArray(value) ? value : []);

const getToolSummary = (name: string, args: any, result: any, status: ToolCallStatus) => {
  if (status === "running") return t("executing", "正在执行");
  if (status === "error") {
    return result?.error || result?.message || t("execFailed", "执行失败");
  }

  switch (name) {
    case "applyPatch": {
      const files = asArray(result?.changedFiles);
      const operationCount = Number(result?.scriptOperationCount || 0);
      if (files.length > 0) {
        return t("syncedFiles", "已同步 {files} 个文件，{ops} 个脚本操作", {files: files.length, ops: operationCount});
      }
      return t("patchApplied", "补丁已应用");
    }
    case "getDiagnostics":
      return result?.valid ? t("diagnosticsPassed", "诊断通过") : t("diagnosticsIssues", "发现诊断问题");
    case "readFile":
      return `${result?.path || args?.path || t("kindFile", "文件")} · ${result?.startLine || 1}-${result?.endLine || result?.totalLines || "?"} 行`;
    case "searchFiles":
    case "searchBlocks":
      return t("matchCount", "找到 {n} 条结果", {n: result?.matchCount ?? asArray(result?.matches).length ?? 0});
    case "getBlockHelp":
      return result?.success ? `${result?.dslCall || args?.opcode || t("kindBlock", "积木")} 用法已读取` : t("blockHelpFailed", "积木帮助读取失败");
    case "getScratchGuide":
      return `${result?.title || result?.topic || args?.topic || t("guide", "指南")} 已读取`;
    case "runJavaScript":
      return t("jsDone", "JS 执行完成{duration}", {duration: result?.durationMs ? ` · ${Math.round(result.durationMs)}ms` : ""});
    case "rwExec": {
      const command = args?.command || result?.command || "";
      const code = result?.status ?? status;
      return `$ ${command}  [${code}]`;
    }
    case "getProjectOverview":
      return t("projectOverview", "项目概览 · {n} 个文件", {n: asArray(result?.files).length});
    case "listFiles":
      return t("listedFiles", "列出 {n} 个文件", {n: Array.isArray(result) ? result.length : asArray(result?.files).length});
    default:
      return t("done", "执行完成");
  }
};

const buildEntries = (toolCalls: ToolCall[], toolResults: ChatMessage[]): ToolEntry[] =>
  toolCalls.map((toolCall) => {
    const resultMessage = toolResults.find((item) => item.tool_call_id === toolCall.id);
    const args = safeParseJson(toolCall.function.arguments) ?? {};
    const result = safeParseJson(resultMessage?.content || "");
    const status = getToolCallStatus(resultMessage);
    return {
      id: toolCall.id,
      name: toolCall.function.name,
      args,
      rawArguments: toolCall.function.arguments,
      formattedArguments: tryFormatJson(toolCall.function.arguments),
      result,
      rawResult: resultMessage?.content || "",
      formattedResult: tryFormatJson(resultMessage?.content || ""),
      status,
      summary: getToolSummary(toolCall.function.name, args, result, status),
    };
  });

const STATUS_LABELS: Record<ToolCallStatus, string> = {
  running: t("running", "执行中"),
  success: t("completed", "完成"),
  error: t("failed", "失败"),
};

const TOOL_LABELS: Record<string, string> = {
  applyPatch: t("toolModifyFile", "修改文件"),
  getDiagnostics: t("toolRunDiagnostics", "运行诊断"),
  readFile: t("toolReadFile", "读取文件"),
  searchFiles: t("toolSearchFiles", "搜索文件"),
  searchBlocks: t("toolSearchBlocks", "搜索积木"),
  getBlockHelp: t("toolGetBlockHelp", "查看积木"),
  getScratchGuide: t("toolGetGuide", "读取指南"),
  getProjectOverview: t("toolProjectOverview", "项目概览"),
  listFiles: t("toolListFiles", "列出文件"),
  runJavaScript: t("toolRunJS", "运行 JS"),
  rwExec: t("toolRwExec", "rw 终端命令"),
};

const parsePatchDiff = (patch: string): DiffFile[] => {
  const files: DiffFile[] = [];
  let current: DiffFile | null = null;
  let oldLine = 0;
  let newLine = 0;

  String(patch || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .forEach((line) => {
      if (line.startsWith("*** Update File:")) {
        current = {
          path: line.slice("*** Update File:".length).trim(),
          added: 0,
          deleted: 0,
          lines: [],
          truncated: false,
        };
        files.push(current);
        oldLine = 0;
        newLine = 0;
        return;
      }

      if (!current || line === "*** Begin Patch" || line === "*** End Patch") return;

      if (current.lines.length >= MAX_DIFF_LINES) {
        current.truncated = true;
        return;
      }

      const hunkMatch = /^@@(?:\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?)?/.exec(line);
      if (hunkMatch) {
        oldLine = Number(hunkMatch[1] || 0);
        newLine = Number(hunkMatch[2] || 0);
        current.lines.push({ kind: "meta", text: line || "@@" });
        return;
      }

      if (line.startsWith("+")) {
        current.added += 1;
        current.lines.push({ kind: "add", text: line.slice(1), newLine: newLine || undefined });
        if (newLine) newLine += 1;
        return;
      }

      if (line.startsWith("-")) {
        current.deleted += 1;
        current.lines.push({ kind: "delete", text: line.slice(1), oldLine: oldLine || undefined });
        if (oldLine) oldLine += 1;
        return;
      }

      if (line.startsWith(" ")) {
        current.lines.push({
          kind: "context",
          text: line.slice(1),
          oldLine: oldLine || undefined,
          newLine: newLine || undefined,
        });
        if (oldLine) oldLine += 1;
        if (newLine) newLine += 1;
        return;
      }

      current.added += 1;
      current.lines.push({ kind: "add", text: line, newLine: newLine || undefined });
      if (newLine) newLine += 1;
    });

  return files.filter((file) => file.path);
};

const collectChangedFiles = (entries: ToolEntry[]) => {
  const byPath = new Map<string, { path: string; added: number; deleted: number; operations: number }>();

  entries.forEach((entry) => {
    if (entry.name !== "applyPatch") return;
    const diffFiles = parsePatchDiff(entry.args?.patch || "");
    diffFiles.forEach((file) => {
      const existing = byPath.get(file.path) || { path: file.path, added: 0, deleted: 0, operations: 0 };
      existing.added += file.added;
      existing.deleted += file.deleted;
      byPath.set(file.path, existing);
    });
    asArray(entry.result?.syncResults).forEach((syncResult: any) => {
      const path = syncResult?.path;
      if (!path) return;
      const existing = byPath.get(path) || { path, added: 0, deleted: 0, operations: 0 };
      existing.operations += Number(syncResult?.operationCount || 0);
      byPath.set(path, existing);
    });
  });

  return [...byPath.values()];
};

const countDiagnostics = (entries: ToolEntry[]) =>
  entries.reduce(
    (acc, entry) => {
      const diagnostics = asArray(entry.result?.diagnostics);
      diagnostics.forEach((item: any) => {
        acc.errors += asArray(item?.errors).length;
        acc.warnings += asArray(item?.warnings).length;
      });
      return acc;
    },
    { errors: 0, warnings: 0 },
  );

const ToolIcon = ({ status }: { status: ToolCallStatus }) => (
  <span className={`${toolStyles.toolCallGlyph} ${toolStyles[`toolCallGlyph${status}`]}`}>
    {status === "running" ? "" : status === "success" ? "✓" : "!"}
  </span>
);

const renderDiff = (entry: ToolEntry) => {
  const diffFiles = parsePatchDiff(entry.args?.patch || "");
  if (diffFiles.length === 0) return null;

  return (
    <div className={toolStyles.diffStack}>
      {diffFiles.map((file) => (
        <details key={file.path} className={toolStyles.diffFile} open={diffFiles.length <= 2}>
          <summary className={toolStyles.diffFileHeader}>
            <span className={toolStyles.diffFilePath}>{file.path}</span>
            <span className={toolStyles.diffStats}>
              <span className={toolStyles.diffAdded}>+{file.added}</span>
              <span className={toolStyles.diffDeleted}>-{file.deleted}</span>
            </span>
          </summary>
          <div className={toolStyles.diffBody}>
            {file.lines.map((line, index) => (
              <div key={`${file.path}-${index}`} className={`${toolStyles.diffLine} ${toolStyles[`diffLine${line.kind}`]}`}>
                <span className={toolStyles.diffLineNumber}>{line.oldLine ?? ""}</span>
                <span className={toolStyles.diffLineNumber}>{line.newLine ?? ""}</span>
                <span className={toolStyles.diffMarker}>
                  {line.kind === "add" ? "+" : line.kind === "delete" ? "-" : line.kind === "meta" ? "·" : " "}
                </span>
                <code>{line.text || " "}</code>
              </div>
            ))}
            {file.truncated ? <div className={toolStyles.diffTruncated}>{t("diffTruncated", "已截断较长 diff")}</div> : null}
          </div>
        </details>
      ))}
    </div>
  );
};

const renderResultPreview = (entry: ToolEntry) => {
  if (entry.status === "running") {
    return <div className={toolStyles.toolCallMuted}>{t("toolStillRunning", "工具仍在运行...")}</div>;
  }

  if (entry.status === "error") {
    return <div className={toolStyles.toolErrorBox}>{entry.result?.error || entry.rawResult || t("toolFailed", "工具调用失败")}</div>;
  }

  if (entry.name === "applyPatch") {
    return (
      <div className={toolStyles.toolResultGrid}>
        <span>{t("kindFile", "文件")}</span>
        <strong>{asArray(entry.result?.changedFiles).length || parsePatchDiff(entry.args?.patch || "").length}</strong>
        <span>{t("scriptOps", "脚本操作")}</span>
        <strong>{entry.result?.scriptOperationCount ?? 0}</strong>
      </div>
    );
  }

  if (entry.name === "getDiagnostics") {
    const diagnostics = countDiagnostics([entry]);
    return (
      <div className={toolStyles.toolResultGrid}>
        <span>{t("status", "状态")}</span>
        <strong>{entry.result?.valid ? t("passed", "通过") : t("needsFix", "需修复")}</strong>
        <span>{t("error", "错误")}</span>
        <strong>{diagnostics.errors}</strong>
        <span>{t("warning", "警告")}</span>
        <strong>{diagnostics.warnings}</strong>
      </div>
    );
  }

  if (entry.name === "readFile") {
    return (
      <div className={toolStyles.toolResultGrid}>
        <span>{t("path", "路径")}</span>
        <strong>{entry.result?.path || entry.args?.path}</strong>
        <span>{t("lineCount", "行数")}</span>
        <strong>{entry.result?.totalLines ?? "?"}</strong>
      </div>
    );
  }

  return <pre className={toolStyles.toolCompactJson}>{entry.formattedResult || t("noResult", "无返回内容")}</pre>;
};

const ToolCallViewerImpl: React.FC<ToolCallViewerProps> = ({
  toolCalls,
  toolResults = [],
}) => {
  const [expanded, setExpanded] = React.useState(false);
  const [expandedDetails, setExpandedDetails] = React.useState<Record<string, boolean>>({});

  const entries = React.useMemo(() => buildEntries(toolCalls, toolResults), [toolCalls, toolResults]);
  const runningCount = entries.filter((entry) => entry.status === "running").length;
  const successCount = entries.filter((entry) => entry.status === "success").length;
  const errorCount = entries.filter((entry) => entry.status === "error").length;
  const changedFiles = React.useMemo(() => collectChangedFiles(entries), [entries]);
  const diagnostics = React.useMemo(() => countDiagnostics(entries), [entries]);
  const hasRunning = runningCount > 0;

  React.useEffect(() => {
    setExpandedDetails((previous) => {
      let changed = false;
      const next = { ...previous };
      entries.forEach((entry) => {
        if (entry.name === "applyPatch" && entry.status !== "error" && next[entry.id] === undefined) {
          next[entry.id] = true;
          changed = true;
        }
      });
      return changed ? next : previous;
    });
  }, [entries]);

  const toggleDetail = (id: string) => {
    setExpandedDetails((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const latestEntry = entries[entries.length - 1];
  const latestToolLabel = latestEntry ? TOOL_LABELS[latestEntry.name] || latestEntry.name : t("tool", "工具");
  const headerTitle = hasRunning
    ? t("runningTool", "正在执行 {label}", {label: latestToolLabel})
    : errorCount > 0
      ? t("toolCallsFailed", "工具调用 · {n} 项失败", {n: errorCount})
      : entries.length === 1
        ? latestToolLabel
        : t("toolCallsCountHeader", "工具调用 · {n} 项", {n: entries.length});
  const headerMeta = hasRunning
    ? t("toolsCount", "{n} 个工具", {n: entries.length})
    : latestEntry?.summary || t("successCount", "{n} 成功", {n: successCount});

  return (
    <div className={`${toolStyles.toolCallSummary} ${hasRunning ? toolStyles.toolCallSummaryRunning : ""}`}>
      <button type="button" className={toolStyles.toolCallSummaryHeader} onClick={() => setExpanded((prev) => !prev)}>
        <span className={`${toolStyles.toolCallPulse} ${hasRunning ? toolStyles.toolCallPulseActive : ""}`} />
        <span className={toolStyles.toolCallSummaryTitle}>{headerTitle}</span>
        {headerMeta ? <span className={toolStyles.toolCallSummaryMeta}>{headerMeta}</span> : null}
        <span className={toolStyles.toolCallChevron}>{expanded ? "⌃" : "⌄"}</span>
      </button>

      {expanded ? (
        <div className={toolStyles.toolCallBody}>
          {changedFiles.length > 0 || diagnostics.errors > 0 || diagnostics.warnings > 0 ? (
            <div className={toolStyles.toolRunSummary}>
              {changedFiles.length > 0 ? (
                <div className={toolStyles.changedFilesPanel}>
                  <div className={toolStyles.changedFilesHeader}>
                    <strong>{t("filesChanged", "{n} 个文件已更改", {n: changedFiles.length})}</strong>
                    <span>
                      +{changedFiles.reduce((sum, file) => sum + file.added, 0)} -
                      {changedFiles.reduce((sum, file) => sum + file.deleted, 0)}
                    </span>
                  </div>
                  <div className={toolStyles.changedFileList}>
                    {changedFiles.map((file) => (
                      <div key={file.path} className={toolStyles.changedFileItem}>
                        <span>{file.path}</span>
                        <span>
                          <b className={toolStyles.diffAdded}>+{file.added}</b>{" "}
                          <b className={toolStyles.diffDeleted}>-{file.deleted}</b>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              {diagnostics.errors > 0 || diagnostics.warnings > 0 ? (
                <div className={toolStyles.diagnosticPills}>
                  <span className={diagnostics.errors > 0 ? toolStyles.diagnosticPillError : toolStyles.diagnosticPillOk}>
                    {t("errorsCount", "{n} 个错误", {n: diagnostics.errors})}
                  </span>
                  <span className={diagnostics.warnings > 0 ? toolStyles.diagnosticPillWarn : toolStyles.diagnosticPillOk}>
                    {t("warningsCount", "{n} 个警告", {n: diagnostics.warnings})}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className={toolStyles.toolCallList}>
            {entries.map((entry) => (
              <div
                key={entry.id}
                className={`${toolStyles.toolCallItem} ${
                  entry.status === "running" ? toolStyles.toolCallItemRunning : ""
                }`}
              >
                <button type="button" className={toolStyles.toolCallItemHeader} onClick={() => toggleDetail(entry.id)}>
                  <ToolIcon status={entry.status} />
                  <span className={toolStyles.toolCallName}>{TOOL_LABELS[entry.name] || entry.name}</span>
                  <span className={toolStyles.toolCallSummaryLine}>{entry.summary}</span>
                  <span className={`${toolStyles.toolCallStatus} ${toolStyles[`toolCallStatus${entry.status}`]}`}>
                    {STATUS_LABELS[entry.status]}
                  </span>
                </button>
                {expandedDetails[entry.id] ? (
                  <div className={toolStyles.toolCallDetail}>
                    {renderDiff(entry)}
                    <div className={toolStyles.toolCallSection}>
                      <div className={toolStyles.toolCallSectionTitle}>{t("result", "结果")}</div>
                      {renderResultPreview(entry)}
                    </div>
                    <details className={toolStyles.rawToolDetails}>
                      <summary>{t("rawArgsReturn", "原始参数 / 返回")}</summary>
                      <div className={toolStyles.toolCallRawGrid}>
                        <div className={toolStyles.toolCallSection}>
                          <div className={toolStyles.toolCallSectionTitle}>{t("param", "参数")}</div>
                          <pre>{entry.formattedArguments || "{}"}</pre>
                        </div>
                        <div className={toolStyles.toolCallSection}>
                          <div className={toolStyles.toolCallSectionTitle}>{t("return", "返回")}</div>
                          <pre>{entry.formattedResult || stringifyCompact(entry.rawResult) || t("noResult", "无返回内容")}</pre>
                        </div>
                      </div>
                    </details>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};

const areToolCallViewerPropsEqual = (previous: ToolCallViewerProps, next: ToolCallViewerProps) => {
  if (previous.toolCalls.length !== next.toolCalls.length) return false;
  if (previous.toolCalls.some((toolCall, index) => toolCall !== next.toolCalls[index])) return false;

  const previousResults = previous.toolResults || [];
  const nextResults = next.toolResults || [];
  if (previousResults.length !== nextResults.length) return false;
  return previousResults.every((result, index) => result === nextResults[index]);
};

export const ToolCallViewer = React.memo(ToolCallViewerImpl, areToolCallViewerPropsEqual);
