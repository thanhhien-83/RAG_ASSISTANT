import React, { useEffect, useState } from 'react';
import { AxiosError } from 'axios';
import { useAuth } from '../../context/AuthContext';
import { authApi } from '../../api/auth.api';
import { User } from '../../types';

const DEFAULT_GOOGLE_CLIENT_ID =
  '224420827928-gp0mcj8qg0e0ql68hged9m5u2t2oii3f.apps.googleusercontent.com';

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            prompt?: string;
            callback: (response: GoogleTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GoogleTokenClient;
        };
      };
    };
  }
}

interface GoogleOAuthButtonProps {
  label?: string;
  disabled?: boolean;
  className?: string;
  onSuccess: (user: User) => void;
  onLocked?: (message: string) => void;
  onError: (message: string) => void;
}

function loadGoogleGsiScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) {
      resolve();
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="accounts.google.com/gsi/client"]',
    );
    if (existing) {
      const checkInterval = window.setInterval(() => {
        if (window.google?.accounts?.oauth2) {
          window.clearInterval(checkInterval);
          resolve();
        }
      }, 150);
      window.setTimeout(() => {
        window.clearInterval(checkInterval);
        if (window.google?.accounts?.oauth2) {
          resolve();
        } else {
          reject(new Error('Không thể tải thư viện Google OAuth 2.0.'));
        }
      }, 8000);
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(new Error('Không thể kết nối tới máy chủ Google Identity Services.'));
    document.head.appendChild(script);
  });
}

export const GoogleOAuthButton: React.FC<GoogleOAuthButtonProps> = ({
  label = 'Tiếp tục với tài khoản Google',
  disabled = false,
  className,
  onSuccess,
  onLocked,
  onError,
}) => {
  const { googleLogin } = useAuth();
  const [clientId, setClientId] = useState<string>(
    import.meta.env.VITE_GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID,
  );
  const [oauthBusy, setOauthBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    authApi
      .getGoogleConfig()
      .then((cfg) => {
        if (mounted && cfg?.client_id) {
          setClientId(cfg.client_id);
        }
      })
      .catch(() => {
        // Giữ nguyên Client ID mặc định nếu chưa tải được từ API
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleGoogleOAuthClick = async () => {
    setOauthBusy(true);
    try {
      await loadGoogleGsiScript();

      const oauth2 = window.google?.accounts?.oauth2;
      if (!oauth2) {
        setOauthBusy(false);
        onError(
          'Trình duyệt chặn thư viện Google OAuth 2.0 (accounts.google.com). Vui lòng tắt chặn quảng cáo/cookie và thử lại.',
        );
        return;
      }

      const tokenClient = oauth2.initTokenClient({
        client_id: clientId,
        scope: 'openid email profile',
        prompt: 'select_account',
        callback: async (tokenResponse: GoogleTokenResponse) => {
          if (tokenResponse.error || !tokenResponse.access_token) {
            setOauthBusy(false);
            if (tokenResponse.error !== 'access_denied') {
              onError(
                tokenResponse.error_description ||
                  `Xác thực Google bị hủy (${tokenResponse.error || 'NO_TOKEN'}).`,
              );
            }
            return;
          }

          try {
            const loggedUser = await googleLogin({
              accessToken: tokenResponse.access_token,
            });
            onSuccess(loggedUser);
          } catch (err) {
            const axiosErr = err as AxiosError<{ message?: string }>;
            if (axiosErr.response?.status === 403 && onLocked) {
              onLocked(
                'Tài khoản của bạn đã bị Quản trị viên vô hiệu hóa (is_active = false)',
              );
            } else {
              onError(
                axiosErr.response?.data?.message ||
                  'Xác thực Google OAuth 2.0 thất bại. Vui lòng kiểm tra cấu hình Google Cloud Console.',
              );
            }
          } finally {
            setOauthBusy(false);
          }
        },
        error_callback: (err) => {
          setOauthBusy(false);
          if (err?.type === 'popup_closed') {
            return;
          }
          if (err?.type === 'popup_failed_to_open') {
            onError(
              'Trình duyệt đã chặn cửa sổ bật lên (Popup). Vui lòng cho phép Popup cho trang này.',
            );
            return;
          }
          onError(
            err?.message ||
              'Không thể mở hộp thoại đăng nhập Google OAuth 2.0.',
          );
        },
      });

      tokenClient.requestAccessToken({ prompt: 'select_account' });
    } catch (e: any) {
      setOauthBusy(false);
      onError(e?.message || 'Lỗi khởi tạo Google OAuth 2.0.');
    }
  };

  return (
    <button
      type="button"
      disabled={disabled || oauthBusy}
      onClick={handleGoogleOAuthClick}
      className={
        className ||
        'w-full flex items-center justify-center gap-3 py-2.5 px-4 rounded-xl text-sm font-semibold bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600 shadow-sm transition disabled:opacity-60'
      }
    >
      {/* Biểu tượng Google chuẩn 4 màu */}
      <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
        />
        <path
          fill="#FBBC05"
          d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.13-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
        />
      </svg>
      <span>
        {oauthBusy ? 'Đang xác thực với Google...' : label}
      </span>
    </button>
  );
};

