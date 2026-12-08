import { useEffect, useState } from 'react';
import {
  CreditCard,
  Store,
  CheckCircle2,
  FileCheck2,
  ArrowRight,
  Info,
  Percent,
  ClipboardList,
  Clock3,
  XCircle,
  RefreshCw,
  Database,
  Calendar,
  Lock,
  AlertTriangle,
  ShieldAlert,
} from 'lucide-react';
import Modal from '@/components/Modal';
import Binky from '@/components/Binky';
import { useBank } from '@/context/BankContext';
import { formatRupiah, parseRupiah } from '@/lib/format';
import {
  ALLOWED_DUE_DAYS,
  computeFirstBillingCycle,
  evaluateBillPaymentWindow,
  evaluateCreditAccountStatus,
  formatIsoDateId,
  type AllowedDueDay,
} from '@/lib/creditBilling';

type CreditKind = 'konsumtif' | 'umkm';

interface CreditDetailConfig {
  kind: CreditKind;
  name: string;
  badgeLabel: string;
  icon: typeof CreditCard;
  accent: string;
  badgeClass: string;
  plafon: string;
  tenor: string;
  description: string;
  rates: { tenor: string; rate: string }[];
  adminFee: string;
  provisionFee: string;
  flatNote: string;
  requirements: string[];
}

const CREDIT_DETAILS: Record<CreditKind, CreditDetailConfig> = {
  konsumtif: {
    kind: 'konsumtif',
    name: 'Kredit Konsumtif',
    badgeLabel: 'Personal',
    icon: CreditCard,
    accent: 'from-primary-500 to-primary-400',
    badgeClass: 'bg-primary-100 text-primary-700',
    plafon: 'Rp 5 Jt – Rp 500 Jt',
    tenor: '6 – 60 bulan',
    description:
      'Fasilitas kredit ini ditujukan untuk memenuhi berbagai kebutuhan personal kamu—seperti renovasi rumah, pembelian gadget baru, biaya pendidikan, maupun liburan impian—dengan proses pencairan yang cepat dan cicilan tetap setiap bulan hingga lunas.',
    rates: [
      { tenor: 'Tenor 6 – 24 bulan', rate: '9% p.a. flat' },
      { tenor: 'Tenor 36 – 48 bulan', rate: '10,5% p.a. flat' },
      { tenor: 'Tenor 60 bulan', rate: '12% p.a. flat' },
    ],
    adminFee: 'Rp 250.000 (sekali di awal)',
    provisionFee: '1% dari plafon',
    flatNote:
      'Cara kerja bunga flat: porsi cicilan pokok dan bunga dihitung tetap dari nilai plafon awal setiap bulannya, sehingga nominal angsuranmu selalu sama dan mudah direncanakan sampai lunas.',
    requirements: [
      'WNI berusia 21 – 55 tahun',
      'Memiliki penghasilan tetap minimal Rp 3.000.000/bulan',
      'Melampirkan e-KTP yang masih berlaku',
      'Melampirkan NPWP (wajib untuk plafon > Rp 50 Juta)',
      'Melampirkan slip gaji atau mutasi rekening 3 bulan terakhir',
    ],
  },
  umkm: {
    kind: 'umkm',
    name: 'Kredit Produktif UMKM',
    badgeLabel: 'UMKM',
    icon: Store,
    accent: 'from-pinky-500 to-pinky-400',
    badgeClass: 'bg-pinky-100 text-pinky-700',
    plafon: 'Rp 10 Jt – Rp 2 M',
    tenor: '6 – 60 bulan',
    description:
      'Fasilitas kredit ini dikhususkan bagi pelaku usaha dan UMKM sebagai tambahan modal kerja, pembelian stok barang dagangan, pengadaan alat produksi, maupun ekspansi cabang usaha dengan suku bunga yang lebih ringan.',
    rates: [
      { tenor: 'Tenor 6 – 24 bulan', rate: '7,5% p.a. flat' },
      { tenor: 'Tenor 36 – 48 bulan', rate: '8,5% p.a. flat' },
      { tenor: 'Tenor 60 bulan', rate: '9,5% p.a. flat' },
    ],
    adminFee: 'Gratis',
    provisionFee: '0,5% dari plafon',
    flatNote:
      'Cara kerja bunga flat: porsi cicilan pokok dan bunga dihitung tetap dari plafon awal setiap bulan, sehingga arus kas usaha lebih terjaga karena angsuran tidak berubah hingga masa kredit berakhir.',
    requirements: [
      'WNI berusia minimal 21 tahun',
      'Usaha telah berjalan aktif minimal 1 tahun',
      'Melampirkan e-KTP pemilik usaha yang masih berlaku',
      'Melampirkan NIB atau SKU (Surat Keterangan Usaha)',
      'Melampirkan NPWP pribadi/usaha',
      'Melampirkan catatan arus kas atau rekening koran usaha 6 bulan terakhir',
    ],
  },
};

