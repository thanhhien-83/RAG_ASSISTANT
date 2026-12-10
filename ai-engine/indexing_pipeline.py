import json
import os
import pickle
import re
import sys
import time
import unicodedata
from typing import Dict, List, Optional

# pyrefly: ignore[missing-import]
import faiss
# pyrefly: ignore[missing-import]
import fitz
# pyrefly: ignore[missing-import]
import mysql.connector
# pyrefly: ignore[missing-import]
import numpy as np
# pyrefly: ignore[missing-import]
from dotenv import load_dotenv
# pyrefly: ignore[missing-import]
from sentence_transformers import SentenceTransformer

from chunking_pipeline import (
    DEFAULT_BREAKPOINT_AMOUNT,
    DEFAULT_BREAKPOINT_TYPE,
    EMBEDDING_DIM,
    MAX_PDF_FILE_SIZE_BYTES,
    MODEL_NAME,
    SemanticChunker,
    build_embedding_input_text,
    build_semantic_chunks_from_units,
    clean_page_preserve_paragraphs_and_cli,
    count_tokens,
    extract_structured_units,
    get_embedding_model,
    get_subtracted_page_offset,
    is_cli_or_table_line,
    load_subtracted_pages,
    process_pdf_file,
    tcvn3_to_unicode,
    validate_pdf_file,
)

load_dotenv()

# =============================================================================
# THAM SỐ CẤU HÌNH KHO TRI THỨC (BGE-VI-BASE 768D & KHO CHỈ MỤC FAISS)
# 3 FILE QUAN TRỌNG: index.faiss, index.pkl, chunk_preview.json
# =============================================================================
CHUNK_SIZE = 200       # tokens (~600 - 750 ký tự) Dòng 50-69 thư mục dlieu và đầu ra
# Kích thước chunk tối đa 200 token (~600 - 750 ký tự) để đảm bảo chất lượng embedding và truy vấn.
CHUNK_OVERLAP = 50     # tokens (~150 - 180 ký tự)
# Kích thước overlap 50 token (~150 - 180 ký tự) để giữ ngữ cảnh giữa các chunk liên tiếp.
# khi tạo chunk tiếp theo, giữ lại tối đa khoảng 50 token cuối của chunk trước.

# KNOWLEDGE_DIR: nơi đọc các PDF; ưu tiên /app/knowledge, nếu không có thì dùng thư mục knowledge bên ngoài ai-engine.
KNOWLEDGE_DIR = (
    "/app/knowledge"
    if os.path.exists("/app/knowledge")
    else os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "knowledge"))
)

# INDEX_OUTPUT_DIR: nơi lưu 3 file quan trọng của kho chỉ mục FAISS; ưu tiên /app/indexes, nếu không có thì dùng thư mục indexes bên ngoài ai-engine.
INDEX_OUTPUT_DIR = (
    "/app/indexes"
    if os.path.exists("/app/indexes")
    else os.path.abspath(os.path.join(os.path.dirname(__file__), "indexes"))
)

# 3 file quan trọng của kho chỉ mục FAISS, Các đường dẫn đến index.faiss, index.pkl và chunk_preview.json.
FAISS_INDEX_PATH = os.path.join(INDEX_OUTPUT_DIR, "index.faiss")
CHUNKS_METADATA_PATH = os.path.join(INDEX_OUTPUT_DIR, "index.pkl")
DOCSTORE_PKL_PATH = CHUNKS_METADATA_PATH
CHUNK_PREVIEW_PATH = os.path.join(os.path.dirname(__file__), "chunk_preview.json")
INDEX_CHUNK_PREVIEW_PATH = os.path.join(INDEX_OUTPUT_DIR, "chunk_preview.json")

# Cấu hình kết nối MySQL (ưu tiên biến môi trường từ Docker Compose / .env) D72-76
DB_HOST = os.getenv("DB_HOST", "db")
DB_PORT = int(os.getenv("DB_PORT", "3306"))
DB_USER = os.getenv("DB_USER", "hien")
DB_PASSWORD = os.getenv("DB_PASSWORD", "0803")
DB_NAME = os.getenv("DB_NAME", "rag_assistant")


