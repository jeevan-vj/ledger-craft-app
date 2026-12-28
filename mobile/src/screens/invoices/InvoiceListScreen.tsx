import React, { useState, useCallback, useLayoutEffect, useMemo } from 'react';
import { formatShortDate } from '@/utils/shortDate';
import {
  View,
  Text,
  FlatList,
  RefreshControl,
  StyleSheet,
  TextInput,
  Alert,
  ActivityIndicator,
  Platform,
  Pressable,
} from 'react-native';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Feather } from '@expo/vector-icons';
import { InvoiceStackParamList, type RootStackParamList } from '@/navigation/types';
import { HeaderActionButton, HeaderActions } from '@/components/ui/HeaderActions';
import { invoiceService } from '@/services/invoiceService';
import { invoiceStatusActions } from '@/utils/statusUtils';
import { customersApi } from '@/features/customers/api/customersApi';
import { submitInvoicePayment } from '@/features/payments/paymentQueries';
import type { Invoice } from '@/types/invoice';
import type { CreatePaymentRequest } from '@/types/payment';
import SwipeableInvoiceCard from '@/components/invoice/SwipeableInvoiceCard';
import PaymentCaptureModal from '@/components/invoice/PaymentCaptureModal';
import { FilterPills } from '@/components/ui/FilterPills';
import { EmptyState } from '@/components/ui/EmptyState';
import { space } from '@/theme/tokens';
import { formatMoney } from '@/utils/money';
import { useTheme } from '@/theme';
import { useTabScreenInsets } from '@/hooks/useTabScreenInsets';
import { SalesDocumentSwitch } from '@/components/quotes/SalesDocumentSwitch';
import { canImportInvoices } from '@/features/auth/invoiceAccess';
import { useStore } from '@/store';
import { useQuickSaleEnabled } from '@/features/sales/quickSalePreference';

type InvoiceListNavigationProp = NativeStackNavigationProp<InvoiceStackParamList, 'InvoiceList'>;

