import React from 'react';
import { FileBarChart2, CheckCircle2 } from 'lucide-react';
import { DocumentRetrievalStat } from '../../types';

interface RetrievalChartProps {
  items: DocumentRetrievalStat[];
}

export const RetrievalChart: React.FC<RetrievalChartProps> = ({ items }) => {
  // Chỉ hiển thị các tài liệu hiện có trong hệ thống (document_id hợp lệ)
  const activeItems = items.filter(
    (item) => item.document_id !== null && item.document_id !== undefined,
  );
  const maxCount = Math.max(...activeItems.map((i) => i.retrieval_count), 1);

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
      <div className="px-5 py-4 bg-transparent border-b border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <FileBarChart2 className="w-5 h-5 text-sky-600 dark:text-sky-400" />
          <div>
            <h3 className="text-sm lg:text-base font-bold">
              Thống kê Tần suất Truy xuất Tài liệu Kỹ thuật ({activeItems.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Xếp hạng các giáo trình / tài liệu Cisco hiện có được AI trích dẫn nhiều nhất
            </p>
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        {activeItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Chưa có tài liệu nào hiện có trong hệ thống.
          </div>
        ) : (
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-transparent text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="p-3.5 font-semibold">Hạng</th>
                <th className="p-3.5 font-semibold">Tên Tài liệu PDF</th>
                <th className="p-3.5 font-semibold">Số trang</th>
                <th className="p-3.5 font-semibold">Số lượt trích dẫn</th>
                <th className="p-3.5 font-semibold">Điểm tương đồng TB</th>
                <th className="p-3.5 font-semibold">Trạng thái FAISS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {activeItems.map((item, idx) => {
                const barPercent = Math.round(
                  (item.retrieval_count / maxCount) * 100,
                );
                const avgSimPercent = Math.round(
                  (item.avg_similarity_score || 0) * 100,
                );

                return (
                  <tr
                    key={`${item.file_name}_${idx}`}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition"
                  >
                    <td className="p-3.5 font-bold text-sky-600 dark:text-sky-400">
                      #{idx + 1}
                    </td>
                    <td className="p-3.5 font-semibold text-slate-900 dark:text-slate-100">
                      {item.file_name}
                    </td>
                    <td className="p-3.5 text-slate-600 dark:text-slate-300">
                      {item.total_pages ? `${item.total_pages} trang` : '—'}
                    </td>
                    <td className="p-3.5 min-w-[180px]">
                      <div className="flex items-center gap-2.5">
                        <span className="font-bold text-slate-900 dark:text-slate-100 w-8">
                          {item.retrieval_count}
                        </span>
                        <div className="flex-1 h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-sky-600 dark:bg-sky-500"
                            style={{ width: `${barPercent}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="p-3.5">
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20">
                        {avgSimPercent}%
                      </span>
                    </td>
                    <td className="p-3.5">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Đã lập chỉ mục
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

