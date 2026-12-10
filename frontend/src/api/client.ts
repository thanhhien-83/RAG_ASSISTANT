import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || '/api';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 120000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = localStorage.getItem('cisco_rag_token');
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error: AxiosError) => Promise.reject(error),
);

apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError<{ message?: string | string[] }>) => {
    const status = error.response?.status;
    const url = error.config?.url || '';

    // Nếu token hết hạn (401) ở các API không phải trang login
    if (status === 401 && !url.includes('/auth/login')) {
      localStorage.removeItem('cisco_rag_token');
      localStorage.removeItem('cisco_rag_user');
      window.dispatchEvent(
        new CustomEvent('cisco-toast', {
          detail: {
            type: 'error',
            text: 'Phiên đăng nhập đã hết hạn (401). Vui lòng đăng nhập lại.',
          },
        }),
      );
    }

    return Promise.reject(error);
  },
);