export default function InvoiceListScreen() {
  const theme = useTheme();
  const { colors: palette } = theme;
  const styles = createStyles(theme);
  const { bottomPadding } = useTabScreenInsets();
  const navigation = useNavigation<InvoiceListNavigationProp>();
  const canImport = useStore((state) => canImportInvoices(state.permissions));
  const paymentOwnerId = useStore((state) => state.user?.id ?? '');
  const queryClient = useQueryClient();
  const { enabled: quickSaleEnabled } = useQuickSaleEnabled();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'draft' | 'sent' | 'paid' | 'overdue'>('all');
  const [documentFilter, setDocumentFilter] = useState<'all' | 'sales' | 'invoices'>('all');
  const customersQuery = useQuery({
    queryKey: ['customers', 'invoice-sale-filter'],
    queryFn: () => customersApi.list(),
    enabled: documentFilter !== 'all',
  });
  const filterUnavailable = documentFilter !== 'all' && (customersQuery.isPending || customersQuery.isError);
  const walkInIds = useMemo(() => new Set(
    (customersQuery.data ?? []).filter((customer) => customer.tags?.includes('walk-in')).map((customer) => customer.id),
  ), [customersQuery.data]);
  const filteredInvoices = useMemo(() => {
    if (filterUnavailable) return [];
    const search = searchQuery.trim().toLowerCase();
    return invoices.filter((invoice) => {
      if (filter !== 'all' && invoice.status !== filter) return false;
      if (documentFilter !== 'all' && walkInIds.has(invoice.customerId) !== (documentFilter === 'sales')) return false;
      return !search || [invoice.invoiceNumber, invoice.customer?.name, invoice.customer?.email]
        .some((value) => value?.toLowerCase().includes(search));
    });
  }, [documentFilter, filter, filterUnavailable, invoices, searchQuery, walkInIds]);
  const [updatingStatus, setUpdatingStatus] = useState<Record<string, boolean>>({});
  const [paymentModalVisible, setPaymentModalVisible] = useState(false);
  const [selectedInvoiceForPayment, setSelectedInvoiceForPayment] = useState<Invoice | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const clearFilters = () => {
    setSearchQuery('');
    setFilter('all');
    setDocumentFilter('all');
  };

  const loadInvoices = async () => {
    try {
      const data = await invoiceService.fetchInvoices();
      setInvoices(data);
      setLoadError(null);
    } catch (error) {
      console.error('Error loading invoices:', error);
      setLoadError('Could not load invoices. Pull to retry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadInvoices();
    }, [])
  );

  const onRefresh = () => {
    setRefreshing(true);
    loadInvoices();
    if (documentFilter !== 'all') void customersQuery.refetch();
  };

  const handleSearch = (text: string) => setSearchQuery(text);
  const handleFilterChange = (newFilter: typeof filter) => setFilter(newFilter);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions:
        invoices.length > 0
          ? {
              placeholder: 'Search invoices',
              hideWhenScrolling: true,
              onChangeText: (event) => handleSearch(event.nativeEvent.text),
            }
          : undefined,
      headerRight: () => canImport ? (
        <HeaderActions>
          <HeaderActionButton
            label="Import"
            tone="secondary"
            accessibilityHint="Imports a PDF or photo as a draft"
            onPress={() => (navigation.getParent()?.getParent() as NavigationProp<RootStackParamList> | undefined)?.navigate('ImportCapture', { entry: 'invoices' })}
          />
          <HeaderActionButton
            label="New"
            tone="primary"
            onPress={() => navigation.navigate('InvoiceCreate')}
          />
        </HeaderActions>
      ) : (
        <HeaderActionButton label="New" tone="primary" onPress={() => navigation.navigate('InvoiceCreate')} />
      ),
    });
  }, [canImport, filter, invoices, navigation]);

  const handleStatusChange = async (invoiceId: string, newStatus: string) => {
    const invoice = invoices.find((i) => i.id === invoiceId);
    if (!invoice) return;
    const action = invoiceStatusActions(invoice).find((option) => option.value === newStatus);
    if (!action) return;
    // Paid comes only from a recorded payment, never from a raw status change.
    if (action.value === 'paid') {
      setSelectedInvoiceForPayment(invoice);
      setPaymentModalVisible(true);
      return;
    }

    setUpdatingStatus((prev) => ({ ...prev, [invoiceId]: true }));

    try {
      await invoiceService.updateInvoiceStatus(invoiceId, action.value);

      // Refresh the list
      await loadInvoices();

      Alert.alert('Success', `Invoice status changed to ${action.label.toLowerCase()}`);
    } catch (error) {
      console.error('Error updating status:', error);
      Alert.alert('Error', error instanceof Error && error.message ? error.message : 'Failed to update invoice status. Please try again.');
    } finally {
      setUpdatingStatus((prev) => ({ ...prev, [invoiceId]: false }));
    }
  };

  const handlePaymentSubmit = async (paymentData: CreatePaymentRequest, idempotencyKey: string) => {
    await submitInvoicePayment(queryClient, paymentData, idempotencyKey, (fresh) => {
      setSelectedInvoiceForPayment(fresh);
      setInvoices((current) => current.map((item) => (item.id === fresh.id ? fresh : item)));
    });
    await loadInvoices();
    setPaymentModalVisible(false);
    setSelectedInvoiceForPayment(null);
    Alert.alert('Payment recorded', 'The invoice balance has been updated.');
  };

  const formatCurrency = (amount: number, currency: string) => formatMoney(amount, currency);

  const renderInvoiceCard = ({ item, index }: { item: Invoice; index: number }) => (
    <SwipeableInvoiceCard
      invoice={item}
      onPress={() => {
        navigation.navigate('InvoiceDetail', { invoiceId: item.id });
      }}
      onStatusChange={handleStatusChange}
      disabled={updatingStatus[item.id]}
      formatCurrency={formatCurrency}
      formatDate={formatShortDate}
      isFirst={index === 0}
      isLast={index === filteredInvoices.length - 1}
    />
  );

  const renderFilterButtons = () => {
    if (invoices.length === 0) return null;
    return (
      <FilterPills
        options={['all', 'draft', 'sent', 'paid', 'overdue'] as const}
        value={filter}
        onChange={handleFilterChange}
      />
    );
  };

  return (
    <View style={styles.container}>
      {/* The controls live inside the list: iOS lays the translucent header over anything above it. */}
      <FlatList
        data={filteredInvoices}
        keyExtractor={(item) => item.id}
        renderItem={renderInvoiceCard}
        contentContainerStyle={[styles.listContent, { paddingBottom: bottomPadding }]}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.accent} colors={[palette.accent]} />
        }
        ListHeaderComponent={
          <View style={styles.listHeader}>
            <SalesDocumentSwitch value="invoices" />
            {Platform.OS === 'android' && invoices.length > 0 && (
              <View style={styles.androidSearch}>
                <Feather name="search" size={18} color={palette.textSecondary} />
                <TextInput
                  style={styles.androidSearchInput}
                  placeholder="Search invoices"
                  value={searchQuery}
                  onChangeText={handleSearch}
                  placeholderTextColor={palette.textTertiary}
                  accessibilityLabel="Search invoices"
                />
              </View>
            )}
            {loadError && invoices.length > 0 ? (
              <Pressable onPress={onRefresh} accessibilityRole="button" accessibilityLabel="Retry loading invoices" style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{loadError} Tap to retry.</Text>
              </Pressable>
            ) : null}
            {renderFilterButtons()}
            {/* Walk-in sales only exist for businesses using Quick sale. */}
            {invoices.length > 0 && (quickSaleEnabled || documentFilter !== 'all') ? (
              <FilterPills
                options={['all', 'sales', 'invoices'] as const}
                value={documentFilter}
                onChange={setDocumentFilter}
                labels={{ all: 'All documents', sales: 'Sales', invoices: 'Regular invoices' }}
              />
            ) : null}
            {documentFilter !== 'all' ? <Text style={styles.filterNote}>Sales are invoices for customers tagged walk-in.</Text> : null}
          </View>
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator size="large" color={palette.accent} accessibilityLabel="Loading invoices" style={styles.loading} />
          ) : filterUnavailable ? (
            customersQuery.isError ? (
              <EmptyState
                title="Couldn't load sale filters"
                description="Check your connection and try again, or choose All documents."
                actionLabel="Try again"
                onAction={() => { void customersQuery.refetch(); }}
              />
            ) : <ActivityIndicator color={palette.accent} accessibilityLabel="Loading sale filters" />
          ) : loadError ? (
            <EmptyState
              title="Couldn't load invoices"
              description={loadError}
              actionLabel="Try again"
              onAction={onRefresh}
            />
          ) : invoices.length === 0 ? (
            <EmptyState
              title="Create your first invoice"
              description="Send it, get paid, GST-ready."
              actionLabel="Create invoice"
              onAction={() => navigation.navigate('InvoiceCreate')}
            />
          ) : (
            <EmptyState
              title="No invoices match"
              description="Try a different search or status."
              actionLabel="Show all"
              onAction={clearFilters}
            />
          )
        }
      />

      {/* Payment Capture Modal */}
      {selectedInvoiceForPayment && (
        <PaymentCaptureModal
          key={`${paymentOwnerId}:${selectedInvoiceForPayment.id}`}
          ownerId={paymentOwnerId}
          visible={paymentModalVisible}
          invoice={selectedInvoiceForPayment}
          onSubmit={handlePaymentSubmit}
          onClose={() => {
            setPaymentModalVisible(false);
            setSelectedInvoiceForPayment(null);
          }}
        />
      )}
    </View>
  );
}

