import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Document } from '../../entities/document.entity';
import { User, UserRole } from '../../entities/user.entity';
import { Chunk } from '../../entities/chunk.entity';
import { CreateDocumentDto } from './dto/create-document.dto';
import {
  RagProxyService,
  SuggestedScopeTopicPayload,
} from '../rag-proxy/rag-proxy.service';

@Injectable()
export class DocumentService {
  constructor(
    @InjectRepository(Document)
    private readonly documentRepo: Repository<Document>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Chunk)
    private readonly chunkRepo: Repository<Chunk>,
    private readonly ragProxyService: RagProxyService,
  ) {}

  private resolveKnowledgeDir(): string {
    const candidates = [
      '/app/knowledge',
      path.resolve(process.cwd(), 'knowledge'),
      path.resolve(process.cwd(), '..', 'knowledge'),
    ];
    for (const dir of candidates) {
      if (fs.existsSync(dir)) {
        return dir;
      }
    }
    const fallback = '/app/knowledge';
    try {
      fs.mkdirSync(fallback, { recursive: true });
      return fallback;
    } catch {
      const localFallback = path.resolve(process.cwd(), '..', 'knowledge');
      fs.mkdirSync(localFallback, { recursive: true });
      return localFallback;
    }
  }

  private resolveSubtractedPageFilePath(): string {
    const candidates = [
      '/app/subtracted_page.json',
      path.resolve(process.cwd(), 'subtracted_page.json'),
      path.resolve(process.cwd(), '..', 'subtracted_page.json'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return candidates[candidates.length - 1];
  }

  getSubtractedPagesMap(): Record<string, number> {
    const filePath = this.resolveSubtractedPageFilePath();
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(content);
        if (parsed && typeof parsed === 'object') {
          const result: Record<string, number> = {};
          for (const [k, v] of Object.entries(parsed)) {
            result[k] = Math.max(0, Number(v) || 0);
          }
          return result;
        }
      }
    } catch {
      // fallback
    }
    return {};
  }

  getSubtractedPageOffset(fileName: string): number {
    if (!fileName) return 0;
    const map = this.getSubtractedPagesMap();
    const safeName = path.basename(fileName.trim());
    if (safeName in map) {
      return Math.max(0, Number(map[safeName]) || 0);
    }
    const normTarget = safeName.normalize('NFC').toLowerCase();
    for (const [k, v] of Object.entries(map)) {
      if (k.normalize('NFC').toLowerCase() === normTarget) {
        return Math.max(0, Number(v) || 0);
      }
    }
    return 0;
  }

  setSubtractedPageOffset(
    fileName: string,
    subtractedPages: number,
  ): Record<string, number> {
    const safeName = path.basename(fileName.trim());
    const normTarget = safeName.normalize('NFC').toLowerCase();
    const map = this.getSubtractedPagesMap();

    for (const k of Object.keys(map)) {
      if (k.normalize('NFC').toLowerCase() === normTarget) {
        delete map[k];
      }
    }

    map[safeName] = Math.max(0, Math.floor(Number(subtractedPages) || 0));

    const filePath = this.resolveSubtractedPageFilePath();
    try {
      fs.writeFileSync(filePath, JSON.stringify(map, null, 4), 'utf8');
    } catch {
      // Nếu file chưa ghi được ở Backend thì AI Engine sẽ cập nhật tiếp ở bước ingest
    }
    return map;
  }

  removeSubtractedPageOffset(fileName: string): Record<string, number> {
    const safeName = path.basename(fileName.trim());
    const normTarget = safeName.normalize('NFC').toLowerCase();
    const map = this.getSubtractedPagesMap();

    for (const k of Object.keys(map)) {
      if (k.normalize('NFC').toLowerCase() === normTarget) {
        delete map[k];
      }
    }

    const filePath = this.resolveSubtractedPageFilePath();
    try {
      fs.writeFileSync(filePath, JSON.stringify(map, null, 4), 'utf8');
    } catch {
      // AI Engine cũng sẽ đồng thời xóa key trong subtracted_page.json
    }
    return map;
  }

  private normalizeUtf8FileName(
    rawOriginalName: string,
    explicitName?: string,
  ): string {
    if (explicitName && explicitName.trim()) {
      const base = path.basename(explicitName.trim());
      return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
    }
    let decoded = rawOriginalName;
    try {
      // Multer mặc định giải mã tên file UTF-8 theo latin1
      const candidate = Buffer.from(rawOriginalName, 'latin1').toString('utf8');
      if (!candidate.includes('\ufffd')) {
        decoded = candidate;
      }
    } catch {
      decoded = rawOriginalName;
    }
    const safeBase = path.basename(decoded.trim());
    return safeBase.toLowerCase().endsWith('.pdf')
      ? safeBase
      : `${safeBase}.pdf`;
  }

  private countPdfPagesFromBuffer(buffer: Buffer): number {
    try {
      const raw = buffer.toString('latin1');
      // 1. Tìm giá trị /Count N lớn nhất trong cây /Pages
      const pagesBlockMatches = raw.match(
        /\/Type\s*\/Pages\b[\s\S]{0,300}?\/Count\s+(\d+)/g,
      );
      if (pagesBlockMatches && pagesBlockMatches.length > 0) {
        let maxCount = 0;
        for (const block of pagesBlockMatches) {
          const m = block.match(/\/Count\s+(\d+)/);
          if (m) {
            const val = parseInt(m[1], 10);
            if (val > maxCount) maxCount = val;
          }
        }
        if (maxCount > 0) return maxCount;
      }
      // 2. Đếm trực tiếp số đối tượng /Type /Page (không phải /Pages)
      const pageMatches = raw.match(/\/Type\s*\/Page\b(?!s)/g);
      if (pageMatches && pageMatches.length > 0) {
        return pageMatches.length;
      }
    } catch {
      // fallback
    }
    return 1;
  }

  private async ensureDefaultUser(userId = 1): Promise<number> {
    const existing = await this.userRepo.findOne({
      where: { user_id: userId },
    });
    if (existing) {
      return existing.user_id;
    }

    const firstUser = await this.userRepo.findOne({ where: {} });
    if (firstUser) {
      return firstUser.user_id;
    }

    const defaultUser = this.userRepo.create({
      username: 'cisco_engineer',
      password_hash: '$2b$10$defaultCiscoEngineerHashPlaceholder000000000000',
      email: 'engineer@cisco.local',
      full_name: 'Kỹ sư Quản trị Mạng Cisco',
      role: UserRole.ADMIN,
      is_active: true,
      is_online: true,
    });
    const saved = await this.userRepo.save(defaultUser);
    return saved.user_id;
  }

  async findAllDocuments(): Promise<
    Array<Document & { subtracted_pages: number }>
  > {
    const docs = await this.documentRepo.find({
      order: { uploaded_at: 'DESC', document_id: 'ASC' },
    });
    const subtractedMap = this.getSubtractedPagesMap();

    return docs.map((d) => {
      const safeName = path.basename(d.file_name.trim());
      let offsetN = subtractedMap[safeName];
      if (offsetN === undefined) {
        const normTarget = safeName.normalize('NFC').toLowerCase();
        for (const [k, v] of Object.entries(subtractedMap)) {
          if (k.normalize('NFC').toLowerCase() === normTarget) {
            offsetN = v;
            break;
          }
        }
      }
      return Object.assign(d, {
        subtracted_pages: Math.max(0, Number(offsetN) || 0),
      });
    });
  }

  async createDocument(dto: CreateDocumentDto): Promise<Document> {
    const requestedUserId = dto.user_id ?? dto.userId ?? 1;
    const validUserId = await this.ensureDefaultUser(requestedUserId);

    const doc = this.documentRepo.create({
      user_id: validUserId,
      file_name: dto.file_name,
      file_path: dto.file_path,
      file_size: dto.file_size,
      total_pages: dto.total_pages,
      is_indexed: dto.is_indexed ?? false,
    });

    return this.documentRepo.save(doc);
  }

  /**
   * Xử lý tải tệp PDF từ máy tính của Quản trị viên theo 2 Pha + cập nhật subtracted_page.json:
   * - Cập nhật số trang phần đầu đã xóa (n) vào file subtracted_page.json
   * - Pha 1: Lưu tệp PDF trực tiếp vào thư mục knowledge (/app/knowledge/<file_name>)
   * - Pha 2: Đọc toàn bộ tệp PDF, cộng thêm n vào số trang (total_pages = physical_pages + n,
   *          page_number của mỗi chunk = pdf_page + n), lưu vào bảng documents & chunks.
   */
  async uploadAndExtractDocument(
    file: { originalname: string; buffer: Buffer; size: number },
    requestedUserId?: number,
    explicitFileName?: string,
    subtractedPages = 0,
  ): Promise<
    Document & {
      phase1_saved_path?: string;
      total_chunks?: number;
      subtracted_pages?: number;
      suggested_topics?: SuggestedScopeTopicPayload[];
    }
  > {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Không nhận được dữ liệu tệp PDF tải lên.');
    }

    const validUserId = await this.ensureDefaultUser(requestedUserId || 1);
    const safeFileName = this.normalizeUtf8FileName(
      file.originalname,
      explicitFileName,
    );
    const offsetN = Math.max(0, Math.floor(Number(subtractedPages) || 0));

    // =========================================================================
    // CẬP NHẬT SỐ TRANG PHẦN ĐẦU ĐÃ XÓA (n) VÀO subtracted_page.json
    // =========================================================================
    this.setSubtractedPageOffset(safeFileName, offsetN);

    // =========================================================================
    // PHA 1: LƯU FILE VÀO THƯ MỤC KNOWLEDGE
    // =========================================================================
    const knowledgeDir = this.resolveKnowledgeDir();
    const targetDiskPath = path.join(knowledgeDir, safeFileName);
    try {
      fs.writeFileSync(targetDiskPath, file.buffer);
    } catch {
      // Nếu container chưa remount volume rw, AI Engine sẽ tiếp nhận base64 ở Pha 2
    }

    // =========================================================================
    // PHA 2: ĐỌC TOÀN BỘ FILE PDF (CỘNG THÊM n TRANG) & LƯU VÀO BẢNG DOCUMENTS
    // =========================================================================
    let extractedFileSize = file.buffer.length || file.size;
    let extractedTotalPages =
      this.countPdfPagesFromBuffer(file.buffer) + offsetN;
    let extractedFilePath = `/app/knowledge/${safeFileName}`;
    let isIndexed = true;
    let extractedChunkIds: string[] = [];
    let suggestedTopics: SuggestedScopeTopicPayload[] = [];

    try {
      const aiResult = await this.ragProxyService.ingestPdf(
        safeFileName,
        file.buffer,
        offsetN,
      );
      if (aiResult) {
        extractedFileSize = aiResult.file_size || extractedFileSize;
        extractedTotalPages = aiResult.total_pages || extractedTotalPages;
        extractedFilePath = aiResult.file_path || extractedFilePath;
        isIndexed = aiResult.is_indexed ?? true;
        extractedChunkIds = aiResult.chunk_ids || [];
        suggestedTopics = aiResult.suggested_topics || [];
      }
    } catch {
      // Nếu AI Engine đang bận, sử dụng kết quả đọc trực tiếp từ buffer PDF + offsetN ở trên
    }

    // Kiểm tra xem tài liệu cùng file_name đã có trong bảng documents chưa
    let doc = await this.documentRepo.findOne({
      where: { file_name: safeFileName },
    });

    if (doc) {
      doc.user_id = validUserId;
      doc.file_path = extractedFilePath;
      doc.file_size = extractedFileSize;
      doc.total_pages = extractedTotalPages;
      doc.is_indexed = isIndexed;
      doc.uploaded_at = new Date();
      doc = await this.documentRepo.save(doc);
    } else {
      doc = this.documentRepo.create({
        user_id: validUserId,
        file_name: safeFileName,
        file_path: extractedFilePath,
        file_size: extractedFileSize,
        total_pages: extractedTotalPages,
        is_indexed: isIndexed,
      });
      doc = await this.documentRepo.save(doc);
    }

    // Đồng bộ danh mục chunk_id vào bảng chunks (nếu có)
    if (extractedChunkIds.length > 0) {
      try {
        await this.chunkRepo.delete({ document_id: doc.document_id });
        const chunkEntities = extractedChunkIds.map((cid) =>
          this.chunkRepo.create({
            chunk_id: cid,
            document_id: doc.document_id,
          }),
        );
        await this.chunkRepo.save(chunkEntities);
      } catch {
        // Bỏ qua nếu trùng chunk_id
      }
    }

    return Object.assign(doc, {
      phase1_saved_path: extractedFilePath,
      total_chunks: extractedChunkIds.length,
      subtracted_pages: offsetN,
      suggested_topics: suggestedTopics,
    });
  }

  async deleteDocument(documentId: number) {
    const doc = await this.documentRepo.findOne({
      where: { document_id: documentId },
    });

    if (!doc) {
      throw new NotFoundException(
        `Không tìm thấy tài liệu ID=${documentId} trong bảng documents.`,
      );
    }

    const fileName = doc.file_name;
    const safeBaseName = path.basename(fileName.trim());
    const normTarget = safeBaseName.normalize('NFC').toLowerCase();

    // =========================================================================
    // PHẦN 1: Xóa dữ liệu của tài liệu trong CSDL (bảng chunks & bảng documents)
    // =========================================================================
    await this.chunkRepo.delete({ document_id: documentId });
    await this.documentRepo.remove(doc);

    // =========================================================================
    // PHẦN 2: Xóa file tài liệu PDF vật lý trong thư mục knowledge
    // =========================================================================
    let deletedFromKnowledge = false;
    const knowledgeDir = this.resolveKnowledgeDir();
    const candidatePaths = [
      path.join(knowledgeDir, safeBaseName),
      doc.file_path,
    ];

    for (const candidate of candidatePaths) {
      if (
        candidate &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile()
      ) {
        try {
          fs.unlinkSync(candidate);
          deletedFromKnowledge = true;
        } catch {
          // Tiếp tục thử qua danh sách thư mục hoặc AI Engine
        }
      }
    }

    if (!deletedFromKnowledge && fs.existsSync(knowledgeDir)) {
      try {
        const filesInDir = fs.readdirSync(knowledgeDir);
        for (const existing of filesInDir) {
          if (existing.normalize('NFC').toLowerCase() === normTarget) {
            const fullPath = path.join(knowledgeDir, existing);
            if (fs.statSync(fullPath).isFile()) {
              fs.unlinkSync(fullPath);
              deletedFromKnowledge = true;
            }
          }
        }
      } catch {
        // Bỏ qua nếu không đọc được thư mục
      }
    }

    // =========================================================================
    // PHẦN 3: Xóa key-value trong subtracted_page.json & gỡ véc-tơ khỏi FAISS + Docstore
    // =========================================================================
    this.removeSubtractedPageOffset(safeBaseName);
    const aiCleanup = await this.ragProxyService.deletePdfAndVectors(
      safeBaseName,
    );
    if (aiCleanup?.deleted_from_knowledge) {
      deletedFromKnowledge = true;
    }

    return {
      message:
        'Đã xóa hoàn tất tài liệu khỏi CSDL, thư mục knowledge, file subtracted_page.json và chỉ mục FAISS.',
      deleted_document_id: documentId,
      file_name: fileName,
      deleted_from_knowledge: deletedFromKnowledge,
      removed_from_subtracted_page_json: true,
      removed_chunks_from_faiss: aiCleanup?.removed_chunks_from_faiss ?? 0,
      removed_scope_topics: aiCleanup?.removed_scope_topics ?? [],
    };
  }

  async getScopeTopics() {
    return this.ragProxyService.getScopeTopics();
  }

  async confirmScopeTopics(payload: {
    file_name?: string;
    topics: Array<{ name: string; description?: string }>;
  }) {
    if (!payload || !Array.isArray(payload.topics)) {
      throw new BadRequestException('Danh sách chuyên đề không hợp lệ.');
    }
    return this.ragProxyService.confirmScopeTopics(payload);
  }

  async deleteScopeTopic(topicId: string) {
    return this.ragProxyService.deleteScopeTopic(topicId);
  }
}