def get_db_connection():
    """Tạo kết nối tới cơ sở dữ liệu MySQL (rag_assistant)."""
    return mysql.connector.connect(
        host=DB_HOST,
        port=DB_PORT,
        user=DB_USER,
        password=DB_PASSWORD,
        database=DB_NAME,
    )


def get_pdf_physical_pages(pdf_path: str, fallback_pages: int = 1) -> int:
    """Đọc số trang vật lý thực tế của tệp PDF bằng PyMuPDF."""
    if os.path.isfile(pdf_path):
        doc = fitz.open(pdf_path)
        try:
            return max(1, len(doc))
        finally:
            doc.close()
    return max(1, fallback_pages)


def extract_physical_page_from_chunk(c: Dict) -> int:
    """
    Trích xuất số trang vật lý (1-based, bắt đầu từ 1 ở trang đầu tiên) của một chunk.
    """
    if "pdf_page" in c and c["pdf_page"] is not None:
        return max(1, int(c["pdf_page"]))
    return max(1, int(c.get("page_number", 1)))


def apply_subtracted_offset_to_chunks(chunks: List[Dict]) -> List[Dict]:
    """
    Chuẩn hóa metadata của từng chunk:
    - Tên file (file_name, source_file)
    - Tiêu đề/đề mục (section_title)
    - Số trang bắt đầu từ 1 ở trang đầu tiên (page_number = pdf_page + offset_n)
    - chunk_id
    - vector_id
    """
    for idx, c in enumerate(chunks):
        src_file = c.get("file_name") or c.get("source_file", "")
        offset_n = get_subtracted_page_offset(src_file)
        pdf_page = extract_physical_page_from_chunk(c)
        actual_page = pdf_page + offset_n
        c["vector_id"] = int(c.get("vector_id", idx))
        c["file_name"] = src_file
        c["source_file"] = src_file
        c["pdf_page"] = pdf_page
        c["page_number"] = actual_page
        sec_val = tcvn3_to_unicode(str(c.get("section_title") or "Tổng quan")).strip() or "Tổng quan"
        text_val = tcvn3_to_unicode(str(c.get("snippet_content") or c.get("content", "")))
        c["section_title"] = sec_val
        c["snippet_content"] = text_val
        c["content"] = text_val
    return chunks


def save_chunk_preview_files(chunks_metadata: Dict[int, Dict]) -> None:
    """
    Lưu file chunk_preview.json (một trong 3 file quan trọng: index.faiss, index.pkl, chunk_preview.json)
    chứa danh sách đầy đủ metadata & nội dung để kiểm tra nhanh chất lượng chunking.
    """
    preview_items = []
    for idx in sorted(chunks_metadata.keys()):
        item = chunks_metadata[idx]
        preview_items.append(
            {
                "vector_id": int(item.get("vector_id", idx)),
                "chunk_id": item.get("chunk_id", ""),
                "file_name": item.get("file_name") or item.get("source_file", ""),
                "section_title": item.get("section_title", "Tổng quan"),
                "page_number": int(item.get("page_number", 1)),
                "token_count": int(item.get("token_count", 0)),
                "char_count": int(item.get("char_count", 0)),
                "content": item.get("content") or item.get("snippet_content", ""),
            }
        )

    for path in (CHUNK_PREVIEW_PATH, INDEX_CHUNK_PREVIEW_PATH):
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f_prev:
                json.dump(preview_items, f_prev, ensure_ascii=False, indent=2)
        except Exception as e:
            print(f"[Chunk Preview] Cảnh báo khi ghi {path}: {e}")


