import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Shield, FileText, Trash2, ArrowLeft, ExternalLink, AlertCircle } from 'lucide-react';

interface PublicLegalLayoutProps {
  title: string;
  subtitle: string;
  lastUpdated: string;
  children: React.ReactNode;
}

export const PublicLegalLayout: React.FC<PublicLegalLayoutProps> = ({
  title,
  subtitle,
  lastUpdated,
  children,
}) => {
  const location = useLocation();

  const navLinks = [
    { path: '/privacy-policy', label: 'Privacy Policy', icon: Shield },
    { path: '/terms', label: 'Terms of Service', icon: FileText },
    { path: '/data-deletion', label: 'Data Deletion', icon: Trash2 },
  ];

  return (
    <div className="min-h-screen w-full bg-paper text-forest flex flex-col">
      {/* Top Navigation Bar */}
      <header className="w-full border-b border-hairline bg-paper/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link to="/login" className="flex items-center gap-2 group">
              <span className="font-display font-bold text-xl tracking-tight text-forest group-hover:opacity-80 transition-opacity">
                IRON PARADISE
              </span>
              <span className="font-mono text-[10px] uppercase tracking-widest text-grid px-2 py-0.5 border border-hairline rounded">
                LEGAL
              </span>
            </Link>
          </div>

          <nav className="hidden sm:flex items-center gap-6">
            {navLinks.map((link) => {
              const Icon = link.icon;
              const isActive = location.pathname === link.path;
              return (
                <Link
                  key={link.path}
                  to={link.path}
                  className={`flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider py-1 border-b-2 transition-colors ${
                    isActive
                      ? 'border-forest text-forest font-semibold'
                      : 'border-transparent text-forest/60 hover:text-forest'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <Link
            to="/login"
            className="flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider px-3 py-1.5 border border-forest text-forest hover:bg-forest hover:text-paper transition-all"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Admin Login</span>
          </Link>
        </div>

        {/* Mobile Navigation */}
        <div className="sm:hidden flex items-center justify-around border-t border-hairline py-2 px-2 bg-paper/95">
          {navLinks.map((link) => {
            const Icon = link.icon;
            const isActive = location.pathname === link.path;
            return (
              <Link
                key={link.path}
                to={link.path}
                className={`flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider py-1 px-2 ${
                  isActive
                    ? 'text-forest font-semibold underline'
                    : 'text-forest/60'
                }`}
              >
                <Icon className="w-3 h-3" />
                {link.label}
              </Link>
            );
          })}
        </div>
      </header>

      {/* Hero Header */}
      <section className="border-b border-hairline py-12 px-4 sm:px-6 lg:px-8 bg-paper">
        <div className="max-w-4xl mx-auto">
          <div className="flex items-center gap-2 mb-3">
            <span className="font-mono text-xs uppercase tracking-widest text-grid">
              Public Legal Center
            </span>
            <span className="text-grid/40">•</span>
            <span className="font-mono text-xs text-grid">Last Updated: {lastUpdated}</span>
          </div>
          <h1 className="font-display font-bold text-3xl sm:text-4xl lg:text-5xl text-forest tracking-tight">
            {title}
          </h1>
          <p className="mt-4 text-forest/80 font-body text-base sm:text-lg max-w-2xl leading-relaxed">
            {subtitle}
          </p>
        </div>
      </section>

      {/* Main Content Area */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12">
        <article className="space-y-10 font-body leading-relaxed text-forest/90">
          {children}
        </article>
      </main>

      {/* Review Callout & Footer */}
      <footer className="border-t border-hairline bg-paper/60 py-10 px-4 sm:px-6 lg:px-8 mt-12">
        <div className="max-w-4xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-6">
          <div>
            <div className="font-display font-bold text-base text-forest">IRON PARADISE GYM MANAGEMENT</div>
            <p className="font-mono text-xs text-grid mt-1">
              Cloud Gym Operations, Subscriptions & Automated Member Messaging
            </p>
            <p className="font-mono text-[11px] text-grid/70 mt-2">
              © {new Date().getFullYear()} Iron Paradise. All rights reserved.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
            <Link to="/privacy-policy" className="text-forest/70 hover:text-forest underline">
              Privacy Policy
            </Link>
            <span className="text-grid/30">•</span>
            <Link to="/terms" className="text-forest/70 hover:text-forest underline">
              Terms of Service
            </Link>
            <span className="text-grid/30">•</span>
            <Link to="/data-deletion" className="text-forest/70 hover:text-forest underline">
              Data Deletion
            </Link>
            <span className="text-grid/30">•</span>
            <Link to="/login" className="text-forest/70 hover:text-forest underline">
              Staff Portal
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
};
