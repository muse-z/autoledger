import { createMotion } from "nsh";

/**
 * 动效令牌。所有时长、缓动、按压缩放只在这里定义，组件引用这些常量。
 * instant 悬停/颜色，fast 按压/控件状态，base 位移/切换，slow 弹出与进入。
 */
export const DURATION = { instant: 120, fast: 180, base: 240, slow: 360 } as const;

/** 进入时的位移距离（pt）。 */
export const DISTANCE = { small: 4, medium: 8, large: 16 } as const;

/** 按钮：悬停淡入底色，按下缩到 0.97，柔和回弹。 */
export const PRESS = "transition duration-150 ease-out active:scale-[0.97]";
/** 图标按钮按下缩得更多一点。 */
export const PRESS_ICON = "transition duration-150 ease-out active:scale-95";
/** 列表行：不缩放，只加深底色。 */
export const PRESS_ROW = "transition-colors duration-100 ease-out";
/** 选中态在两种外观之间切换（分段控件、标签、侧边栏）。 */
export const SELECT = "transition-colors duration-200 ease-in-out";

/** 内容进入：上浮 8pt 并淡入。index 给出列表里的位置，延迟封顶，避免长列表末尾等太久。 */
export function enterUp(index = 0) {
  return createMotion({
    enter: { keyframes: { opacity: [0, 1], translateY: [DISTANCE.medium, 0] }, duration: DURATION.slow, easing: "easeOut" },
    delay: Math.min(index, 8) * 40,
  });
}

/** 页面/面板切换时的淡入。 */
export function enterFade() {
  return createMotion({ enter: { keyframes: { opacity: [0, 1] }, duration: DURATION.base, easing: "easeOut" } });
}
