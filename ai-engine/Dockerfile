FROM python:3.11-slim

WORKDIR /app

# Cài đặt các thư viện hệ thống tối thiểu cần cho FAISS và PyMuPDF
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    gcc \
    g++ \
    cmake \
    libopenblas-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Nâng cấp pip, setuptools, wheel để hỗ trợ tải pre-built binary
RUN pip install --no-cache-dir --upgrade pip setuptools wheel

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 8000

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--reload", "--reload-exclude", "models_cache/*", "--reload-exclude", "indexes/*"]