const createStyles = ({ colors: palette, type }: ReturnType<typeof useTheme>) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: palette.background,
  },
  filterNote: { ...type.footnote, color: palette.textSecondary, marginHorizontal: space.screen, marginBottom: space.sm },
  listHeader: {
    marginHorizontal: -space.screen,
  },
  loading: {
    marginTop: space.xxl,
  },
  androidSearch: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: space.screen,
    marginTop: 8,
    marginBottom: 4,
    backgroundColor: palette.fill,
    borderRadius: 20,
    paddingHorizontal: 12,
    height: 44,
    gap: 8,
  },
  androidSearchInput: {
    flex: 1,
    fontSize: 16,
    color: palette.text,
  },
  listContent: {
    paddingHorizontal: space.screen,
    paddingTop: 8,
    paddingBottom: 32,
  },
  emptyContainer: {
    padding: 48,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 17,
    fontWeight: '600',
    color: palette.text,
    marginBottom: 8,
  },
  emptySubtext: {
    fontSize: 15,
    color: palette.textSecondary,
    textAlign: 'center',
  },
  errorBanner: {
    marginHorizontal: space.screen,
    marginTop: 8,
    minHeight: 44,
    borderRadius: 16,
    backgroundColor: palette.dangerFill,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  errorBannerText: {
    color: palette.danger,
    fontSize: 14,
    fontWeight: '600',
  },
});
