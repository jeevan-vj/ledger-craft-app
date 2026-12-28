import React from 'react';
import { ScrollView, Text, StyleSheet, View } from 'react-native';
import { AppPressable } from './AppPressable';
import { control, radius, space } from '@/theme/tokens';
import { selectionHaptic } from '@/utils/haptics';
import { useTheme } from '@/theme';

interface FilterPillsProps<T extends string> {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  labels?: Partial<Record<T, string>>;
  /** Parent horizontal padding to bleed through, so the strip scrolls edge to edge with matching end padding. */
  edgeInset?: number;
}

export function FilterPills<T extends string>({
  options,
  value,
  onChange,
  labels,
  edgeInset,
}: FilterPillsProps<T>) {
  const theme = useTheme();
  const { colors: palette, type } = theme;
  const styles = createStyles(theme);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.row, edgeInset !== undefined && { paddingHorizontal: edgeInset }]}
      style={[styles.scroller, edgeInset !== undefined && { marginHorizontal: -edgeInset }]}
    >
      <View style={styles.track} accessibilityRole="tablist">
        {options.map((option) => {
          const active = option === value;
          const label = labels?.[option] ?? option.charAt(0).toUpperCase() + option.slice(1);
          return (
            <AppPressable
              key={option}
              onPress={() => {
                if (!active) selectionHaptic();
                onChange(option);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={label}
              style={({ pressed }) => [
                styles.pill,
                active && styles.pillActive,
                pressed && styles.pressed,
              ]}
            >
              <Text numberOfLines={1} style={[styles.label, active && styles.labelActive]}>{label}</Text>
            </AppPressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

const createStyles = ({ colors: palette, type }: ReturnType<typeof useTheme>) => StyleSheet.create({
  scroller: {
    flexGrow: 0,
  },
  row: {
    paddingHorizontal: space.screen,
    paddingVertical: space.sm,
  },
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  pill: {
    minHeight: control.touchTarget,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillActive: {
    borderColor: palette.accentText,
    backgroundColor: palette.accentFill,
  },
  pressed: {
    opacity: 0.72,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: palette.textSecondary,
  },
  labelActive: {
    color: palette.accentText,
  },
});
