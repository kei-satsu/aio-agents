import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import {
  Image,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PullToRefreshControl } from '../../components/pull-to-refresh-control';
import { getStoredAgentCity, storeAgentCity } from '../../lib/agent-city-storage';
import { getAuthDisplayName } from '../../lib/auth-display-name';
import { AT_AGENT_STATUS, getLatestTransitDestination, VIA_AGENT_STATUS } from '../../lib/order-transit';
import { APP_CONTENT_MAX_WIDTH, COMPACT_SCREEN_WIDTH } from '../../lib/responsive-layout';
import { supabase } from '../../lib/supabase';
import { useAppTheme, useThemeStyles } from '../../lib/theme-provider';

const DASHBOARD_LOAD_TIMEOUT_MS = 15_000;
const ORDER_PAGE_SIZE = 1000;

async function getCityOrderCount(status: string, city: string): Promise<number> {
  let count = 0;
  for (let offset = 0; ; offset += ORDER_PAGE_SIZE) {
    const { data, error } = await supabase
      .from('orders')
      .select('transit')
      .eq('status', status)
      .eq('is_deleted', false)
      .order('id', { ascending: true })
      .range(offset, offset + ORDER_PAGE_SIZE - 1);
    if (error) throw error;

    const page = data ?? [];
    count += page.filter(
      (order) => getLatestTransitDestination(order.transit) === city,
    ).length;
    if (page.length < ORDER_PAGE_SIZE) return count;
  }
}

async function getCityDeliveredTotal(city: string): Promise<number> {
  let total = 0;
  for (let offset = 0; ; offset += ORDER_PAGE_SIZE) {
    const { data, error } = await supabase
      .from('orders')
      .select('total_amount, transit')
      .eq('status', 'Delivered')
      .eq('is_deleted', false)
      .order('id', { ascending: true })
      .range(offset, offset + ORDER_PAGE_SIZE - 1);
    if (error) throw error;

    const page = data ?? [];
    for (const order of page) {
      if (getLatestTransitDestination(order.transit) !== city) continue;

      const amount = Number(order.total_amount);
      if (Number.isFinite(amount)) total += amount;
    }
    if (page.length < ORDER_PAGE_SIZE) return total;
  }
}

function HomeLoadingSkeleton({ isDark }: { isDark: boolean }) {
  const styles = baseStyles;
  const { width } = useWindowDimensions();
  const isCompact = width < COMPACT_SCREEN_WIDTH;
  const shimmer = useSharedValue(0.35);
  const shimmerStyle = useAnimatedStyle(() => ({ opacity: shimmer.value }));
  const surface = isDark ? '#2b2b2b' : '#ffffff';
  const placeholderColor = isDark ? '#414141' : '#e6e6e6';
  const mutedColor = isDark ? '#94a3b8' : '#64748b';

  React.useEffect(() => () => cancelAnimation(shimmer), [shimmer]);

  const startShimmer = () => {
    // Reanimated shared values need a direct assignment to start UI-thread animations.
    // eslint-disable-next-line react-hooks/immutability
    shimmer.value = withRepeat(withTiming(0.72, { duration: 1100 }), -1, true);
  };

  const block = (width: number | `${number}%`, height: number) =>
    React.createElement(Animated.View, {
      style: [{ width, height, backgroundColor: placeholderColor }, shimmerStyle],
    });

  return React.createElement(
    SafeAreaView,
    { edges: ['top', 'left', 'right'], style: [styles.loadingContainer, { backgroundColor: isDark ? '#202020' : '#f3f3f3' }] },
    React.createElement(
      View,
      { style: styles.loadingContent, onLayout: startShimmer },
      React.createElement(
        View,
        { style: [styles.loadingHeader, { backgroundColor: surface, borderColor: isDark ? '#454545' : '#d6d6d6' }] },
        React.createElement(View, { style: [styles.loadingLogo, { backgroundColor: placeholderColor }] }),
        React.createElement(
          View,
          { style: styles.loadingHeaderText },
          block(92, 12),
          block('76%', 17),
          block('54%', 12),
        ),
      ),
      React.createElement(
        View,
        { style: [styles.loadingStats, isCompact && styles.loadingStatsCompact] },
        [0, 1].map((item) =>
          React.createElement(
            View,
            { key: item, style: [styles.loadingStatCard, isCompact && styles.loadingStatCardCompact, { backgroundColor: surface, borderColor: isDark ? '#454545' : '#d6d6d6' }] },
            block(84, 12),
            block('65%', 24),
            block(52, 11),
          ),
        ),
      ),
      React.createElement(
        View,
        { style: styles.loadingQuickAction },
        React.createElement(View, { style: [styles.loadingIcon, { backgroundColor: 'rgba(255,255,255,0.22)' }] }),
        React.createElement(
          View,
          { style: styles.loadingDetailText },
          React.createElement(View, { style: [styles.loadingLine, { width: '60%', backgroundColor: 'rgba(255,255,255,0.65)' }] }),
          React.createElement(View, { style: [styles.loadingLine, { width: '90%', backgroundColor: 'rgba(255,255,255,0.32)' }] }),
        ),
      ),
      React.createElement(
        View,
        { style: [styles.loadingMenu, { backgroundColor: surface, borderColor: isDark ? '#454545' : '#d6d6d6' }] },
        [0, 1, 2].map((item) =>
          React.createElement(
            View,
            { key: item, style: [styles.loadingMenuRow, item > 0 && { borderTopWidth: 1, borderTopColor: placeholderColor }] },
            React.createElement(View, { style: [styles.loadingMenuIcon, { backgroundColor: placeholderColor }] }),
            React.createElement(
              View,
              { style: styles.loadingDetailText },
              block('44%', 12),
              block('72%', 10),
            ),
          ),
        ),
      ),
      React.createElement(Text, { style: [styles.loadingText, { color: mutedColor }] }, 'အချက်အလက်များ ပြင်ဆင်နေပါသည်...'),
    ),
  );
}

