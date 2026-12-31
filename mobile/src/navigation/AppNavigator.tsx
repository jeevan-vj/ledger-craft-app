import CustomerStatementsScreen from '@/screens/customerStatements/CustomerStatementsScreen';
import PaymentRemindersScreen from '@/screens/customerStatements/PaymentRemindersScreen';
import settingsTabIcon from '../../assets/tabs/settings.png';
import sellTabIcon from '../../assets/tabs/sell.png';
import customersTabIcon from '../../assets/tabs/customers.png';
import invoicesTabIcon from '../../assets/tabs/invoices.png';
import homeTabIcon from '../../assets/tabs/home.png';
import React from 'react';
import { Platform, type ImageSourcePropType } from 'react-native';
import { createNativeBottomTabNavigator } from '@bottom-tabs/react-navigation';
import { createNativeStackNavigator, type NativeStackHeaderProps } from '@react-navigation/native-stack';
import type { SFSymbol } from 'sf-symbols-typescript';
import type { AppleIcon } from 'react-native-bottom-tabs';
import type { CustomerStackParamList, HomeStackParamList, InvoiceStackParamList, MainTabParamList, MoreStackParamList } from './types';
import { keyboardLayout } from './keyboardLayout';
import { SellNavigator } from './SellNavigator';
import { useQuickSaleEnabled } from '@/features/sales/quickSalePreference';
import { createDetailHeaderOptions, createFormHeaderOptions, createListHeaderOptions } from '@/theme/navigation';
import { useTheme } from '@/theme';
import { ScreenHeaderBar } from '@/components/ui/HeaderActions';
import DashboardScreen from '@/screens/main/DashboardScreen';
import AssistantScreen from '@/screens/assistant/AssistantScreen';
import InvoiceListScreen from '@/screens/invoices/InvoiceListScreen';
import InvoiceCreateScreen from '@/screens/invoices/InvoiceCreateScreen';
import InvoiceDetailScreen from '@/screens/invoices/InvoiceDetailScreen';
import CustomerListScreen from '@/screens/customers/CustomerListScreen';
import CustomerDetailScreen from '@/screens/customers/CustomerDetailScreen';
import CustomerFormScreen from '@/screens/customers/CustomerFormScreen';
import ExpenseListScreen from '@/screens/expenses/ExpenseListScreen';
import ExpenseCreateScreen from '@/screens/expenses/ExpenseCreateScreen';
import ExpenseEditScreen from '@/screens/expenses/ExpenseEditScreen';
import PurchaseListScreen from '@/screens/purchases/PurchaseListScreen';
import BillDetailScreen from '@/screens/purchases/BillDetailScreen';
import BillFormScreen from '@/screens/purchases/BillFormScreen';
import SettingsScreen from '@/screens/settings/SettingsScreen';
import BusinessSettingsScreen from '@/screens/settings/BusinessSettingsScreen';
import CompanyTeamScreen from '@/screens/settings/CompanyTeamScreen';
import RecurringSchedulesScreen from '@/screens/settings/RecurringSchedulesScreen';
import ItemListScreen from '@/screens/items/ItemListScreen';
import ItemFormScreen from '@/screens/items/ItemFormScreen';
import ItemDetailScreen from '@/screens/items/ItemDetailScreen';
import BankAccountListScreen from '@/screens/banking/BankAccountListScreen';
import BankAccountFormScreen from '@/screens/banking/BankAccountFormScreen';
import BankAccountDetailScreen from '@/screens/banking/BankAccountDetailScreen';
import BankTransactionFormScreen from '@/screens/banking/BankTransactionFormScreen';
import BankTransferFormScreen from '@/screens/banking/BankTransferFormScreen';
import BankStatementImportScreen from '@/screens/banking/BankStatementImportScreen';
import BankReconciliationScreen from '@/screens/banking/BankReconciliationScreen';
import BankReconciliationMatchScreen from '@/screens/banking/BankReconciliationMatchScreen';
import BankMatchingRulesScreen from '@/screens/banking/BankMatchingRulesScreen';
import QuoteListScreen from '@/screens/quotes/QuoteListScreen';
import QuoteRequestsScreen from '@/screens/quotes/QuoteRequestsScreen';
import QuoteFormScreen from '@/screens/quotes/QuoteFormScreen';
import QuoteDetailScreen from '@/screens/quotes/QuoteDetailScreen';
import AccountingToolsScreen from '@/screens/accounting/AccountingToolsScreen';
import ReportsScreen from '@/screens/reports/ReportsScreen';
import TaxSetAsideScreen from '@/screens/tax/TaxSetAsideScreen';
import AccountDeletionScreen from '@/screens/settings/AccountDeletionScreen';
import AccountSecurityScreen from '@/screens/settings/AccountSecurityScreen';

const Tab = createNativeBottomTabNavigator<MainTabParamList>();
const HomeStack = createNativeStackNavigator<HomeStackParamList>();
const InvoiceStack = createNativeStackNavigator<InvoiceStackParamList>();
const CustomerStack = createNativeStackNavigator<CustomerStackParamList>();
const MoreStack = createNativeStackNavigator<MoreStackParamList>();

