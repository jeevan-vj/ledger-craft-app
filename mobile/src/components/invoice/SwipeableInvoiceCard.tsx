import { invoiceSettlementLabel } from '@/features/invoices/settlementLabel';
import React, { useRef, useCallback } from 'react';
import { Pressable, View, Text, StyleSheet, Platform, type AccessibilityActionEvent } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import type { Invoice } from '@/types/invoice';
import { STATUS_OPTIONS, getStatusIcon, statusActionColors, statusInk } from '@/utils/statusUtils';
import { hairline, radius } from '@/theme/tokens';
import { IconWell } from '@/components/ui/IconWell';
import { useTheme } from '@/theme';

interface SwipeableInvoiceCardProps {
  invoice: Invoice;
  onPress: () => void;
  onStatusChange: (invoiceId: string, status: string) => void;
  disabled?: boolean;
  formatCurrency: (amount: number, currency: string) => string;
  formatDate: (dateString: string) => string;
  isFirst?: boolean;
  isLast?: boolean;
}

const SWIPE_THRESHOLD = -80;
const ACTION_BUTTON_WIDTH = 72;
const SWIPE_SPRING_CONFIG = {
  damping: 20,
  stiffness: 180,
};

/** A part-paid invoice shows what is still owed, not only its status. */
function settlementWithBalance(invoice: Invoice, formatCurrency: (amount: number, currency: string) => string): string {
  const label = invoiceSettlementLabel(invoice);
  const paid = /[1-9]/.test(invoice.totalPaidText ?? '0');
  const owing = invoice.balanceDue ?? 0;
  if (!paid || owing <= 0) return label;
  return `${label} · ${formatCurrency(owing, invoice.currency || 'NZD')} due`;
}

