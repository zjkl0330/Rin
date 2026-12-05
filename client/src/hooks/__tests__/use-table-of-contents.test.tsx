import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useTableOfContents from "../useTableOfContents";

vi.mock("react-i18next", () => ({
    useTranslation: () => ({
        t: (key: string) => key,
    }),
}));

/**
 * IntersectionObserver 的最小替身：测试里手动 trigger 条目，
 * 就能精确控制 activeIndex 何时变化。
 */
class MockIntersectionObserver {
    static latest: MockIntersectionObserver;

    readonly root = null;
    readonly rootMargin = "-20% 0px 10000px 0px";
    readonly thresholds = [0];

    constructor(private readonly callback: IntersectionObserverCallback) {
        MockIntersectionObserver.latest = this;
    }

    disconnect = vi.fn();
    observe = vi.fn();
    takeRecords = vi.fn(() => []);
    unobserve = vi.fn();

    trigger(entries: Array<Pick<IntersectionObserverEntry, "isIntersecting" | "target">>) {
        this.callback(entries as IntersectionObserverEntry[], this as unknown as IntersectionObserver);
    }
}

function TocHarness() {
    const { TOC } = useTableOfContents(".toc-content");

    return (
        <>
            <article className="toc-content">
                <h2>Introduction</h2>
                <h2>Details</h2>
                <h2>Conclusion</h2>
            </article>
            <aside>
                <TOC />
            </aside>
        </>
    );
}

describe("useTableOfContents", () => {
    beforeEach(() => {
        vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
        vi.stubGlobal("scrollTo", vi.fn());
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it("activeIndex 变化时保留目录自身的滚动位置", async () => {
        // 回归（上游 #557 / d7cab90）：TOC 此前是内联箭头函数，每次 hook 重渲染
        // 都产生新引用 → React 认为组件类型变了 → 卸载整棵 <TOC> 重新挂载，
        // 用户滚动到一半的目录会被弹回顶部。改成 useCallback 稳定引用即可。
        render(<TocHarness />);

        await waitFor(() => {
            expect(screen.getAllByRole("listitem")).toHaveLength(3);
        });

        const list = screen.getByRole("list");
        list.scrollTop = 96;

        // 让第 3 个标题进入视口 → currentIndex=2 → activeIndex 从 0 变成 1
        const thirdHeading = document.querySelectorAll<HTMLElement>(".toc-content h2")[2];
        act(() => {
            MockIntersectionObserver.latest.trigger([
                { isIntersecting: true, target: thirdHeading },
            ]);
        });

        await waitFor(() => {
            // 组件必须被复用而不是重挂，否则新 <ul> 的 scrollTop 会归零
            expect(screen.getByRole("list").scrollTop).toBe(96);
        });
    });

    it("目录条目反映标题文本，点击时滚动到对应位置", async () => {
        render(<TocHarness />);

        await waitFor(() => {
            expect(screen.getAllByRole("listitem")).toHaveLength(3);
        });

        // 正文标题与目录条目文本相同，断言必须限定在目录列表内部
        const toc = within(screen.getByRole("list"));
        expect(toc.getByText("Introduction")).toBeTruthy();
        expect(toc.getByText("Conclusion")).toBeTruthy();

        act(() => {
            toc.getByText("Details").click();
        });

        expect(window.scrollTo).toHaveBeenCalled();
    });
});
