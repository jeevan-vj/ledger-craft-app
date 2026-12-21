import { InvoiceReminderPanel } from '@/features/customer-statements/PaymentRemindersWorkspace';
import { InvoiceCreditNotesSection } from '@/components/invoice/InvoiceCreditNotesSection';
import { invoiceSettlementLabel } from '@/features/invoices/settlementLabel';
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Alert,
  Pressable,
  Modal,
} from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CompositeNavigationProp, useNavigation, useRoute, RouteProp, type NavigationProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { NativeBottomTabNavigationProp } from '@bottom-tabs/react-navigation';
import { Feather } from '@expo/vector-icons';
import { InvoiceStackParamList, MainTabParamList, type RootStackParamList } from '@/navigation/types';
import { moreTabParams } from '@/navigation/links';
import { invoiceService } from '@/services/invoiceService';
import { paymentService } from '@/services/paymentService';
import type { BusinessProfile } from '@/types/invoice';
import type { CreatePaymentRequest, Payment } from '@/types/payment';
import type { InvoiceTemplateId } from '@/types/invoiceTemplates';
import InvoicePreviewWithTemplates from '@/components/invoice/InvoicePreviewWithTemplates';
import { businessProfileService } from '@/services/businessProfileService';
import StatusPicker from '@/components/invoice/StatusPicker';
import PaymentCaptureModal from '@/components/invoice/PaymentCaptureModal';
import { PaymentHistoryList } from '@/components/invoice/PaymentHistoryList';
import { PaymentReversalModal } from '@/components/invoice/PaymentReversalModal';
import {
  invalidateAfterInvoicePayment,
  invoiceDetailQueryKey,
  invoicePaymentsQueryKey,
  submitInvoicePayment,
} from '@/features/payments/paymentQueries';
import { invoiceStatusActions, statusInk } from '@/utils/statusUtils';
import { AppPressable } from '@/components/ui/AppPressable';
import { ModernButton } from '@/components/ui/ModernButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { ProfileCompletenessBanner } from '@/components/invoice/ProfileCompletenessBanner';
import { radius, space } from '@/theme/tokens';
import { formatLineQuantity } from '@/utils/invoiceLineDisplay';
import { formatMoney } from '@/utils/money';
import { formatInvoiceDate, invoiceAmountDue } from '@/utils/invoiceTemplates';
import { NativeHeaderButton } from '@/components/ui/NativeHeaderButton';
import { useTheme } from '@/theme';
import InvoiceShareActions from '@/components/invoice/InvoiceShareActions';
import { FinishDraftCard } from '@/components/invoice/FinishDraftCard';
import { InvoiceDeliverySection } from '@/components/invoice/InvoiceDeliverySection';
import { InvoiceDetailActions } from '@/components/invoice/InvoiceDetailActions';
import { CreatedInvoiceCard } from '@/components/invoice/CreatedInvoiceCard';
import { AuthApiError } from '@/features/auth/api/http';
import { buildDraftLineUpdate, dueDateError, showFinishDraft } from '@/features/invoices/finishDraftModel';
import { canWriteInvoices } from '@/features/auth/invoiceAccess';
import { useStore } from '@/store';
import { useTabScreenInsets } from '@/hooks/useTabScreenInsets';
import * as ImagePicker from 'expo-image-picker';
import { objectsApi } from '@/features/storage/api/objectsApi';
import { StripePaymentLinkSection } from '@/components/invoice/StripePaymentLinkSection';

type InvoiceDetailNavigationProp = CompositeNavigationProp<
  NativeStackNavigationProp<InvoiceStackParamList, 'InvoiceDetail'>,
  NativeBottomTabNavigationProp<MainTabParamList>
>;
type InvoiceDetailRouteProp = RouteProp<InvoiceStackParamList, 'InvoiceDetail'>;