def list_valid_pdf_files(knowledge_dir: str) -> List[str]:
    """
    Quét thư mục knowledge và lọc các file đáp ứng quy định #Đọc file:
    1. Phải là file .pdf hợp lệ (%PDF- header).
    2. Dung lượng không nặng quá 10MB (MAX_PDF_FILE_SIZE_BYTES).
    """
    if not os.path.exists(knowledge_dir):
        return []

    valid_files: List[str] = []
    for entry in sorted(os.listdir(knowledge_dir)):
        full_path = os.path.join(knowledge_dir, entry)
        if not os.path.isfile(full_path):
            continue
        if not entry.lower().endswith(".pdf"):
            print(f"[Bỏ qua] '{entry}' không phải file PDF (.pdf).")
            continue
        try:
            validate_pdf_file(full_path, max_size_bytes=MAX_PDF_FILE_SIZE_BYTES)
            valid_files.append(entry)
        except ValueError as ve:
            print(f"[Bỏ qua] {ve}")
    return valid_files


def ensure_documents_in_mysql(pdf_files: List[str]) -> Dict[str, int]:
    """
    Đồng bộ danh sách tệp PDF hợp lệ trong /app/knowledge vào bảng `documents`
    (đánh số trang bắt đầu từ 1 ở trang đầu tiên) và trả về ánh xạ {file_name: document_id}.
    """
    doc_id_map: Dict[str, int] = {}
    if not pdf_files:
        return doc_id_map

    try:
        conn = get_db_connection()
        cursor = conn.cursor(dictionary=True)

        cursor.execute("SELECT user_id FROM users WHERE role = 'ADMIN' ORDER BY user_id ASC LIMIT 1;")
        admin_user = cursor.fetchone()
        if not admin_user:
            cursor.execute("SELECT user_id FROM users ORDER BY user_id ASC LIMIT 1;")
            admin_user = cursor.fetchone()

        if admin_user:
            system_user_id = admin_user["user_id"]
        else:
            cursor.execute(
                """
                INSERT INTO users (username, password_hash, email, full_name, role)
                VALUES ('admin', 'cisco_admin_hash_2026', 'admin@cisco-rag.local', 'System Administrator', 'ADMIN');
                """
            )
            conn.commit()
            system_user_id = cursor.lastrowid

        cursor.execute("SELECT document_id, file_name FROM documents;")
        existing_docs = cursor.fetchall()

        print(f"[MySQL Documents] Đồng bộ thông tin {len(pdf_files)} tệp PDF nguồn (user_id={system_user_id}):")
        for file_name in pdf_files:
            full_path = os.path.join(KNOWLEDGE_DIR, file_name)
            file_size = os.path.getsize(full_path) if os.path.exists(full_path) else 0
            physical_pages = get_pdf_physical_pages(full_path, fallback_pages=1)
            offset_n = get_subtracted_page_offset(file_name)
            total_pages = physical_pages + offset_n
            container_path = f"/app/knowledge/{file_name}"

            norm_target = unicodedata.normalize("NFC", file_name).lower()
            matched_row = None
            for row in existing_docs:
                if unicodedata.normalize("NFC", row["file_name"]).lower() == norm_target:
                    matched_row = row
                    break

            print(
                f" -> {file_name:<36} | Dung lượng: {file_size / (1024 * 1024):>5.2f} MB | Số trang: {total_pages:>3} (bắt đầu từ trang 1)"
            )

            if matched_row:
                doc_id = int(matched_row["document_id"])
                cursor.execute(
                    """
                    UPDATE documents
                    SET file_name = %s, file_path = %s, file_size = %s, total_pages = %s, is_indexed = TRUE
                    WHERE document_id = %s
                    """,
                    (file_name, container_path, file_size, total_pages, doc_id),
                )
            else:
                cursor.execute(
                    """
                    INSERT INTO documents (user_id, file_name, file_path, file_size, total_pages, is_indexed, uploaded_at)
                    VALUES (%s, %s, %s, %s, %s, TRUE, NOW())
                    """,
                    (system_user_id, file_name, container_path, file_size, total_pages),
                )
                doc_id = int(cursor.lastrowid)

            doc_id_map[file_name] = doc_id

        conn.commit()
        cursor.close()
        conn.close()
    except Exception as e:
        print(f"[MySQL Cảnh báo] Không thể lấy trước document_id ({e}), dùng chỉ số tạm thời.")
        for idx, file_name in enumerate(pdf_files, start=1):
            doc_id_map[file_name] = idx

    return doc_id_map


