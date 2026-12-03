import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useLocalStorage } from '@/lib/useLocalStorage';
import { formatRupiah } from '@/lib/format';
import {
  supabase,
  ensureCustomerProfile,
  syncProfileBalance,
  syncProfileName,
  insertTransactionRecord,
  type CreditApplicationRecord,
  type CreditStatus,
} from '@/lib/supabase';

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
  pin?: string;
  profileId?: string;
  role?: 'nasabah' | 'admin';
}

export interface AdminUser {
  id: 'analis1' | 'analis2';
  displayName: string;
  role: 'admin';
}

export const ADMIN_CREDENTIALS: Record<string, { password: string; user: AdminUser }> = {
  analis1: {
    password: '123',
    user: { id: 'analis1', displayName: 'Analis Kredit 1', role: 'admin' },
  },
  analis2: {
    password: '123',
    user: { id: 'analis2', displayName: 'Analis Kredit 2', role: 'admin' },
  },
};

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
  credit_type?: string;
}

interface BankState {
  account: Account | null;
  setAccount: (a: Account | null) => void;
  updateAccount: (data: Partial<Account>) => void;
  adminUser: AdminUser | null;
  loginAdmin: (username: string, password: string) => AdminUser | null;
  logoutAdmin: () => void;
  balanceVisible: boolean;
  setBalanceVisible: (v: boolean) => void;
  transactions: Transaction[];
  addTransaction: (t: Omit<Transaction, 'id' | 'timestamp'>) => boolean;
  creditApplication: { type: string; amount: number; tenor: number; status: string } | null;
  setCreditApplication: (v: { type: string; amount: number; tenor: number; status: string } | null) => void;
  creditApplications: CreditApplicationRecord[];
  loadingCredits: boolean;
  supabaseStatus: 'idle' | 'connected' | 'offline';
  supabaseMessage: string | null;
  refreshCreditApplications: () => Promise<void>;
  submitCreditApplication: (
    input: CreditApplicationInput
  ) => Promise<{ ok: boolean; synced: boolean; record: CreditApplicationRecord }>;
  reviewCreditApplication: (
    id: string,
    decision: Exclude<CreditStatus, 'pending'>,
    adminNote: string
  ) => Promise<{ ok: boolean; synced: boolean }>;
  toast: string | null;
  showToast: (msg: string) => void;
  formattedBalance: string;
  sessionEnded: boolean;
  logout: () => void;
  resumeSession: () => void;
  resetForNewAccount: () => void;
}

const BankContext = createContext<BankState | null>(null);

