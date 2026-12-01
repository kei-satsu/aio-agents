import type { User } from '@supabase/supabase-js';

const DISPLAY_NAME_FIELDS = ['display_name', 'full_name', 'name'] as const;

export function getAuthDisplayName(user: Pick<User, 'email' | 'user_metadata'>): string {
  for (const field of DISPLAY_NAME_FIELDS) {
    const value = user.user_metadata[field];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }

  return user.email?.trim().split('@', 1)[0] || 'Rider';
}
