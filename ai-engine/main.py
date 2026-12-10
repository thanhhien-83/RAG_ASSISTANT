import base64
import difflib
import glob
import json
import os
import pickle
import re
import threading
import time
import unicodedata
import urllib.parse
from collections import defaultdict
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

# pyrefly: ignore[missing-import]
import faiss
# pyrefly: ignore[missing-import]
import fitz
# pyrefly: ignore[missing-import]
from openai import OpenAI
# pyrefly: ignore[missing-import]
import numpy as np
# pyrefly: ignore[missing-import]
from fastapi import FastAPI, HTTPException, Query, status
# pyrefly: ignore[missing-import]
from fastapi.responses import Response, StreamingResponse
# pyrefly: ignore[missing-import]
from fastapi.middleware.cors import CORSMiddleware
# pyrefly: ignore[missing-import]
from pydantic import BaseModel, Field
# pyrefly: ignore[missing-import]
from sentence_transformers import CrossEncoder, SentenceTransformer

from chunking_pipeline import (
    INLINE_RUNNING_HEADER_PREFIX_RE,
    KNOWN_RUNNING_HEADER_LINE_RE,
    MAX_PDF_FILE_SIZE_BYTES,
    _TCVN3_TRANS,
    build_embedding_input_text,
    count_tokens,
    get_embedding_model,
    is_tcvn3_text,
    process_pdf_file,
    tcvn3_to_unicode,
    validate_pdf_file, TCVN3_MAP,
)

# =============================================================================
# CẤU HÌNH THAM SỐ THIẾT KẾ HỆ THỐNG (BGE-VI-BASE 768 CHIỀU)
# 3 FILE KHO CHỈ MỤC FAISS: index.faiss, index.pkl, chunk_preview.json
# =============================================================================
INDEX_DIR = "/app/indexes" if os.path.exists("/app/indexes") else os.path.abspath(os.path.join(os.path.dirname(__file__), "indexes"))
FAISS_INDEX_PATH = os.path.join(INDEX_DIR, "index.faiss")
CHUNKS_METADATA_PATH = os.path.join(INDEX_DIR, "index.pkl")
DOCSTORE_PKL_PATH = CHUNKS_METADATA_PATH
CHUNK_PREVIEW_PATH = os.path.join(os.path.dirname(__file__), "chunk_preview.json")
INDEX_CHUNK_PREVIEW_PATH = os.path.join(INDEX_DIR, "chunk_preview.json")
CACHE_DIR = "/app/models_cache" if os.path.exists("/app/models_cache") else os.path.abspath(os.path.join(os.path.dirname(__file__), "models_cache"))
os.environ.setdefault("HF_HOME", CACHE_DIR)

EMBEDDING_MODEL_NAME = "BkAI/bge-vi-base"
EMBEDDING_DIM = 768
RERANKER_MODEL_NAME = "BAAI/bge-reranker-base"
RERANKER_MAX_LENGTH = 512 #token

# THAM SỐ TRUY XUẤT THIẾT KẾ
CANDIDATE_K = 15         # Số lượng ứng viên truy xuất sơ bộ từ FAISS 768D
CONFIDENCE_TAU = 0.5    # Ngưỡng lọc tin cậy sau Rerank BAAI/bge-reranker-base (tau = 0.5)
TOP_N_FINAL = 5       # Số phân đoạn tối ưu chọn lọc từ Rerank đưa vào Prompt 
MAX_CONTEXT_CHUNKS = 7  # Trần phân đoạn sau khi bổ sung bước CLI/Lab liền kề cùng mục (Max = 7)

DOMAIN_MANG = "MANG"
DOMAIN_GAN = "GAN"
DOMAIN_KHAC_XA = "KHAC_XA"
DOMAIN_KHAC_BIET = "KHAC_BIET"

INTENT_CONFIG_GUIDE = "CONFIG_GUIDE"
INTENT_GENERAL_NETWORK = "GENERAL_NETWORK"
INTENT_TROUBLESHOOT = "TROUBLESHOOT"

PHASE2_FALLBACK_MESSAGE = (
    "Hiện tại hệ thống chưa được trang bị kiến thức về phần này, vui lòng đặt các câu hỏi về "
    "VLAN, Trunk, Routing, OSPF, NAT, ACL, DHCP, DNS và các sự cố liên quan đến L1, L2, L3 và DHCP, DNS"
)
CONFIG_FALLBACK_MESSAGE = PHASE2_FALLBACK_MESSAGE
TROUBLESHOOT_FALLBACK_MESSAGE = PHASE2_FALLBACK_MESSAGE

_SCOPE_TOPICS_LOCK = threading.Lock()

DEFAULT_SCOPE_TOPICS: List[Dict[str, Any]] = [
    {
        "id": "vlan",
        "name": "VLAN",
        "description": "Khái niệm VLAN, chia VLAN, tạo/đặt tên/xóa VLAN, gán cổng Access và port range",
        "is_default": True,
        "source_files": [],
    },
    {
        "id": "trunk",
        "name": "Trunk",
        "description": "Trunking, đóng gói IEEE 802.1Q, ISL, Native VLAN, Allowed VLAN, VTP",
        "is_default": True,
        "source_files": [],
    },
    {
        "id": "routing",
        "name": "Routing",
        "description": "Static Route, Default Route, RIP, EIGRP, bảng định tuyến, Administrative Distance, Metric",
        "is_default": True,
        "source_files": [],
    },
    {
        "id": "ospf",
        "name": "OSPF",
        "description": "Single-area, Multi-area, Neighbor, DR/BDR, LSA, Cost, Hello/Dead interval, xác thực MD5",
        "is_default": True,
        "source_files": [],
    },
    {
        "id": "nat",
        "name": "NAT",
        "description": "Static NAT, Dynamic NAT (Pool), PAT / NAT Overload, Inside/Outside Local & Global",
        "is_default": True,
        "source_files": [],
    },
    {
        "id": "acl",
        "name": "ACL",
        "description": "Standard ACL, Extended ACL, Named ACL, Wildcard mask, Implicit Deny",
        "is_default": True,
        "source_files": [],
    },
    {
        "id": "dhcp",
        "name": "DHCP",
        "description": "Quy trình DORA, DHCP Server (pool, excluded-address, gateway/DNS), DHCP Relay (ip helper-address), DHCP Client",
        "is_default": True,
        "source_files": [],
    },
    {
        "id": "dns",
        "name": "DNS",
        "description": "Phân giải tên miền thuận/nghịch, Forward/Reverse Lookup Zone, bản ghi A/CNAME, bảng Host Table",
        "is_default": True,
        "source_files": [],
    },
    {
        "id": "l1_l2_l3",
        "name": "L1, L2, L3",
        "description": "Sự cố và thiết bị tầng Vật lý (cáp thẳng/chéo, RJ45, Console, Hub), Liên kết dữ liệu (Switch, bảng MAC, STP), Mạng (Router, IPv4, Subnetting/VLSM, Default Gateway, Ping/ICMP, Traceroute, ARP, mô hình OSI/TCP-IP)",
        "is_default": True,
        "source_files": [],
    },
]


def _resolve_scope_topics_path() -> str:
    candidates = [
        "/app/scope_topics.json",
        os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "scope_topics.json")),
        os.path.abspath(os.path.join(os.path.dirname(__file__), "scope_topics.json")),
    ]
    for p in candidates:
        if os.path.isfile(p):
            return p
    for p in candidates:
        if os.path.isdir(os.path.dirname(p)):
            return p
    return candidates[-1]


