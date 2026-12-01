import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../lib/theme-provider';

export default function TabLayout() {
  const { isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  return React.createElement(
    Tabs,
    {
      screenOptions: {
        headerShown: false,
        tabBarActiveTintColor: '#f97316',
        tabBarInactiveTintColor: isDark ? '#a0a0a0' : '#707070',
        tabBarHideOnKeyboard: true,
        tabBarStyle: {
          height: 64 + insets.bottom,
          elevation: 0,
          backgroundColor: isDark ? '#202020' : '#ffffff',
          borderTopColor: isDark ? '#3a3a3a' : '#d6d6d6',
          borderTopWidth: 1,
          shadowColor: '#000',
          shadowOpacity: 0,
          shadowRadius: 0,
        },
        tabBarItemStyle: {
          flex: 1,
          paddingVertical: 4,
          alignItems: 'center',
          justifyContent: 'center',
        },
        tabBarLabelStyle: {
          fontSize: 10,
          fontWeight: '600',
        },
      },
    },
    React.createElement(Tabs.Screen, {
      name: 'index',
      options: {
        title: 'Home',
        tabBarIcon: ({ color, size }: { color: any; size: number }) =>
          React.createElement(Ionicons, { name: 'home-outline', size, color }),
      },
    }),
    React.createElement(Tabs.Screen, {
      name: 'ways',
      options: {
        title: 'Ways',
        tabBarIcon: ({ color, size }: { color: any; size: number }) =>
          React.createElement(Ionicons, { name: 'bicycle-outline', size, color }),
      },
    }),
    React.createElement(Tabs.Screen, {
      name: 'delivered',
      options: {
        title: 'Delivered',
        tabBarIcon: ({ color, size }: { color: any; size: number }) =>
          React.createElement(Ionicons, { name: 'bag-check-outline', size, color }),
      },
    }),
    React.createElement(Tabs.Screen, {
      name: 'more',
      options: {
        title: 'More',
        tabBarIcon: ({ color, size }: { color: any; size: number }) =>
          React.createElement(Ionicons, { name: 'grid-outline', size, color }),
      },
    }),
  );
}