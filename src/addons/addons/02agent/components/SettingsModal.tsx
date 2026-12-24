import {t} from "../l10n";
import * as React from "react";
import settings from "../ui/Settings.module.less";
import { Agent, AgentModel } from "../types";
import { PROVIDER_DEFAULT_CONTEXT_WINDOWS, PROVIDER_DEFAULT_URLS } from "../constants";

type SettingsSection = "agents" | "appearance" | "debug" | "about";
type ThemeMode = "dark" | "light";
type UiSkin = "02" | "mistwarp";

interface SettingsModalProps {
    agents: Agent[];
    editingAgent: Agent | null;
    onSaveAgent: (agent: Agent) => void;
    onDeleteAgent: (id: string) => void;
    onExportAgent: (id: string) => void;
    onImportAgent: (file: File) => Promise<void>;
    onEditAgent: (agent: Agent | null) => void;
    themeMode: ThemeMode;
    onThemeModeChange: (theme: ThemeMode) => void;
    uiSkin?: UiSkin;
    onUiSkinChange?: (skin: UiSkin) => void;
    debugMode: boolean;
    onToggleDebugMode: (next: boolean) => void;
    onOpenBenchmark: () => void;
    onClose: () => void;
    isCompact?: boolean;
}

const CONTEXT_WINDOW_OPTIONS = [
    { value: 32000, label: "32K" },
    { value: 64000, label: "64K" },
    { value: 128000, label: "128K" },
    { value: 200000, label: "200K" },
    { value: 256000, label: "256K" },
    { value: 512000, label: "512K" },
    { value: 1000000, label: "1M" },
];

const isPresetContextWindow = (value?: number) =>
    value !== undefined && CONTEXT_WINDOW_OPTIONS.some((option) => option.value === value);

const PROVIDER_LABELS: Record<Agent["provider"], string> = {
    openai: "OpenAI",
    zhipu: t("providerZhipu", "智谱清言"),
    deepseek: "DeepSeek",
    anthropic: "Anthropic",
    google: "Google",
    azure: "Azure",
    custom: t("providerCustomOpenAI", "自定义 OpenAI"),
    custom_anthropic: t("providerCustomAnthropic", "自定义 Anthropic"),
};

const createDefaultModel = (): AgentModel => ({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: "My GPT-4o",
    modelId: "gpt-4o",
    contextWindow: PROVIDER_DEFAULT_CONTEXT_WINDOWS.openai,
});

const getDefaultModelForProvider = (provider: Agent["provider"]) => {
    if (provider === "zhipu") return { name: "GLM-4", modelId: "glm-4", contextWindow: PROVIDER_DEFAULT_CONTEXT_WINDOWS.zhipu };
    if (provider === "deepseek") return { name: "DeepSeek Chat", modelId: "deepseek-chat", contextWindow: PROVIDER_DEFAULT_CONTEXT_WINDOWS.deepseek };
    if (provider === "anthropic" || provider === "custom_anthropic") {
        return {
            name: "Claude 3.5 Sonnet",
            modelId: "claude-3-5-sonnet-latest",
            contextWindow: PROVIDER_DEFAULT_CONTEXT_WINDOWS[provider],
        };
    }
    const contextWindow = PROVIDER_DEFAULT_CONTEXT_WINDOWS[provider];
    return {
        name: "GPT-4o",
        modelId: "gpt-4o",
        ...(contextWindow ? { contextWindow } : {}),
    };
};

interface FetchedModel {
    id: string;
    name: string;
}

const normalizeModelsUrl = (baseUrl: string) => {
    const normalized = baseUrl.trim().replace(/\/$/, "");
    if (!normalized) return "";
    if (normalized.endsWith("/models")) return normalized;
    if (normalized.endsWith("/chat/completions")) return normalized.slice(0, -"/chat/completions".length) + "/models";
    return `${normalized}/models`;
};

const getModelDisplayName = (model: Record<string, unknown>) => {
    const value = model.display_name || model.displayName || model.name || model.id;
    return typeof value === "string" ? value : "";
};

