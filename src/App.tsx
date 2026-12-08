import { useState } from 'react';
import Navbar, { type PageKey } from '@/components/Navbar';
import LoginModal from '@/components/LoginModal';
import LogoutModal from '@/components/LogoutModal';
import SessionEndedScreen from '@/components/SessionEndedScreen';
import { BankProvider, useBank } from '@/context/BankContext';
import { isAdminRole } from '@/lib/supabase';
import HomePage from '@/pages/HomePage';
import AboutPage from '@/pages/AboutPage';
import SavingsPage from '@/pages/SavingsPage';
import ServicesPage from '@/pages/ServicesPage';
import CreditPage from '@/pages/CreditPage';
import ProfilePage from '@/pages/ProfilePage';
import AdminPage from '@/pages/AdminPage';

function Shell() {
  const [page, setPage] = useState<PageKey>('beranda');
  const [loginOpen, setLoginOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const { account, sessionEnded, resumeSession, resetForNewAccount, logout } = useBank();

  const navigate = (p: PageKey) => setPage(p);

  // Exclusive isolated Admin workspace when logged in as admin / analis1 / analis2
  if (account && isAdminRole(account.role)) {
    return <AdminPage />;
  }

  if (sessionEnded) {
    return (
      <SessionEndedScreen
        onResume={() => {
          resumeSession();
          setPage('beranda');
        }}
        onNewAccount={() => {
          resetForNewAccount();
          setPage('simpanan');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-cream">
      <Navbar
        page={page}
        onNavigate={navigate}
        onRequestLogin={() => setLoginOpen(true)}
        onRequestLogout={() => setLogoutOpen(true)}
      />
      <main>
        {page === 'beranda' && <HomePage onNavigate={navigate} />}
        {page === 'tentang' && <AboutPage onNavigate={navigate} />}
        {page === 'simpanan' && <SavingsPage onNavigate={navigate} />}
        {page === 'layanan' && <ServicesPage />}
        {page === 'kredit' && <CreditPage />}
        {page === 'profil' && <ProfilePage onNavigate={navigate} />}
      </main>
      <footer className="border-t border-primary-100 bg-white/60 backdrop-blur">
        <div className="max-w-6xl mx-auto px-5 py-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-inkSoft">
          <p className="font-bold">BLINK Digital Bank — Simulasi edukasi. Bukan bank sungguhan.</p>
          <p>Nabung & Transaksi dalam Sekejap, Jadi Lebih Seru!</p>
        </div>
      </footer>
      <LoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onOpenSavings={() => {
          setPage('simpanan');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
      {account && (
        <LogoutModal
          open={logoutOpen}
          onClose={() => setLogoutOpen(false)}
          onConfirm={() => {
            setLogoutOpen(false);
            void logout();
            setPage('beranda');
            window.scrollTo({ top: 0 });
          }}
          customerName={account.name}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <BankProvider>
      <Shell />
    </BankProvider>
  );
}