const OCCUPATION_OPTIONS = [
  'Karyawan Swasta',
  'PNS/BUMN',
  'Wiraswasta',
  'Freelancer',
  'Lainnya',
];

const TENOR_OPTIONS = [
  { value: 6, label: '6 Bulan' },
  { value: 12, label: '12 Bulan' },
  { value: 24, label: '24 Bulan' },
  { value: 36, label: '36 Bulan' },
  { value: 48, label: '48 Bulan' },
  { value: 60, label: '60 Bulan' },
];

function getFlatRate(kind: CreditKind, tenor: number): number {
  if (kind === 'konsumtif') {
    if (tenor <= 24) return 0.09;
    if (tenor <= 48) return 0.105;
    return 0.12;
  }
  if (tenor <= 24) return 0.075;
  if (tenor <= 48) return 0.085;
  return 0.095;
}

interface CreditDetailModalProps {
  kind: CreditKind;
  open: boolean;
  onClose: () => void;
  onProceed: (kind: CreditKind) => void;
  isBlocked: boolean;
}

function CreditDetailModal({
  kind,
  open,
  onClose,
  onProceed,
  isBlocked,
}: CreditDetailModalProps) {
  const [activeTab, setActiveTab] = useState<'deskripsi' | 'bunga' | 'syarat'>('deskripsi');
  const detail = CREDIT_DETAILS[kind];
  const Icon = detail.icon;

  useEffect(() => {
    if (open) {
      setActiveTab('deskripsi');
    }
  }, [open, kind]);

  const tabs: { key: 'deskripsi' | 'bunga' | 'syarat'; label: string; icon: typeof Info }[] = [
    { key: 'deskripsi', label: 'Deskripsi Produk', icon: Info },
    { key: 'bunga', label: 'Suku Bunga & Biaya', icon: Percent },
    { key: 'syarat', label: 'Syarat & Ketentuan', icon: ClipboardList },
  ];

  return (
    <Modal open={open} onClose={onClose} title={`Detail ${detail.name}`} maxWidth="max-w-2xl">
      <div className="space-y-5">
        <div className="rounded-2xl bg-gradient-to-br from-primary-50/80 via-white to-pinky-50/80 border border-primary-100 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className={`w-12 h-12 rounded-2xl bg-gradient-to-br ${detail.accent} flex items-center justify-center shadow-soft shrink-0`}
            >
              <Icon className="w-6 h-6 text-white" />
            </span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="font-extrabold text-base text-ink">{detail.name}</h4>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${detail.badgeClass}`}
                >
                  {detail.badgeLabel}
                </span>
              </div>
              <p className="text-xs text-inkSoft mt-0.5">
                Plafon <strong className="text-ink">{detail.plafon}</strong> • Tenor{' '}
                <strong className="text-ink">{detail.tenor}</strong>
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-primary-50/80 p-1.5 border border-primary-100">
          {tabs.map((t) => {
            const active = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key)}
                className={`flex flex-col sm:flex-row items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-[11px] sm:text-xs font-bold transition-all ${
                  active
                    ? 'bg-white text-primary-700 shadow-soft border border-primary-100'
                    : 'text-inkSoft hover:text-primary-600'
                }`}
              >
                <t.icon className="w-3.5 h-3.5 shrink-0" />
                <span className="text-center leading-tight">{t.label}</span>
              </button>
            );
          })}
        </div>

        {activeTab === 'deskripsi' && (
          <div className="rounded-2xl bg-white border border-primary-100 p-5 space-y-4 animate-pop-in">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-primary-100 text-primary-700 flex items-center justify-center shrink-0">
                <Info className="w-4 h-4" />
              </span>
              <h5 className="font-extrabold text-sm text-ink">1. Deskripsi Produk</h5>
            </div>
            <p className="text-sm text-inkSoft leading-relaxed">{detail.description}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="rounded-xl bg-primary-50/60 border border-primary-100 px-3.5 py-3">
                <p className="text-[11px] font-bold text-inkSoft uppercase tracking-wide">Plafon Tersedia</p>
                <p className="text-sm font-extrabold text-primary-700 mt-0.5">{detail.plafon}</p>
              </div>
              <div className="rounded-xl bg-pinky-50/60 border border-pinky-100 px-3.5 py-3">
                <p className="text-[11px] font-bold text-inkSoft uppercase tracking-wide">Pilihan Tenor</p>
                <p className="text-sm font-extrabold text-pinky-700 mt-0.5">{detail.tenor}</p>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'bunga' && (
          <div className="rounded-2xl bg-white border border-primary-100 p-5 space-y-4 animate-pop-in">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-pinky-100 text-pinky-700 flex items-center justify-center shrink-0">
                <Percent className="w-4 h-4" />
              </span>
              <h5 className="font-extrabold text-sm text-ink">2. Rincian Suku Bunga & Biaya</h5>
            </div>

            <div className="overflow-hidden rounded-xl border border-primary-100">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-primary-50 text-inkSoft">
                  <tr>
                    <th className="px-4 py-2.5 font-bold uppercase tracking-wide text-[11px]">Pilihan Tenor</th>
                    <th className="px-4 py-2.5 font-bold uppercase tracking-wide text-[11px] text-right">
                      Suku Bunga
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-primary-100/70 bg-white">
                  {detail.rates.map((r) => (
                    <tr key={r.tenor}>
                      <td className="px-4 py-2.5 font-semibold text-ink">{r.tenor}</td>
                      <td className="px-4 py-2.5 font-extrabold text-primary-700 text-right">{r.rate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl bg-primary-50/60 border border-primary-100 px-3.5 py-3">
                <p className="text-[11px] font-bold text-inkSoft uppercase tracking-wide">Biaya Administrasi</p>
                <p className="text-xs sm:text-sm font-extrabold text-ink mt-0.5">{detail.adminFee}</p>
              </div>
              <div className="rounded-xl bg-pinky-50/60 border border-pinky-100 px-3.5 py-3">
                <p className="text-[11px] font-bold text-inkSoft uppercase tracking-wide">Biaya Provisi</p>
                <p className="text-xs sm:text-sm font-extrabold text-ink mt-0.5">{detail.provisionFee}</p>
              </div>
            </div>

            <div className="rounded-xl bg-primary-50/70 border border-primary-100 px-4 py-3 text-xs text-inkSoft leading-relaxed">
              <strong className="text-primary-700">Catatan:</strong> {detail.flatNote}
            </div>
          </div>
        )}

        {activeTab === 'syarat' && (
          <div className="rounded-2xl bg-white border border-primary-100 p-5 space-y-3 animate-pop-in">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-primary-100 text-primary-700 flex items-center justify-center shrink-0">
                <ClipboardList className="w-4 h-4" />
              </span>
              <h5 className="font-extrabold text-sm text-ink">3. Syarat & Ketentuan Pengajuan</h5>
            </div>
            <ul className="space-y-2.5 pt-1">
              {detail.requirements.map((req) => (
                <li key={req} className="flex items-start gap-2.5 text-sm text-inkSoft">
                  <CheckCircle2 className="w-4 h-4 text-primary-600 mt-0.5 shrink-0" />
                  <span>{req}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="pt-2 border-t border-primary-100 flex flex-col-reverse sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="btn-outline sm:w-auto w-full !py-2.5 !text-sm"
          >
            Tutup
          </button>
          <button
            type="button"
            disabled={isBlocked}
            onClick={() => onProceed(kind)}
            className="btn-primary flex-1 !py-2.5 !text-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:scale-100"
          >
            {isBlocked ? 'Akun Diblokir — Hubungi Admin' : 'Lanjut Ajukan Kredit Ini'}
            {!isBlocked && <ArrowRight className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </Modal>
  );
}

interface CreditFormModalProps {
  kind: CreditKind;
  open: boolean;
  onClose: () => void;
}

function CreditFormModal({ kind, open, onClose }: CreditFormModalProps) {
  const { account, serverDateIso, submitCreditApplication, showToast } = useBank();
  const isK = kind === 'konsumtif';

  const resolveInitialOccupation = () => {
    const raw = account?.occupation || '';
    if (raw.toLowerCase().includes('umkm') || raw.toLowerCase().includes('wirausaha')) {
      return 'Wiraswasta';
    }
    if (OCCUPATION_OPTIONS.includes(raw)) return raw;
    return isK ? 'Karyawan Swasta' : 'Wiraswasta';
  };

  const [applicantName, setApplicantName] = useState(account?.name || '');
  const [occupation, setOccupation] = useState(resolveInitialOccupation);
  const [monthlyIncome, setMonthlyIncome] = useState('8000000');
  const [dependents, setDependents] = useState('0');
  const [amount, setAmount] = useState(isK ? '20000000' : '50000000');
  const [tenor, setTenor] = useState(12);
  const [dueDay, setDueDay] = useState<AllowedDueDay>(10);
  const [purpose, setPurpose] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [wasSynced, setWasSynced] = useState(true);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const incomeValue = parseRupiah(monthlyIncome);
  const dependentsValue = Math.max(0, parseInt(dependents || '0', 10) || 0);
  const loanValue = parseRupiah(amount);
  const rate = getFlatRate(kind, tenor);
  const monthly = Math.round((loanValue * rate * (tenor / 12)) / tenor + loanValue / tenor);

  const firstCycle = computeFirstBillingCycle(serverDateIso, dueDay);

  const minLoan = isK ? 5000000 : 10000000;
  const valid =
    applicantName.trim().length >= 3 &&
    occupation.trim().length > 0 &&
    incomeValue >= 1000000 &&
    loanValue >= minLoan &&
    purpose.trim().length >= 5;

  const submit = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    const res = await submitCreditApplication({
      applicant_name: applicantName.trim(),
      occupation,
      monthly_income: incomeValue,
      dependents: dependentsValue,
      loan_amount: loanValue,
      tenor_months: tenor,
      purpose: purpose.trim(),
      due_day: dueDay,
      credit_type: isK ? 'Kredit Konsumtif' : 'Kredit Produktif UMKM',
    });
    setSubmitting(false);
    if (res.ok) {
      setWasSynced(res.synced);
      showToast(
        res.synced
          ? 'Pengajuan kredit tersimpan di Supabase! Menunggu persetujuan Admin.'
          : 'Pengajuan kredit tersimpan! Menunggu review Admin.'
      );
      setDone(true);
    } else if (res.error) {
      setSubmitError(res.error);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={done ? 'Pengajuan Terkirim!' : isK ? 'Ajukan Kredit Konsumtif' : 'Ajukan Kredit UMKM'}
      maxWidth="max-w-lg"
    >
      {done ? (
        <div className="text-center py-4">
          <div className="flex justify-center animate-float">
            <Binky size={160} mood="excited" accessory="shield" />
          </div>
          <h4 className="mt-2 text-xl font-extrabold">Berkas Kamu Sedang Ditinjau!</h4>
          <p className="mt-2 text-sm text-inkSoft leading-relaxed">
            Pengajuan sebesar <strong className="text-primary-700">{formatRupiah(loanValue)}</strong>{' '}
            ({tenor} bulan, tenggat tanggal <strong>{dueDay}</strong>) berstatus{' '}
            <strong>Menunggu Review Admin</strong>.{' '}
            {wasSynced
              ? 'Data telah tersinkronisasi ke database Supabase.'
              : 'Data tersimpan di penyimpanan lokal.'}
          </p>
          <button
            onClick={() => {
              setDone(false);
              onClose();
            }}
            className="btn-primary mt-5 w-full"
          >
            Mengerti
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <label className="text-xs font-bold text-inkSoft uppercase tracking-wide">
              Nama Lengkap (Debitur)
            </label>
            <input
              className="input-field mt-1.5"
              placeholder="cth. Budi Santoso"
              value={applicantName}
              onChange={(e) => setApplicantName(e.target.value)}
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-inkSoft uppercase tracking-wide">
                Pekerjaan
              </label>
              <select
                className="input-field mt-1.5"
                value={occupation}
                onChange={(e) => setOccupation(e.target.value)}
              >
                {OCCUPATION_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-bold text-inkSoft uppercase tracking-wide">
                Jumlah Tanggungan
              </label>
              <input
                type="number"
                min={0}
                max={20}
                className="input-field mt-1.5 tabular-nums"
                placeholder="0"
                value={dependents}
                onChange={(e) => setDependents(e.target.value.replace(/\D/g, ''))}
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-inkSoft uppercase tracking-wide">
              Gaji Per Bulan (Rp)
            </label>
            <div className="relative mt-1.5">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-primary-600">
                Rp
              </span>
              <input
                className="input-field !pl-11 font-bold tabular-nums"
                inputMode="numeric"
                placeholder="8.000.000"
                value={monthlyIncome ? formatRupiah(incomeValue).replace('Rp ', '') : ''}
                onChange={(e) => setMonthlyIncome(e.target.value.replace(/\D/g, ''))}
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-inkSoft uppercase tracking-wide">
                Nominal Pengajuan Kredit
              </label>
              <div className="relative mt-1.5">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-primary-600">
                  Rp
                </span>
                <input
                  className="input-field !pl-11 font-bold tabular-nums"
                  inputMode="numeric"
                  value={amount ? formatRupiah(loanValue).replace('Rp ', '') : ''}
                  onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              <p className="text-[11px] text-inkSoft mt-1">
                Min. {formatRupiah(minLoan)}
              </p>
            </div>

            <div>
              <label className="text-xs font-bold text-inkSoft uppercase tracking-wide">
                Tenor Pinjaman
              </label>
              <select
                className="input-field mt-1.5 font-semibold"
                value={tenor}
                onChange={(e) => setTenor(parseInt(e.target.value, 10))}
              >
                {TENOR_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Pilihan Tanggal Tenggat Bulanan */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-inkSoft uppercase tracking-wide flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-primary-600" />
                Pilih Tanggal Tenggat Bulanan
              </label>
              <span className="text-[11px] font-bold text-primary-700">Terkunci saat aktif</span>
            </div>
            <div className="mt-2 grid grid-cols-6 gap-1.5">
              {ALLOWED_DUE_DAYS.map((day) => {
                const active = dueDay === day;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => setDueDay(day)}
                    className={`rounded-xl py-2 text-xs font-extrabold transition-all border ${
                      active
                        ? 'bg-gradient-to-r from-primary-600 to-pinky-400 text-white border-transparent shadow-soft'
                        : 'bg-white border-primary-100 text-inkSoft hover:border-primary-400'
                    }`}
                  >
                    Tgl {day}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-inkSoft leading-relaxed">
              Jatuh tempo pertama: <strong className="text-ink">{formatIsoDateId(firstCycle.due_date)}</strong>.
              Setelah siklus pertama terbit, tanggal tenggat terkunci. Melewati <strong>3 bulan</strong> dari tenggat tertua dapat memicu pemblokiran akun oleh Admin.
            </p>
          </div>

          <div>
            <label className="text-xs font-bold text-inkSoft uppercase tracking-wide">
              {isK ? 'Tujuan Pengajuan Kredit' : 'Tujuan Pengajuan & Usaha'}
            </label>
            <textarea
              className="input-field mt-1.5 min-h-20 resize-none"
              placeholder={
                isK
                  ? 'cth. Renovasi rumah & beli laptop kerja'
                  : 'cth. Modal stok warung & pembelian freezer'
              }
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </div>

          <div className="rounded-2xl bg-primary-50 border border-primary-100 px-4 py-3">
            <div className="flex justify-between text-sm">
              <span className="text-inkSoft font-semibold">Estimasi angsuran / bulan</span>
              <span className="font-extrabold text-primary-700 tabular-nums">
                {formatRupiah(monthly)}
              </span>
            </div>
            <div className="flex justify-between text-xs mt-1">
              <span className="text-inkSoft font-semibold">Bunga flat</span>
              <span className="font-extrabold text-ink tabular-nums">
                {(rate * 100).toLocaleString('id-ID')}% p.a.
              </span>
            </div>
          </div>

          {submitError && (
            <div className="rounded-xl bg-pinky-50 border border-pinky-200 px-3 py-2 text-xs text-pinky-700">
              {submitError}
            </div>
          )}

          <button
            onClick={submit}
            disabled={!valid || submitting}
            className={`btn-primary w-full ${
              !valid || submitting ? 'opacity-40 cursor-not-allowed hover:scale-100' : ''
            }`}
          >
            {submitting ? 'Mengirim Pengajuan...' : 'Kirim Pengajuan Kredit'}
          </button>
        </div>
      )}
    </Modal>
  );
}

export default function CreditPage() {
  const {
    account,
    creditApplications,
    creditAccounts,
    creditBills,
    serverDateIso,
    serverDateSource,
    loadingCredits,
    supabaseStatus,
    refreshCreditApplications,
    payCreditBill,
  } = useBank();
  const [modal, setModal] = useState<CreditKind | null>(null);
  const [detailModal, setDetailModal] = useState<CreditKind | null>(null);
  const [payingBillId, setPayingBillId] = useState<string | null>(null);

  const myApplications = account
    ? creditApplications.filter(
        (app) =>
          (account.profileId && app.user_id === account.profileId) ||
          app.applicant_name.trim().toLowerCase() === account.name.trim().toLowerCase()
      )
    : creditApplications;

  const myCreditAccounts = account
    ? creditAccounts.filter(
        (ca) =>
          (account.profileId && ca.user_id === account.profileId) ||
          ca.borrower_name.trim().toLowerCase() === account.name.trim().toLowerCase()
      )
    : creditAccounts;

  const hasBlockedAccount = myCreditAccounts.some((ca) => ca.account_status === 'BLOCKED');

  const cards = [
    {
      kind: 'konsumtif' as const,
      icon: CreditCard,
      name: 'Kredit Konsumtif',
      desc: 'Wujudkan keinginan — renovasi rumah, gadget baru, atau liburan impian.',
      plafon: 'Rp 5 Jt – Rp 500 Jt',
      tenor: '6 – 60 bulan',
      bunga: 'Mulai 9% p.a. flat',
      tujuan: 'Kebutuhan personal & konsumsi',
      accent: 'from-primary-500 to-primary-400',
      bg: 'from-primary-50 to-primary-100/50',
      badge: 'bg-primary-100 text-primary-700',
    },
    {
      kind: 'umkm' as const,
      icon: Store,
      name: 'Kredit Produktif UMKM',
      desc: 'Mesin kas untuk usahamu — modal stok, alat produksi, hingga ekspansi cabang.',
      plafon: 'Rp 10 Jt – Rp 2 M',
      tenor: '6 – 60 bulan',
      bunga: 'Mulai 7,5% p.a. flat',
      tujuan: 'Modal kerja & investasi usaha',
      accent: 'from-pinky-500 to-pinky-400',
      bg: 'from-pinky-50 to-pinky-100/50',
      badge: 'bg-pinky-100 text-pinky-700',
    },
  ];

  const getStatusBadge = (status: 'pending' | 'approved' | 'rejected') => {
    if (status === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
          <CheckCircle2 className="w-3 h-3" />
          Disetujui (Cair)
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
        Menunggu Review
      </span>
    );
  };

  const handlePayBill = async (billId: string) => {
    setPayingBillId(billId);
    await payCreditBill(billId);
    setPayingBillId(null);
  };

  return (
    <div className="max-w-6xl mx-auto px-5 pt-24 pb-20 animate-pop-in">
      <div className="text-center">
        <span className="section-badge">Pengajuan Kredit BLINK</span>
        <h1 className="mt-3 text-3xl md:text-5xl font-extrabold tracking-tight">
          Dana Terpercaya, <span className="text-pinky-500">Prosesnya Enteng</span>
        </h1>
        <p className="mt-3 text-inkSoft max-w-xl mx-auto">
          Ajukan kredit konsumtif untuk kebutuhan personal, atau kredit produktif untuk
          mengembangkan usahamu.
        </p>
      </div>

      <div className="mt-10 grid md:grid-cols-2 gap-5">
        {cards.map((c) => (
          <div
            key={c.kind}
            className={`rounded-bento bg-gradient-to-br ${c.bg} border border-white/80 p-7 shadow-soft transition-all duration-300 hover:-translate-y-2 hover:shadow-lift relative overflow-hidden`}
          >
            <div className="absolute -top-8 -right-8 w-36 h-36 rounded-full bg-white/50" />
            <div className="relative">
              <div className="flex items-center justify-between">
                <span
                  className={`w-14 h-14 rounded-2xl bg-gradient-to-br ${c.accent} flex items-center justify-center shadow-soft`}
                >
                  <c.icon className="w-7 h-7 text-white" />
                </span>
                <span
                  className={`rounded-full px-3 py-1 text-[11px] font-extrabold uppercase tracking-wide ${c.badge}`}
                >
                  {c.kind === 'konsumtif' ? 'Personal' : 'UMKM'}
                </span>
              </div>
              <h3 className="mt-4 text-xl font-extrabold">{c.name}</h3>
              <p className="mt-1.5 text-sm text-inkSoft leading-relaxed">{c.desc}</p>

              <div className="mt-5 grid grid-cols-2 gap-2.5">
                {[
                  ['Plafon', c.plafon],
                  ['Tenor', c.tenor],
                  ['Bunga', c.bunga],
                  ['Tujuan', c.tujuan],
                ].map(([label, val]) => (
                  <div key={label} className="rounded-xl bg-white/80 border border-white px-3 py-2.5">
                    <p className="text-[10px] font-bold text-inkSoft uppercase tracking-wide">{label}</p>
                    <p className="text-xs font-extrabold mt-0.5">{val}</p>
                  </div>
                ))}
              </div>

              <div className="mt-6 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setDetailModal(c.kind)}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-full border-2 border-primary-200 bg-white/85 text-primary-700 font-semibold px-6 py-2.5 text-sm transition-all duration-300 hover:bg-white hover:border-primary-400 hover:scale-[1.02] active:scale-95"
                >
                  <Info className="w-4 h-4" />
                  Selengkapnya
                </button>
                <button
                  type="button"
                  disabled={hasBlockedAccount}
                  onClick={() => setModal(c.kind)}
                  className="btn-primary w-full !text-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:scale-100"
                >
                  <FileCheck2 className="w-4 h-4" />
                  {hasBlockedAccount ? 'Fasilitas Diblokir' : 'Ajukan Sekarang'}
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Fasilitas & Tagihan Kredit Bertenggat (Nasabah / Debitur) */}
      {myCreditAccounts.length > 0 && (
        <div className="mt-10 max-w-3xl mx-auto space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-lg font-extrabold text-ink flex items-center gap-2">
              <Calendar className="w-5 h-5 text-primary-600" />
              Tagihan Kredit & Tenggat Bulanan
            </h3>
            <span className="text-[11px] font-bold text-inkSoft rounded-full bg-white border border-primary-100 px-3 py-1">
              Tanggal Server (WIB): <strong className="text-primary-700">{formatIsoDateId(serverDateIso)}</strong>
              {serverDateSource === 'supabase_rpc' ? ' • Server DB' : ''}
            </span>
          </div>

          {myCreditAccounts.map((ca) => {
            const summary = evaluateCreditAccountStatus(ca, creditBills, serverDateIso);
            const billsForAccount = creditBills
              .filter((b) => b.credit_account_id === ca.id)
              .sort((a, b) => b.due_date.localeCompare(a.due_date));

            return (
              <div
                key={ca.id}
                className={`card-bento p-6 space-y-4 border-2 ${
                  ca.account_status === 'BLOCKED'
                    ? 'border-pinky-300 bg-pinky-50/40'
                    : summary.eligibility === 'ELIGIBLE_FOR_BLOCK' || summary.eligibility === 'OVERDUE'
                    ? 'border-amber-200 bg-amber-50/20'
                    : 'border-primary-100'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-extrabold text-base text-ink">{ca.borrower_name}</h4>
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary-100 text-primary-700 px-2.5 py-0.5 text-[10px] font-extrabold">
                        <Lock className="w-3 h-3" />
                        Tenggat: Setiap Tgl {ca.due_day} (Terkunci)
                      </span>
                      {ca.account_status === 'BLOCKED' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-pinky-100 text-pinky-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
                          <ShieldAlert className="w-3 h-3" />
                          Akun Diblokir
                        </span>
                      ) : summary.overdueDays > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
                          <AlertTriangle className="w-3 h-3" />
                          Terlambat {summary.overdueDays} hari
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
                          <CheckCircle2 className="w-3 h-3" />
                          Aktif
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-inkSoft mt-1">
                      Plafon {formatRupiah(ca.loan_amount)} • Cicilan{' '}
                      <strong className="text-ink">{formatRupiah(ca.monthly_installment)}/bln</strong> • Tenor{' '}
                      {ca.tenor_months} bulan
                    </p>
                  </div>

                  {summary.blockThresholdDate && summary.overdueDays > 0 && ca.account_status === 'ACTIVE' && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-800 shrink-0">
                      Batas 3 bulan: <strong>{formatIsoDateId(summary.blockThresholdDate)}</strong>
                    </div>
                  )}
                </div>

                {ca.account_status === 'BLOCKED' && (
                  <div className="rounded-2xl bg-pinky-50 border border-pinky-200 p-3.5 text-xs text-pinky-800 flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-pinky-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-extrabold">Fasilitas Kredit Dibatasi (Diblokir Admin)</p>
                      <p className="mt-0.5 leading-relaxed">
                        {ca.block_reason || 'Melewati batas tunggakan 3 bulan.'}{' '}
                        {ca.blocked_by ? `Diproses oleh ${ca.blocked_by}. ` : ''}
                        Riwayat tagihan tetap tersimpan, namun pengajuan dan pembayaran mandiri dinonaktifkan sampai penyelesaian melalui Admin BLINK.
                      </p>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  {billsForAccount.map((bill) => {
                    const paymentWindow = evaluateBillPaymentWindow(ca, bill, serverDateIso);
                    return (
                      <div
                        key={bill.id}
                        className="rounded-2xl bg-white border border-primary-100 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-extrabold text-sm text-ink">
                              Tagihan Siklus {bill.billing_month}
                            </p>
                            {bill.status === 'PAID' ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
                                <CheckCircle2 className="w-3 h-3" />
                                Lunas
                              </span>
                            ) : paymentWindow.canPay ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-primary-100 text-primary-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
                                <Clock3 className="w-3 h-3" />
                                Jendela Bayar Aktif
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-pinky-100 text-pinky-700 px-2.5 py-0.5 text-[10px] font-extrabold uppercase">
                                <XCircle className="w-3 h-3" />
                                Terkunci
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-inkSoft">
                            Nominal:{' '}
                            <strong className="text-primary-700 tabular-nums">
                              {formatRupiah(bill.amount)}
                            </strong>{' '}
                            • Tenggat bulan ini:{' '}
                            <strong className="text-ink">{formatIsoDateId(bill.due_date)}</strong>
                          </p>
                          <p className="text-[11px] text-inkSoft leading-relaxed">
                            {bill.status === 'PAID' && bill.paid_at
                              ? `Dibayar pada ${new Date(bill.paid_at).toLocaleString('id-ID')}`
                              : paymentWindow.reason}
                          </p>
                        </div>

                        {bill.status !== 'PAID' && (
                          <div className="shrink-0">
                            <button
                              type="button"
                              disabled={!paymentWindow.canPay || payingBillId === bill.id}
                              onClick={() => handlePayBill(bill.id)}
                              className="btn-primary !px-5 !py-2 !text-xs w-full sm:w-auto disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:scale-100"
                            >
                              {payingBillId === bill.id
                                ? 'Memproses...'
                                : paymentWindow.canPay
                                ? 'Bayar Tagihan'
                                : 'Pembayaran Terkunci'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Status & Riwayat Pengajuan Kredit Nasabah */}
      <div className="mt-10 max-w-3xl mx-auto">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-extrabold text-ink flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-primary-600" />
              Status Pengajuan Kredit
            </h3>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                supabaseStatus === 'connected'
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-primary-100 text-primary-700'
              }`}
            >
              <Database className="w-3 h-3" />
              {supabaseStatus === 'connected' ? 'Supabase Sync' : 'Lokal'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => refreshCreditApplications()}
            disabled={loadingCredits}
            className="inline-flex items-center gap-1.5 rounded-full bg-white border border-primary-200 px-3.5 py-1.5 text-xs font-bold text-primary-700 hover:bg-primary-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingCredits ? 'animate-spin' : ''}`} />
            Perbarui Status
          </button>
        </div>

        {myApplications.length === 0 ? (
          <div className="mt-4 card-bento p-6 text-center border-2 border-dashed border-primary-100">
            <p className="text-sm text-inkSoft">
              Belum ada pengajuan kredit tercatat. Klik <strong>Ajukan Sekarang</strong> pada salah
              satu produk kredit di atas untuk mulai mengajukan.
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {myApplications.map((app) => (
              <div
                key={app.id}
                className={`card-bento p-5 border-2 animate-pop-in ${
                  app.status === 'approved'
                    ? 'border-emerald-200 bg-emerald-50/40'
                    : app.status === 'rejected'
                    ? 'border-pinky-200 bg-pinky-50/40'
                    : 'border-primary-100 bg-white'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-extrabold text-sm text-ink">{app.applicant_name}</h4>
                      {getStatusBadge(app.status)}
                    </div>
                    <p className="text-xs text-inkSoft">
                      {app.occupation} • Gaji {formatRupiah(app.monthly_income)}/bln •{' '}
                      {app.dependents} tanggungan • Tenggat Tgl {app.due_day || 10}
                    </p>
                    <p className="text-sm font-extrabold text-primary-700 pt-0.5">
                      {formatRupiah(app.loan_amount)}{' '}
                      <span className="font-semibold text-inkSoft text-xs">
                        • Tenor {app.tenor_months} bulan
                      </span>
                    </p>
                    <p className="text-xs text-inkSoft">
                      <span className="font-bold text-ink">Tujuan:</span> {app.purpose}
                    </p>
                    {app.admin_note && (
                      <div className="mt-2 rounded-xl bg-white/90 border border-primary-100 px-3 py-2 text-xs text-inkSoft">
                        <span className="font-bold text-primary-700">Catatan Admin:</span>{' '}
                        {app.admin_note}
                      </div>
                    )}
                  </div>
                  <div className="text-[11px] text-inkSoft shrink-0 sm:text-right">
                    {new Date(app.created_at).toLocaleDateString('id-ID', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-12 card-bento p-7 bg-gradient-to-r from-primary-100/60 to-pinky-100/60 flex flex-col sm:flex-row items-center gap-6 max-w-3xl mx-auto">
        <div className="shrink-0 animate-float">
          <Binky size={130} mood="happy" accessory="shield" />
        </div>
        <div className="text-center sm:text-left">
          <h3 className="text-lg font-extrabold">Tips dari Binky</h3>
          <p className="text-sm text-inkSoft mt-1 leading-relaxed">
            "Ajukan kredit sesuai kemampuanmu dan bayar sebelum tanggal tenggat bulanan, ya! Idealnya angsuran maksimal 30% dari penghasilan bulanan biar keuangan tetap sehat."
          </p>
        </div>
      </div>

      <CreditDetailModal
        kind={detailModal ?? 'konsumtif'}
        open={detailModal !== null}
        onClose={() => setDetailModal(null)}
        isBlocked={hasBlockedAccount}
        onProceed={(selectedKind) => {
          setDetailModal(null);
          setModal(selectedKind);
        }}
      />

      <CreditFormModal
        key={modal ?? 'none'}
        kind={modal ?? 'konsumtif'}
        open={modal !== null}
        onClose={() => setModal(null)}
      />
    </div>
  );
}