export default function InvoiceDetailScreen() { // NOSONAR -- legacy screen orchestration predates this isolated payment flow
  const theme = useTheme();
  const { colors: palette, type } = theme;
  const styles = createStyles(theme);
  const navigation = useNavigation<InvoiceDetailNavigationProp>();
  const route = useRoute<InvoiceDetailRouteProp>();
  const { invoiceId, entry } = route.params;
  const hideProfilePrompt = entry === 'create';
  const { tabBarClearance } = useTabScreenInsets();
  const canWrite = useStore((state) => canWriteInvoices(state.permissions));
  const paymentOwnerId = useStore((state) => state.user?.id ?? '');
  const queryClient = useQueryClient();
  const invoiceQuery = useQuery({
    queryKey: invoiceDetailQueryKey(invoiceId),
    queryFn: () => invoiceService.fetchInvoiceById(invoiceId),
  });
  const paymentsQuery = useQuery({
    queryKey: invoicePaymentsQueryKey(invoiceId),
    queryFn: () => paymentService.getPaymentsByInvoice(invoiceId),
  });
  const invoice = invoiceQuery.data ?? null;

  const [businessProfile, setBusinessProfile] = useState<BusinessProfile | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [shareActionsVisible, setShareActionsVisible] = useState(false);
  const [statusPickerVisible, setStatusPickerVisible] = useState(false);
  const [paymentModalVisible, setPaymentModalVisible] = useState(false);
  const [hasPendingInvoicePayment, setHasPendingInvoicePayment] = useState(false);
  const [paymentToReverse, setPaymentToReverse] = useState<Payment | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [bottomBarHeight, setBottomBarHeight] = useState(0);
  const [finishSaving, setFinishSaving] = useState(false);
  const [finishError, setFinishError] = useState<string>();
  const finishRequest = useRef(0);
  const finishLock = useRef(false);
  const [history, setHistory] = useState<{ id: string; action: string; createdAt: string }[]>([]);
  const [attachments, setAttachments] = useState<{ id: string; filename: string; size: number; contentType: string; role: 'attachment' | 'source_document'; locked: boolean }[]>([]);
  const loading = invoiceQuery.isPending;
  const loadError = invoiceQuery.isError ? 'This invoice could not be loaded.' : null;

  useEffect(() => {
    loadData();
  }, [invoiceId]);

  useLayoutEffect(() => {
    const createdDraft = entry === 'create' && invoice?.status === 'draft';
    navigation.setOptions({
      title: invoice?.invoiceNumber || 'Invoice',
      headerRight: invoice && !createdDraft
        ? () => (
            <NativeHeaderButton
              label="Preview"
              primary
              onPress={() => setShowPreview(true)}
            />
          )
        : undefined,
    });
  }, [navigation, invoice, entry]);

  const loadData = async () => {
    try {
      const profileData = await businessProfileService.getBusinessProfile().catch((error) => {
        console.warn('Business profile unavailable:', error);
        return null;
      });
      const [events, files] = await Promise.all([
        invoiceService.getInvoiceHistory(invoiceId),
        invoiceService.getInvoiceAttachments(invoiceId),
      ]);
      setHistory(events);
      setAttachments(files);
      setBusinessProfile(profileData);
    } catch (error) {
      console.error('Error loading invoice details:', error);
    }
  };

  const refreshInvoice = async () => {
    await queryClient.invalidateQueries({ queryKey: invoiceDetailQueryKey(invoiceId) });
  };

  const formatCurrency = (amount: number, currency: string) => formatMoney(amount, currency);

  const handleEdit = () => {
    navigation.navigate('InvoiceEdit', { invoiceId });
  };

  const saveDraft = async (run: () => Promise<void>) => {
    if (finishLock.current) return;
    finishLock.current = true;
    const request = finishRequest.current + 1;
    finishRequest.current = request;
    setFinishSaving(true);
    setFinishError(undefined);
    try {
      await run();
      if (request !== finishRequest.current) return;
      await refreshInvoice();
    } catch (error) {
      console.error('Error updating the draft invoice:', error);
      if (request === finishRequest.current) {
        const filedPeriod = error instanceof AuthApiError && error.code === 'GST_PERIOD_FILED';
        const stale = error instanceof AuthApiError && error.status === 409;
        setFinishError(filedPeriod
          ? error.message
          : stale
          ? 'This invoice changed. Review it and try again.'
          : 'The invoice could not be updated. Check your connection and try again.');
        if (stale) await refreshInvoice().catch(() => undefined);
      }
    } finally {
      if (request === finishRequest.current) {
        finishLock.current = false;
        setFinishSaving(false);
      }
    }
  };

  const saveDueDate = (dueDate: string) => {
    if (!invoice) return;
    const validation = dueDateError(invoice.date, dueDate);
    if (validation) {
      setFinishError(validation);
      return;
    }
    if (dueDate === invoice.dueDate) return;
    void saveDraft(() => invoiceService.updateDraft(invoice.id, {
      dueDate,
      ...(invoice.updatedAt ? { expectedUpdatedAt: invoice.updatedAt } : {}),
    }).then(() => undefined));
  };

  const addDraftLine = (line: { description: string; quantity: string; amount: string }) => {
    if (!invoice) return;
    const patch = buildDraftLineUpdate(invoice, line);
    if (!patch) {
      setFinishError('Enter a description, quantity, and amount.');
      return;
    }
    void saveDraft(() => invoiceService.updateDraft(invoice.id, patch).then(() => undefined));
  };

  const handleStatusChange = async (newStatus: string) => {
    if (!invoice) return;
    const action = invoiceStatusActions(invoice).find((option) => option.value === newStatus);
    if (!action) return;
    // Paid comes only from a recorded payment, never from a raw status change.
    if (action.value === 'paid') {
      setPaymentModalVisible(true);
      return;
    }

    setUpdatingStatus(true);

    try {
      await invoiceService.updateInvoiceStatus(invoiceId, action.value);
      await refreshInvoice();

      Alert.alert('Success', `Invoice status changed to ${action.label.toLowerCase()}`);
    } catch (error) {
      console.error('Error updating status:', error);
      Alert.alert('Error', error instanceof Error && error.message ? error.message : 'Failed to update invoice status. Please try again.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handlePaymentSubmit = async (paymentData: CreatePaymentRequest, idempotencyKey: string) => {
    await submitInvoicePayment(queryClient, paymentData, idempotencyKey);
    setPaymentModalVisible(false);
    Alert.alert('Payment recorded', 'The invoice balance has been updated.');
  };

  const handlePaymentReversal = async (input: { reason: string; reversalDate: string }) => {
    if (!paymentToReverse) return;
    await paymentService.reversePayment(paymentToReverse.id, input);
    await invalidateAfterInvoicePayment(queryClient, invoiceId);
    setPaymentToReverse(null);
    Alert.alert('Payment reversed', 'The invoice balance and accounting journal have been updated.');
  };

  const handleMarkAsPaid = () => {
    setPaymentModalVisible(true);
  };

  const handleDuplicate = async () => {
    try {
      const duplicate = await invoiceService.duplicateInvoice(invoiceId);
      navigation.push('InvoiceDetail', { invoiceId: duplicate.id });
    } catch { Alert.alert('Could not duplicate invoice', 'Please try again.'); }
  };

  const handleRestore = async () => {
    try {
      await invoiceService.restoreInvoice(invoiceId);
      await refreshInvoice();
      await loadData();
    }
    catch { Alert.alert('Could not restore invoice', 'Please try again.'); }
  };

  const handleArchive = () => Alert.alert('Archive invoice?', 'Draft and cancelled invoices can be restored later.', [
    { text: 'Keep invoice', style: 'cancel' },
    { text: 'Archive', style: 'destructive', onPress: async () => {
      try { await invoiceService.archiveInvoice(invoiceId); navigation.goBack(); }
      catch { Alert.alert('Could not archive invoice', 'Cancel an issued invoice before archiving it.'); }
    } },
  ]);

  const handleAttachImage = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.8 });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset?.base64) throw new Error('The selected image could not be read');
      const filename = asset.fileName ?? `invoice-${invoiceId}.jpg`;
      const uploaded = await objectsApi.upload({
        kind: 'invoice',
        filename,
        contentType: asset.mimeType ?? 'image/jpeg',
        contentBase64: asset.base64,
      });
      await invoiceService.attachInvoiceFile(invoiceId, { objectKey: uploaded.key, filename });
      await loadData();
    } catch (error) {
      console.error('Error attaching invoice image:', error);
      Alert.alert('Could not attach image', 'Use a JPG, PNG or WebP image smaller than 1 MB.');
    }
  };

  if (loading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color={palette.accent} accessibilityLabel="Loading invoice" />
        <Text style={styles.loadingText}>Loading invoice</Text>
      </View>
    );
  }

  if (loadError || !invoice) {
    return (
      <View style={styles.centerContainer}>
        <EmptyState
          title={loadError ? "Couldn't open this invoice" : 'Invoice not found'}
          description={loadError ?? 'It may have been deleted.'}
          actionLabel={loadError ? 'Try again' : 'Go back'}
          onAction={loadError ? () => { void invoiceQuery.refetch(); void loadData(); } : () => navigation.goBack()}
        />
      </View>
    );
  }

  const ink = statusInk(invoice.status, palette);
  const createdDraft = entry === 'create' && invoice.status === 'draft';

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: createdDraft ? tabBarClearance + space.lg : bottomBarHeight + space.lg },
        ]}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.hero}>
          <Text style={styles.customerName}>{invoice.customer?.name || 'No customer'}</Text>
          <Text style={styles.amountValue}>
            {formatCurrency(invoice.total || 0, invoice.currency || 'NZD')}
          </Text>
          <Text style={styles.heroMeta}>
            {invoice.invoiceNumber}
            {' · '}
            <Text style={{ color: ink }}>
              {invoiceSettlementLabel(invoice)}
            </Text>
          </Text>
        </View>

        {hasPendingInvoicePayment && canWrite ? <View style={{ gap: space.sm }}>
          <Text style={type.subhead}>A saved payment still needs confirmation. Resume it unchanged instead of recording another payment.</Text>
          <ModernButton variant="secondary" onPress={() => setPaymentModalVisible(true)}>Resume pending payment</ModernButton>
        </View> : null}

        {createdDraft ? (
          <CreatedInvoiceCard
            invoiceNumber={invoice.invoiceNumber}
            onPreview={() => setShowPreview(true)}
            onEdit={handleEdit}
          />
        ) : showFinishDraft(invoice.status, canWrite) ? (
          <>
            <FinishDraftCard
              invoice={invoice}
              saving={finishSaving}
              saveError={finishError}
              onDueDate={saveDueDate}
              onAddLine={addDraftLine}
              onPreview={() => setShowPreview(true)}
            />
            <InvoiceDeliverySection
              invoice={invoice}
              canSend={canWrite}
              onShareInstead={() => setShareActionsVisible(true)}
              onOpenGstSettings={() => navigation.navigate('More', moreTabParams({ name: 'Reports' }))}
              onSent={() => { void refreshInvoice(); }}
            />
          </>
        ) : null}

        {createdDraft ? null : (
          <>
        <StripePaymentLinkSection
          invoiceId={invoice.id}
          currency={invoice.currency || 'NZD'}
          status={invoice.status}
          balanceDue={invoice.balanceDueText ?? String(invoiceAmountDue(invoice))}
          canCreate={canWrite}
        />
        {invoice.sourceImportDocumentId ? <View style={styles.card}>
          <Text style={styles.sectionTitle}>Source document</Text>
          <View style={styles.detailRow}><Text style={styles.detailLabel}>External issuer</Text><Text style={styles.detailValue}>{invoice.externalIssuerName ?? '—'}</Text></View>
          <View style={styles.detailRow}><Text style={styles.detailLabel}>External number</Text><Text style={styles.detailValue}>{invoice.externalNumber ?? '—'}</Text></View>
          <AppPressable accessibilityRole="button" accessibilityLabel="View original source document" onPress={() => { const source = attachments.find((file) => file.role === 'source_document'); (navigation.getParent()?.getParent() as NavigationProp<RootStackParamList> | undefined)?.navigate('ImportOriginal', { importId: invoice.sourceImportDocumentId!, filename: source?.filename ?? invoice.externalNumber ?? 'Original document', mimeType: source?.contentType ?? 'application/pdf' }); }} style={({ pressed }) => [styles.lifecycleAction, pressed && { opacity: 0.7 }]}>
            <Text style={[styles.lifecycleLabel, { color: palette.accentText }]}>View original</Text><Feather name="external-link" size={18} color={palette.accentText} />
          </AppPressable>
        </View> : null}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Invoice lifecycle</Text>
          <AppPressable accessibilityRole="button" accessibilityLabel="Duplicate invoice" onPress={handleDuplicate} style={({ pressed }) => [styles.lifecycleAction, pressed && { opacity: 0.7 }]}>
            <Text style={styles.lifecycleLabel}>Duplicate as new draft</Text><Feather name="copy" size={18} color={palette.accentText} />
          </AppPressable>
          {invoice.status === 'cancelled' ? (
            <AppPressable accessibilityRole="button" accessibilityLabel="Restore invoice" onPress={handleRestore} style={({ pressed }) => [styles.lifecycleAction, pressed && { opacity: 0.7 }]}>
              <Text style={styles.lifecycleLabel}>Restore invoice</Text><Feather name="rotate-ccw" size={18} color={palette.accentText} />
            </AppPressable>
          ) : (
            <AppPressable accessibilityRole="button" accessibilityLabel="Cancel invoice" onPress={() => handleStatusChange('cancelled')} style={({ pressed }) => [styles.lifecycleAction, pressed && { opacity: 0.7 }]}>
              <Text style={styles.lifecycleLabel}>Cancel invoice</Text><Feather name="x-circle" size={18} color={palette.danger} />
            </AppPressable>
          )}
          <AppPressable accessibilityRole="button" accessibilityLabel="Archive invoice" onPress={handleArchive} style={({ pressed }) => [styles.lifecycleAction, pressed && { opacity: 0.7 }]}>
            <Text style={styles.lifecycleLabel}>Archive invoice</Text><Feather name="archive" size={18} color={palette.textSecondary} />
          </AppPressable>
          <AppPressable accessibilityRole="button" accessibilityLabel="Attach invoice image" onPress={handleAttachImage} style={({ pressed }) => [styles.lifecycleAction, pressed && { opacity: 0.7 }]}>
            <Text style={styles.lifecycleLabel}>Attach image</Text><Feather name="paperclip" size={18} color={palette.accentText} />
          </AppPressable>
          {attachments.length ? <Text style={styles.lifecycleMeta}>{attachments.length} private attachment{attachments.length === 1 ? '' : 's'} · {attachments.map((file) => file.filename).join(', ')}</Text> : null}
          {history.length ? <Text style={styles.lifecycleMeta}>Latest: {history[0]!.action.replace('_', ' ')}</Text> : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Status</Text>
          <Pressable
            style={styles.statusButton}
            onPress={() => setStatusPickerVisible(true)}
            disabled={updatingStatus}
            accessibilityRole="button"
            accessibilityLabel="Change invoice status"
          >
            <View style={[styles.statusDot, { backgroundColor: ink }]} />
            <Text style={styles.statusButtonValue}>{invoiceSettlementLabel(invoice)}</Text>
            <Feather name="chevron-right" size={18} color={palette.textTertiary} />
          </Pressable>
          {updatingStatus ? (
            <View style={styles.statusLoading}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={styles.statusLoadingText}>Updating status</Text>
            </View>
          ) : null}
        </View>

        {/* Customer Details Card */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Customer Details</Text>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Name</Text>
            <Text style={styles.detailValue}>{invoice.customer?.name || 'N/A'}</Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Email</Text>
            <Text style={styles.detailValue}>{invoice.customer?.email || 'N/A'}</Text>
          </View>
          {invoice.customer?.phone && (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Phone</Text>
              <Text style={styles.detailValue}>{invoice.customer.phone}</Text>
            </View>
          )}
          {invoice.customer?.address && (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Address</Text>
              <Text style={styles.detailValue}>
                {[
                  invoice.customer.address,
                  invoice.customer.city,
                  invoice.customer.state,
                  invoice.customer.zip,
                  invoice.customer.country,
                ]
                  .filter(Boolean)
                  .join(', ') || 'N/A'}
              </Text>
            </View>
          )}
        </View>

        {/* Invoice Details Card */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Invoice Details</Text>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Date</Text>
            <Text style={styles.detailValue}>{invoice.date ? formatInvoiceDate(invoice.date) : 'N/A'}</Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Due</Text>
            <Text style={styles.detailValue}>{invoice.dueDate ? formatInvoiceDate(invoice.dueDate) : 'N/A'}</Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Currency</Text>
            <Text style={styles.detailValue}>{invoice.currency || 'NZD'}</Text>
          </View>
          {invoice.sourceQuoteId && invoice.sourceQuoteNumber ? (
            <AppPressable
              accessibilityRole="button"
              accessibilityLabel={`Converted from ${invoice.sourceQuoteNumber}`}
              onPress={() => navigation.navigate('QuoteDetail', { quoteId: invoice.sourceQuoteId! })}
              style={({ pressed }) => [styles.detailRow, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.detailLabel}>Source</Text>
              <Text style={[styles.detailValue, { color: palette.accentText }]}>Converted from {invoice.sourceQuoteNumber}</Text>
            </AppPressable>
          ) : null}
        </View>

        {/* Line Items Card */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Line Items</Text>
          {invoice.items.map((item, index) => (
            <View key={item.id || index} style={styles.lineItem}>
              <View style={styles.lineItemHeader}>
                <Text style={styles.lineItemDescription}>{item.description || 'Item'}</Text>
                <Text style={styles.lineItemTotal}>{formatCurrency(item.total || 0, invoice.currency || 'NZD')}</Text>
              </View>
              <Text style={styles.lineItemDetails}>
                {formatLineQuantity(item.quantity || 0, item.unit)} × {formatCurrency(item.rate || 0, invoice.currency || 'NZD')}
              </Text>
            </View>
          ))}
        </View>

        {/* Summary Card */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Summary</Text>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Subtotal</Text>
            <Text style={styles.summaryValue}>{formatCurrency(invoice.subtotal || 0, invoice.currency)}</Text>
          </View>
          {(invoice.taxAmount || 0) > 0 && (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>
                {invoice.currency?.toUpperCase() === 'NZD' ? 'GST' : 'Tax'}
              </Text>
              <Text style={styles.summaryValue}>{formatCurrency(invoice.taxAmount || 0, invoice.currency)}</Text>
            </View>
          )}
          {(invoice.discount || 0) > 0 && (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Discount</Text>
              <Text style={styles.summaryValue}>-{formatCurrency(invoice.discount || 0, invoice.currency)}</Text>
            </View>
          )}
          {(invoice.additionalCharges || 0) > 0 && (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Additional</Text>
              <Text style={styles.summaryValue}>
                {formatCurrency(invoice.additionalCharges || 0, invoice.currency)}
              </Text>
            </View>
          )}
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Total</Text>
            <Text style={styles.summaryValue}>{formatCurrency(invoice.total || 0, invoice.currency)}</Text>
          </View>
          <View style={[styles.summaryRow, styles.totalRow]}>
            <Text style={styles.totalLabel}>Amount due</Text>
            <Text style={styles.totalValue}>
              {invoice.balanceDueText
                ? formatMoney(invoice.balanceDueText, invoice.currency || 'NZD')
                : formatCurrency(invoiceAmountDue(invoice), invoice.currency || 'NZD')}
            </Text>
          </View>
        </View>

        <PaymentHistoryList
          payments={paymentsQuery.data ?? []}
          currency={invoice.currency || 'NZD'}
          loading={paymentsQuery.isPending}
          error={paymentsQuery.isError ? 'Payments could not be loaded.' : null}
          onRetry={() => { void paymentsQuery.refetch(); }}
          onReverse={canWrite ? setPaymentToReverse : undefined}
        />

        {/* Notes Card */}
        {(invoice.notes || invoice.terms) && (
          <View style={styles.card}>
            {invoice.notes && (
              <>
                <Text style={styles.sectionTitle}>Notes</Text>
                <Text style={styles.notesText}>{invoice.notes}</Text>
              </>
            )}
            {invoice.terms && (
              <>
                <Text style={[styles.sectionTitle, invoice.notes && { marginTop: 16 }]}>Terms</Text>
                <Text style={styles.notesText}>{invoice.terms}</Text>
              </>
            )}
          </View>
        )}

        {!createdDraft ? <InvoiceReminderPanel invoiceId={invoice.id} /> : null}
        {!createdDraft ? <InvoiceCreditNotesSection ownerId={paymentOwnerId} invoice={invoice} canWrite={canWrite} onChanged={() => { void refreshInvoice(); }} /> : null}
        {createdDraft || showFinishDraft(invoice.status, canWrite) ? null : (
          <InvoiceDeliverySection
            invoice={invoice}
            canSend={canWrite}
            onShareInstead={() => setShareActionsVisible(true)}
            onOpenGstSettings={() => navigation.navigate('More', moreTabParams({ name: 'Reports' }))}
            onSent={() => { void refreshInvoice(); }}
          />
        )}

        {hideProfilePrompt ? null : (
          <View style={{ paddingBottom: 8 }}>
            <ProfileCompletenessBanner
              profile={businessProfile}
              onCompleteProfile={() => navigation.navigate('BusinessSettings')}
            />
          </View>
        )}
          </>
        )}
      </ScrollView>

      {createdDraft ? null : (
        <InvoiceDetailActions
          isPaid={invoice.status === 'paid'}
          isDraft={invoice.status === 'draft'}
          bottomInset={tabBarClearance}
          onPreview={() => setShowPreview(true)}
          onRecordPayment={handleMarkAsPaid}
          onShare={() => setShareActionsVisible(true)}
          onEdit={handleEdit}
          onHeightChange={setBottomBarHeight}
        />
      )}

      {/* Preview Modal */}
      <Modal
        visible={showPreview}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setShowPreview(false)}
      >
        {invoice && (
          <InvoicePreviewWithTemplates
            invoice={invoice}
            businessProfile={businessProfile || undefined}
            initialTemplate={(invoice.templateName as InvoiceTemplateId | undefined) || 'classic'}
            showProfilePrompt={!hideProfilePrompt}
            onClose={() => setShowPreview(false)}
            onCompleteProfile={() => {
              setShowPreview(false);
              navigation.navigate('BusinessSettings');
            }}
          />
        )}
      </Modal>

      {/* Status Picker Modal */}
      <StatusPicker
        visible={statusPickerVisible}
        currentStatus={invoice.status}
        balanceDue={invoice.balanceDue ?? invoice.total}
        onSelect={handleStatusChange}
        onClose={() => setStatusPickerVisible(false)}
      />

      {/* Payment Capture Modal */}
      <PaymentCaptureModal
        key={`${paymentOwnerId}:${invoice.id}`}
        ownerId={paymentOwnerId}
        onPendingChange={setHasPendingInvoicePayment}
        visible={paymentModalVisible}
        invoice={invoice}
        onSubmit={handlePaymentSubmit}
        onOpenGstSettings={() => { setPaymentModalVisible(false); navigation.navigate('More', moreTabParams({ name: 'Reports' })); }}
        onClose={() => setPaymentModalVisible(false)}
      />

      <PaymentReversalModal
        visible={Boolean(paymentToReverse)}
        payment={paymentToReverse}
        onClose={() => setPaymentToReverse(null)}
        onSubmit={handlePaymentReversal}
      />

      <InvoiceShareActions
        visible={shareActionsVisible}
        invoice={invoice}
        businessProfile={businessProfile || undefined}
        canManageShares={canWrite}
        onOpenGstSettings={() => { setShareActionsVisible(false); navigation.navigate('More', moreTabParams({ name: 'Reports' })); }}
        onClose={() => setShareActionsVisible(false)}
      />
    </View>
  );
}

const createStyles = ({ colors: palette, type }: ReturnType<typeof useTheme>) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: palette.background,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: palette.background,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 16,
    color: palette.textSecondary,
  },
  errorText: {
    fontSize: 17,
    color: palette.danger,
    fontWeight: '600',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: space.screen,
    paddingTop: 8,
  },
  hero: {
    marginBottom: 24,
  },
  customerName: {
    fontSize: 15,
    color: palette.textSecondary,
    marginBottom: 4,
  },
  amountValue: {
    fontSize: 44,
    fontWeight: '900',
    color: palette.text,
    letterSpacing: -1.4,
    fontVariant: ['tabular-nums'],
  },
  heroMeta: {
    fontSize: 15,
    color: palette.textSecondary,
    marginTop: 6,
  },
  card: {
    backgroundColor: palette.surfaceRaised,
    borderRadius: radius.group,
    padding: space.lg,
    marginBottom: space.lg,
    borderWidth: 1,
    borderColor: palette.border,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '500',
    color: palette.textSecondary,
    letterSpacing: -0.08,
    textTransform: 'uppercase',
    marginBottom: 12,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: palette.separator,
  },
  detailLabel: {
    fontSize: 15,
    color: palette.textSecondary,
  },
  detailValue: {
    fontSize: 15,
    color: palette.text,
    fontWeight: '500',
    flex: 1,
    textAlign: 'right',
    marginLeft: 16,
  },
  lineItem: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: palette.separator,
  },
  lineItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 4,
  },
  lineItemDescription: {
    fontSize: 16,
    fontWeight: '500',
    color: palette.text,
    flex: 1,
  },
  lineItemTotal: {
    fontSize: 16,
    fontWeight: '600',
    color: palette.text,
    fontVariant: ['tabular-nums'],
  },
  lineItemDetails: {
    fontSize: 13,
    color: palette.textSecondary,
  },
  lifecycleAction: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: palette.separator,
  },
  lifecycleLabel: { fontSize: 16, fontWeight: '600', color: palette.text },
  lifecycleMeta: { marginTop: space.sm, fontSize: 13, color: palette.textSecondary },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  summaryLabel: {
    fontSize: 15,
    color: palette.textSecondary,
  },
  summaryValue: {
    fontSize: 15,
    fontWeight: '500',
    color: palette.text,
    fontVariant: ['tabular-nums'],
  },
  totalRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: palette.separator,
    marginTop: 8,
    paddingTop: 12,
  },
  totalLabel: {
    fontSize: 17,
    fontWeight: '600',
    color: palette.text,
  },
  totalValue: {
    fontSize: 20,
    fontWeight: '700',
    color: palette.text,
    fontVariant: ['tabular-nums'],
  },
  notesText: {
    fontSize: 15,
    color: palette.text,
    lineHeight: 22,
  },
  statusButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusButtonValue: {
    flex: 1,
    fontSize: 17,
    fontWeight: '500',
    color: palette.text,
  },
  statusLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    gap: 8,
  },
  statusLoadingText: {
    fontSize: 14,
    color: palette.textSecondary,
  },
});
