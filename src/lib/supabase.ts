import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import 'react-native-url-polyfill/auto';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';
export const isSupabaseConfigured =
  /^https?:\/\//i.test(supabaseUrl.trim()) && supabaseAnonKey.trim().length > 0;

const clientUrl = isSupabaseConfigured
  ? supabaseUrl.trim()
  : 'https://supabase-not-configured.invalid';
const clientAnonKey = isSupabaseConfigured
  ? supabaseAnonKey.trim()
  : 'supabase-not-configured';
const authStorage =
  Platform.OS === 'web' && typeof window === 'undefined'
    ? {
        getItem: async (_key: string) => null,
        setItem: async (_key: string, _value: string) => {},
        removeItem: async (_key: string) => {},
      }
    : AsyncStorage;

export const supabase = createClient(clientUrl, clientAnonKey, {
  auth: {
    storage: authStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});