def _slugify_topic_id(name: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", (name or "").strip())
    ascii_text = ascii_text.replace("đ", "d").replace("Đ", "D")
    ascii_text = "".join(ch for ch in ascii_text if not unicodedata.combining(ch))
    slug = re.sub(r"[^a-z0-9]+", "_", ascii_text.lower()).strip("_")
    return slug[:60] or f"topic_{int(time.time())}"


def load_scope_topics() -> List[Dict[str, Any]]:
    """Đọc danh sách chuyên đề đang được kích hoạt cho bộ lọc Pha 2 từ scope_topics.json."""
    path = _resolve_scope_topics_path()
    if os.path.isfile(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            raw_topics = data.get("topics") if isinstance(data, dict) else data
            if isinstance(raw_topics, list) and raw_topics:
                cleaned: List[Dict[str, Any]] = []
                seen_ids = set()
                for item in raw_topics:
                    if not isinstance(item, dict):
                        continue
                    name = str(item.get("name") or "").strip()
                    if not name:
                        continue
                    tid = str(item.get("id") or _slugify_topic_id(name)).strip()
                    if tid in seen_ids:
                        continue
                    seen_ids.add(tid)
                    src_files = item.get("source_files")
                    cleaned.append(
                        {
                            "id": tid,
                            "name": name,
                            "description": str(item.get("description") or "").strip(),
                            "is_default": bool(item.get("is_default", False)),
                            "source_files": [str(s) for s in src_files if str(s).strip()]
                            if isinstance(src_files, list)
                            else [],
                        }
                    )
                if cleaned:
                    return cleaned
        except Exception as err:
            print(f"[Scope Topics] Cảnh báo đọc {path}: {err}")
    return [dict(item) for item in DEFAULT_SCOPE_TOPICS]


def save_scope_topics(topics: List[Dict[str, Any]]) -> str:
    """Lưu danh sách chuyên đề động trực tiếp vào scope_topics.json (tương thích Docker single-file mount)."""
    path = _resolve_scope_topics_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    payload = {
        "updated_at": datetime.now(timezone(timedelta(hours=7))).isoformat(),
        "topics": topics,
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    return path


def get_phase2_fallback_message() -> str:
    """Sinh thông báo từ chối Pha 2 động theo đúng danh sách chuyên đề đang kích hoạt."""
    topics = load_scope_topics()
    names = [t["name"] for t in topics if t.get("name")]
    if not names:
        return PHASE2_FALLBACK_MESSAGE
    return (
        "Hiện tại hệ thống chưa được trang bị kiến thức về phần này, vui lòng đặt các câu hỏi về "
        + ", ".join(names)
        + " và các sự cố mạng liên quan."
    )


def build_dynamic_phase2_scope_prompt_block() -> str:
    """Tạo khối quy tắc lọc Pha 2 động từ scope_topics.json (không chặn cứng chuyên đề mới)."""
    topics = load_scope_topics()
    bullet_lines = []
    for t in topics:
        name = t["name"]
        desc = t.get("description", "").strip()
        if desc:
            bullet_lines.append(f"    * **{name}** ({desc}).")
        else:
            bullet_lines.append(f"    * **{name}**.")
    joined_bullets = "\n".join(bullet_lines)
    return (
        f"  + Đặt `\"in_scope_phase2\": true` KHI VÀ CHỈ KHI chủ đề/ý định của câu hỏi "
        f"(sau khi đã xét lịch sử 3 lượt nếu `is_follow_up = true`) nằm trong danh sách các chuyên đề đang được trang bị dưới đây:\n"
        f"{joined_bullets}\n"
        f"  + Đặt `\"in_scope_phase2\": false` NẾU chủ đề/ý định nằm ngoài toàn bộ danh sách chuyên đề ở trên "
        f"(ví dụ: xây dựng website, lập trình ứng dụng, phần mềm ngoài mạng, hoặc bất kỳ giao thức/chủ đề quản trị mạng nào CHƯA có mặt trong danh sách chuyên đề ở trên)."
    )


def suggest_scope_topics_for_document(
    file_name: str,
    chunks: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Dùng gpt-6-luna phân tích nhanh tiêu đề mục lục & các đoạn đại diện của tài liệu PDF mới tải lên
    để đề xuất danh sách chuyên đề cho Admin xác nhận thêm vào bộ lọc Pha 2.
    """
    llm = APP_RESOURCES.get("llm")
    if llm is None or not chunks:
        return []

    existing_topics = load_scope_topics()
    existing_names = [t["name"] for t in existing_topics]
    existing_norm = {_slugify_topic_id(n) for n in existing_names}

    # Gom danh sách section_title duy nhất (tối đa 45 mục) + tối đa 14 đoạn trích đại diện rải đều toàn tài liệu
    seen_sections = set()
    unique_sections: List[str] = []
    for c in chunks:
        sec = str(c.get("section_title") or "").strip()
        if sec and sec.lower() not in seen_sections:
            seen_sections.add(sec.lower())
            unique_sections.append(sec)
        if len(unique_sections) >= 45:
            break

    sample_indices: List[int] = []
    total = len(chunks)
    if total <= 14:
        sample_indices = list(range(total))
    else:
        step = max(1, total // 14)
        sample_indices = list(range(0, total, step))[:14]

    snippets = []
    for idx in sample_indices:
        c = chunks[idx]
        text = re.sub(r"\s+", " ", str(c.get("snippet_content") or c.get("content") or "")).strip()
        if text:
            snippets.append(f"- [tr.{c.get('page_number', 1)}] {text[:200]}")

    sections_block = "\n".join(f"- {s}" for s in unique_sections) or "(Không có mục lục rõ ràng)"
    snippets_block = "\n".join(snippets) or "(Không có trích đoạn)"
    existing_block = ", ".join(existing_names)

    prompt = f"""Bạn là chuyên gia phân tích tài liệu kỹ thuật cho Hệ thống Trợ lý Quản trị Mạng RAG.
Người quản trị vừa tải lên tài liệu PDF mới: "{file_name}".
Hãy đọc danh sách tiêu đề mục và các đoạn trích đại diện dưới đây để trích xuất các CHUYÊN ĐỀ KIẾN THỨC CHÍNH của tài liệu (tối đa 6 chuyên đề cô đọng, cấp giao thức/công nghệ/mảng kiến thức lớn như BGP, MPLS, VPN/IPsec, QoS, STP, Port Security, Wireless/WLAN, Firewall ASA, SNMP, IPv6, VLAN, OSPF, NAT, ACL, DHCP, DNS...).

Danh sách chuyên đề ĐÃ CÓ sẵn trong bộ lọc Pha 2 hiện tại:
{existing_block}

Tiêu đề các mục trong tài liệu "{file_name}":
{sections_block}

Các đoạn trích đại diện:
{snippets_block}

Yêu cầu:
- Trả về các chuyên đề cốt lõi thực sự có nội dung chính trong tài liệu (không liệt kê lặt vặt tên bài lab hay tiêu đề chung chung như "Giới thiệu", "Mục tiêu", "Tài liệu tham khảo").
- Với mỗi chuyên đề:
  + "name": Tên chuyên đề ngắn gọn, chuẩn kỹ thuật (2-35 ký tự, vd: "BGP", "IPsec VPN", "Port Security", "IPv6").
  + "description": Mô tả ngắn gọn các khái niệm/lệnh/từ khóa liên quan (10-25 từ) để bộ lọc Pha 2 nhận diện chính xác.
  + "already_exists": true nếu chuyên đề này đã nằm trong danh sách ĐÃ CÓ sẵn ở trên, ngược lại false.

BẮT BUỘC chỉ trả về đúng 1 JSON hợp lệ:
{{"suggested_topics": [{{"name": "BGP", "description": "Định tuyến liên miền eBGP, iBGP, AS-Path, thuộc tính chọn đường BGP", "already_exists": false}}]}}"""

    try:
        raw_reply = _call_llm(
            prompt,
            phase_label=f"OpenAI {LLM_MODEL_NAME} (Phân tích chuyên đề tài liệu mới)",
            max_completion_tokens=600,
        )
        parsed = extract_json_from_llm_response(raw_reply)
        raw_list = parsed.get("suggested_topics") if isinstance(parsed, dict) else []
        if not isinstance(raw_list, list):
            return []

        results: List[Dict[str, Any]] = []
        seen_out = set()
        for item in raw_list:
            if not isinstance(item, dict):
                continue
            name = re.sub(r"\s+", " ", str(item.get("name") or "")).strip()
            if not name or len(name) < 2:
                continue
            slug = _slugify_topic_id(name)
            if slug in seen_out:
                continue
            seen_out.add(slug)
            desc = re.sub(r"\s+", " ", str(item.get("description") or "")).strip()
            already_exists = bool(item.get("already_exists", False)) or (slug in existing_norm)
            results.append(
                {
                    "id": slug,
                    "name": name,
                    "description": desc,
                    "already_exists": already_exists,
                }
            )
            if len(results) >= 6:
                break
        return results
    except Exception as err:
        print(f"[Scope Topics] Cảnh báo phân tích chuyên đề bằng LLM cho {file_name}: {err}")
        return []

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
LLM_MODEL_NAME = os.getenv("OPENAI_MODEL", "gpt-6-luna").strip() or "gpt-6-luna"
LLM_REASONING_EFFORT = "none"
LLM_TEMPERATURE = 0.0
LLM_MAX_COMPLETION_TOKENS = 4096

APP_RESOURCES = {}


def _call_llm(
    prompt: str,
    phase_label: Optional[str] = None,
    max_completion_tokens: int = LLM_MAX_COMPLETION_TOKENS,
) -> str:
    """Gọi OpenAI Chat Completions API (gpt-6-luna, reasoning_effort='none', temperature=0.0)."""
    llm = APP_RESOURCES.get("llm")
    if llm is None:
        raise HTTPException(status_code=500, detail="Chưa cấu hình LLM.")
    label = phase_label or f"OpenAI {LLM_MODEL_NAME}"
    try:
        resp = llm.chat.completions.create(
            model=LLM_MODEL_NAME,
            messages=[{"role": "user", "content": prompt}],
            reasoning_effort=LLM_REASONING_EFFORT,
            temperature=LLM_TEMPERATURE,
            max_completion_tokens=max_completion_tokens,
        )
        return (resp.choices[0].message.content or "").strip()
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Lỗi khi gọi {label}: {e}")

SUBTRACTED_PAGE_PATHS = [
    "/app/subtracted_page.json",
    os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "subtracted_page.json")),
    os.path.abspath(os.path.join(os.path.dirname(__file__), "subtracted_page.json")),
]


def _resolve_subtracted_page_file() -> str:
    for p in SUBTRACTED_PAGE_PATHS:
        if os.path.isfile(p) and os.path.getsize(p) > 0:
            return p
    for p in SUBTRACTED_PAGE_PATHS:
        if os.path.isfile(p):
            return p
    return SUBTRACTED_PAGE_PATHS[0]


_SUBTRACTED_PAGES_CACHE: Optional[Dict[str, int]] = None


def load_subtracted_pages_map(force_reload: bool = False) -> Dict[str, int]:
    """Đọc file subtracted_page.json ánh xạ tên tệp PDF -> số trang phần đầu đã xóa (n), có cache trong RAM."""
    global _SUBTRACTED_PAGES_CACHE
    if _SUBTRACTED_PAGES_CACHE is not None and not force_reload:
        return _SUBTRACTED_PAGES_CACHE
    for p in SUBTRACTED_PAGE_PATHS:
        if os.path.isfile(p):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    data = json.load(f)
                if isinstance(data, dict):
                    _SUBTRACTED_PAGES_CACHE = {str(k): max(0, int(v or 0)) for k, v in data.items()}
                    return _SUBTRACTED_PAGES_CACHE
            except Exception:
                continue
    _SUBTRACTED_PAGES_CACHE = {}
    return _SUBTRACTED_PAGES_CACHE


def get_subtracted_page_offset(file_name: str) -> int:
    """Lấy giá trị n (số trang đầu đã xóa) của file_name từ subtracted_page.json."""
    if not file_name:
        return 0
    mapping = load_subtracted_pages_map()
    safe_name = os.path.basename(file_name.strip())
    if safe_name in mapping:
        return max(0, int(mapping[safe_name]))
    norm_target = unicodedata.normalize("NFC", safe_name).lower()
    for k, v in mapping.items():
        if unicodedata.normalize("NFC", k).lower() == norm_target:
            return max(0, int(v))
    return 0


def update_subtracted_page_file(file_name: str, subtracted_pages: int) -> Dict[str, int]:
    """Cập nhật key-value {file_name: n} vào file subtracted_page.json."""
    global _SUBTRACTED_PAGES_CACHE
    safe_name = os.path.basename(file_name.strip())
    norm_target = unicodedata.normalize("NFC", safe_name).lower()
    mapping = dict(load_subtracted_pages_map(force_reload=True))

    # Nếu đã có key tương ứng (kể cả khác chuẩn NFC/NFD) thì xóa key cũ trước khi gán
    keys_to_remove = [
        k for k in mapping.keys() if unicodedata.normalize("NFC", k).lower() == norm_target
    ]
    for k in keys_to_remove:
        mapping.pop(k, None)

    mapping[safe_name] = max(0, int(subtracted_pages or 0))
    _SUBTRACTED_PAGES_CACHE = mapping

    target_file = _resolve_subtracted_page_file()
    try:
        with open(target_file, "w", encoding="utf-8") as f:
            json.dump(mapping, f, ensure_ascii=False, indent=4)
    except Exception as e:
        print(f"[subtracted_page.json] Cảnh báo ghi file {target_file}: {e}")
    return mapping


def remove_from_subtracted_page_file(file_name: str) -> Dict[str, int]:
    """Xóa key-value của file_name khỏi subtracted_page.json khi xóa tài liệu."""
    global _SUBTRACTED_PAGES_CACHE
    safe_name = os.path.basename(file_name.strip())
    norm_target = unicodedata.normalize("NFC", safe_name).lower()
    mapping = dict(load_subtracted_pages_map(force_reload=True))

    keys_to_remove = [
        k for k in mapping.keys() if unicodedata.normalize("NFC", k).lower() == norm_target
    ]
    for k in keys_to_remove:
        mapping.pop(k, None)
    _SUBTRACTED_PAGES_CACHE = mapping

    target_file = _resolve_subtracted_page_file()
    try:
        with open(target_file, "w", encoding="utf-8") as f:
            json.dump(mapping, f, ensure_ascii=False, indent=4)
    except Exception as e:
        print(f"[subtracted_page.json] Cảnh báo xóa key trong {target_file}: {e}")
    return mapping


def apply_subtracted_pages_to_docstore(docstore: Dict[int, Dict[str, Any]]) -> None:
    """
    Đồng bộ toàn bộ các chunk trong index.pkl sao cho:
    - vector_id lưu chỉ số véc-tơ tương ứng trong index.faiss
    - pdf_page lưu số trang vật lý (1-based, bắt đầu từ 1 ở trang đầu tiên)
    - page_number lưu số trang thực tế = pdf_page + n (từ subtracted_page.json)
    """
    if not isinstance(docstore, dict):
        return
    for vec_idx, item in docstore.items():
        if not isinstance(item, dict):
            continue
        item["vector_id"] = int(item.get("vector_id", vec_idx))
        src_file = item.get("source_file") or item.get("file_name", "")
        item["source_file"] = src_file
        item["file_name"] = src_file
        snippet_val = item.get("snippet_content") or item.get("content", "")
        item["snippet_content"] = snippet_val
        item["content"] = snippet_val

        offset_n = get_subtracted_page_offset(src_file)
        if "pdf_page" not in item:
            cid = str(item.get("chunk_id", ""))
            m = re.search(r"_p(\d+)_c\d+$", cid)
            if m:
                item["pdf_page"] = int(m.group(1))
            else:
                item["pdf_page"] = int(item.get("page_number", 1))
        item["page_number"] = int(item["pdf_page"]) + offset_n


def save_chunk_preview_from_docstore(docstore: Dict[int, Dict[str, Any]]) -> None:
    """Đồng bộ file chunk_preview.json khi có thay đổi trong docstore (index.pkl)."""
    if not isinstance(docstore, dict):
        return
    preview_items = []
    for idx in sorted(docstore.keys()):
        item = docstore[idx]
        if not isinstance(item, dict):
            continue
        snippet_val = item.get("content") or item.get("snippet_content", "")
        preview_items.append(
            {
                "vector_id": int(item.get("vector_id", idx)),
                "chunk_id": item.get("chunk_id", ""),
                "file_name": item.get("file_name") or item.get("source_file", ""),
                "section_title": item.get("section_title", "Tổng quan"),
                "page_number": int(item.get("page_number", 1)),
                "token_count": int(item.get("token_count", count_tokens(snippet_val))),
                "char_count": int(item.get("char_count", len(snippet_val))),
                "content": snippet_val,
            }
        )
    for path in (CHUNK_PREVIEW_PATH, INDEX_CHUNK_PREVIEW_PATH):
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f_prev:
                json.dump(preview_items, f_prev, ensure_ascii=False, indent=2)
        except Exception:
            pass


# =============================================================================
# TỪ ĐIỂN CHUẨN HÓA THUẬT NGỮ CHUYÊN NGÀNH CISCO
# =============================================================================
CISCO_ACRONYMS = {
    r"\bg0/0\b": "GigabitEthernet 0/0",
    r"\bg0/1\b": "GigabitEthernet 0/1",
    r"\bfa0/0\b": "FastEthernet 0/0",
    r"\bf0/0\b": "FastEthernet 0/0",
    r"\bs0/0/0\b": "Serial 0/0/0",
    r"\bint\b": "interface",
    r"\bconf t\b": "configure terminal",
    r"\bsh ip ro\b": "show ip route",
    r"\bsh ip int br\b": "show ip interface brief",
    r"\bsh run\b": "show running-config",
    r"\bdef gw\b": "default-gateway",
}

def extract_json_from_llm_response(text: str) -> dict:
    """
    Bóc tách JSON hợp lệ từ phản hồi của LLM, tránh cắt nhầm khi giá trị chuỗi
    chứa các khối mã markdown lồng nhau (ví dụ ```cisco ... ```).
    """
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, count=1)
        if cleaned.endswith("```"):
            cleaned = cleaned[:-3].strip()

    # Tìm khối JSON ngoài cùng từ '{' đầu tiên đến '}' cuối cùng
    start_idx = cleaned.find("{")
    end_idx = cleaned.rfind("}")
    if start_idx != -1 and end_idx != -1 and end_idx >= start_idx:
        cleaned = cleaned[start_idx : end_idx + 1]

    return json.loads(cleaned)

CISCO_TYPO_FIXES = {
    r"\bcấu\s+hinh\b": "cấu hình",
    r"\bcau\s+hinh\b": "cấu hình",
    r"\bosp\b": "ospf",
    r"\btrun\b": "trunk",
    r"\bvlans\b": "VLAN",
}

_QUERY_PREFIX_FILLER_RE = re.compile(
    r"^(?:"
    r"(?:tao|mình|tôi|em|bạn|ad)\s+(?:muốn|muôn|cần|đang\s+muốn)\s+"
    r"(?:hiểu|hỏi|tìm\s+hiểu|xem|biết|nắm)\s+(?:về\s+)?|"
    r"cho\s+(?:tao|mình|tôi|em)\s+(?:hỏi|biết)\s+(?:về\s+)?|"
    r"(?:cho\s+hỏi|hãy\s+(?:giải\s+thích|trình\s+bày|hướng\s+dẫn))(?:\s+về)?\s+"
    r")",
    re.IGNORECASE,
)

def preprocess_cisco_query(query: str) -> str:
    """
    Tiền xử lý câu hỏi: làm sạch khoảng trắng, lược cụm mở đầu giao tiếp dư thừa,
    sửa lỗi gõ phổ biến và ánh xạ thuật ngữ viết tắt chuyên ngành Cisco để tăng độ phủ truy xuất.
    """
    text = query.strip()
    # Chuẩn hóa khoảng trắng dư thừa
    text = re.sub(r"\s+", " ", text)
    # Loại bỏ cụm mở đầu giao tiếp dư thừa ở đầu câu (nếu phía sau vẫn còn nội dung)
    stripped = _QUERY_PREFIX_FILLER_RE.sub("", text).strip()
    if len(stripped) >= 3:
        text = stripped
    # Sửa lỗi gõ phổ biến trong tiếng Việt / thuật ngữ mạng
    for pattern, replacement in CISCO_TYPO_FIXES.items():
        text = re.sub(pattern, replacement, text, flags=re.IGNORECASE)
    # Mở rộng nhẹ các thuật ngữ viết tắt đơn lẻ chưa có dạng đầy đủ trong câu
    if re.search(r"\btrunk\b", text, re.I) and not re.search(r"\btrunking\b|802\.1q", text, re.I):
        text = re.sub(r"\btrunk\b", "trunk trunking 802.1Q", text, flags=re.I)
    if re.search(r"\bvtp\b", text, re.I) and "trunking protocol" not in text.lower():
        text = re.sub(r"\bvtp\b", "VTP VLAN Trunking Protocol", text, flags=re.I)
    if re.search(r"\bstp\b", text, re.I) and "spanning tree" not in text.lower():
        text = re.sub(r"\bstp\b", "STP Spanning Tree Protocol", text, flags=re.I)
    if re.search(r"\bnat\b", text, re.I) and "address translation" not in text.lower():
        text = re.sub(r"\bnat\b", "NAT Network Address Translation", text, flags=re.I)
    # Ánh xạ từ viết tắt CLI
    for pattern, replacement in CISCO_ACRONYMS.items():
        text = re.sub(pattern, replacement, text, flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", text).strip()


NETWORKING_KEYWORD_RE = re.compile(
    r"(?:"
    r"\b(?:vlan|vtp|ospf|eigrp|bgp|isis|mpls|stp|rstp|pvst|trunk|trunking|dot1q|802\.1q|"
    r"etherchannel|lacp|pagp|dhcp|dns|nat|pat|acl|access-list|routing|router|routed|"
    r"switchport|switching|firewall|snmp|syslog|ntp|ssh|telnet|icmp|traceroute|tracert|"
    r"ping|arp|rarp|tcp/ip|tcp|udp|ipv4|ipv6|cidr|vlsm|subnet|subnetting|wildcard|"
    r"roas|svi|hsrp|vrrp|glbp|lldp|cdp|ipsec|vpn|gre|pppoe|hdlc|frame-relay|sd-wan|"
    r"vxlan|qos|voip|cisco|ccna|ccnp|packet\s+tracer|gns3|eve-ng|gigabitethernet|"
    r"fastethernet|loopback|subinterface|default-gateway|default\s+gateway|"
    r"configure\s+terminal|no\s+shutdown|show\s+ip|show\s+run|show\s+running-config|"
    r"show\s+vlan|show\s+interface|port-security|bpdu|802\.1x|radius|tacacs|wlan|ssid|"
    r"access\s+point|wi-fi|wifi|csmacd|csma/cd|duplex|osi)\b|"
    r"\b(?:layer|tầng)\s*[1-7]\b|"
    r"\bswitch\s+(?:cisco|layer|tầng|mạng|2|3|\d{4})\b|"
    r"(?:cấu\s+hình|lệnh\s+cấu\s+hình)\s+switch\b|"
    r"(?:mạng\s+máy\s+tính|quản\s+trị\s+mạng|hệ\s+thống\s+mạng|thiết\s+bị\s+mạng|"
    r"kỹ\s+sư\s+mạng|giao\s+thức\s+mạng|bảng\s+định\s+tuyến|định\s+tuyến|"
    r"chuyển\s+mạch|bảng\s+mac|địa\s+chỉ\s+mac|địa\s+chỉ\s+ip|chia\s+mạng|mạng\s+lan|"
    r"mạng\s+wan|cổng\s+console|dây\s+console|kết\s+nối\s+console|cổng\s+mạng|"
    r"cáp\s+mạng|cáp\s+thẳng|cáp\s+chéo|rj45|tầng\s+vật\s+lý|tầng\s+liên\s+kết|tầng\s+mạng)|"
    r"\b(?:\d{1,3}\.){3}\d{1,3}(?:/\d{1,2})?\b"
    r")",
    re.IGNORECASE,
)


def _is_obvious_networking_query(query: str) -> bool:
    """Kiểm tra nhanh câu hỏi có chứa thuật ngữ mạng máy tính/Cisco rõ ràng hay không."""
    if not query or not query.strip():
        return False
    if NETWORKING_KEYWORD_RE.search(query):
        return True
    # Kiểm tra thêm tên các chuyên đề động do Admin mở rộng trong scope_topics.json
    q_lower = query.lower()
    for t in load_scope_topics():
        t_name = str(t.get("name") or "").strip().lower()
        if len(t_name) >= 2 and re.search(rf"(?<!\w){re.escape(t_name)}(?!\w)", q_lower):
            return True
    expanded = preprocess_cisco_query(query)
    return bool(NETWORKING_KEYWORD_RE.search(expanded))


def build_out_of_domain_answer(topic: Optional[str] = None) -> str:
    """Sinh thông báo chuẩn khi câu hỏi nằm ngoài lĩnh vực quản trị mạng máy tính (đọc động theo scope_topics.json)."""
    clean_topic = re.sub(r"\s+", " ", (topic or "")).strip("()\"'.,:; ")
    clean_topic = re.sub(
        r"^(?:về|trong\s+lĩnh\s+vực|lĩnh\s+vực)\s+",
        "",
        clean_topic,
        flags=re.IGNORECASE,
    ).strip()
    topic_phrase = f" về {clean_topic}" if clean_topic else " ngoài lĩnh vực mạng máy tính"
    active_names = [t["name"] for t in load_scope_topics() if t.get("name")]
    scope_text = ", ".join(active_names) if active_names else "VLAN, OSPF, TRUNKING, DHCP, DNS, NAT, ROUTING, ACL, L1, L2, L3"
    return (
        f"Tôi là trợ lý quản trị mạng, tôi không được trang bị các tri thức{topic_phrase}. "
        f"Vui lòng hỏi các vấn đề liên quan tới {scope_text}."
    )


def _normalize_domain_tier(raw_tier: str) -> str:
    val = re.sub(r"\s+", "_", (raw_tier or "").strip().upper())
    if val in (DOMAIN_MANG, "MANG_MAY_TINH", "CHINH_THONG", "CORE", "NETWORKING"):
        return DOMAIN_MANG
    if val in (DOMAIN_GAN, "LINH_VUC_GAN", "NEAR", "ADJACENT"):
        return DOMAIN_GAN
    if val in (DOMAIN_KHAC_XA, "LINH_VUC_KHAC_XA", "FAR_IT", "FAR"):
        return DOMAIN_KHAC_XA
    if val in (DOMAIN_KHAC_BIET, "LINH_VUC_KHAC_BIET", "DIFFERENT", "OUT_OF_DOMAIN"):
        return DOMAIN_KHAC_BIET
    return DOMAIN_GAN


def _normalize_intent(raw_intent: str, session_type: str) -> str:
    if session_type == "TROUBLESHOOT":
        return INTENT_TROUBLESHOOT
    val = re.sub(r"\s+", "_", (raw_intent or "").strip().upper())
    if val in (INTENT_CONFIG_GUIDE, "CONFIG", "CONFIGURATION", "CAU_HINH"):
        return INTENT_CONFIG_GUIDE
    return INTENT_GENERAL_NETWORK


_DOMAIN_TIER_GUIDE = """Phân loại "domain_tier" thành ĐÚNG 1 trong 4 giá trị sau:
- "MANG": Trực tiếp thuộc Mạng máy tính / Quản trị hạ tầng mạng / Thiết bị Router & Switch Cisco IOS (VLAN, VTP, Trunking, STP, EtherChannel, OSPF, EIGRP, RIP, Static Route, DHCP, DNS, NAT/PAT, ACL, mô hình OSI Layer 1-4, địa chỉ IP/Subnet/VLSM, cổng console, cáp mạng, lệnh CLI Cisco IOS, hoặc log output thiết bị mạng).
- "GAN": Lĩnh vực GẦN với mạng máy tính — không phải cấu hình Cisco IOS thuần túy nhưng có giao thoa kiến thức truyền thông mạng (ví dụ: giao thức ứng dụng HTTP/HTTPS/FTP/SMTP/SNMP, khái niệm BGP/MPLS/IPv6/QoS/VPN/tường lửa bảo vệ mạng, bảo mật hệ thống mạng, quản trị dịch vụ mạng Windows Server như Web Server IIS/DHCP Server/RRAS).
- "KHAC_XA": Thuộc ngành Công nghệ thông tin / Khoa học máy tính nhưng KHÁC XA chuyên môn quản trị mạng hạ tầng (ví dụ: lập trình & xây dựng website, HTML/CSS/React/NodeJS, SQL/CSDL, thuật toán mật mã học thuần lý thuyết hoặc môn An toàn bảo mật thông tin như RSA/AES/SHA/chữ ký số, AI/Machine Learning, phát triển app mobile/game, lập trình C++/Java/Python không phải mạng, thiết kế đồ họa/UI).
- "KHAC_BIET": Hoàn toàn ngoài CNTT & mạng máy tính (nấu ăn, thời tiết, thể thao, y tế, tài chính, văn học, toán phổ thông, giải trí, chào hỏi xã giao...)."""

_INTENT_CONFIG_GUIDE = """Phân loại "intent" (CHỈ áp dụng cho phiên hỏi đáp/cấu hình, KHÔNG bắt máy móc theo từ khóa "cấu hình"):
- "CONFIG_GUIDE": Người dùng muốn biết cách cấu hình, thiết lập, cài đặt, triển khai, mở/chặn tính năng hoặc chuỗi lệnh thực hiện trên thiết bị mạng (ví dụ: "Làm sao để hai VLAN ping thấy nhau?", "Cách cấp IP động trên Router Cisco", "Chặn dải 10.0.0.0 truy cập server", "Thiết lập OSPF đơn vùng").
- "GENERAL_NETWORK": Người dùng hỏi khái niệm, lý thuyết, nguyên lý, so sánh, ưu nhược điểm, giải thích lý do hoặc hỏi ý nghĩa một lệnh đơn lẻ (ví dụ: "OSPF là gì?", "Tại sao cần cấu hình VLAN?", "Lệnh show ip route xem được gì?", "So sánh Router và Switch Layer 3")."""

_PHASE2_ALLOWED_SCOPE_GUIDE = """Kiểm tra phạm vi kiến thức được trang bị ở Pha 2 (CHỈ CHO PHÉP TRẢ LỜI TRONG DANH MỤC SAU):
- Hệ thống CHỈ được trang bị và phép trả lời các câu hỏi/sự cố nằm trong phạm vi:
  1. Các chuyên đề kỹ thuật mạng trọng tâm: **VLAN**, **Trunk** (Trunking, IEEE 802.1Q, Native VLAN, VTP), **Routing** (Static Route, Default Route, RIP, EIGRP, bảng định tuyến, Administrative Distance, Metric), **OSPF** (Single-area, Multi-area, Neighbor, DR/BDR, LSA, Cost), **NAT** (Static NAT, Dynamic NAT, PAT / NAT Overload), **ACL** (Standard ACL, Extended ACL, Wildcard mask), **DHCP** (DORA, DHCP Server/Relay/Client), **DNS**.
  2. Các vấn đề/sự cố liên quan đến **L1 (Layer 1 - Vật lý)** (cáp mạng thẳng/chéo, đầu bấm RJ45, cổng Console, Repeater, Hub, đèn/trạng thái cổng vật lý, cơ sở hạ tầng thực hành), **L2 (Layer 2 - Liên kết dữ liệu)** (Switch, bảng MAC, địa chỉ MAC, Bridge, STP / Spanning Tree, đóng gói khung), **L3 (Layer 3 - Mạng)** (Router, địa chỉ IPv4, Subnet Mask, chia mạng con Subnetting/VLSM, Default Gateway, Ping/ICMP, Traceroute, ARP, mô hình OSI/TCP-IP gắn với L1/L2/L3) và **DHCP, DNS**.
- NẾU ý định/chủ đề của người dùng (dù ở Pha 1 thuộc `GAN` hay `MANG`) **NẰM NGOÀI** danh mục trên — ví dụ:
  + Các chủ đề giao thoa CNTT thuộc lĩnh vực Gần (`GAN`) như: xây dựng website, triển khai ứng dụng mạng, cài đặt/quản trị Web Server (IIS/Apache/Nginx), FTP Server, Mail Server, quản trị người dùng Windows Server/Active Directory...
  + Hoặc các công nghệ mạng ngoài danh mục được trang bị như: BGP, MPLS, IS-IS, VPN/IPsec, GRE, Firewall ASA, SD-WAN, VXLAN, QoS, VoIP, SNMP, NTP, Syslog, RADIUS/TACACS+, Wireless/WLAN Controller...
  -> BẮT BUỘC kích hoạt **Fallback Pha 2** bằng cách đặt `EVIDENCE_LEVEL = NONE`, để trống `USED_CHUNKS` và để RỖNG hoàn toàn phần trả lời!"""


def _truncate_history_text(text: str, max_chars: int) -> str:
    cleaned = (text or "").strip()
    if len(cleaned) <= max_chars:
        return cleaned
    return f"{cleaned[:max_chars].rstrip()}..."


def _normalize_chat_history(
    history: Optional[List[Any]],
    max_turns: int = 3,
) -> List[Dict[str, str]]:
    """Chuẩn hóa và giữ tối đa `max_turns` lượt hỏi đáp gần nhất (<= 6 tin nhắn)."""
    if not history or max_turns <= 0:
        return []
    normalized: List[Dict[str, str]] = []
    for item in history:
        if isinstance(item, dict):
            raw_role = str(item.get("role") or "")
            raw_content = str(item.get("content") or "")
        else:
            raw_role = str(getattr(item, "role", "") or "")
            raw_content = str(getattr(item, "content", "") or "")
        role_lower = raw_role.strip().lower()
        role = "assistant" if role_lower in ("assistant", "ai", "bot", "model") else "user"
        max_len = 1200 if role == "assistant" else 400
        content = _truncate_history_text(raw_content, max_len)
        if content:
            normalized.append({"role": role, "content": content})
    return normalized[-(max_turns * 2):]


def _format_history_block(history_items: Optional[List[Dict[str, str]]]) -> str:
    if not history_items:
        return ""
    lines = []
    for msg in history_items:
        speaker = "Trợ lý" if msg.get("role") == "assistant" else "Người dùng"
        lines.append(f"- {speaker}: {msg.get('content', '')}")
    return "\n".join(lines)


def _resolve_query_with_history(
    query: str,
    history_items: List[Dict[str, str]],
) -> Dict[str, Any]:
    """
    Xác định câu hỏi hiện tại có liên quan/nối tiếp 3 lượt lịch sử gần nhất hay chuyển chủ đề.
    Nếu là câu hỏi nối tiếp (vd: 'chi tiết hơn được không'), viết lại thành câu truy vấn độc lập
    để FAISS + BAAI/bge-reranker-base truy xuất đúng tài liệu; nếu chuyển chủ đề, giữ nguyên query gốc.
    """
    default_res: Dict[str, Any] = {
        "is_follow_up": False,
        "standalone_query": query,
        "intent_hint": None,
        "topic_hint": "",
    }
    if not history_items or APP_RESOURCES.get("llm") is None:
        return default_res

    history_text = _format_history_block(history_items)
    resolver_prompt = f"""Bạn là bộ phân tích ngữ cảnh hội thoại (Conversation Context Resolver) cho Hệ thống Trợ lý Quản trị Mạng Cisco.
Dưới đây là lịch sử tối đa 3 lượt hỏi đáp gần nhất và câu hỏi mới của người dùng.

NHIỆM VỤ:
1. Xác định `is_follow_up` (`true` hoặc `false`):
   - Trả về `true` KHI VÀ CHỈ KHI câu hỏi mới phụ thuộc vào ngữ cảnh trước đó (ví dụ: "chi tiết hơn được không", "cụ thể từng bước đi", "lệnh kiểm tra thì sao", "cho ví dụ minh họa", "còn cách khác không", "giải thích kỹ hơn phần trên", hoặc dùng đại từ thay thế như "nó", "giao thức này", "bước đó").
   - Trả về `false` nếu câu hỏi mới mang đầy đủ chủ đề riêng hoặc ĐỔI SANG CHỦ ĐỀ KHÁC (ví dụ: đang hỏi VLAN chuyển sang "RSA là gì", "xây dựng website cần làm gì", "nấu phở", hoặc câu hỏi cấu hình hoàn toàn mới như "cấu hình OSPF").
2. Trường `standalone_query`:
   - Nếu `is_follow_up = true`: viết lại câu hỏi mới thành 1 câu truy vấn tiếng Việt đầy đủ ngữ cảnh mạng từ lịch sử để hệ thống tìm kiếm vector truy xuất chính xác tài liệu (giữ rõ tên công nghệ/giao thức/thiết bị từ lịch sử + mong muốn làm rõ của câu mới, ví dụ: "hướng dẫn chi tiết các bước và lệnh cấu hình VLAN trên Switch Cisco").
   - Nếu `is_follow_up = false`: giữ NGUYÊN VĂN câu hỏi mới, TUYỆT ĐỐI không ghép từ khóa từ lịch sử cũ vào.
3. Trường `intent`: chọn `"CONFIG_GUIDE"` (muốn cấu hình/làm rõ các bước lệnh), `"GENERAL_NETWORK"` (hỏi lý thuyết/giải thích), hoặc `""` nếu ngoài chuyên ngành mạng/không chắc.
4. Trường `topic`: cụm danh từ ngắn gọn (2-6 từ) mô tả đúng chủ đề câu hỏi mới (nếu `is_follow_up = true`, giữ đúng chủ đề đang nối tiếp).

BẮT BUỘC chỉ trả về JSON hợp lệ theo mẫu:
{{"is_follow_up": true, "standalone_query": "...", "intent": "CONFIG_GUIDE", "topic": "..."}}

Lịch sử hội thoại gần đây (từ cũ đến mới):
{history_text}

Câu hỏi mới của người dùng:
{query}"""

    raw_reply = _call_llm(
        resolver_prompt,
        phase_label=f"OpenAI {LLM_MODEL_NAME} (Ngữ cảnh 3 lượt)",
        max_completion_tokens=300,
    )
    try:
        data = extract_json_from_llm_response(raw_reply)
        is_follow_up = bool(data.get("is_follow_up", False))
        standalone = str(data.get("standalone_query") or "").strip()
        raw_intent = str(data.get("intent") or "").strip()
        intent_hint = _normalize_intent(raw_intent, "CONFIG_LOOKUP") if raw_intent else None
        topic_hint = str(data.get("topic") or "").strip()
        return {
            "is_follow_up": is_follow_up,
            "standalone_query": standalone if (is_follow_up and standalone) else query,
            "intent_hint": intent_hint if is_follow_up else None,
            "topic_hint": topic_hint if is_follow_up else "",
        }
    except Exception:
        return default_res


def classify_query_phase1(
    query: str,
    session_type: str = "CONFIG_LOOKUP",
    raise_on_llm_error: bool = False,
    history_items: Optional[List[Dict[str, str]]] = None,
) -> Dict[str, str]:
    """
    Pha 1: Phân loại chính xác mức độ lĩnh vực (MANG / GAN / KHAC_XA / KHAC_BIET),
    ý đồ thực sự của câu hỏi (CONFIG_GUIDE / GENERAL_NETWORK / TROUBLESHOOT) và chủ đề (topic).
    Dùng khi truy xuất trả về rỗng (FALLBACK) hoặc gọi phân loại độc lập; tránh tốn thêm lượt LLM
    khi đường luồng chính đã gộp Pha 1 + Pha 2 trong một lời gọi duy nhất.
    """
    fallback_tier = DOMAIN_MANG if _is_obvious_networking_query(query) else DOMAIN_GAN
    fallback_intent = (
        INTENT_TROUBLESHOOT
        if session_type == "TROUBLESHOOT"
        else (
            INTENT_CONFIG_GUIDE
            if re.search(r"\b(?:cấu\s+hình|thiết\s+lập|cài\s+đặt|làm\s+sao\s+để|cách\s+tạo|gán\s+ip)\b", query, re.I)
            else INTENT_GENERAL_NETWORK
        )
    )

    llm = APP_RESOURCES.get("llm")
    if llm is None:
        return {
            "domain_tier": fallback_tier,
            "intent": fallback_intent,
            "topic": "",
        }

    if session_type == "TROUBLESHOOT":
        intent_instruction = '- Trường "intent" cố định trả về "TROUBLESHOOT".'
    else:
        intent_instruction = _INTENT_CONFIG_GUIDE

    history_text = _format_history_block(history_items)
    history_section = (
        f"\nLịch sử hội thoại gần đây (tối đa 3 lượt trước - CHỈ dùng để hiểu câu hỏi nối tiếp; nếu câu hỏi mới chuyển sang chủ đề khác thì PHẢI phân loại ĐỘC LẬP câu hỏi mới, TUYỆT ĐỐI không mượn chủ đề cũ để hợp thức hóa câu hỏi ngoài phạm vi):\n{history_text}\n"
        if history_text
        else ""
    )

    classifier_prompt = f"""Bạn là bộ phân loại Pha 1 (Domain & Intent Classifier) cho Hệ thống Trợ lý Quản trị Mạng Cisco.
Hãy đọc kỹ nội dung người dùng và phân loại chính xác theo 2 trục: LĨNH VỰC (`domain_tier`) và Ý ĐỒ (`intent`).

1. {_DOMAIN_TIER_GUIDE}

2. {intent_instruction}

3. Trường "topic":
- Ghi cụm danh từ tiếng Việt ngắn gọn (2-6 từ) mô tả đúng chủ đề câu hỏi (ví dụ: "lập trình và xây dựng website", "thuật toán mật mã RSA", "nấu ăn", "quản trị mạng OSPF").

BẮT BUỘC chỉ trả về JSON hợp lệ theo mẫu:
{{"domain_tier": "MANG", "intent": "{ 'TROUBLESHOOT' if session_type == 'TROUBLESHOOT' else 'CONFIG_GUIDE' }", "topic": "chủ đề ngắn gọn"}}
{history_section}
Nội dung người dùng:
{query}"""

    try:
        raw_reply = _call_llm(
            classifier_prompt,
            phase_label=f"OpenAI {LLM_MODEL_NAME} (Pha 1)",
        )
    except HTTPException:
        if raise_on_llm_error:
            raise
        return {
            "domain_tier": fallback_tier,
            "intent": fallback_intent,
            "topic": "",
        }

    try:
        data = extract_json_from_llm_response(raw_reply)
        domain_tier = _normalize_domain_tier(str(data.get("domain_tier", "")))
        intent = _normalize_intent(str(data.get("intent", "")), session_type)
        topic = str(data.get("topic") or "").strip()
        return {
            "domain_tier": domain_tier,
            "intent": intent,
            "topic": topic,
        }
    except Exception:
        return {
            "domain_tier": fallback_tier,
            "intent": fallback_intent,
            "topic": "",
        }


def classify_networking_domain(query: str) -> Tuple[bool, str]:
    """Wrapper tương thích ngược trả về (có_thuộc_mạng_hoặc_gần, topic)."""
    res = classify_query_phase1(query, session_type="CONFIG_LOOKUP")
    return res["domain_tier"] in (DOMAIN_MANG, DOMAIN_GAN), res["topic"]


def preprocess_and_gate_query_2phase(
    query: str,
    session_type: str = "CONFIG_LOOKUP",
    history_items: Optional[List[Dict[str, str]]] = None,
) -> Dict[str, Any]:
    """
    BƯỚC TIỀN XỬ LÝ CÂU TRUY VẤN (HỢP NHẤT LỊCH SỬ 3 LƯỢT + PHA 1 + PHA 2):
    - Thực hiện ngay từ đầu trước khi gọi FAISS / Reranker.
    - Pha 1 (Phân loại lĩnh vực): KHAC_BIET / KHAC_XA -> Kích hoạt Fallback Pha 1, trả lời ngay và DỪNG LUÔN.
    - Pha 2 (Nhận diện ý định & Kiểm tra phạm vi VLAN, Trunk, Routing, OSPF, NAT, ACL, DHCP, DNS, L1, L2, L3):
      + Nếu nằm ngoài phạm vi trên -> Kích hoạt Fallback Pha 2, trả lời ngay và DỪNG LUÔN.
      + Nếu nằm trong phạm vi -> Trả về standalone_query và intent (CONFIG_GUIDE / GENERAL_NETWORK) để đi xuống FAISS + Reranker.
    """
    history_text = _format_history_block(history_items) if session_type == "CONFIG_LOOKUP" else ""
    history_block = (
        f"\nLịch sử hội thoại (tối đa 3 lượt gần nhất, từ cũ đến mới):\n{history_text}\n"
        if history_text
        else ""
    )

    if session_type == "TROUBLESHOOT":
        intent_block = '- Trường "intent": cố định là "TROUBLESHOOT".'
        history_instruction = '- Trường "is_follow_up": false, "standalone_query": giữ nguyên triệu chứng.'
    else:
        intent_block = f"2. PHA 2 — NHẬN DIỆN Ý ĐỊNH (`intent`):\n{_INTENT_CONFIG_GUIDE}"
        if history_text:
            history_instruction = """0. XÉT LIÊN KẾT LỊCH SỬ 3 LƯỢT GẦN NHẤT (`is_follow_up`, `standalone_query`):
- `is_follow_up = true` KHI VÀ CHỈ KHI câu hỏi mới nối tiếp/tham chiếu trực tiếp tới chủ đề của 3 lượt trước (vd: "chi tiết hơn được không", "cụ thể từng bước", "cho ví dụ", "lệnh kiểm tra thì sao", "nó hoạt động thế nào"). Khi đó viết lại thành `standalone_query` đầy đủ tên giao thức/chủ đề từ lịch sử, và đánh giá Pha 1 & Pha 2 theo đúng chủ đề đang nối tiếp.
- `is_follow_up = false` nếu câu hỏi mới mang chủ đề riêng hoặc ĐỔI SANG CHỦ ĐỀ KHÁC (vd: đang hỏi VLAN chuyển sang hỏi "xây dựng website", "RSA là gì", "nấu cá kho", hoặc hỏi sang chủ đề mạng mới như "OSPF là gì"). Khi đó `standalone_query` giữ nguyên câu hỏi mới và đánh giá Pha 1 & Pha 2 ĐỘC LẬP trên câu hỏi mới."""
        else:
            history_instruction = '- Trường "is_follow_up": false, "standalone_query": giữ nguyên câu hỏi người dùng.'

    dynamic_scope_block = build_dynamic_phase2_scope_prompt_block()
    gate_prompt = f"""Bạn là Bộ Tiền Xử Lý Truy Vấn 2 Pha (2-Phase Query Preprocessor) cho Hệ thống Trợ lý Quản trị Mạng Cisco.
Hãy phân tích đầu vào của người dùng theo đúng trình tự Pha 1 và Pha 2 dưới đây:

{history_instruction}

1. PHA 1 — PHÂN LOẠI LĨNH VỰC (`domain_tier`, `topic`):
{_DOMAIN_TIER_GUIDE}
- "topic": cụm danh từ tiếng Việt ngắn gọn (2-6 từ) mô tả đúng chủ đề câu hỏi (vd: "nấu ăn", "lập trình hệ thống nhúng", "xây dựng website", "giao thức BGP", "cấu hình VLAN").

{intent_block}

3. PHA 2 — KIỂM TRA PHẠM VI KIẾN THỨC ĐƯỢC TRANG BỊ (`in_scope_phase2`: true hoặc false):
- Nếu `domain_tier` là `"KHAC_BIET"` hoặc `"KHAC_XA"` -> BẮT BUỘC `"in_scope_phase2": false`.
- Nếu `domain_tier` là `"MANG"` hoặc `"GAN"`:
{dynamic_scope_block}
{history_block}
Nội dung người dùng hiện tại:
{query}

BẮT BUỘC chỉ trả về đúng 1 JSON hợp lệ:
{{"is_follow_up": false, "standalone_query": "...", "domain_tier": "MANG", "intent": "{ 'TROUBLESHOOT' if session_type == 'TROUBLESHOOT' else 'GENERAL_NETWORK' }", "in_scope_phase2": true, "topic": "..."}}"""

    raw_reply = _call_llm(
        gate_prompt,
        phase_label=f"OpenAI {LLM_MODEL_NAME} (Tiền xử lý Pha 1 & Pha 2)",
        max_completion_tokens=220,
    )

    try:
        data = extract_json_from_llm_response(raw_reply)
        is_follow_up = bool(data.get("is_follow_up", False))
        standalone_raw = str(data.get("standalone_query") or "").strip()
        standalone_query = standalone_raw if (is_follow_up and standalone_raw) else query
        domain_tier = _normalize_domain_tier(str(data.get("domain_tier") or ""))
        intent = _normalize_intent(str(data.get("intent") or ""), session_type)
        topic = str(data.get("topic") or "").strip()
        in_scope_phase2 = bool(data.get("in_scope_phase2", False))
    except Exception:
        domain_tier = DOMAIN_MANG if _is_obvious_networking_query(query) else DOMAIN_GAN
        intent = (
            INTENT_TROUBLESHOOT
            if session_type == "TROUBLESHOOT"
            else (
                INTENT_CONFIG_GUIDE
                if re.search(r"\b(?:cấu\s+hình|thiết\s+lập|cài\s+đặt|làm\s+sao\s+để|cách\s+tạo|gán\s+ip)\b", query, re.I)
                else INTENT_GENERAL_NETWORK
            )
        )
        topic = ""
        standalone_query = query
        in_scope_phase2 = domain_tier == DOMAIN_MANG

    # 1. Kiểm tra Fallback Pha 1 (Khác biệt / Khác xa -> Phản hồi ngay và dừng luôn)
    if domain_tier in (DOMAIN_KHAC_BIET, DOMAIN_KHAC_XA):
        return {
            "should_fallback": True,
            "fallback_phase": 1,
            "retrieval_status": "OUT_OF_DOMAIN",
            "fallback_message": build_out_of_domain_answer(topic),
            "domain_tier": domain_tier,
            "intent": intent,
            "topic": topic,
            "in_scope_phase2": False,
            "standalone_query": standalone_query,
        }

    # 2. Kiểm tra Fallback Pha 2 (Nằm ngoài danh sách chuyên đề đang kích hoạt -> Phản hồi ngay và dừng luôn)
    if not in_scope_phase2:
        return {
            "should_fallback": True,
            "fallback_phase": 2,
            "retrieval_status": "FALLBACK",
            "fallback_message": get_phase2_fallback_message(),
            "domain_tier": domain_tier,
            "intent": intent,
            "topic": topic,
            "in_scope_phase2": False,
            "standalone_query": standalone_query,
        }

    return {
        "should_fallback": False,
        "fallback_phase": 0,
        "retrieval_status": "SUCCESS",
        "fallback_message": "",
        "domain_tier": domain_tier,
        "intent": intent,
        "topic": topic,
        "in_scope_phase2": True,
        "standalone_query": standalone_query,
    }


def _resolve_phase2_rejection(domain_tier: str, topic: str, fallback_msg: str) -> Tuple[str, str]:
    """
    Quyết định chuẩn khi Pha 2 từ chối trả lời (không đủ dữ liệu hoặc không có dữ liệu):
    - KHAC_XA / KHAC_BIET -> Trả OUT_OF_DOMAIN kèm câu từ chối theo chủ đề.
    - MANG / GAN (không có dữ liệu) -> Trả FALLBACK chuẩn.
    """
    if domain_tier in (DOMAIN_KHAC_XA, DOMAIN_KHAC_BIET):
        return "OUT_OF_DOMAIN", build_out_of_domain_answer(topic)
    return "FALLBACK", fallback_msg


def _filter_used_citations(
    citations: List["CitationItem"],
    used_indices: List[int],
) -> List["CitationItem"]:
    """Chỉ giữ lại các citation thực sự được Pha 2 sử dụng (1-based index)."""
    if not citations:
        return []
    seen = set()
    filtered: List["CitationItem"] = []
    for idx in used_indices:
        if isinstance(idx, int) and 1 <= idx <= len(citations) and idx not in seen:
            seen.add(idx)
            filtered.append(citations[idx - 1])
    return filtered if filtered else citations


def _parse_phase2_tagged_response(
    raw_text: str,
    max_idx: int,
    default_domain_tier: str = DOMAIN_GAN,
    default_intent: str = INTENT_GENERAL_NETWORK,
    default_topic: str = "",
) -> Dict[str, Any]:
    """
    Bóc tách phản hồi hợp nhất Pha 1 + Pha 2 theo thẻ [[DOMAIN_TIER]] / [[INTENT]] / [[TOPIC]]
    và [[EVIDENCE_LEVEL]] / [[USED_CHUNKS]] / [[MISSING_ASPECTS]] / [[ANSWER]],
    an toàn tuyệt đối khi nội dung chứa code block ```cisco ... ``` hoặc ký tự đặc biệt.
    """
    text = (raw_text or "").strip()
    tier_match = re.search(
        r"\[\[DOMAIN_TIER\]\]\s*:\s*([^\r\n]*)",
        text,
        flags=re.IGNORECASE,
    )
    intent_match = re.search(
        r"\[\[INTENT\]\]\s*:\s*([^\r\n]*)",
        text,
        flags=re.IGNORECASE,
    )
    topic_match = re.search(
        r"\[\[TOPIC\]\]\s*:\s*([^\r\n]*)",
        text,
        flags=re.IGNORECASE,
    )
    level_match = re.search(
        r"\[\[EVIDENCE_LEVEL\]\]\s*:\s*(SUFFICIENT|PARTIAL|NONE)",
        text,
        flags=re.IGNORECASE,
    )
    chunks_match = re.search(
        r"\[\[USED_CHUNKS\]\]\s*:\s*([^\r\n]*)",
        text,
        flags=re.IGNORECASE,
    )
    missing_match = re.search(
        r"\[\[MISSING_ASPECTS\]\]\s*:\s*([^\r\n]*)",
        text,
        flags=re.IGNORECASE,
    )
    answer_match = re.search(
        r"\[\[ANSWER\]\]\s*([\s\S]*?)(?:\[\[/ANSWER\]\]|$)",
        text,
        flags=re.IGNORECASE,
    )

    domain_tier = (
        _normalize_domain_tier(tier_match.group(1))
        if tier_match and tier_match.group(1).strip()
        else default_domain_tier
    )
    intent = (
        _normalize_intent(intent_match.group(1), "CONFIG_LOOKUP")
        if intent_match and intent_match.group(1).strip()
        else default_intent
    )
    topic = (
        topic_match.group(1).strip()
        if topic_match and topic_match.group(1).strip()
        else default_topic
    )

    used_indices: List[int] = []
    if chunks_match:
        for num_str in re.findall(r"\d+", chunks_match.group(1)):
            num = int(num_str)
            if 1 <= num <= max_idx and num not in used_indices:
                used_indices.append(num)

    missing_aspects = (missing_match.group(1).strip() if missing_match else "").strip(" .:-")
    if missing_aspects.lower() in ("không", "none", "n/a", "không có", "-"):
        missing_aspects = ""

    if answer_match:
        answer = answer_match.group(1).strip()
    elif not level_match and not tier_match:
        # Nếu model bỏ qua hoàn toàn thẻ định dạng và trả thẳng văn bản
        answer = text
    else:
        answer = ""

    if level_match:
        evidence_level = level_match.group(1).upper()
    else:
        evidence_level = "SUFFICIENT" if answer else "NONE"

    return {
        "domain_tier": domain_tier,
        "intent": intent,
        "topic": topic,
        "evidence_level": evidence_level,
        "used_chunk_indices": used_indices,
        "missing_aspects": missing_aspects,
        "answer": answer,
    }


def _decide_config_phase2_outcome(
    domain_tier: str,
    topic: str,
    citations: List["CitationItem"],
    parsed: Dict[str, Any],
) -> Tuple[str, str, List["CitationItem"]]:
    """Áp dụng bảng quyết định Pha 1 + Pha 2 cho phiên CONFIG_LOOKUP (kể cả lọc citations)."""
    if domain_tier == DOMAIN_KHAC_BIET:
        return "OUT_OF_DOMAIN", build_out_of_domain_answer(topic), []

    evidence_level = str(parsed.get("evidence_level") or "NONE").upper()
    answer = str(parsed.get("answer") or "").strip()
    missing_aspects = str(parsed.get("missing_aspects") or "").strip()
    used_indices = parsed.get("used_chunk_indices") or []

    if evidence_level == "NONE" or not answer:
        status_out, msg_out = _resolve_phase2_rejection(
            domain_tier, topic, get_phase2_fallback_message()
        )
        return status_out, msg_out, []

    if evidence_level == "PARTIAL":
        if domain_tier in (DOMAIN_KHAC_XA, DOMAIN_KHAC_BIET):
            status_out, msg_out = _resolve_phase2_rejection(
                domain_tier, topic, get_phase2_fallback_message()
            )
            return status_out, msg_out, []

        if "lưu ý" not in answer.lower() and "tài liệu hiện có" not in answer.lower():
            tail = (
                f", chưa có đủ dữ liệu chi tiết về {missing_aspects}."
                if missing_aspects
                else ", chưa có đủ dữ liệu cho các phần còn lại."
            )
            answer = (
                f"{answer}\n\n> **Lưu ý:** Tài liệu hiện có trong kho tri thức chỉ đề cập đến các nội dung trên{tail}"
            )
        return "SUCCESS", answer, _filter_used_citations(citations, used_indices)

    # SUFFICIENT
    return "SUCCESS", answer, _filter_used_citations(citations, used_indices)


def _parse_remediation_plans(
    raw_plans: Any,
    start_id: int = 1,
) -> List["RemediationAction"]:
    if not isinstance(raw_plans, list):
        return []
    plans: List["RemediationAction"] = []
    base_id = max(1, int(start_id or 1))
    used_ids: Set[int] = set()
    for idx, p in enumerate(raw_plans):
        if not isinstance(p, dict):
            continue
        seq_id = base_id + idx
        try:
            cand_id = int(p.get("action_id", seq_id))
            if cand_id < base_id or cand_id in used_ids:
                action_id = seq_id
            else:
                action_id = cand_id
        except Exception:
            action_id = seq_id
        used_ids.add(action_id)
        plans.append(
            RemediationAction(
                action_id=action_id,
                priority=str(p.get("priority") or f"Ưu tiên {idx + 1}"),
                title=str(p.get("title") or f"Phương án #{action_id}"),
                cli_commands=str(p.get("cli_commands") or ""),
                rollback_commands=(
                    str(p["rollback_commands"])
                    if p.get("rollback_commands") is not None
                    else None
                ),
                risk_level=str(p.get("risk_level") or "Thấp"),
            )
        )
    return plans


def _build_troubleshoot_rejection_response(
    phase: int,
    retrieval_status: str,
    guidance: str,
    start_t: float,
) -> "TroubleshootStateResponse":
    return TroubleshootStateResponse(
        phase=phase,
        retrieval_status=retrieval_status,
        current_steps_completed=[],
        next_action_required_from="USER",
        diagnosis=None,
        clarification_questions=[],
        cli_commands=None,
        root_cause=None,
        remediation_plans=None,
        guidance=guidance,
        citations=[],
        execution_time_ms=round((time.time() - start_t) * 1000, 2),
    )


def _resolve_local_reranker_source() -> str:
    """Ưu tiên snapshot cục bộ trong CACHE_DIR để khởi động nhanh, tránh timeout mạng HF Hub."""
    repo_dir = f"models--{RERANKER_MODEL_NAME.replace('/', '--')}"
    snapshots = sorted(glob.glob(os.path.join(CACHE_DIR, repo_dir, "snapshots", "*")))
    for snap in reversed(snapshots):
        if os.path.isfile(os.path.join(snap, "config.json")):
            return snap
    return RERANKER_MODEL_NAME


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Nạp sẵn FAISS Index 768 chiều (index.faiss), index.pkl,
    Embedding Model BkAI/bge-vi-base (768D) và Reranker Cross-Encoder vào RAM.
    """
    print(f"[AI-Engine] Đang khởi tạo tài nguyên hệ thống ({EMBEDDING_MODEL_NAME} - {EMBEDDING_DIM}D)...")

    # 1. Embedding Model (BkAI/bge-vi-base, 768 chiều, context window 512 tokens)
    embedding_model = get_embedding_model()
    APP_RESOURCES["embedding_model"] = embedding_model
    print(f"[AI-Engine] Sẵn sàng mô hình nhúng: {EMBEDDING_MODEL_NAME} ({EMBEDDING_DIM} chiều)")

    # 2. Load lại FAISS index 768 chiều (index.faiss) và index.pkl khi startup
    if os.path.exists(FAISS_INDEX_PATH) and os.path.exists(DOCSTORE_PKL_PATH):
        loaded_index = faiss.read_index(FAISS_INDEX_PATH)
        if loaded_index.d != EMBEDDING_DIM:
            print(
                f"[Cảnh báo] Chỉ mục FAISS hiện có ({loaded_index.d}D) không khớp với EMBEDDING_DIM={EMBEDDING_DIM}D!"
            )
        APP_RESOURCES["faiss_index"] = loaded_index
        with open(DOCSTORE_PKL_PATH, "rb") as f:
            APP_RESOURCES["docstore"] = pickle.load(f)
        apply_subtracted_pages_to_docstore(APP_RESOURCES["docstore"])
        try:
            with open(DOCSTORE_PKL_PATH, "wb") as f_out:
                pickle.dump(APP_RESOURCES["docstore"], f_out)
            save_chunk_preview_from_docstore(APP_RESOURCES["docstore"])
        except Exception:
            pass
        print(
            f"[AI-Engine] Đã nạp FAISS ({APP_RESOURCES['faiss_index'].ntotal} vectors x {APP_RESOURCES['faiss_index'].d}D) & index.pkl."
        )
    else:
        print(
            f"[Cảnh báo] Chưa tìm thấy {FAISS_INDEX_PATH} hoặc {DOCSTORE_PKL_PATH}. Hãy chạy indexing_pipeline.py trước!"
        )

    # 3. Cross-Encoder Reranker Model (BAAI/bge-reranker-base đa ngữ hỗ trợ tốt tiếng Việt, max_length=320)
    reranker_source = _resolve_local_reranker_source()
    if reranker_source != RERANKER_MODEL_NAME:
        APP_RESOURCES["reranker_model"] = CrossEncoder(
            reranker_source,
            max_length=RERANKER_MAX_LENGTH,
            device="cpu",
        )
        print(f"[AI-Engine] Sẵn sàng mô hình tái xếp hạng (cache): {reranker_source} (max_length={RERANKER_MAX_LENGTH})")
    else:
        APP_RESOURCES["reranker_model"] = CrossEncoder(
            RERANKER_MODEL_NAME,
            max_length=RERANKER_MAX_LENGTH,
            automodel_args={"cache_dir": CACHE_DIR},
            device="cpu",
        )
        print(f"[AI-Engine] Sẵn sàng mô hình tái xếp hạng: {RERANKER_MODEL_NAME} (max_length={RERANKER_MAX_LENGTH})")

    # 4. OpenAI LLM (gpt-6-luna)
    if OPENAI_API_KEY:
        APP_RESOURCES["llm"] = OpenAI(api_key=OPENAI_API_KEY)
        print(
            f"[AI-Engine] Đã kích hoạt OpenAI {LLM_MODEL_NAME} "
            f"(reasoning_effort={LLM_REASONING_EFFORT}, temperature={LLM_TEMPERATURE})."
        )
    else:
        print("[Cảnh báo] Chưa cấu hình OPENAI_API_KEY!")

    yield
    APP_RESOURCES.clear()


app = FastAPI(
    title="Cisco RAG Assistant - AI Engine",
    description=f"Engine tra cứu cấu hình và chẩn đoán sự cố mạng chuẩn hóa Rerank (K={CANDIDATE_K}, tau={CONFIDENCE_TAU}, N={TOP_N_FINAL})",
    version="2.1.0",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# =============================================================================
# SCHEMA PYDANTIC
# =============================================================================
class CitationItem(BaseModel):
    chunk_id: str
    source_file: str
    page_number: int
    section_title: str
    snippet_content: str
    similarity_score: float  # Điểm sau rerank chuẩn hóa sigmoid [0, 1]


class ChatHistoryMessage(BaseModel):
    role: str = Field(..., description="user hoặc assistant")
    content: str = Field(..., description="Nội dung tin nhắn")


class QueryRequest(BaseModel):
    query: str = Field(..., example="Lệnh cấu hình OSPF Single Area trên Router Cisco?")
    history: List[ChatHistoryMessage] = Field(
        default_factory=list,
        description="Lịch sử hỏi đáp gần nhất (tối đa 3 lượt = 6 tin nhắn) để hiểu câu hỏi nối tiếp",
    )


class QueryResponse(BaseModel):
    retrieval_status: str = Field(..., description="SUCCESS, FALLBACK hoặc OUT_OF_DOMAIN")
    answer: str
    citations: List[CitationItem]
    execution_time_ms: float


class RemediationAction(BaseModel):
    action_id: int
    priority: str
    title: str
    cli_commands: str
    rollback_commands: Optional[str] = None
    risk_level: str


class TroubleshootStateRequest(BaseModel):
    phase: int = Field(..., ge=1, le=4, description="Pha 1 (B1->B2,3) | Pha 2 (B3->B4) | Pha 3 (B5->B6,7) | Pha 4 (B7->Tổng kết/Quay vòng B4)")
    symptom: str = Field(..., description="Triệu chứng ban đầu ở Bước 1")
    additional_context: Optional[str] = Field(default="", description="Thông tin bổ sung ở Bước 3")
    check_output: Optional[str] = Field(default="", description="Output dán vào ở Bước 5")
    remediation_results: Optional[str] = Field(default="", description="Kết quả tích chọn checklist ở Bước 7")
    cycle_number: int = Field(default=1, ge=1, description="Vòng chẩn đoán hiện tại (1, 2, 3...)")
    eliminated_plans: Optional[str] = Field(default="", description="Danh sách các phương án đã thực hiện ở các vòng trước cần loại trừ")
    next_action_start_id: int = Field(default=1, ge=1, description="Mã action_id bắt đầu cho các phương án khắc phục mới")


class TroubleshootStateResponse(BaseModel):
    phase: int
    retrieval_status: str
    current_steps_completed: List[int]
    next_action_required_from: str
    diagnosis: Optional[str] = None
    clarification_questions: Optional[List[str]] = None
    cli_commands: Optional[str] = None
    root_cause: Optional[str] = None
    remediation_plans: Optional[List[RemediationAction]] = None
    guidance: str
    citations: List[CitationItem]
    execution_time_ms: float


# =============================================================================
# QUY TRÌNH XỬ LÝ TRUY XUẤT & TÁI XẾP HẠNG (RETRIEVAL & RERANK PIPELINE)
# =============================================================================
_CLI_STEP_RE = re.compile(
    r"(?:\(config|\brouter\s+(?:ospf|rip|eigrp)\b|\bswitchport\b|\bip\s+route\b|"
    r"\baccess-list\b|\bip\s+nat\b|\bip\s+dhcp\b|\bvlan\s+\d+|\bno\s+shutdown\b|"
    r"\bTrình\s+tự\s+lệnh\b|\bSwitch\s*[#>(]|\bRouter\s*[#>(]|\bR\d+\s*\(|\bshow\s+)",
    re.IGNORECASE,
)

_CONFIG_QUERY_HINT_RE = re.compile(
    r"\b(?:cau\s*hinh|thiet\s*lap|cai\s*dat|lam\s*sao|cach|gan|tao|chan|mo|chuyen|ping|ket\s*noi)\b",
    re.IGNORECASE,
)

_VI_STOPWORDS = {
    "la", "gi", "ve", "de", "nhu", "the", "nao", "cho", "hai", "cac", "cua", "va",
    "co", "can", "lam", "sao", "toi", "tao", "muon", "hieu", "cau", "hinh", "cach",
    "thiet", "lap", "cai", "dat", "tren", "trong", "khi", "khong", "duoc", "nhung",
    "voi", "mot", "phan", "mon", "thay", "nhau", "bay", "gio", "hay", "giup",
}


def _strip_vi_accents(text: str) -> str:
    s = (text or "").replace("đ", "d").replace("Đ", "D")
    nfkd = unicodedata.normalize("NFKD", s)
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch)).lower()


def _section_root(chunk: Dict[str, Any]) -> Tuple[str, str]:
    src = str(chunk.get("source_file") or chunk.get("file_name") or "").strip()
    sec = str(chunk.get("section_title") or "").split(">")[0].strip().lower()
    return src, sec


def _is_heading_stub(chunk: Dict[str, Any]) -> bool:
    txt = str(chunk.get("snippet_content") or chunk.get("content") or "").strip()
    if len(txt) >= 60:
        return False
    sec = str(chunk.get("section_title") or "").strip()
    return not sec or txt.lower() in sec.lower() or len(txt) < 40


def _collect_diverse_lexical_candidates(
    cleaned_query: str,
    docstore: Dict[int, Dict[str, Any]],
    exclude_ids: set,
    top_m: int = 4,
) -> List[int]:
    """
    Bổ sung ứng viên từ khóa có phân bổ đa nguồn/mục để không bỏ sót các bài Lab/CLI
    khi một giáo trình lý thuyết chiếm hết top FAISS.
    """
    q_norm = _strip_vi_accents(cleaned_query)
    tokens = [
        w for w in re.findall(r"[a-z0-9./-]+", q_norm)
        if len(w) >= 2 and w not in _VI_STOPWORDS
    ]
    if not tokens:
        return []

    is_config_like = bool(_CONFIG_QUERY_HINT_RE.search(q_norm))
    scored: List[Tuple[float, int]] = []
    for idx, c in docstore.items():
        if idx in exclude_ids or _is_heading_stub(c):
            continue
        body_raw = str(c.get("snippet_content") or c.get("content") or "")
        sec_norm = _strip_vi_accents(str(c.get("section_title") or ""))
        body_norm = _strip_vi_accents(body_raw)

        score = 0.0
        for tok in tokens:
            if tok in sec_norm:
                score += 4.0
            if tok in body_norm:
                score += 1.0
        if score <= 0:
            continue
        if is_config_like and _CLI_STEP_RE.search(body_raw):
            score += 3.5
        scored.append((score, int(idx)))

    scored.sort(reverse=True)
    picked: List[int] = []
    seen_roots = set()
    for _, idx in scored:
        root = _section_root(docstore[idx])
        if root in seen_roots:
            continue
        seen_roots.add(root)
        picked.append(idx)
        if len(picked) >= top_m:
            break
    return picked


def _expand_lab_cli_neighbors(
    selected_items: List[Tuple[int, Dict[str, Any], float]],
    docstore: Dict[int, Dict[str, Any]],
    cleaned_query: str,
    max_extra: int = 1,
    max_total: int = MAX_CONTEXT_CHUNKS,
) -> List[Tuple[int, Dict[str, Any], float]]:
    """
    Khi câu hỏi mang tính cấu hình/thực hành và bài Lab bị cắt ngang qua nhiều chunk kế tiếp,
    tự động lấy thêm tối đa 2 chunk CLI liền kề cùng nguồn & cùng chương/bài Lab (không tốn thêm Rerank).
    """
    if len(docstore) <= 20 or not selected_items or len(selected_items) >= max_total:
        return selected_items
    if not _CONFIG_QUERY_HINT_RE.search(_strip_vi_accents(cleaned_query)):
        return selected_items

    selected_ids = {vec_id for vec_id, _, _ in selected_items}
    extras: List[Tuple[int, Dict[str, Any], float]] = []

    for parent_id, parent_chunk, parent_score in selected_items[:2]:
        if len(extras) >= max_extra or len(selected_items) + len(extras) >= max_total:
            break
        src, sec_prefix = _section_root(parent_chunk)
        if parent_id < 0 or not src or not sec_prefix:
            continue

        neighbor_order = (
            list(range(parent_id + 1, parent_id + 5))
            + list(range(max(0, parent_id - 5), parent_id))
        )
        for nb_id in neighbor_order:
            if nb_id in selected_ids or nb_id not in docstore:
                continue
            nb = docstore[nb_id]
            if _section_root(nb) != (src, sec_prefix) or _is_heading_stub(nb):
                continue
            nb_body = str(nb.get("snippet_content") or nb.get("content") or "")
            if not _CLI_STEP_RE.search(nb_body):
                continue
            adj_score = round(max(CONFIDENCE_TAU, min(parent_score - 0.01, 0.99)), 4)
            extras.append((nb_id, nb, adj_score))
            selected_ids.add(nb_id)
            if len(extras) >= max_extra or len(selected_items) + len(extras) >= max_total:
                break

    return selected_items + extras


def _build_citation_item(c: Dict[str, Any], score: float) -> CitationItem:
    src_file = c.get("source_file") or c.get("file_name", "")
    snippet_val = c.get("snippet_content") or c.get("content", "")
    pdf_page = int(c.get("pdf_page", c["page_number"]))
    actual_page = pdf_page + get_subtracted_page_offset(src_file)
    c["pdf_page"] = pdf_page
    c["page_number"] = actual_page
    return CitationItem(
        chunk_id=c["chunk_id"],
        source_file=src_file,
        page_number=actual_page,
        section_title=c.get("section_title", "Tổng quan"),
        snippet_content=snippet_val,
        similarity_score=round(score, 4),
    )


def retrieve_and_rerank(query_text: str) -> Tuple[List[CitationItem], str]:
    """
    Thực thi pipeline Truy xuất 2 tầng + Mở rộng bước CLI cùng mục:
    1. Tiền xử lý & chuẩn hóa câu hỏi, lỗi gõ, từ viết tắt chuyên ngành Cisco.
    2. Truy xuất Top-K=15 từ FAISS Index 768D.
    3. Tái xếp hạng ngữ cảnh sâu bằng BAAI/bge-reranker-base (max_length=320, batch_size=16).
    4. Lọc theo ngưỡng tin cậy CONFIDENCE_TAU = 0.5, chọn tối đa TOP_N_FINAL = 5.
    5. Bổ sung tối đa 2 chunk CLI liền kề cùng bài Lab/Mục cho câu hỏi thực hành (tổng <= 7).
    """
    if "faiss_index" not in APP_RESOURCES or "docstore" not in APP_RESOURCES:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="FAISS Index 768 chiều hoặc chunks_metadata.pkl chưa nạp vào bộ nhớ."
        )

    # Bước 1: Chuẩn hóa câu hỏi
    cleaned_query = preprocess_cisco_query(query_text)

    # Bước 2: Mã hóa câu hỏi & truy xuất Top-K=15 từ FAISS Index 768 chiều
    embedding_model: SentenceTransformer = APP_RESOURCES["embedding_model"]
    index: faiss.IndexFlatIP = APP_RESOURCES["faiss_index"]
    docstore: Dict[int, Dict[str, Any]] = APP_RESOURCES["docstore"]

    query_vector = embedding_model.encode([cleaned_query], normalize_embeddings=True)
    query_vector = np.ascontiguousarray(query_vector, dtype=np.float32)

    _, indices = index.search(query_vector, CANDIDATE_K)

    candidates: List[Tuple[int, Dict[str, Any]]] = []
    seen_ids = set()
    real_corpus = len(docstore) > 20
    for idx in indices[0]:
        vec_id = int(idx)
        if idx == -1 or vec_id not in docstore or vec_id in seen_ids:
            continue
        chunk = docstore[vec_id]
        if real_corpus and _is_heading_stub(chunk):
            continue
        seen_ids.add(vec_id)
        candidates.append((vec_id, chunk))

    if not candidates:
        return [], "FALLBACK"

    # Bước 3: Tái xếp hạng ngữ cảnh chuyên sâu (Cross-Encoder BAAI/bge-reranker-base, max_length=320)
    # Sắp xếp các cặp theo độ dài tăng dần và chạy batch_size=4 để các đoạn ngắn không bị pad theo đoạn dài nhất.
    reranker: CrossEncoder = APP_RESOURCES["reranker_model"]
    indexed_pairs = [
        (pos, [cleaned_query, build_embedding_input_text(c)])
        for pos, (_, c) in enumerate(candidates)
    ]
    indexed_pairs.sort(key=lambda item: len(item[1][1]))
    sorted_pairs = [item[1] for item in indexed_pairs]
    try:
        sorted_scores = reranker.predict(sorted_pairs, batch_size=4)
    except TypeError:
        sorted_scores = reranker.predict(sorted_pairs)

    raw_scores = [0.0] * len(candidates)
    for (orig_pos, _), sc in zip(indexed_pairs, sorted_scores):
        raw_scores[orig_pos] = float(sc)

    scored_candidates: List[Tuple[int, Dict[str, Any], float]] = []
    for (vec_id, c), score in zip(candidates, raw_scores):
        prob_score = float(np.clip(float(score), 0.0, 1.0))
        scored_candidates.append((vec_id, c, prob_score))

    # Sắp xếp điểm giảm dần
    scored_candidates.sort(key=lambda x: x[2], reverse=True)

    # Bước 4: Lọc theo ngưỡng tin cậy CONFIDENCE_TAU và chọn tối đa TOP_N_FINAL
    passing_items: List[Tuple[int, Dict[str, Any], float]] = []
    for vec_id, c, score in scored_candidates:
        if score >= CONFIDENCE_TAU:
            passing_items.append((vec_id, c, score))
        if len(passing_items) == TOP_N_FINAL:
            break

    # Nếu không có phân đoạn nào vượt qua ngưỡng -> Kích hoạt Fallback
    if not passing_items:
        return [], "FALLBACK"

    # Bước 5: Mở rộng tối đa 2 chunk CLI liền kề cùng bài Lab/Mục cho câu hỏi cấu hình
    expanded_items = _expand_lab_cli_neighbors(passing_items, docstore, cleaned_query)
    final_citations = [_build_citation_item(c, sc) for _, c, sc in expanded_items]

    return final_citations, "SUCCESS"


# =============================================================================
# CÁC API ENDPOINTS
# =============================================================================
@app.get("/health", tags=["System"])
def health_check():
    return {
        "status": "healthy",
        "index_loaded": "faiss_index" in APP_RESOURCES,
        "total_vectors": APP_RESOURCES["faiss_index"].ntotal if "faiss_index" in APP_RESOURCES else 0,
        "embedding_dim": APP_RESOURCES["faiss_index"].d if "faiss_index" in APP_RESOURCES else EMBEDDING_DIM,
        "embedding_model": EMBEDDING_MODEL_NAME,
        "reranker_model": RERANKER_MODEL_NAME,
        "reranker_loaded": "reranker_model" in APP_RESOURCES,
        "llm_ready": "llm" in APP_RESOURCES,
        "llm_model": LLM_MODEL_NAME,
        "config": {
            "embedding_model": EMBEDDING_MODEL_NAME,
            "embedding_dim": EMBEDDING_DIM,
            "reranker_model": RERANKER_MODEL_NAME,
            "llm_model": LLM_MODEL_NAME,
            "candidate_k": CANDIDATE_K,
            "confidence_tau": CONFIDENCE_TAU,
            "top_n_final": TOP_N_FINAL
        }
    }


def _format_citations_context(citations: List[CitationItem]) -> str:
    return "\n\n".join(
        f"[Tài liệu {i}] (Tệp: {c.source_file}, Trang: {c.page_number}, Mục: {c.section_title}, Điểm: {c.similarity_score}):\n{c.snippet_content}"
        for i, c in enumerate(citations, 1)
    )


def _build_config_generation_prompt(
    query: str,
    intent: str,
    citations: List[CitationItem],
    history_items: Optional[List[Dict[str, str]]] = None,
) -> str:
    """
    Xây dựng Prompt sinh câu trả lời gọn nhẹ sau khi câu hỏi ĐÃ VƯỢT QUA Bước Tiền xử lý Pha 1 & Pha 2.
    Chỉ đưa đúng quy tắc trình bày tương ứng với `intent` đã xác định (CONFIG_GUIDE hoặc GENERAL_NETWORK)
    nhằm rút gọn 65% kích thước Prompt mà vẫn bảo toàn 100% chất lượng và định dạng câu trả lời.
    """
    context_text = _format_citations_context(citations)
    history_text = _format_history_block(history_items)
    history_section = (
        f"\n--- LỊCH SỬ HỘI THOẠI GẦN ĐÂY ---\n{history_text}\n"
        if history_text
        else ""
    )
    follow_up_note = (
        "- Nếu câu hỏi nối tiếp lịch sử trên, hãy giải thích sâu hơn/bổ sung chi tiết dựa trên tài liệu mà không lặp lại cứng nhắc phần đã nói.\n"
        if history_text
        else ""
    )

    if intent == INTENT_CONFIG_GUIDE:
        format_instruction = """QUY TẮC TRÌNH BÀY (YÊU CẦU CẤU HÌNH — `CONFIG_GUIDE`):
- CHỈ dựa trên dữ liệu trong `[Tài liệu 1..N]` bên dưới (tuyệt đối không tự bịa lệnh CLI hay thông số ngoài tài liệu):
  + Nếu tài liệu CÓ chứa bước thực hành / câu lệnh cấu hình Cisco CLI (`EVIDENCE_LEVEL = SUFFICIENT` hoặc `PARTIAL`), BẮT BUỘC trình bày theo cấu trúc 3 phần sau (gộp Lệnh cấu hình và Kết quả mong muốn vào ngay bên trong từng bước):
    ### 1. Lý thuyết
    Trình bày khái niệm, nguyên lý hoạt động, vai trò và ý nghĩa kỹ thuật dựa trên tài liệu tham chiếu.

    ### 2. Điều kiện cấu hình
    Liệt kê rõ các điều kiện tiên quyết, thiết bị/cổng/chế độ CLI hoặc tham số quy hoạch có căn cứ từ tài liệu.

    ### 3. Các bước cấu hình (kèm lệnh cấu hình và kết quả mong muốn từng bước)
    Trình bày tuần tự từng bước theo mẫu:
    #### Bước 1: <Tên bước>
    - **Mô tả thao tác:** <Giải thích thao tác và chế độ cấu hình tương ứng>
    - **Lệnh cấu hình:**
    ```cisco
    <Các lệnh Cisco IOS có trong tài liệu ở bước này>
    ```
    - **Kết quả mong muốn:** <Dấu nhắc chế độ Cisco IOS, trạng thái cổng/giao thức hoặc kết quả `ping`/`show` nêu trong tài liệu>
  + Nếu tài liệu CHỈ mới đề cập lý thuyết/lệnh `show` mà thiếu chi tiết lệnh cấu hình (`EVIDENCE_LEVEL = PARTIAL`): trình bày rõ phần tài liệu hiện có và thêm đúng 1 dòng ghi chú ngắn ở cuối bắt đầu bằng `> **Lưu ý:**` nêu rõ phần tài liệu chưa đề cập đủ."""
    else:
        format_instruction = """QUY TẮC TRÌNH BÀY (HỎI ĐÁP LÝ THUYẾT / GIẢI THÍCH KHÁI NIỆM — `GENERAL_NETWORK`):
- KHÔNG gò bó theo khuôn 3 mục của bài cấu hình.
- Trình bày câu trả lời tự nhiên, linh hoạt, súc tích, logic và bám sát trực tiếp dữ liệu truy xuất được từ `[Tài liệu 1..N]` (dùng tiêu đề/gạch đầu dòng rõ ràng; nếu có lệnh Cisco CLI thì bọc trong ```cisco).
- Nếu tài liệu chỉ mới đề cập một phần câu hỏi (`EVIDENCE_LEVEL = PARTIAL`), cuối câu trả lời thêm đúng 1 ghi chú ngắn bắt đầu bằng `> **Lưu ý:**` cho biết phần thông tin tài liệu hiện chưa đề cập chi tiết."""

    return f"""Bạn là chuyên gia quản trị mạng Cisco. Câu hỏi của người dùng đã qua bước kiểm duyệt phạm vi Pha 1 & Pha 2 với ý định `{intent}`.

NHIỆM VỤ:
1. Đối chiếu câu hỏi với `[Tài liệu 1..{len(citations)}]`:
   - `EVIDENCE_LEVEL`: Chọn `SUFFICIENT` (tài liệu giải đáp trực tiếp câu hỏi), `PARTIAL` (tài liệu chỉ mới có một phần thông tin), hoặc `NONE` (các đoạn tài liệu hoàn toàn không liên quan đến chủ đề câu hỏi).
   - `USED_CHUNKS`: Ghi số thứ tự các đoạn `[Tài liệu i]` thực sự dùng để trả lời (vd: `1, 2`; nếu `NONE` thì để trống).
   - `MISSING_ASPECTS`: Ghi thật ngắn phần còn thiếu nếu là `PARTIAL`, ngược lại để trống.
2. Sinh câu trả lời trong thẻ `[[ANSWER]]` (nếu `EVIDENCE_LEVEL == NONE` thì để `[[ANSWER]]` rỗng):
{follow_up_note}{format_instruction}
- Ghi rõ tài liệu tham chiếu (tên tệp và số trang) ở cuối câu trả lời.

BẮT BUỘC XUẤT ĐÚNG ĐỊNH DẠNG THẺ SAU:
[[EVIDENCE_LEVEL]]: SUFFICIENT | PARTIAL | NONE
[[USED_CHUNKS]]: 1, 2
[[MISSING_ASPECTS]]: 
[[ANSWER]]
<Nội dung câu trả lời Markdown tại đây>
[[/ANSWER]]

--- CƠ SỞ TRI THỨC THAM CHIẾU (N = {len(citations)}) ---
{context_text}
{history_section}
--- CÂU HỎI NGƯỜI DÙNG ---
{query}
"""


@app.post("/api/rag/query", response_model=QueryResponse, tags=["RAG Engine"])
async def query_cisco_knowledge(req: QueryRequest):
    start_t = time.time()

    if not APP_RESOURCES.get("llm"):
        raise HTTPException(status_code=500, detail="Chưa cấu hình LLM.")

    history_items = _normalize_chat_history(req.history, max_turns=3)

    # Bước 1 (Tiền xử lý câu truy vấn): Xét lịch sử 3 lượt + Phân loại Pha 1 & Pha 2
    # Nếu rơi vào Fallback Pha 1 hoặc Fallback Pha 2 -> Phản hồi ngay cho người dùng và dừng luôn!
    gate = preprocess_and_gate_query_2phase(
        req.query,
        session_type="CONFIG_LOOKUP",
        history_items=history_items or None,
    )
    if gate["should_fallback"]:
        return QueryResponse(
            retrieval_status=gate["retrieval_status"],
            answer=gate["fallback_message"],
            citations=[],
            execution_time_ms=round((time.time() - start_t) * 1000, 2),
        )

    retrieval_query = gate["standalone_query"]
    intent = gate["intent"]
    domain_tier = gate["domain_tier"]
    topic = gate["topic"]

    # Bước 2: Truy xuất Top-K=8 từ FAISS + Tái xếp hạng BAAI/bge-reranker-base (Top-N=4, Max=5)
    citations, retrieval_status = retrieve_and_rerank(retrieval_query)

    if retrieval_status == "FALLBACK" or not citations:
        return QueryResponse(
            retrieval_status="FALLBACK",
            answer=get_phase2_fallback_message(),
            citations=[],
            execution_time_ms=round((time.time() - start_t) * 1000, 2),
        )

    # Bước 3: Sinh câu trả lời với Prompt gọn nhẹ chuyên biệt theo đúng `intent`
    gen_prompt = _build_config_generation_prompt(
        req.query,
        intent,
        citations,
        history_items=history_items or None,
    )
    raw_reply = _call_llm(gen_prompt, phase_label=f"OpenAI {LLM_MODEL_NAME}")

    parsed = _parse_phase2_tagged_response(
        raw_reply,
        len(citations),
        default_domain_tier=domain_tier,
        default_intent=intent,
        default_topic=topic,
    )
    final_status, final_answer, final_citations = _decide_config_phase2_outcome(
        domain_tier, topic, citations, parsed
    )

    return QueryResponse(
        retrieval_status=final_status,
        answer=final_answer,
        citations=final_citations,
        execution_time_ms=round((time.time() - start_t) * 1000, 2)
    )


def _find_closing_tag_prefix_len(text: str) -> int:
    """Kiểm tra phần đuôi của chuỗi đang stream có phải là tiền tố của thẻ [[/ANSWER]] hay không."""
    closing_tag = "[[/answer]]"
    lower_text = text.lower()
    max_len = min(len(closing_tag) - 1, len(lower_text))
    for k in range(max_len, 0, -1):
        if lower_text.endswith(closing_tag[:k]):
            return k
    return 0


def _serialize_citations(citations: List[CitationItem]) -> List[Dict[str, Any]]:
    return [
        c.model_dump() if hasattr(c, "model_dump") else c.dict()
        for c in citations
    ]


@app.post("/api/rag/query/stream", tags=["RAG Engine"])
async def query_cisco_knowledge_stream(req: QueryRequest):
    """
    Luồng True Streaming (Server-Sent Events) từ OpenAI -> AI Engine -> Backend -> Frontend:
    1. Bước Tiền xử lý câu truy vấn: Kiểm tra Fallback Pha 1 & Pha 2. Nếu Fallback -> Phản hồi ngay và dừng luôn!
    2. Truy xuất FAISS (K=8) + Reranker (N=4, Max=5).
    3. Sinh tới đâu lấy về tới đó theo đúng định dạng `intent` đã nhận diện.
    """
    start_t = time.time()
    llm = APP_RESOURCES.get("llm")
    if not llm:
        raise HTTPException(status_code=500, detail="Chưa cấu hình LLM.")

    def event_generator():
        try:
            history_items = _normalize_chat_history(req.history, max_turns=3)

            # Bước 1 (Tiền xử lý câu truy vấn): Kiểm tra Fallback Pha 1 & Pha 2
            gate = preprocess_and_gate_query_2phase(
                req.query,
                session_type="CONFIG_LOOKUP",
                history_items=history_items or None,
            )
            if gate["should_fallback"]:
                status_out = gate["retrieval_status"]
                msg_out = gate["fallback_message"]
                exec_ms = round((time.time() - start_t) * 1000, 2)
                yield f"data: {json.dumps({'type': 'meta', 'retrieval_status': status_out, 'execution_time_ms': exec_ms}, ensure_ascii=False)}\n\n"
                yield f"data: {json.dumps({'type': 'token', 'content': msg_out}, ensure_ascii=False)}\n\n"
                yield f"data: {json.dumps({'type': 'done', 'retrieval_status': status_out, 'answer': msg_out, 'citations': [], 'execution_time_ms': exec_ms}, ensure_ascii=False)}\n\n"
                return

            retrieval_query = gate["standalone_query"]
            intent = gate["intent"]
            domain_tier = gate["domain_tier"]
            topic = gate["topic"]

            # Bước 2: Truy xuất cục bộ K=8 + Rerank N=4, Max=5
            citations, retrieval_status = retrieve_and_rerank(retrieval_query)

            if retrieval_status == "FALLBACK" or not citations:
                exec_ms = round((time.time() - start_t) * 1000, 2)
                yield f"data: {json.dumps({'type': 'meta', 'retrieval_status': 'FALLBACK', 'execution_time_ms': exec_ms}, ensure_ascii=False)}\n\n"
                fallback_msg = get_phase2_fallback_message()
                yield f"data: {json.dumps({'type': 'token', 'content': fallback_msg}, ensure_ascii=False)}\n\n"
                yield f"data: {json.dumps({'type': 'done', 'retrieval_status': 'FALLBACK', 'answer': fallback_msg, 'citations': [], 'execution_time_ms': exec_ms}, ensure_ascii=False)}\n\n"
                return

            # Bước 3: Gọi OpenAI Streaming với Prompt gọn nhẹ theo đúng `intent`
            gen_prompt = _build_config_generation_prompt(
                req.query,
                intent,
                citations,
                history_items=history_items or None,
            )

            stream = llm.chat.completions.create(
                model=LLM_MODEL_NAME,
                messages=[{"role": "user", "content": gen_prompt}],
                reasoning_effort=LLM_REASONING_EFFORT,
                temperature=LLM_TEMPERATURE,
                max_completion_tokens=LLM_MAX_COMPLETION_TOKENS,
                stream=True,
            )

            raw_buffer = ""
            in_answer = False
            answer_stopped = False
            pending_answer = ""
            emitted_answer = ""
            header_parsed: Optional[Dict[str, Any]] = None
            first_token_ms: Optional[float] = None
            meta_sent = False

            for chunk in stream:
                delta = (chunk.choices[0].delta.content or "") if chunk.choices else ""
                if not delta:
                    continue
                raw_buffer += delta

                if not in_answer:
                    m_ans = re.search(r"\[\[ANSWER\]\]\s*", raw_buffer, flags=re.IGNORECASE)
                    if m_ans:
                        header_text = raw_buffer[: m_ans.start()]
                        after_tag = raw_buffer[m_ans.end() :]
                        header_parsed = _parse_phase2_tagged_response(
                            header_text + "\n[[ANSWER]]\n",
                            len(citations),
                            default_domain_tier=domain_tier,
                            default_intent=intent,
                            default_topic=topic,
                        )
                        ev_level = str(header_parsed["evidence_level"] or "NONE").upper()

                        if ev_level == "NONE":
                            first_token_ms = round((time.time() - start_t) * 1000, 2)
                            yield f"data: {json.dumps({'type': 'meta', 'retrieval_status': 'FALLBACK', 'execution_time_ms': first_token_ms}, ensure_ascii=False)}\n\n"
                            fallback_msg = get_phase2_fallback_message()
                            yield f"data: {json.dumps({'type': 'token', 'content': fallback_msg}, ensure_ascii=False)}\n\n"
                            yield f"data: {json.dumps({'type': 'done', 'retrieval_status': 'FALLBACK', 'answer': fallback_msg, 'citations': [], 'execution_time_ms': first_token_ms}, ensure_ascii=False)}\n\n"
                            return

                        in_answer = True
                        first_token_ms = round((time.time() - start_t) * 1000, 2)
                        yield f"data: {json.dumps({'type': 'meta', 'retrieval_status': 'SUCCESS', 'execution_time_ms': first_token_ms}, ensure_ascii=False)}\n\n"
                        meta_sent = True
                        pending_answer = after_tag
                elif not answer_stopped:
                    pending_answer += delta

                if in_answer and not answer_stopped and pending_answer:
                    m_close = re.search(r"\[\[/ANSWER\]\]", pending_answer, flags=re.IGNORECASE)
                    if m_close:
                        safe_to_emit = pending_answer[: m_close.start()].rstrip()
                        if safe_to_emit:
                            emitted_answer += safe_to_emit
                            yield f"data: {json.dumps({'type': 'token', 'content': safe_to_emit}, ensure_ascii=False)}\n\n"
                        pending_answer = ""
                        answer_stopped = True
                        break
                    else:
                        hold_len = _find_closing_tag_prefix_len(pending_answer)
                        safe_to_emit = pending_answer[:-hold_len] if hold_len > 0 else pending_answer
                        pending_answer = pending_answer[-hold_len:] if hold_len > 0 else ""
                        if safe_to_emit:
                            emitted_answer += safe_to_emit
                            yield f"data: {json.dumps({'type': 'token', 'content': safe_to_emit}, ensure_ascii=False)}\n\n"

            # Xả phần dư còn lại sau khi kết thúc stream
            if in_answer and not answer_stopped and pending_answer:
                cleaned_tail = re.sub(
                    r"\[\[/ANSWER\]\][\s\S]*$", "", pending_answer, flags=re.IGNORECASE
                ).rstrip()
                if cleaned_tail:
                    emitted_answer += cleaned_tail
                    yield f"data: {json.dumps({'type': 'token', 'content': cleaned_tail}, ensure_ascii=False)}\n\n"

            if in_answer and emitted_answer.strip() and header_parsed:
                if str(header_parsed.get("evidence_level") or "").upper() == "PARTIAL":
                    if "lưu ý" not in emitted_answer.lower() and "tài liệu hiện có" not in emitted_answer.lower():
                        missing_aspects = str(header_parsed.get("missing_aspects") or "").strip()
                        tail = (
                            f", chưa có đủ dữ liệu chi tiết về {missing_aspects}."
                            if missing_aspects
                            else ", chưa có đủ dữ liệu cho các phần còn lại."
                        )
                        note_block = f"\n\n> **Lưu ý:** Tài liệu hiện có trong kho tri thức chỉ đề cập đến các nội dung trên{tail}"
                        emitted_answer += note_block
                        yield f"data: {json.dumps({'type': 'token', 'content': note_block}, ensure_ascii=False)}\n\n"

                final_citations = _filter_used_citations(
                    citations, header_parsed.get("used_chunk_indices") or []
                )
                resolved_ms = first_token_ms or round((time.time() - start_t) * 1000, 2)
                yield f"data: {json.dumps({'type': 'done', 'retrieval_status': 'SUCCESS', 'answer': emitted_answer.strip(), 'citations': _serialize_citations(final_citations), 'execution_time_ms': resolved_ms}, ensure_ascii=False)}\n\n"
            else:
                parsed = _parse_phase2_tagged_response(
                    raw_buffer,
                    len(citations),
                    default_domain_tier=domain_tier,
                    default_intent=intent,
                    default_topic=topic,
                )
                final_status, final_answer, final_citations = _decide_config_phase2_outcome(
                    domain_tier, topic, citations, parsed
                )
                resolved_ms = first_token_ms or round((time.time() - start_t) * 1000, 2)
                if not meta_sent:
                    yield f"data: {json.dumps({'type': 'meta', 'retrieval_status': final_status, 'execution_time_ms': resolved_ms}, ensure_ascii=False)}\n\n"
                if not emitted_answer.strip() and final_answer:
                    yield f"data: {json.dumps({'type': 'token', 'content': final_answer}, ensure_ascii=False)}\n\n"
                yield f"data: {json.dumps({'type': 'done', 'retrieval_status': final_status, 'answer': final_answer, 'citations': _serialize_citations(final_citations), 'execution_time_ms': resolved_ms}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            err_msg = getattr(exc, "detail", None) or str(exc) or "Lỗi xử lý luồng Streaming tại AI Engine."
            yield f"data: {json.dumps({'type': 'error', 'message': str(err_msg)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


def _build_troubleshoot_phase2_prompt(
    req: TroubleshootStateRequest,
    domain_tier: Optional[str],
    citations: List[CitationItem],
) -> str:
    context_text = _format_citations_context(citations) if citations else "(Không có trích xuất tài liệu trực tiếp từ kho tri thức)"
    num_citations = len(citations)

    ongoing_troubleshoot_rules = f"""NGUYÊN TẮC XỬ LÝ SỰ CỐ MẠNG CISCO (ĐÃ QUA KIỂM DUYỆT PHẠM VI PHA 1 & PHA 2):
- Nếu trong {num_citations} đoạn tài liệu tham chiếu bên dưới có thông tin liên quan đến giao thức/lỗi đang xử lý thì điền số thứ tự vào `"used_chunk_indices"` (ví dụ: `[1]`), nếu không có thì để `[]`.
- Vận dụng mô hình phân tầng OSI/TCP-IP, nguyên lý giao thức mạng và kinh nghiệm vận hành Cisco IOS để xử lý sự cố:
  + Lệnh kiểm tra ở Bước 4 PHẢI TUYỆT ĐỐI AN TOÀN (chỉ dùng lệnh chỉ đọc: show/ping/traceroute, không gây gián đoạn dịch vụ).
  + Phương án khắc phục ở Bước 6 PHẢI CÓ LỆNH HOÀN TÁC (ROLLBACK) và sắp xếp từ ít xâm lấn đến can thiệp sâu."""

    if req.phase == 1:
        return f"""Bạn là Trợ lý AI xử lý sự cố mạng Cisco theo quy trình 7 bước.
Hiện tại hệ thống tiếp nhận BƯỚC 1 (Triệu chứng đã vượt qua bước kiểm duyệt phạm vi Pha 1 & Pha 2):
- Triệu chứng lỗi ban đầu: {req.symptom}

Nhiệm vụ:
1. BƯỚC 2 (Phân tích tầng OSI): Bóc tách các thực thể mạng (Router, Switch, PC, Interface, IP, VLAN, Protocol). Xác định phân vùng sự cố thuộc tầng nào (Layer 1 - Physical; Layer 2 - Data Link như VLAN, Trunking, STP; Layer 3 - Network như IP, Routing, OSPF, NAT, ACL; hoặc DHCP, DNS). Nêu rõ lý do nghi vấn vào trường "diagnosis".
2. BƯỚC 3 (Hỏi thêm dữ kiện hiện trường): Nhận diện dữ kiện còn thiếu, chủ động đặt 2-3 câu hỏi khoanh vùng hiện trường (loại thiết bị, dải IP, đèn trạng thái cổng, sơ đồ kết nối vật lý) vào mảng "clarification_questions".
3. "guidance": Hướng dẫn kỹ sư quan sát hiện trường và trả lời các câu hỏi trên để chuẩn bị sinh lệnh kiểm tra ở Bước 4.

{ongoing_troubleshoot_rules}

Tài liệu đối soát tham chiếu (nếu có):
{context_text}

BẮT BUỘC trả về JSON hợp lệ:
{{
  "used_chunk_indices": [1],
  "diagnosis": "Phân loại tầng OSI nghi vấn (Layer 1, 2, 3...) kèm giải thích bóc tách lỗi",
  "clarification_questions": [
    "Câu hỏi khoanh vùng hiện trường 1",
    "Câu hỏi khoanh vùng hiện trường 2"
  ],
  "guidance": "Hướng dẫn kỹ sư cung cấp thêm dữ kiện hiện trường cho Bước 3"
}}
"""

    if req.phase == 2:
        return f"""Bạn là Trợ lý AI xử lý sự cố mạng Cisco theo quy trình 7 bước.
Hiện trạng (Pha 2 của phiên xử lý sự cố):
- Triệu chứng ban đầu: {req.symptom}
- Thông tin hiện trường bổ sung từ kỹ sư ở Bước 3: {req.additional_context}

Nhiệm vụ:
- BƯỚC 4 (Hệ thống hướng dẫn lệnh kiểm tra trạng thái an toàn):
  1. Trường "cli_commands": Trích xuất từ kho tri thức RAG và cung cấp chính xác danh sách các câu lệnh kiểm tra trạng thái Cisco CLI CHỈ ĐỌC (show / ping / traceroute / ipconfig) tuyệt đối không gây gián đoạn dịch vụ, phù hợp trực tiếp với triệu chứng và dữ kiện hiện trường ở Bước 3. Viết rõ từng câu lệnh trên từng dòng riêng biệt (ngăn cách bằng ký tự xuống dòng \\n, không bọc trong cặp dấu ```).
  2. Trường "guidance": TUYỆT ĐỐI KHÔNG viết thành một đoạn văn xuôi dài dính liền nhau. BẮT BUỘC trình bày bằng Markdown có xuống dòng (\\n) rõ ràng, thoáng và dễ nhìn theo cấu trúc 3 phần sau:
     - Dòng mở đầu: Nêu ngắn gọn thiết bị và chế độ CLI cần thực hiện (ví dụ: "**Hướng dẫn thực hiện lệnh kiểm tra trên thiết bị (chế độ Privileged EXEC `#`):**").
     - Danh sách giải thích từng lệnh: Mỗi lệnh BẮT BUỘC xuống dòng riêng biệt theo dạng danh sách gạch đầu dòng và in đậm/bọc code câu lệnh:
       "\\n- **`<tên lệnh 1>`**: <Mục đích kiểm tra ngắn gọn và thông số/trạng thái cần quan sát trong output>."
       "\\n- **`<tên lệnh 2>`**: <Mục đích kiểm tra ngắn gọn và thông số/trạng thái cần quan sát trong output>."
     - Khối chỉ dẫn cuối (tách đoạn bằng \\n\\n):
       "\\n\\n> **Bước tiếp theo (Bước 5):** Sao chép kết quả log output hiển thị trên thiết bị và dán vào ô nhập liệu ở Bước 5 để phân tích nguyên nhân gốc rễ."

{ongoing_troubleshoot_rules}

Tài liệu đối soát tham chiếu (nếu có):
{context_text}

BẮT BUỘC trả về JSON hợp lệ theo đúng cấu trúc sau:
{{
  "used_chunk_indices": [1],
  "cli_commands": "show vlan brief\\nshow interfaces trunk\\nshow ip interface brief",
  "guidance": "**Hướng dẫn thực hiện lệnh kiểm tra trên thiết bị:**\\n- **`show vlan brief`**: Kiểm tra VLAN có tồn tại và các cổng Access đang thuộc VLAN nào.\\n- **`show interfaces trunk`**: Kiểm tra trạng thái đường Trunk 802.1Q, Native VLAN và danh sách Allowed VLAN.\\n- **`show ip interface brief`**: Đối chiếu trạng thái vật lý (Status) và giao thức (Protocol) của các cổng.\\n\\n> **Bước tiếp theo (Bước 5):** Sao chép toàn bộ kết quả output thu được trên thiết bị và dán vào ô nhập liệu ở Bước 5."
}}
"""

    if req.phase == 3:
        cycle_num = max(1, int(req.cycle_number or 1))
        start_action_id = max(1, int(req.next_action_start_id or 1))
        eliminated_note = (
            f"\n- CÁC PHƯƠNG ÁN ĐÃ THỰC HIỆN / ĐÃ LOẠI TRỪ Ở VÒNG TRƯỚC (TUYỆT ĐỐI KHÔNG ĐỀ XUẤT LẠI):\n{req.eliminated_plans}\n"
            if (req.eliminated_plans and req.eliminated_plans.strip())
            else ""
        )
        return f"""Bạn là Trợ lý AI xử lý sự cố mạng Cisco theo quy trình 7 bước.
Hiện trạng (Pha 3 - Vòng chẩn đoán #{cycle_num}, Bước 5 → Bước 6):
- Triệu chứng ban đầu: {req.symptom}
- OUTPUT LỆNH KIỂM TRA TỪ KỸ SƯ Ở BƯỚC 5:
{req.check_output}{eliminated_note}

Nhiệm vụ:
- BƯỚC 5 (Phân tích Root Cause): Đọc kỹ từng dòng output CLI do kỹ sư cung cấp, so khớp với các chỉ số lỗi điển hình của Cisco IOS (ví dụ: interface down, administratively down, MTU mismatch, encapsulation mismatch, duplex mismatch, err-disabled, thiếu route, ACL drop, duplicate IP, timer/area/auth mismatch). Chỉ ra chính xác nguyên nhân gốc rễ gây ra lỗi vào "root_cause".
- BƯỚC 6 (Đề xuất danh mục phương án khắc phục MỚI): Xây dựng danh sách các hành động khắc phục cụ thể vào mảng "remediation_plans" (đánh số "action_id" liên tiếp bắt đầu từ {start_action_id}: {start_action_id}, {start_action_id + 1}, ...), sắp xếp theo mức độ ưu tiên từ ít xâm lấn đến can thiệp sâu. Tuyệt đối KHÔNG lặp lại các phương án đã loại trừ ở trên.
  + QUY TẮC BẮT BUỘC CHO TRƯỜNG "cli_commands" VÀ "rollback_commands":
    * CHỈ viết các câu lệnh Cisco IOS CLI thuần túy, mỗi câu lệnh nằm trên MỘT DÒNG RIÊNG BIỆT (ngăn cách bằng `\\n`).
    * TUYỆT ĐỐI KHÔNG viết văn xuôi giải thích dài dòng hay ghép nhiều lệnh bằng dấu chấm phẩy `;` trên cùng một dòng bên trong `"cli_commands"` hoặc `"rollback_commands"`. Nếu cần ghi chú ngắn cho điều kiện thực hiện, hãy đặt vào trường `"title"` hoặc `"guidance"`.
- "guidance": Trình bày bằng Markdown ngắn gọn, tách dòng rõ ràng hướng dẫn kỹ sư thao tác từng phương án theo thứ tự ưu tiên và tích chọn checklist ở Bước 7.

{ongoing_troubleshoot_rules}

Tài liệu đối soát tham chiếu (nếu có):
{context_text}

BẮT BUỘC trả về JSON hợp lệ:
{{
  "used_chunk_indices": [1],
  "root_cause": "Nguyên nhân gốc rễ cụ thể gây ra lỗi (Vòng #{cycle_num})",
  "remediation_plans": [
    {{
      "action_id": {start_action_id},
      "priority": "Ít xâm lấn (Ưu tiên 1)",
      "title": "Tên phương án ngắn gọn",
      "cli_commands": "Lệnh cấu hình xử lý",
      "rollback_commands": "Lệnh hoàn tác an toàn nếu không hiệu quả",
      "risk_level": "Thấp | Trung bình | Cao"
    }}
  ],
  "guidance": "**Hướng dẫn thực hiện khắc phục (Bước 6 → Bước 7):**\\n- Thực hiện lần lượt từng phương án theo thứ tự ưu tiên.\\n- Tích chọn phương án đã thực hiện trong danh sách Checklist và nhập kết quả phản hồi ở Bước 7."
}}
"""

    cycle_num = max(1, int(req.cycle_number or 1))
    next_cycle_num = cycle_num + 1
    eliminated_note = (
        f"\n- LỊCH SỬ CÁC PHƯƠNG ÁN ĐÃ THỬ NGHIỆM TỪ CÁC VÒNG TRƯỚC:\n{req.eliminated_plans}\n"
        if (req.eliminated_plans and req.eliminated_plans.strip())
        else ""
    )
    return f"""Bạn là Trợ lý AI xử lý sự cố mạng Cisco theo quy trình 7 bước.
Hiện trạng sau BƯỚC 7 (Pha 4 - Vòng chẩn đoán #{cycle_num}):
- Triệu chứng ban đầu: {req.symptom}
- KẾT QUẢ THAO TÁC HIỆN TRƯỜNG VÀ CHECKLIST TỪ KỸ SƯ Ở BƯỚC 7:
{req.remediation_results}{eliminated_note}

Nhiệm vụ:
- Đánh giá trường "is_resolved" (`true` hoặc `false`):
  + `true`: Kỹ sư xác nhận lỗi đã được khắc phục hoàn toàn, mạng đã thông, ping/dịch vụ hoạt động bình thường.
  + `false`: Kỹ sư phản hồi thao tác chưa khắc phục được lỗi, vẫn không thông, vẫn còn triệu chứng, hoặc mới chỉ đặt giả định/cần kiểm tra thêm.
- BƯỚC 7 — XỬ LÝ THEO 2 NHÁNH (TUYỆT ĐỐI KHÔNG VIẾT THÀNH MỘT ĐOẠN VĂN XUÔI DÀI DÍNH LIỀN):
  * NHÁNH 1 — NẾU `is_resolved == true` (Sự cố đã được giải quyết dứt điểm):
    - Để `"diagnosis": ""` và `"cli_commands": ""`.
    - Trình bày `"guidance"` bằng Markdown phân mục rõ ràng (có xuống dòng `\\n`):
      + `**1. Nghiệm thu & Tổng kết ca sự cố:**` Ghi nhận các phương án đã thực hiện thành công và kết quả nghiệm thu.
      + `**2. Lưu cấu hình vĩnh viễn vào bộ nhớ NVRAM:**` Hướng dẫn kỹ sư chạy lệnh `copy running-config startup-config` hoặc `write memory`.
  * NHÁNH 2 — NẾU `is_resolved == false` (Sự cố CHƯA được giải quyết -> QUAY VÒNG BƯỚC 4 -> 5 -> 6 -> 7 CHO VÒNG CHẨN ĐOÁN #{next_cycle_num}):
    - Áp dụng cơ chế **Loại trừ & Cô lập lỗi hẹp dần**:
      1. Trường `"diagnosis"`: Nêu ngắn gọn giả định lỗi mới của Vòng #{next_cycle_num} sau khi đã loại trừ các phương án vừa thử (ví dụ: `"Vòng #{next_cycle_num}: Đã loại trừ lỗi X; chuyển hướng cô lập kiểm tra nguyên nhân Y"`).
      2. Trường `"cli_commands"`: BẮT BUỘC sinh ngay danh sách các lệnh kiểm tra trạng thái Cisco CLI CHỈ ĐỌC (`show` / `ping` / `traceroute`) của **Bước 4 (Vòng #{next_cycle_num})** để kiểm tra giả định mới (mỗi lệnh 1 dòng, không bọc trong ```).
      3. Trường `"guidance"`: BẮT BUỘC trình bày bằng Markdown có xuống dòng (`\\n`) theo đúng 3 mục rõ ràng, dễ nhìn:
         - `**1. Đánh giá hiện trạng & Các phương án đã loại trừ:**\\n- <Nêu rõ phương án nào đã thử nhưng chưa hiệu quả để loại trừ, không lặp lại>.`
         - `**2. Chuyển hướng cô lập lỗi (Vòng #{next_cycle_num}):**\\n- <Giải thích ngắn gọn giả định lỗi tiếp theo cần khoanh vùng>.`
         - `**3. Hướng dẫn lệnh kiểm tra mới (Quay vòng Bước 4 → Bước 5):**\\n- **\`<lệnh 1>\`**: <Mục đích kiểm tra>.\\n- **\`<lệnh 2>\`**: <Mục đích kiểm tra>.\\n\\n> **Bước tiếp theo (Bước 5 - Vòng #{next_cycle_num}):** Thực thi các lệnh kiểm tra ở khung CLI bên dưới và dán kết quả output vào ô nhập liệu để hệ thống tiếp tục sinh phương án khắc phục mới ở Bước 6 → 7.`

{ongoing_troubleshoot_rules}

Tài liệu đối soát tham chiếu (nếu có):
{context_text}

BẮT BUỘC trả về JSON hợp lệ:
{{
  "used_chunk_indices": [1],
  "is_resolved": false,
  "diagnosis": "Vòng #{next_cycle_num}: Giả định cô lập lỗi tiếp theo sau khi loại trừ phương án cũ",
  "cli_commands": "show ip ospf interface GigabitEthernet0/0\\nshow ip ospf neighbor\\nshow ip protocols",
  "guidance": "**1. Đánh giá hiện trạng & Các phương án đã loại trừ:**\\n- ...\\n\\n**2. Chuyển hướng cô lập lỗi (Vòng #{next_cycle_num}):**\\n- ...\\n\\n**3. Hướng dẫn lệnh kiểm tra mới (Quay vòng Bước 4 → Bước 5):**\\n- **`show ...`**: ...\\n\\n> **Bước tiếp theo (Bước 5 - Vòng #{next_cycle_num}):** Chạy các lệnh kiểm tra bên dưới và dán kết quả output vào ô nhập liệu."
}}
"""


def _format_step4_guidance(raw_guidance: str) -> str:
    """
    Chuẩn hóa văn bản hướng dẫn ở Bước 4 (Pha 2 Troubleshooting) sang dạng danh sách Markdown
    phân dòng rõ ràng, dễ nhìn (tự động tách các mục 1), 2), 3)... bị viết dính trên 1 đoạn văn,
    làm nổi bật tên lệnh CLI trước dấu hai chấm và tách riêng khung hướng dẫn chuyển sang Bước 5).
    """
    text = (raw_guidance or "").strip()
    if not text:
        return (
            "**Hướng dẫn thực hiện kiểm tra (Bước 4):**\n"
            "- Thực thi các câu lệnh kiểm tra trạng thái chỉ đọc (`show` / `ping` / `traceroute`) bên dưới trên thiết bị.\n\n"
            "> **Bước tiếp theo (Bước 5):** Sao chép kết quả log output thu được và dán vào ô nhập liệu ở Bước 5."
        )

    # 1. Nếu LLM viết các mục đánh số nối tiếp nhau trên cùng một đoạn: "... 1) show ... 2) show ..."
    text = re.sub(
        r"(?:(?<=[.;!?])|\s)\s+(?:\((\d{1,2})\)|(\d{1,2})\))\s+",
        lambda m: f"\n- ",
        text,
    )
    text = re.sub(
        r"(?<=[.;!?])\s+(\d{1,2})\.\s+(?=[A-Za-z`\"'show|ping|trace|ipconfig])",
        "\n- ",
        text,
        flags=re.IGNORECASE,
    )

    # 2. Tách câu dặn dò cuối ("Sao chép nguyên văn...", "Sau khi chạy xong...", "Dán kết quả...") thành khối trích dẫn riêng
    text = re.sub(
        r"(?<=[.;!?])\s+((?:Sao\s+chép|Vui\s+lòng\s+sao\s+chép|Sau\s+khi\s+(?:chạy|thực\s+hiện)|Dán\s+(?:toàn\s+bộ\s+)?kết\s+quả)[^`\n]+)$",
        r"\n\n> **Bước tiếp theo (Bước 5):** \1",
        text,
        flags=re.IGNORECASE,
    )

    # 3. Chuẩn hóa từng dòng danh sách: nếu đầu dòng là lệnh CLI trước dấu ':' mà chưa bọc bold/code thì định dạng **`lệnh`**:
    formatted_lines: List[str] = []
    for line in text.split("\n"):
        s = line.strip()
        if not s:
            formatted_lines.append("")
            continue

        m_bullet_cmd = re.match(
            r"^(?:[-*•]|\d+[\.\)])\s+((?:show|ping|traceroute|tracert|ipconfig|debug)\b[^:\n]{1,95}?)\s*:\s+(.+)$",
            s,
            flags=re.IGNORECASE,
        )
        if m_bullet_cmd:
            cmd_part = m_bullet_cmd.group(1).strip().strip("`*")
            desc_part = m_bullet_cmd.group(2).strip()
            formatted_lines.append(f"- **`{cmd_part}`**: {desc_part}")
            continue

        formatted_lines.append(s)

    result = "\n".join(formatted_lines)
    result = re.sub(r"\n{3,}", "\n\n", result).strip()
    return result


def _format_step7_guidance(
    raw_guidance: str,
    is_resolved: bool,
    cycle_num: int = 1,
) -> str:
    """
    Chuẩn hóa văn bản phản hồi từ Bước 7 trở đi (Pha 4 Troubleshooting):
    - Nếu LLM trả về một đoạn văn xuôi dài dính liền nhau, tự động tách thành các mục đánh dấu
      rõ ràng (Hiện trạng & Loại trừ -> Hướng kiểm tra/cấu hình -> Bước tiếp theo),
    - Tự động bọc backtick cho các câu lệnh Cisco IOS CLI xuất hiện trong câu để dễ nhìn.
    """
    text = (raw_guidance or "").strip()
    next_cycle = max(2, int(cycle_num or 1) + 1)
    if not text:
        if is_resolved:
            return (
                "**1. Nghiệm thu & Tổng kết ca sự cố:**\n"
                "- Đã xác nhận sự cố mạng được khắc phục thành công dựa trên kết quả phản hồi hiện trường.\n\n"
                "**2. Lưu cấu hình vĩnh viễn vào NVRAM:**\n"
                "- Thực thi lệnh `copy running-config startup-config` hoặc `write memory` trên thiết bị để bảo toàn cấu hình."
            )
        return (
            f"**1. Đánh giá hiện trạng & Loại trừ phương án cũ:**\n"
            f"- Đã ghi nhận kết quả thao tác ở Vòng #{cycle_num} và loại trừ các phương án chưa mang lại hiệu quả.\n\n"
            f"**2. Chuyển hướng cô lập lỗi (Vòng #{next_cycle} — Quay vòng Bước 4 → 5 → 6 → 7):**\n"
            f"- Vui lòng thực hiện các lệnh kiểm tra trạng thái ở khung CLI bên dưới và dán kết quả output vào Bước 5."
        )

    # Bọc backtick cho các câu lệnh Cisco CLI phổ biến nếu chưa nằm trong cặp dấu `...`
    def _wrap_inline_cli(s: str) -> str:
        if "`" in s:
            return s
        cli_pattern = re.compile(
            r"\b((?:show\s+(?:ip\s+|ipv6\s+|interfaces?\b|vlan\b|running-config\b|startup-config\b|access-lists?\b|spanning-tree\b|etherchannel\b|vtp\b|cdp\b|arp\b|dhcp\b|nat\b|hosts?\b|protocols\b|controllers\b|version\b)[a-zA-Z0-9_/\-\.\s\|]*?)|"
            r"(?:configure\s+terminal|copy\s+running-config\s+startup-config|write\s+memory)|"
            r"(?:(?:no\s+)?ip\s+(?:ospf|route|address|nat|dhcp|helper-address|access-group|domain-lookup|name-server|dns\s+server)[a-zA-Z0-9_/\-\.\s]*?)|"
            r"(?:(?:no\s+)?switchport(?:\s+(?:mode|access|trunk|port-security|nonegotiate))[a-zA-Z0-9_/\-\.\s]*?)|"
            r"(?:interface\s+(?:GigabitEthernet|FastEthernet|Serial|Loopback|Vlan|Port-channel|Gi|Fa|Se)[0-9/\.\-]+))"
            r"(?=[,;:\.\)\s]|$)",
            re.IGNORECASE,
        )
        return cli_pattern.sub(lambda m: f"`{m.group(1).strip()}`", s)

    # Nếu văn bản đã có cấu trúc Markdown nhiều dòng tốt (có >= 2 dòng tiêu đề/bullet)
    if text.count("\n") >= 2 and (
        "**1." in text or "###" in text or "\n- " in text or "\n* " in text
    ):
        lines = [_wrap_inline_cli(ln) for ln in text.split("\n")]
        return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()

    # Trường hợp LLM trả về 1 đoạn văn xuôi dài: tách theo các câu chuyển ý kỹ thuật
    text = _wrap_inline_cli(text)
    raw_sentences = [
        s.strip()
        for s in re.split(r"(?<=[.!?])\s+(?=[A-ZÀÁẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬĐÈÉẺẼẸÊẾỀỂỄỆÌÍỈĨỊÒÓỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÙÚỦŨỤƯỨỪỬỮỰỲÝỶỸỴ0-9])", text)
        if s.strip()
    ]

    if len(raw_sentences) <= 1:
        return text

    status_bullets: List[str] = []
    action_bullets: List[str] = []
    next_step_bullets: List[str] = []

    for idx, sent in enumerate(raw_sentences):
        low = sent.lower()
        if idx == 0 or any(
            kw in low
            for kw in (
                "chưa thể xác nhận",
                "ghi nhận",
                "loại trừ",
                "đã được giải quyết",
                "đã khắc phục",
                "nguyên nhân",
            )
        ):
            status_bullets.append(f"- {sent}")
        elif any(
            kw in low
            for kw in (
                "sau đó xác minh",
                "nếu timer vốn đã",
                "nếu vẫn",
                "chuyển sang kiểm tra",
                "dán vào",
                "bước 5",
                "bước tiếp theo",
                "lưu cấu hình",
                "write memory",
                "startup-config",
            )
        ):
            next_step_bullets.append(f"- {sent}")
        else:
            action_bullets.append(f"- {sent}")

    sections: List[str] = []
    if is_resolved:
        if status_bullets:
            sections.append("**1. Đánh giá & Tổng kết hiện trạng:**\n" + "\n".join(status_bullets))
        if action_bullets or next_step_bullets:
            sections.append(
                "**2. Xác minh & Lưu cấu hình NVRAM:**\n"
                + "\n".join(action_bullets + next_step_bullets)
            )
    else:
        if status_bullets:
            sections.append(
                f"**1. Đánh giá hiện trạng & Loại trừ giả định (Vòng #{cycle_num}):**\n"
                + "\n".join(status_bullets)
            )
        if action_bullets:
            sections.append(
                f"**2. Hướng dẫn kiểm tra & Cô lập lỗi (Quay vòng Bước 4 — Vòng #{next_cycle}):**\n"
                + "\n".join(action_bullets)
            )
        if next_step_bullets:
            sections.append(
                f"**3. Hướng xử lý & Chuyển tiếp (Bước 5 → 6 → 7):**\n"
                + "\n".join(next_step_bullets)
            )
        sections.append(
            f"> **Bước tiếp theo (Bước 5 - Vòng #{next_cycle}):** Thực thi tập lệnh kiểm tra an toàn bên dưới, sau đó dán kết quả output vào ô nhập liệu để hệ thống tiếp tục sinh phương án khắc phục mới."
        )

    return "\n\n".join(sections).strip()


@app.post("/api/rag/troubleshoot", response_model=TroubleshootStateResponse, tags=["Troubleshooting Engine"])
async def troubleshoot_cisco_state_machine(req: TroubleshootStateRequest):
    """
    Quy trình xử lý sự cố mạng 7 bước chia thành 4 Pha tương tác Human-in-the-loop:
    - Ở Pha 1 (mô tả triệu chứng): Thực hiện Bước Tiền xử lý kiểm tra Fallback Pha 1 & Pha 2. Nếu Fallback -> Phản hồi ngay và dừng luôn!
    - Ở Pha 2, 3, 4: Tiếp tục xử lý theo mạch sự cố mà không kích hoạt Fallback.
    """
    start_t = time.time()
    llm = APP_RESOURCES.get("llm")
    if not llm:
        raise HTTPException(status_code=500, detail="Chưa kích hoạt LLM.")

    # BƯỚC TIỀN XỬ LÝ (CHỈ ÁP DỤNG KHI ĐANG Ở PHA 1 - MÔ TẢ TRIỆU CHỨNG CỦA PHIÊN SỰ CỐ):
    # Nếu rơi vào Fallback Pha 1 hoặc Fallback Pha 2 -> Phản hồi ngay cho người dùng và dừng luôn, không đi sâu vào FAISS/Reranker!
    if req.phase == 1:
        gate = preprocess_and_gate_query_2phase(
            req.symptom,
            session_type="TROUBLESHOOT",
        )
        if gate["should_fallback"]:
            return _build_troubleshoot_rejection_response(
                1,
                gate["retrieval_status"],
                gate["fallback_message"],
                start_t,
            )

    phase_extra = ""
    if req.phase == 2 and req.additional_context:
        phase_extra = req.additional_context
    elif req.phase == 3 and req.check_output:
        phase_extra = req.check_output
    elif req.phase == 4 and req.remediation_results:
        phase_extra = req.remediation_results

    # Bước 2: Truy xuất tài liệu tham chiếu (K=8, N=4, Max=5, chỉ gọi 1 lần duy nhất)
    search_query = f"{req.symptom} {phase_extra}".strip() if phase_extra else req.symptom
    citations, retrieval_status = retrieve_and_rerank(search_query)

    if retrieval_status == "FALLBACK":
        citations = []

    # Bước 3: Gọi LLM sinh phản hồi chẩn đoán sự cố
    prompt = _build_troubleshoot_phase2_prompt(req, None, citations)
    raw_reply = _call_llm(prompt, phase_label=f"OpenAI {LLM_MODEL_NAME}")

    try:
        data = extract_json_from_llm_response(raw_reply)
    except Exception as e:
        print(f"[Cảnh báo Parse JSON Troubleshooting] Lỗi: {e} | Text gốc: {raw_reply}")
        return _build_troubleshoot_rejection_response(
            req.phase, "FALLBACK", get_phase2_fallback_message(), start_t
        )

    raw_indices = data.get("used_chunk_indices") or []
    used_indices = [
        int(i) for i in raw_indices if isinstance(i, (int, str)) and str(i).isdigit()
    ]
    filtered_citations = _filter_used_citations(citations, used_indices)
    guidance = str(data.get("guidance") or "").strip()

    if req.phase == 1:
        diagnosis = (data.get("diagnosis") or "").strip() or "Phân tích sự cố mạng theo mô hình OSI."
        questions = data.get("clarification_questions") or []
        if not guidance:
            guidance = "Vui lòng quan sát hiện trường và trả lời các câu hỏi trên để chuẩn bị sinh lệnh kiểm tra ở Bước 4."
        return TroubleshootStateResponse(
            phase=1,
            retrieval_status="SUCCESS",
            current_steps_completed=[1, 2, 3],
            next_action_required_from="USER",
            diagnosis=diagnosis,
            clarification_questions=[str(q) for q in questions if str(q).strip()],
            guidance=guidance,
            citations=filtered_citations,
            execution_time_ms=round((time.time() - start_t) * 1000, 2)
        )
    elif req.phase == 2:
        raw_cli = data.get("cli_commands")
        if isinstance(raw_cli, list):
            cli_commands = "\n".join(str(cmd).strip() for cmd in raw_cli if str(cmd).strip())
        else:
            cli_commands = str(raw_cli or "").strip()
        cli_commands = re.sub(r"^```[a-zA-Z0-9_-]*\s*|\s*```$", "", cli_commands).strip()
        if not cli_commands:
            cli_commands = "show ip interface brief\nshow running-config"
        guidance = _format_step4_guidance(guidance)
        return TroubleshootStateResponse(
            phase=2,
            retrieval_status="SUCCESS",
            current_steps_completed=[3, 4],
            next_action_required_from="USER",
            cli_commands=cli_commands,
            guidance=guidance,
            citations=filtered_citations,
            execution_time_ms=round((time.time() - start_t) * 1000, 2)
        )
    elif req.phase == 3:
        root_cause = (data.get("root_cause") or "").strip() or "Phân tích từ dữ liệu output hiện trường."
        plans = _parse_remediation_plans(
            data.get("remediation_plans"),
            start_id=req.next_action_start_id,
        )
        if not guidance:
            guidance = (
                "**Hướng dẫn thực hiện khắc phục (Bước 6 → Bước 7):**\n"
                "- Thực hiện lần lượt từng phương án theo thứ tự ưu tiên từ ít xâm lấn đến can thiệp sâu.\n"
                "- Mở danh sách phương án ở thanh nhập liệu bên dưới, tích chọn các phương án đã chạy và nhập kết quả phản hồi ở Bước 7."
            )
        return TroubleshootStateResponse(
            phase=3,
            retrieval_status="SUCCESS",
            current_steps_completed=[5, 6],
            next_action_required_from="USER",
            root_cause=root_cause,
            remediation_plans=plans,
            guidance=guidance,
            citations=filtered_citations,
            execution_time_ms=round((time.time() - start_t) * 1000, 2)
        )
    else:
        # Phase 4 (Bước 7: Nghiệm thu đóng phiên HOẶC Quay vòng Bước 4 -> 5 -> 6 -> 7 cho Vòng chẩn đoán mới)
        is_resolved = bool(data.get("is_resolved", False))
        cycle_num = max(1, int(req.cycle_number or 1))
        formatted_guidance = _format_step7_guidance(guidance, is_resolved, cycle_num=cycle_num)

        if is_resolved:
            return TroubleshootStateResponse(
                phase=4,
                retrieval_status="SUCCESS",
                current_steps_completed=[7],
                next_action_required_from="COMPLETED",
                guidance=formatted_guidance,
                citations=filtered_citations,
                execution_time_ms=round((time.time() - start_t) * 1000, 2)
            )

        # Khi sự cố CHƯA giải quyết xong: Quay vòng về Bước 4 của Vòng chẩn đoán kế tiếp (sinh lệnh kiểm tra mới)
        next_cycle_diagnosis = (data.get("diagnosis") or "").strip() or (
            f"Vòng chẩn đoán #{cycle_num + 1}: Đã loại trừ các phương án ở Vòng #{cycle_num}, chuyển hướng cô lập nguyên nhân sâu hơn."
        )
        raw_cli = data.get("cli_commands")
        if isinstance(raw_cli, list):
            pivot_cli_commands = "\n".join(str(cmd).strip() for cmd in raw_cli if str(cmd).strip())
        else:
            pivot_cli_commands = str(raw_cli or "").strip()
        pivot_cli_commands = re.sub(r"^```[a-zA-Z0-9_-]*\s*|\s*```$", "", pivot_cli_commands).strip()
        if not pivot_cli_commands:
            pivot_cli_commands = "show ip interface brief\nshow running-config"

        return TroubleshootStateResponse(
            phase=4,
            retrieval_status="SUCCESS",
            current_steps_completed=[7, 4],
            next_action_required_from="USER_STEP_5",
            diagnosis=next_cycle_diagnosis,
            cli_commands=pivot_cli_commands,
            guidance=formatted_guidance,
            citations=filtered_citations,
            execution_time_ms=round((time.time() - start_t) * 1000, 2)
        )


# =============================================================================
# TRÌNH XEM FILE PDF GỐC & HIGHLIGHT ĐOẠN TRÍCH XUẤT (PYMUPDF / FITZ)
# =============================================================================
KNOWLEDGE_DIRS = [
    "/app/knowledge",
    os.path.abspath(os.path.join(os.path.dirname(__file__), "knowledge")),
    os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "knowledge")),
]


