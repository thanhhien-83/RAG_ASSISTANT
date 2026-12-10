#!/usr/bin/env bash
set -euo pipefail

echo "========================================================================"
echo " [1/4] Gỡ bỏ các thư viện xử lý ảnh/OCR dư thừa & dọn sạch chỉ mục cũ"
echo "========================================================================"
pip uninstall -y rapidocr-onnxruntime opencv-python opencv-python-headless onnxruntime pyclipper shapely 2>/dev/null || true
python -c "import PIL" 2>/dev/null || pip install --no-cache-dir Pillow
python -c "import numpy as np; assert int(np.__version__.split('.')[0]) < 2" 2>/dev/null || pip install --no-cache-dir "numpy>=1.26.0,<2.0.0"
rm -rf /root/.cache/pip
rm -rf /root/.cache/huggingface/hub/models--sentence-transformers--all-MiniLM-L6-v2
rm -rf /root/.cache/huggingface/hub/models--cross-encoder--ms-marco-MiniLM-L-6-v2
rm -rf /app/models_cache/models--sentence-transformers--all-MiniLM-L6-v2
rm -rf /app/models_cache/hub/models--sentence-transformers--all-MiniLM-L6-v2
rm -rf /app/models_cache/models--cross-encoder--ms-marco-MiniLM-L-6-v2
rm -rf /app/models_cache/hub/models--cross-encoder--ms-marco-MiniLM-L-6-v2
rm -rf /app/models_cache/.locks/models--cross-encoder--ms-marco-MiniLM-L-6-v2
rm -f /app/indexes/ocr_image_cache.pkl /app/indexes/cisco_knowledge.index /app/indexes/chunks_metadata.pkl
rm -f /app/indexes/index.faiss /app/indexes/index.pkl /app/indexes/chunk_preview.json
rm -f /app/chunks_preview.json /app/chunk_preview.json
echo " -> Đã gỡ bỏ hoàn toàn các gói xử lý ảnh, reranker cũ và dọn sạch chỉ mục cũ."

echo "========================================================================"
echo " [2/4] Tải & xác thực BkAI/bge-vi-base (768D) và BAAI/bge-reranker-base"
echo "========================================================================"
python -c "from chunking_pipeline import get_embedding_model, MODEL_NAME, EMBEDDING_DIM; m = get_embedding_model(); print(f' -> Sẵn sàng {MODEL_NAME}: dim={m.get_sentence_embedding_dimension()}, max_seq_length={m.max_seq_length}')"
python -c "import os; os.environ.setdefault('HF_HOME', '/app/models_cache'); from sentence_transformers import CrossEncoder; r = CrossEncoder('BAAI/bge-reranker-base', max_length=512, automodel_args={'cache_dir': '/app/models_cache'}, device='cpu'); print(' -> Sẵn sàng reranker: BAAI/bge-reranker-base')"

echo "========================================================================"
echo " [3/4] Thực thi indexing_pipeline.py tái lập kho chỉ mục FAISS 768 chiều"
echo "========================================================================"
python /app/indexing_pipeline.py

echo "========================================================================"
echo " [4/4] Kiểm tra 3 tệp kho chỉ mục mới (index.faiss, index.pkl, chunk_preview.json)"
echo "========================================================================"
ls -lh /app/indexes/index.faiss /app/indexes/index.pkl /app/chunk_preview.json
echo " -> Hoàn tất quy trình xây dựng kho tri thức 768D!"
