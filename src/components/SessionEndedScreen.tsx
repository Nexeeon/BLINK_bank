import { useState } from 'react';
import {
  LogIn,
  UserPlus,
  PiggyBank,
  ShieldCheck,
  CheckCircle2,
  Lock,
  User,
  Eye,
  EyeOff,
  AlertCircle,
} from 'lucide-react';
import Binky from '@/components/Binky';
import { useBank } from '@/context/BankContext';

interface SessionEndedScreenProps {
  onResume: () => void;
  onNewAccount: () => void;
}

export default function SessionEndedScreen({ onResume, onNewAccount }: SessionEndedScreenProps) {
  const { signInWithIdentifier, showToast } = useBank();
  const [identifierInput, setIdentifierInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const normalizedIdentifier = identifierInput.trim().toLowerCase();
    if (!normalizedIdentifier || !passwordInput) {
      setError('Masukkan email atau username dan kata sandi terlebih dahulu.');
      return;
    }

    setLoading(true);
    const res = await signInWithIdentifier(normalizedIdentifier, passwordInput);
    setLoading(false);

    if (!res.ok) {
      setError(res.error || 'Email / username atau kata sandi tidak sesuai.');
      return;
    }

    showToast('Selamat datang kembali di BLINK!');
    onResume();
  };

  return (
    <div className="min-h-screen relative overflow-hidden flex items-center justify-center px-5 py-10 animate-pop-in">
      <div className="absolute inset-0 bg-gradient-to-br from-primary-200 via-pinky-100 to-primary-100" />
      <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-primary-300/40 blur-3xl" />
      <div className="absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-pinky-300/40 blur-3xl" />

      <div className="relative w-full max-w-md">
        <div className="glass rounded-bento-lg shadow-lift p-8 text-center border-2 border-white/80">
          <div className="mx-auto w-12 h-12 rounded-full bg-gradient-to-br from-primary-500 to-pinky-400 flex items-center justify-center shadow-soft">
            <PiggyBank className="w-6 h-6 text-white" />
          </div>
          <p className="mt-3 text-xs font-bold text-primary-700 tracking-[0.18em] uppercase">
            Smart Banking, Happy Living
          </p>

          <div className="mt-2 flex justify-center animate-float">
            <Binky size={160} mood="happy" />
          </div>

          <h1 className="text-2xl font-extrabold tracking-tight">Sesi Berakhir</h1>
          <p className="mt-2 text-sm text-inkSoft leading-relaxed">
            Kamu sudah keluar dari sesi BLINK. Data rekening dan saldomu tetap aman tersinkronisasi di akunmu.
          </p>

          <div className="mt-4 flex items-center justify-center gap-2 text-xs text-inkSoft">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 border border-white px-3 py-1 font-bold">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              Data tersimpan aman
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 border border-white px-3 py-1 font-bold">
              <CheckCircle2 className="w-3.5 h-3.5 text-pinky-500" />
              Sinkron Lintas Perangkat
            </span>
          </div>

          {/* Form Login Kembali (Nasabah / Admin) */}
          <form onSubmit={handleLogin} className="mt-6 text-left space-y-3">
            <div>
              <label className="text-xs font-bold text-inkSoft uppercase tracking-wide flex items-center gap-1">
                <User className="w-3.5 h-3.5 text-primary-600" />
                Email / Username
              </label>
              <input
                type="text"
                required
                className="input-field mt-1.5"
                placeholder="cth. analis1 atau budi@email.com"
                value={identifierInput}
                disabled={loading}
                onChange={(e) => {
                  setIdentifierInput(e.target.value);
                  setError(null);
                }}
              />
            </div>

            <div>
              <label className="text-xs font-bold text-inkSoft uppercase tracking-wide flex items-center gap-1">
                <Lock className="w-3.5 h-3.5 text-primary-600" />
                Kata Sandi
              </label>
              <div className="relative mt-1.5">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  className="input-field !pr-11"
                  placeholder="Masukkan kata sandi"
                  value={passwordInput}
                  disabled={loading}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    setError(null);
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-inkSoft hover:text-primary-600 transition-colors p-1"
                  aria-label={showPassword ? 'Sembunyikan' : 'Tampilkan'}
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
              {loading ? 'Memproses...' : 'Masuk Kembali'}
            </button>
          </form>

          <div className="mt-3">
            <button onClick={onNewAccount} className="btn-outline w-full !py-2.5 !text-sm">
              <UserPlus className="w-4 h-4" />
              Buka Rekening Baru
            </button>
          </div>

          <p className="mt-5 text-[11px] text-inkSoft/80">
            BLINK Digital Bank — simulasi edukasi, bukan bank sungguhan.
          </p>
        </div>
      </div>
    </div>
  );
}
