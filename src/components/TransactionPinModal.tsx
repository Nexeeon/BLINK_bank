import { ShieldCheck, ArrowRight, X } from 'lucide-react';
import { formatRupiah } from '@/lib/format';

export interface PendingTransaction {
  type: 'transfer' | 'qris' | 'bill' | 'topup';
  title: string;
  serviceLabel: string;
  destination: string;
  amount: number;
  adminFee?: number;
  totalDebit?: number;
  rawDetail: string;
}

interface TransactionPinModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  pendingTx: PendingTransaction | null;
}

export default function TransactionPinModal({
  open,
  onClose,
  onSuccess,
  pendingTx,
}: TransactionPinModalProps) {
  if (!open || !pendingTx) return null;

  const adminFee = pendingTx.adminFee ?? 0;
  const totalDebit = pendingTx.totalDebit ?? pendingTx.amount + adminFee;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSuccess();
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-ink/50 backdrop-blur-sm animate-pop-in">
      <div className="relative w-full max-w-md rounded-bento-lg bg-white p-6 sm:p-7 shadow-lift border border-primary-100 overflow-hidden">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute right-4 top-4 w-8 h-8 rounded-full flex items-center justify-center text-inkSoft hover:bg-primary-50 transition-colors"
          aria-label="Tutup"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Modal Header */}
        <div className="text-center">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-primary-500 to-pinky-400 text-white flex items-center justify-center shadow-soft mx-auto">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h3 className="mt-3 text-lg font-extrabold text-ink">
            Konfirmasi Transaksi
          </h3>
          <p className="mt-1 text-xs text-inkSoft max-w-xs mx-auto">
            Periksa kembali rincian transaksi sebelum saldo rekening didebit.
          </p>
        </div>

        {/* Summary Card */}
        <div className="mt-5 rounded-2xl bg-gradient-to-br from-primary-50/70 to-pinky-50/70 border border-primary-100 p-4">
          <div className="text-center pb-3 border-b border-primary-100/70">
            <p className="text-[11px] font-bold text-inkSoft uppercase tracking-wide">Total Debit Rekening</p>
            <p className="text-2xl font-extrabold text-primary-700 tabular-nums mt-0.5">
              {formatRupiah(totalDebit)}
            </p>
          </div>

          <div className="mt-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-inkSoft">Jenis Layanan</span>
              <span className="font-bold text-ink">{pendingTx.serviceLabel}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-inkSoft">Tujuan / Penerima</span>
              <span className="font-bold text-ink max-w-[14rem] truncate text-right">
                {pendingTx.destination}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-inkSoft">Nominal Transaksi</span>
              <span className="font-bold text-ink tabular-nums">{formatRupiah(pendingTx.amount)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-inkSoft">Biaya Admin</span>
              {adminFee > 0 ? (
                <span className="font-extrabold text-primary-700 tabular-nums">{formatRupiah(adminFee)}</span>
              ) : (
                <span className="font-extrabold text-emerald-600">Rp 0 (Gratis)</span>
              )}
            </div>
          </div>
        </div>

        {/* Direct Confirmation Form */}
        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="rounded-xl bg-primary-50/60 border border-primary-100 p-3 text-xs text-inkSoft flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary-600 shrink-0" />
            <span>Sesi terverifikasi. Klik Konfirmasi & Bayar untuk memproses transaksi.</span>
          </div>

          {/* Action Buttons */}
          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="btn-outline flex-1 !py-2.5 !text-xs font-bold"
            >
              Batal
            </button>
            <button
              type="submit"
              className="btn-primary flex-1 !py-2.5 !text-xs font-bold"
            >
              Konfirmasi & Bayar
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