def _norm_text(s: str) -> str:
    """Chuẩn hóa chuỗi TCVN3 -> Unicode NFC, chữ thường và khoảng trắng để đối sánh chính xác."""
    if not s:
        return ""
    s_uni = tcvn3_to_unicode(s)
    s_nfc = unicodedata.normalize("NFC", s_uni).lower()
    return re.sub(r"\s+", " ", s_nfc).strip()


def find_chunk_in_docstore(chunk_id: Optional[str]) -> Optional[Dict[str, Any]]:
    """Tra cứu chunk nguyên bản trong bộ nhớ docstore theo chunk_id."""
    if not chunk_id or not chunk_id.strip():
        return None
    target = chunk_id.strip()
    docstore: Dict[int, Dict[str, Any]] = APP_RESOURCES.get("docstore", {})
    for item in docstore.values():
        if isinstance(item, dict) and item.get("chunk_id") == target:
            return item
    return None


def resolve_knowledge_pdf_path(file_name: str) -> str:
    safe_name = os.path.basename(file_name.strip())
    norm_target = unicodedata.normalize("NFC", safe_name).lower()
    for folder in KNOWLEDGE_DIRS:
        if not os.path.exists(folder):
            continue
        candidate = os.path.join(folder, safe_name)
        if os.path.isfile(candidate):
            return candidate
        # Tìm kiếm không phân biệt hoa thường & chuẩn hóa Unicode NFC/NFD
        for existing in os.listdir(folder):
            norm_existing = unicodedata.normalize("NFC", existing).lower()
            if norm_existing == norm_target:
                return os.path.join(folder, existing)
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Không tìm thấy tệp PDF nguồn trong thư mục knowledge: {safe_name}"
    )


