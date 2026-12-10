import React, { useEffect, useState } from 'react';
import {
  FileText,
  X,
  BookMarked,
  Sparkles,
  Eye,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  Highlighter,
} from 'lucide-react';
import { Citation } from '../../types';
import { documentApi } from '../../api/document.api';

interface CitationPanelProps {
  open: boolean;
  citations: Citation[];
  initialIndex?: number;
  onClose: () => void;
}

export const CitationPanel: React.FC<CitationPanelProps> = ({
  open,
  citations,
  initialIndex = 0,
  onClose,
}) => {
  const [activeCitationIdx, setActiveCitationIdx] = useState<number>(0);
  const [viewMode, setViewMode] = useState<'pdf' | 'page-image'>('pdf');
  const [expanded, setExpanded] = useState<boolean>(true);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(100);
  const [subtractedPagesMap, setSubtractedPagesMap] = useState<
    Record<string, number>
  >({});

  useEffect(() => {
    if (open) {
      documentApi.getSubtractedPages().then(setSubtractedPagesMap);
    }
  }, [open]);

  useEffect(() => {
    if (citations.length > 0) {
      const safeIdx =
        initialIndex >= 0 && initialIndex < citations.length ? initialIndex : 0;
      setActiveCitationIdx(safeIdx);
      setCurrentPage(citations[safeIdx].page_number || 1);
      setExpanded(true);
    }
  }, [citations, initialIndex]);

  if (!open) return null;

  const activeCitation: Citation | undefined = citations[activeCitationIdx];

  const getOffsetForFile = (fileName: string): number => {
    if (!fileName) return 0;
    if (fileName in subtractedPagesMap) {
      return subtractedPagesMap[fileName] || 0;
    }
    const normTarget = fileName.normalize('NFC').toLowerCase();
    for (const [k, v] of Object.entries(subtractedPagesMap)) {
      if (k.normalize('NFC').toLowerCase() === normTarget) {
        return v || 0;
      }
    }
    return 0;
  };

  const activeOffsetN = activeCitation
    ? getOffsetForFile(activeCitation.source_file)
    : 0;

  const handleSelectCitation = (idx: number) => {
    setActiveCitationIdx(idx);
    const target = citations[idx];
    if (target) {
      setCurrentPage(target.page_number || 1);
      setZoom(100);
    }
  };

  // Luôn truyền snippet_content và chunk_id kể cả khi người dùng lật sang trang kế tiếp / trang trước
  // để hiển thị đầy đủ phần highlight của chunk nằm vắt qua 2 trang liên tiếp.
  const pdfViewerUrl = activeCitation
    ? documentApi.getHighlightedPdfUrl(
        activeCitation.source_file,
        currentPage,
        activeCitation.snippet_content,
        activeCitation.chunk_id,
        activeOffsetN,
      )
    : '';

  const pageImageUrl = activeCitation
    ? documentApi.getHighlightedPageImageUrl(
        activeCitation.source_file,
        currentPage,
        activeCitation.snippet_content,
        activeCitation.chunk_id,
      )
    : '';

  return (
    <>
      {/* Mobile backdrop overlay */}
      <div
        className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-30 lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`fixed lg:relative top-0 right-0 h-full z-40 lg:z-20 flex flex-col shadow-2xl lg:shadow-none transition-all duration-200 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shrink-0 ${
          expanded
            ? 'w-full sm:w-[500px] md:w-[580px] lg:w-[620px] xl:w-[700px] 2xl:w-[800px] max-w-[55vw]'
            : 'w-full sm:w-[380px] lg:w-[440px] xl:w-[480px]'
        }`}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-slate-900 dark:bg-slate-950 text-white border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookMarked className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold leading-tight truncate">
                Trích dẫn Nguồn & Đối soát Trực tiếp trên File PDF
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                Tự động tìm tới trang trích xuất và tô sáng (Highlight) đoạn văn bản gốc
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              title={expanded ? 'Thu gọn khung PDF' : 'Mở rộng khung đọc PDF'}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition"
            >
              {expanded ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/15 text-slate-300 hover:text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {citations.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
            <FileText className="w-10 h-10 opacity-40 text-sky-600 dark:text-sky-400" />
            <p className="font-semibold text-sm text-slate-700 dark:text-slate-300">
              Không có trích dẫn tài liệu cho tin nhắn này.
            </p>
            <p className="text-[11px] max-w-xs text-slate-500 dark:text-slate-400">
              Hệ thống đã kích hoạt cơ chế Fallback an toàn khi không có tài liệu vượt ngưỡng τ ≥ 0.5.
            </p>
          </div>
        ) : (
          <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
            {/* Cột Trái trong Drawer: Danh sách các Chunk trích dẫn */}
            <div
              className={`${
                expanded ? 'lg:w-72 border-b lg:border-b-0 lg:border-r' : 'w-full'
              } border-slate-200 dark:border-slate-800 overflow-y-auto p-3 space-y-2.5 shrink-0 max-h-60 lg:max-h-none`}
            >
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                Danh sách phân đoạn ({citations.length})
              </div>

              {citations.map((cit, index) => {
                const isSelected = index === activeCitationIdx;
                const scorePercent = Math.round((cit.similarity_score || 0) * 100);

                return (
                  <div
                    key={cit.citation_id || `${cit.chunk_id}_${index}`}
                    onClick={() => handleSelectCitation(index)}
                    className={`rounded-xl border p-3 cursor-pointer transition space-y-2 ${
                      isSelected
                        ? 'border-sky-500 bg-sky-50/60 dark:bg-sky-950/30 shadow-sm'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            isSelected
                              ? 'bg-sky-600 text-white'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          #{index + 1}
                        </span>
                        <span
                          className={`text-xs font-bold truncate ${
                            isSelected
                              ? 'text-sky-700 dark:text-sky-300'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                          title={cit.source_file}
                        >
                          {cit.source_file}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20 shrink-0">
                        <Sparkles className="w-2.5 h-2.5" />
                        {scorePercent}%
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-slate-800 dark:bg-slate-700 text-white text-[10px] font-bold">
                        Trang {cit.page_number}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 truncate text-[10px]">
                        {cit.section_title || 'Tổng quan'}
                      </span>
                    </div>

                    {/* Đoạn văn bản trích xuất được tô sáng nổi bật */}
                    <div className="p-2 rounded-lg bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/30 text-[11px] text-slate-800 dark:text-slate-200 leading-relaxed line-clamp-4 font-mono">
                      <div className="flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-400 mb-1 font-sans">
                        <Highlighter className="w-3 h-3" />
                        <span>Đoạn được Highlight trên PDF:</span>
                      </div>
                      {cit.snippet_content}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectCitation(index);
                        setExpanded(true);
                      }}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-[11px] font-bold bg-sky-600 text-white hover:bg-sky-700 shadow-sm transition"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Mở PDF & Nhảy tới Trang {cit.page_number}</span>
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Cột Phải trong Drawer: Trình đọc File PDF Gốc & Highlight trực tiếp */}
            {expanded && activeCitation && (
              <div className="flex-1 flex flex-col min-w-0 bg-slate-100 dark:bg-slate-950 h-full overflow-hidden">
                {/* PDF Toolbar */}
                <div className="px-3 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setViewMode('pdf')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                        viewMode === 'pdf'
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      Toàn bộ File PDF (Highlight)
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('page-image')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                        viewMode === 'page-image'
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      Ảnh Trang Tô Sáng (160 DPI)
                    </button>
                  </div>

                  {/* Page & Zoom Controls */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      title="Trang trước"
                      className="p-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setCurrentPage(activeCitation.page_number)}
                      title="Nhảy về trang có đoạn trích xuất"
                      className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 font-semibold text-[11px]"
                    >
                      Trang {currentPage} (Gốc: T.{activeCitation.page_number})
                    </button>
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => p + 1)}
                      title="Trang kế tiếp"
                      className="p-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>

                    {viewMode === 'page-image' && (
                      <>
                        <button
                          type="button"
                          onClick={() => setZoom((z) => Math.max(60, z - 20))}
                          className="p-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                        >
                          <ZoomOut className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-[11px] font-mono text-slate-700 dark:text-slate-300">{zoom}%</span>
                        <button
                          type="button"
                          onClick={() => setZoom((z) => Math.min(200, z + 20))}
                          className="p-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}

                    <a
                      href={pdfViewerUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Mở toàn màn hình trong Tab mới"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold text-[11px] transition"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Tab mới</span>
                    </a>
                  </div>
                </div>

                {/* Highlighted PDF Viewport */}
                <div className="flex-1 overflow-auto relative flex items-start justify-center p-2">
                  {viewMode === 'pdf' ? (
                    <iframe
                      key={pdfViewerUrl}
                      src={pdfViewerUrl}
                      title={`PDF Viewer - ${activeCitation.source_file}`}
                      className="w-full h-full rounded-lg border border-slate-300 dark:border-slate-800 bg-white shadow-inner"
                    />
                  ) : (
                    <div className="overflow-auto max-h-full max-w-full flex justify-center p-2">
                      <img
                        key={pageImageUrl}
                        src={pageImageUrl}
                        alt={`Trang ${currentPage} - ${activeCitation.source_file}`}
                        style={{ width: `${zoom}%` }}
                        className="rounded-lg shadow-xl border border-slate-300 dark:border-slate-700 bg-white"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </aside>
    </>
  );
};
