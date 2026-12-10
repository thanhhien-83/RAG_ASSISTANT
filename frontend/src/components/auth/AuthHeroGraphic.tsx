import React from 'react';
import {
  FileText,
  Search,
  Sparkles,
  CheckCircle2,
  Terminal,
  Cpu,
  Layers,
} from 'lucide-react';

export const AuthHeroGraphic: React.FC = () => {
  return (
    <div className="flex flex-col justify-between h-full relative z-10 space-y-6">
      {/* Top Header & Brand Tagline */}
      <div className="space-y-4">
        <div>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-white leading-tight">
            CISCO RAG <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-400 to-cyan-300">ASSISTANT</span>
          </h1>
          <p className="text-sm sm:text-base text-slate-300 font-medium mt-1.5 max-w-lg">
            Trợ lý quản trị mạng hỗ trợ tra cứu cấu hình và sự cố
          </p>
        </div>

        {/* 3 Sleek Compact Pills (No walls of text!) */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-semibold bg-white/5 border border-white/10 text-slate-200">
            <Cpu className="w-3.5 h-3.5 text-sky-400" />
            <span>Véc-tơ FAISS</span>
          </span>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-semibold bg-white/5 border border-white/10 text-slate-200">
            <FileText className="w-3.5 h-3.5 text-amber-400" />
            <span>Đối soát tài liệu Gốc</span>
          </span>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-semibold bg-white/5 border border-white/10 text-slate-200">
            <Layers className="w-3.5 h-3.5 text-emerald-400" />
            <span>Chẩn đoán sự cố</span>
          </span>
        </div>
      </div>

      {/* CENTERPIECE: Robot AI Đang Lục Lọi Đống Tài Liệu Mạng */}
      <div className="relative w-full max-w-[480px] h-[340px] sm:h-[380px] mx-auto flex items-center justify-center my-auto">
        {/* Quầng sáng Neon Aura sau lưng Robot */}
        <div className="absolute w-72 h-72 bg-gradient-to-tr from-sky-600/30 via-cyan-500/20 to-transparent rounded-full blur-3xl animate-pulse-glow pointer-events-none" />

        {/* 1. LỚP ĐỐNG TÀI LIỆU DƯỚI (Stacked Document Pile) */}
        {/* Tài liệu 1: Góc trái nghiêng */}
        <div className="absolute bottom-4 left-4 sm:left-8 w-44 sm:w-48 h-32 rounded-2xl bg-slate-900/90 border border-slate-700/80 shadow-xl -rotate-12 p-3 space-y-2 backdrop-blur-md transition-transform duration-300 hover:rotate-0">
          <div className="flex items-center justify-between">
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/20 text-rose-300 font-mono">
              PDF
            </span>
            <span className="text-[10px] text-slate-400 font-mono">BGP_Route.pdf</span>
          </div>
          <div className="space-y-1.5">
            <div className="h-1.5 bg-slate-700/80 rounded w-5/6" />
            <div className="h-1.5 bg-slate-700/60 rounded w-4/6" />
            <div className="h-1.5 bg-amber-400/40 rounded w-full" />
            <div className="h-1.5 bg-slate-700/60 rounded w-3/6" />
          </div>
        </div>

        {/* Tài liệu 2: Góc phải nghiêng */}
        <div className="absolute bottom-6 right-4 sm:right-8 w-48 sm:w-52 h-34 rounded-2xl bg-slate-900/90 border border-slate-700/80 shadow-xl rotate-6 p-3 space-y-2 backdrop-blur-md transition-transform duration-300 hover:rotate-0">
          <div className="flex items-center justify-between">
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-sky-500/20 text-sky-300 font-mono">
              PDF
            </span>
            <span className="text-[10px] text-slate-400 font-mono">VLAN_Trunk.pdf</span>
          </div>
          <div className="space-y-1.5">
            <div className="h-1.5 bg-slate-700/80 rounded w-full" />
            <div className="h-1.5 bg-emerald-400/40 rounded w-4/5" />
            <div className="h-1.5 bg-slate-700/60 rounded w-3/5" />
          </div>
        </div>

        {/* Tài liệu 3: Tài liệu chính giữa đang được rà quét (Active Open Document) */}
        <div className="absolute bottom-10 z-10 w-60 sm:w-68 h-40 rounded-2xl bg-slate-900 border-2 border-sky-400/50 shadow-2xl p-3.5 space-y-2.5 backdrop-blur-xl">
          {/* Header tài liệu */}
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div className="flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-sky-400" />
              <span className="text-xs font-bold text-white font-mono truncate max-w-[140px]">
                Lab_Tong_Hop_CCNA.pdf
              </span>
            </div>
            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-bold font-mono">
              Trang 142
            </span>
          </div>

          {/* Dòng chữ và đoạn được highlight */}
          <div className="space-y-1.5 font-mono text-[10px]">
            <div className="h-2 bg-slate-800 rounded w-11/12" />
            <div className="p-1 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] leading-tight">
              ✦ Highlight: MTU Mismatch detected on G0/0
            </div>
            <div className="h-2 bg-slate-800 rounded w-4/5" />
            <div className="h-2 bg-slate-800 rounded w-2/3" />
          </div>

          {/* Tia laser quét quang học chuyển động qua lại */}
          <div className="absolute left-2 right-2 h-0.5 bg-gradient-to-r from-transparent via-cyan-400 to-transparent shadow-[0_0_12px_#38bdf8] animate-scan-beam pointer-events-none" />
        </div>

        {/* 2. CON ROBOT AI ĐANG LỤC LỌI & SOI TÀI LIỆU (Animated Robot) */}
        <div className="absolute top-2 sm:top-4 z-20 flex flex-col items-center animate-robot-bob">
          <div className="relative">
            {/* SVG Robot Chi Tiết & Đáng Yêu */}
            <svg
              className="w-28 h-28 sm:w-32 sm:h-32 drop-shadow-[0_12px_24px_rgba(2,132,199,0.4)]"
              viewBox="0 0 120 120"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              {/* Ăng-ten phát tín hiệu */}
              <line x1="60" y1="20" x2="60" y2="30" stroke="#38bdf8" strokeWidth="3" strokeLinecap="round" />
              <circle cx="60" cy="18" r="5" fill="#f59e0b" className="animate-ping" opacity="0.8" />
              <circle cx="60" cy="18" r="5" fill="#f59e0b" />

              {/* Tai nghe / Cổng kết nối 2 bên */}
              <rect x="23" y="44" width="6" height="16" rx="3" fill="#0284c7" />
              <rect x="91" y="44" width="6" height="16" rx="3" fill="#0284c7" />

              {/* Đầu Robot */}
              <rect
                x="26"
                y="30"
                width="68"
                height="44"
                rx="16"
                fill="url(#headGradient)"
                stroke="#38bdf8"
                strokeWidth="2.5"
              />

              {/* Màn hình Visor kính đen bo tròn */}
              <rect x="34" y="38" width="52" height="26" rx="10" fill="#030712" stroke="#1e293b" strokeWidth="1.5" />

              {/* Hai mắt số Cyan chớp sáng nhìn xuống tài liệu */}
              <ellipse cx="48" cy="51" rx="6" ry="7" fill="#38bdf8">
                <animate attributeName="ry" values="7;1;7" dur="3.5s" repeatCount="indefinite" />
              </ellipse>
              <circle cx="46" cy="49" r="2" fill="#ffffff" />

              <ellipse cx="72" cy="51" rx="6" ry="7" fill="#38bdf8">
                <animate attributeName="ry" values="7;1;7" dur="3.5s" repeatCount="indefinite" />
              </ellipse>
              <circle cx="70" cy="49" r="2" fill="#ffffff" />

              {/* Cổ kết nối */}
              <rect x="52" y="74" width="16" height="6" rx="2" fill="#64748b" />

              {/* Thân Robot */}
              <rect
                x="32"
                y="78"
                width="56"
                height="34"
                rx="12"
                fill="url(#bodyGradient)"
                stroke="#38bdf8"
                strokeWidth="2"
              />

              {/* Lõi Năng Lượng Tech Core ở ngực */}
              <circle cx="60" cy="94" r="8" fill="#0369a1" stroke="#38bdf8" strokeWidth="2" />
              <path d="M57 94L63 94M60 91L60 97" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" />

              {/* Cánh tay trái cầm kính lúp soi tài liệu */}
              <path
                d="M32 88C22 92 16 102 24 108C28 110 36 106 40 102"
                stroke="#38bdf8"
                strokeWidth="3"
                strokeLinecap="round"
                fill="none"
              />

              {/* Kính lúp / Đầu dò quang học */}
              <circle cx="22" cy="108" r="8" fill="#0369a1" stroke="#fbbf24" strokeWidth="2.5" />
              <path d="M18 112L12 118" stroke="#fbbf24" strokeWidth="3" strokeLinecap="round" />

              {/* Cánh tay phải lật trang tài liệu */}
              <path
                d="M88 88C98 92 104 100 96 108C92 111 86 108 82 104"
                stroke="#38bdf8"
                strokeWidth="3"
                strokeLinecap="round"
                fill="none"
              />

              {/* Gradients */}
              <defs>
                <linearGradient id="headGradient" x1="26" y1="30" x2="94" y2="74" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#0f172a" />
                  <stop offset="0.5" stopColor="#1e293b" />
                  <stop offset="1" stopColor="#0c4a6e" />
                </linearGradient>
                <linearGradient id="bodyGradient" x1="32" y1="78" x2="88" y2="112" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#0f172a" />
                  <stop offset="1" stopColor="#0369a1" />
                </linearGradient>
              </defs>
            </svg>
          </div>
        </div>

        {/* 3. HUY HIỆU BAY LƠ LỬNG GÂY ẤN TƯỢNG (Floating Badges) */}
        {/* Badge 1: Đã phát hiện nguyên nhân gốc rễ */}
        <div className="absolute top-2 right-0 sm:right-2 z-30 animate-float-slow">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/90 border border-amber-400/40 text-amber-300 shadow-xl text-xs font-semibold backdrop-blur-md">
            <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>Phát hiện Root Cause!</span>
          </div>
        </div>

        {/* Badge 2: Độ tin cậy cao */}
        <div className="absolute top-12 left-0 sm:left-2 z-30 animate-float-delayed">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/90 border border-emerald-400/40 text-emerald-300 shadow-xl text-xs font-semibold backdrop-blur-md">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Khớp véc-tơ τ = 0.5</span>
          </div>
        </div>

        {/* Badge 3: Lệnh CLI Cisco IOS đề xuất */}
        <div className="absolute -bottom-2 right-8 z-30 animate-float-slow">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950/95 border border-sky-400/50 text-sky-300 shadow-xl text-[11px] font-mono backdrop-blur-md">
            <Terminal className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span># show ip ospf neighbor</span>
          </div>
        </div>
      </div>
    </div>
  );
};

