import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme';

/** Keeps scrolling content from running under the clock on tab roots that have no native header. Render it after the scroll view. */
export function StatusBarBackdrop({ height }: { height: number }) {
  const { colors } = useTheme();
  return <View testID="status-bar-backdrop" pointerEvents="none" style={[styles.backdrop, { height, backgroundColor: colors.background }]} />;
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0 },
});