export default function SwipeableInvoiceCard({
  invoice,
  onPress,
  onStatusChange,
  disabled = false,
  formatCurrency,
  formatDate,
  isFirst = false,
  isLast = false,
}: SwipeableInvoiceCardProps) {
  const theme = useTheme();
  const { colors: palette, type } = theme;
  const styles = createStyles(theme);
  const translateX = useSharedValue(0);
  const isSwipedRef = useRef(false);
  const availableStatuses = STATUS_OPTIONS.filter((opt) => opt.value !== invoice.status);

  const triggerHaptic = useCallback((style: Haptics.ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle.Light) => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(style).catch(() => undefined);
    }
  }, []);

  const handleCardPress = useCallback(() => {
    if (!disabled) {
      onPress();
    }
  }, [disabled, onPress]);

  const handleStatusPress = useCallback((status: string) => {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    translateX.value = withSpring(0, SWIPE_SPRING_CONFIG);
    isSwipedRef.current = false;
    onStatusChange(invoice.id, status);
  }, [invoice.id, onStatusChange, triggerHaptic, translateX]);

  const panGesture = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .failOffsetY([-10, 10])
    .onUpdate((event) => {
      if (disabled) return;
      const newTranslateX = event.translationX;
      if (newTranslateX < 0) {
        const maxSwipe = -ACTION_BUTTON_WIDTH * availableStatuses.length;
        if (newTranslateX < maxSwipe) {
          translateX.value = maxSwipe + (newTranslateX - maxSwipe) * 0.12;
        } else {
          translateX.value = newTranslateX;
        }
      } else {
        translateX.value = 0;
      }
    })
    .onEnd((event) => {
      if (disabled) return;
      if (translateX.value < SWIPE_THRESHOLD || event.velocityX < -500) {
        translateX.value = withSpring(-ACTION_BUTTON_WIDTH * availableStatuses.length, SWIPE_SPRING_CONFIG);
        isSwipedRef.current = true;
      } else {
        translateX.value = withSpring(0, SWIPE_SPRING_CONFIG);
        isSwipedRef.current = false;
      }
    });

  const tapGesture = Gesture.Tap()
    .enabled(!disabled)
    .onEnd(() => {
      'worklet';
      if (Math.abs(translateX.value) < 10) {
        runOnJS(triggerHaptic)(Haptics.ImpactFeedbackStyle.Light);
        runOnJS(handleCardPress)();
      }
    });

  const composedGesture = Gesture.Exclusive(panGesture, tapGesture);
  const cardSwipeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const statusColor = statusInk(invoice.status, palette);

  return (
    <View
      style={[
        styles.container,
        isFirst && styles.first,
        isLast && styles.last,
      ]}
    >
      <View style={styles.actionsContainer}>
        {availableStatuses.map((status) => {
          const action = statusActionColors(status.value, palette);
          return (
          <Pressable
            key={status.value}
            onPress={() => handleStatusPress(status.value)}
            style={[styles.actionButton, { backgroundColor: action.background }]}
            accessibilityRole="button"
            accessibilityLabel={`Mark invoice ${status.label}`}
          >
              <Feather name={status.icon} size={16} color={action.foreground} />
              <Text style={[styles.actionLabel, { color: action.foreground }]}>{status.label}</Text>
          </Pressable>
          );
        })}
      </View>

      <GestureDetector gesture={composedGesture}>
        <Animated.View
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${invoice.customer?.name || 'No customer'}, invoice ${invoice.invoiceNumber}, ${formatCurrency(invoice.total || 0, invoice.currency || 'NZD')}, ${settlementWithBalance(invoice, formatCurrency)}`}
          accessibilityHint="Opens invoice details"
          accessibilityState={{ disabled }}
          accessibilityActions={[
            { name: 'activate', label: 'Open invoice' },
            ...availableStatuses.map((status) => ({ name: `status-${status.value}`, label: `Mark ${status.label.toLowerCase()}` })),
          ]}
          onAccessibilityAction={(event: AccessibilityActionEvent) => {
            const actionName = event.nativeEvent.actionName;
            if (actionName === 'activate') handleCardPress();
            const status = availableStatuses.find((option) => actionName === `status-${option.value}`);
            if (status) handleStatusPress(status.value);
          }}
          style={[
            styles.row,
            cardSwipeStyle,
            !isLast && styles.rowBorder,
          ]}
        >
          <IconWell size={40} color={`${statusColor}22`}>
            <Feather name={getStatusIcon(invoice.status)} size={16} color={statusColor} />
          </IconWell>
          <View style={styles.copy}>
            <Text style={styles.title} numberOfLines={1}>
              {invoice.customer?.name || 'No customer'}
            </Text>
            <Text style={styles.meta} numberOfLines={1}>
              {invoice.invoiceNumber} · Due {formatDate(invoice.dueDate)}
            </Text>
          </View>
          <View style={styles.trailing}>
            <Text style={styles.amount}>
              {formatCurrency(invoice.total || 0, invoice.currency || 'NZD')}
            </Text>
            <Text style={[styles.status, { color: statusColor }]}>
              {settlementWithBalance(invoice, formatCurrency)}
            </Text>
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const createStyles = ({ colors: palette, type }: ReturnType<typeof useTheme>) => StyleSheet.create({
  container: {
    position: 'relative',
    backgroundColor: palette.surface,
    overflow: 'hidden',
  },
  first: {
    borderTopLeftRadius: radius.group,
    borderTopRightRadius: radius.group,
  },
  last: {
    borderBottomLeftRadius: radius.group,
    borderBottomRightRadius: radius.group,
  },
  actionsContainer: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    flexDirection: 'row',
  },
  actionButton: {
    width: ACTION_BUTTON_WIDTH,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4,
  },
  actionLabel: {
    color: palette.surface,
    fontSize: 11,
    fontWeight: '600',
  },
  row: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: palette.surface,
    gap: 12,
  },
  rowBorder: {
    borderBottomWidth: hairline,
    borderBottomColor: palette.separator,
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 17,
    fontWeight: '600',
    color: palette.text,
  },
  meta: {
    fontSize: 13,
    color: palette.textSecondary,
    marginTop: 2,
  },
  trailing: {
    alignItems: 'flex-end',
  },
  amount: {
    fontSize: 17,
    fontWeight: '600',
    color: palette.text,
    fontVariant: ['tabular-nums'],
  },
  status: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
});
