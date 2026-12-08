import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useLocalStorage } from '@/lib/useLocalStorage';
import { formatRupiah } from '@/lib/format';
import {
  supabase,
  fetchUserTransactions,
  insertTransactionRecord,
  fetchServerDateJakarta,
  isAdminRole,
  type CreditApplicationRecord,
  type CreditStatus,
  type UserRole,
} from '@/lib/supabase';
import {
  computeFirstBillingCycle,
  formatDateInJakarta,
  isValidDueDay,
  type ActionResult,
  type AllowedDueDay,
  type AuditLogEntity,
  type CreditAccountEntity,
  type CreditBillEntity,
} from '@/lib/creditBilling';
import {
  blockCreditAccountAdapter,
  estimateMonthlyInstallment,
  fetchRemoteCreditMonitoring,
  payCreditBillAdapter,
  provisionCreditFacilityAdapter,
  toggleMonitoringAdapter,
} from '@/lib/creditApiAdapter';

export interface Account {
  name: string;
  nik: string;
  phone: string;
  email: string;
  number: string;
  balance: number;
  productType?: 'savers' | 'puresave';
  productName?: string;
  birthDate?: string;
  occupation?: string;
  address?: string;
  profileId?: string;
  role?: UserRole;
}

export interface AdminUser {
  id: string;
  displayName: string;
  role: 'admin';
}

function deterministicAccountNumber(userId: string): string {
  const digits = userId.replace(/\D/g, '');
  if (digits.length >= 9) return '8' + digits.slice(0, 9);
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = (hash * 31 + userId.charCodeAt(i)) % 1000000000;
  }
  return '8' + String(Math.abs(hash)).padStart(9, '0');
}

export const SIM_ACCOUNT_ID_KEY = 'blink-sim-account-id';

export interface SimAccountRow {
  id: string;
  identifier: string;
  full_name: string;
  role: UserRole;
  balance: number;
}

function buildAccountFromSimRow(
  row: SimAccountRow,
  extra?: Partial<Account>
): Account {
  return {
    name: row.full_name,
    nik: extra?.nik || '',
    phone: extra?.phone || '',
    email: row.identifier,
    number: extra?.number || deterministicAccountNumber(row.id),
    balance: Number(row.balance ?? 0),
    productType: extra?.productType || 'savers',
    productName: extra?.productName || 'BLINK Savers',
    birthDate: extra?.birthDate || '2001-08-17',
    occupation: extra?.occupation || 'Wirausaha / Pelaku UMKM',
    address: extra?.address || 'Jl. Melati Pastel No. 28, Menteng, Jakarta Pusat',
    profileId: row.id,
    role: row.role || 'nasabah',
  };
}

function extractRpcRow<T>(data: T | T[] | null): T | null {
  if (!data) return null;
  if (Array.isArray(data)) return data[0] ?? null;
  return data;
}

export interface Transaction {
  id: string;
  type: 'transfer' | 'qris' | 'bill' | 'topup' | 'deposit' | 'credit_disbursement';
  title: string;
  detail: string;
  amount: number; // negative = out, positive = in
  timestamp: number;
}

export interface CreditApplicationInput {
  applicant_name: string;
  occupation: string;
  monthly_income: number;
  dependents: number;
  loan_amount: number;
  tenor_months: number;
  purpose: string;
  due_day: AllowedDueDay;
  credit_type?: string;
}

export interface SignUpInput {
  identifier: string;
  password: string;
  fullName: string;
  nik: string;
  phone: string;
  balance: number;
  productType: 'savers' | 'puresave';
  productName: string;
  accountNumber: string;
}

