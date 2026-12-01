import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
  Alert,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PageLoadingSkeleton } from '../../components/page-loading-skeleton';
import { PullToRefreshControl } from '../../components/pull-to-refresh-control';
import { getAuthDisplayName } from '../../lib/auth-display-name';
import { APP_CONTENT_MAX_WIDTH } from '../../lib/responsive-layout';
import { supabase } from '../../lib/supabase';
import { useAppTheme, useThemeStyles } from '../../lib/theme-provider';

export default function MoreScreen() {
  const { isDark, ready: themeReady, toggleTheme } = useAppTheme();
  const styles = useThemeStyles(baseStyles);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [riderName, setRiderName] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [profileError, setProfileError] = useState('');
  const [logoutMenuVisible, setLogoutMenuVisible] = useState(false);

  const loadProfile = useCallback(async () => {
    try {
      setProfileError('');
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;

      const email = session?.user.email;
      if (!email || !session) {
        router.replace('/login');
        return;
      }

      setUserEmail(email);
      setRiderName(getAuthDisplayName(session.user));
    } catch {
      setProfileError('Account အချက်အလက်များ ရယူ၍မရပါ။');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void loadProfile();
  }, [loadProfile]);

  useFocusEffect(
    useCallback(() => {
      void loadProfile();
    }, [loadProfile]),
  );

  const performLogout = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      setProfileError(`Logout မအောင်မြင်ပါ။ အင်တာနက်ကိုစစ်ပြီး ထပ်မံကြိုးစားပါ။ ${error.message}`);
      return;
    }
    router.replace('/login');
  };

  const handleLogout = () => {
    const message = 'အကောင့်ထဲမှ ထွက်ရန် သေချာပါသလားဟင်။';
    if (Platform.OS === 'web') {
      if (window.confirm(message)) void performLogout();
      return;
    }

    Alert.alert('Logout ထွက်မည်', message, [
      { text: 'မထွက်ပါ', style: 'cancel' },
      {
        text: 'ထွက်မည်',
        style: 'destructive',
        onPress: () => void performLogout(),
      },
    ]);
  };

  return React.createElement(
    SafeAreaView,
    { edges: ['top', 'left', 'right'], style: styles.safeArea },
    React.createElement(StatusBar, { barStyle: isDark ? 'light-content' : 'dark-content' }),
    React.createElement(
      ScrollView,
      {
        style: styles.container,
        contentContainerStyle: styles.scrollContent,
        refreshControl: React.createElement(PullToRefreshControl, {
          refreshing: refreshing,
          onRefresh: onRefresh,
          colors: ['#f97316'],
        }),
      },

      // Profile Card Section
      React.createElement(
        View,
        { style: styles.profileCard },
        React.createElement(
          TouchableOpacity,
          {
            style: styles.themeToggleButton,
            onPress: () => {
              void toggleTheme().catch((error: unknown) => {
                setProfileError(
                  `Theme ပြောင်းမရပါ: ${error instanceof Error ? error.message : String(error)}`,
                );
              });
            },
            disabled: !themeReady,
            activeOpacity: 0.7,
            accessibilityRole: 'button',
            accessibilityLabel: isDark ? 'Light Mode သို့ပြောင်းရန်' : 'Dark Mode သို့ပြောင်းရန်',
          },
          React.createElement(Ionicons, {
            name: isDark ? 'sunny-outline' : 'moon-outline',
            size: 20,
            color: isDark ? '#fbbf24' : '#64748b',
          })
        ),
        React.createElement(
          TouchableOpacity,
          {
            style: styles.profileMenuButton,
            onPress: () => setLogoutMenuVisible((visible) => !visible),
            activeOpacity: 0.7,
            accessibilityRole: 'button',
            accessibilityLabel: 'Profile menu',
            accessibilityState: { expanded: logoutMenuVisible },
          },
          React.createElement(Ionicons, { name: 'ellipsis-vertical', size: 20, color: '#64748b' })
        ),
        logoutMenuVisible
          ? React.createElement(
              View,
              { style: styles.profileMenu },
              React.createElement(
                TouchableOpacity,
                {
                  style: styles.profileMenuItem,
                  onPress: () => {
                    setLogoutMenuVisible(false);
                    handleLogout();
                  },
                  activeOpacity: 0.7,
                  accessibilityRole: 'button',
                },
                React.createElement(Ionicons, { name: 'log-out-outline', size: 18, color: '#ef4444' }),
                React.createElement(Text, { style: styles.profileMenuText }, 'Logout')
              )
            )
          : null,
        React.createElement(
          View,
          { style: styles.avatarContainer },
          React.createElement(Ionicons, { name: 'person', size: 40, color: '#f97316' })
        ),
        loading
          ? React.createElement(PageLoadingSkeleton, {
              isDark,
              variant: 'profile',
              count: 1,
              inline: true,
            })
          : React.createElement(
              View,
              { style: styles.profileInfo },
              React.createElement(Text, { style: styles.riderName, numberOfLines: 2 }, riderName || 'Rider'),
              userEmail ? React.createElement(Text, { style: styles.riderEmail, numberOfLines: 1 }, userEmail) : null,
              profileError ? React.createElement(Text, { style: styles.profileError }, profileError) : null
            )
      ),

      React.createElement(
        View,
        { style: styles.menuGroup },
        // Menu 1: Delivered List
        React.createElement(
          TouchableOpacity,
          {
            style: styles.menuItem,
            onPress: () => router.push('../completed-ways'),
            activeOpacity: 0.7,
            accessibilityRole: 'button',
          },
          React.createElement(
            View,
            { style: [styles.menuIcon, styles.deliveredIconBg] },
            React.createElement(Ionicons, { name: 'checkmark-done-circle-outline', size: 20, color: '#16a34a' })
          ),
          React.createElement(
            View,
            { style: styles.menuTextContainer },
            React.createElement(Text, { style: styles.menuTitle }, 'Completed Ways'),
            React.createElement(Text, { style: styles.menuSubTitle }, 'ငွေလွှဲအတည်ပြုပြီးသော Ways များကို ကြည့်ရန်')
          ),
          React.createElement(Ionicons, { name: 'chevron-forward', size: 18, color: '#cbd5e1' })
        ),
      ),

     
      React.createElement(
        View,
        { style: styles.menuGroup },
        React.createElement(
          View,
          { style: styles.menuItem },
          React.createElement(
            View,
            { style: [styles.menuIcon, styles.infoIconBg] },
            React.createElement(Ionicons, { name: 'information-circle-outline', size: 20, color: '#f97316' })
          ),
          React.createElement(
            View,
            { style: styles.menuTextContainer },
            React.createElement(Text, { style: styles.menuTitle }, 'App Version'),
            React.createElement(Text, { style: styles.menuSubTitle }, 'AIO Agents App Version : 1.0.1')
          )
        )
      ),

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

  profileCard: {
    position: 'relative',
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    padding: 20,
    borderRadius: 20,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
  },
  profileMenuButton: {
    position: 'absolute',
    top: 8,
    right: 8,
    zIndex: 2,
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 2,
  },
  themeToggleButton: {
    position: 'absolute',
    top: 8,
    left: 8,
    zIndex: 2,
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 2,
  },
  profileMenu: {
    position: 'absolute',
    top: 48,
    right: 12,
    zIndex: 3,
    minWidth: 140,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#ffffff',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
  },
  profileMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  profileMenuText: { color: '#ef4444', fontSize: 14, fontWeight: '600' },
  avatarContainer: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#ffedd5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#fed7aa',
  },
  profileInfo: { width: '100%', alignItems: 'center' },
  riderName: { maxWidth: '100%', fontSize: 20, fontWeight: '700', color: '#0f172a', textAlign: 'center' },
  riderEmail: { maxWidth: '100%', fontSize: 13, color: '#64748b', marginTop: 2, fontWeight: '500' },
  profileError: { marginTop: 6, color: '#ef4444', fontSize: 12, fontWeight: '500' },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#64748b', marginBottom: 10, marginLeft: 2 },

  menuGroup: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    marginBottom: 20,
    paddingVertical: 4,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 6,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
  },
  menuIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  deliveredIconBg: { backgroundColor: '#dcfce7' },
  pendingIconBg: { backgroundColor: '#ffedd5' },
  infoIconBg: { backgroundColor: '#ffedd5' },
  menuTextContainer: { flex: 1, minWidth: 0 },
  menuTitle: { flexShrink: 1, fontSize: 14, fontWeight: '600', color: '#1e293b' },
  menuSubTitle: { flexShrink: 1, fontSize: 11, color: '#94a3b8', marginTop: 2 },
  divider: { height: 1, backgroundColor: '#f1f5f9', marginHorizontal: 14 },

});