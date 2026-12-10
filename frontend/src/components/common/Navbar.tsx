import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ShieldAlert,
  Sun,
  Moon,
  LogOut,
  MessageSquare,
  FileText,
  BarChart3,
  User as UserIcon,
  Router,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';

export const Navbar: React.FC = () => {
  const { user, logout } = useAuth();
  const { theme, toggleTheme, showToast } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    showToast('Đã đăng xuất khỏi hệ thống.', 'info');
    navigate('/login');
  };

  const isActivePath = (path: string) => location.pathname.startsWith(path);

  return (
    <header className="h-16 w-full bg-slate-900 dark:bg-[#090d16] border-b border-slate-800 dark:border-slate-800/80 text-white px-3 sm:px-5 lg:px-6 flex items-center justify-between shrink-0 z-40 shadow-sm transition-colors">
      {/* Left: Brand & Navigation */}
      <div className="flex items-center gap-4 sm:gap-6">
        <Link to="/chat" className="flex items-center gap-2.5 group">
          <div className="w-9 h-9 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center shadow-inner group-hover:scale-105 transition-transform">
            <Router className="w-5 h-5 text-sky-400" />
          </div>
          <div>
            <span className="font-extrabold tracking-tight text-base sm:text-lg block leading-none text-white">
              CISCO <span className="text-sky-400">RAG</span>
            </span>
            <span className="text-[10px] sm:text-[11px] text-slate-400 block leading-tight mt-0.5">
              Network AI Assistant
            </span>
          </div>
        </Link>

        {user && (
          <nav className="hidden md:flex items-center gap-1.5 ml-2">
            <Link
              to="/chat"
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition ${
                isActivePath('/chat')
                  ? 'bg-sky-600 text-white shadow-sm font-semibold'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Workspace Tra cứu & Sự cố</span>
            </Link>

            {user.role === 'ADMIN' && (
              <>
                <Link
                  to="/documents"
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition ${
                    isActivePath('/documents')
                      ? 'bg-sky-600 text-white shadow-sm font-semibold'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  <span>Kho Tài liệu PDF</span>
                </Link>

                <Link
                  to="/admin"
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition ${
                    isActivePath('/admin')
                      ? 'bg-sky-600 text-white shadow-sm font-semibold'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
                  }`}
                >
                  <BarChart3 className="w-4 h-4" />
                  <span>Thống kê & Quản trị</span>
                </Link>
              </>
            )}
          </nav>
        )}
      </div>

      {/* Right: Online Status, Theme Toggle, Profile & Logout & Mobile Toggle */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Theme Toggle */}
        <button
          onClick={toggleTheme}
          title={theme === 'light' ? 'Chuyển sang Dark Mode' : 'Chuyển sang Light Mode'}
          className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/60 transition text-slate-300 hover:text-white"
        >
          {theme === 'light' ? (
            <Moon className="w-4 h-4 text-sky-300" />
          ) : (
            <Sun className="w-4 h-4 text-amber-300" />
          )}
        </button>

        {user && (
          <>
            {/* User Info Badge */}
            <div className="hidden sm:flex items-center gap-2.5 bg-slate-800/70 border border-slate-700/60 px-3 py-1.5 rounded-xl">
              <div className="relative">
                <div className="w-7 h-7 rounded-full bg-sky-500/20 border border-sky-400/30 flex items-center justify-center">
                  <UserIcon className="w-3.5 h-3.5 text-sky-300" />
                </div>
                <span
                  title="Trạng thái trực tuyến (Online)"
                  className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-slate-900"
                />
              </div>
              <div className="text-left">
                <div className="text-xs font-semibold leading-tight flex items-center gap-1.5">
                  <span className="truncate max-w-[110px] lg:max-w-[150px]">{user.full_name}</span>
                  <span className="px-1.5 py-0.2 text-[10px] rounded bg-sky-500/20 text-sky-300 font-bold border border-sky-500/30">
                    {user.role}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 leading-tight truncate max-w-[130px] lg:max-w-[180px]">
                  {user.email}
                </div>
              </div>
            </div>

            {/* Logout Button */}
            <button
              onClick={handleLogout}
              title="Đăng xuất"
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-slate-800/80 hover:bg-rose-500/20 hover:text-rose-300 border border-slate-700/60 hover:border-rose-500/40 text-slate-300 text-xs font-semibold transition"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden md:inline">Đăng xuất</span>
            </button>

            {/* Mobile Menu Hamburger */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              className="md:hidden p-2 rounded-xl bg-slate-800/80 border border-slate-700/60 text-slate-300 hover:text-white"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </>
        )}

        {!user && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <ShieldAlert className="w-4 h-4 text-sky-400" />
            <span className="hidden sm:inline">Cisco IOS Security Verified</span>
          </div>
        )}
      </div>

      {/* Mobile Nav Drawer Dropdown */}
      {mobileMenuOpen && user && (
        <div className="md:hidden absolute top-16 left-0 right-0 bg-slate-900/98 dark:bg-[#090d16]/98 border-b border-slate-800 shadow-2xl p-4 space-y-2 z-50 backdrop-blur-md">
          <div className="pb-3 mb-2 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-sky-500/20 border border-sky-400/30 flex items-center justify-center">
                <UserIcon className="w-4 h-4 text-sky-300" />
              </div>
              <div>
                <div className="text-xs font-bold text-white">{user.full_name}</div>
                <div className="text-[11px] text-slate-400">{user.email}</div>
              </div>
            </div>
            <span className="px-2 py-0.5 text-[10px] rounded bg-sky-500/20 text-sky-300 font-bold border border-sky-500/30">
              {user.role}
            </span>
          </div>

          <Link
            to="/chat"
            onClick={() => setMobileMenuOpen(false)}
            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
              isActivePath('/chat') ? 'bg-sky-600 text-white font-semibold' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <MessageSquare className="w-4 h-4 text-sky-400" />
            <span>Workspace Tra cứu & Sự cố</span>
          </Link>

          {user.role === 'ADMIN' && (
            <>
              <Link
                to="/documents"
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                  isActivePath('/documents') ? 'bg-sky-600 text-white font-semibold' : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <FileText className="w-4 h-4 text-emerald-400" />
                <span>Kho Tài liệu PDF</span>
              </Link>

              <Link
                to="/admin"
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                  isActivePath('/admin') ? 'bg-sky-600 text-white font-semibold' : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <BarChart3 className="w-4 h-4 text-amber-400" />
                <span>Thống kê & Quản trị</span>
              </Link>
            </>
          )}

          <button
            onClick={() => {
              setMobileMenuOpen(false);
              handleLogout();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium text-rose-300 hover:bg-rose-500/20 transition pt-2"
          >
            <LogOut className="w-4 h-4" />
            <span>Đăng xuất tài khoản</span>
          </button>
        </div>
      )}
    </header>
  );
};

