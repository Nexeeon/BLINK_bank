import { useMemo, useState } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Clock3,
  RefreshCw,
  Search,
  Database,
  FileCheck2,
  Users,
  Wallet,
  PiggyBank,
  LogOut,
  Eye,
  EyeOff,
  ShieldAlert,
  History,
  Calendar,
} from 'lucide-react';
import { useBank } from '@/context/BankContext';
import { formatRupiah } from '@/lib/format';
import type { CreditApplicationRecord, CreditStatus } from '@/lib/supabase';
import {
  evaluateCreditAccountStatus,
  formatIsoDateId,
  type CreditAccountEntity,
} from '@/lib/creditBilling';
import Modal from '@/components/Modal';
import Binky from '@/components/Binky';

type ReviewMode = 'approved' | 'rejected' | 'detail';
type AdminSectionTab = 'approvals' | 'monitoring';
type MonitorFilter = 'monitored' | 'unmonitored' | 'eligible' | 'blocked' | 'all';

export default function AdminPage() {
  const {
    adminUser,
    logoutAdmin,
    creditApplications,
    creditAccounts,
    creditBills,
    auditLogs,
    serverDateIso,
    loadingCredits,
    supabaseStatus,
    supabaseMessage,
    refreshCreditApplications,
    reviewCreditApplication,
    toggleCreditMonitoring,
    blockCreditAccount,
    showToast,
  } = useBank();

  const [sectionTab, setSectionTab] = useState<AdminSectionTab>('approvals');

  // Tab 1: Approvals state
  const [filter, setFilter] = useState<'all' | CreditStatus>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<CreditApplicationRecord | null>(null);
  const [reviewMode, setReviewMode] = useState<ReviewMode>('approved');
  const [adminNote, setAdminNote] = useState('');
  const [processing, setProcessing] = useState(false);

  // Tab 2: Monitoring & Block state
  const [monitorFilter, setMonitorFilter] = useState<MonitorFilter>('monitored');
  const [monitorSearch, setMonitorSearch] = useState('');
  const [blockTarget, setBlockTarget] = useState<CreditAccountEntity | null>(null);
  const [blockReason, setBlockReason] = useState('');
  const [blocking, setBlocking] = useState(false);

  const stats = useMemo(() => {
    const total = creditApplications.length;
    const pending = creditApplications.filter((a) => a.status === 'pending').length;
    const approvedList = creditApplications.filter((a) => a.status === 'approved');
    const rejected = creditApplications.filter((a) => a.status === 'rejected').length;
    const disbursedTotal = approvedList.reduce((sum, a) => sum + Number(a.loan_amount || 0), 0);
    return {
      total,
      pending,
      approved: approvedList.length,
      rejected,
      disbursedTotal,
    };
  }, [creditApplications]);

  const enrichedMonitoring = useMemo(() => {
    return creditAccounts.map((acc) => ({
      account: acc,
      summary: evaluateCreditAccountStatus(acc, creditBills, serverDateIso),
    }));
  }, [creditAccounts, creditBills, serverDateIso]);

  const eligibleBlockCount = useMemo(
    () => enrichedMonitoring.filter((m) => m.summary.eligibility === 'ELIGIBLE_FOR_BLOCK').length,
    [enrichedMonitoring]
  );

  const filtered = useMemo(() => {
    return creditApplications.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        item.applicant_name.toLowerCase().includes(q) ||
        item.occupation.toLowerCase().includes(q) ||
        item.purpose.toLowerCase().includes(q)
      );
    });
  }, [creditApplications, filter, search]);

  const filteredMonitoring = useMemo(() => {
    return enrichedMonitoring.filter(({ account, summary }) => {
      if (monitorFilter === 'monitored' && !account.is_monitored) return false;
      if (monitorFilter === 'unmonitored' && account.is_monitored) return false;
      if (monitorFilter === 'eligible' && summary.eligibility !== 'ELIGIBLE_FOR_BLOCK') return false;
      if (monitorFilter === 'blocked' && account.account_status !== 'BLOCKED') return false;

      if (!monitorSearch.trim()) return true;
      const q = monitorSearch.toLowerCase();
      return (
        account.borrower_name.toLowerCase().includes(q) ||
        (account.block_reason || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedMonitoring, monitorFilter, monitorSearch]);

  const openActionModal = (app: CreditApplicationRecord, mode: ReviewMode) => {
    setSelected(app);
    setReviewMode(mode);
    setAdminNote(mode === 'detail' ? app.admin_note || '' : '');
  };

  const handleDecision = async (decision: Exclude<CreditStatus, 'pending'>) => {
    if (!selected || processing) return;
    if (decision === 'rejected' && !adminNote.trim()) {
      showToast('Mohon isi alasan penolakan pada kolom catatan admin.');
      return;
    }

    setProcessing(true);
    const res = await reviewCreditApplication(selected.id, decision, adminNote);
    setProcessing(false);

    if (res.ok) {
      showToast(
        decision === 'approved'
          ? `Pengajuan ${selected.applicant_name} di-ACC oleh ${adminUser?.id || 'admin'} & dana dicairkan!`
          : `Pengajuan ${selected.applicant_name} ditolak oleh ${adminUser?.id || 'admin'}.`
      );
      setSelected(null);
      setAdminNote('');
    }
  };

  const handleConfirmBlock = async () => {
    if (!blockTarget || blocking) return;
    if (!blockReason.trim()) {
      showToast('Alasan pemblokiran wajib diisi.');
      return;
    }
    setBlocking(true);
    const res = await blockCreditAccount(blockTarget.id, blockReason);
    setBlocking(false);
    if (res.ok) {
      setBlockTarget(null);
      setBlockReason('');
    }
  };

  const estimateMonthly = (amount: number, tenor: number) => {
    const rate = 0.09;
    return Math.round((amount * rate * (tenor / 12)) / tenor + amount / tenor);
  };

  const renderBadge = (status: CreditStatus) => {
    if (status === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
          <CheckCircle2 className="w-3 h-3" />
          Disetujui
        </span>
      );
    }
    if (status === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-pinky-100 text-pinky-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
          <XCircle className="w-3 h-3" />
          Ditolak
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
        <Clock3 className="w-3 h-3" />
        Pending
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-cream">
      {/* Minimalist Isolated Admin Header */}
      <header className="fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[min(95vw,980px)] glass shadow-lift rounded-full px-4 py-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-full bg-gradient-to-br from-primary-500 to-pinky-400 flex items-center justify-center shadow-soft">
              <PiggyBank className="w-5 h-5 text-white" />
            </span>
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-base sm:text-lg tracking-tight text-ink">
                BLINK<span className="text-primary-500">.</span>
              </span>
              <span className="rounded-full bg-primary-100 text-primary-700 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide">
                Admin
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-white/90 border border-primary-100 px-3 py-1.5 text-xs font-bold text-inkSoft">
              <ShieldCheck className="w-3.5 h-3.5 text-primary-600" />
              Login sebagai: <strong className="text-primary-700">{adminUser?.id || 'admin'}</strong>
            </span>
            <span className="sm:hidden inline-flex items-center gap-1 rounded-full bg-white/90 border border-primary-100 px-2.5 py-1 text-[11px] font-bold text-primary-700">
              {adminUser?.id || 'admin'}
            </span>
            <button
              type="button"
              onClick={() => {
                logoutAdmin();
                showToast('Anda telah keluar dari sesi Admin.');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-pinky-50 border border-pinky-200 px-3.5 py-1.5 text-xs font-bold text-pinky-600 hover:bg-pinky-100 transition-colors shadow-soft"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar
            </button>
          </div>
        </div>
      </header>

      {/* Isolated Admin Workspace */}
      <main className="max-w-6xl mx-auto px-5 pt-24 pb-16 animate-pop-in">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <span className="section-badge">
              <ShieldCheck className="w-3.5 h-3.5" />
              Workspace Kredit Admin
            </span>
            <h1 className="mt-3 text-3xl md:text-4xl font-extrabold tracking-tight">
              Persetujuan & <span className="text-primary-600">Pemantauan Kredit</span>
            </h1>
            <p className="mt-2 text-sm text-inkSoft max-w-xl">
              Tinjau pengajuan baru, pantau tenggat pembayaran debitur, dan lakukan pemblokiran manual
              bila tunggakan melewati 3 bulan.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white border border-primary-100 px-3 py-1.5 text-xs font-bold text-inkSoft">
              <Calendar className="w-3.5 h-3.5 text-primary-600" />
              WIB: <strong className="text-ink">{formatIsoDateId(serverDateIso)}</strong>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold border ${
                supabaseStatus === 'connected'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-primary-50 border-primary-200 text-primary-700'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              {supabaseStatus === 'connected' ? 'Supabase Connected' : 'Mode Lokal'}
            </span>
            <button
              type="button"
              onClick={() => refreshCreditApplications()}
              disabled={loadingCredits}
              className="inline-flex items-center gap-1.5 rounded-full bg-white border border-primary-200 px-4 py-1.5 text-xs font-bold text-primary-700 hover:bg-primary-50 shadow-soft transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingCredits ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {supabaseMessage && (
          <div className="mt-4 rounded-2xl bg-primary-50 border border-primary-200 px-4 py-3 text-xs text-primary-800">
            <strong>Info Sinkronisasi:</strong> {supabaseMessage}
          </div>
        )}

        {/* KPI Summary Cards */}
        <div className="mt-8 grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="card-bento p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-inkSoft uppercase tracking-wide">
                Total Pengajuan
              </span>
              <FileCheck2 className="w-4 h-4 text-primary-600" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-ink tabular-nums">{stats.total}</p>
            <p className="text-[11px] text-inkSoft mt-0.5">Seluruh berkas masuk</p>
          </div>

          <div className="card-bento p-5 bg-gradient-to-br from-amber-50/60 to-white">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-inkSoft uppercase tracking-wide">
                Menunggu ACC
              </span>
              <Clock3 className="w-4 h-4 text-amber-600" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-amber-700 tabular-nums">{stats.pending}</p>
            <p className="text-[11px] text-inkSoft mt-0.5">Perlu keputusan analis</p>
          </div>

          <div className="card-bento p-5 bg-gradient-to-br from-emerald-50/60 to-white">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-inkSoft uppercase tracking-wide">
                Disetujui
              </span>
              <Wallet className="w-4 h-4 text-emerald-600" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-emerald-700 tabular-nums">
              {stats.approved}
            </p>
            <p className="text-[11px] text-emerald-700 font-semibold mt-0.5 truncate">
              Cair: {formatRupiah(stats.disbursedTotal)}
            </p>
          </div>

          <div className="card-bento p-5 bg-gradient-to-br from-pinky-50/60 to-white">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-inkSoft uppercase tracking-wide">
                Siap Diblokir (&gt;3 Bln)
              </span>
              <ShieldAlert className="w-4 h-4 text-pinky-600" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-pinky-700 tabular-nums">
              {eligibleBlockCount}
            </p>
            <p className="text-[11px] text-inkSoft mt-0.5">
              Ditolak pengajuan: {stats.rejected}
            </p>
          </div>
        </div>

        {/* Workspace Section Tabs */}
        <div className="mt-8 flex justify-center sm:justify-start">
          <div className="inline-flex glass rounded-full p-1.5 gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => setSectionTab('approvals')}
              className={`inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs sm:text-sm font-bold transition-all ${
                sectionTab === 'approvals'
                  ? 'bg-gradient-to-r from-primary-600 to-pinky-400 text-white shadow-soft'
                  : 'text-inkSoft hover:text-primary-600'
              }`}
            >
              <FileCheck2 className="w-4 h-4" />
              Persetujuan Kredit
              {stats.pending > 0 && (
                <span className="rounded-full bg-white/25 px-2 py-0.5 text-[10px] font-extrabold">
                  {stats.pending}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSectionTab('monitoring')}
              className={`inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs sm:text-sm font-bold transition-all ${
                sectionTab === 'monitoring'
                  ? 'bg-gradient-to-r from-primary-600 to-pinky-400 text-white shadow-soft'
                  : 'text-inkSoft hover:text-primary-600'
              }`}
            >
              <ShieldAlert className="w-4 h-4" />
              Pemantauan Tagihan &amp; Blokir
              {eligibleBlockCount > 0 && (
                <span className="rounded-full bg-pinky-500 text-white px-2 py-0.5 text-[10px] font-extrabold">
                  {eligibleBlockCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* ================= SECTION 1: APPROVALS ================= */}
        {sectionTab === 'approvals' && (
          <>
            <div className="mt-5 card-bento p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { key: 'all', label: 'Semua' },
                    { key: 'pending', label: 'Menunggu ACC' },
                    { key: 'approved', label: 'Disetujui' },
                    { key: 'rejected', label: 'Ditolak' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setFilter(f.key)}
                    className={`rounded-full px-4 py-1.5 text-xs font-bold transition-all ${
                      filter === f.key
                        ? 'bg-gradient-to-r from-primary-600 to-pinky-400 text-white shadow-soft'
                        : 'bg-primary-50 text-inkSoft hover:text-primary-700'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="relative md:w-72">
                <Search className="w-4 h-4 text-inkSoft absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  className="input-field !pl-10 !py-2 text-xs"
                  placeholder="Cari nama nasabah, pekerjaan, tujuan..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>

            <div className="mt-5">
              {filtered.length === 0 ? (
                <div className="card-bento p-10 text-center">
                  <div className="flex justify-center">
                    <Binky size={110} mood="chill" />
                  </div>
                  <h3 className="mt-3 text-base font-extrabold text-ink">
                    Belum Ada Pengajuan Kredit
                  </h3>
                  <p className="mt-1 text-xs text-inkSoft max-w-md mx-auto">
                    Pengajuan kredit yang dikirim oleh nasabah akan otomatis muncul di sini untuk
                    diproses oleh analis.
                  </p>
                </div>
              ) : (
                <>
                  <div className="hidden lg:block card-bento overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-primary-100 bg-primary-50/70 text-[11px] font-bold text-inkSoft uppercase tracking-wider">
                            <th className="px-5 py-3.5">Debitur &amp; Pekerjaan</th>
                            <th className="px-4 py-3.5">Gaji / Bln &amp; Tanggungan</th>
                            <th className="px-4 py-3.5">Nominal, Tenor &amp; Tenggat</th>
                            <th className="px-4 py-3.5">Tujuan</th>
                            <th className="px-4 py-3.5">Status</th>
                            <th className="px-5 py-3.5 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-primary-100/70">
                          {filtered.map((app) => {
                            const est = estimateMonthly(app.loan_amount, app.tenor_months);
                            const dti =
                              app.monthly_income > 0
                                ? Math.round((est / app.monthly_income) * 100)
                                : 0;
                            return (
                              <tr key={app.id} className="hover:bg-primary-50/30 transition-colors">
                                <td className="px-5 py-4 align-top">
                                  <p className="font-extrabold text-ink">{app.applicant_name}</p>
                                  <p className="text-xs text-inkSoft mt-0.5">{app.occupation}</p>
                                  <p className="text-[10px] text-inkSoft/80 mt-1">
                                    {new Date(app.created_at).toLocaleString('id-ID', {
                                      day: 'numeric',
                                      month: 'short',
                                      year: 'numeric',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </p>
                                </td>
                                <td className="px-4 py-4 align-top">
                                  <p className="font-bold text-ink tabular-nums">
                                    {formatRupiah(app.monthly_income)}
                                  </p>
                                  <p className="text-xs text-inkSoft mt-0.5 flex items-center gap-1">
                                    <Users className="w-3 h-3" />
                                    {app.dependents} tanggungan
                                  </p>
                                </td>
                                <td className="px-4 py-4 align-top">
                                  <p className="font-extrabold text-primary-700 tabular-nums">
                                    {formatRupiah(app.loan_amount)}
                                  </p>
                                  <p className="text-xs text-inkSoft mt-0.5">
                                    {app.tenor_months} bln • Tenggat Tgl {app.due_day || 10}
                                  </p>
                                  <span
                                    className={`inline-block mt-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      dti <= 35
                                        ? 'bg-emerald-100 text-emerald-700'
                                        : 'bg-amber-100 text-amber-700'
                                    }`}
                                  >
                                    Rasio ~{dti}% gaji
                                  </span>
                                </td>
                                <td className="px-4 py-4 align-top max-w-[220px]">
                                  <p className="text-xs text-ink leading-relaxed">{app.purpose}</p>
                                  {app.admin_note && (
                                    <p className="text-[11px] text-primary-700 mt-1 font-medium">
                                      {app.admin_note}
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-4 align-top">{renderBadge(app.status)}</td>
                                <td className="px-5 py-4 align-top text-right">
                                  {app.status === 'pending' ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => openActionModal(app, 'approved')}
                                        className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-primary-600 to-pinky-400 text-white px-3.5 py-1.5 text-xs font-bold shadow-soft hover:scale-[1.03] transition-transform"
                                      >
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        ACC
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => openActionModal(app, 'rejected')}
                                        className="inline-flex items-center gap-1 rounded-full border border-pinky-300 bg-pinky-50 text-pinky-700 px-3.5 py-1.5 text-xs font-bold hover:bg-pinky-100 transition-colors"
                                      >
                                        <XCircle className="w-3.5 h-3.5" />
                                        Tolak
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => openActionModal(app, 'detail')}
                                      className="btn-outline !px-4 !py-1.5 !text-xs"
                                    >
                                      Detail
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="lg:hidden space-y-3">
                    {filtered.map((app) => {
                      const est = estimateMonthly(app.loan_amount, app.tenor_months);
                      return (
                        <div key={app.id} className="card-bento p-5 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h4 className="font-extrabold text-base text-ink">
                                {app.applicant_name}
                              </h4>
                              <p className="text-xs text-inkSoft">{app.occupation}</p>
                            </div>
                            {renderBadge(app.status)}
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="rounded-xl bg-primary-50/70 px-3 py-2">
                              <p className="text-[10px] font-bold text-inkSoft uppercase">
                                Gaji / Bulan
                              </p>
                              <p className="font-extrabold text-ink mt-0.5 tabular-nums">
                                {formatRupiah(app.monthly_income)}
                              </p>
                            </div>
                            <div className="rounded-xl bg-primary-50/70 px-3 py-2">
                              <p className="text-[10px] font-bold text-inkSoft uppercase">
                                Tanggungan &amp; Tenggat
                              </p>
                              <p className="font-extrabold text-ink mt-0.5">
                                {app.dependents} org • Tgl {app.due_day || 10}
                              </p>
                            </div>
                            <div className="rounded-xl bg-pinky-50/70 px-3 py-2">
                              <p className="text-[10px] font-bold text-inkSoft uppercase">
                                Nominal Kredit
                              </p>
                              <p className="font-extrabold text-primary-700 mt-0.5 tabular-nums">
                                {formatRupiah(app.loan_amount)}
                              </p>
                            </div>
                            <div className="rounded-xl bg-pinky-50/70 px-3 py-2">
                              <p className="text-[10px] font-bold text-inkSoft uppercase">
                                Tenor &amp; Est.
                              </p>
                              <p className="font-extrabold text-ink mt-0.5 tabular-nums">
                                {app.tenor_months} bln ({formatRupiah(est)}/bln)
                              </p>
                            </div>
                          </div>

                          <p className="text-xs text-inkSoft">
                            <strong className="text-ink">Tujuan:</strong> {app.purpose}
                          </p>

                          {app.admin_note && (
                            <div className="rounded-xl bg-primary-50 border border-primary-100 px-3 py-2 text-xs text-primary-700">
                              {app.admin_note}
                            </div>
                          )}

                          {app.status === 'pending' ? (
                            <div className="flex gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => openActionModal(app, 'rejected')}
                                className="btn-outline flex-1 !py-2 !text-xs"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Tolak
                              </button>
                              <button
                                type="button"
                                onClick={() => openActionModal(app, 'approved')}
                                className="btn-primary flex-1 !py-2 !text-xs"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                ACC
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openActionModal(app, 'detail')}
                              className="btn-outline w-full !py-2 !text-xs"
                            >
                              Lihat Detail
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {/* ================= SECTION 2: BILLING MONITORING & MANUAL BLOCK ================= */}
        {sectionTab === 'monitoring' && (
          <div className="mt-5 space-y-5 animate-pop-in">
            <div className="card-bento p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { key: 'monitored', label: 'Dipantau' },
                    { key: 'unmonitored', label: 'Tidak dipantau' },
                    { key: 'eligible', label: `Siap diblokir (> 3 bln)` },
                    { key: 'blocked', label: 'Terblokir' },
                    { key: 'all', label: 'Semua' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setMonitorFilter(f.key)}
                    className={`rounded-full px-4 py-1.5 text-xs font-bold transition-all ${
                      monitorFilter === f.key
                        ? 'bg-gradient-to-r from-primary-600 to-pinky-400 text-white shadow-soft'
                        : 'bg-primary-50 text-inkSoft hover:text-primary-700'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="relative md:w-72">
                <Search className="w-4 h-4 text-inkSoft absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  className="input-field !pl-10 !py-2 text-xs"
                  placeholder="Cari nama debitur..."
                  value={monitorSearch}
                  onChange={(e) => setMonitorSearch(e.target.value)}
                />
              </div>
            </div>

            {filteredMonitoring.length === 0 ? (
              <div className="card-bento p-10 text-center">
                <div className="flex justify-center">
                  <Binky size={110} mood="chill" />
                </div>
                <h3 className="mt-3 text-base font-extrabold text-ink">
                  Tidak Ada Fasilitas Kredit di Filter Ini
                </h3>
                <p className="mt-1 text-xs text-inkSoft max-w-md mx-auto">
                  Fasilitas kredit akan muncul di sini setelah pengajuan di-ACC, atau ubah filter di
                  atas untuk melihat daftar akun lainnya.
                </p>
              </div>
            ) : (
              <div className="card-bento overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[880px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-primary-100 bg-primary-50/70 text-[11px] font-bold text-inkSoft uppercase tracking-wider">
                        <th className="px-5 py-3.5">Nasabah / Debitur</th>
                        <th className="px-4 py-3.5">Tenggat &amp; Siklus</th>
                        <th className="px-4 py-3.5">Status Bayar &amp; Tunggakan</th>
                        <th className="px-4 py-3.5">Pemantauan</th>
                        <th className="px-5 py-3.5 text-right">Kontrol Blokir</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-primary-100/70">
                      {filteredMonitoring.map(({ account, summary }) => {
                        const activeBill = summary.oldestUnpaidBill ?? summary.currentMonthBill;
                        return (
                          <tr key={account.id} className="hover:bg-primary-50/30 transition-colors">
                            <td className="px-5 py-4 align-top">
                              <p className="font-extrabold text-ink">{account.borrower_name}</p>
                              <p className="text-xs text-inkSoft mt-0.5">
                                Plafon {formatRupiah(account.loan_amount)} •{' '}
                                {formatRupiah(account.monthly_installment)}/bln
                              </p>
                            </td>

                            <td className="px-4 py-4 align-top">
                              <p className="font-bold text-ink">Tgl {account.due_day} / bulan</p>
                              <p className="text-xs text-inkSoft mt-0.5">
                                {activeBill
                                  ? `Tenggat: ${formatIsoDateId(activeBill.due_date)}`
                                  : 'Belum ada tagihan'}
                              </p>
                            </td>

                            <td className="px-4 py-4 align-top">
                              {account.account_status === 'BLOCKED' ? (
                                <div>
                                  <span className="inline-flex items-center gap-1 rounded-full bg-pinky-100 text-pinky-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
                                    <ShieldAlert className="w-3 h-3" />
                                    Diblokir
                                  </span>
                                  <p className="text-[11px] text-pinky-700 mt-1">
                                    {account.block_reason} ({account.blocked_by})
                                  </p>
                                </div>
                              ) : summary.eligibility === 'ELIGIBLE_FOR_BLOCK' ? (
                                <div>
                                  <span className="inline-flex items-center gap-1 rounded-full bg-pinky-100 text-pinky-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
                                    <ShieldAlert className="w-3 h-3" />
                                    Siap diblokir (&gt; 3 bln)
                                  </span>
                                  <p className="text-xs text-pinky-700 font-semibold mt-1">
                                    Terlambat {summary.overdueDays} hari (Batas:{' '}
                                    {summary.blockThresholdDate
                                      ? formatIsoDateId(summary.blockThresholdDate)
                                      : '-'}
                                    )
                                  </p>
                                </div>
                              ) : summary.overdueDays > 0 ? (
                                <div>
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
                                    <Clock3 className="w-3 h-3" />
                                    Terlambat {summary.overdueDays} hari
                                  </span>
                                  {summary.blockThresholdDate && (
                                    <p className="text-[11px] text-inkSoft mt-1">
                                      Batas 3 bln: {formatIsoDateId(summary.blockThresholdDate)}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
                                  <CheckCircle2 className="w-3 h-3" />
                                  {activeBill?.status === 'PAID' ? 'Lunas' : 'Lancar (OPEN)'}
                                </span>
                              )}
                            </td>

                            <td className="px-4 py-4 align-top">
                              <button
                                type="button"
                                onClick={() =>
                                  toggleCreditMonitoring(account.id, !account.is_monitored)
                                }
                                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold border transition-colors ${
                                  account.is_monitored
                                    ? 'bg-primary-50 border-primary-200 text-primary-700 hover:bg-primary-100'
                                    : 'bg-white border-primary-100 text-inkSoft hover:bg-primary-50'
                                }`}
                              >
                                {account.is_monitored ? (
                                  <>
                                    <Eye className="w-3.5 h-3.5" />
                                    Dipantau
                                  </>
                                ) : (
                                  <>
                                    <EyeOff className="w-3.5 h-3.5" />
                                    Tidak Dipantau
                                  </>
                                )}
                              </button>
                            </td>

                            <td className="px-5 py-4 align-top text-right">
                              {account.account_status === 'BLOCKED' ? (
                                <span className="text-xs font-bold text-pinky-600">
                                  Terkunci oleh {account.blocked_by || 'admin'}
                                </span>
                              ) : summary.eligibility === 'ELIGIBLE_FOR_BLOCK' ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBlockTarget(account);
                                    setBlockReason('');
                                  }}
                                  className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-pinky-500 to-pinky-600 text-white px-4 py-1.5 text-xs font-bold shadow-soft hover:scale-[1.03] transition-transform"
                                >
                                  <ShieldAlert className="w-3.5 h-3.5" />
                                  Blokir Akun
                                </button>
                              ) : (
                                <span className="text-[11px] text-inkSoft">
                                  Belum memenuhi ambang 3 bln
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Audit Log Section */}
            <div className="card-bento p-5">
              <h3 className="text-sm font-extrabold text-ink flex items-center gap-2">
                <History className="w-4 h-4 text-primary-600" />
                Audit Log Kontrol Admin &amp; Tagihan
              </h3>
              {auditLogs.length === 0 ? (
                <p className="mt-2 text-xs text-inkSoft">
                  Belum ada aktivitas audit tercatat.
                </p>
              ) : (
                <div className="mt-3 space-y-2 max-h-60 overflow-y-auto pr-1">
                  {auditLogs.slice(0, 15).map((log) => (
                    <div
                      key={log.id}
                      className="rounded-xl bg-primary-50/50 border border-primary-100 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                    >
                      <div>
                        <span className="inline-block rounded-full bg-white border border-primary-200 px-2 py-0.5 text-[10px] font-extrabold text-primary-700 mr-2">
                          {log.action}
                        </span>
                        <span className="font-bold text-ink">{log.actor_id}</span>
                        <span className="text-inkSoft"> — {log.reason}</span>
                      </div>
                      <span className="text-[10px] text-inkSoft shrink-0">
                        {new Date(log.created_at).toLocaleString('id-ID')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Review / Approval / Rejection Modal */}
        <Modal
          open={selected !== null}
          onClose={() => !processing && setSelected(null)}
          title={
            reviewMode === 'approved'
              ? 'Konfirmasi ACC Pengajuan Kredit'
              : reviewMode === 'rejected'
              ? 'Tolak Pengajuan Kredit'
              : 'Detail Keputusan Kredit'
          }
          maxWidth="max-w-lg"
        >
          {selected && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-gradient-to-br from-primary-50 to-pinky-50 border border-primary-100 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="font-extrabold text-base text-ink">{selected.applicant_name}</h4>
                    <p className="text-xs text-inkSoft">{selected.occupation}</p>
                  </div>
                  {renderBadge(selected.status)}
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-2 text-xs">
                  <div className="rounded-xl bg-white/90 px-3 py-2 border border-white">
                    <p className="text-[10px] font-bold text-inkSoft uppercase">Gaji Per Bulan</p>
                    <p className="font-extrabold text-ink mt-0.5 tabular-nums">
                      {formatRupiah(selected.monthly_income)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/90 px-3 py-2 border border-white">
                    <p className="text-[10px] font-bold text-inkSoft uppercase">
                      Tanggungan &amp; Tenggat
                    </p>
                    <p className="font-extrabold text-ink mt-0.5">
                      {selected.dependents} org • Tgl {selected.due_day || 10}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/90 px-3 py-2 border border-white">
                    <p className="text-[10px] font-bold text-inkSoft uppercase">Nominal Kredit</p>
                    <p className="font-extrabold text-primary-700 mt-0.5 tabular-nums">
                      {formatRupiah(selected.loan_amount)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/90 px-3 py-2 border border-white">
                    <p className="text-[10px] font-bold text-inkSoft uppercase">
                      Tenor &amp; Est. Cicilan
                    </p>
                    <p className="font-extrabold text-ink mt-0.5 tabular-nums">
                      {selected.tenor_months} bln (
                      {formatRupiah(estimateMonthly(selected.loan_amount, selected.tenor_months))}
                      /bln)
                    </p>
                  </div>
                </div>

                <div className="rounded-xl bg-white/90 px-3 py-2 border border-white text-xs">
                  <p className="text-[10px] font-bold text-inkSoft uppercase">Tujuan Pengajuan</p>
                  <p className="text-ink font-medium mt-0.5">{selected.purpose}</p>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-inkSoft uppercase tracking-wide">
                  {reviewMode === 'rejected'
                    ? 'Alasan Penolakan (Wajib diisi)'
                    : 'Catatan Analis (Opsional)'}
                </label>
                <textarea
                  className="input-field mt-1.5 min-h-20 resize-none"
                  placeholder={
                    reviewMode === 'rejected'
                      ? 'cth. Rasio cicilan melebihi batas kelayakan gaji bulanan.'
                      : 'cth. Penghasilan memenuhi kriteria kelayakan.'
                  }
                  value={adminNote}
                  disabled={selected.status !== 'pending' || processing}
                  onChange={(e) => setAdminNote(e.target.value)}
                />
                {selected.status === 'pending' && (
                  <p className="mt-1 text-[11px] text-inkSoft">
                    Diproses sebagai <strong>{adminUser?.id || 'admin'}</strong> dan otomatis dicatat
                    di riwayat persetujuan.
                  </p>
                )}
              </div>

              {selected.status === 'pending' ? (
                <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => setSelected(null)}
                    className="btn-outline sm:w-auto w-full !py-2.5 !text-sm disabled:opacity-50"
                  >
                    Batal
                  </button>
                  {reviewMode === 'rejected' ? (
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => handleDecision('rejected')}
                      className="flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-pinky-500 to-pinky-600 text-white font-semibold px-6 py-2.5 text-sm shadow-lift transition-all hover:scale-[1.02] active:scale-95 disabled:opacity-50"
                    >
                      <XCircle className="w-4 h-4" />
                      {processing ? 'Memproses...' : 'Konfirmasi Tolak'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => handleDecision('approved')}
                      className="btn-primary flex-1 !py-2.5 !text-sm disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {processing ? 'Memproses...' : 'ACC & Cairkan Dana'}
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="btn-primary w-full !py-2.5 !text-sm"
                >
                  Tutup
                </button>
              )}
            </div>
          )}
        </Modal>

        {/* Manual Block Confirmation Modal */}
        <Modal
          open={blockTarget !== null}
          onClose={() => !blocking && setBlockTarget(null)}
          title="Konfirmasi Blokir Akun Debitur"
          maxWidth="max-w-md"
        >
          {blockTarget && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-pinky-50 border border-pinky-200 p-4 text-xs text-pinky-800 space-y-1">
                <p className="font-extrabold text-sm text-pinky-900">{blockTarget.borrower_name}</p>
                <p>
                  Tindakan ini akan memblokir fasilitas kredit debitur karena tunggakan telah
                  melewati batas <strong>3 bulan kalender</strong>. Riwayat transaksi &amp; tagihan
                  tidak akan dihapus.
                </p>
              </div>

              <div>
                <label className="text-xs font-bold text-inkSoft uppercase tracking-wide">
                  Alasan Pemblokiran (Wajib)
                </label>
                <textarea
                  className="input-field mt-1.5 min-h-20 resize-none"
                  placeholder="cth. Tunggakan melewati 3 bulan kalender tanpa pelunasan."
                  value={blockReason}
                  disabled={blocking}
                  onChange={(e) => setBlockReason(e.target.value)}
                />
                <p className="mt-1 text-[11px] text-inkSoft">
                  Dicatat atas nama <strong>{adminUser?.id || 'admin'}</strong> pada waktu server
                  saat ini.
                </p>
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-2.5">
                <button
                  type="button"
                  disabled={blocking}
                  onClick={() => setBlockTarget(null)}
                  className="btn-outline sm:w-auto w-full !py-2.5 !text-sm"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={blocking || !blockReason.trim()}
                  onClick={handleConfirmBlock}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-pinky-500 to-pinky-600 text-white font-semibold px-6 py-2.5 text-sm shadow-lift transition-all hover:scale-[1.02] active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <ShieldAlert className="w-4 h-4" />
                  {blocking ? 'Memblokir...' : 'Konfirmasi Blokir Akun'}
                </button>
              </div>
            </div>
          )}
        </Modal>
      </main>
    </div>
  );
}
