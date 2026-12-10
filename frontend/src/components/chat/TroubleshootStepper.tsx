import React from 'react';
import {
  Activity,
  Check,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

interface TroubleshootStepperProps {
  currentPhase: 1 | 2 | 3 | 4;
  isClosed?: boolean;
  cycleCount?: number;
  totalStepsExecuted?: number;
  executedPlansCount?: number;
  onSelectPhase?: (phase: 1 | 2 | 3 | 4) => void;
}

const STEP_MARKERS = [
  { phase: 1 as const, short: 'B1–2', label: 'Triệu chứng & Phân tầng' },
  { phase: 2 as const, short: 'B3–4', label: 'Dữ kiện & Lệnh kiểm tra' },
  { phase: 3 as const, short: 'B5–6', label: 'Output & Phương án' },
  { phase: 4 as const, short: 'B7', label: 'Nghiệm thu / Cô lập tiếp' },
];

export const TroubleshootStepper: React.FC<TroubleshootStepperProps> = ({
  currentPhase,
  isClosed = false,
  cycleCount = 1,
  totalStepsExecuted = 0,
  executedPlansCount = 0,
  onSelectPhase,
}) => {
  // Tính phần trăm thanh tiến trình và nhãn bước hiện tại
  const currentStepText = isClosed
    ? 'Hoàn tất 7/7 bước (Đã đóng phiên)'
    : currentPhase === 1
      ? 'Đang ở Bước 1 → 2 / 7'
      : currentPhase === 2
        ? 'Đang ở Bước 3 → 4 / 7'
        : currentPhase === 3
          ? `Đang ở Bước 5 → 6${cycleCount > 1 ? ` (Vòng #${cycleCount})` : ' / 7'}`
          : `Đang ở Bước 7${cycleCount > 1 ? ` (Vòng #${cycleCount})` : ' / 7'}`;

  const progressPercent = isClosed
    ? 100
    : currentPhase === 1
      ? 22
      : currentPhase === 2
        ? 50
        : currentPhase === 3
          ? 78
          : 92;

  return (
    <div className="w-full bg-slate-50/90 dark:bg-slate-900/90 border-b border-slate-200/80 dark:border-slate-800 px-3 sm:px-5 py-1.5 shrink-0">
      <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2 text-[11px]">
        {/* Cụm Trái: Vòng chẩn đoán & Tổng số bước đã thực hiện */}
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold border ${
              isClosed
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : cycleCount > 1
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                  : 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25'
            }`}
          >
            {isClosed ? (
              <ShieldCheck className="w-3 h-3 shrink-0" />
            ) : cycleCount > 1 ? (
              <RefreshCw className="w-3 h-3 shrink-0" />
            ) : (
              <Activity className="w-3 h-3 shrink-0" />
            )}
            <span>
              {cycleCount > 1
                ? `Vòng chẩn đoán #${cycleCount} (Cô lập sâu)`
                : 'Vòng chẩn đoán #1'}
            </span>
          </span>

          <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
            {currentStepText}
          </span>

          <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium">
            Đã qua <strong className="text-sky-600 dark:text-sky-400">{totalStepsExecuted}</strong> bước thực hiện
            {executedPlansCount > 0 && (
              <>
                {' '}• Đã thử <strong className="text-emerald-600 dark:text-emerald-400">{executedPlansCount}</strong> PA
              </>
            )}
          </span>
        </div>

        {/* Cụm Giữa: Thanh tiến trình mượt mà (Progress Bar) */}
        <div className="flex-1 min-w-[100px] max-w-xs hidden sm:flex items-center gap-2">
          <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                isClosed
                  ? 'bg-emerald-500'
                  : cycleCount > 1
                    ? 'bg-gradient-to-r from-sky-500 via-amber-500 to-emerald-500'
                    : 'bg-gradient-to-r from-sky-600 to-cyan-500'
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
            {progressPercent}%
          </span>
        </div>

        {/* Cụm Phải: Các nút mốc bước siêu gọn (B1-2 • B3-4 • B5-6 • B7) */}
        <div className="flex items-center gap-1 shrink-0">
          {STEP_MARKERS.map((m) => {
            const isDone = isClosed || m.phase < currentPhase || (cycleCount > 1 && m.phase <= 2);
            const isActive = !isClosed && m.phase === currentPhase;
            return (
              <button
                key={m.phase}
                type="button"
                disabled={isClosed}
                title={
                  isClosed
                    ? `${m.short}: ${m.label} (Phiên đã đóng)`
                    : `${m.short}: ${m.label}`
                }
                onClick={() => {
                  if (!isClosed) onSelectPhase?.(m.phase);
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border transition ${
                  isClosed
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25 cursor-default'
                    : isActive
                      ? 'bg-sky-600 text-white border-sky-600 shadow-2xs'
                      : isDone
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25 hover:bg-emerald-500/20'
                        : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                }`}
              >
                {isDone && !isActive && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                <span>{m.short}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
