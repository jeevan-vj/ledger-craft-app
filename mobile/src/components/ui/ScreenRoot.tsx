import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme';

/** Wraps a large-title screen. iOS drops the large title and search bar when a scroll view is the screen's outermost view. */
export function ScreenRoot({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return <View style={[styles.root, { backgroundColor: colors.background }]}>{children}</View>;
}

const styles = StyleSheet.create({ root: { flex: 1 } });