def extract_semantic_chunks_from_knowledge(
    knowledge_dir: str,
    model: SentenceTransformer,
    doc_id_map: Optional[Dict[str, int]] = None,
    breakpoint_threshold_type: str = DEFAULT_BREAKPOINT_TYPE,
    breakpoint_threshold_amount: float = DEFAULT_BREAKPOINT_AMOUNT,
) -> List[Dict]:
    """
    Thực thi quy trình #Đọc file -> #Cleaning -> #Chunking (SemanticChunker tích hợp BkAI/bge-vi-base):
    - Chỉ đọc file .pdf <= 10MB, bỏ qua toàn bộ hình ảnh (block.type != 0).
    - Đánh lại số trang bắt đầu từ 1 ở trang đầu tiên.
    - Giữ dòng tiêu đề bảng dọc ở mọi chunk của bảng nếu bảng dài quá 1 chunk.
    - Phân biệt dải IP x.x.x.x với đề mục cấp 4 bằng cách đối chiếu đề mục của chunk trước.
    - Ngắt câu bằng bộ Regex tiền xử lý và phân đoạn bằng SemanticChunker (percentile=90 / standard_deviation / interquartile).
    """
    all_chunks: List[Dict] = []
    if not os.path.exists(knowledge_dir):
        print(f"[Cảnh báo] Thư mục '{knowledge_dir}' không tồn tại.")
        return all_chunks

    pdf_files = list_valid_pdf_files(knowledge_dir)
    print(f"\n[Semantic Chunking] Quét {len(pdf_files)} tệp PDF hợp lệ (<= 10MB, bỏ qua ảnh) tại: {knowledge_dir}")
    print(
        f"[Semantic Chunking] Cấu hình: MODEL={MODEL_NAME} ({EMBEDDING_DIM}D) | "
        f"threshold_type={breakpoint_threshold_type} ({breakpoint_threshold_amount}) | "
        f"CHUNK_SIZE={CHUNK_SIZE} tokens | CHUNK_OVERLAP={CHUNK_OVERLAP} tokens"
    )

    resolved_map = doc_id_map if doc_id_map is not None else ensure_documents_in_mysql(pdf_files)

    for idx, pdf_file in enumerate(pdf_files, start=1):
        full_path = os.path.join(knowledge_dir, pdf_file)
        doc_id = resolved_map.get(pdf_file, idx)
        try:
            chunks = process_pdf_file(
                full_path,
                model=model,
                document_id=doc_id,
                breakpoint_threshold_type=breakpoint_threshold_type,
                breakpoint_threshold_amount=breakpoint_threshold_amount,
            )
            all_chunks.extend(chunks)
            avg_tok = (
                sum(c.get("token_count", 0) for c in chunks) / len(chunks)
                if chunks
                else 0
            )
            uniq_titles = len({c.get("section_title", "Tổng quan") for c in chunks})
            print(
                f" -> [OK] {pdf_file:<36} | doc_id={doc_id:<3} | {len(chunks):>4} chunks | {uniq_titles:>3} đề mục | TB: {avg_tok:>5.1f} tokens/chunk"
            )
        except Exception as e:
            print(f" -> [Lỗi] Không thể bóc tách {pdf_file}: {e}")

    # Gán vector_id tuần tự toàn cục (0, 1, 2, ...) khớp 1-1 với vị trí vector trong index.faiss
    for global_vec_id, chunk in enumerate(all_chunks):
        chunk["vector_id"] = global_vec_id

    return all_chunks


