import json
import os
import pickle
from typing import Any, Dict, List

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# Danh sách đường dẫn ứng viên tới index.pkl hoặc chunk_preview.json của hệ thống
CANDIDATE_PATHS = [
    os.path.join(BASE_DIR, "indexes", "index.pkl"),
    os.path.join(BASE_DIR, "indexes", "chunk_preview.json"),
    os.path.join(BASE_DIR, "chunk_preview.json"),
    "indexes/index.pkl",
    "indexes/chunk_preview.json",
    "chunk_preview.json",
]


def load_raw_chunks() -> List[Dict[str, Any]]:
    for path in CANDIDATE_PATHS:
        if not os.path.isfile(path):
            continue

        if path.endswith(".pkl"):
            with open(path, "rb") as f:
                data = pickle.load(f)
            if isinstance(data, dict):
                return [
                    data[k]
                    for k in sorted(
                        data.keys(),
                        key=lambda x: int(x) if str(x).isdigit() else str(x),
                    )
                ]
            if isinstance(data, list):
                return data
            if isinstance(data, tuple) and len(data) >= 1:
                docstore = data[0]
                store_dict = getattr(docstore, "_dict", None)
                if isinstance(store_dict, dict):
                    return list(store_dict.values())

        elif path.endswith(".json"):
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list):
                return data
            if isinstance(data, dict):
                return list(data.values())

    raise FileNotFoundError(
        "Không tìm thấy dữ liệu chunks tại indexes/index.pkl hoặc chunk_preview.json!"
    )


def main() -> None:
    raw_chunks = load_raw_chunks()
    export_data: List[Dict[str, Any]] = []

    for idx, item in enumerate(raw_chunks):
        if isinstance(item, dict):
            source_path = (
                item.get("file_name")
                or item.get("source_file")
                or item.get("source")
                or "Unknown.pdf"
            )
            file_name = os.path.basename(str(source_path).strip())
            raw_page = item.get("page_number", item.get("pdf_page", item.get("page", 1)))
            page_num = int(raw_page) if raw_page is not None else 1
            chunk_id = str(item.get("chunk_id") or item.get("id") or f"chunk_{idx + 1}")
            section = str(
                item.get("section_title")
                or item.get("section")
                or item.get("header")
                or "Tổng quan"
            )
            content = str(
                item.get("content")
                or item.get("snippet_content")
                or item.get("page_content")
                or ""
            )
            token_count = int(item.get("token_count") or 0)
        else:
            meta = getattr(item, "metadata", {}) or {}
            source_path = (
                meta.get("file_name")
                or meta.get("source_file")
                or meta.get("source")
                or "Unknown.pdf"
            )
            file_name = os.path.basename(str(source_path).strip())
            raw_page = meta.get("page_number", meta.get("page", 1))
            page_num = int(raw_page) if raw_page is not None else 1
            chunk_id = str(meta.get("chunk_id") or f"chunk_{idx + 1}")
            section = str(
                meta.get("section_title")
                or meta.get("section")
                or meta.get("header")
                or "Tổng quan"
            )
            content = str(getattr(item, "page_content", "") or "")
            token_count = int(meta.get("token_count") or 0)

        export_data.append(
            {
                "id": chunk_id,
                "index": idx + 1,
                "source": file_name,
                "page": page_num,
                "token_count": token_count,
                "section": section,
                "content": content,
            }
        )

    json_path = os.path.join(BASE_DIR, "chunks_data.json")
    js_path = os.path.join(BASE_DIR, "chunks_data.js")

    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(export_data, f, ensure_ascii=False, indent=2)

    with open(js_path, "w", encoding="utf-8") as f_js:
        f_js.write("window.__PRELOADED_CHUNKS_DATA__ = ")
        json.dump(export_data, f_js, ensure_ascii=False)
        f_js.write(";\n")

    print(
        f"Đã xuất thành công {len(export_data)} chunks ra {json_path} và {js_path} (nạp tự động cho chunk_viewer.html)!"
    )


if __name__ == "__main__":
    main()