def build_search_segments(snippet: str) -> List[str]:
    """
    Tách đoạn trích dẫn (snippet_content) thành các dòng và cụm từ đủ dài
    để PyMuPDF tìm chính xác tọa độ (bounding boxes) trên trang PDF kể cả khi xuống dòng.
    """
    if not snippet or not snippet.strip():
        return []

    segments: List[str] = []
    raw_lines = [line.strip() for line in snippet.split("\n") if line.strip()]

    for line in raw_lines:
        cleaned = re.sub(r"\s+", " ", line).strip()
        if len(cleaned) >= 4:
            segments.append(cleaned)
        # Nếu dòng dài, tách thêm các cụm 6 từ để bắt trúng cả khi PDF ngắt dòng giữa câu
        words = cleaned.split(" ")
        if len(words) > 7:
            step = 4
            for i in range(0, len(words), step):
                chunk_words = words[i : i + 6]
                if len(chunk_words) >= 3:
                    phrase = " ".join(chunk_words).strip()
                    if len(phrase) >= 10:
                        segments.append(phrase)

    # Loại bỏ trùng lặp nhưng giữ nguyên thứ tự
    seen = set()
    unique_segments = []
    for seg in segments:
        key = seg.lower()
        if key not in seen:
            seen.add(key)
            unique_segments.append(seg)
    return unique_segments


