import React, { useMemo, useState } from 'react';
import type { QuoteRequestDto, QuoteRequestStatus } from '@ledgercraft/contracts';
import { ActivityIndicator, Alert, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { onlineManager } from '@tanstack/react-query';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { QuoteRequestDetails } from '@/components/quotes/QuoteRequestDetails';
import { AppPressable } from '@/components/ui/AppPressable';
import { EmptyState } from '@/components/ui/EmptyState';
import { FilterPills } from '@/components/ui/FilterPills';
import { ScreenRoot } from '@/components/ui/ScreenRoot';
import { canWriteInvoices } from '@/features/auth/invoiceAccess';
import {
  useQuoteRequests,
  useResolveRequestCustomer,
  useSetQuoteRequestStatus,
} from '@/features/quote-requests/useQuoteRequests';
import { mutationFailureMessage } from '@/features/quotes/quoteModel';
import { useTabScreenInsets } from '@/hooks/useTabScreenInsets';
import type { InvoiceStackParamList } from '@/navigation/types';
import { useStore } from '@/store';
import { useTheme } from '@/theme';
import { control, radius, space } from '@/theme/tokens';

type Navigation = NativeStackNavigationProp<InvoiceStackParamList, 'QuoteRequests'>;

const STATUSES: readonly QuoteRequestStatus[] = ['new', 'quoted', 'dismissed'];
const EMPTY: Record<QuoteRequestStatus, { title: string; description?: string }> = {
  new: {
    title: 'No new requests',
    description: 'Requests from your website appear here. Connect your website in Settings on the web app.',
  },
  quoted: { title: 'No quoted requests' },
  dismissed: { title: 'No dismissed requests' },
};

function receivedAt(value: string): string {
  return new Date(value).toLocaleString('en-NZ', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

export default function QuoteRequestsScreen() {
  const theme = useTheme();
  const { colors: palette } = theme;
  const styles = createStyles(theme);
  const { bottomPadding } = useTabScreenInsets();
  const navigation = useNavigation<Navigation>();
  const canWrite = useStore((state) => canWriteInvoices(state.permissions));
  const [status, setStatus] = useState<QuoteRequestStatus>('new');
  const query = useQuoteRequests(status);
  const setRequestStatus = useSetQuoteRequestStatus();
  const resolveCustomer = useResolveRequestCustomer();
  const busy = setRequestStatus.isPending || resolveCustomer.isPending;
  const counts = query.data?.pages[0]?.counts;
  // A request arriving between pages shifts the offset, which can repeat a row.
  const rows = useMemo(() => [...new Map(
    (query.data?.pages ?? []).flatMap((page) => page.requests).map((request) => [request.id, request]),
  ).values()], [query.data]);

  const fail = (error: unknown) =>
    Alert.alert('Could not update the request', mutationFailureMessage(error, onlineManager.isOnline()));

  const startQuote = async (request: QuoteRequestDto) => {
    try {
      const { customer } = await resolveCustomer.mutateAsync(request.id);
      navigation.navigate('QuoteCreate', { requestId: request.id, customerId: customer.id, customerName: customer.name });
    } catch (error) {
      fail(error);
    }
  };

  const move = async (request: QuoteRequestDto, next: 'new' | 'dismissed') => {
    try {
      await setRequestStatus.mutateAsync({ id: request.id, status: next });
    } catch (error) {
      fail(error);
    }
  };

  const action = (request: QuoteRequestDto, label: string, onPress: () => void, primary = false, disabled = busy) => (
    <AppPressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${request.name}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, primary && styles.primary, (pressed || disabled) && styles.dimmed]}
    >
      <Text style={[styles.actionLabel, primary && styles.primaryLabel]}>{label}</Text>
    </AppPressable>
  );

  const renderRequest = ({ item: request }: { item: QuoteRequestDto }) => {
    const quoteId = request.quoteId;
    return (
      <View style={styles.request}>
        <Text style={styles.name} accessibilityRole="header">{request.name}</Text>
        <Text style={styles.meta}>{receivedAt(request.createdAt)} · {request.sourceName}</Text>
        <QuoteRequestDetails request={request} />
        <View style={styles.actions}>
          {quoteId ? action(request, `View ${request.quoteNumber ?? 'quote'}`, () => navigation.navigate('QuoteDetail', { quoteId }), false, false) : null}
          {canWrite && request.status === 'new' ? (
            <>
              {action(request, 'Create quote', () => { void startQuote(request); }, true)}
              {action(request, 'Dismiss', () => { void move(request, 'dismissed'); })}
            </>
          ) : null}
          {canWrite && request.status === 'dismissed'
            ? action(request, 'Move back to New', () => { void move(request, 'new'); })
            : null}
        </View>
      </View>
    );
  };

  const failure = query.isError ? mutationFailureMessage(query.error, onlineManager.isOnline()) : null;

  return (
    <ScreenRoot>
      <FlatList
        data={rows}
        keyExtractor={(request) => request.id}
        renderItem={renderRequest}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, { paddingBottom: bottomPadding }]}
        refreshControl={(
          <RefreshControl
            refreshing={query.isRefetching && !query.isFetchingNextPage}
            onRefresh={() => { void query.refetch(); }}
            tintColor={palette.accent}
            colors={[palette.accent]}
          />
        )}
        ListHeaderComponent={(
          <View>
            <FilterPills
              options={STATUSES}
              value={status}
              onChange={setStatus}
              edgeInset={space.screen}
              labels={counts ? {
                new: `New ${counts.new}`,
                quoted: `Quoted ${counts.quoted}`,
                dismissed: `Dismissed ${counts.dismissed}`,
              } : undefined}
            />
            {failure && rows.length > 0 ? <Text style={styles.failure} accessibilityRole="alert">{failure}</Text> : null}
          </View>
        )}
        ListEmptyComponent={query.isLoading ? (
          <ActivityIndicator size="large" color={palette.accent} accessibilityLabel="Loading quote requests" style={styles.loading} />
        ) : failure ? (
          <EmptyState title="Couldn’t load quote requests" description={failure} actionLabel="Try again" onAction={() => { void query.refetch(); }} />
        ) : (
          <EmptyState {...EMPTY[status]} />
        )}
        ListFooterComponent={query.hasNextPage ? (
          <AppPressable
            accessibilityRole="button"
            accessibilityState={{ disabled: query.isFetchingNextPage }}
            disabled={query.isFetchingNextPage}
            onPress={() => { void query.fetchNextPage(); }}
            style={({ pressed }) => [styles.action, pressed && styles.dimmed]}
          >
            <Text style={styles.actionLabel}>{query.isFetchingNextPage ? 'Loading…' : 'Load more'}</Text>
          </AppPressable>
        ) : undefined}
      />
    </ScreenRoot>
  );
}

const createStyles = ({ colors: palette, type }: ReturnType<typeof useTheme>) => StyleSheet.create({
  content: { paddingHorizontal: space.screen },
  loading: { marginTop: space.xxl },
  failure: { ...type.footnote, color: palette.danger, marginBottom: space.sm },
  request: { padding: space.lg, marginBottom: space.md, borderRadius: 20, backgroundColor: palette.surface },
  name: { ...type.headline },
  meta: { ...type.footnote, marginTop: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.lg },
  action: {
    minHeight: control.touchTarget,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: palette.fill,
  },
  primary: { backgroundColor: palette.accent },
  dimmed: { opacity: 0.6 },
  actionLabel: { ...type.callout },
  primaryLabel: { color: palette.accentForeground },
});
