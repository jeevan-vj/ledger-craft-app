import React from 'react';
import { Feather } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/theme';
import { AppPressable } from './AppPressable';

interface Props { title: string; description: string; onPress?: () => void; icon?: React.ComponentProps<typeof Feather>['name']; accessibilityLabel?: string; }

/** One dashed row. The plus badge and chevron appear only when the card opens something. */
export function DashedSetupCard({ title, description, onPress, icon = 'sliders', accessibilityLabel }: Props) {
  const theme = useTheme();
  const { colors } = theme;
  const label = accessibilityLabel ?? `${title}. ${description}`;
  const cardStyle = [styles.card, { borderColor: colors.border, borderRadius: theme.radius.lg, backgroundColor: colors.surface }];
  const content = (
    <>
      <View style={[styles.icon, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}>
        <Feather name={icon} size={20} color={colors.text} />
        {onPress ? (
          <View style={[styles.badge, { backgroundColor: colors.accent, borderColor: colors.surface }]}>
            <Feather name="plus" size={11} color={colors.accentForeground} />
          </View>
        ) : null}
      </View>
      <View style={styles.copy}>
        <Text style={theme.type.callout}>{title}</Text>
        <Text style={[theme.type.footnote, styles.description]}>{description}</Text>
      </View>
      {onPress ? <Feather name="chevron-right" size={18} color={colors.accentText} /> : null}
    </>
  );
  if (!onPress) return <View accessible accessibilityRole="text" accessibilityLabel={label} style={cardStyle}>{content}</View>;
  return (
    <AppPressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [cardStyle, pressed && { backgroundColor: colors.fill }]}>
      {content}
    </AppPressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 1, borderStyle: 'dashed', padding: 16 },
  icon: { width: 48, height: 48, borderRadius: 24, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', right: -2, bottom: -2, width: 18, height: 18, borderRadius: 9, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, minWidth: 0 },
  description: { marginTop: 2, lineHeight: 18 },
});