interface BankState {
  account: Account | null;
  authLoading: boolean;
  updateAccount: (data: Partial<Account>) => void;
  updateProfileAndPassword: (params: {
    fullName: string;
    newPassword?: string;
    extra?: Partial<Account>;
  }) => Promise<{ ok: boolean; error?: string }>;
  signInWithIdentifier: (
    identifier: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string; role?: UserRole }>;
  registerAccount: (
    input: SignUpInput
  ) => Promise<{ ok: boolean; error?: string }>;
  adminUser: AdminUser | null;
  logoutAdmin: () => void;
  balanceVisible: boolean;
  setBalanceVisible: (v: boolean) => void;
  transactions: Transaction[];
  addTransaction: (t: Omit<Transaction, 'id' | 'timestamp'>) => boolean;
  creditApplication: { type: string; amount: number; tenor: number; status: string } | null;
  setCreditApplication: (v: { type: string; amount: number; tenor: number; status: string } | null) => void;
  creditApplications: CreditApplicationRecord[];
  creditAccounts: CreditAccountEntity[];
  creditBills: CreditBillEntity[];
  auditLogs: AuditLogEntity[];
  serverDateIso: string;
  serverDateSource: 'supabase_rpc' | 'server_http_header' | 'jakarta_clock_fallback';
  loadingCredits: boolean;
  supabaseStatus: 'idle' | 'connected' | 'offline';
  supabaseMessage: string | null;
  refreshCreditApplications: () => Promise<void>;
  submitCreditApplication: (
    input: CreditApplicationInput
  ) => Promise<{ ok: boolean; synced: boolean; record?: CreditApplicationRecord; error?: string }>;
  reviewCreditApplication: (
    id: string,
    decision: Exclude<CreditStatus, 'pending'>,
    adminNote: string
  ) => Promise<{ ok: boolean; synced: boolean }>;
  payCreditBill: (billId: string) => Promise<ActionResult>;
  toggleCreditMonitoring: (
    creditAccountId: string,
    isMonitored: boolean,
    reason?: string
  ) => Promise<ActionResult>;
  blockCreditAccount: (creditAccountId: string, reason: string) => Promise<ActionResult>;
  toast: string | null;
  showToast: (msg: string) => void;
  formattedBalance: string;
  sessionEnded: boolean;
  logout: () => Promise<void>;
  resumeSession: () => void;
  resetForNewAccount: () => void;
}

const BankContext = createContext<BankState | null>(null);