function tabIcon(sfSymbol: SFSymbol, androidAsset: ImageSourcePropType) {
  return (): ImageSourcePropType | AppleIcon => Platform.OS === 'ios' ? { sfSymbol } : androidAsset;
}

/**
 * First-render header for form screens that set their own `header` with setOptions.
 * A custom header hides the native one, and an iOS modal remounts when that changes. The remount
 * clears the screen's options, so the native header returns and the screen can remount forever.
 */
function renderInitialFormHeader({ options }: NativeStackHeaderProps) {
  return <ScreenHeaderBar title={options.title ?? ''} />;
}

function HomeNavigator() {
  const { colors } = useTheme();
  const form = createFormHeaderOptions(colors);
  return <HomeStack.Navigator screenOptions={createListHeaderOptions(colors)}>
    <HomeStack.Screen name="DashboardHome" component={DashboardScreen} options={{ headerShown: false }} />
    <HomeStack.Screen name="Assistant" component={AssistantScreen} options={{ ...form, title: 'Assistant', headerShown: false }} />
  </HomeStack.Navigator>;
}
function InvoiceNavigator() {
  const { colors } = useTheme(); const list = createListHeaderOptions(colors); const form = createFormHeaderOptions(colors); const detail = createDetailHeaderOptions(colors);
  return <InvoiceStack.Navigator screenOptions={list}>
    <InvoiceStack.Screen name="InvoiceList" component={InvoiceListScreen} options={{ title: 'Invoices' }} />
    <InvoiceStack.Screen name="InvoiceCreate" component={InvoiceCreateScreen} options={{ ...form, title: 'New invoice' }} />
    <InvoiceStack.Screen name="InvoiceEdit" component={InvoiceCreateScreen} options={{ ...form, title: 'Edit invoice', header: renderInitialFormHeader }} />
    <InvoiceStack.Screen name="InvoiceDetail" component={InvoiceDetailScreen} options={{ ...detail, title: 'Invoice' }} />
    <InvoiceStack.Screen name="QuoteList" component={QuoteListScreen} options={{ title: 'Quotes' }} />
    <InvoiceStack.Screen name="QuoteRequests" component={QuoteRequestsScreen} options={{ title: 'Quote requests' }} />
    <InvoiceStack.Screen name="QuoteCreate" component={QuoteFormScreen} options={{ ...form, title: 'New quote', header: renderInitialFormHeader }} />
    <InvoiceStack.Screen name="QuoteEdit" component={QuoteFormScreen} options={{ ...form, title: 'Edit quote', header: renderInitialFormHeader }} />
    <InvoiceStack.Screen name="QuoteDetail" component={QuoteDetailScreen} options={{ ...detail, title: 'Quote' }} />
    <InvoiceStack.Screen name="BusinessSettings" component={BusinessSettingsScreen} options={{ ...detail, title: 'Business' }} />
  </InvoiceStack.Navigator>;
}
function CustomerNavigator() {
  const { colors } = useTheme(); const list = createListHeaderOptions(colors); const form = createFormHeaderOptions(colors); const detail = createDetailHeaderOptions(colors);
  return <CustomerStack.Navigator screenOptions={list}>
    <CustomerStack.Screen name="CustomerList" component={CustomerListScreen} options={{ title: 'Customers' }} />
    <CustomerStack.Screen name="CustomerCreate" component={CustomerFormScreen} options={{ ...form, title: 'New customer' }} />
    <CustomerStack.Screen name="CustomerStatements" component={CustomerStatementsScreen} options={{ ...detail, title: 'Customer statements' }} /><CustomerStack.Screen name="CustomerDetail" component={CustomerDetailScreen} options={{ ...detail, title: 'Customer' }} />
    <CustomerStack.Screen name="CustomerEdit" component={CustomerFormScreen} options={{ ...form, title: 'Edit customer' }} />
  </CustomerStack.Navigator>;
}
function MoreNavigator() {
  const { colors } = useTheme(); const list = createListHeaderOptions(colors); const form = createFormHeaderOptions(colors); const detail = createDetailHeaderOptions(colors);
  return <MoreStack.Navigator screenOptions={list}>
    <MoreStack.Screen name="SettingsList" component={SettingsScreen} options={{ title: 'More', headerShown: false }} />
    <MoreStack.Screen name="BusinessSettings" component={BusinessSettingsScreen} options={{ ...detail, title: 'Business' }} />
    <MoreStack.Screen name="CustomerStatements" component={CustomerStatementsScreen} options={{ ...detail, title: 'Customer statements' }} /><MoreStack.Screen name="PaymentReminders" component={PaymentRemindersScreen} options={{ ...detail, title: 'Payment reminders' }} /><MoreStack.Screen name="Reports" component={ReportsScreen} options={{ title: 'Reports' }} /><MoreStack.Screen name="TaxSetAside" component={TaxSetAsideScreen} options={{ ...detail, title: 'Tax to set aside' }} /><MoreStack.Screen name="AccountingTools" component={AccountingToolsScreen} options={{ title: 'Accounting tools' }} />
    <MoreStack.Screen name="CompanyTeam" component={CompanyTeamScreen} options={{ ...detail, title: 'Company & team' }} />
    <MoreStack.Screen name="RecurringSchedules" component={RecurringSchedulesScreen} options={{ ...detail, title: 'Recurring schedules' }} />
    <MoreStack.Screen name="AccountDeletion" component={AccountDeletionScreen} options={{ ...detail, title: 'Delete account' }} />
    <MoreStack.Screen name="AccountSecurity" component={AccountSecurityScreen} options={{ ...detail, title: 'Account security' }} />
    <MoreStack.Screen name="ItemList" component={ItemListScreen} options={{ title: 'Items' }} />
    <MoreStack.Screen name="ItemCreate" component={ItemFormScreen} options={{ ...form, title: 'New item' }} />
    <MoreStack.Screen name="ItemEdit" component={ItemFormScreen} options={{ ...form, title: 'Edit item' }} />
    <MoreStack.Screen name="ItemDetail" component={ItemDetailScreen} options={{ ...detail, title: 'Item' }} />
    <MoreStack.Screen name="BankAccountList" component={BankAccountListScreen} options={{ title: 'Bank accounts' }} />
    <MoreStack.Screen name="BankAccountCreate" component={BankAccountFormScreen} options={{ ...form, title: 'New bank account' }} />
    <MoreStack.Screen name="BankAccountEdit" component={BankAccountFormScreen} options={{ ...form, title: 'Edit bank account' }} />
    <MoreStack.Screen name="BankAccountDetail" component={BankAccountDetailScreen} options={{ ...detail, title: 'Bank account' }} />
    <MoreStack.Screen name="BankTransactionCreate" component={BankTransactionFormScreen} options={{ ...form, title: 'New transaction' }} />
    <MoreStack.Screen name="BankTransactionEdit" component={BankTransactionFormScreen} options={{ ...form, title: 'Edit transaction' }} />
    <MoreStack.Screen name="BankTransferCreate" component={BankTransferFormScreen} options={{ ...form, title: 'Transfer money' }} />
    <MoreStack.Screen name="BankStatementImport" component={BankStatementImportScreen} options={{ ...form, title: 'Import statement' }} />
    <MoreStack.Screen name="BankReconciliation" component={BankReconciliationScreen} options={{ title: 'Reconcile' }} />
    <MoreStack.Screen name="BankReconciliationMatch" component={BankReconciliationMatchScreen} options={{ ...detail, title: 'Match transaction' }} />
    <MoreStack.Screen name="BankMatchingRules" component={BankMatchingRulesScreen} options={{ ...form, title: 'Matching rules' }} />
    <MoreStack.Screen name="ExpenseList" component={ExpenseListScreen} options={{ title: 'Expenses' }} />
    <MoreStack.Screen name="ExpenseCreate" component={ExpenseCreateScreen} options={{ ...form, title: 'New expense' }} />
    <MoreStack.Screen name="ExpenseEdit" component={ExpenseEditScreen} options={{ ...form, title: 'Edit expense' }} />
    <MoreStack.Screen name="PurchaseList" component={PurchaseListScreen} options={{ title: 'Purchases' }} />
    <MoreStack.Screen name="BillCreate" component={BillFormScreen} options={{ ...form, title: 'New bill' }} />
    <MoreStack.Screen name="BillEdit" component={BillFormScreen} options={{ ...form, title: 'Edit bill' }} />
    <MoreStack.Screen name="BillDetail" component={BillDetailScreen} options={{ ...detail, title: 'Bill' }} />
  </MoreStack.Navigator>;
}

