import React, { useEffect } from 'react';
import { LayoutDashboard, Users, RefreshCw, IndianRupee, BarChart3, TrendingUp, MessageSquare, LogOut, Settings, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useAppStore } from '../store';
import { useNavigate } from 'react-router-dom';

interface SidebarProps {
  currentRoute: string;
  onNavigate: (route: string) => void;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ 
  currentRoute, 
  onNavigate,
  isOpenMobile = false,
  onCloseMobile
}) => {
  const { user, gym, setUser } = useAuth();
  const { members } = useAppStore();
  const navigate = useNavigate();

  const renewalAttentionCount = members.filter(
    m => m.status === 'Expiring Soon' || m.status === 'Expired'
  ).length;

  // Close mobile drawer on Escape key press and lock body scroll
  useEffect(() => {
    if (!isOpenMobile) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseMobile?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpenMobile, onCloseMobile]);

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'members', label: 'Members', icon: Users },
    { id: 'renewals', label: 'Renewals', icon: RefreshCw },
    { id: 'payments', label: 'Payments', icon: IndianRupee },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
    { id: 'analytics', label: 'Analytics', icon: TrendingUp },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch (e) {
      console.error('Logout error', e);
    }
    setUser(null);
    navigate('/login', { replace: true });
  };

  const navContent = (isMobile = false) => (
    <>
      <nav className={`flex-1 ${isMobile ? 'px-3' : 'px-4'} space-y-1 overflow-y-auto`}>
        {navItems.map((item) => {
          const isActive = currentRoute === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              onClick={() => {
                onNavigate(item.id);
                if (isMobile) onCloseMobile?.();
              }}
              className={`w-full flex items-center gap-3 px-4 py-3 min-h-[44px] text-left font-mono text-xs uppercase tracking-widest transition-colors ${
                isActive 
                  ? 'bg-forest text-paper font-semibold' 
                  : 'text-grid hover:bg-forest/5'
              }`}
            >
              <Icon size={16} className="shrink-0" />
              <span>{item.label}</span>
              {item.id === 'renewals' && renewalAttentionCount > 0 && (
                <span className={`ml-auto px-1.5 py-0.5 text-[10px] font-mono rounded font-bold ${
                  isActive ? 'bg-paper text-forest' : 'bg-coral/15 text-coral'
                }`}>
                  {renewalAttentionCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-hairline mt-auto">
        <div className="flex items-center gap-3 mb-3 px-2">
          <div className="w-8 h-8 bg-forest text-paper flex items-center justify-center font-mono text-xs font-semibold shrink-0">
            {user?.email?.[0].toUpperCase() || 'A'}
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-mono text-[10px] uppercase truncate text-forest font-semibold">ADMIN USER</p>
            <p className="font-mono text-[9px] lowercase truncate text-grid" title={user?.email}>{user?.email || 'admin@ironparadise.com'}</p>
          </div>
        </div>
        <button 
          onClick={() => {
            handleLogout();
            if (isMobile) onCloseMobile?.();
          }}
          className="w-full flex items-center gap-3 px-2 py-2.5 min-h-[44px] text-left font-mono text-xs uppercase tracking-wider text-grid hover:text-coral transition-colors"
        >
          <LogOut size={16} className="shrink-0" />
          Logout
        </button>
      </div>
    </>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden xl:flex w-64 h-screen border-r border-hairline bg-paper flex-col shrink-0">
        <div className="p-6 pb-8">
          <h1 className="font-display font-bold text-2xl tracking-tight leading-none text-forest">
            {gym?.name?.toUpperCase() || 'GYM MANAGEMENT'}
            <span className="block text-sm font-mono mt-1 opacity-70">ADMIN</span>
          </h1>
        </div>
        {navContent(false)}
      </aside>

      {/* Mobile Drawer Overlay */}
      {isOpenMobile && (
        <div className="xl:hidden fixed inset-0 z-50 flex animate-in fade-in duration-200">
          {/* Backdrop */}
          <div 
            className="fixed inset-0 bg-forest/50 backdrop-blur-sm"
            onClick={onCloseMobile}
            aria-hidden="true"
          />

          {/* Drawer Menu */}
          <div 
            className="relative w-[82vw] max-w-[300px] bg-paper border-r border-hairline h-full flex flex-col shadow-2xl z-10 animate-in slide-in-from-left duration-200"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation Menu"
          >
            <div className="p-4 border-b border-hairline flex items-center justify-between">
              <div>
                <h1 className="font-display font-bold text-lg tracking-tight leading-none text-forest">
                  {gym?.name?.toUpperCase() || 'IRON PARADISE'}
                </h1>
                <span className="block text-[9px] font-mono mt-0.5 text-grid tracking-widest uppercase">ADMIN</span>
              </div>
              <button
                type="button"
                onClick={onCloseMobile}
                className="w-11 h-11 min-w-[44px] min-h-[44px] -mr-2 text-grid hover:text-forest flex items-center justify-center transition-colors focus:outline-none"
                aria-label="Close navigation menu"
              >
                <X size={18} />
              </button>
            </div>
            {navContent(true)}
          </div>
        </div>
      )}
    </>
  );
};
