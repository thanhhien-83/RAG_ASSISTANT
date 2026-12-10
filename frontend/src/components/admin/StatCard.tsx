import React from 'react';
import { LucideIcon } from 'lucide-react';

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: LucideIcon;
  highlight?: boolean;
}

export const StatCard: React.FC<StatCardProps> = ({
  title,
  value,
  subtitle,
  icon: Icon,
  highlight = false,
}) => {
  return (
    <div
      className={`rounded-2xl p-4 border shadow-sm transition hover:shadow-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 ${
        highlight
          ? 'border-slate-200 dark:border-sky-500/40'
          : 'border-slate-200 dark:border-slate-800'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {title}
          </p>
          <p className="text-2xl font-bold mt-1 tracking-tight text-slate-900 dark:text-slate-100">
            {value}
          </p>
          {subtitle && (
            <p className="text-[11px] mt-1 font-medium text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          )}
        </div>
        <div className="p-2.5 rounded-xl shrink-0 bg-sky-500/10 text-sky-600 dark:text-sky-400">
          <Icon className="w-5 h-5" />
        </div>
      </div>
    </div>
  );
};

