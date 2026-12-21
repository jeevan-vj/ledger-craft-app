import { describe, expect, it } from '@jest/globals';
import { FLOATING_TAB_BAR_HEIGHT, getTabBarClearance, getTabScreenBottomPadding } from '../tabScreenInsets';

describe('tab screen insets', () => {
  it('uses the measured native tab bar when it is taller than the safe area', () => {
    expect(getTabBarClearance(120, 34)).toBe(120);
    expect(getTabScreenBottomPadding(120, 34, 20)).toBe(140);
  });

  it('reserves a floating tab bar above the home indicator while the native tab bar is not measured', () => {
    expect(getTabBarClearance(0, 34)).toBe(34 + FLOATING_TAB_BAR_HEIGHT);
    expect(getTabScreenBottomPadding(0, 34, 20)).toBe(34 + FLOATING_TAB_BAR_HEIGHT + 20);
  });

  it('clears an iOS 26 floating tab bar whose measured frame excludes the home indicator gap', () => {
    // iPhone 17 / iOS 26: the capsule measures ~62pt and floats above a 34pt bottom safe area.
    expect(getTabBarClearance(62, 34)).toBeGreaterThanOrEqual(62 + 34);
    expect(getTabScreenBottomPadding(62, 34, 20)).toBeGreaterThanOrEqual(62 + 34 + 20);
  });

  it('always preserves the requested content breathing room', () => {
    expect(getTabScreenBottomPadding(0, 0, 20)).toBe(FLOATING_TAB_BAR_HEIGHT + 20);
  });
});
