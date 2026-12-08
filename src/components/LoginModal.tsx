import { useState } from 'react';
import { LogIn, Lock, User, Eye, EyeOff, AlertCircle, UserPlus } from 'lucide-react';
import Modal from '@/components/Modal';
import Binky from '@/components/Binky';
import { useBank } from '@/context/BankContext';

interface LoginModalProps {
  open: boolean;
  onClose: () => void;
  onOpenSavings: () => void;
}

export default function LoginModal({ open, onClose, onOpenSavings }: LoginModalProps) {
  const { account, signInWithIdentifier, showToast } = useBank();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetForm = () => {
    setIdentifier('');
    setPassword('');
    setError(null);
    setShowPassword(false);
    setLoading(false);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const normalizedIdentifier = identifier.trim().toLowerCase();
    if (!normalizedIdentifier || !password) {
      setError('Masukkan email atau username dan kata sandi terlebih dahulu.');
      return;
    }

    setLoading(true);
    const res = await signInWithIdentifier(normalizedIdentifier, password);
    setLoading(false);

    if (!res.ok) {
      setError(res.error || 'Email / username atau kata sandi tidak sesuai.');
      return;
    }

    showToast('Login berhasil! Selamat datang di BLINK.');
    resetForm();
    onClose();
  };

  return (
    <Modal open={open} onClose={handleClose} title="Masuk ke BLINK" maxWidth="max-w-md">
      <div className="text-center">
        <div className="flex justify-center animate-float">
          <Binky size={130} mood="happy" />
        </div>
        <p className="mt-1 text-xs font-bold text-primary-700 tracking-[0.16em] uppercase">
          Smart Banking, Happy Living
        </p>
        <p className="mt-1.5 text-sm text-inkSoft">
          Masuk dengan email atau username akun Nasabah / Analis Kredit dari perangkat mana saja.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 text-left space-y-3.5">
          <div>
            <label className="text-xs font-bold text-inkSoft uppercase tracking-wide flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-primary-600" />
              Email / Username
            </label>
            <input
              type="text"
              className="input-field mt-1.5"
              placeholder="cth. analis1 atau budi@email.com"
              value={identifier}
              disabled={loading}
              onChange={(e) => {
                setIdentifier(e.target.value);
                setError(null);
              }}
              autoFocus
            />
          </div>

          <div>
            <label className="text-xs font-bold text-inkSoft uppercase tracking-wide flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-primary-600" />
              Kata Sandi
            </label>
            <div className="relative mt-1.5">
              <input
                type={showPassword ? 'text' : 'password'}
                className="input-field !pr-11"
                placeholder="Masukkan kata sandi"
                value={password}
                disabled={loading}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError(null);
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-inkSoft hover:text-primary-600 transition-colors p-1"
                aria-label={showPassword ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-pinky-50 border border-pinky-200 p-2.5 text-xs text-pinky-700 flex items-center gap-2 animate-pop-in">
              <AlertCircle className="w-4 h-4 shrink-0 text-pinky-600" />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-primary w-full !py-3 disabled:opacity-50">
            <LogIn className="w-4 h-4" />
            {loading ? 'Memproses...' : 'Masuk Sekarang'}
          </button>
        </form>

        {!account && (
          <div className="mt-4 pt-4 border-t border-primary-100">
            <p className="text-xs text-inkSoft mb-2">Belum memiliki rekening BLINK?</p>
            <button
              type="button"
              onClick={() => {
                handleClose();
                onOpenSavings();
              }}
              className="btn-outline w-full !py-2.5 !text-sm"
            >
              <UserPlus className="w-4 h-4" />
              Buka Rekening Baru
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