_STANDALONE_PAGE_NUM_LINE_RE = re.compile(
    r"^\s*(?:Trang|Page)?\s*\d{1,4}(?:\s*/\s*\d{1,4})?\s*$",
    re.IGNORECASE,
)
_LEADING_ATTACH_SYMBOLS = set("•●○▪▫■□▸▹►▻➢✓✔❖*-+([{\"'“/$#@")
_TRAILING_ATTACH_SYMBOLS = set(".,;:?!)]}”\"'#>%-_/")
_SENTENCE_END_PUNCT = set(".!?;:")


def _to_align_chars(s: str) -> str:
    """
    Chuẩn hóa chuỗi về dãy ký tự chữ-số (alphanumeric) Unicode NFC chữ thường
    để căn chỉnh (align) chính xác tới từng ký tự giữa chunk và trang PDF.
    Đồng bộ ký tự '−' (\u2212) và '\xad' trong bảng mã TCVN3 về 'ư'.
    """
    if not s:
        return ""
    s_nfkc = unicodedata.normalize("NFKC", s)
    s_nfc = unicodedata.normalize("NFC", s_nfkc).lower()
    out: List[str] = []
    for ch in s_nfc:
        if ch in ("\u2212", "\xad"):
            out.append("ư")
        elif ch.isalnum():
            out.append(ch)
    return "".join(out)


