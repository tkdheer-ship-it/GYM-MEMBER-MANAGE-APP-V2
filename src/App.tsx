/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { AppProvider } from './store';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { Sidebar } from './components/Sidebar';
import { Dashboard } from './pages/Dashboard';
import { Members } from './pages/Members';
import { Renewals } from './pages/Renewals';
import { Payments } from './pages/Payments';
import { Reports } from './pages/Reports';
import { Analytics } from './pages/Analytics';
import { Messages } from './pages/Messages';
import { Settings } from './pages/Settings';
import { Login } from './pages/Login';
import { Register } from './pages/Register';
import { VerifyEmail } from './pages/VerifyEmail';
import { SuperAdmin } from './pages/SuperAdmin';
import { SuperAdminAuditLogs } from './pages/SuperAdminAuditLogs';
import { SuperAdminGymDetails } from './pages/SuperAdminGymDetails';
import { PrivacyPolicy } from './pages/PrivacyPolicy';
import { Terms } from './pages/Terms';
import { DataDeletion } from './pages/DataDeletion';
import { ProtectedRoute } from './components/ProtectedRoute';
import { BottomNav } from './components/BottomNav';
import { MemberDetailsDrawer } from './components/MemberDetailsDrawer';
import { useAppStore } from './store';

// Create a layout component that includes the responsive sidebar and mobile header
const MainLayout = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { gym, user } = useAuth();
  const { selectedMemberDetail, closeMemberDetail } = useAppStore();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Strip leading slash for the sidebar currentRoute prop
  const currentRoute = location.pathname.substring(1) || 'dashboard';

  const handleNavigate = (route: string) => {
    navigate(`/${route}`);
    setMobileMenuOpen(false);
  };

  return (
    <div className="flex h-screen w-full bg-paper overflow-hidden text-forest">
      <Sidebar 
        currentRoute={currentRoute} 
        onNavigate={handleNavigate}
        isOpenMobile={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />
      
      <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden relative">
        {/* Mobile / Tablet Top Header Bar */}
        <header className="xl:hidden sticky top-0 flex items-center justify-between h-14 min-h-[56px] px-4 border-b border-hairline bg-paper z-30 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 -ml-2 text-forest hover:bg-forest/5 flex items-center justify-center transition-colors focus:outline-none cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu size={20} />
            </button>
            <div className="min-w-0">
              <h1 className="font-display font-bold text-base sm:text-lg tracking-tight leading-none text-forest truncate max-w-[180px] sm:max-w-xs">
                {gym?.name?.toUpperCase() || 'IRON PARADISE'}
              </h1>
              <span className="block text-[9px] font-mono mt-0.5 text-grid/80 tracking-widest leading-none">ADMIN</span>
            </div>
          </div>
          <div className="w-8 h-8 min-w-[32px] min-h-[32px] bg-forest text-paper flex items-center justify-center font-mono text-xs font-semibold shrink-0" title={user?.email || ''}>
            {user?.email?.[0].toUpperCase() || 'A'}
          </div>
        </header>

        {/* Global Page Content Container with padding-bottom for bottom navigation on mobile */}
        <main className="flex-1 h-full overflow-y-auto overflow-x-hidden px-4 py-5 pb-24 sm:px-4 md:px-5 sm:py-5 sm:pb-24 xl:p-10 xl:pb-10 w-full min-w-0">
          <div className="max-w-6xl mx-auto w-full min-w-0">
            <Routes>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/members" element={<Members />} />
              <Route path="/renewals" element={<Renewals />} />
              <Route path="/payments" element={<Payments />} />
              <Route path="/reports" element={<Reports />} />
              <Route path="/analytics" element={<Analytics />} />
              <Route path="/messages" element={<Messages />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </div>
        </main>

        {/* Fixed Mobile Bottom Navigation */}
        <BottomNav />

        {/* Global Authoritative Member Details Drawer */}
        <MemberDetailsDrawer 
          member={selectedMemberDetail} 
          onClose={closeMemberDetail} 
        />
      </div>
    </div>
  );
};

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/privacy-policy" element={<PrivacyPolicy />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/data-deletion" element={<DataDeletion />} />
            
            <Route element={<ProtectedRoute allowedRoles={['super_admin']} />}>
              <Route path="/super-admin" element={<SuperAdmin />} />
              <Route path="/super-admin/audit-logs" element={<SuperAdminAuditLogs />} />
              <Route path="/super-admin/gyms/:id" element={<SuperAdminGymDetails />} />
            </Route>

            <Route element={<ProtectedRoute allowedRoles={['admin']} />}>
              <Route path="/*" element={<MainLayout />} />
            </Route>
          </Routes>
        </AppProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
