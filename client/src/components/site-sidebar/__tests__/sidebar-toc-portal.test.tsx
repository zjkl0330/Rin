import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarTocPortal } from "../sidebar-toc-portal";

/**
 * jsdom 没有 matchMedia，用一个可切换 matches 的替身来模拟 `xl` 断点。
 */
function stubWide(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

function mountSlots() {
  const left = document.createElement("div");
  left.id = "rin-left-toc-slot";
  const right = document.createElement("div");
  right.id = "rin-sidebar-slot";
  document.body.append(left, right);
  return { left, right };
}

function clearSlots() {
  for (const id of ["rin-left-toc-slot", "rin-sidebar-slot"]) {
    document.getElementById(id)?.remove();
  }
}

describe("SidebarTocPortal", () => {
  beforeEach(() => {
    clearSlots();
  });

  afterEach(() => {
    cleanup();
    clearSlots();
    vi.unstubAllGlobals();
  });

  it("宽屏时把目录送到左侧栏", async () => {
    stubWide(true);
    const { left } = mountSlots();

    render(
      <SidebarTocPortal>
        <p>目录内容</p>
      </SidebarTocPortal>,
    );

    await waitFor(() => {
      expect(left.textContent).toContain("目录内容");
    });
  });

  it("窄屏时即使左槽存在也回退到右侧栏（否则平板用户会看不到目录）", async () => {
    stubWide(false);
    const { left, right } = mountSlots();

    render(
      <SidebarTocPortal>
        <p>目录内容</p>
      </SidebarTocPortal>,
    );

    await waitFor(() => {
      expect(right.textContent).toContain("目录内容");
    });
    expect(left.textContent).toBe("");
  });

  it("没有任何槽位时原地渲染", async () => {
    stubWide(true);

    render(
      <SidebarTocPortal>
        <p>目录内容</p>
      </SidebarTocPortal>,
    );

    await waitFor(() => {
      expect(document.body.textContent).toContain("目录内容");
    });
  });
});