export default function HomeScreen() {
  const { isDark } = useAppTheme();
  const { width } = useWindowDimensions();
  const isCompact = width < COMPACT_SCREEN_WIDTH;
  const styles = useThemeStyles(baseStyles);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [riderName, setRiderName] = useState('');
  const [deliveredTotal, setDeliveredTotal] = useState(0);
  const [pendingWaysCount, setPendingWaysCount] = useState(0);
  const [atAgentCount, setAtAgentCount] = useState(0);
  const [dashboardError, setDashboardError] = useState('');
  const loadSequence = useRef(0);

  const checkAuthAndLoadData = useCallback(async () => {
    const sequence = ++loadSequence.current;
    const timeoutId = setTimeout(() => {
      if (sequence !== loadSequence.current) return;
      console.error('Home dashboard data loading exceeded the time limit.');
      setDashboardError('အချက်အလက်ရယူရန် ကြာမြင့်နေပါသည်။ အင်တာနက်ကိုစစ်ပြီး ပြန်ကြိုးစားပါ။');
      setLoading(false);
      setRefreshing(false);
    }, DASHBOARD_LOAD_TIMEOUT_MS);

    try {
      setDashboardError('');
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();

      if (sessionError) throw sessionError;
      if (!session) {
        router.replace('/login');
        return;
      }

      const displayName = getAuthDisplayName(session.user);
      setRiderName(displayName);

      let city = await getStoredAgentCity(session.user.id);
      if (!city) {
        const { data: agent, error: agentError } = await supabase
          .from('agents')
          .select('city')
          .eq('user_id', session.user.id)
          .maybeSingle();
        if (agentError) throw agentError;

        city = typeof agent?.city === 'string' ? agent.city.trim() || null : null;
        if (city) await storeAgentCity(session.user.id, city);
      }

      if (!city) {
        setAtAgentCount(0);
        setPendingWaysCount(0);
        setDeliveredTotal(0);
        setDashboardError('ဤ Agent account အတွက် city သတ်မှတ်ထားခြင်း မရှိပါ။');
        return;
      }

      const targetCity = city.trim().toUpperCase();
      const [atAgentCountResult, pendingCountResult] = await Promise.all([
        getCityOrderCount(AT_AGENT_STATUS, targetCity),
        getCityOrderCount(VIA_AGENT_STATUS, targetCity),
      ]);

      if (sequence !== loadSequence.current) return;

      setDashboardError('');
      setAtAgentCount(atAgentCountResult);
      setPendingWaysCount(pendingCountResult);
      setDeliveredTotal(0);
      setLoading(false);
      setRefreshing(false);

      void getCityDeliveredTotal(targetCity)
        .then((total) => {
          if (sequence === loadSequence.current) setDeliveredTotal(total);
        })
        .catch((error: unknown) => {
          console.error('Could not load city-filtered delivered total:', error);
          if (sequence === loadSequence.current) {
            setDashboardError('ပို့ဆောင်ပြီးငွေ စုစုပေါင်းကို ရယူ၍မရပါ။');
          }
        });
    } catch (loadError) {
      console.error('Could not load agent city dashboard data.', loadError);
      setDashboardError('ပင်မစာမျက်နှာ အချက်အလက်များ ရယူ၍မရပါ။ အင်တာနက်ကိုစစ်ပြီး ပြန်ကြိုးစားပါ။');
    } finally {
      clearTimeout(timeoutId);
      if (sequence === loadSequence.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void checkAuthAndLoadData();
  }, [checkAuthAndLoadData]);

  useFocusEffect(
    useCallback(() => {
      void checkAuthAndLoadData();
    }, [checkAuthAndLoadData]),
  );

  if (loading) {
    return React.createElement(HomeLoadingSkeleton, { isDark });
  }

  return React.createElement(
    SafeAreaView,
    { edges: ['top', 'left', 'right'], style: styles.safeArea },
    React.createElement(StatusBar, {
      barStyle: isDark ? 'light-content' : 'dark-content',
    }),
    React.createElement(
      ScrollView,
      {
        style: styles.container,
        contentContainerStyle: styles.scrollContent,
        refreshControl: React.createElement(PullToRefreshControl, {
          refreshing: refreshing,
          onRefresh: onRefresh,
          colors: ['#0284c7'],
        }),
      },

      // Top Header with Express Branding & Agent Profile
      React.createElement(
        View,
        { style: styles.headerCard },

// AIO Agents Logo
        React.createElement(
          View,
          { style: styles.logoContainer },
          /* Logo ရပြီဆိုပါက require('../../assets/images/logo.png') သို့ပြောင်းနိုင်ပါသည် */
          React.createElement(Image, {
            source: require('../../assets/images/logo.png'),
            style: styles.logoImage,
            resizeMode: 'contain',
          })
        ),


        React.createElement(
          View,
          { style: styles.headerLeft },
          React.createElement(Text, { style: styles.greeting }, 'Welcome to AIO Agents'),
          React.createElement(Text, { style: styles.riderName, numberOfLines: 2 }, riderName || 'Agent')
        ),
      ),

      // Error Banner
      dashboardError
        ? React.createElement(
            View,
            { style: styles.errorBanner },
            React.createElement(Ionicons, { name: 'alert-circle-outline', size: 18, color: '#ef4444' }),
            React.createElement(Text, { style: styles.dashboardError }, dashboardError)
          )
        : null,

    

      // Stats Grid
      React.createElement(
        View,
        { style: [styles.statsGrid, isCompact && styles.statsGridCompact] },

        // Card 1: အပ်ရန်ကျန်ရှိငွေ
        React.createElement(
          TouchableOpacity,
          {
            style: [styles.statCard, styles.cashCard, isCompact && styles.statCardCompact],
            onPress: () => router.push('/delivered'),
            activeOpacity: 0.7,
            accessibilityRole: 'button',
            accessibilityLabel: `အပ်ရန်ကျန်ရှိငွေ ${deliveredTotal.toLocaleString()} ကျပ်ကို ကြည့်ရန်`,
          },
          React.createElement(
            View,
            { style: styles.cardHeaderRow },
            React.createElement(
              View,
              { style: [styles.iconCircle, { backgroundColor: isDark ? '#172b45' : '#e0f2fe' }] },
              React.createElement(Ionicons, { name: 'wallet-outline', size: 20, color: '#0284c7' })
            ),
            React.createElement(Text, { style: styles.statLabel }, 'ငွေရှင်းရန်ကျန်ငွေ')
          ),
          React.createElement(
            Text,
            { style: styles.statValue },
            dashboardError ? '-' : deliveredTotal.toLocaleString(),
            ' ',
            React.createElement(Text, { style: styles.currency }, 'ကျပ်')
            
          ),
          

        ),

        // Card 2: Pending Ways
        React.createElement(
          TouchableOpacity,
          {
            style: [styles.statCard, styles.pendingCard, isCompact && styles.statCardCompact],
            onPress: () => router.push('/pending-ways'),
            activeOpacity: 0.7,
            accessibilityRole: 'button',
            accessibilityLabel: `Pending Ways ${pendingWaysCount} ခုကို ကြည့်ရန်`,
          },
          React.createElement(
            View,
            { style: styles.cardHeaderRow },
            React.createElement(
              View,
              { style: [styles.iconCircle, { backgroundColor: isDark ? '#3b2a1b' : '#ffedd5' }] },
              React.createElement(Ionicons, { name: 'time-outline', size: 20, color: '#f97316' })
            ),
            React.createElement(Text, { style: styles.statLabel }, 'In Coming Ways')
          ),
          React.createElement(
            View,
            { style: styles.statValueRow },
            React.createElement(
              Text,
              { style: [styles.statValue, { color: '#f97316' }] },
              dashboardError ? '-' : pendingWaysCount,
              ' ',
              React.createElement(Text, { style: styles.currency }, 'ခု')
            ),
            
          )
        )
      ),

      React.createElement(
        View,
        { style: styles.quickActionsRow },
        React.createElement(
          TouchableOpacity,
          {
            style: styles.quickScanItem,
            onPress: () => router.push({ pathname: '/ways', params: { autoScan: '1' } }),
            activeOpacity: 0.85,
            accessibilityRole: 'button',
            accessibilityLabel: 'ပစ္စည်း scan ဖတ်ပြီး Delivered လုပ်ရန်',
          },
          React.createElement(
            View,
            { style: styles.quickScanIcon },
            React.createElement(Ionicons, { name: 'scan-outline', size: 22, color: '#ffffff' })
          ),
          React.createElement(
            View,
            { style: styles.menuTextContainer },
            React.createElement(Text, { style: styles.quickScanTitle }, 'Scan ပြီး Delivered'),
            React.createElement(Text, { style: styles.quickScanSubTitle }, 'QR / Barcode scan')
          ),
          React.createElement(Ionicons, { name: 'chevron-forward', size: 16, color: '#ffffff' })
        )
      ),

     
      // Quick Actions List
      React.createElement(
        View,
        { style: styles.menuContainer },

       

        

       

        // Menu 1: လမ်းကြောင်းများ
        React.createElement(
          TouchableOpacity,
          {
            style: styles.menuItem,
            onPress: () => router.push('/ways'),
            activeOpacity: 0.7,
            accessibilityRole: 'button',
            accessibilityLabel: `At-Agent Ways ${dashboardError ? '' : atAgentCount} ခုကို ကြည့်ရန်`,
          },
          React.createElement(
            View,
            { style: [styles.menuIconBox, { backgroundColor: isDark ? '#172b45' : '#e0f2fe' }] },
            React.createElement(Ionicons, { name: 'bicycle-outline', size: 20, color: '#0284c7' })
          ),
          React.createElement(
            View,
            { style: styles.menuTextContainer },
            React.createElement(Text, { style: styles.menuTitle }, ' Accepted Ways'),
            React.createElement(Text, { style: styles.menuSubTitle }, 'ပို့ဆောင်နေစဲ ပါဆယ် စာရင်း')
          ),
          React.createElement(
            View,
            { style: [styles.onWaysCountBadge, isDark && { backgroundColor: '#172b45' }] },
            React.createElement(
              Text,
              { style: [styles.onWaysCountText, isDark && { color: '#7dd3fc' }] },
              dashboardError ? '-' : atAgentCount,
              ' ခု'
            )
          ),
          React.createElement(Ionicons, { name: 'chevron-forward', size: 18, color: '#cbd5e1' })
        ),

        React.createElement(View, { style: styles.divider }),

        // Menu 2: Delivered List
        React.createElement(
          TouchableOpacity,
          { style: styles.menuItem, onPress: () => router.push('/delivered'), activeOpacity: 0.7 },
          React.createElement(
            View,
            { style: [styles.menuIconBox, { backgroundColor: isDark ? '#173326' : '#dcfce7' }] },
            React.createElement(Ionicons, { name: 'checkmark-done-circle-outline', size: 20, color: '#16a34a' })
          ),
          React.createElement(
            View,
            { style: styles.menuTextContainer },
            React.createElement(Text, { style: styles.menuTitle }, 'Delivered'),
            React.createElement(Text, { style: styles.menuSubTitle }, 'ပို့ဆောင်ပြီးသွားသော ပါဆယ်များ')
          ),
          React.createElement(Ionicons, { name: 'chevron-forward', size: 18, color: '#cbd5e1' })
        ),

      )
    )
  );
}

const baseStyles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f8fafc' },
  container: { flex: 1, backgroundColor: '#f8fafc' },
  scrollContent: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    padding: 16,
    paddingBottom: 24,
  },

  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f3f3f3' },
  loadingContent: { width: '100%', maxWidth: APP_CONTENT_MAX_WIDTH, paddingHorizontal: 18 },
  loadingHeader: { minHeight: 104, flexDirection: 'row', alignItems: 'center', padding: 16, borderRadius: 2, borderWidth: 1, borderColor: '#d6d6d6', gap: 14, marginBottom: 14 },
  loadingLogo: { width: 60, height: 60, borderRadius: 2 },
  loadingHeaderText: { flex: 1, gap: 9 },
  loadingStats: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  loadingStatsCompact: { flexDirection: 'column' },
  loadingStatCard: { flex: 1, height: 112, borderRadius: 2, borderWidth: 1, padding: 14, justifyContent: 'space-between' },
  loadingStatCardCompact: { flex: 0 },
  loadingIcon: { width: 42, height: 42, borderRadius: 2 },
  loadingDetailText: { flex: 1, gap: 8 },
  loadingQuickAction: { minHeight: 70, borderRadius: 2, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12, backgroundColor: '#f97316' },
  loadingLine: { height: 11 },
  loadingMenu: { borderRadius: 2, borderWidth: 1, paddingHorizontal: 14, marginBottom: 8 },
  loadingMenuRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 12 },
  loadingMenuIcon: { width: 38, height: 38, borderRadius: 2 },
  loadingText: { alignSelf: 'center', marginTop: 12, color: '#64748b', fontSize: 13, fontWeight: '500' },

  // Header Styles
  headerCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    padding: 16,
    borderRadius: 20,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
  },
  headerLeft: { flex: 1, minWidth: 0 },
  greeting: { fontSize: 13, color: '#64748b', fontWeight: '500' },
  riderName: { fontSize: 20, fontWeight: '700', color: '#0f172a', marginTop: 2 },

  // Logo Placeholder Style
  logoContainer: {
    width: 100,
    height: 80,
    justifyContent: 'center',
    alignItems: 'center',
    
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 0,
    borderColor: '#e2e8f0',
  },
  logoImage: { width: '100%', height: '100%' },

  // Error Banner
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fef2f2',
    padding: 12,
    borderRadius: 12,
    marginBottom: 16,
    gap: 8,
  },
  dashboardError: { color: '#ef4444', fontSize: 13, fontWeight: '500', flex: 1 },

  // Section Styles
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#334155', marginBottom: 12, marginLeft: 2 },

  // Stats Grid Styles
  statsGrid: { flexDirection: 'row', gap: 12, marginBottom: 24 },
  statsGridCompact: { flexDirection: 'column' },
  statCard: {
    flex: 1,
    backgroundColor: '#ffffff',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 6,
  },
  statCardCompact: { flex: 0 },
  cashCard: { borderTopWidth: 3, borderTopColor: '#0284c7' },
  pendingCard: { borderTopWidth: 3, borderTopColor: '#f97316' },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  iconCircle: { width: 32, height: 32, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  statLabel: { fontSize: 12, fontWeight: '600', color: '#64748b', flex: 1 },
  statValue: { fontSize: 20, fontWeight: '800', color: '#0284c7' },
  statValueRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  currency: { fontSize: 12, fontWeight: '500', color: '#94a3b8' },

  // Menu Styles
  menuContainer: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    paddingVertical: 4,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 6,
  },
  quickActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  quickScanItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 82,
    padding: 10,
    borderRadius: 14,
    backgroundColor: '#f97316',
  },
  quickScanIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
    backgroundColor: '#ea580c',
  },
  quickScanTitle: { fontSize: 12, fontWeight: '700', color: '#ffffff' },
  quickScanSubTitle: { fontSize: 9, color: '#fff7ed', marginTop: 3 },
  menuItem: { flexDirection: 'row', alignItems: 'center', padding: 14 },
  onWaysCountBadge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 10,
    borderRadius: 12,
    backgroundColor: '#e0f2fe',
  },
  onWaysCountText: { color: '#0284c7', fontSize: 12, fontWeight: '700' },
  menuIconBox: { width: 38, height: 38, borderRadius: 12, justifyContent: 'center', alignItems: 'center', marginRight: 12 },
  menuTextContainer: { flex: 1 },
  menuTitle: { fontSize: 14, fontWeight: '600', color: '#1e293b' },
  menuSubTitle: { fontSize: 11, color: '#94a3b8', marginTop: 2 },
  divider: { height: 1, backgroundColor: '#f1f5f9', marginHorizontal: 14 },
});