export function BankProvider({ children }: { children: React.ReactNode }) {
  const [account, setAccountRaw] = useState<Account | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [balanceVisible, setBalanceVisible] = useLocalStorage<boolean>('blink-balance-visible', true);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [creditApplication, setCreditApplication] = useState<BankState['creditApplication']>(null);
  const [creditApplications, setCreditApplications] = useState<CreditApplicationRecord[]>([]);
  const [creditAccounts, setCreditAccounts] = useState<CreditAccountEntity[]>([]);
  const [creditBills, setCreditBills] = useState<CreditBillEntity[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntity[]>([]);
  const [disbursedIds, setDisbursedIds] = useState<string[]>([]);
  const [sessionEnded, setSessionEnded] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const [loadingCredits, setLoadingCredits] = useState(false);
  const [supabaseStatus, setSupabaseStatus] = useState<'idle' | 'connected' | 'offline'>('idle');
  const [supabaseMessage, setSupabaseMessage] = useState<string | null>(null);
  const [serverDateIso, setServerDateIso] = useState<string>(() => formatDateInJakarta(new Date()));
  const [serverDateSource, setServerDateSource] = useState<
    'supabase_rpc' | 'server_http_header' | 'jakarta_clock_fallback'
  >('jakarta_clock_fallback');

  const adminUser = useMemo<AdminUser | null>(() => {
    if (!account || !isAdminRole(account.role)) return null;
    return {
      id: account.email || account.name || 'admin',
      displayName: account.name || 'Analis Kredit',
      role: 'admin',
    };
  }, [account]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  }, []);

  const syncServerClock = useCallback(async () => {
    const res = await fetchServerDateJakarta();
    setServerDateIso(res.todayIso);
    setServerDateSource(res.source);
    return res.todayIso;
  }, []);

  const hydrateFromSimRow = useCallback(
    async (row: SimAccountRow, extra?: Partial<Account>): Promise<Account> => {
      const hydrated = buildAccountFromSimRow(row, extra);
      setAccountRaw(hydrated);
      setSessionEnded(false);

      try {
        window.localStorage.setItem(SIM_ACCOUNT_ID_KEY, row.id);
      } catch {
        // ignore storage errors
      }

      const txRows = await fetchUserTransactions(row.id);
      setTransactions(
        txRows.map((tx) => ({
          id: tx.id,
          type: (tx.type as Transaction['type']) || 'transfer',
          title: tx.title,
          detail: 'Tersinkronisasi Supabase',
          amount: Number(tx.amount),
          timestamp: new Date(tx.created_at).getTime() || Date.now(),
        }))
      );

      return hydrated;
    },
    []
  );

  // Hydrate session from blink-sim-account-id -> sim_get_account
  useEffect(() => {
    try {
      window.localStorage.removeItem('blink-account');
      window.localStorage.removeItem('blink-admin-session');
      window.localStorage.removeItem('blink-session-ended');
    } catch {
      // ignore storage errors
    }

    let mounted = true;
    let savedId: string | null = null;
    try {
      savedId = window.localStorage.getItem(SIM_ACCOUNT_ID_KEY);
    } catch {
      savedId = null;
    }

    if (!savedId) {
      setAuthLoading(false);
      return;
    }

    Promise.resolve(supabase.rpc('sim_get_account', { p_id: savedId }))
      .then(async ({ data, error }) => {
        if (!mounted) return;
        const row = extractRpcRow<SimAccountRow>(data as SimAccountRow | SimAccountRow[] | null);
        if (error || !row) {
          try {
            window.localStorage.removeItem(SIM_ACCOUNT_ID_KEY);
          } catch {
            // ignore
          }
          setAccountRaw(null);
          return;
        }
        await hydrateFromSimRow(row);
      })
      .catch(() => {
        if (!mounted) return;
        try {
          window.localStorage.removeItem(SIM_ACCOUNT_ID_KEY);
        } catch {
          // ignore
        }
        setAccountRaw(null);
      })
      .finally(() => {
        if (mounted) setAuthLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [hydrateFromSimRow]);

  const signInWithIdentifier = useCallback(
    async (
      identifier: string,
      password: string
    ): Promise<{ ok: boolean; error?: string; role?: UserRole }> => {
      const normalizedIdentifier = identifier.trim().toLowerCase();
      if (!normalizedIdentifier || !password) {
        return { ok: false, error: 'Masukkan email/username dan kata sandi terlebih dahulu.' };
      }

      const { data, error } = await supabase.rpc('sim_login', {
        p_identifier: normalizedIdentifier,
        p_password: password,
      });

      if (error) {
        return {
          ok: false,
          error: error.message || 'Gagal terhubung ke layanan login.',
        };
      }

      const row = extractRpcRow<SimAccountRow>(data as SimAccountRow | SimAccountRow[] | null);
      if (!row) {
        return {
          ok: false,
          error: 'Email / username atau kata sandi tidak sesuai.',
        };
      }

      const hydrated = await hydrateFromSimRow(row);
      return { ok: true, role: hydrated.role };
    },
    [hydrateFromSimRow]
  );

  const registerAccount = useCallback(
    async (input: SignUpInput): Promise<{ ok: boolean; error?: string }> => {
      const normalizedIdentifier = input.identifier.trim().toLowerCase();
      const { data, error } = await supabase.rpc('sim_register', {
        p_identifier: normalizedIdentifier,
        p_password: input.password,
        p_full_name: input.fullName.trim(),
        p_nik: input.nik || null,
        p_phone: input.phone || null,
        p_balance: input.balance,
      });

      if (error) {
        const msg = error.message?.toLowerCase() || '';
        if (error.code === '23505' || msg.includes('duplicate') || msg.includes('unique')) {
          return {
            ok: false,
            error: 'Email atau username tersebut sudah terdaftar. Silakan masuk atau gunakan akun lain.',
          };
        }
        return { ok: false, error: error.message || 'Gagal mendaftarkan akun.' };
      }

      const row = extractRpcRow<SimAccountRow>(data as SimAccountRow | SimAccountRow[] | null);
      if (!row) {
        return { ok: false, error: 'Gagal membuat akun simulasi.' };
      }

      await hydrateFromSimRow(row, {
        nik: input.nik,
        phone: input.phone,
        productType: input.productType,
        productName: input.productName,
        number: input.accountNumber,
      });
      return { ok: true };
    },
    [hydrateFromSimRow]
  );

  const logout = useCallback(() => {
    try {
      window.localStorage.removeItem(SIM_ACCOUNT_ID_KEY);
    } catch {
      // ignore
    }
    setAccountRaw(null);
    setTransactions([]);
    setSessionEnded(true);
  }, []);

  const logoutAdmin = useCallback(() => {
    try {
      window.localStorage.removeItem(SIM_ACCOUNT_ID_KEY);
    } catch {
      // ignore
    }
    setAccountRaw(null);
    setTransactions([]);
    setSessionEnded(false);
  }, []);

  const updateAccount = useCallback(
    (data: Partial<Account>) => {
      if (!account) return;
      const updated: Account = { ...account, ...data };
      setAccountRaw(updated);
      if (updated.profileId && data.name) {
        void supabase.rpc('sim_update_profile', {
          p_id: updated.profileId,
          p_full_name: data.name.trim(),
          p_new_password: null,
        });
      }
    },
    [account]
  );

  const updateProfileAndPassword = useCallback(
    async (params: {
      fullName: string;
      newPassword?: string;
      extra?: Partial<Account>;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!account?.profileId) {
        return { ok: false, error: 'Sesi akun tidak ditemukan.' };
      }
      const trimmedName = params.fullName.trim();
      const { data, error } = await supabase.rpc('sim_update_profile', {
        p_id: account.profileId,
        p_full_name: trimmedName,
        p_new_password:
          params.newPassword && params.newPassword.length > 0 ? params.newPassword : null,
      });

      if (error) {
        return { ok: false, error: error.message || 'Gagal memperbarui profil.' };
      }

      const row = extractRpcRow<SimAccountRow>(data as SimAccountRow | SimAccountRow[] | null);
      setAccountRaw((prev) =>
        prev
          ? {
              ...prev,
              ...params.extra,
              name: row?.full_name || trimmedName || prev.name,
            }
          : prev
      );
      return { ok: true };
    },
    [account]
  );

  const addTransaction = useCallback(
    (t: Omit<Transaction, 'id' | 'timestamp'>): boolean => {
      if (!account) return false;
      if (t.amount < 0 && account.balance + t.amount < 0) {
        showToast('Saldo tidak cukup untuk transaksi ini.');
        return false;
      }
      const nextBalance = account.balance + t.amount;
      const newTx: Transaction = { ...t, id: `tx-${Date.now()}`, timestamp: Date.now() };
      setTransactions((prev) => [newTx, ...prev].slice(0, 50));
      setAccountRaw({ ...account, balance: nextBalance });

      if (account.profileId) {
        void supabase.rpc('sim_update_balance', {
          p_id: account.profileId,
          p_balance: nextBalance,
        });
        void insertTransactionRecord({
          userId: account.profileId,
          type: t.type,
          title: t.title,
          amount: t.amount,
        });
      }

      return true;
    },
    [account, showToast]
  );

  const refreshCreditApplications = useCallback(async () => {
    setLoadingCredits(true);
    const todayIso = await syncServerClock();
    try {
      const { data, error } = await supabase
        .from('credit_applications')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;

      const rows = ((data || []) as CreditApplicationRecord[]).map((r) => ({
        ...r,
        monthly_income: Number(r.monthly_income),
        dependents: Number(r.dependents),
        loan_amount: Number(r.loan_amount),
        tenor_months: Number(r.tenor_months),
        due_day: isValidDueDay(Number(r.due_day)) ? Number(r.due_day) : 10,
      }));

      setCreditApplications(rows);

      // Fetch additive credit_accounts, credit_bills, audit_logs if migrated
      const monitoring = await fetchRemoteCreditMonitoring();
      if (monitoring.connected) {
        setCreditAccounts(monitoring.accounts);
        setCreditBills(monitoring.bills);
        setAuditLogs(monitoring.audits);
      } else {
        // Safe local backfill for any already-approved applications missing a credit_account
        setCreditAccounts((prevAccounts) => {
          const existingAppIds = new Set(prevAccounts.map((a) => a.application_id).filter(Boolean));
          const missingApproved = rows.filter(
            (r) => r.status === 'approved' && !existingAppIds.has(r.id)
          );
          if (missingApproved.length === 0) return prevAccounts;

          const newAccounts: CreditAccountEntity[] = [];
          const newBills: CreditBillEntity[] = [];

          for (const app of missingApproved) {
            const safeDueDay: AllowedDueDay = isValidDueDay(Number(app.due_day))
              ? (Number(app.due_day) as AllowedDueDay)
              : 10;
            const installment = estimateMonthlyInstallment(app.loan_amount, app.tenor_months);
            const accId = `ca-backfill-${app.id}`;
            const cycle = computeFirstBillingCycle(
              app.updated_at ? app.updated_at.slice(0, 10) : todayIso,
              safeDueDay
            );
            newAccounts.push({
              id: accId,
              application_id: app.id,
              user_id: app.user_id,
              borrower_name: app.applicant_name,
              loan_amount: app.loan_amount,
              tenor_months: app.tenor_months,
              monthly_installment: installment,
              due_day: safeDueDay,
              due_day_locked: true,
              is_monitored: true,
              account_status: 'ACTIVE',
              blocked_at: null,
              blocked_by: null,
              block_reason: null,
              created_at: app.updated_at || app.created_at,
            });
            newBills.push({
              id: `bill-backfill-${app.id}`,
              credit_account_id: accId,
              billing_month: cycle.billing_month,
              due_date: cycle.due_date,
              amount: installment,
              status: 'OPEN',
              paid_at: null,
              created_at: app.updated_at || app.created_at,
            });
          }

          setCreditBills((prevBills) => [...newBills, ...prevBills]);
          return [...newAccounts, ...prevAccounts];
        });
      }

      setSupabaseStatus('connected');
      setSupabaseMessage(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal terhubung ke Supabase';
      console.warn('[Supabase] refreshCreditApplications fallback:', msg);
      setSupabaseStatus('offline');
      setSupabaseMessage(
        'Mode lokal aktif (jalankan supabase_schema.sql di Supabase SQL Editor untuk sinkronisasi cloud).'
      );
    } finally {
      setLoadingCredits(false);
    }
  }, [setAuditLogs, setCreditAccounts, setCreditApplications, setCreditBills, syncServerClock]);

  useEffect(() => {
    refreshCreditApplications();
  }, [refreshCreditApplications]);

  const submitCreditApplication = useCallback(
    async (
      input: CreditApplicationInput
    ): Promise<{ ok: boolean; synced: boolean; record?: CreditApplicationRecord; error?: string }> => {
      if (!isValidDueDay(input.due_day)) {
        return {
          ok: false,
          synced: false,
          error: 'Tanggal jatuh tempo tidak valid. Pilih salah satu opsi: 1, 5, 10, 15, 20, atau 25.',
        };
      }

      // Check if borrower has a BLOCKED credit account
      const normalizedApplicant = input.applicant_name.trim().toLowerCase();
      const blockedFacility = creditAccounts.find(
        (ca) =>
          ca.account_status === 'BLOCKED' &&
          ((account?.profileId && ca.user_id === account.profileId) ||
            ca.borrower_name.trim().toLowerCase() === normalizedApplicant)
      );

      if (blockedFacility) {
        const msg = blockedFacility.block_reason
          ? `Pengajuan kredit baru ditolak (403): Akun fasilitas kredit Anda diblokir (${blockedFacility.block_reason}).`
          : 'Pengajuan kredit baru ditolak (403): Akun fasilitas kredit Anda sedang diblokir.';
        showToast(msg);
        return { ok: false, synced: false, error: msg };
      }

      const profileId = account?.profileId ?? null;

      const nowIso = new Date().toISOString();

      try {
        const basePayload = {
          user_id: profileId,
          applicant_name: input.applicant_name.trim(),
          occupation: input.occupation,
          monthly_income: input.monthly_income,
          dependents: input.dependents,
          loan_amount: input.loan_amount,
          tenor_months: input.tenor_months,
          purpose: input.purpose.trim(),
          status: 'pending' as const,
        };

        let insertResult = await supabase
          .from('credit_applications')
          .insert({ ...basePayload, due_day: input.due_day })
          .select()
          .single();

        // Retry cleanly without due_day if remote schema hasn't run additive ALTER yet
        if (insertResult.error && insertResult.error.message?.toLowerCase().includes('due_day')) {
          insertResult = await supabase
            .from('credit_applications')
            .insert(basePayload)
            .select()
            .single();
        }

        // Retry with user_id null if remote credit_applications FK still references legacy profiles table
        if (insertResult.error && insertResult.error.code === '23503') {
          insertResult = await supabase
            .from('credit_applications')
            .insert({ ...basePayload, user_id: null, due_day: input.due_day })
            .select()
            .single();
        }

        if (insertResult.error) throw insertResult.error;
        const data = insertResult.data;

        const created: CreditApplicationRecord = {
          ...(data as CreditApplicationRecord),
          monthly_income: Number(data.monthly_income),
          dependents: Number(data.dependents),
          loan_amount: Number(data.loan_amount),
          tenor_months: Number(data.tenor_months),
          due_day: input.due_day,
          credit_type: input.credit_type,
        };

        setCreditApplications((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
        setCreditApplication({
          type: input.credit_type || 'Pengajuan Kredit BLINK',
          amount: created.loan_amount,
          tenor: created.tenor_months,
          status: 'Menunggu review Admin',
        });
        setSupabaseStatus('connected');
        setSupabaseMessage(null);

        return { ok: true, synced: true, record: created };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Supabase offline';
        console.warn('[Supabase] submitCreditApplication local fallback:', msg);
        setSupabaseStatus('offline');
        setSupabaseMessage(
          'Tersimpan di penyimpanan lokal (jalankan supabase_schema.sql di Supabase untuk simpan ke database).'
        );

        const localRecord: CreditApplicationRecord = {
          id:
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `local-${Date.now()}`,
          user_id: profileId,
          applicant_name: input.applicant_name.trim(),
          occupation: input.occupation,
          monthly_income: input.monthly_income,
          dependents: input.dependents,
          loan_amount: input.loan_amount,
          tenor_months: input.tenor_months,
          purpose: input.purpose.trim(),
          due_day: input.due_day,
          status: 'pending',
          admin_note: null,
          created_at: nowIso,
          updated_at: nowIso,
          credit_type: input.credit_type,
        };

        setCreditApplications((prev) => [localRecord, ...prev]);
        setCreditApplication({
          type: input.credit_type || 'Pengajuan Kredit BLINK',
          amount: localRecord.loan_amount,
          tenor: localRecord.tenor_months,
          status: 'Menunggu review Admin',
        });

        return { ok: true, synced: false, record: localRecord };
      }
    },
    [account, creditAccounts, setAccountRaw, setCreditApplication, setCreditApplications, showToast]
  );

  const reviewCreditApplication = useCallback(
    async (
      id: string,
      decision: Exclude<CreditStatus, 'pending'>,
      adminNote: string
    ): Promise<{ ok: boolean; synced: boolean }> => {
      const target = creditApplications.find((item) => item.id === id);
      if (!target) return { ok: false, synced: false };

      const actor = adminUser?.id || 'admin';
      const rawNote = adminNote.trim();
      const formattedNote =
        decision === 'approved'
          ? rawNote
            ? `Disetujui oleh ${actor}: ${rawNote}`
            : `Disetujui oleh ${actor}`
          : rawNote
          ? `Ditolak oleh ${actor}: ${rawNote}`
          : `Ditolak oleh ${actor}`;

      const nowIso = new Date().toISOString();
      let synced = false;

      try {
        const { data: updatedRow, error } = await supabase
          .from('credit_applications')
          .update({
            status: decision,
            admin_note: formattedNote,
            updated_at: nowIso,
          })
          .eq('id', id)
          .select()
          .maybeSingle();

        if (error) throw error;
        synced = Boolean(updatedRow);

        if (decision === 'approved') {
          const targetUserId = target.user_id;
          if (targetUserId) {
            const { data: simData } = await supabase.rpc('sim_get_account', { p_id: targetUserId });
            const simAcc = extractRpcRow<SimAccountRow>(
              simData as SimAccountRow | SimAccountRow[] | null
            );

            if (simAcc) {
              const newBal = Number(simAcc.balance || 0) + Number(target.loan_amount);
              await supabase.rpc('sim_update_balance', {
                p_id: targetUserId,
                p_balance: newBal,
              });
            }

            await insertTransactionRecord({
              userId: targetUserId,
              type: 'credit_disbursement',
              title: `Pencairan Kredit (${target.applicant_name})`,
              amount: Number(target.loan_amount),
            });
          }
        }

        setSupabaseStatus('connected');
        setSupabaseMessage(null);
      } catch (err) {
        console.warn('[Supabase] reviewCreditApplication local fallback:', err);
        setSupabaseStatus('offline');
      }

      setCreditApplications((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                status: decision,
                admin_note: formattedNote,
                updated_at: nowIso,
              }
            : item
        )
      );

      setCreditApplication((prev) =>
        prev && Number(prev.amount) === Number(target.loan_amount)
          ? {
              ...prev,
              status: decision === 'approved' ? 'Disetujui & Cair' : 'Ditolak Admin',
            }
          : prev
      );

      if (decision === 'approved') {
        const alreadyProvisioned = creditAccounts.some((ca) => ca.application_id === id);
        if (!alreadyProvisioned) {
          const provisioned = await provisionCreditFacilityAdapter({
            application: target,
            dueDay: Number(target.due_day) || 10,
            actorId: actor,
          });
          setCreditAccounts((prev) => [provisioned.account, ...prev]);
          setCreditBills((prev) => [provisioned.bill, ...prev]);
          setAuditLogs((prev) => [provisioned.audit, ...prev].slice(0, 50));
        }

        if (!disbursedIds.includes(id)) {
          const matchesActiveAccount =
            account &&
            ((target.user_id && account.profileId === target.user_id) ||
              account.name.trim().toLowerCase() === target.applicant_name.trim().toLowerCase());

          if (matchesActiveAccount && account) {
            const creditAmount = Number(target.loan_amount);
            const txEntry: Transaction = {
              id: `tx-credit-${Date.now()}`,
              type: 'credit_disbursement',
              title: 'Pencairan Kredit BLINK',
              detail: `${target.purpose} • Tenor ${target.tenor_months} bln`,
              amount: creditAmount,
              timestamp: Date.now(),
            };
            setTransactions((prev) => [txEntry, ...prev].slice(0, 50));
            setAccountRaw({ ...account, balance: account.balance + creditAmount });
            setDisbursedIds((prev) => [...prev, id]);
          }
        }
      }

      return { ok: true, synced };
    },
    [
      account,
      adminUser,
      creditAccounts,
      creditApplications,
      disbursedIds,
      setAccountRaw,
      setAuditLogs,
      setCreditApplication,
      setCreditApplications,
      setCreditAccounts,
      setCreditBills,
      setDisbursedIds,
      setTransactions,
    ]
  );

  const payCreditBill = useCallback(
    async (billId: string): Promise<ActionResult> => {
      const bill = creditBills.find((b) => b.id === billId);
      if (!bill) {
        return { status: 422, ok: false, message: 'Tagihan tidak ditemukan.' };
      }
      const creditAcc = creditAccounts.find((a) => a.id === bill.credit_account_id);
      if (!creditAcc) {
        return { status: 422, ok: false, message: 'Akun fasilitas kredit tidak ditemukan.' };
      }

      if (account && account.balance < bill.amount && creditAcc.account_status === 'ACTIVE' && bill.status === 'OPEN') {
        const msg = 'Saldo tabungan tidak cukup untuk membayar tagihan kredit bulan ini.';
        showToast(msg);
        return { status: 422, ok: false, message: msg };
      }

      const res = await payCreditBillAdapter({
        account: creditAcc,
        bill,
        actorId: account?.profileId || account?.name || creditAcc.borrower_name,
      });

      if (!res.ok || !res.data) {
        showToast(res.message);
        return res;
      }

      setServerDateIso(res.data.todayIso);
      setCreditBills((prev) =>
        prev.map((b) => (b.id === billId ? res.data!.bill : b))
      );
      setAuditLogs((prev) => [res.data!.audit, ...prev].slice(0, 50));

      if (account) {
        addTransaction({
          type: 'bill',
          title: `Tagihan Kredit (${bill.billing_month})`,
          detail: `Tenggat tgl ${creditAcc.due_day} • ${creditAcc.borrower_name}`,
          amount: -bill.amount,
        });
      }

      showToast(res.message);
      return res;
    },
    [account, addTransaction, creditAccounts, creditBills, setAuditLogs, setCreditBills, showToast]
  );

  const toggleCreditMonitoring = useCallback(
    async (creditAccountId: string, isMonitored: boolean, reason?: string): Promise<ActionResult> => {
      const targetAcc = creditAccounts.find((a) => a.id === creditAccountId);
      if (!targetAcc) {
        return { status: 422, ok: false, message: 'Akun kredit tidak ditemukan.' };
      }

      const res = await toggleMonitoringAdapter({
        actorRole: adminUser ? 'admin' : 'nasabah',
        actorId: adminUser?.id || account?.name || 'nasabah',
        account: targetAcc,
        isMonitored,
        reason,
      });

      if (!res.ok || !res.data) {
        showToast(res.message);
        return res;
      }

      setCreditAccounts((prev) =>
        prev.map((a) => (a.id === creditAccountId ? res.data!.account : a))
      );
      setAuditLogs((prev) => [res.data!.audit, ...prev].slice(0, 50));
      showToast(res.message);
      return res;
    },
    [account, adminUser, creditAccounts, setAuditLogs, setCreditAccounts, showToast]
  );

  const blockCreditAccount = useCallback(
    async (creditAccountId: string, reason: string): Promise<ActionResult> => {
      const targetAcc = creditAccounts.find((a) => a.id === creditAccountId);
      if (!targetAcc) {
        return { status: 422, ok: false, message: 'Akun kredit tidak ditemukan.' };
      }

      const res = await blockCreditAccountAdapter({
        actorRole: adminUser ? 'admin' : 'nasabah',
        actorId: adminUser?.id || account?.name || 'nasabah',
        account: targetAcc,
        bills: creditBills,
        reason,
      });

      if (!res.ok || !res.data) {
        showToast(res.message);
        return res;
      }

      setCreditAccounts((prev) =>
        prev.map((a) => (a.id === creditAccountId ? res.data!.account : a))
      );
      setAuditLogs((prev) => [res.data!.audit, ...prev].slice(0, 50));
      showToast(res.message);
      return res;
    },
    [account, adminUser, creditAccounts, creditBills, setAuditLogs, setCreditAccounts, showToast]
  );

  return (
      <BankContext.Provider
      value={{
        account,
        authLoading,
        updateAccount,
        updateProfileAndPassword,
        signInWithIdentifier,
        registerAccount,
        adminUser,
        logoutAdmin,
        balanceVisible,
        setBalanceVisible,
        transactions,
        addTransaction,
        creditApplication,
        setCreditApplication,
        creditApplications,
        creditAccounts,
        creditBills,
        auditLogs,
        serverDateIso,
        serverDateSource,
        loadingCredits,
        supabaseStatus,
        supabaseMessage,
        refreshCreditApplications,
        submitCreditApplication,
        reviewCreditApplication,
        payCreditBill,
        toggleCreditMonitoring,
        blockCreditAccount,
        toast,
        showToast,
        formattedBalance: account ? formatRupiah(account.balance) : 'Rp 0',
        sessionEnded,
        logout,
        resumeSession: () => setSessionEnded(false),
        resetForNewAccount: () => {
          try {
            window.localStorage.removeItem(SIM_ACCOUNT_ID_KEY);
          } catch {
            // ignore
          }
          setAccountRaw(null);
          setTransactions([]);
          setCreditApplication(null);
          setSessionEnded(false);
        },
      }}
    >
      {children}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] animate-pop-in">
          <div className="bg-ink text-white text-sm font-medium px-5 py-3 rounded-full shadow-lift flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-pinky-400 animate-pulse" />
            {toast}
          </div>
        </div>
      )}
    </BankContext.Provider>
  );
}

export function useBank() {
  const ctx = useContext(BankContext);
  if (!ctx) throw new Error('useBank must be used within BankProvider');
  return ctx;
}
