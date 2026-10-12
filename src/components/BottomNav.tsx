import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  LayoutDashboard, 
  Users, 
  IndianRupee, 
  BarChart3, 
  MoreHorizontal, 
  MessageSquare, 
  Settings as SettingsIcon, 
  LogOut, 
  X,
  Building2,
  RefreshCw,
  TrendingUp
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useAppStore } from '../store';

export const BottomNav: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, gym, setUser } = useAuth();
  const { members } = useAppStore();
  const [showMoreMenu, setShowMoreMenu] = useState(false);

  const currentPath = location.pathname;

  const renewalAttentionCount = members.filter(
    m => m.status === 'Expiring Soon' || m.status === 'Expired'
  ).length;

  // Close more menu on route change
  useEffect(() => {
    setShowMoreMenu(false);
  }, [location.pathname]);

  // Lock body scroll and listen for Escape when More menu is open
  useEffect(() => {
    if (!showMoreMenu) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowMoreMenu(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showMoreMenu]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch (e) {
      console.error('Logout error', e);
    }
    setUser(null);
    setShowMoreMenu(false);
    navigate('/login', { replace: true });
  };

  const navItems = [
    { label: 'Dashboard', path: '/dashboard', icon: LayoutDashboard },
    { label: 'Members', path: '/members', icon: Users },
    { label: 'Payments', path: '/payments', icon: IndianRupee },
    { label: 'Reports', path: '/reports', icon: BarChart3 },
  ];

  const isMoreActive = currentPath === '/messages' || currentPath === '/settings' || currentPath === '/renewals' || currentPath === '/analytics';

  return (
    <>
      {/* Fixed Bottom Navigation Bar on Mobile / Tablet (< lg) */}
      <nav 
        aria-label="Mobile Bottom Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-paper/95 backdrop-blur border-t border-hairline pb-[env(safe-area-inset-bottom)] select-none shadow-lg"
      >
        <div className="grid grid-cols-5 h-14 max-w-lg mx-auto">
          {navItems.map((item) => {
            const isActive = currentPath === item.path;
            const Icon = item.icon;
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  navigate(item.path);
                }}
                className={`relative flex flex-col items-center justify-center min-h-[48px] py-1 px-1 transition-colors cursor-pointer group ${
                  isActive 
                    ? 'text-forest' 
                    : 'text-grid/80 hover:text-forest active:text-forest'
                }`}
                aria-current={isActive ? 'page' : undefined}
                aria-label={item.label}
              >
                {isActive && (
                  <span className="absolute top-0 inset-x-3 h-[2px] bg-forest rounded-full" />
                )}
                <Icon size={19} className={`shrink-0 transition-transform ${isActive ? 'scale-105 stroke-[2.5]' : ''}`} />
                <span className={`font-mono text-[9px] uppercase tracking-wider mt-1 truncate ${
                  isActive ? 'font-bold text-forest' : 'font-medium'
                }`}>
                  {item.label}
                </span>
              </button>
            );
          })}

          {/* More Button */}
          <button
            type="button"
            onClick={() => setShowMoreMenu(prev => !prev)}
            className={`relative flex flex-col items-center justify-center min-h-[48px] py-1 px-1 transition-colors cursor-pointer group ${
              isMoreActive || showMoreMenu
                ? 'text-forest' 
                : 'text-grid/80 hover:text-forest active:text-forest'
            }`}
            aria-label="Open More options menu"
            aria-expanded={showMoreMenu}
          >
            {(isMoreActive || showMoreMenu) && (
              <span className="absolute top-0 inset-x-3 h-[2px] bg-forest rounded-full" />
            )}
            {renewalAttentionCount > 0 && !showMoreMenu && (
              <span className="absolute top-1 right-2.5 w-2 h-2 rounded-full bg-coral ring-2 ring-paper" />
            )}
            <MoreHorizontal size={19} className={`shrink-0 transition-transform ${isMoreActive || showMoreMenu ? 'scale-105 stroke-[2.5]' : ''}`} />
            <span className={`font-mono text-[9px] uppercase tracking-wider mt-1 truncate ${
              isMoreActive || showMoreMenu ? 'font-bold text-forest' : 'font-medium'
            }`}>
              More
            </span>
          </button>
        </div>
      </nav>

      {/* More Slide-Up Action Sheet */}
      {showMoreMenu && (
        <div 
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end animate-in fade-in duration-200"
          role="dialog"
          aria-modal="true"
          aria-label="More Navigation Menu"
        >
          {/* Backdrop */}
          <div 
            className="fixed inset-0 bg-forest/40 backdrop-blur-sm"
            onClick={() => setShowMoreMenu(false)}
            aria-hidden="true"
          />

          {/* Action Sheet Container */}
          <div className="relative bg-paper border-t border-hairline w-full max-w-lg mx-auto shadow-2xl rounded-t-xl z-10 animate-in slide-in-from-bottom duration-200 pb-[env(safe-area-inset-bottom)]">
            {/* Sheet Handle & Close */}
            <div className="p-3 border-b border-hairline flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] uppercase tracking-widest text-forest font-bold">
                  Quick Actions & Settings
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowMoreMenu(false)}
                className="text-grid hover:text-forest p-1.5 cursor-pointer -mr-1"
                aria-label="Close menu"
              >
                <X size={18} />
              </button>
            </div>

            {/* Admin & Gym Header Summary */}
            <div className="p-4 bg-forest/5 border-b border-hairline flex items-center gap-3">
              <div className="w-10 h-10 bg-forest text-paper flex items-center justify-center font-mono text-sm font-bold shrink-0">
                {gym?.name?.charAt(0).toUpperCase() || 'I'}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <Building2 size={13} className="text-forest shrink-0" />
                  <p className="font-display font-bold text-sm text-forest truncate uppercase tracking-tight">
                    {gym?.name || 'Iron Paradise'}
                  </p>
                </div>
                <p className="font-mono text-[10px] text-grid truncate mt-0.5" title={user?.email}>
                  {user?.email || 'admin@ironparadise.com'}
                </p>
              </div>
            </div>

            {/* Menu Links */}
            <div className="p-3 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  navigate('/renewals');
                }}
                className={`w-full flex items-center gap-3 px-4 py-3 min-h-[46px] text-left font-mono text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  currentPath === '/renewals'
                    ? 'bg-forest text-paper font-semibold'
                    : 'text-forest hover:bg-forest/5'
                }`}
              >
                <RefreshCw size={17} className="shrink-0" />
                <span className="flex-1">Renewals Queue</span>
                {renewalAttentionCount > 0 && (
                  <span className={`px-1.5 py-0.5 text-[10px] font-mono rounded font-bold ${
                    currentPath === '/renewals' ? 'bg-paper text-forest' : 'bg-coral/15 text-coral'
                  }`}>
                    {renewalAttentionCount}
                  </span>
                )}
                <span className="font-mono text-[10px] opacity-70">→</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  navigate('/analytics');
                }}
                className={`w-full flex items-center gap-3 px-4 py-3 min-h-[46px] text-left font-mono text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  currentPath === '/analytics'
                    ? 'bg-forest text-paper font-semibold'
                    : 'text-forest hover:bg-forest/5'
                }`}
              >
                <TrendingUp size={17} className="shrink-0" />
                <span className="flex-1">Analytics & Growth</span>
                <span className="font-mono text-[10px] opacity-70">→</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  navigate('/messages');
                }}
                className={`w-full flex items-center gap-3 px-4 py-3 min-h-[46px] text-left font-mono text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  currentPath === '/messages'
                    ? 'bg-forest text-paper font-semibold'
                    : 'text-forest hover:bg-forest/5'
                }`}
              >
                <MessageSquare size={17} className="shrink-0" />
                <span className="flex-1">Messages & Reminders</span>
                <span className="font-mono text-[10px] opacity-70">→</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  navigate('/settings');
                }}
                className={`w-full flex items-center gap-3 px-4 py-3 min-h-[46px] text-left font-mono text-xs uppercase tracking-wider transition-colors cursor-pointer ${
                  currentPath === '/settings'
                    ? 'bg-forest text-paper font-semibold'
                    : 'text-forest hover:bg-forest/5'
                }`}
              >
                <SettingsIcon size={17} className="shrink-0" />
                <span className="flex-1">Gym Settings & Pricing</span>
                <span className="font-mono text-[10px] opacity-70">→</span>
              </button>

              <div className="pt-2 border-t border-hairline mt-2">
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full flex items-center gap-3 px-4 py-2.5 min-h-[44px] text-left font-mono text-xs uppercase tracking-wider text-coral hover:bg-coral/5 transition-colors cursor-pointer font-semibold"
                >
                  <LogOut size={16} className="shrink-0" />
                  <span>Logout</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
