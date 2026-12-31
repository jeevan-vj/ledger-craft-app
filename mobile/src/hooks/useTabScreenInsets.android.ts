import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { space } from '@/theme/tokens';

/**
 * The Android tab bar sits below the tab screens and already covers the system navigation inset,
 * so a screen that adds the bar height again leaves an empty gap above it.
 */
export function useTabScreenInsets(contentSpacing: number = space.xl) {
  const safeArea = useSafeAreaInsets();

  return {
    safeArea,
    tabBarHeight: 0,
    tabBarClearance: 0,
    bottomPadding: Math.max(contentSpacing, 0),
  };
}