def build_vector_index(chunks: List[Dict], model: SentenceTransformer) -> Dict[int, Dict]:
    """
    Sinh véc-tơ ngữ nghĩa 768 chiều bằng BkAI/bge-vi-base, chuẩn hóa L2 (normalize_embeddings=True),
    khởi tạo faiss.IndexFlatIP(768) và xuất ra 3 file quan trọng:
    1. index.faiss
    2. index.pkl
    3. chunk_preview.json
    """
    os.makedirs(INDEX_OUTPUT_DIR, exist_ok=True)
    apply_subtracted_offset_to_chunks(chunks)

    texts = [build_embedding_input_text(c) for c in chunks]
    print(
        f"\n[FAISS 768D] Bắt đầu sinh véc-tơ {EMBEDDING_DIM} chiều bằng {MODEL_NAME} cho {len(texts):,} phân đoạn (batch_size=32, normalize_embeddings=True)..."
    )
    start_time = time.time()

 # Sinh Embedding D356-363 
    embeddings = model.encode(
        texts,
        batch_size=32,
        show_progress_bar=True,
        convert_to_numpy=True,
        normalize_embeddings=True,   # đang được đặt trực tiếp trong lời gọi mã hóa.
    )
    embeddings = np.ascontiguousarray(embeddings, dtype=np.float32)

    elapsed = time.time() - start_time
    actual_dim = int(embeddings.shape[1])
    if actual_dim != EMBEDDING_DIM:
        raise RuntimeError(
            f"Kích thước véc-tơ sinh ra ({actual_dim}) không khớp với EMBEDDING_DIM={EMBEDDING_DIM}!"
        )

    print(
        f"[FAISS 768D] Hoàn tất mã hóa sau {elapsed:.2f}s | Ma trận: {embeddings.shape[0]:,} véc-tơ x {actual_dim} chiều."
    )

    # 1. Lưu file index.faiss
    index = faiss.IndexFlatIP(EMBEDDING_DIM)
    index.add(embeddings)
    faiss.write_index(index, FAISS_INDEX_PATH)
    print(
        f"[1/3 index.faiss] Đã lưu {index.ntotal:,} véc-tơ {EMBEDDING_DIM} chiều tại: {FAISS_INDEX_PATH} ({os.path.getsize(FAISS_INDEX_PATH) / (1024 * 1024):.2f} MB)"
    )

    # 2. Xây dựng và lưu file index.pkl với đầy đủ 5 trường Metadata cốt lõi:
    # Tên file (file_name), Tiêu đề/đề mục (section_title), Số trang (page_number), chunk_id, vector_id
    chunks_metadata: Dict[int, Dict] = {}
    for idx, c in enumerate(chunks):
        file_name = c.get("file_name") or c.get("source_file", "")
        offset_n = get_subtracted_page_offset(file_name)
        pdf_page = extract_physical_page_from_chunk(c)
        actual_page = pdf_page + offset_n
        snippet_text = c.get("snippet_content") or c.get("content", "")

        chunks_metadata[idx] = {
            "vector_id": idx,
            "chunk_id": c["chunk_id"],
            "file_name": file_name,
            "source_file": file_name,
            "section_title": c.get("section_title", "Tổng quan"),
            "page_number": actual_page,
            "pdf_page": pdf_page,
            "document_id": int(c.get("document_id", 0)),
            "snippet_content": snippet_text,
            "content": snippet_text,
            "char_count": c.get("char_count", len(snippet_text)),
            "token_count": c.get("token_count", count_tokens(snippet_text)),
        }

    with open(CHUNKS_METADATA_PATH, "wb") as f:
        pickle.dump(chunks_metadata, f)
    print(
        f"[2/3 index.pkl] Đã lưu metadata ({len(chunks_metadata):,} bản ghi) tại: {CHUNKS_METADATA_PATH} ({os.path.getsize(CHUNKS_METADATA_PATH) / (1024 * 1024):.2f} MB)"
    )

    # 3. Lưu file chunk_preview.json
    save_chunk_preview_files(chunks_metadata)
    if os.path.isfile(CHUNK_PREVIEW_PATH):
        print(
            f"[3/3 chunk_preview.json] Đã lưu bản xem trước tại: {CHUNK_PREVIEW_PATH} ({os.path.getsize(CHUNK_PREVIEW_PATH) / (1024 * 1024):.2f} MB)"
        )

    return chunks_metadata


