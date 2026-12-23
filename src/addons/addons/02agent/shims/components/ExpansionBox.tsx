import * as React from "react";
import ReactDOM from "react-dom";
import WindowManager from "../../../../window-system/window-manager.js";

export interface ExpansionRect {
    width: number;
    height: number;
    translateX: number;
    translateY: number;
}

interface ExpansionBoxProps {
    id: string;
    title: string;
    minWidth: number;
    minHeight: number;
    borderRadius: number;
    themeMode?: "dark" | "light";
    children: React.ReactNode;
    containerInfo: ExpansionRect;
    onClose?: () => void;
    onMinimize?: () => void;
    onSizeChange?: (rect: ExpansionRect) => void;
}

const WINDOW_ID = "rw-02agent-window";

// 使用当前编辑器的自由窗口引擎承载 02Agent 对话界面。
// Launcher 浮动按钮由 userscript.js 的固定定位宿主渲染，不在此窗口内。
const ExpansionBox = ({
    title,
    minWidth,
    minHeight,
    children,
    containerInfo,
    onClose,
    onMinimize,
    onSizeChange
}: ExpansionBoxProps) => {
    const [host] = React.useState(() => {
        const el = document.createElement("div");
        el.className = "rw-02agent-window-host";
        Object.assign(el.style, {
            width: "100%",
            height: "100%",
            boxSizing: "border-box",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden"
        });
        return el;
    });
    const onCloseRef = React.useRef(onClose);
    const onMinimizeRef = React.useRef(onMinimize);
    const onSizeChangeRef = React.useRef(onSizeChange);
    onCloseRef.current = onClose;
    onMinimizeRef.current = onMinimize;
    onSizeChangeRef.current = onSizeChange;

    React.useEffect(() => {
        const existing = WindowManager.getWindow(WINDOW_ID);
        if (existing) {
            existing.setContent(host);
            existing.show().bringToFront();
            return () => {
                // 由 onClose / 外部 toggle 关闭窗口
            };
        }
        const win = WindowManager.createWindow({
            id: WINDOW_ID,
            title: title || "02Agent",
            width: Math.max(minWidth, containerInfo.width || 800),
            height: Math.max(minHeight, containerInfo.height || 600),
            minWidth,
            minHeight,
            x: Math.max(0, containerInfo.translateX || 0),
            y: Math.max(0, containerInfo.translateY || 0),
            className: "rw-02agent-window",
            onClose: () => {
                onCloseRef.current?.();
            },
            onMinimize: () => {
                onMinimizeRef.current?.();
            },
            onResize: (width: number, height: number) => {
                if (typeof width === "number" && typeof height === "number") {
                    onSizeChangeRef.current?.({
                        width,
                        height,
                        translateX: win.x,
                        translateY: win.y
                    });
                }
            }
        });
        win.setContent(host);
        win.show();
        win.bringToFront();
        return () => {
            const cur = WindowManager.getWindow(WINDOW_ID);
            if (cur) cur.close();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [host, title, minWidth, minHeight]);

    return ReactDOM.createPortal(children, host);
};

export default ExpansionBox;
