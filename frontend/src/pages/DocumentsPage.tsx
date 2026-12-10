import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileText,
  Upload,
  Trash2,
  CheckCircle2,
  Clock,
  X,
  HardDrive,
  BookOpen,
  ExternalLink,
  FolderCheck,
  Database,
  Loader2,
  FilePlus2,
  Sparkles,
  Plus,
  Tags,
  Check,
} from 'lucide-react';
import {
  DocumentItem,
  ScopeTopicItem,
  SuggestedScopeTopic,
} from '../types';
import { documentApi } from '../api/document.api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { ConfirmModal } from '../components/common/ConfirmModal';

export const DocumentsPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useTheme();

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Modal Thêm tài liệu (chọn tệp từ máy tính + nhập số trang đầu đã xóa n -> xử lý 2 Pha)
  const [uploadModalOpen, setUploadModalOpen] = useState<boolean>(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [subtractedPagesInput, setSubtractedPagesInput] = useState<string>('0');
  const [uploadPhase, setUploadPhase] = useState<
    'IDLE' | 1 | 2 | 'DONE' | 'ERROR'
  >('IDLE');
  const [uploadError, setUploadError] = useState<string>('');
  const [extractedResult, setExtractedResult] = useState<
    | (DocumentItem & {
      phase1_saved_path?: string;
      total_chunks?: number;
      subtracted_pages?: number;
      suggested_topics?: SuggestedScopeTopic[];
    })
    | null
  >(null);

  // Chuyên đề lọc Pha 2 động (do gpt-6-luna gợi ý sau khi tải tài liệu -> Admin xác nhận)
  const [scopeTopics, setScopeTopics] = useState<ScopeTopicItem[]>([]);
  const [loadingTopics, setLoadingTopics] = useState<boolean>(false);
  const [draftTopics, setDraftTopics] = useState<
    Array<{
      key: string;
      selected: boolean;
      name: string;
      description: string;
      already_exists: boolean;
    }>
  >([]);
  const [confirmingTopics, setConfirmingTopics] = useState<boolean>(false);
  const [topicsConfirmed, setTopicsConfirmed] = useState<boolean>(false);

  // Thêm nhanh chuyên đề thủ công ngay trên thanh phạm vi Pha 2
  const [manualTopicOpen, setManualTopicOpen] = useState<boolean>(false);
  const [manualTopicName, setManualTopicName] = useState<string>('');
  const [manualTopicDesc, setManualTopicDesc] = useState<string>('');
  const [savingManualTopic, setSavingManualTopic] = useState<boolean>(false);

  // Delete Document Modal
  const [docToDelete, setDocToDelete] = useState<DocumentItem | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const loadScopeTopics = useCallback(async () => {
    setLoadingTopics(true);
    try {
      const res = await documentApi.getScopeTopics();
      setScopeTopics(res.topics || []);
    } catch {
      // ignore initial load error if ai-engine is still booting
    } finally {
      setLoadingTopics(false);
    }
  }, []);

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    try {
      const list = await documentApi.getDocuments();
      setDocuments(list);
    } catch {
      showToast('Không thể tải danh sách tài liệu PDF.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadDocuments();
    loadScopeTopics();
  }, [loadDocuments, loadScopeTopics]);

  const handleOpenAddModal = () => {
    setSelectedFile(null);
    setSubtractedPagesInput('0');
    setExtractedResult(null);
    setDraftTopics([]);
    setTopicsConfirmed(false);
    setUploadError('');
    setUploadPhase('IDLE');
    setUploadModalOpen(true);
  };

  const handleTriggerFileBrowser = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      showToast('Vui lòng chọn tệp định dạng PDF (.pdf).', 'error');
      return;
    }
    setSelectedFile(file);
    setUploadError('');
    setExtractedResult(null);
    setUploadPhase('IDLE');
  };

  const handleStartUploadAndExtract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      showToast('Vui lòng chọn tệp PDF từ máy tính trước.', 'error');
      return;
    }

    const offsetN = Math.max(0, Math.floor(Number(subtractedPagesInput) || 0));
    setExtractedResult(null);
    setUploadError('');
    setUploadPhase(1);

    const phaseTimer = window.setTimeout(() => {
      setUploadPhase((prev) => (prev === 1 ? 2 : prev));
    }, 650);

    try {
      const created = await documentApi.uploadDocumentFile(
        selectedFile,
        user?.user_id || 1,
        offsetN,
      );
      window.clearTimeout(phaseTimer);
      setExtractedResult(created);
      setUploadPhase('DONE');
      setTopicsConfirmed(false);

      const aiSuggestions = created.suggested_topics || [];
      if (aiSuggestions.length > 0) {
        setDraftTopics(
          aiSuggestions.map((t, idx) => ({
            key: `${t.id || 'topic'}_${idx}_${Date.now()}`,
            selected: !t.already_exists,
            name: t.name,
            description: t.description || '',
            already_exists: Boolean(t.already_exists),
          })),
        );
      } else {
        setDraftTopics([
          {
            key: `manual_${Date.now()}`,
            selected: true,
            name: '',
            description: '',
            already_exists: false,
          },
        ]);
      }

      setDocuments((prev) => {
        const exists = prev.some((d) => d.document_id === created.document_id);
        if (exists) {
          return prev.map((d) =>
            d.document_id === created.document_id ? created : d,
          );
        }
        return [created, ...prev];
      });

      showToast(
        `Đã lập chỉ mục "${created.file_name}"! Vui lòng xác nhận chuyên đề gợi ý để mở rộng bộ lọc Pha 2.`,
        'success',
      );
    } catch (err: any) {
      window.clearTimeout(phaseTimer);
      const errMsg =
        err?.response?.data?.message ||
        'Không thể tải lên và phân tích tệp PDF. Vui lòng thử lại.';
      setUploadError(Array.isArray(errMsg) ? errMsg.join(', ') : String(errMsg));
      setUploadPhase('ERROR');
      showToast('Lỗi khi tải tệp PDF lên hệ thống.', 'error');
    }
  };

  const handleConfirmSuggestedTopics = async () => {
    const chosen = draftTopics
      .filter((item) => item.selected && item.name.trim())
      .map((item) => ({
        name: item.name.trim(),
        description: item.description.trim(),
      }));

    if (chosen.length === 0) {
      showToast('Vui lòng chọn hoặc nhập ít nhất 1 chuyên đề để xác nhận.', 'info');
      return;
    }

    setConfirmingTopics(true);
    try {
      const res = await documentApi.confirmScopeTopics({
        file_name: extractedResult?.file_name,
        topics: chosen,
      });
      setScopeTopics(res.topics || []);
      setTopicsConfirmed(true);
      showToast(
        res.added_count > 0
          ? `Đã thêm ${res.added_count} chuyên đề mới (${res.added_topics.join(', ')}) vào bộ lọc Pha 2!`
          : 'Đã cập nhật liên kết chuyên đề vào bộ lọc Pha 2!',
        'success',
      );
      setUploadModalOpen(false);
    } catch {
      showToast('Không thể lưu chuyên đề vào bộ lọc Pha 2. Vui lòng thử lại.', 'error');
    } finally {
      setConfirmingTopics(false);
    }
  };

  const handleAddManualScopeTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = manualTopicName.trim();
    if (!cleanName) return;
    setSavingManualTopic(true);
    try {
      const res = await documentApi.confirmScopeTopics({
        topics: [{ name: cleanName, description: manualTopicDesc.trim() }],
      });
      setScopeTopics(res.topics || []);
      setManualTopicName('');
      setManualTopicDesc('');
      setManualTopicOpen(false);
      showToast(`Đã thêm chuyên đề "${cleanName}" vào bộ lọc Pha 2!`, 'success');
    } catch {
      showToast('Không thể thêm chuyên đề mới.', 'error');
    } finally {
      setSavingManualTopic(false);
    }
  };

  const handleDeleteScopeTopic = async (topic: ScopeTopicItem) => {
    if (topic.is_default) return;
    try {
      const res = await documentApi.deleteScopeTopic(topic.id);
      setScopeTopics(res.topics || []);
      showToast(`Đã gỡ chuyên đề "${topic.name}" khỏi bộ lọc Pha 2.`, 'info');
    } catch {
      showToast('Không thể gỡ chuyên đề này.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!docToDelete) return;
    setDeleting(true);
    try {
      const res = await documentApi.deleteDocument(docToDelete.document_id);
      setDocuments((prev) =>
        prev.filter((d) => d.document_id !== docToDelete.document_id),
      );
      loadScopeTopics();
      const removedTopicsNote =
        res.removed_scope_topics && res.removed_scope_topics.length > 0
          ? ` và gỡ chuyên đề [${res.removed_scope_topics.join(', ')}] khỏi Pha 2`
          : '';
      showToast(
        `Đã xóa "${docToDelete.file_name}" khỏi bảng documents, thư mục knowledge/, file subtracted_page.json${res.removed_chunks_from_faiss
          ? ` và gỡ ${res.removed_chunks_from_faiss} phân đoạn khỏi FAISS`
          : ''
        }${removedTopicsNote}!`,
        'success',
      );
      setDocToDelete(null);
    } catch {
      showToast('Lỗi khi xóa tài liệu.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const formatSizeMB = (bytes: number) => {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="max-w-7xl mx-auto px-4 lg:px-8 py-8 space-y-6">
      {/* Input chọn tệp PDF ẩn */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Header (Không tô nền ở tiêu đề) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-6 h-6 text-sky-600 dark:text-sky-400 shrink-0" />
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
              Kho Tài liệu Kỹ thuật Mạng Cisco (PDF)
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Quản lý tệp tài liệu PDF, cấu hình độ lệch trang và lập chỉ mục tìm kiếm ngữ nghĩa RAG.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenAddModal}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-sky-600 hover:bg-sky-500 text-white shadow-sm transition shrink-0"
        >
          <Upload className="w-4 h-4 stroke-[2.5]" />
          <span>Thêm tài liệu</span>
        </button>
      </div>

      {/* Thanh quản lý chuyên đề đang kích hoạt ở Bộ lọc Pha 2 */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Tags className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
              Phạm vi chuyên đề lọc Pha 2 đang kích hoạt ({scopeTopics.length} chuyên đề)
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setManualTopicOpen((o) => !o)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-sky-200 dark:border-sky-800/70 text-sky-700 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/50 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm chuyên đề</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {loadingTopics && scopeTopics.length === 0 ? (
            <span className="text-xs text-slate-400">Đang tải chuyên đề Pha 2...</span>
          ) : (
            scopeTopics.map((topic) => (
              <span
                key={topic.id}
                title={
                  topic.description
                    ? `${topic.name}: ${topic.description}`
                    : topic.name
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${
                  topic.is_default
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    : 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-700'
                }`}
              >
                <span>{topic.name}</span>
                {!topic.is_default && (
                  <button
                    type="button"
                    onClick={() => handleDeleteScopeTopic(topic)}
                    title={`Gỡ chuyên đề "${topic.name}" khỏi bộ lọc Pha 2`}
                    className="text-sky-500 hover:text-rose-500 transition"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))
          )}
        </div>

        {manualTopicOpen && (
          <form
            onSubmit={handleAddManualScopeTopic}
            className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2"
          >
            <input
              type="text"
              required
              value={manualTopicName}
              onChange={(e) => setManualTopicName(e.target.value)}
              placeholder="Tên chuyên đề mới (VD: BGP, IPsec VPN, QoS...)"
              className="sm:w-56 px-3 py-1.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
            />
            <input
              type="text"
              value={manualTopicDesc}
              onChange={(e) => setManualTopicDesc(e.target.value)}
              placeholder="Mô tả / từ khóa liên quan (VD: eBGP, iBGP, AS-Path, Route Reflector)"
              className="flex-1 px-3 py-1.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              disabled={savingManualTopic || !manualTopicName.trim()}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 transition shrink-0"
            >
              {savingManualTopic ? 'Đang lưu...' : 'Xác nhận thêm'}
            </button>
          </form>
        )}
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : documents.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400">
            Chưa có tài liệu nào trong bảng documents.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-transparent text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-4 font-semibold">ID</th>
                  <th className="p-4 font-semibold">Tên tệp PDF</th>
                  <th className="p-4 font-semibold">Kích thước</th>
                  <th className="p-4 font-semibold">Tổng số trang</th>
                  <th className="p-4 font-semibold">Trạng thái chỉ mục</th>
                  <th className="p-4 font-semibold">Ngày tải lên</th>
                  <th className="p-4 font-semibold text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {documents.map((doc) => {
                  const offsetN = doc.subtracted_pages ?? 0;
                  return (
                    <tr
                      key={doc.document_id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition"
                    >
                      <td className="p-4 font-mono font-bold text-sky-600 dark:text-sky-400">
                        #{doc.document_id}
                      </td>
                      <td className="p-4">
                        <div className="flex items-center gap-2.5">
                          <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {doc.file_name}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {doc.file_path}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="p-4">
                        <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 font-medium">
                          <HardDrive className="w-3.5 h-3.5 opacity-60" />
                          {formatSizeMB(doc.file_size)}
                        </span>
                      </td>
                      <td className="p-4">
                        <div className="font-semibold text-slate-700 dark:text-slate-200">
                          {doc.total_pages} trang
                        </div>
                        {offsetN > 0 && (
                          <div className="text-[11px] text-amber-600 dark:text-amber-400 font-mono">
                            Độ lệch: +{offsetN} trang
                          </div>
                        )}
                      </td>
                      <td className="p-4">
                        {doc.is_indexed ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Đã lập chỉ mục FAISS
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            <Clock className="w-3.5 h-3.5" />
                            Chờ lập chỉ mục
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-slate-500 dark:text-slate-400">
                        {new Date(doc.uploaded_at).toLocaleDateString('vi-VN')}
                      </td>
                      <td className="p-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <a
                            href={documentApi.getHighlightedPdfUrl(
                              doc.file_name,
                              1 + offsetN,
                              '',
                              '',
                              offsetN,
                            )}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Xem PDF</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => setDocToDelete(doc)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/40 hover:bg-rose-50 dark:hover:bg-rose-950/20 transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Xóa</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal Thêm tài liệu: Chọn tệp PDF từ máy tính + Xử lý tự động + Xác nhận chuyên đề mở rộng Pha 2 */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-transparent text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <h3 className="font-bold text-sm sm:text-base">
                  Thêm Tài liệu Kỹ thuật PDF vào Hệ thống
                </h3>
              </div>
              {uploadPhase !== 1 && uploadPhase !== 2 && (
                <button
                  onClick={() => setUploadModalOpen(false)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-white transition"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>

            <form onSubmit={handleStartUploadAndExtract} className="p-5 space-y-4 overflow-y-auto">
              {/* Bước 1: Chọn tệp PDF từ máy tính */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Chọn tệp PDF từ máy tính
                </label>
                {!selectedFile ? (
                  <button
                    type="button"
                    onClick={handleTriggerFileBrowser}
                    className="w-full py-6 px-4 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-sky-50/40 dark:hover:bg-sky-950/20 hover:border-sky-500 flex flex-col items-center justify-center gap-2 transition"
                  >
                    <FilePlus2 className="w-8 h-8 text-sky-600 dark:text-sky-400" />
                    <span className="text-xs font-bold text-sky-700 dark:text-sky-300">
                      Bấm để chọn tệp .PDF từ máy tính của bạn
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Mọi thông số (tên tệp, kích thước, tổng số trang, chỉ mục) sẽ do hệ thống tự động đọc
                    </span>
                  </button>
                ) : (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="w-8 h-8 text-sky-600 dark:text-sky-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {selectedFile.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Dung lượng: {formatSizeMB(selectedFile.size)} (
                          {selectedFile.size.toLocaleString('vi-VN')} bytes)
                        </div>
                      </div>
                    </div>
                    {uploadPhase !== 1 && uploadPhase !== 2 && (
                      <button
                        type="button"
                        onClick={handleTriggerFileBrowser}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                      >
                        Đổi tệp
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Hiển thị tiến trình 2 Pha khi đang hoặc đã xử lý */}
              {uploadPhase !== 'IDLE' && (
                <div className="space-y-2.5 pt-1">
                  {/* Pha 1 */}
                  <div
                    className={`p-3 rounded-xl border flex items-start gap-3 transition ${uploadPhase === 1
                        ? 'border-sky-500 bg-sky-50/60 dark:border-sky-500 dark:bg-sky-950/30'
                        : 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-800/50 dark:bg-emerald-950/20'
                      }`}
                  >
                    {uploadPhase === 1 ? (
                      <Loader2 className="w-4 h-4 text-sky-600 dark:text-sky-400 animate-spin shrink-0 mt-0.5" />
                    ) : (
                      <FolderCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    )}
                    <div className="text-xs space-y-0.5">
                      <div className="font-bold text-slate-900 dark:text-white">
                        Pha 1: Lưu tệp vào thư mục knowledge/ & Cập nhật subtracted_page.json
                      </div>
                      <p className="text-slate-600 dark:text-slate-400">
                        Lưu{' '}
                        <code className="font-mono text-sky-600 dark:text-sky-400">
                          /app/knowledge/{selectedFile?.name}
                        </code>{' '}
                        và ghi{' '}
                        <code className="font-mono">
                          "{selectedFile?.name}": {Math.max(0, Number(subtractedPagesInput) || 0)}
                        </code>
                      </p>
                    </div>
                  </div>

                  {/* Pha 2 */}
                  <div
                    className={`p-3 rounded-xl border flex items-start gap-3 transition ${uploadPhase === 2
                        ? 'border-sky-500 bg-sky-50/60 dark:border-sky-500 dark:bg-sky-950/30'
                        : uploadPhase === 'DONE'
                          ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-800/50 dark:bg-emerald-950/20'
                          : uploadPhase === 'ERROR'
                            ? 'border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/30'
                            : 'border-slate-200 dark:border-slate-800 opacity-60'
                      }`}
                  >
                    {uploadPhase === 2 ? (
                      <Loader2 className="w-4 h-4 text-sky-600 dark:text-sky-400 animate-spin shrink-0 mt-0.5" />
                    ) : uploadPhase === 'DONE' ? (
                      <Database className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <Database className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div className="text-xs space-y-0.5">
                      <div className="font-bold text-slate-900 dark:text-white">
                        Pha 2: Đọc toàn bộ tệp PDF (+{Math.max(0, Number(subtractedPagesInput) || 0)} trang) & Lưu vào bảng documents
                      </div>
                      <p className="text-slate-600 dark:text-slate-400">
                        Đọc toàn bộ trang bằng PyMuPDF, cộng độ lệch trang n={Math.max(0, Number(subtractedPagesInput) || 0)}, lập chỉ mục FAISS và lưu vào MySQL.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Kết quả sau khi hoàn tất cả 2 Pha + Xác nhận chuyên đề Pha 2 do gpt-6-luna phân tích */}
              {uploadPhase === 'DONE' && extractedResult && (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs space-y-1.5">
                    <div className="font-bold text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Đã hoàn tất lưu trữ và trích xuất tự động:</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-slate-700 dark:text-slate-200">
                      <div>
                        <span className="text-slate-500">Mã tài liệu:</span>{' '}
                        <strong>#{extractedResult.document_id}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500">Tổng số trang:</span>{' '}
                        <strong>
                          {extractedResult.total_pages} trang
                          {extractedResult.subtracted_pages ? ` (n=+${extractedResult.subtracted_pages})` : ''}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-500">Dung lượng:</span>{' '}
                        <strong>{formatSizeMB(extractedResult.file_size)}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500">Chỉ mục FAISS:</span>{' '}
                        <strong className="text-emerald-700 dark:text-emerald-400">
                          Đã lập chỉ mục
                          {typeof extractedResult.total_chunks === 'number' &&
                            extractedResult.total_chunks > 0
                            ? ` (${extractedResult.total_chunks} chunks)`
                            : ''}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* Khối nhập sẵn chuyên đề do gpt-6-luna phân tích — Chờ Admin xác nhận */}
                  <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="text-xs font-bold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                          <Sparkles className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                          <span>
                            Chuyên đề mở rộng bộ lọc Pha 2 (do gpt-6-luna đề xuất)
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400">
                          Kiểm tra/chỉnh sửa trực tiếp tên chuyên đề bên dưới rồi bấm <strong>Xác nhận</strong> để nạp ngay vào phạm vi lọc Pha 2.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setDraftTopics((prev) => [
                            ...prev,
                            {
                              key: `manual_${Date.now()}`,
                              selected: true,
                              name: '',
                              description: '',
                              already_exists: false,
                            },
                          ])
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 shrink-0 transition"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Thêm dòng</span>
                      </button>
                    </div>

                    <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                      {draftTopics.map((item, idx) => (
                        <div
                          key={item.key}
                          className={`p-2 rounded-xl border transition space-y-1.5 ${
                            item.selected
                              ? 'bg-white dark:bg-slate-900 border-sky-300 dark:border-sky-700'
                              : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800 opacity-70'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={item.selected}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setDraftTopics((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, selected: checked } : row,
                                  ),
                                );
                              }}
                              className="w-3.5 h-3.5 accent-sky-600 rounded shrink-0"
                            />
                            <input
                              type="text"
                              value={item.name}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraftTopics((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, name: val, selected: true }
                                      : row,
                                  ),
                                );
                              }}
                              placeholder="Tên chuyên đề (VD: BGP, IPsec VPN, QoS...)"
                              className="flex-1 min-w-0 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                            />
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                item.already_exists
                                  ? 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                  : 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {item.already_exists ? 'Đã có' : 'Mới'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftTopics((prev) =>
                                  prev.filter((_, i) => i !== idx),
                                )
                              }
                              title="Xóa dòng này"
                              className="text-slate-400 hover:text-rose-500 transition shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <input
                            type="text"
                            value={item.description}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraftTopics((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, description: val } : row,
                                ),
                              );
                            }}
                            placeholder="Mô tả / từ khóa nhận diện (VD: eBGP, iBGP, AS-Path...)"
                            className="w-full px-2.5 py-1 rounded-lg text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 focus:outline-none focus:border-sky-500"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {uploadPhase === 'ERROR' && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                  {uploadError}
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2">
                {uploadPhase === 'DONE' ? (
                  <>
                    <button
                      type="button"
                      disabled={confirmingTopics}
                      onClick={() => setUploadModalOpen(false)}
                      className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      {topicsConfirmed ? 'Đóng' : 'Bỏ qua & Đóng'}
                    </button>
                    {!topicsConfirmed && (
                      <button
                        type="button"
                        disabled={
                          confirmingTopics ||
                          draftTopics.filter((t) => t.selected && t.name.trim())
                            .length === 0
                        }
                        onClick={handleConfirmSuggestedTopics}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50 transition"
                      >
                        {confirmingTopics ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>
                          Xác nhận thêm vào Pha 2 (
                          {
                            draftTopics.filter((t) => t.selected && t.name.trim())
                              .length
                          }
                          )
                        </span>
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={uploadPhase === 1 || uploadPhase === 2}
                      onClick={() => setUploadModalOpen(false)}
                      className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={
                        !selectedFile || uploadPhase === 1 || uploadPhase === 2
                      }
                      className="px-4 py-2 rounded-xl text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white shadow-sm disabled:opacity-50"
                    >
                      {uploadPhase === 1 || uploadPhase === 2
                        ? 'Đang xử lý 2 Pha...'
                        : 'Tải lên & Xử lý Tự động'}
                    </button>
                  </>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Modal */}
      <ConfirmModal
        open={Boolean(docToDelete)}
        title="Xóa hoàn toàn tài liệu kỹ thuật"
        description={`Bạn có chắc chắn muốn xóa tài liệu "${docToDelete?.file_name}"? Hệ thống sẽ thực hiện đồng thời: (1) Xóa bản ghi trong bảng documents & chunks, (2) Xóa tệp PDF vật lý trong thư mục knowledge/, (3) Xóa key-value của tệp trong subtracted_page.json, và (4) Gỡ bỏ véc-tơ khỏi chỉ mục FAISS.`}
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDocToDelete(null)}
      />
    </div>
  );
};