def sync_database(chunks: List[Dict], chunks_metadata: Optional[Dict[int, Dict]] = None):
    """
    Kết nối MySQL (rag_assistant), cập nhật bảng `documents` (số trang bắt đầu từ 1 ở trang đầu tiên),
    thực thi TRUNCATE TABLE chunks; để dọn sạch dữ liệu cũ và bulk insert các bản ghi chunks mới.
    """
    print("\n[MySQL Sync] Đang kết nối tới cơ sở dữ liệu rag_assistant để đồng bộ...")
    subtracted_map = load_subtracted_pages()
    print(f"[MySQL Sync] Cấu hình subtracted_page.json hiện tại: {len(subtracted_map)} tệp (mặc định đánh số từ trang 1).")

    try:
        conn = get_db_connection()
        cursor = conn.cursor(dictionary=True)

        # 1. Đảm bảo tồn tại tài khoản System/Admin mặc định
        cursor.execute("SELECT user_id FROM users WHERE role = 'ADMIN' ORDER BY user_id ASC LIMIT 1;")
        admin_user = cursor.fetchone()
        if not admin_user:
            cursor.execute("SELECT user_id FROM users ORDER BY user_id ASC LIMIT 1;")
            admin_user = cursor.fetchone()

        if admin_user:
            system_user_id = admin_user["user_id"]
        else:
            cursor.execute(
                """
                INSERT INTO users (username, password_hash, email, full_name, role)
                VALUES ('admin', 'cisco_admin_hash_2026', 'admin@cisco-rag.local', 'System Administrator', 'ADMIN');
                """
            )
            conn.commit()
            system_user_id = cursor.lastrowid

        # 2. Dọn sạch toàn bộ dữ liệu cũ trong bảng chunks
        cursor.execute("SET FOREIGN_KEY_CHECKS = 0;")
        cursor.execute("TRUNCATE TABLE chunks;")
        cursor.execute("SET FOREIGN_KEY_CHECKS = 1;")
        conn.commit()
        print("[MySQL Sync] Đã thực thi TRUNCATE TABLE chunks; dọn sạch phân đoạn cũ.")

        # 3. Đồng bộ bảng documents
        unique_files: Dict[str, Dict] = {}
        for c in chunks:
            f_name = c.get("file_name") or c.get("source_file", "")
            offset_n = get_subtracted_page_offset(f_name)
            pdf_page = extract_physical_page_from_chunk(c)
            actual_page = pdf_page + offset_n
            c["file_name"] = f_name
            c["source_file"] = f_name
            c["pdf_page"] = pdf_page
            c["page_number"] = actual_page

            if f_name not in unique_files:
                f_path = os.path.join(KNOWLEDGE_DIR, f_name)
                f_size = os.path.getsize(f_path) if os.path.exists(f_path) else 0
                physical_pages = get_pdf_physical_pages(f_path, fallback_pages=pdf_page)
                total_pages_with_offset = max(physical_pages + offset_n, actual_page)

                unique_files[f_name] = {
                    "file_path": f"/app/knowledge/{f_name}",
                    "file_size": f_size,
                    "physical_pages": physical_pages,
                    "offset_n": offset_n,
                    "total_pages": total_pages_with_offset,
                }
            else:
                if actual_page > unique_files[f_name]["total_pages"]:
                    unique_files[f_name]["total_pages"] = actual_page

        cursor.execute("SELECT document_id, file_name FROM documents;")
        existing_docs = cursor.fetchall()

        doc_id_map: Dict[str, int] = {}
        for file_name, meta in unique_files.items():
            norm_target = unicodedata.normalize("NFC", file_name).lower()
            matched_row = None
            for row in existing_docs:
                if unicodedata.normalize("NFC", row["file_name"]).lower() == norm_target:
                    matched_row = row
                    break

            if matched_row:
                doc_id = int(matched_row["document_id"])
                cursor.execute(
                    """
                    UPDATE documents
                    SET file_name = %s, file_path = %s, file_size = %s, total_pages = %s, is_indexed = TRUE
                    WHERE document_id = %s
                    """,
                    (
                        file_name,
                        meta["file_path"],
                        meta["file_size"],
                        meta["total_pages"],
                        doc_id,
                    ),
                )
            else:
                cursor.execute(
                    """
                    INSERT INTO documents (user_id, file_name, file_path, file_size, total_pages, is_indexed, uploaded_at)
                    VALUES (%s, %s, %s, %s, %s, TRUE, NOW())
                    """,
                    (
                        system_user_id,
                        file_name,
                        meta["file_path"],
                        meta["file_size"],
                        meta["total_pages"],
                    ),
                )
                doc_id = int(cursor.lastrowid)

            doc_id_map[file_name] = doc_id

        conn.commit()

        # Cập nhật ngược lại document_id chuẩn xác vào index.pkl và chunk_preview.json nếu có thay đổi
        if chunks_metadata is not None:
            needs_resave = False
            for item in chunks_metadata.values():
                f_name = item.get("file_name") or item.get("source_file", "")
                if f_name in doc_id_map and item.get("document_id") != doc_id_map[f_name]:
                    item["document_id"] = doc_id_map[f_name]
                    needs_resave = True
            if needs_resave:
                with open(CHUNKS_METADATA_PATH, "wb") as f_meta:
                    pickle.dump(chunks_metadata, f_meta)
                save_chunk_preview_files(chunks_metadata)

        # 4. Bulk insert các bản ghi chunks mới vào MySQL
        print(f"[MySQL Sync] Bulk insert {len(chunks):,} bản ghi vào bảng `chunks`...")
        chunk_insert_query = """
            INSERT INTO chunks (chunk_id, document_id)
            VALUES (%s, %s)
        """
        records = [
            (c["chunk_id"], doc_id_map[c.get("file_name") or c["source_file"]])
            for c in chunks
        ]

        batch_size = 1000           # Ghi dữ liệu MySQL theo lô.
        for i in range(0, len(records), batch_size):
            cursor.executemany(chunk_insert_query, records[i : i + batch_size])
            conn.commit()

        cursor.close()
        conn.close()
        print("[MySQL Sync] Đồng bộ MySQL thành công 100%!")

    except Exception as e:
        print(f"[MySQL Sync Lỗi] Không thể đồng bộ CSDL: {e}")
        raise