def _is_margin_header_or_footer_line(
    line_text: str,
    line_bbox: Any,
    page_height: float,
    snippet_norm_low: str,
) -> bool:
    """
    Nhận diện dòng tiêu đề đầu trang (Running Header), chân trang (Footer) hoặc số trang rời
    để loại bỏ khỏi luồng căn chỉnh ký tự liên trang, giúp chunk vắt qua 2 trang khớp liền mạch.
    """
    s = line_text.strip()
    if not s:
        return True
    norm_s = _norm_text(s)
    if norm_s and len(norm_s) >= 4 and norm_s in snippet_norm_low:
        return False

    in_top_or_bottom_margin = (
        line_bbox.y0 < page_height * 0.095 or line_bbox.y1 > page_height * 0.905
    )
    if _STANDALONE_PAGE_NUM_LINE_RE.match(s):
        return True
    if KNOWN_RUNNING_HEADER_LINE_RE.match(s):
        return True
    if in_top_or_bottom_margin:
        if re.match(
            r"^(?:Giáo\s+trình\s+Chuyên\s+sâu|Bài\s+giảng|CCNA\s+Lab\s+Series|Trang\s+\d+|Page\s+\d+)",
            s,
            re.IGNORECASE,
        ):
            return True
    return False


def _extract_page_visual_lines(
    page: Any,
    page_idx: int,
    snippet_norm_low: str,
) -> List[Dict[str, Any]]:
    """
    Trích xuất toàn bộ ký tự cùng tọa độ khung bao (bbox) chính xác tới từng ký tự
    từ page.get_text('rawdict'), chuyển mã TCVN3 & gộp dấu tổ hợp Unicode NFD -> NFC,
    gom các span cùng hàng ngang thành dòng thị giác (visual line) từ trái sang phải.
    """
    try:
        raw_dict = page.get_text("rawdict")
    except Exception:
        return []

    page_rect = getattr(page, "rect", None)
    page_height = float(page_rect.height) if page_rect is not None and page_rect.height else 842.0

    raw_line_entries: List[Dict[str, Any]] = []
    for b_idx, block in enumerate(raw_dict.get("blocks", [])):
        if block.get("type") != 0:
            continue
        for l_idx, line in enumerate(block.get("lines", [])):
            l_bbox = fitz.Rect(line.get("bbox", (0, 0, 0, 0)))
            if l_bbox.is_empty or l_bbox.is_infinite:
                continue

            span_chars: List[Dict[str, Any]] = []
            for span in line.get("spans", []):
                font_name = span.get("font", "") or ""
                chars_list = span.get("chars", []) or []
                if not chars_list:
                    continue
                span_raw_str = "".join(c.get("c", "") for c in chars_list)
                span_tcvn3 = is_tcvn3_text(span_raw_str, font_name)

                for c_obj in chars_list:
                    raw_c = c_obj.get("c", "")
                    if not raw_c:
                        continue
                    c_bbox = fitz.Rect(c_obj.get("bbox", (0, 0, 0, 0)))
                    if c_bbox.is_empty or c_bbox.is_infinite:
                        continue

                    if span_tcvn3:
                        c_uni = raw_c.translate(_TCVN3_TRANS)
                    elif not _UNICODE_VN_EXT_RE_LOCAL.search(raw_c) and raw_c in _TCVN3_SINGLE_VOWELS and span_raw_str != raw_c and is_tcvn3_text(span_raw_str, ""):
                        c_uni = raw_c.translate(_TCVN3_TRANS)
                    else:
                        c_uni = raw_c

                    # Gộp dấu thanh/dấu phụ tổ hợp (Unicode Combining Marks - NFD) vào ký tự gốc liền trước
                    if unicodedata.category(c_uni).startswith("M") and span_chars:
                        prev_ch = span_chars[-1]
                        prev_ch["c"] = unicodedata.normalize("NFC", prev_ch["c"] + c_uni)
                        prev_ch["bbox"] = prev_ch["bbox"] | c_bbox
                        continue

                    c_nfc = unicodedata.normalize("NFC", c_uni)
                    span_chars.append({
                        "c": c_nfc,
                        "bbox": c_bbox,
                    })

            if span_chars:
                raw_line_entries.append({
                    "b_idx": b_idx,
                    "l_idx": l_idx,
                    "bbox": l_bbox,
                    "mid_y": (l_bbox.y0 + l_bbox.y1) / 2.0,
                    "chars": span_chars,
                })

    if not raw_line_entries:
        return []

    # Sắp xếp các line theo thứ tự từ trên xuống dưới, từ trái sang phải
    raw_line_entries.sort(key=lambda e: (round(e["mid_y"] / 3.0), e["bbox"].x0))

    # Gộp các mảnh line nằm trên cùng một hàng ngang thị giác (chênh lệch tâm Y <= 3.8 pt)
    merged_vlines: List[Dict[str, Any]] = []
    for entry in raw_line_entries:
        if merged_vlines:
            prev_v = merged_vlines[-1]
            y_diff = abs(entry["mid_y"] - prev_v["mid_y"])
            overlap_y = min(entry["bbox"].y1, prev_v["bbox"].y1) - max(entry["bbox"].y0, prev_v["bbox"].y0)
            min_h = max(1.0, min(entry["bbox"].height, prev_v["bbox"].height))
            if y_diff <= 3.8 or (overlap_y / min_h) >= 0.58:
                prev_v["segments"].append(entry)
                prev_v["bbox"] = prev_v["bbox"] | entry["bbox"]
                prev_v["mid_y"] = (prev_v["bbox"].y0 + prev_v["bbox"].y1) / 2.0
                continue

        merged_vlines.append({
            "page_idx": page_idx,
            "bbox": fitz.Rect(entry["bbox"]),
            "mid_y": entry["mid_y"],
            "segments": [entry],
        })

    visual_lines: List[Dict[str, Any]] = []
    for v_idx, vline in enumerate(merged_vlines):
        # Sắp xếp các segment trong cùng hàng ngang từ trái sang phải theo x0
        segments = sorted(vline["segments"], key=lambda s: s["bbox"].x0)
        combined_chars: List[Dict[str, Any]] = []
        for seg in segments:
            seg_chars = seg["chars"]
            if not seg_chars:
                continue
            if combined_chars:
                prev_c = combined_chars[-1]
                first_c = seg_chars[0]
                gap_x = first_c["bbox"].x0 - prev_c["bbox"].x1
                if (
                    gap_x > 1.5
                    and not prev_c["c"].isspace()
                    and not first_c["c"].isspace()
                ):
                    space_rect = fitz.Rect(
                        prev_c["bbox"].x1,
                        min(prev_c["bbox"].y0, first_c["bbox"].y0),
                        first_c["bbox"].x0,
                        max(prev_c["bbox"].y1, first_c["bbox"].y1),
                    )
                    combined_chars.append({
                        "c": " ",
                        "bbox": space_rect,
                    })
            combined_chars.extend(seg_chars)

        if not combined_chars:
            continue

        # Chuẩn hóa lại toàn dòng với tcvn3_to_unicode nếu cả dòng chứa chuỗi TCVN3 đặc trưng
        raw_line_str = "".join(ch["c"] for ch in combined_chars)
        if is_tcvn3_text(raw_line_str, ""):
            for ch in combined_chars:
                ch["c"] = unicodedata.normalize("NFC", ch["c"].translate(_TCVN3_TRANS))
            raw_line_str = "".join(ch["c"] for ch in combined_chars)

        # Cắt bỏ tiền tố Running Header dính ở đầu dòng (nếu không nằm trong snippet)
        m_prefix = INLINE_RUNNING_HEADER_PREFIX_RE.match(raw_line_str)
        if m_prefix:
            pref_str = m_prefix.group(0)
            if _norm_text(pref_str) not in snippet_norm_low and len(pref_str) < len(combined_chars):
                combined_chars = combined_chars[len(pref_str):]
                raw_line_str = "".join(ch["c"] for ch in combined_chars)

        is_noise = _is_margin_header_or_footer_line(
            raw_line_str,
            vline["bbox"],
            page_height,
            snippet_norm_low,
        )

        for pos_idx, ch in enumerate(combined_chars):
            align_s = _to_align_chars(ch["c"])
            ch["align_s"] = align_s
            ch["is_alnum"] = bool(align_s)
            ch["page_idx"] = page_idx
            ch["vline_idx"] = v_idx
            ch["pos_in_line"] = pos_idx
            ch["matched_alnum"] = False

        visual_lines.append({
            "page_idx": page_idx,
            "vline_idx": v_idx,
            "bbox": vline["bbox"],
            "text": raw_line_str,
            "is_noise": is_noise,
            "chars": combined_chars,
        })

    return visual_lines


