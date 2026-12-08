import { createClient } from '@supabase/supabase-js';
import { formatDateInJakarta } from '@/lib/creditBilling';

const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL || 'https://khhqvjnymfphsfimraey.supabase.co';
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_8aVUVL9U27Quc25uG5dkUg_0i7vLRC4';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

export type UserRole = 'nasabah' | 'admin' | 'analis1' | 'analis2';

export function isAdminRole(role?: string | null): boolean {
  return role === 'admin' || role === 'analis1' || role === 'analis2';
}

export interface ProfileRecord {
  id: string;
  email: string;
  full_name: string;
  account_number?: string | null;
  role: UserRole;
  balance: number;
  created_at: string;
}

export type CreditStatus = 'pending' | 'approved' | 'rejected';

export interface CreditApplicationRecord {
  id: string;
  user_id: string | null;
  applicant_name: string;
  occupation: string;
  monthly_income: number;
  dependents: number;
  loan_amount: number;
  tenor_months: number;
  purpose: string;
  due_day?: number;
  status: CreditStatus;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
  // Optional client-side display metadata
  credit_type?: string;
}

/**
 * Resolves authoritative server date (YYYY-MM-DD) in Asia/Jakarta timezone.
 * Order: (1) Supabase RPC `get_app_server_date`, (2) HTTP Date response header from Supabase REST,
 * (3) Fallback formatted in Asia/Jakarta.
 */
export async function fetchServerDateJakarta(): Promise<{
  todayIso: string;
  source: 'supabase_rpc' | 'server_http_header' | 'jakarta_clock_fallback';
}> {
  try {
    const { data, error } = await supabase.rpc('get_app_server_date');
    if (!error && typeof data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data)) {
      return { todayIso: data, source: 'supabase_rpc' };
    }
  } catch {
    // fallback below
  }

  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/`, {
      method: 'HEAD',
      headers: { apikey: supabaseAnonKey },
    });
    const dateHeader = res.headers.get('date');
    if (dateHeader) {
      const parsed = new Date(dateHeader);
      if (!Number.isNaN(parsed.getTime())) {
        return { todayIso: formatDateInJakarta(parsed), source: 'server_http_header' };
      }
    }
  } catch {
    // fallback below
  }

  return { todayIso: formatDateInJakarta(new Date()), source: 'jakarta_clock_fallback' };
}

export interface TransactionRecord {
  id: string;
  user_id: string | null;
  type: string;
  title: string;
  amount: number;
  created_at: string;
}

export async function fetchOrCreateAuthProfile(params: {
  userId: string;
  email: string;
  fullName: string;
  accountNumber?: string;
  balance?: number;
}): Promise<ProfileRecord | null> {
  const normalizedEmail = params.email.trim().toLowerCase();
  try {
    const { data: existing, error: findErr } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', params.userId)
      .maybeSingle();

    if (findErr) throw findErr;
    if (existing) {
      return {
        ...(existing as ProfileRecord),
        email: (existing as ProfileRecord).email || normalizedEmail,
        balance: Number((existing as ProfileRecord).balance ?? 0),
      };
    }

    const basePayload = {
      id: params.userId,
      email: normalizedEmail,
      full_name: params.fullName.trim() || normalizedEmail.split('@')[0],
      role: 'nasabah' as const,
      balance: params.balance ?? 1000000,
    };

    let insertResult = await supabase
      .from('profiles')
      .insert(
        params.accountNumber
          ? { ...basePayload, account_number: params.accountNumber }
          : basePayload
      )
      .select()
      .single();

    if (
      insertResult.error &&
      insertResult.error.message?.toLowerCase().includes('account_number')
    ) {
      insertResult = await supabase
        .from('profiles')
        .insert(basePayload)
        .select()
        .single();
    }

    if (insertResult.error) throw insertResult.error;
    const inserted = insertResult.data as ProfileRecord;
    return {
      ...inserted,
      email: inserted.email || normalizedEmail,
      balance: Number(inserted.balance ?? 0),
    };
  } catch (err) {
    console.warn('[Supabase] fetchOrCreateAuthProfile warning:', err);
    return null;
  }
}

export async function fetchUserTransactions(userId: string): Promise<TransactionRecord[]> {
  try {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) throw error;
    return ((data || []) as TransactionRecord[]).map((row) => ({
      ...row,
      amount: Number(row.amount),
    }));
  } catch (err) {
    console.warn('[Supabase] fetchUserTransactions warning:', err);
    return [];
  }
}

export async function syncProfileBalance(profileId: string, balance: number): Promise<void> {
  try {
    const { error } = await supabase
      .from('profiles')
      .update({ balance })
      .eq('id', profileId);
    if (error) throw error;
  } catch (err) {
    console.warn('[Supabase] syncProfileBalance warning:', err);
  }
}

export async function syncProfileName(profileId: string, fullName: string): Promise<void> {
  try {
    const { error } = await supabase
      .from('profiles')
      .update({ full_name: fullName })
      .eq('id', profileId);
    if (error) throw error;
  } catch (err) {
    console.warn('[Supabase] syncProfileName warning:', err);
  }
}

export async function insertTransactionRecord(params: {
  userId: string | null;
  type: string;
  title: string;
  amount: number;
}): Promise<TransactionRecord | null> {
  try {
    const { data, error } = await supabase
      .from('transactions')
      .insert({
        user_id: params.userId,
        type: params.type,
        title: params.title,
        amount: params.amount,
      })
      .select()
      .single();

    if (error) throw error;
    return data as TransactionRecord;
  } catch (err) {
    console.warn('[Supabase] insertTransactionRecord warning:', err);
    return null;
  }
}

