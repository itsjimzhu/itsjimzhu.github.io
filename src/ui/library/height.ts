import { useEffect, type RefObject } from "react";

/**
 * Keeps the page as high as the part of the screen that can be seen. Android draws its
 * keyboard over the page, which would hide the buttons and the search box at the bottom.
 */
export function useVisibleHeight(page: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const update = () => {
      const { style } = page.current!;
      // Zoomed in, a part of the page is all there is to see. Leave it as it is.
      const covered = view.scale < 1.01 && view.height < window.innerHeight - 1;
      style.setProperty("--seen-height", covered ? `${view.height}px` : "100dvh");
      page.current!.toggleAttribute("data-keyboard", covered);
      style.setProperty("--seen-top", covered ? `${view.offsetTop}px` : "0px");
    };
    update();
    view.addEventListener("resize", update);
    view.addEventListener("scroll", update);
    return () => {
      view.removeEventListener("resize", update);
      view.removeEventListener("scroll", update);
    };
  }, [page]);
}