def sync_existing_index_and_db_pages():
    """
    Đồng bộ nhanh số trang (bắt đầu từ 1 ở trang đầu tiên + offset từ subtracted_page.json)
    cho index.pkl, chunk_preview.json và bảng documents mà không cần chạy lại bước mã hóa véc-tơ 768 chiều.
    """
    print("=" * 72)
    print(" ĐỒNG BỘ SỐ TRANG CHO INDEX.PKL, CHUNK_PREVIEW.JSON & MYSQL ")
    print("=" * 72)

    if not os.path.isfile(CHUNKS_METADATA_PATH):
        print(f"[!] Chưa tìm thấy {CHUNKS_METADATA_PATH}. Vui lòng chạy lập chỉ mục đầy đủ.")
        return

    with open(CHUNKS_METADATA_PATH, "rb") as f:
        chunks_metadata: Dict[int, Dict] = pickle.load(f)

    updated_chunks: List[Dict] = []
    for idx in sorted(chunks_metadata.keys()):
        item = chunks_metadata[idx]
        src_file = item.get("file_name") or item.get("source_file", "")
        offset_n = get_subtracted_page_offset(src_file)

        if "pdf_page" in item and item["pdf_page"] is not None:
            pdf_page = int(item["pdf_page"])
        else:
            cid = str(item.get("chunk_id", ""))
            m = re.search(r"_p(\d+)_c\d+$", cid)
            pdf_page = int(m.group(1)) if m else int(item.get("page_number", 1))

        actual_page = pdf_page + offset_n
        item["vector_id"] = int(item.get("vector_id", idx))
        item["file_name"] = src_file
        item["source_file"] = src_file
        item["pdf_page"] = pdf_page
        item["page_number"] = actual_page

        snippet_val = tcvn3_to_unicode(str(item.get("snippet_content") or item.get("content", "")))
        sec_val = tcvn3_to_unicode(str(item.get("section_title") or "Tổng quan")).strip() or "Tổng quan"
        item["section_title"] = sec_val
        item["snippet_content"] = snippet_val
        item["content"] = snippet_val

        cid_old = str(item.get("chunk_id", ""))
        m_cid = re.match(r"^(.+)_p\d+_(c\d+)$", cid_old)
        if m_cid:
            item["chunk_id"] = f"{m_cid.group(1)}_p{actual_page}_{m_cid.group(2)}"

        chunks_metadata[idx] = item
        updated_chunks.append(item)

    with open(CHUNKS_METADATA_PATH, "wb") as f_out:
        pickle.dump(chunks_metadata, f_out)
    save_chunk_preview_files(chunks_metadata)
    print(
        f"[Metadata] Đã cập nhật page_number & vector_id cho {len(updated_chunks):,} chunks trong {CHUNKS_METADATA_PATH} và {CHUNK_PREVIEW_PATH}."
    )

    sync_database(updated_chunks, chunks_metadata=chunks_metadata)