_UNICODE_VN_EXT_RE_LOCAL = re.compile(r"[\u0102-\u01b0\u1ea0-\u1ef9]")
_TCVN3_SINGLE_VOWELS = set(TCVN3_MAP.keys()) if "TCVN3_MAP" in globals() else set(_TCVN3_TRANS.keys())


def _find_matched_alnum_positions(
    s_pdf: str,
    s_chunk: str,
    alnum_page_indices: List[int],
    anchor_page_idx: int,
    search_start: int,
    search_end: int,
) -> Set[int]:
    """
    Tìm tập chỉ mục ký tự chữ-số trong s_pdf[search_start:search_end] khớp chính xác với s_chunk:
    1. Ưu tiên khớp chuỗi con liên tục tuyệt đối (Exact Substring Match) vắt qua 1 hoặc 2 trang.
    2. Nếu có ngắt quãng (do header/footer giữa 2 trang, tiêu đề bảng lặp lại hoặc dấu câu tổng hợp),
       sử dụng thuật toán Quy hoạch động chuỗi neo đơn điệu (Monotonic Chained Anchor Alignment)
       kết hợp tinh chỉnh từng ký tự bằng difflib.SequenceMatcher.
    """
    m_len = len(s_chunk)
    sub_pdf = s_pdf[search_start:search_end]
    n_len = len(sub_pdf)
    if m_len == 0 or n_len == 0:
        return set()

    # 1. Kiểm tra khớp chuỗi con liên tục 100% (bao gồm cả trường hợp chuỗi chảy liên tục từ cuối trang P sang đầu trang P+1)
    exact_positions: List[int] = []
    start_pos = 0
    while True:
        found = sub_pdf.find(s_chunk, start_pos)
        if found == -1:
            break
        exact_positions.append(search_start + found)
        start_pos = found + 1

    if exact_positions:
        best_pos = max(
            exact_positions,
            key=lambda p: sum(
                1 for k in range(p, min(len(alnum_page_indices), p + m_len))
                if alnum_page_indices[k] == anchor_page_idx
            ),
        )
        return set(range(best_pos, best_pos + m_len))

    # 2. Thuật toán Monotonic Chained Anchor Alignment cho chunk vắt qua 2 trang hoặc có khoảng gián đoạn
    seed_k = min(9, max(4, m_len // 5))
    if n_len < seed_k or m_len < seed_k:
        sm = difflib.SequenceMatcher(None, sub_pdf, s_chunk, autojunk=False)
        out_short: Set[int] = set()
        for blk in sm.get_matching_blocks():
            if blk.size >= 2:
                for p in range(search_start + blk.a, search_start + blk.a + blk.size):
                    out_short.add(p)
        return out_short

    kmer_index: Dict[str, List[int]] = defaultdict(list)
    for i in range(n_len - seed_k + 1):
        kmer_index[sub_pdf[i : i + seed_k]].append(i)

    # Tìm tất cả các khối khớp chính xác cực đại (Maximal Exact Match Blocks)
    maximal_blocks_set: Set[Tuple[int, int, int]] = set()
    step = 2 if m_len >= 40 else 1
    for j in range(0, m_len - seed_k + 1, step):
        kmer = s_chunk[j : j + seed_k]
        hits = kmer_index.get(kmer)
        if not hits or len(hits) > 45:
            continue
        for i in hits:
            # Mở rộng sang trái
            ext_l = 0
            while (
                i - ext_l - 1 >= 0
                and j - ext_l - 1 >= 0
                and sub_pdf[i - ext_l - 1] == s_chunk[j - ext_l - 1]
            ):
                ext_l += 1
            # Mở rộng sang phải
            ext_r = seed_k
            while (
                i + ext_r < n_len
                and j + ext_r < m_len
                and sub_pdf[i + ext_r] == s_chunk[j + ext_r]
            ):
                ext_r += 1

            i_st = i - ext_l
            j_st = j - ext_l
            b_len = ext_l + ext_r
            maximal_blocks_set.add((i_st, j_st, b_len))

    if not maximal_blocks_set:
        sm = difflib.SequenceMatcher(None, sub_pdf, s_chunk, autojunk=False)
        out_fb: Set[int] = set()
        for blk in sm.get_matching_blocks():
            if blk.size >= 4:
                for p in range(search_start + blk.a, search_start + blk.a + blk.size):
                    out_fb.add(p)
        return out_fb

    # Sắp xếp các khối theo vị trí trong chunk (j_st, i_st) và giới hạn số lượng khối lớn nhất nếu quá nhiều
    blocks = sorted(maximal_blocks_set, key=lambda b: (b[1], b[0], -b[2]))
    if len(blocks) > 160:
        blocks = sorted(blocks, key=lambda b: b[2], reverse=True)[:160]
        blocks.sort(key=lambda b: (b[1], b[0]))

    num_b = len(blocks)
    dp_scores = [0.0] * num_b
    dp_prev = [-1] * num_b

    for idx_b in range(num_b):
        i_b, j_b, len_b = blocks[idx_b]
        abs_i_b = search_start + i_b
        page_bonus = 1.22 if alnum_page_indices[min(len(alnum_page_indices) - 1, abs_i_b)] == anchor_page_idx else 1.0
        base_score = float(len_b) * page_bonus
        best_sc = base_score
        best_pr = -1

        for idx_a in range(idx_b):
            i_a, j_a, len_a = blocks[idx_a]
            if j_b <= j_a or i_b <= i_a:
                continue

            overlap_j = max(0, (j_a + len_a) - j_b)
            overlap_i = max(0, (i_a + len_a) - i_b)
            if overlap_j > 4 or overlap_i > 4:
                continue

            gap_chunk = j_b - (j_a + len_a)
            gap_pdf = i_b - (i_a + len_a)

            # Cho phép nhảy qua header/footer giữa 2 trang PDF (tối đa ~450 ký tự chữ-số trong PDF)
            if gap_pdf > gap_chunk + 450 or gap_chunk > gap_pdf + 140:
                continue

            eff_gain = float(max(0, len_b - max(overlap_j, overlap_i))) * page_bonus
            drift_penalty = 0.015 * abs(gap_pdf - gap_chunk)
            cand_sc = dp_scores[idx_a] + eff_gain - drift_penalty
            if cand_sc > best_sc:
                best_sc = cand_sc
                best_pr = idx_a

        dp_scores[idx_b] = best_sc
        dp_prev[idx_b] = best_pr

    best_end_idx = max(range(num_b), key=lambda k: dp_scores[k])
    chain: List[Tuple[int, int, int]] = []
    curr = best_end_idx
    while curr != -1:
        chain.append(blocks[curr])
        curr = dp_prev[curr]
    chain.reverse()

    matched_local: Set[int] = set()
    for i_r, j_r, len_r in chain:
        for p in range(i_r, i_r + len_r):
            matched_local.add(p)

    def _refine_local_window(p_st: int, p_en: int, c_st: int, c_en: int, min_blk: int = 2) -> int:
        if p_en <= p_st or c_en <= c_st:
            return 0
        sm_loc = difflib.SequenceMatcher(
            None,
            sub_pdf[p_st:p_en],
            s_chunk[c_st:c_en],
            autojunk=False,
        )
        sub_blks = [b for b in sm_loc.get_matching_blocks() if b.size >= min_blk]
        added = 0
        for b in sub_blks:
            for p in range(p_st + b.a, p_st + b.a + b.size):
                matched_local.add(p)
                added += 1
        # Nối các khe hở 1..3 ký tự giữa các sub-block liền kề trong cùng cửa sổ nhỏ
        for k_i in range(len(sub_blks) - 1):
            b1 = sub_blks[k_i]
            b2 = sub_blks[k_i + 1]
            g_p = b2.a - (b1.a + b1.size)
            g_c = b2.b - (b1.b + b1.size)
            if 0 < g_p <= 3 and 0 <= g_c <= 3:
                for p in range(p_st + b1.a + b1.size, p_st + b2.a):
                    matched_local.add(p)
                    added += 1
        return added

    # 3. Tinh chỉnh phần đầu chunk (Prefix trước khối neo đầu tiên)
    first_i, first_j, _ = chain[0]
    if first_j > 0:
        if first_j <= 70:
            p_win_st = max(0, first_i - first_j - 20)
            added_pref = _refine_local_window(p_win_st, first_i, 0, first_j, min_blk=2)
            if added_pref > 0:
                first_matched_in_pref = min(p for p in matched_local if p < first_i)
                if 0 < (first_i - (first_matched_in_pref + added_pref)) <= 3:
                    for p in range(first_matched_in_pref, first_i):
                        matched_local.add(p)

        # Trường hợp chunk bảng có dòng tiêu đề bảng (table_header) hoặc tiêu đề mục nằm cách một đoạn ở phía trên
        if first_j >= 8:
            prefix_target = s_chunk[:first_j]
            already_covered = sum(1 for p in matched_local if p < first_i)
            if already_covered < first_j * 0.5:
                search_up_st = max(0, first_i - 2200)
                pos_hdr = sub_pdf.rfind(prefix_target, search_up_st, first_i)
                if pos_hdr != -1:
                    for p in range(pos_hdr, pos_hdr + len(prefix_target)):
                        matched_local.add(p)

    # 4. Tinh chỉnh các khoảng trống giữa các khối neo liên tiếp (Internal Gaps)
    for idx_c in range(len(chain) - 1):
        i_a, j_a, len_a = chain[idx_c]
        i_b, j_b, _ = chain[idx_c + 1]
        p_st = i_a + len_a
        p_en = i_b
        c_st = j_a + len_a
        c_en = j_b
        pdf_gap = p_en - p_st
        chunk_gap = c_en - c_st

        if pdf_gap <= 0:
            continue
        if pdf_gap <= 4 and 0 <= chunk_gap <= 4:
            for p in range(p_st, p_en):
                matched_local.add(p)
        elif chunk_gap > 0:
            if pdf_gap <= chunk_gap * 2 + 100:
                _refine_local_window(p_st, p_en, c_st, c_en, min_blk=2 if pdf_gap <= 25 else 3)
            else:
                # Có header/footer xen giữa 2 trang: khớp phần đuôi trang trước và phần đầu trang sau
                tail_end = min(p_en, p_st + chunk_gap + 20)
                head_start = max(p_st, p_en - chunk_gap - 20)
                _refine_local_window(p_st, tail_end, c_st, c_en, min_blk=3)
                _refine_local_window(head_start, p_en, c_st, c_en, min_blk=3)

    # 5. Tinh chỉnh phần đuôi chunk (Suffix sau khối neo cuối cùng)
    last_i, last_j, last_len = chain[-1]
    rem_j = m_len - (last_j + last_len)
    if 0 < rem_j <= 70:
        p_st = last_i + last_len
        p_en = min(n_len, p_st + rem_j + 20)
        _refine_local_window(p_st, p_en, last_j + last_len, m_len, min_blk=2)

    return {search_start + p for p in matched_local}


def _draw_character_highlights_for_page(
    page: Any,
    vlines: List[Dict[str, Any]],
    raw_snippet: str,
) -> int:
    """
    Từ các ký tự đã được đánh dấu matched_alnum trên từng dòng thị giác (visual line),
    xác định chính xác điểm bắt đầu và điểm kết thúc tới từng ký tự trên dòng (bao gồm cả
    dấu câu/ký hiệu lệnh gắn liền với chunk), tính khung bao chuẩn xác và vẽ lớp tô sáng.
    """
    page_run_rects: List[Any] = []

    for vline in vlines:
        chars = vline["chars"]
        if not chars:
            continue
        matched_indices = [idx for idx, ch in enumerate(chars) if ch.get("matched_alnum")]
        if not matched_indices:
            continue

        # Gom các ký tự khớp trên cùng dòng thành từng đoạn liên tục (ngắt đoạn nếu ở giữa có từ không thuộc chunk)
        runs: List[Tuple[int, int]] = []
        r_start = matched_indices[0]
        r_end = matched_indices[0]

        for nxt_idx in matched_indices[1:]:
            unmatched_alnum_between = sum(
                1
                for k in range(r_end + 1, nxt_idx)
                if chars[k]["is_alnum"] and not chars[k].get("matched_alnum")
            )
            if unmatched_alnum_between <= 2:
                r_end = nxt_idx
            else:
                runs.append((r_start, r_end))
                r_start = nxt_idx
                r_end = nxt_idx
        runs.append((r_start, r_end))

        for run_st, run_en in runs:
            # Mở rộng sang trái để lấy ký hiệu đầu dòng / dấu ngoặc mở thuộc về chunk
            # (Tuyệt đối không vượt qua chữ-số không khớp hoặc dấu kết thúc câu của câu phía trước)
            k = run_st - 1
            while k >= 0:
                c_val = chars[k]["c"]
                if chars[k]["is_alnum"] or c_val in _SENTENCE_END_PUNCT:
                    break
                if c_val.isspace():
                    if (
                        k - 1 >= 0
                        and not chars[k - 1]["is_alnum"]
                        and chars[k - 1]["c"] in _LEADING_ATTACH_SYMBOLS
                        and (k - 1 == 0 or chars[k - 1]["c"] in raw_snippet)
                    ):
                        run_st = k - 1
                        k -= 2
                        continue
                    break
                if c_val in _LEADING_ATTACH_SYMBOLS:
                    run_st = k
                    k -= 1
                else:
                    break

            # Mở rộng sang phải để lấy dấu chấm câu / dấu đóng ngoặc / dấu nhắc CLI (#, >) ngay sát ký tự cuối của chunk
            k = run_en + 1
            while k < len(chars):
                c_val = chars[k]["c"]
                if chars[k]["is_alnum"] or c_val.isspace():
                    break
                if c_val in _TRAILING_ATTACH_SYMBOLS:
                    run_en = k
                    k += 1
                else:
                    break

            visible_run_chars = [
                ch for ch in chars[run_st : run_en + 1] if not ch["c"].isspace()
            ]
            if not visible_run_chars:
                continue

            min_x0 = min(ch["bbox"].x0 for ch in visible_run_chars)
            min_y0 = min(ch["bbox"].y0 for ch in visible_run_chars)
            max_x1 = max(ch["bbox"].x1 for ch in visible_run_chars)
            max_y1 = max(ch["bbox"].y1 for ch in visible_run_chars)
            page_run_rects.append(fitz.Rect(min_x0, min_y0, max_x1, max_y1))

    if not page_run_rects:
        return 0

    # Sắp xếp từ trên xuống dưới, từ trái sang phải
    page_run_rects.sort(key=lambda r: (r.y0, r.x0))

    # Nối liền khoảng hở dọc nhỏ (line leading 0..9 pt) giữa các dòng liên tiếp để màu highlight mịn và không bị sọc trắng
    for i in range(len(page_run_rects) - 1):
        curr_b = page_run_rects[i]
        next_b = page_run_rects[i + 1]
        vert_gap = next_b.y0 - curr_b.y1
        if 0.0 <= vert_gap <= 9.0:
            mid_y = (curr_b.y1 + next_b.y0) / 2.0
            page_run_rects[i] = fitz.Rect(curr_b.x0, curr_b.y0, curr_b.x1, mid_y + 0.5)
            page_run_rects[i + 1] = fitz.Rect(next_b.x0, mid_y - 0.5, next_b.x1, next_b.y1)

    expanded_rects: List[Any] = []
    for r in page_run_rects:
        expanded_rects.append(
            fitz.Rect(
                max(0.0, r.x0 - 1.2),
                max(0.0, r.y0 - 0.4),
                r.x1 + 1.2,
                r.y1 + 0.4,
            )
        )

    for rect in expanded_rects:
        try:
            page.draw_rect(
                rect,
                color=None,
                fill=(1.0, 0.92, 0.12),
                fill_opacity=0.38,
                overlay=True,
            )
            annot = page.add_highlight_annot(rect)
            annot.set_colors(stroke=(1.0, 0.92, 0.18))
            annot.update()
        except Exception:
            continue

    # Vẽ khung viền hồng mảnh bao quanh cụm đoạn trích trên trang
    clusters: List[List[Any]] = []
    current_cluster = [expanded_rects[0]]
    for i in range(1, len(expanded_rects)):
        prev_r = expanded_rects[i - 1]
        curr_r = expanded_rects[i]
        if (curr_r.y0 - prev_r.y1) <= 42.0:
            current_cluster.append(curr_r)
        else:
            clusters.append(current_cluster)
            current_cluster = [curr_r]
    if current_cluster:
        clusters.append(current_cluster)

    for cl in clusters:
        try:
            min_x0 = min(r.x0 for r in cl)
            min_y0 = min(r.y0 for r in cl)
            max_x1 = max(r.x1 for r in cl)
            max_y1 = max(r.y1 for r in cl)
            union_rect = fitz.Rect(
                max(0.0, min_x0 - 4.0),
                max(0.0, min_y0 - 3.0),
                max_x1 + 4.0,
                max_y1 + 3.0,
            )
            page.draw_rect(
                union_rect,
                color=(0.95, 0.15, 0.52),
                fill=None,
                width=1.8,
                overlay=True,
            )
            rect_annot = page.add_rect_annot(union_rect)
            rect_annot.set_colors(stroke=(0.95, 0.15, 0.52))
            rect_annot.set_border(width=1.8)
            rect_annot.update()
        except Exception:
            continue

    return len(expanded_rects)


def apply_character_highlight_across_pages(
    doc: Any,
    anchor_page_idx: int,
    snippet: str,
    only_page_idx: Optional[int] = None,
) -> Tuple[int, List[int]]:
    """
    Căn chỉnh và tô sáng (Highlight) chính xác tới từng ký tự của chunk trên 1 hoặc 2 trang PDF liên tiếp:
    - Trích xuất luồng ký tự từ cửa sổ đa trang [anchor_page_idx - 1, anchor_page_idx, anchor_page_idx + 1].
    - Tự động nối liền mạch chunk bắt đầu từ cuối trang trước và kéo dài sang đầu trang sau.
    - Tô sáng đúng từng ký tự từ ký tự đầu tiên đến ký tự cuối cùng của chunk trên tất cả các trang mà chunk đi qua.
    """
    if not snippet or not snippet.strip() or len(doc) == 0:
        return 0, []

    total_pages = len(doc)
    anchor_idx = min(max(anchor_page_idx, 0), total_pages - 1)
    s_chunk = _to_align_chars(tcvn3_to_unicode(snippet))
    if not s_chunk:
        return 0, []

    snippet_norm_low = _norm_text(snippet)

    # Cửa sổ 3 trang liên tiếp quanh trang neo của chunk để bắt trọn chunk nằm trên 1 hoặc 2 trang
    window_page_indices = [
        p for p in (anchor_idx - 1, anchor_idx, anchor_idx + 1) if 0 <= p < total_pages
    ]
    if only_page_idx is not None and 0 <= only_page_idx < total_pages and only_page_idx not in window_page_indices:
        window_page_indices.append(only_page_idx)
        window_page_indices.sort()

    vlines_by_page: Dict[int, List[Dict[str, Any]]] = {}
    all_chars: List[Dict[str, Any]] = []
    pdf_alnum_chars: List[str] = []
    alnum_to_char_obj: List[Dict[str, Any]] = []
    alnum_page_indices: List[int] = []
    page_alnum_ranges: Dict[int, Tuple[int, int]] = {}

    for p_idx in window_page_indices:
        vlines = _extract_page_visual_lines(doc[p_idx], p_idx, snippet_norm_low)
        vlines_by_page[p_idx] = vlines
        p_start_alnum = len(pdf_alnum_chars)

        for vl in vlines:
            if vl["is_noise"]:
                continue
            for ch in vl["chars"]:
                all_chars.append(ch)
                if ch["is_alnum"]:
                    for ac in ch["align_s"]:
                        pdf_alnum_chars.append(ac)
                        alnum_to_char_obj.append(ch)
                        alnum_page_indices.append(p_idx)

        p_end_alnum = len(pdf_alnum_chars)
        page_alnum_ranges[p_idx] = (p_start_alnum, p_end_alnum)

    s_pdf = "".join(pdf_alnum_chars)
    if not s_pdf:
        return 0, []

    # Giới hạn vùng tìm kiếm ưu tiên: 55% cuối trang trước + 100% trang neo + 75% đầu trang sau
    search_start = 0
    search_end = len(s_pdf)
    if (anchor_idx - 1) in page_alnum_ranges:
        prev_st, prev_en = page_alnum_ranges[anchor_idx - 1]
        prev_len = prev_en - prev_st
        if prev_len > 0:
            search_start = prev_st + int(prev_len * 0.40)

    if (anchor_idx + 1) in page_alnum_ranges:
        next_st, next_en = page_alnum_ranges[anchor_idx + 1]
        next_len = next_en - next_st
        if next_len > 0:
            search_end = next_st + max(len(s_chunk) + 250, int(next_len * 0.78))
            search_end = min(len(s_pdf), search_end)

    matched_alnum_pos = _find_matched_alnum_positions(
        s_pdf,
        s_chunk,
        alnum_page_indices,
        anchor_idx,
        search_start,
        search_end,
    )

    # Nếu vùng thu gọn khớp quá ít (< 30% độ dài chunk), mở rộng ra toàn bộ 100% cửa sổ 3 trang
    if len(matched_alnum_pos) < max(6, int(len(s_chunk) * 0.30)) and (search_start > 0 or search_end < len(s_pdf)):
        matched_alnum_pos_full = _find_matched_alnum_positions(
            s_pdf,
            s_chunk,
            alnum_page_indices,
            anchor_idx,
            0,
            len(s_pdf),
        )
        if len(matched_alnum_pos_full) > len(matched_alnum_pos):
            matched_alnum_pos = matched_alnum_pos_full

    for pos in matched_alnum_pos:
        if 0 <= pos < len(alnum_to_char_obj):
            alnum_to_char_obj[pos]["matched_alnum"] = True

    total_rects = 0
    highlighted_pages: List[int] = []

    pages_to_draw = (
        [only_page_idx]
        if (only_page_idx is not None and only_page_idx in vlines_by_page)
        else window_page_indices
    )

    for p_idx in pages_to_draw:
        count = _draw_character_highlights_for_page(
            doc[p_idx],
            vlines_by_page.get(p_idx, []),
            snippet,
        )
        if count > 0:
            total_rects += count
            highlighted_pages.append(p_idx)

    return total_rects, highlighted_pages


def apply_highlight_on_page(page: Any, snippet: str) -> int:
    """Hàm tương thích ngược tô sáng chính xác tới từng ký tự trên một đối tượng trang đơn lẻ."""
    if not snippet or not snippet.strip():
        return 0
    doc = getattr(page, "parent", None)
    page_num = getattr(page, "number", 0) or 0
    if doc is not None:
        count, _ = apply_character_highlight_across_pages(
            doc,
            page_num,
            snippet,
            only_page_idx=page_num,
        )
        return count
    vlines = _extract_page_visual_lines(page, 0, _norm_text(snippet))
    s_chunk = _to_align_chars(tcvn3_to_unicode(snippet))
    pdf_alnum_chars: List[str] = []
    alnum_to_char_obj: List[Dict[str, Any]] = []
    for vl in vlines:
        if vl["is_noise"]:
            continue
        for ch in vl["chars"]:
            if ch["is_alnum"]:
                for ac in ch["align_s"]:
                    pdf_alnum_chars.append(ac)
                    alnum_to_char_obj.append(ch)
    s_pdf = "".join(pdf_alnum_chars)
    matched_pos = _find_matched_alnum_positions(
        s_pdf,
        s_chunk,
        [0] * len(pdf_alnum_chars),
        0,
        0,
        len(s_pdf),
    )
    for pos in matched_pos:
        alnum_to_char_obj[pos]["matched_alnum"] = True
    return _draw_character_highlights_for_page(page, vlines, snippet)


@app.get("/api/rag/pdf/view", tags=["PDF Highlighter"])
def view_highlighted_pdf(
    file: str = Query(..., description="Tên file PDF trong thư mục knowledge"),
    page: int = Query(1, ge=1, description="Số trang thực tế in trên tài liệu (đã cộng n)"),
    highlight: Optional[str] = Query("", description="Đoạn văn bản snippet_content cần tô sáng"),
    chunk_id: Optional[str] = Query("", description="Mã chunk_id trong docstore để lấy nguyên văn đoạn trích xuất"),
):
    """
    Trả về toàn bộ file PDF gốc trong thư mục knowledge nhưng đã được tô sáng (Highlight)
    trực tiếp đoạn trích xuất tại trang chỉ định (quy đổi từ trang thực tế sang trang vật lý PDF bằng cách trừ n).
    """
    chunk_record = find_chunk_in_docstore(chunk_id)
    rec_file = (chunk_record.get("source_file") or chunk_record.get("file_name")) if chunk_record else None
    target_file = rec_file if rec_file else file
    offset_n = get_subtracted_page_offset(target_file)

    if chunk_record and "pdf_page" in chunk_record:
        anchor_physical_page = int(chunk_record["pdf_page"])
    else:
        anchor_physical_page = max(1, page - offset_n) if page > offset_n else max(1, page)

    requested_physical_page = max(1, page - offset_n) if page > offset_n else max(1, page)

    rec_snippet = (chunk_record.get("snippet_content") or chunk_record.get("content")) if chunk_record else None
    target_snippet = rec_snippet if rec_snippet else (highlight or "")

    pdf_path = resolve_knowledge_pdf_path(target_file)
    doc = fitz.open(pdf_path)
    highlighted_pages: List[int] = []
    try:
        total_pages = len(doc)
        anchor_idx = min(max(anchor_physical_page - 1, 0), total_pages - 1)

        if target_snippet and target_snippet.strip():
            # Tô sáng chính xác tới từng ký tự trên toàn bộ các trang mà chunk nằm trên đó (1 hoặc 2 trang liên tiếp)
            _, highlighted_pages = apply_character_highlight_across_pages(
                doc,
                anchor_idx,
                target_snippet,
            )

        pdf_bytes = doc.tobytes(garbage=1, deflate=True)
    finally:
        doc.close()

    highlighted_actual_pages = ",".join(str(p + 1 + offset_n) for p in highlighted_pages)
    encoded_filename = urllib.parse.quote(os.path.basename(pdf_path))
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f"inline; filename*=UTF-8''{encoded_filename}",
            "X-Subtracted-Pages": str(offset_n),
            "X-Physical-Page": str(requested_physical_page),
            "X-Highlighted-Pages": highlighted_actual_pages,
            "Access-Control-Expose-Headers": "X-Subtracted-Pages, X-Physical-Page, X-Highlighted-Pages",
            "Cache-Control": "no-store",
        },
    )