export default function AppNavigator() {
  const theme = useTheme();
  const { enabled: quickSaleEnabled } = useQuickSaleEnabled();
  return <Tab.Navigator
    labeled hapticFeedbackEnabled
    screenLayout={keyboardLayout}
    tabBarActiveTintColor={theme.colors.accentText}
    tabBarInactiveTintColor={theme.colors.textSecondary}
    activeIndicatorColor={theme.colors.accentFill}
  >
    <Tab.Screen name="Dashboard" component={HomeNavigator} options={{ title: 'Home', tabBarIcon: tabIcon('house.fill', homeTabIcon) }} />
    <Tab.Screen name="Invoices" component={InvoiceNavigator} options={{ title: 'Invoices', tabBarIcon: tabIcon('doc.text.fill', invoicesTabIcon) }} />
    <Tab.Screen name="Customers" component={CustomerNavigator} options={{ title: 'Customers', tabBarIcon: tabIcon('person.2.fill', customersTabIcon) }} />
    {quickSaleEnabled ? <Tab.Screen name="Sell" component={SellNavigator} options={{ title: 'Sell', tabBarIcon: tabIcon('cart.fill', sellTabIcon) }} /> : null}
    <Tab.Screen name="More" component={MoreNavigator} options={{ title: 'More', tabBarIcon: tabIcon('ellipsis.circle.fill', settingsTabIcon) }} />
  </Tab.Navigator>;
}