export function BankProvider({ children }: { children: React.ReactNode }) {
  const [account, setAccountRaw] = useLocalStorage<Account | null>('blink-account', null);
  const [adminUser, setAdminUser] = useLocalStorage<AdminUser | null>('blink-admin-session', null);
  const [balanceVisible, setBalanceVisible] = useLocalStorage<boolean>('blink-balance-visible', true);
  const [transactions, setTransactions] = useLocalStorage<Transaction[]>('blink-transactions', []);
  const [creditApplication, setCreditApplication] = useLocalStorage<BankState['creditApplication']>(
    'blink-credit',
    null
  );
  const [creditApplications, setCreditApplications] = useLocalStorage<CreditApplicationRecord[]>(
    'blink-credit-applications',
    []
  );
  const [disbursedIds, setDisbursedIds] = useLocalStorage<string[]>('blink-disbursed-ids', []);
  const [sessionEnded, setSessionEnded] = useLocalStorage<boolean>('blink-session-ended', false);
  const [toast, setToast] = useState<string | null>(null);
  const [loadingCredits, setLoadingCredits] = useState(false);
  const [supabaseStatus, setSupabaseStatus] = useState<'idle' | 'connected' | 'offline'>('idle');
  const [supabaseMessage, setSupabaseMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  }, []);

  const loginAdmin = useCallback(
    (username: string, password: string): AdminUser | null => {
      const normalized = username.trim().toLowerCase();
      const entry = ADMIN_CREDENTIALS[normalized];
      if (!entry || entry.password !== password) {
        return null;
      }
      setAdminUser(entry.user);
      setSessionEnded(false);
      return entry.user;
    },
    [setAdminUser, setSessionEnded]
  );

  const logoutAdmin = useCallback(() => {
    setAdminUser(null);
    setSessionEnded(false);
  }, [setAdminUser, setSessionEnded]);

  // Ensure existing localStorage account gets linked to Supabase profile
  useEffect(() => {
    let cancelled = false;
    if (!account || account.profileId) return;

    ensureCustomerProfile({
      fullName: account.name,
      accountNumber: account.number,
      balance: account.balance,
    }).then((profile) => {
      if (!cancelled && profile) {
        setAccountRaw((prev) => (prev ? { ...prev, profileId: profile.id } : prev));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [account, setAccountRaw]);

  const setAccount = useCallback(
    (next: Account | null) => {
      setAccountRaw(next);
      if (next) {
        ensureCustomerProfile({
          fullName: next.name,
          accountNumber: next.number,
          balance: next.balance,
        }).then((profile) => {
          if (profile) {
            setAccountRaw((prev) =>
              prev && prev.number === next.number ? { ...prev, profileId: profile.id } : prev
            );
          }
        });
      }
    },
    [setAccountRaw]
  );

  const updateAccount = useCallback(
    (data: Partial<Account>) => {
      if (!account) return;
      const updated: Account = { ...account, ...data };
      setAccountRaw(updated);
      if (updated.profileId && data.name) {
        syncProfileName(updated.profileId, data.name);
      }
    },
    [account, setAccountRaw]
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
        insertTransactionRecord({
          userId: account.profileId,
          type: t.type,
          title: t.title,
          amount: t.amount,
        });
        syncProfileBalance(account.profileId, nextBalance);
      }

      return true;
    },
    [account, setAccountRaw, setTransactions, showToast]
  );

  const refreshCreditApplications = useCallback(async () => {
    setLoadingCredits(true);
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
      }));

      setCreditApplications(rows);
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
  }, [setCreditApplications]);

  useEffect(() => {
    refreshCreditApplications();
  }, [refreshCreditApplications]);

  const submitCreditApplication = useCallback(
    async (
      input: CreditApplicationInput
    ): Promise<{ ok: boolean; synced: boolean; record: CreditApplicationRecord }> => {
      let profileId = account?.profileId ?? null;

      if (account && !profileId) {
        const profile = await ensureCustomerProfile({
          fullName: account.name,
          accountNumber: account.number,
          balance: account.balance,
        });
        if (profile) {
          profileId = profile.id;
          setAccountRaw((prev) => (prev ? { ...prev, profileId: profile.id } : prev));
        }
      }

      const nowIso = new Date().toISOString();

      try {
        const { data, error } = await supabase
          .from('credit_applications')
          .insert({
            user_id: profileId,
            applicant_name: input.applicant_name.trim(),
            occupation: input.occupation,
            monthly_income: input.monthly_income,
            dependents: input.dependents,
            loan_amount: input.loan_amount,
            tenor_months: input.tenor_months,
            purpose: input.purpose.trim(),
            status: 'pending',
          })
          .select()
          .single();

        if (error) throw error;

        const created: CreditApplicationRecord = {
          ...(data as CreditApplicationRecord),
          monthly_income: Number(data.monthly_income),
          dependents: Number(data.dependents),
          loan_amount: Number(data.loan_amount),
          tenor_months: Number(data.tenor_months),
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
    [account, setAccountRaw, setCreditApplication, setCreditApplications]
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
            const { data: prof } = await supabase
              .from('profiles')
              .select('id, balance')
              .eq('id', targetUserId)
              .maybeSingle();

            if (prof) {
              const newBal = Number(prof.balance || 0) + Number(target.loan_amount);
              await supabase
                .from('profiles')
                .update({ balance: newBal })
                .eq('id', targetUserId);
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

      if (decision === 'approved' && !disbursedIds.includes(id)) {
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

      return { ok: true, synced };
    },
    [
      account,
      adminUser,
      creditApplications,
      disbursedIds,
      setAccountRaw,
      setCreditApplication,
      setCreditApplications,
      setDisbursedIds,
      setTransactions,
    ]
  );

  return (
    <BankContext.Provider
      value={{
        account,
        setAccount,
        updateAccount,
        adminUser,
        loginAdmin,
        logoutAdmin,
        balanceVisible,
        setBalanceVisible,
        transactions,
        addTransaction,
        creditApplication,
        setCreditApplication,
        creditApplications,
        loadingCredits,
        supabaseStatus,
        supabaseMessage,
        refreshCreditApplications,
        submitCreditApplication,
        reviewCreditApplication,
        toast,
        showToast,
        formattedBalance: account ? formatRupiah(account.balance) : 'Rp 0',
        sessionEnded,
        logout: () => setSessionEnded(true),
        resumeSession: () => setSessionEnded(false),
        resetForNewAccount: () => {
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