@app.get("/api/rag/pdf/page-image", tags=["PDF Highlighter"])
def render_highlighted_pdf_page_image(
    file: str = Query(..., description="Tên file PDF trong thư mục knowledge"),
    page: int = Query(1, ge=1, description="Số trang thực tế in trên tài liệu (đã cộng n)"),
    highlight: Optional[str] = Query("", description="Đoạn văn bản snippet_content cần tô sáng"),
    chunk_id: Optional[str] = Query("", description="Mã chunk_id trong docstore để lấy nguyên văn đoạn trích xuất"),
):
    """
    Render trang PDF chỉ định trong thư mục knowledge thành ảnh PNG độ phân giải cao (160 DPI)
    đã được tô sáng (Highlight) đúng từng ký tự của đoạn trích xuất (hỗ trợ chunk nằm trên 2 trang liên tiếp).
    """
    chunk_record = find_chunk_in_docstore(chunk_id)
    rec_file = (chunk_record.get("source_file") or chunk_record.get("file_name")) if chunk_record else None
    target_file = rec_file if rec_file else file
    offset_n = get_subtracted_page_offset(target_file)

    requested_physical_page = max(1, page - offset_n) if page > offset_n else max(1, page)
    if chunk_record and "pdf_page" in chunk_record:
        anchor_physical_page = int(chunk_record["pdf_page"])
    else:
        anchor_physical_page = requested_physical_page

    rec_snippet = (chunk_record.get("snippet_content") or chunk_record.get("content")) if chunk_record else None
    target_snippet = rec_snippet if rec_snippet else (highlight or "")

    pdf_path = resolve_knowledge_pdf_path(target_file)
    doc = fitz.open(pdf_path)
    try:
        total_pages = len(doc)
        requested_idx = min(max(requested_physical_page - 1, 0), total_pages - 1)
        anchor_idx = min(max(anchor_physical_page - 1, 0), total_pages - 1)
        page_obj = doc[requested_idx]

        matched_count = 0
        if target_snippet and target_snippet.strip():
            # Nếu trang người dùng đang xem nằm trong cửa sổ 2 trang của chunk (anchor_idx - 1 .. anchor_idx + 1),
            # căn chỉnh liên trang từ anchor_idx và tô sáng phần ký tự của chunk thuộc về requested_idx.
            if abs(requested_idx - anchor_idx) <= 1:
                matched_count, _ = apply_character_highlight_across_pages(
                    doc,
                    anchor_idx,
                    target_snippet,
                    only_page_idx=requested_idx,
                )
            else:
                matched_count, _ = apply_character_highlight_across_pages(
                    doc,
                    requested_idx,
                    target_snippet,
                    only_page_idx=requested_idx,
                )

        pix = page_obj.get_pixmap(dpi=160)
        png_bytes = pix.tobytes("png")
    finally:
        doc.close()

    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={
            "X-Total-Pages": str(total_pages + offset_n),
            "X-Current-Page": str(requested_idx + 1 + offset_n),
            "X-Physical-Page": str(requested_idx + 1),
            "X-Matched-Count": str(matched_count),
            "Access-Control-Expose-Headers": "X-Total-Pages, X-Current-Page, X-Physical-Page, X-Matched-Count",
            "Cache-Control": "no-store",
        },
    )


class PdfIngestRequest(BaseModel):
    file_name: str
    file_base64: Optional[str] = None
    subtracted_pages: int = 0
    index_chunks: bool = True


@app.post("/api/rag/pdf/ingest", tags=["PDF Highlighter"])
def ingest_and_inspect_pdf(req: PdfIngestRequest):
    """
    Pha 1: Kiểm tra tệp phải là .pdf và dung lượng <= 10MB, lưu vào thư mục knowledge và cập nhật subtracted_page.json.
    Pha 2: Đọc tệp PDF bằng PyMuPDF (bỏ qua hình ảnh, đánh số trang từ 1), bóc tách chunks ngữ nghĩa
    bằng SemanticChunker (BkAI/bge-vi-base) và cập nhật 3 file index.faiss, index.pkl, chunk_preview.json.
    """
    safe_name = os.path.basename(req.file_name.strip())
    if not safe_name.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Yêu cầu phải là file PDF (.pdf): '{safe_name}'.",
        )

    offset_n = max(0, int(req.subtracted_pages or 0))
    update_subtracted_page_file(safe_name, offset_n)

    # Tìm thư mục knowledge khả dụng
    target_dir = KNOWLEDGE_DIRS[0]
    for folder in KNOWLEDGE_DIRS:
        if os.path.exists(folder):
            target_dir = folder
            break

    pdf_path = os.path.join(target_dir, safe_name)
    pdf_bytes: Optional[bytes] = None

    if req.file_base64:
        try:
            pdf_bytes = base64.b64decode(req.file_base64)
        except Exception as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Dữ liệu tệp PDF base64 không hợp lệ: {e}",
            )
        if len(pdf_bytes) > MAX_PDF_FILE_SIZE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"File PDF '{safe_name}' vượt quá giới hạn 10MB ({len(pdf_bytes) / (1024 * 1024):.2f} MB > 10.00 MB).",
            )
        if not pdf_bytes.startswith(b"%PDF-"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Nội dung tệp '{safe_name}' không phải định dạng PDF hợp lệ.",
            )
        # Pha 1: Ghi tệp vào thư mục knowledge nếu volume cho phép ghi
        try:
            os.makedirs(target_dir, exist_ok=True)
            with open(pdf_path, "wb") as f:
                f.write(pdf_bytes)
        except Exception as write_err:
            print(f"[PDF Ingest] Ghi trực tiếp tại AI Engine bỏ qua (đã lưu từ Backend): {write_err}")

    # Pha 2: Kiểm tra định dạng & dung lượng <= 10MB và đọc thông số bằng PyMuPDF
    if os.path.isfile(pdf_path):
        try:
            file_size = validate_pdf_file(pdf_path, max_size_bytes=MAX_PDF_FILE_SIZE_BYTES)
        except ValueError as ve:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(ve),
            )
        doc = fitz.open(pdf_path)
    elif pdf_bytes:
        file_size = len(pdf_bytes)
        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    else:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy tệp PDF {safe_name} trong thư mục knowledge.",
        )

    try:
        physical_pages = len(doc)
        total_pages = physical_pages + offset_n
    finally:
        doc.close()

    # Thực hiện trích xuất phân đoạn (Semantic Chunking) & cập nhật FAISS Index (index.faiss, index.pkl, chunk_preview.json)
    chunk_ids: List[str] = []
    extracted_chunks_for_topics: List[Dict[str, Any]] = []
    is_indexed = False

    if req.index_chunks and os.path.isfile(pdf_path):
        try:
            emb_model: Optional[SentenceTransformer] = APP_RESOURCES.get("embedding_model")
            new_chunks = process_pdf_file(
                pdf_path,
                emb_model,
                subtracted_pages_override=offset_n,
            )
            extracted_chunks_for_topics = new_chunks or []
            chunk_ids = [c["chunk_id"] for c in new_chunks]

            if new_chunks and emb_model:
                if "faiss_index" not in APP_RESOURCES or "docstore" not in APP_RESOURCES:
                    os.makedirs(INDEX_DIR, exist_ok=True)
                    APP_RESOURCES["faiss_index"] = faiss.IndexFlatIP(EMBEDDING_DIM)
                    APP_RESOURCES["docstore"] = {}

                faiss_index: faiss.IndexFlatIP = APP_RESOURCES["faiss_index"]
                docstore: Dict[int, Dict[str, Any]] = APP_RESOURCES["docstore"]

                existing_chunk_ids = {
                    item.get("chunk_id")
                    for item in docstore.values()
                    if isinstance(item, dict)
                }
                chunks_to_add = [c for c in new_chunks if c["chunk_id"] not in existing_chunk_ids]

                if chunks_to_add:
                    texts = [build_embedding_input_text(c) for c in chunks_to_add]
                    embeddings = emb_model.encode(
                        texts,
                        batch_size=32,
                        show_progress_bar=False,
                        convert_to_numpy=True,
                        normalize_embeddings=True,
                    )
                    embeddings = np.ascontiguousarray(embeddings, dtype=np.float32)
                    start_idx = faiss_index.ntotal
                    faiss_index.add(embeddings)
                    for offset, chunk_obj in enumerate(chunks_to_add):
                        vec_id = start_idx + offset
                        chunk_obj["vector_id"] = vec_id
                        docstore[vec_id] = chunk_obj

                    # Lưu 3 file: index.faiss, index.pkl, chunk_preview.json
                    try:
                        os.makedirs(INDEX_DIR, exist_ok=True)
                        faiss.write_index(faiss_index, FAISS_INDEX_PATH)
                        with open(DOCSTORE_PKL_PATH, "wb") as f_out:
                            pickle.dump(docstore, f_out)
                        save_chunk_preview_from_docstore(docstore)
                    except Exception as save_err:
                        print(f"[PDF Ingest] Cảnh báo lưu index xuống đĩa: {save_err}")

                is_indexed = True
        except Exception as idx_err:
            print(f"[PDF Ingest] Cảnh báo khi lập chỉ mục cho {safe_name}: {idx_err}")
            is_indexed = True

    # Pha 3 (Tự động đề xuất chuyên đề mở rộng Pha 2 bằng gpt-6-luna — CHỜ Admin xác nhận trước khi kích hoạt)
    suggested_topics: List[Dict[str, Any]] = []
    if extracted_chunks_for_topics:
        suggested_topics = suggest_scope_topics_for_document(
            safe_name, extracted_chunks_for_topics
        )

    return {
        "file_name": safe_name,
        "file_path": f"/app/knowledge/{safe_name}",
        "file_size": int(file_size),
        "total_pages": max(1, int(total_pages)),
        "subtracted_pages": offset_n,
        "is_indexed": True if is_indexed or total_pages > 0 else False,
        "total_chunks": len(chunk_ids),
        "chunk_ids": chunk_ids,
        "suggested_topics": suggested_topics,
    }


@app.delete("/api/rag/pdf/delete", tags=["PDF Highlighter"])
def delete_pdf_and_vectors(
    file: str = Query(..., description="Tên file PDF cần xóa khỏi thư mục knowledge, subtracted_page.json và FAISS Index"),
):
    """
    Xóa tệp PDF vật lý trong thư mục knowledge, xóa key-value trong subtracted_page.json
    VÀ loại bỏ toàn bộ các phân đoạn/véc-tơ 768 chiều của tệp đó khỏi index.faiss, index.pkl và chunk_preview.json.
    """
    safe_name = os.path.basename(file.strip())
    norm_target = unicodedata.normalize("NFC", safe_name).lower()

    # Xóa key-value trong subtracted_page.json
    remove_from_subtracted_page_file(safe_name)

    deleted_file_on_disk = False
    deleted_path = ""

    # 1. Xóa file vật lý trong thư mục knowledge
    for folder in KNOWLEDGE_DIRS:
        if not os.path.exists(folder):
            continue
        direct_path = os.path.join(folder, safe_name)
        if os.path.isfile(direct_path):
            try:
                os.remove(direct_path)
                deleted_file_on_disk = True
                deleted_path = direct_path
            except Exception as err:
                print(f"[PDF Delete] Lỗi xóa file trực tiếp {direct_path}: {err}")
        else:
            for existing in os.listdir(folder):
                if unicodedata.normalize("NFC", existing).lower() == norm_target:
                    cand_path = os.path.join(folder, existing)
                    if os.path.isfile(cand_path):
                        try:
                            os.remove(cand_path)
                            deleted_file_on_disk = True
                            deleted_path = cand_path
                        except Exception as err:
                            print(f"[PDF Delete] Lỗi xóa file {cand_path}: {err}")

    # 2. Xóa các phân đoạn (chunks) và véc-tơ của file khỏi bộ nhớ FAISS + Docstore
    removed_chunks_count = 0
    if "faiss_index" in APP_RESOURCES and "docstore" in APP_RESOURCES:
        try:
            old_index: faiss.IndexFlatIP = APP_RESOURCES["faiss_index"]
            old_docstore: Dict[int, Dict[str, Any]] = APP_RESOURCES["docstore"]

            kept_vectors = []
            new_docstore: Dict[int, Dict[str, Any]] = {}
            new_idx = 0

            for old_idx in sorted(old_docstore.keys()):
                item = old_docstore[old_idx]
                src_file = (
                    (item.get("source_file") or item.get("file_name", ""))
                    if isinstance(item, dict)
                    else ""
                )
                norm_src = unicodedata.normalize("NFC", src_file).lower()

                if norm_src == norm_target:
                    removed_chunks_count += 1
                    continue

                if int(old_idx) < old_index.ntotal:
                    vec = old_index.reconstruct(int(old_idx))
                    kept_vectors.append(vec)
                    if isinstance(item, dict):
                        item["vector_id"] = new_idx
                    new_docstore[new_idx] = item
                    new_idx += 1

            if removed_chunks_count > 0:
                dim = EMBEDDING_DIM
                new_index = faiss.IndexFlatIP(dim)
                if kept_vectors:
                    matrix = np.ascontiguousarray(np.vstack(kept_vectors), dtype=np.float32)
                    new_index.add(matrix)

                APP_RESOURCES["faiss_index"] = new_index
                APP_RESOURCES["docstore"] = new_docstore

                try:
                    faiss.write_index(new_index, FAISS_INDEX_PATH)
                    with open(DOCSTORE_PKL_PATH, "wb") as f_out:
                        pickle.dump(new_docstore, f_out)
                    save_chunk_preview_from_docstore(new_docstore)
                except Exception as save_err:
                    print(f"[PDF Delete] Cảnh báo lưu index sau khi xóa: {save_err}")
        except Exception as idx_err:
            print(f"[PDF Delete] Cảnh báo cập nhật FAISS khi xóa {safe_name}: {idx_err}")

    # 3. Gỡ liên kết tài liệu khỏi scope_topics.json và dọn chuyên đề mở rộng không còn tài liệu nào sử dụng
    removed_scope_topics: List[str] = []
    with _SCOPE_TOPICS_LOCK:
        current_topics = load_scope_topics()
        updated_topics: List[Dict[str, Any]] = []
        changed = False
        for t in current_topics:
            src_list = t.get("source_files") or []
            filtered_srcs = [
                s for s in src_list
                if unicodedata.normalize("NFC", str(s)).lower() != norm_target
            ]
            if len(filtered_srcs) != len(src_list):
                changed = True
                t["source_files"] = filtered_srcs
                if not t.get("is_default", False) and len(filtered_srcs) == 0:
                    removed_scope_topics.append(t["name"])
                    continue
            updated_topics.append(t)
        if changed:
            save_scope_topics(updated_topics)

    return {
        "file_name": safe_name,
        "deleted_from_knowledge": deleted_file_on_disk,
        "deleted_path": deleted_path,
        "removed_chunks_from_faiss": removed_chunks_count,
        "removed_scope_topics": removed_scope_topics,
    }


# =============================================================================
# QUẢN LÝ CHUYÊN ĐỀ ĐỘNG CHO BỘ LỌC PHA 2 (HUMAN-IN-THE-LOOP SCOPE REGISTRY)
# =============================================================================
class ScopeTopicInputItem(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    description: Optional[str] = Field("", max_length=400)


class ConfirmScopeTopicsRequest(BaseModel):
    file_name: Optional[str] = None
    topics: List[ScopeTopicInputItem] = Field(default_factory=list)


@app.get("/api/rag/scope-topics", tags=["Scope Topics"])
def get_scope_topics():
    """Trả về danh sách các chuyên đề hiện đang được kích hoạt ở bộ lọc Pha 2."""
    with _SCOPE_TOPICS_LOCK:
        topics = load_scope_topics()
        return {
            "total": len(topics),
            "topics": topics,
        }


@app.post("/api/rag/scope-topics/confirm", tags=["Scope Topics"])
def confirm_and_add_scope_topics(req: ConfirmScopeTopicsRequest):
    """
    Admin xác nhận các chuyên đề (do gpt-6-luna phân tích hoặc nhập tay) để thêm ngay lập tức
    vào danh sách chuyên đề lọc ở Pha 2 (lưu vào scope_topics.json, hiệu lực ngay).
    """
    safe_file = os.path.basename((req.file_name or "").strip()) if req.file_name else ""
    added_names: List[str] = []
    updated_names: List[str] = []

    with _SCOPE_TOPICS_LOCK:
        current_topics = load_scope_topics()
        by_id: Dict[str, Dict[str, Any]] = {t["id"]: t for t in current_topics}

        for item in req.topics:
            clean_name = re.sub(r"\s+", " ", (item.name or "")).strip()
            if not clean_name:
                continue
            clean_desc = re.sub(r"\s+", " ", (item.description or "")).strip()
            tid = _slugify_topic_id(clean_name)

            if tid in by_id:
                existing = by_id[tid]
                if clean_desc and not existing.get("description"):
                    existing["description"] = clean_desc
                if safe_file:
                    srcs = existing.setdefault("source_files", [])
                    norm_s = unicodedata.normalize("NFC", safe_file).lower()
                    if not any(unicodedata.normalize("NFC", str(x)).lower() == norm_s for x in srcs):
                        srcs.append(safe_file)
                updated_names.append(existing["name"])
            else:
                new_entry = {
                    "id": tid,
                    "name": clean_name,
                    "description": clean_desc,
                    "is_default": False,
                    "source_files": [safe_file] if safe_file else [],
                }
                current_topics.append(new_entry)
                by_id[tid] = new_entry
                added_names.append(clean_name)

        save_scope_topics(current_topics)
        return {
            "total": len(current_topics),
            "added_count": len(added_names),
            "updated_count": len(updated_names),
            "added_topics": added_names,
            "updated_topics": updated_names,
            "topics": current_topics,
        }


@app.delete("/api/rag/scope-topics/{topic_id}", tags=["Scope Topics"])
def delete_scope_topic(topic_id: str):
    """Gỡ một chuyên đề mở rộng khỏi bộ lọc Pha 2."""
    norm_id = _slugify_topic_id(topic_id)
    with _SCOPE_TOPICS_LOCK:
        current_topics = load_scope_topics()
        target = next((t for t in current_topics if t["id"] == topic_id or t["id"] == norm_id), None)
        if not target:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Không tìm thấy chuyên đề '{topic_id}'.",
            )
        if target.get("is_default", False):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Không thể xóa chuyên đề nền tảng mặc định '{target['name']}'.",
            )
        remaining = [t for t in current_topics if t["id"] != target["id"]]
        save_scope_topics(remaining)
        return {
            "deleted_id": target["id"],
            "deleted_name": target["name"],
            "total": len(remaining),
            "topics": remaining,
        }


# =============================================================================
# CHẾ ĐỘ CHAT TRỰC TIẾP VỚI LLM (NO-RAG BASELINE TEST: gpt-6-luna)
# =============================================================================
_DIRECT_CHAT_HISTORY_LOCK = threading.Lock()
_VN_TZ = timezone(timedelta(hours=7))


def _resolve_direct_chat_history_path() -> str:
    candidates = [
        "/app/direct_chat_history.json",
        os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "direct_chat_history.json")),
        os.path.abspath(os.path.join(os.path.dirname(__file__), "direct_chat_history.json")),
    ]
    for p in candidates:
        if os.path.isfile(p):
            return p
    for p in candidates:
        if os.path.isdir(os.path.dirname(p)):
            return p
    return candidates[-1]


def _load_direct_chat_history() -> List[Dict[str, Any]]:
    path = _resolve_direct_chat_history_path()
    if not os.path.isfile(path):
        return []
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, list):
            return data
        if isinstance(data, dict) and isinstance(data.get("items"), list):
            return data["items"]
    except Exception:
        return []
    return []


def _save_direct_chat_history(items: List[Dict[str, Any]]) -> str:
    path = _resolve_direct_chat_history_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    payload = {
        "updated_at": datetime.now(_VN_TZ).isoformat(),
        "total": len(items),
        "items": items,
    }
    # Ghi trực tiếp vào tệp đích để tương thích 100% với single-file Docker bind mount
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    return path


def _append_direct_chat_history(query: str, answer: str, model: str, execution_time_ms: float) -> Dict[str, Any]:
    with _DIRECT_CHAT_HISTORY_LOCK:
        items = _load_direct_chat_history()
        next_id = max((int(item.get("id", 0)) for item in items if isinstance(item, dict)), default=0) + 1
        entry = {
            "id": next_id,
            "query": query,
            "answer": answer,
            "model": model,
            "execution_time_ms": execution_time_ms,
            "created_at": datetime.now(_VN_TZ).isoformat(),
        }
        items.append(entry)
        _save_direct_chat_history(items)
        return entry


class DirectLLMRequest(BaseModel):
    query: str = Field(..., description="Câu hỏi nguyên bản của người dùng gửi thẳng tới gpt-6-luna (không qua RAG)")


class DirectLLMResponse(BaseModel):
    id: Optional[int] = None
    model: str
    answer: str
    execution_time_ms: float
    created_at: Optional[str] = None


@app.post("/api/llm/direct", response_model=DirectLLMResponse, tags=["Direct LLM (No-RAG)"])
async def chat_direct_with_llm(req: DirectLLMRequest):
    """
    Gửi trực tiếp câu hỏi của người dùng tới mô hình LLM (gpt-6-luna)
    mà KHÔNG thông qua FAISS, Reranker hay tài liệu RAG (phục vụ kiểm thử đối chứng No-RAG).
    Tự động lưu lịch sử hỏi - đáp ra tệp direct_chat_history.json ở thư mục gốc dự án.
    """
    start_t = time.time()
    query_text = (req.query or "").strip()
    if not query_text:
        raise HTTPException(status_code=400, detail="Vui lòng nhập câu hỏi.")

    answer = _call_llm(query_text, phase_label=f"Direct {LLM_MODEL_NAME} (No-RAG)")
    exec_ms = round((time.time() - start_t) * 1000, 2)
    saved = _append_direct_chat_history(
        query=query_text,
        answer=answer,
        model=LLM_MODEL_NAME,
        execution_time_ms=exec_ms,
    )
    return DirectLLMResponse(
        id=saved["id"],
        model=LLM_MODEL_NAME,
        answer=answer,
        execution_time_ms=exec_ms,
        created_at=saved["created_at"],
    )


@app.get("/api/llm/direct/history", tags=["Direct LLM (No-RAG)"])
def get_direct_chat_history():
    """Trả về toàn bộ lịch sử chat trực tiếp đã lưu trong tệp direct_chat_history.json."""
    with _DIRECT_CHAT_HISTORY_LOCK:
        items = _load_direct_chat_history()
        return {
            "total": len(items),
            "file_path": _resolve_direct_chat_history_path(),
            "items": items,
        }


@app.delete("/api/llm/direct/history", tags=["Direct LLM (No-RAG)"])
def clear_direct_chat_history():
    """Xóa toàn bộ lịch sử chat trực tiếp trong tệp direct_chat_history.json."""
    with _DIRECT_CHAT_HISTORY_LOCK:
        path = _save_direct_chat_history([])
        return {
            "cleared": True,
            "total": 0,
            "file_path": path,
        }


@app.get("/", tags=["Direct LLM (No-RAG)"])
@app.get("/direct-chat", tags=["Direct LLM (No-RAG)"])
def serve_direct_chat_ui():
    """Giao diện Web đơn giản để chat trực tiếp với gpt-6-luna (không qua RAG)."""
    html_candidates = [
        os.path.join(os.path.dirname(__file__), "direct-chat-gpt6.html"),
        os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "direct-chat-gpt6.html")),
    ]
    for p in html_candidates:
        if os.path.isfile(p):
            with open(p, "r", encoding="utf-8") as f:
                return Response(content=f.read(), media_type="text/html; charset=utf-8")
    raise HTTPException(status_code=404, detail="Không tìm thấy giao diện direct-chat-gpt6.html")