def main():
    # Chế độ chạy đặc biệt, chỉ để đồng bộ số trang trong index.pkl, chunk_preview.json
    #  và MySQL mà không cần lập chỉ mục lại
    if "--sync-pages" in sys.argv:     
        sync_existing_index_and_db_pages()
        return

    print("=" * 72)
    print(f" KHỞI CHẠY XÂY DỰNG KHO TRI THỨC {MODEL_NAME} ({EMBEDDING_DIM}D) ")
    print(" 3 FILE ĐẦU RA: index.faiss | index.pkl | chunk_preview.json ")
    print("=" * 72)

    # 1. Nạp mô hình nhúng tiếng Việt BkAI/bge-vi-base (768 chiều)
    model = get_embedding_model()

    # 2. Kiểm tra file PDF (<= 10MB, định dạng .pdf) và đồng bộ danh mục trong MySQL
    pdf_files = list_valid_pdf_files(KNOWLEDGE_DIR)
    doc_id_map = ensure_documents_in_mysql(pdf_files)

    # 3. Tiền xử lý & Semantic Chunking (bỏ qua hình ảnh, giữ header bảng dọc, tách câu Regex, percentile=90)
    chunks = extract_semantic_chunks_from_knowledge(
        KNOWLEDGE_DIR,
        model=model,
        doc_id_map=doc_id_map,
        breakpoint_threshold_type=DEFAULT_BREAKPOINT_TYPE,
        breakpoint_threshold_amount=DEFAULT_BREAKPOINT_AMOUNT,
    )
    if not chunks:
        print(
            "[!] Không tìm thấy dữ liệu chunk nào để lập chỉ mục. Kiểm tra thư mục:",
            KNOWLEDGE_DIR,
        )
        return

    # 4. Sinh véc-tơ 768 chiều và lưu 3 file: index.faiss, index.pkl, chunk_preview.json
    chunks_metadata = build_vector_index(chunks, model)

    # 5. Đồng bộ MySQL
    sync_database(chunks, chunks_metadata=chunks_metadata)

    print("\n" + "=" * 72)
    print(
        f" XÂY DỰNG KHO CHỈ MỤC {EMBEDDING_DIM} CHIỀU HOÀN TẤT (index.faiss, index.pkl, chunk_preview.json) "
    )
    print("=" * 72)


if __name__ == "__main__":
    main()
