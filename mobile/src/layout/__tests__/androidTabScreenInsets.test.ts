import { describe, expect, it, jest } from '@jest/globals';
import { space } from '@/theme/tokens';
import { useTabScreenInsets } from '@/hooks/useTabScreenInsets.android';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 24, left: 0 }),
}));

describe('Android tab screen insets', () => {
  it('reserves no tab bar space, because Android lays tab screens out above the bar', () => {
    expect(useTabScreenInsets().tabBarClearance).toBe(0);
  });

  it('keeps only the requested content breathing room', () => {
    expect(useTabScreenInsets().bottomPadding).toBe(space.xl);
    expect(useTabScreenInsets(12).bottomPadding).toBe(12);
  });

  it('still reports the safe area for headerless screens', () => {
    expect(useTabScreenInsets().safeArea.top).toBe(24);
  });
});