const parseModelResponse = (payload: unknown): FetchedModel[] => {
    const candidate = payload as Record<string, unknown>;
    const rawModels = Array.isArray(candidate?.data)
        ? candidate.data
        : Array.isArray(candidate?.models)
            ? candidate.models
            : Array.isArray(payload)
                ? payload
                : [];

    return rawModels
        .map((item) => {
            if (!item || typeof item !== "object") return null;
            const model = item as Record<string, unknown>;
            const idValue = model.id || model.name;
            if (typeof idValue !== "string" || !idValue.trim()) return null;
            return {
                id: idValue,
                name: getModelDisplayName(model) || idValue,
            };
        })
        .filter((item): item is FetchedModel => Boolean(item));
};

const fetchProviderModels = async (provider: Agent["provider"], baseUrl: string, apiKey: string, signal?: AbortSignal) => {
    const url = normalizeModelsUrl(baseUrl || PROVIDER_DEFAULT_URLS[provider] || "");
    if (!url) throw new Error(t("needBaseUrl", "请先填写 Base URL"));
    if (!apiKey.trim()) throw new Error(t("needApiKey", "请先填写 API Key"));

    const headers: Record<string, string> = {};
    if (provider === "anthropic" || provider === "custom_anthropic") {
        headers["x-api-key"] = apiKey.trim();
        headers["anthropic-version"] = "2023-06-01";
        headers["anthropic-dangerous-direct-browser-access"] = "true";
    } else {
        headers.Authorization = `Bearer ${apiKey.trim()}`;
    }

    const response = await fetch(url, { headers, signal });
    if (!response.ok) {
        const errorText = await response.text().catch(() => "");
        throw new Error(t("fetchModelsFailed", "获取模型列表失败：{status} {statusText}{detail}", {status: response.status, statusText: response.statusText, detail: errorText ? ` - ${errorText}` : ""}));
    }

    const models = parseModelResponse(await response.json());
    if (models.length === 0) throw new Error(t("noModelsReturned", "接口没有返回可用模型"));
    return models;
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
    agents,
    editingAgent,
    onSaveAgent,
    onDeleteAgent,
    onExportAgent,
    onImportAgent,
    onEditAgent,
    themeMode,
    onThemeModeChange,
    uiSkin = "02",
    onUiSkinChange,
    debugMode,
    onToggleDebugMode,
    onOpenBenchmark,
    onClose,
    isCompact,
}) => {
    const fileInputRef = React.useRef<HTMLInputElement | null>(null);
    const [activeSection, setActiveSection] = React.useState<SettingsSection>("agents");
    const [formData, setFormData] = React.useState<Partial<Agent>>({ provider: "openai" });
    const [models, setModels] = React.useState<AgentModel[]>([createDefaultModel()]);
    const [fetchedModels, setFetchedModels] = React.useState<FetchedModel[]>([]);
    const [selectedFetchedModelId, setSelectedFetchedModelId] = React.useState("");
    const [isFetchingModels, setIsFetchingModels] = React.useState(false);
    const [modelFetchMessage, setModelFetchMessage] = React.useState("");

    React.useEffect(() => {
        if (editingAgent) {
            setActiveSection("agents");
            setFormData({
                provider: editingAgent.provider,
                name: editingAgent.name || (editingAgent as any).displayName || "",
                baseUrl: editingAgent.baseUrl,
                apiKey: editingAgent.apiKey,
            });
            setModels(
                editingAgent.models || [
                    {
                        id: `${editingAgent.id}-model`,
                        name: (editingAgent as any).displayName || "Default Model",
                        modelId: (editingAgent as any).modelName || "gpt-3.5-turbo",
                        maxTokens: (editingAgent as any).maxTokens,
                        contextWindow: (editingAgent as any).contextWindow,
                    },
                ],
            );
            return;
        }

        setFormData({ provider: "openai", baseUrl: PROVIDER_DEFAULT_URLS.openai });
        setModels([createDefaultModel()]);
    }, [editingAgent]);

    const handleFetchModels = React.useCallback(
        async (options?: { silent?: boolean; signal?: AbortSignal }) => {
            const provider = formData.provider || "openai";
            const baseUrl = formData.baseUrl?.trim() || PROVIDER_DEFAULT_URLS[provider] || "";
            const apiKey = formData.apiKey || "";

            if (!apiKey.trim()) {
                if (!options?.silent) setModelFetchMessage(t("modelKeyHint", "填写 API Key 后会自动获取模型列表，也可以继续手动输入模型 ID。"));
                return;
            }

            setIsFetchingModels(true);
            if (!options?.silent) setModelFetchMessage(t("fetchingModels", "正在获取模型列表..."));

            try {
                const nextModels = await fetchProviderModels(provider, baseUrl, apiKey, options?.signal);
                setFetchedModels(nextModels);
                setSelectedFetchedModelId((previous) => previous || nextModels[0]?.id || "");
                setModelFetchMessage(t("fetchedModels", "已获取 {n} 个模型，可从下拉选择或继续自定义输入。", {n: nextModels.length}));
            } catch (error) {
                if (options?.signal?.aborted) return;
                setFetchedModels([]);
                setSelectedFetchedModelId("");
                setModelFetchMessage(error instanceof Error ? error.message : t("fetchModelsError", "获取模型列表失败"));
            } finally {
                if (!options?.signal?.aborted) setIsFetchingModels(false);
            }
        },
        [formData.apiKey, formData.baseUrl, formData.provider],
    );

    React.useEffect(() => {
        setFetchedModels([]);
        setSelectedFetchedModelId("");
        setModelFetchMessage("");
    }, [formData.provider, formData.baseUrl]);

    React.useEffect(() => {
        if (!formData.apiKey?.trim()) return;
        const controller = new AbortController();
        const timeout = window.setTimeout(() => {
            void handleFetchModels({ silent: true, signal: controller.signal });
        }, 600);

        return () => {
            window.clearTimeout(timeout);
            controller.abort();
        };
    }, [formData.apiKey, formData.baseUrl, formData.provider, handleFetchModels]);

    const handleProviderChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
        const provider = event.target.value as Agent["provider"];
        const defaults = getDefaultModelForProvider(provider);
        const baseUrl = PROVIDER_DEFAULT_URLS[provider] || "";
        setFormData((previous) => ({ ...previous, provider, baseUrl }));

        if (models.length === 1) {
            setModels([{ ...models[0], ...defaults }]);
        }
    };

    const updateModel = (id: string, field: keyof AgentModel, value: string | number | undefined) => {
        setModels((previous) => previous.map((model) => (model.id === id ? { ...model, [field]: value } : model)));
    };

    const removeModel = (id: string) => {
        setModels((previous) => previous.filter((model) => model.id !== id));
    };

    const addModel = () => {
        setModels((previous) => [...previous, createDefaultModel()]);
    };

    const addFetchedModel = () => {
        const selected = fetchedModels.find((model) => model.id === selectedFetchedModelId);
        if (!selected) return;

        setModels((previous) => {
            if (previous.some((model) => model.modelId === selected.id)) return previous;
            return [
                ...previous,
                {
                    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    name: selected.name || selected.id,
                    modelId: selected.id,
                },
            ];
        });
    };

    const handleSave = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const provider = formData.provider || "openai";
        const validModels = models.filter((model) => model.name.trim() && model.modelId.trim());

        if (validModels.length === 0) {
            window.alert(t("needOneModel", "请至少添加一个有效模型"));
            return;
        }

        onSaveAgent({
            id: editingAgent?.id || `${Date.now()}`,
            provider,
            baseUrl: formData.baseUrl?.trim() || PROVIDER_DEFAULT_URLS[provider] || "",
            apiKey: formData.apiKey || "",
            name: formData.name?.trim() || PROVIDER_LABELS[provider] || "Custom Agent",
            models: validModels,
        });
    };

    const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;

        try {
            await onImportAgent(file);
            setActiveSection("agents");
        } catch (error) {
            window.alert(error instanceof Error ? error.message : t("importError", "导入失败"));
        } finally {
            event.target.value = "";
        }
    };

    const sectionTitle =
        activeSection === "agents"
            ? t("tabModels", "模型")
            : activeSection === "appearance"
                ? t("tabAppearance", "外观")
                : activeSection === "debug"
                    ? t("tabDebug", "调试")
                    : t("tabAbout", "关于");
    const sectionDescription = {
        "agents": t("manageAgents", "管理 Agents"),
        'appearance': "",
        "debug": t("benchmarkTitle", "性能基准与开发者工具"),
        "about": t("aboutProject", "关于本项目")
    }[activeSection] || ""

    return (
        <div className={settings.overlay} onClick={onClose}>
            <div
                className={`${settings.modal} ${isCompact ? settings.modalCompact : ""}`}
                onClick={(event) => event.stopPropagation()}
            >
                <aside className={settings.settingsNav}>
                    <div className={settings.settingsTitle}>
                        <h3>{t("settings", "设置")}</h3>
                    </div>
                    <nav className={settings.navList} aria-label={t("settingsCategories", "设置分类")}>
                        {[
                            ["agents", t("tabModels", "模型")],
                            ["appearance", t("tabAppearance", "外观")],
                            ["debug", t("tabDebug", "调试")],
                            ["about", t("tabAbout", "关于")],
                        ].map(([id, label]) => (
                            <button
                                key={id}
                                type="button"
                                className={`${settings.navItem} ${activeSection === id ? settings.navItemActive : ""}`}
                                onClick={() => setActiveSection(id as SettingsSection)}
                            >
                                <span>{label}</span>
                            </button>
                        ))}
                    </nav>
                    <div className={settings.navFooter}>
                        <button type="button" className={settings.button} onClick={() => fileInputRef.current?.click()}>
                            {t("importAgent", "导入 Agent")}
                        </button>
                        <button type="button" className={settings.ghostButton} onClick={onClose}>
                            {t("close", "关闭")}
                        </button>
                    </div>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="application/json,.json"
                        className={settings.fileInput}
                        onChange={(event) => void handleImport(event)}
                    />
                </aside>

                <main className={settings.settingsMain}>
                    <header className={settings.settingsHeader}>
                        <div>
                            <h4>{sectionTitle}</h4>
                            <p>{sectionDescription}</p>
                        </div>
                    </header>

                    <div className={settings.settingsContent}>
                        {activeSection === "agents" ? (
                            <div className={settings.sectionStack}>
                                <section className={settings.card}>
                                    <div className={settings.cardHeader}>
                                        <div>
                                            <h5>{editingAgent ? t("editAgent", "编辑 Agent") : t("addAgent", "添加 Agent")}</h5>
                                            <p>{t("agentsDesc", "一个 Agent 可以包含多个模型，顶部模型选择栏会展开显示这些模型。")}</p>
                                        </div>
                                    </div>
                                    <form className={settings.cardBody} onSubmit={handleSave}>
                                        <div className={settings.formGrid}>
                                            <label className={settings.field}>
                                                <span className={settings.label}>{t("name", "名称")}</span>
                                                <input
                                                    className={settings.input}
                                                    value={formData.name || ""}
                                                    onChange={(event) => setFormData({ ...formData, name: event.target.value })}
                                                    placeholder={t("agentNameExample", "例如：我的 OpenAI")}
                                                    required
                                                />
                                            </label>
                                            <label className={settings.field}>
                                                <span className={settings.label}>{t("provider", "供应商")}</span>
                                                <select
                                                    className={settings.select}
                                                    value={formData.provider || "openai"}
                                                    onChange={handleProviderChange}
                                                >
                                                    <option value="openai">OpenAI</option>
                                                    <option value="zhipu">{t("providerZhipu", "智谱清言")}</option>
                                                    <option value="anthropic">Anthropic</option>
                                                    <option value="deepseek">DeepSeek</option>
                                                    <option value="custom">{t("providerCustomOpenAICompat", "自定义 OpenAI 兼容接口")}</option>
                                                    <option value="custom_anthropic">{t("providerCustomAnthropicCompat", "自定义 Anthropic 兼容接口")}</option>
                                                </select>
                                            </label>
                                            <label className={`${settings.field} ${settings.fieldFull}`}>
                                                <span className={settings.label}>Base URL</span>
                                                <input
                                                    className={settings.input}
                                                    value={formData.baseUrl || ""}
                                                    onChange={(event) => setFormData({ ...formData, baseUrl: event.target.value })}
                                                    placeholder={t("defaultBaseUrlHint", "留空使用供应商默认地址")}
                                                />
                                            </label>
                                            <label className={`${settings.field} ${settings.fieldFull}`}>
                                                <span className={settings.label}>API Key</span>
                                                <input
                                                    className={settings.input}
                                                    type="password"
                                                    value={formData.apiKey || ""}
                                                    onChange={(event) => setFormData({ ...formData, apiKey: event.target.value })}
                                                    placeholder="sk-..."
                                                />
                                            </label>
                                        </div>

                                        <div className={settings.cardHeader}>
                                            <div>
                                                <h5>{t("modelList", "模型列表")}</h5>
                                                <p>{t("modelListDesc", "配置 API Key 后会自动通过 API 获取模型列表；也可以继续手动输入自定义模型 ID。")}</p>
                                            </div>
                                            <button type="button" className={settings.button} onClick={addModel}>
                                                {t("addModel", "添加模型")}
                                            </button>
                                        </div>
                                        <div className={settings.modelFetchPanel}>
                                            <div className={settings.modelFetchControls}>
                                                <select
                                                    className={settings.select}
                                                    value={selectedFetchedModelId}
                                                    onChange={(event) => setSelectedFetchedModelId(event.target.value)}
                                                    disabled={fetchedModels.length === 0}
                                                >
                                                    {fetchedModels.length === 0 ? <option value="">{t("noModelsAvailable", "暂无可选模型")}</option> : null}
                                                    {fetchedModels.map((model) => (
                                                        <option key={model.id} value={model.id}>
                                                            {model.name === model.id ? model.id : `${model.name} (${model.id})`}
                                                        </option>
                                                    ))}
                                                </select>
                                                <button
                                                    type="button"
                                                    className={settings.button}
                                                    onClick={() => void handleFetchModels()}
                                                    disabled={isFetchingModels}
                                                >
                                                    {isFetchingModels ? t("fetching", "获取中...") : t("refreshModels", "刷新模型")}
                                                </button>
                                                <button
                                                    type="button"
                                                    className={settings.button}
                                                    onClick={addFetchedModel}
                                                    disabled={!selectedFetchedModelId}
                                                >
                                                    {t("addSelectedModels", "添加选中模型")}
                                                </button>
                                            </div>
                                            <div className={settings.hint}>
                                                {modelFetchMessage || t("modelIdHint", "模型 ID 输入框支持从已获取列表选择，也支持直接输入自定义模型。")}
                                            </div>
                                            <datalist id="02agent-fetched-models">
                                                {fetchedModels.map((model) => (
                                                    <option key={model.id} value={model.id} label={model.name} />
                                                ))}
                                            </datalist>
                                        </div>
                                        <div className={settings.modelsTable}>
                                            {models.map((model) => (
                                                <div key={model.id} className={settings.modelRow}>
                                                    <input
                                                        className={settings.input}
                                                        value={model.name}
                                                        onChange={(event) => updateModel(model.id, "name", event.target.value)}
                                                        placeholder={t("displayName", "显示名称")}
                                                        required
                                                    />
                                                    <input
                                                        className={settings.input}
                                                        list="02agent-fetched-models"
                                                        value={model.modelId}
                                                        onChange={(event) => updateModel(model.id, "modelId", event.target.value)}
                                                        placeholder={t("modelId", "模型 ID")}
                                                        required
                                                    />
                                                    <input
                                                        className={settings.input}
                                                        type="number"
                                                        min={2048}
                                                        max={1000000}
                                                        value={model.maxTokens || ""}
                                                        onChange={(event) =>
                                                            updateModel(
                                                                model.id,
                                                                "maxTokens",
                                                                event.target.value ? Number(event.target.value) : undefined,
                                                            )
                                                        }
                                                        placeholder="Max Tokens"
                                                    />
                                                    <div className={settings.contextWindowControl}>
                                                        <select
                                                            className={settings.select}
                                                            value={
                                                                model.contextWindow === undefined
                                                                    ? ""
                                                                    : isPresetContextWindow(model.contextWindow)
                                                                        ? String(model.contextWindow)
                                                                        : "custom"
                                                            }
                                                            onChange={(event) => {
                                                                const nextValue = event.target.value;
                                                                if (!nextValue) {
                                                                    updateModel(model.id, "contextWindow", undefined);
                                                                    return;
                                                                }
                                                                if (nextValue === "custom") {
                                                                    updateModel(model.id, "contextWindow", 100000);
                                                                    return;
                                                                }
                                                                updateModel(model.id, "contextWindow", Number(nextValue));
                                                            }}
                                                            title={t("contextWindow", "上下文窗口")}
                                                        >
                                                            <option value="">{t("followDefault", "跟随默认")}</option>
                                                            {CONTEXT_WINDOW_OPTIONS.map((option) => (
                                                                <option key={option.value} value={option.value}>
                                                                    {option.label}
                                                                </option>
                                                            ))}
                                                            <option value="custom">{t("custom", "自定义")}</option>
                                                        </select>
                                                        {model.contextWindow !== undefined &&
                                                            !isPresetContextWindow(model.contextWindow) ? (
                                                            <input
                                                                className={`${settings.input} ${settings.contextWindowInput}`}
                                                                type="number"
                                                                min={1024}
                                                                max={10000000}
                                                                value={model.contextWindow || ""}
                                                                onChange={(event) =>
                                                                    updateModel(
                                                                        model.id,
                                                                        "contextWindow",
                                                                        event.target.value
                                                                            ? Number(event.target.value)
                                                                            : undefined,
                                                                    )
                                                                }
                                                                placeholder="tokens"
                                                            />
                                                        ) : null}
                                                    </div>
                                                    <button
                                                        type="button"
                                                        className={settings.dangerButton}
                                                        onClick={() => removeModel(model.id)}
                                                        disabled={models.length <= 1}
                                                    >
                                                        {t("remove", "删除")}
                                                    </button>
                                                </div>
                                            ))}
                                        </div>

                                        <div className={`${settings.toolbar} ${settings.formActions}`}>
                                            <div className={settings.actions}>
                                                {editingAgent ? (
                                                    <button type="button" className={settings.button} onClick={() => onEditAgent(null)}>
                                                        {t("cancelEdit", "取消编辑")}
                                                    </button>
                                                ) : null}
                                                <button type="submit" className={settings.primaryButton}>
                                                    {editingAgent ? t("saveChanges", "保存修改") : t("addAgent", "添加 Agent")}
                                                </button>
                                            </div>
                                        </div>
                                    </form>
                                </section>

                                <section className={settings.card}>
                                    <div className={settings.cardHeader}>
                                        <div>
                                            <h5>{t("configuredAgents", "已配置 Agent")}</h5>
                                        </div>
                                    </div>
                                    <div className={`${settings.cardBody} ${settings.agentList}`}>
                                        {agents.map((agent) => (
                                            <article key={agent.id} className={settings.agentItem}>
                                                <div className={settings.agentItemHeader}>
                                                    <div>
                                                        <div className={settings.agentName}>{agent.name || (agent as any).displayName}</div>
                                                        <div className={settings.agentProvider}>
                                                            {PROVIDER_LABELS[agent.provider] || agent.provider}
                                                        </div>
                                                    </div>
                                                    <div className={settings.actions}>
                                                        <button type="button" className={settings.button} onClick={() => onEditAgent(agent)}>
                                                            {t("edit", "编辑")}
                                                        </button>
                                                        <button type="button" className={settings.button} onClick={() => onExportAgent(agent.id)}>
                                                            {t("export", "导出")}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={settings.dangerButton}
                                                            onClick={() => onDeleteAgent(agent.id)}
                                                        >
                                                            {t("remove", "删除")}
                                                        </button>
                                                    </div>
                                                </div>
                                                <div className={settings.modelList}>
                                                    {(agent.models || []).map((model) => (
                                                        <div key={model.id} className={settings.modelItem}>
                                                            <strong>{model.name}</strong>
                                                            <span>
                                                                {model.modelId}
                                                                {model.maxTokens ? ` · ${model.maxTokens}` : ""}
                                                            </span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </article>
                                        ))}
                                    </div>
                                </section>
                            </div>
                        ) : null}

                        {activeSection === "appearance" ? (
                            <div className={settings.sectionStack}>
                            <section className={settings.card}>
                                <div className={settings.cardHeader}>
                                    <div>
                                        <h5>{t("switchTheme", "切换主题")}</h5>
                                    </div>
                                </div>
                                <div className={settings.cardBody}>
                                    <div className={settings.themeChoices}>
                                        <button
                                            type="button"
                                            className={`${settings.themeChoice} ${themeMode === "dark" ? settings.themeChoiceActive : ""}`}
                                            onClick={() => onThemeModeChange("dark")}
                                        >
                                            <strong>{t("themeChoiceDark", "深色")}</strong>
                                            <span>{t("darkDesc", "接近 Codex 工作台的低亮度界面。")}</span>
                                        </button>
                                        <button
                                            type="button"
                                            className={`${settings.themeChoice} ${themeMode === "light" ? settings.themeChoiceActive : ""}`}
                                            onClick={() => onThemeModeChange("light")}
                                        >
                                            <strong>{t("themeChoiceLight", "浅色")}</strong>
                                            <span>{t("lightDesc", "适合明亮环境，保留同一套布局密度。")}</span>
                                        </button>
                                    </div>
                                </div>
                            </section>
                            <section className={settings.card}>
                                <div className={settings.cardHeader}>
                                    <div>
                                        <h5>{t("uiSkin", "界面风格")}</h5>
                                    </div>
                                </div>
                                <div className={settings.cardBody}>
                                    <div className={settings.themeChoices}>
                                        <button
                                            type="button"
                                            className={`${settings.themeChoice} ${uiSkin === "mistwarp" ? settings.themeChoiceActive : ""}`}
                                            onClick={() => onUiSkinChange?.("mistwarp")}
                                        >
                                            <strong>MistwarpUI</strong>
                                            <span>{t("mistwarpSkinDesc", "与 MistWarp 编辑器一致的界面风格与配色。")}</span>
                                        </button>
                                        <button
                                            type="button"
                                            className={`${settings.themeChoice} ${uiSkin === "02" ? settings.themeChoiceActive : ""}`}
                                            onClick={() => onUiSkinChange?.("02")}
                                        >
                                            <strong>02 UI</strong>
                                            <span>{t("ui02SkinDesc", "当前 02Agent 自带的工作台界面。")}</span>
                                        </button>
                                    </div>
                                </div>
                            </section>
                            </div>
                        ) : null}

                        {activeSection === "debug" ? (
                            <div className={settings.sectionStack}>
                                <section className={settings.card}>
                                    <div className={settings.cardHeader}>
                                        <div>
                                            <h5>{t("debugMode", "调试模式")}</h5>
                                            <p>{t("debugModeDesc", "开启后可从调试入口打开性能基准面板。")}</p>
                                        </div>
                                    </div>
                                    <div className={settings.cardBody}>
                                        <button
                                            type="button"
                                            className={`${settings.themeChoice} ${debugMode ? settings.themeChoiceActive : ""}`}
                                            onClick={() => onToggleDebugMode(!debugMode)}
                                        >
                                            <strong>{debugMode ? t("enabled", "已开启") : t("disabled", "已关闭")}</strong>
                                            <span>{t("debugModeDesc", "开启后可从调试入口打开性能基准面板。")}</span>
                                        </button>
                                    </div>
                                </section>
                                <section className={settings.card}>
                                    <div className={settings.cardHeader}>
                                        <div>
                                            <h5>{t("perfBenchmark", "性能基准")}</h5>
                                            <p>{t("benchmarkDesc", "在真实聊天渲染管线中测量流式输出的 FPS、掉帧与长任务，不会写入真实会话历史。")}</p>
                                        </div>
                                        <button
                                            type="button"
                                            className={settings.button}
                                            onClick={onOpenBenchmark}
                                            disabled={!debugMode}
                                        >
                                            {t("openBenchmark", "打开性能基准面板")}
                                        </button>
                                    </div>
                                </section>
                            </div>
                        ) : null}

                        {activeSection === "about" ? (
                            <>
                                <section className={settings.card}>
                                    <section className={settings.cardHeader}>
                                        <div>
                                            <h5>{t("contributors", "贡献者（排名不分先后）")}</h5>
                                            <ul className={settings.list}>
                                                <li>{t("contributor1", "白猫")}</li>
                                                <li>{t("contributor2", "酷可MC")}</li>
                                                <li>{t("contributor3", "0.2Studio 所有成员")}</li>
                                            </ul>
                                        </div>
                                    </section>
                                </section>
                                {/* <section className={settings.card}>
                                    <div className={settings.cardHeader}>
                                        <div>
                                            <h5>{t("uiArchitecture", "UI 架构")}</h5>
                                            <p>{t("uiArchitectureDesc", "核心界面已经拆分为主题、Shell、Chat、Composer、ToolCalls、Settings 模块。")}</p>
                                        </div>
                                    </div>
                                    <div className={settings.cardBody}>
                                        <p className={settings.hint}>
                                            {t("legacyStylesNote1", "旧的全局样式仍用于少量附件预览和历史兼容组件；新的核心界面使用 CSS Modules + CSS variables，")}
                                            {t("legacyStylesNote2", "之后继续迭代时可以按模块替换旧样式，而不是继续堆进一个巨大的样式文件。")}
                                        </p>
                                    </div>
                                </section> */}
                            </>
                        ) : null}
                    </div>
                </main>
            </div>
        </div>
    );
};
