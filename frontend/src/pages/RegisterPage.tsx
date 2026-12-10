import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  User as UserIcon,
  Mail,
  Lock,
  BadgeCheck,
  ArrowRight,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { AxiosError } from 'axios';
import { GoogleOAuthButton } from '../components/common/GoogleOAuthButton';
import { AuthHeroGraphic } from '../components/auth/AuthHeroGraphic';

export const RegisterPage: React.FC = () => {
  const { register } = useAuth();
  const { showToast } = useTheme();
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);

    try {
      await register({
        username: username.trim(),
        email: email.trim(),
        full_name: fullName.trim(),
        password,
      });
      showToast(
        'Đăng ký tài khoản thành công! Vui lòng đăng nhập.',
        'success',
      );
      navigate('/login');
    } catch (err) {
      const axiosErr = err as AxiosError<{ message?: string }>;
      setErrorMessage(
        axiosErr.response?.data?.message ||
          'Không thể đăng ký tài khoản. Tên đăng nhập hoặc email có thể đã tồn tại.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-[calc(100vh-4rem)] w-full bg-gradient-to-br from-slate-950 via-[#070d1a] to-slate-950 text-slate-100 relative overflow-hidden">
      {/* Vòng ánh sáng khuếch tán nền công nghệ (Ambient Background Glows) */}
      <div className="absolute top-0 left-1/4 w-[500px] h-[500px] bg-sky-500/10 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-0 right-1/4 w-[500px] h-[500px] bg-cyan-500/10 rounded-full blur-[120px] pointer-events-none" />

      {/* 1. KHỐI TRÁI: ROBOT AI LỤC LỌI ĐỐNG TÀI LIỆU & LOGO ĐỘNG BẮT MẮT */}
      <div className="lg:w-1/2 p-6 sm:p-10 lg:p-14 flex flex-col justify-between relative shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800/60">
        <AuthHeroGraphic />
      </div>

      {/* 2. KHỐI PHẢI: FORM ĐĂNG KÝ THIẾT KẾ FROSTED GLASSMOPRHISM HÒA QUYỆN THEME */}
      <div className="lg:w-1/2 flex items-center justify-center p-6 sm:p-10 lg:p-14 relative z-10">
        <div className="w-full max-w-md bg-slate-900/50 backdrop-blur-2xl border border-slate-700/50 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.6)] rounded-3xl p-6 sm:p-8 space-y-5 relative">
          {/* Thanh chuyển đổi mềm mại giữa Đăng nhập / Đăng ký */}
          <div className="flex p-1 rounded-2xl bg-slate-950/70 border border-slate-800/80">
            <Link
              to="/login"
              className="flex-1 py-2.5 text-center text-xs font-medium rounded-xl text-slate-400 hover:text-white transition"
            >
              Đăng nhập
            </Link>
            <Link
              to="/register"
              className="flex-1 py-2.5 text-center text-xs font-bold rounded-xl bg-gradient-to-r from-sky-600 to-sky-500 text-white shadow-md shadow-sky-600/30 transition"
            >
              Đăng ký Kỹ sư Mới
            </Link>
          </div>

          <div>
            <h2 className="text-2xl font-bold text-white tracking-tight">
              Tạo tài khoản Kỹ sư
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Điền các thông số bên dưới để kích hoạt tài khoản truy cập
            </p>
          </div>

          {/* Banner thông báo lỗi */}
          {errorMessage && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-medium">
              {errorMessage}
            </div>
          )}

          {/* Form đăng ký với các input bo cong mềm mại */}
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Họ và tên Kỹ sư
              </label>
              <div className="relative">
                <BadgeCheck className="w-4 h-4 text-slate-400 absolute left-4 top-3.5" />
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nguyễn Văn A"
                  className="w-full pl-11 pr-4 py-3 rounded-2xl text-sm bg-slate-950/60 border border-slate-700/70 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-500/20 transition duration-200"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Tên đăng nhập (Username)
              </label>
              <div className="relative">
                <UserIcon className="w-4 h-4 text-slate-400 absolute left-4 top-3.5" />
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="cisco_engineer01"
                  className="w-full pl-11 pr-4 py-3 rounded-2xl text-sm bg-slate-950/60 border border-slate-700/70 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-500/20 transition duration-200"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Địa chỉ Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-4 top-3.5" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="engineer@cisco.local"
                  className="w-full pl-11 pr-4 py-3 rounded-2xl text-sm bg-slate-950/60 border border-slate-700/70 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-500/20 transition duration-200"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Mật khẩu
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-4 top-3.5" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Tối thiểu 6 ký tự..."
                  className="w-full pl-11 pr-11 py-3 rounded-2xl text-sm bg-slate-950/60 border border-slate-700/70 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-500/20 transition duration-200"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-3.5 top-3 text-slate-400 hover:text-slate-200 transition"
                  title={showPassword ? 'Ẩn mật khẩu' : 'Hiển thị mật khẩu'}
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 py-3.5 px-5 rounded-2xl text-sm font-bold bg-gradient-to-r from-sky-500 via-sky-600 to-cyan-500 hover:from-sky-400 hover:to-cyan-400 text-white shadow-lg shadow-sky-500/25 transition duration-200 transform active:scale-[0.98] disabled:opacity-50 mt-1"
            >
              <span>
                {submitting ? 'Đang tạo tài khoản...' : 'Hoàn tất Đăng ký & Bắt đầu'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {/* Dòng kẻ ngăn cách */}
          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-800" />
            <span className="shrink-0 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Hoặc đăng ký nhanh với
            </span>
            <div className="flex-grow border-t border-slate-800" />
          </div>

          {/* Nút đăng nhập Google OAuth 2.0 bo cong mềm mại */}
          <GoogleOAuthButton
            label="Tiếp tục với tài khoản Google"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-3 py-3 px-4 rounded-2xl text-xs font-semibold bg-slate-950/60 hover:bg-slate-800/80 text-slate-200 border border-slate-700/60 hover:border-slate-600 shadow-sm transition active:scale-[0.99] disabled:opacity-50"
            onSuccess={(loggedUser) => {
              showToast(
                `Đăng nhập Google thành công (${loggedUser.email})!`,
                'success',
              );
              navigate('/chat');
            }}
            onLocked={(msg) => setErrorMessage(msg)}
            onError={(msg) => setErrorMessage(msg)}
          />

          <div className="pt-2 text-center text-xs text-slate-400">
            Đã có tài khoản kỹ sư?{' '}
            <Link
              to="/login"
              className="font-bold text-sky-400 hover:text-sky-300 hover:underline transition"
            >
              Quay lại Đăng nhập ngay
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
