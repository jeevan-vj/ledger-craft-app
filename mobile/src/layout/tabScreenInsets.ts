/**
 * Height of the tab bar capsule above the bottom safe area. iOS 26 floats the tab bar above the
 * home indicator and its measured frame can exclude that gap, so the measured height alone does not
 * clear it. 64 matches the web tab bar allowance in useTabScreenInsets.web.ts.
 */
export const FLOATING_TAB_BAR_HEIGHT = 64;

export function getTabBarClearance(tabBarHeight: number, safeAreaBottom: number): number {
  return Math.max(tabBarHeight, Math.max(safeAreaBottom, 0) + FLOATING_TAB_BAR_HEIGHT, 0);
}

export function getTabScreenBottomPadding(
  tabBarHeight: number,
  safeAreaBottom: number,
  contentSpacing: number,
): number {
  return getTabBarClearance(tabBarHeight, safeAreaBottom) + Math.max(contentSpacing, 0);
}
