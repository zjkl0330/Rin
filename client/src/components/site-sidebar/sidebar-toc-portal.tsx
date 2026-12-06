import { ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";

const LEFT_SLOT_ID = "rin-left-toc-slot";
const RIGHT_SLOT_ID = "rin-sidebar-slot";
/** 与路由壳里左栏的 `xl:block` 断点保持一致 */
const WIDE_QUERY = "(min-width: 1280px)";

function isWide() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(WIDE_QUERY).matches;
}

/**
 * 侧栏布局下把文章页目录传送进槽位。
 *
 * 宽屏（≥1280px）时路由壳会渲染一个独立的左侧栏目，目录优先送到那里；
 * 窄屏没有左栏，回退到右侧站点侧栏的末尾 —— 否则平板/小笔电用户会看不到目录。
 * 槽位都不存在（非侧栏壳）时原样渲染。
 */
export function SidebarTocPortal({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    let frame = 0;

    const resolve = () => {
      const left = document.getElementById(LEFT_SLOT_ID);
      const right = document.getElementById(RIGHT_SLOT_ID);
      const target = (isWide() && left) || right;
      setSlot(target ?? null);
      // 槽位可能晚于本组件挂载（侧栏内容异步渲染），第一次找不到时再等一帧
      return Boolean(target);
    };

    if (!resolve()) {
      frame = window.requestAnimationFrame(() => resolve());
    }

    const mq = typeof window.matchMedia === "function" ? window.matchMedia(WIDE_QUERY) : null;
    mq?.addEventListener?.("change", resolve);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      mq?.removeEventListener?.("change", resolve);
    };
  }, []);

  if (!slot) {
    return <>{children}</>;
  }
  return createPortal(children, slot);
}
