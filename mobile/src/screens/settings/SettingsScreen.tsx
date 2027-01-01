import React from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAuth, useStore } from '@/store';
import type { MoreStackParamList } from '@/navigation/types';
import { moreMenuSections, type MoreMenuScreen } from '@/navigation/links';
import { Card, DashedSetupCard, ListRow, AppPressable } from '@/components/ui';
import { QuickSaleSwitch } from '@/features/sales/QuickSaleSwitch';
import { StatusBarBackdrop } from '@/components/ui/StatusBarBackdrop';
import { useTheme } from '@/theme';
import { useTabScreenInsets } from '@/hooks/useTabScreenInsets';
import { StripeSettingsSection } from '@/components/settings/StripeSettingsSection';
import { PRIVACY_POLICY_URL, SUPPORT_URL, TERMS_URL } from '@/constants/legalLinks';

const APP_VERSION = Constants.nativeAppVersion ?? Constants.expoConfig?.version;

type NavigationProp = NativeStackNavigationProp<MoreStackParamList, 'SettingsList'>;

const helpRows: readonly { label: string; subtitle: string; url: string; icon: React.ComponentProps<typeof Feather>['name'] }[] = [
  { label: 'Support', subtitle: 'Help, FAQ and contact', url: SUPPORT_URL, icon: 'help-circle' },
  { label: 'Privacy Policy', subtitle: 'How we handle your data', url: PRIVACY_POLICY_URL, icon: 'lock' },
  { label: 'Terms of Service', subtitle: 'The rules for using EasyBizInvoice', url: TERMS_URL, icon: 'file' },
];

const rowIcons: Record<MoreMenuScreen, React.ComponentProps<typeof Feather>['name']> = {
  CustomerStatements: 'file-text',
  TaxSetAside: 'percent',
  PaymentReminders: 'bell',
  BusinessSettings: 'briefcase',
  CompanyTeam: 'users',
  RecurringSchedules: 'repeat',
  AccountDeletion: 'trash-2',
  AccountSecurity: 'shield',
  ItemList: 'tag',
  BankAccountList: 'dollar-sign',
  BankReconciliation: 'check-square',
  ExpenseList: 'credit-card',
  PurchaseList: 'shopping-bag',
  Reports: 'bar-chart-2',
  AccountingTools: 'book-open',
};

export default function SettingsScreen() {
  const theme = useTheme();
  const { safeArea: insets, bottomPadding } = useTabScreenInsets();
  const { signOut, user } = useAuth();
  const canManagePayments = useStore((state) => state.permissions.includes('payments.manage'));
  const navigation = useNavigation<NavigationProp>();
  const name = user?.user_metadata?.full_name || 'EasyBizInvoice member';
  const confirmSignOut = () => Alert.alert('Sign out?', 'You can sign back in anytime.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: signOut }]);

  return <View style={styles.root}>
    <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: theme.colors.background }} contentContainerStyle={[styles.content, { paddingTop: 24 + insets.top, paddingBottom: bottomPadding }]} showsVerticalScrollIndicator={false}>
      <View style={styles.profile}>
        <View style={[styles.avatar, { backgroundColor: theme.colors.accent }]}><Text style={[styles.avatarText, { color: theme.colors.accentForeground }]}>{name.slice(0, 1).toUpperCase()}</Text></View>
        <Text style={[theme.type.title, styles.name]}>{name}</Text>
        {user?.email ? <Text style={theme.type.subhead}>{user.email}</Text> : null}
      </View>

      <Text style={[theme.type.headline, styles.sectionTitle]}>Selling</Text>
      <Card style={[styles.sectionCard, styles.switchCard]}><QuickSaleSwitch /></Card>

      <StripeSettingsSection canManage={canManagePayments} />

      {moreMenuSections.map((section) => (
        <View key={section.title}>
          <Text style={[theme.type.headline, styles.sectionTitle]}>{section.title}</Text>
          <Card style={styles.sectionCard}>
            {section.rows.map((row, index) => (
              <View key={row.screen}>
                {index > 0 ? <View style={[styles.divider, { backgroundColor: theme.colors.separator }]} /> : null}
                <ListRow
                  label={row.label}
                  subtitle={row.subtitle}
                  icon={<Feather name={rowIcons[row.screen]} size={18} color={theme.colors.accentText} />}
                  accessibilityHint={`Opens ${row.label}`}
                  onPress={() => navigation.navigate(row.screen)}
                />
              </View>
            ))}
          </Card>
        </View>
      ))}

      <Text style={[theme.type.headline, styles.sectionTitle]}>Help & legal</Text>
      <Card style={styles.sectionCard}>
        {helpRows.map((row, index) => (
          <View key={row.url}>
            {index > 0 ? <View style={[styles.divider, { backgroundColor: theme.colors.separator }]} /> : null}
            <ListRow
              label={row.label}
              subtitle={row.subtitle}
              icon={<Feather name={row.icon} size={18} color={theme.colors.accentText} />}
              accessibilityHint={`Opens ${row.label} in your browser`}
              onPress={() => { void Linking.openURL(row.url); }}
            />
          </View>
        ))}
      </Card>

      <DashedSetupCard
        title="Set up bank accounts"
        description="Import transactions and match them to invoices and bills."
        icon="link"
        onPress={() => navigation.navigate('BankAccountList')}
      />

      <AppPressable accessibilityRole="button" accessibilityLabel="Sign out" onPress={confirmSignOut} style={({ pressed }) => [styles.signOut, { borderColor: theme.colors.border }, pressed && { opacity: 0.65 }]}><Text style={{ color: theme.colors.danger, fontWeight: '700', fontSize: 16 }}>Sign out</Text></AppPressable>
      <Text style={[theme.type.caption, styles.version]}>EasyBizInvoice{APP_VERSION ? ` · Version ${APP_VERSION}` : ''}</Text>
    </ScrollView>
    <StatusBarBackdrop height={insets.top} />
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 48 }, profile: { alignItems: 'center', marginBottom: 28 },
  avatar: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: 12 }, avatarText: { fontSize: 28, fontWeight: '900' },
  name: { textAlign: 'center', marginBottom: 4 }, sectionTitle: { marginBottom: 12, marginTop: 8 }, sectionCard: { padding: 0, overflow: 'hidden', marginBottom: 28 },
  switchCard: { paddingHorizontal: 16, paddingTop: 8 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 76 }, signOut: { minHeight: 52, borderRadius: 999, borderWidth: 1, alignItems: 'center', justifyContent: 'center', marginTop: 28 }, version: { textAlign: 'center', marginTop: 20 },
});
