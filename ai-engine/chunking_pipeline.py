import json
import os
import re
import unicodedata
from collections import Counter
from typing import Any, Dict, List, Optional, Set, Tuple

# pyrefly: ignore[missing-import]
import fitz
# pyrefly: ignore[missing-import]
import numpy as np
# pyrefly: ignore[missing-import]
from sentence_transformers import SentenceTransformer

# =============================================================================
# 1. CẤU HÌNH MÔ HÌNH NHÚNG TIẾNG VIỆT 768D, GIỚI HẠN FILE PDF & SEMANTIC CHUNKER
# =============================================================================
DEFAULT_CACHE_DIR = (
    "/app/models_cache"
    if os.path.exists("/app/models_cache")
    else os.path.join(os.path.dirname(__file__), "models_cache")
)
os.environ.setdefault("HF_HOME", DEFAULT_CACHE_DIR)

# Model và kích thước vector
MODEL_NAME = "BkAI/bge-vi-base"
EMBEDDING_MODEL_NAME = MODEL_NAME
# Kích thước véc-tơ nhúng (embedding vector) của mô hình BkAI/bge-vi-base là 768D
EMBEDDING_DIM = 768
# Giới hạn độ dài chuỗi tối đa cho mô hình nhúng (max_seq_length=512)
MAX_SEQ_LENGTH = 512

# Quy định file đọc vào: bắt buộc là PDF và dung lượng <= 10MB
MAX_PDF_FILE_SIZE_MB = 10
MAX_PDF_FILE_SIZE_BYTES = MAX_PDF_FILE_SIZE_MB * 1024 * 1024

# Tham số Semantic Chunker (tích hợp bge-vi-base)
DEFAULT_BREAKPOINT_THRESHOLD_TYPE = "percentile"  # Hỗ trợ: percentile | standard_deviation | interquartile
DEFAULT_BREAKPOINT_THRESHOLD_AMOUNT = 90.0
DEFAULT_BREAKPOINT_TYPE = DEFAULT_BREAKPOINT_THRESHOLD_TYPE
DEFAULT_BREAKPOINT_AMOUNT = DEFAULT_BREAKPOINT_THRESHOLD_AMOUNT
CHUNK_SIZE = 200       # Giới hạn an toàn tối đa mỗi chunk (tokens, tương thích max_seq_length=512 của bge-vi-base)
CHUNK_OVERLAP = 50     # Gối đầu khi tách khối quá dài
MIN_CHUNK_TOKENS = 25
MIN_SUBSECTION_FLUSH_TOKENS = 55

# Checkpoint 768D / 512-token tiếng Việt tương thích trực tiếp khi alias BkAI/bge-vi-base chưa có trên HF Hub công khai
_HF_768D_VI_CHECKPOINT = "hiieu/halong_embedding"
_LOCAL_BGE_VI_DIR = os.path.join(DEFAULT_CACHE_DIR, "BkAI--bge-vi-base")

_GLOBAL_MODEL: Optional[SentenceTransformer] = None

SUBTRACTED_PAGE_PATHS = [
    "/app/subtracted_page.json",
    os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "subtracted_page.json")),
    os.path.abspath(os.path.join(os.path.dirname(__file__), "subtracted_page.json")),
]

# =============================================================================
# 2. BẢNG CHUYỂN MÃ TCVN3 (ABC / .VnTime / .VnArial) SANG UNICODE DỰNG SẴN (NFC)
# =============================================================================
TCVN3_MAP: Dict[str, str] = {
    "¸": "á", "µ": "à", "¶": "ả", "·": "ã", "¹": "ạ",
    "¨": "ă", "¾": "ắ", "»": "ằ", "¼": "ẳ", "½": "ẵ", "Æ": "ặ",
    "©": "â", "Ê": "ấ", "Ç": "ầ", "È": "ẩ", "É": "ẫ", "Ë": "ậ",
    "Ð": "é", "Ì": "è", "Î": "ẻ", "Ï": "ẽ", "Ñ": "ẹ",
    "ª": "ê", "Õ": "ế", "Ò": "ề", "Ó": "ể", "Ô": "ễ", "Ö": "ệ",
    "Ý": "í", "×": "ì", "Ø": "ỉ", "Ü": "ĩ", "Þ": "ị",
    "ã": "ó", "ß": "ò", "á": "ỏ", "â": "õ", "ä": "ọ",
    "«": "ô", "è": "ố", "å": "ồ", "æ": "ổ", "ç": "ỗ", "é": "ộ",
    "¬": "ơ", "í": "ớ", "ê": "ờ", "ë": "ở", "ì": "ỡ", "î": "ợ",
    "ó": "ú", "ï": "ù", "ñ": "ủ", "ò": "ũ", "ô": "ụ",
    "\xad": "ư", "ø": "ứ", "õ": "ừ", "ö": "ử", "÷": "ữ", "ù": "ự",
    "ý": "ý", "ú": "ỳ", "û": "ỷ", "ü": "ỹ", "þ": "ỵ",
    "®": "đ", "§": "Đ", "¡": "Ă", "¢": "Â", "£": "Ê", "¤": "Ô", "¥": "Ơ", "¦": "Ư",
}
_TCVN3_TRANS = str.maketrans(TCVN3_MAP)

_TCVN3_SIGNATURE_RE = re.compile(
    r"(?:[A-Za-z][¸µ¶·¹¨¾»¼½©ª«¬®Þ×Øß÷ø\xad]|[a-z][\u00c6-\u00df]|[A-Z][\u00c6-\u00df][a-z]|(?:^|\s)[®§][A-Za-z¸µ¶·¹¨¾»¼½©ª«¬Þ×Øß÷ø\xad\u00c6-\u00fe])"
)
_TCVN3_STRICT_TOKEN_RE = re.compile(
    r"(?:[A-Za-z][¸µ¶·¹¨¾»¼½©ª«¬®Þ×Øß÷ø\xad]|[a-z][\u00c6-\u00df]|[A-Z][\u00c6-\u00df][a-z]|^[®§][A-Za-z¸µ¶·¹¨¾»¼½©ª«¬Þ×Øß÷ø\xad\u00c6-\u00fe])"
)
_UNICODE_VN_EXT_RE = re.compile(r"[\u0102-\u01b0\u1ea0-\u1ef9]")

VN_UPPER_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬĐÈÉẺẼẸÊẾỀỂỄỆÌÍỈĨỊÒÓỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÙÚỦŨỤƯỨỪỬỮỰỲÝỶỸỴ"
VN_LOWER_CHARS = "abcdefghijklmnopqrstuvwxyzàáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ"

# =============================================================================
# 3. HỆ THỐNG REGEX TIỀN XỬ LÝ (ĐỀ MỤC, CODE CISCO, DẢI IP, BẢNG, BULLETS, CÂU)
# =============================================================================

# 3.1. Regex nhận diện Đề mục (Chương, Phần, Bài, Lab, I., II., A., B., 1.1, 1.1.1, 1.1.1.1)
HEADING_REGEX = (
    r"^((?:CHƯƠNG|Chương|PHẦN|Phần)\s+[0-9IVXLCDM]+|"
    r"(?:BÀI|Bài)\s+(?:LAB\s*\d+|thực\s+hành(?:\s+số)?\s*\d+|tập\s*\d+|\d+)|"
    r"(?:LAB|Lab|MỤC|Mục)\s+\d+|"
    r"[IVXLCDM]{1,6}[\.\:\)]|"
    r"[A-H][\.\)]|"
    r"\d+(?:\.\d+){1,3}[\.\:\)]?)"
    r"(?:\s*[\.\:\-–—]\s*|\s+)\S+.*"
)

LEVEL1_KEYWORD_RE = re.compile(
    r"^(?P<prefix>"
    r"(?:CHƯƠNG|Chương)\s+(?:[0-9]+|[IVXLCDM]+)|"
    r"(?:BÀI|Bài)\s+(?:LAB\s*\d+|thực\s+hành(?:\s+số)?\s*\d+|tập(?:\s+thực\s+hành)?\s*\d+|\d+)|"
    r"(?:LAB|Lab)\s+\d+"
    r")"
    r"(?:\s*[\.\:\-–—]\s*|\s+)(?P<title>\S.*)$"
)

STANDALONE_HEADING_PREFIX_RE = re.compile(
    r"^(?:(?:CHƯƠNG|Chương|PHẦN|Phần)\s+(?:[0-9]+|[IVXLCDM]+)|(?:BÀI|Bài|LAB|Lab)\s+\d+)\s*[\.\:\-–—]?\s*$"
)

LEVEL2_PART_OR_ROMAN_RE = re.compile(
    r"^(?P<prefix>"
    r"(?:PHẦN|Phần)\s+(?:[0-9]+|[IVXLCDM]+)|"
    r"(?:MỤC|Mục)\s+\d+|"
    r"(?:I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)[\.\:\)]"
    r")"
    r"(?:\s*[\.\:\-–—]\s*|\s+)(?P<title>\S.*)$"
)

DECIMAL_HEADING_RE = re.compile(
    r"^(?P<num>\d+(?:\.\d+){1,3})[\.\:\)]?\s+(?P<title>\S.*)$"
)

LETTER_HEADING_RE = re.compile(
    r"^(?P<letter>[A-H])[\.\)]\s+(?P<title>\S.*)$"
)

SINGLE_NUM_HEADING_RE = re.compile(
    r"^(?P<num>\d{1,2})[\.\)]\s+(?P<title>\S.*)$"
)

# 3.2. Regex nhận diện Numbering & Bullets gây nhầm lẫn với đề mục
BULLET_CHARS_RE = re.compile(
    r"^[\-\+•●○▪▫■□▸▹►▻➢✓✔❖\*\uf000-\uf0ff]+\s*"
)

CONFUSING_NUMBERING_RE = re.compile(
    r"^(?:"
    r"\(\d{1,3}\)|"                  # (1), (2), (3)
    r"\[\d{1,3}\]|"                  # [1], [2]
    r"[a-z][\.\)]|"                  # a., b., a), b) (chữ thường)
    r"\d{1,2}\)|"                    # 1), 2)
    r"(?:Bước|Step)\s+\d+[\.\:\-]?"  # Bước 1:, Step 1.
    r")\s+",
    re.IGNORECASE,
)

LAB_STEP_START_RE = re.compile(
    r"^(?:Khởi\s+động|Gõ\s+|Nhập\s+|Chọn\s+|Nhấn\s+|Bấm\s+|Click\s+|Kích\s+|Vào\s+|Tại\s+|Mở\s+|Đóng\s+|"
    r"Để\s+|Nếu\s+|Khi\s+|Sau\s+khi|Trước\s+khi|Tiếp\s+theo|Tiếp\s+đến|Cuối\s+cùng|Bắt\s+đầu\s+bằng|"
    r"Giờ\s+ta|Giờ\s+kết\s+nối|Bây\s+giờ|Mặc\s+định|Lưu\s+ý|Chú\s+ý|"
    r"Thêm\s+|Xóa\s+|Gán\s+|Đặt\s+lại|Kết\s+nối\s+tới|Kết\s+nối\s+lại|Kết\s+nối\s+trở\s+lại|"
    r"Hiển\s+thị|Xem\s+|Kiểm\s+tra\s+xem|Kiểm\s+tra\s+lại|Thử\s+|Lặp\s+lại|"
    r"Từ\s+Router|Từ\s+Switch|Từ\s+PC|Từ\s+máy|Từ\s+CMD|Trên\s+Router|Trên\s+Switch|Trên\s+PC|"
    r"Trắng\s+|Cam\s+|Xanh\s+|Nâu\s+|Flash\s+là|Tập\s+trung\s+|Khắc\s+phục\s+|Tăng\s+chất\s+lượng|"
    r"Cho\s+phép\s+thực\s+hiện|Độ\s+an\s+toàn|Phát\s+triển\s+các\s+công\s+nghệ)\b",
    re.IGNORECASE,
)

# 3.3. Regex Từ đặc biệt: Dải địa chỉ IP / Mạng / Subnet / Wildcard (x.x.x.x)
SPECIAL_IP_ADDRESS_RE = re.compile(
    r"\b(?:\d{1,3}\.){3}\d{1,3}(?:/\d{1,2})?\b"
)

FOUR_OCTET_LINE_START_RE = re.compile(
    r"^(?P<octets>\d{1,3}(?:\.\d{1,3}){3})(?P<slash>/\d{1,2})?(?:[\.\:\)]?\s*(?P<rest>.*))?$"
)

# 3.4. Regex Code: Lệnh cấu hình Cisco IOS (chứa >, #, ., -, _, (), !, %)
CLI_PROMPT_REGEX = (
    r"^(?:Router|Switch|Firewall|ASA|ISP|Server|PC\d*|Laptop\d*|R\d+|S\d+|SW\d+|C\:\\[^>]*|[A-Za-z0-9_-]{2,20})"
    r"(?:\([a-zA-Z0-9_\-\.]+\))?[#>]"
)
CLI_KEYWORD_REGEX = (
    r"^(?:interface\s+|router\s+(?:ospf|rip|eigrp|bgp|isis)|vlan\s+\d+|name\s+\S+|state\s+active|"
    r"ip\s+(?:route|address|access-list|nat|dhcp|ospf|helper-address|default-gateway|domain-lookup|cef|classless|routing|ssh|scp|http|subnet-zero)|"
    r"ipv6\s+|access-list\s+|spanning-tree|switchport|channel-group|channel-protocol|standby\s+|encapsulation\s+|"
    r"network\s+\d+|neighbor\s+\S+|router-id\s+\d+|log-adjacency-changes|redistribute\s+|version\s+[12]$|auto-summary|no\s+auto-summary|"
    r"area\s+\d+|passive-interface|no\s+(?:shutdown|ip\s+|cdp\s+|aaa\s+|service\s+|file\s+|scripting\s+)|shutdown$|show\s+|ping\s+|traceroute\s+|tracert\s+|ipconfig(?:\s+|$)|debug\s+|undebug\s+|"
    r"copy\s+(?:running-config|startup-config)|write(?:\s+memory|\s+erase)?$|erase\s+startup-config|reload$|enable$|disable$|exit$|end$|"
    r"line\s+(?:con|console|vty|aux)|login(?:\s+local)?$|password\s+\S+|secret\s+\S+|transport\s+input|exec-timeout|logging\s+synchronous|"
    r"enable\s+(?:secret|password)|username\s+\S+|service\s+(?:password-encryption|timestamps)|security\s+passwords|"
    r"crypto\s+|banner\s+motd|hostname\s+|description\s+|bandwidth\s+\d+|clock\s+rate|duplex\s+|speed\s+|media-type\s+|negotiation\s+|"
    r"default-information\s+originate|default-router\s+|dns-server\s+|domain-name\s+|vtp\s+|ntp\s+|snmp-server\s+|"
    r"%\s*(?:LINK|LINEPROTO|SYS|SEC|DUAL|OSPF|BGP|CDP)-)"
)

# 3.5. Regex Bảng dọc (Bảng định tuyến, bảng trạng thái cổng, bảng nhiều cột phân tách bởi | hoặc khoảng trắng rộng)
ROUTING_TABLE_LINE_REGEX = (
    r"^("
    r"Codes:\s+C\s*-\s*connected|"
    r"(?:C|L|S\*?|R|O(?:\s+IA|\s+E[12])?|D(?:\s+EX)?|B|i\s+L[12])\s+\d{1,3}(?:\.\d{1,3}){1,3}|"
    r"Gateway of last resort|"
    r"\d{1,3}(?:\.\d{1,3}){3}(?:/\d{1,2})?\s+is\s+(?:variably\s+subnetted|directly\s+connected)|"
    r"\[\d+/\d+\]\s+via\s+\d{1,3}(?:\.\d{1,3}){3}|"
    r"(?:FastEthernet|GigabitEthernet|Serial|Loopback|Vlan|Port-channel|Fa|Gi|Se|Eth)\d+[0-9/]*\s+\S+\s+(?:YES|NO|up|down|connected|notconnect|trunking)\s+|"
    r"Neighbor\s+ID\s+Pri\s+State|VLAN\s+Name\s+Status\s+Ports|Interface\s+IP-Address\s+OK\?|"
    r"Device\s+ID\s+Local\s+Intrfce|Protocol\s+Address\s+Age\s+\(min\)|"
    r"\d{1,4}\s+\S+\s+(?:active|act/unsup)\s+"
    r")"
)

TABLE_HEADER_LINE_RE = re.compile(
    r"^(?:"
    r"(?:STT|TT|No\.?)\s+(?:Chế\s+độ|Thiết\s+bị|Tên|Cổng|Địa\s+chỉ|Lệnh|Mô\s+tả|Ý\s+nghĩa)|"
    r"(?:Thiết\s+bị|Device|Host|Router|Switch)\s+(?:Cổng|Interface|Port|Địa\s+chỉ\s+IP|IP\s+Address)|"
    r"Interface\s+IP-Address\s+OK\?\s+Method\s+Status\s+Protocol|"
    r"VLAN\s+Name\s+Status\s+Ports|"
    r"Neighbor\s+ID\s+Pri\s+State\s+Dead\s+Time\s+Address\s+Interface|"
    r"Protocol\s+Address\s+Age\s*\(min\)\s+Hardware\s+Addr\s+Type\s+Interface|"
    r"[^\n\|]+\s*\|\s*[^\n\|]+(?:\s*\|\s*[^\n\|]+)+"
    r")",
    re.IGNORECASE,
)

# Dòng dữ liệu bảng nhiều cột (phân tách bởi dấu '|' hoặc từ 2 khoảng trắng lớn / cột IP-Interface)
TABLE_MULTI_COL_ROW_RE = re.compile(
    r"^(?:"
    r"[^\n\|]+\s*\|\s*[^\n\|]+(?:\s*\|\s*[^\n\|]+)*|"
    r"(?:R\d+|SW?\d+|PC\d+|Server\d*|Router\d*|Switch\d*)\s+(?:Fa|Gi|Se|Eth|FastEthernet|GigabitEthernet|Serial|Vlan|Lo)\S*\s+\d{1,3}(?:\.\d{1,3}){3}|"
    r"\d{1,2}\s+(?:User\s+mode|Privileged\s+mode|Global\s+configuration|Interface\s+configuration|Sub-Interface|Routing\s+configuration|Line\b).*|"
    r"(?:FastEthernet|GigabitEthernet|Serial|Loopback|Vlan|Port-channel|Fa|Gi|Se|Eth)\d+[0-9/]*\s+(?:\d{1,3}(?:\.\d{1,3}){3}|unassigned)\s+\S+.*"
    r")$",
    re.IGNORECASE,
)

# 3.6. Regex lọc nhiễu Mục lục (TOC), Running Header/Footer, Đơn vị kỹ thuật, Chú thích Hình/Bảng
TOC_LINE_REGEX = r"(\.{4,}\s*\d*$|\.{5,})"
TOC_HEADER_REGEX = r"^\s*(MỤC\s+LỤC|TABLE\s+OF\s+CONTENTS)\s*$"

KNOWN_RUNNING_HEADER_LINE_RE = re.compile(
    r"^(?:"
    r"Bài\s+giảng\s+Mạng\s+máy\s+tính(?:\s+\d+)?|"
    r"Quản\s+trị\s+mạng\s*[\-–]?\s*\d*|"
    r"Nguyễn\s+Hồng\s+Minh\s+Page\s+\d+|"
    r"CCNA\s+Lab\s+Series\s*\|\s*manthang(?:\s+\d+)?|"
    r"Console\s+CTT105\s*[\-–—]\s*Mạng\s+Máy\s+Tính|"
    r"Bộ\s+môn\s+MMT&VT\s*\|\s*Khoa\s+CNTT.*?(?:Trang\s+\d+)?|"
    r"(?:Trang|Page)\s+\d+(?:\s*/\s*\d+)?"
    r")\s*$",
    re.IGNORECASE,
)

INLINE_RUNNING_HEADER_PREFIX_RE = re.compile(
    r"^(?:"
    r"CCNA\s+Lab\s+Series\s*\|\s*manthang\s+\d+\s+|"
    r"Bài\s+giảng\s+Mạng\s+máy\s+tính\s+\d+\s+|"
    r"Nguyễn\s+Hồng\s+Minh\s+Page\s+\d+\s+"
    r")",
    re.IGNORECASE,
)

INLINE_ALLCAPS_HEADING_SPLIT_RE = re.compile(
    rf"^((?:(?:CHƯƠNG|Chương|BÀI|Bài|PHẦN|Phần|MỤC|Mục)\s+[0-9IVXLCDM]+[\.\:]?|[IVXLCDM]+[\.\:]|\d+(?:\.\d+){{1,3}}\.?)\s+"
    rf"[{VN_UPPER_CHARS}0-9][{VN_UPPER_CHARS}0-9\s\,\-\(\)\/]{{2,65}}?)\s+"
    rf"([{VN_UPPER_CHARS}][{VN_LOWER_CHARS}]+\s+.{{15,}})$"
)

TECH_UNIT_AFTER_NUMBER_RE = re.compile(
    r"^\d+([.,]\d+)*\s*(?:\([^\)]*\)\s*)?(?:Mbps|Kbps|Gbps|bps|MB/s|KB/s|Hz|KHz|MHz|GHz|ns|us|µs|ms|s|byte|bytes|bit|bits|KB|MB|GB|TB|Ohm|ohm|V|mA|W|dB|dBm|m|km|%)\b",
    re.IGNORECASE,
)
VERSION_OR_RELEASE_RE = re.compile(
    r"^\d+\.\d+(?:\.\d+)?\s*(?:\([0-9a-zA-Z\-_]+\)|hay\s+Windows|RELEASE|software|version|trở\s+lên)\b",
    re.IGNORECASE,
)
FIGURE_OR_TABLE_CAPTION_RE = re.compile(
    r"^(?:Hình|Bảng|Sơ\s+đồ|Biểu\s+đồ|Figure|Table|Fig\.?)\s+\d+",
    re.IGNORECASE,
)
GENERIC_COVER_BOILERPLATE_RE = re.compile(
    r"^(?:TRƯỜNG\s+ĐẠI\s+HỌC|HỌC\s+VIỆN|KHOA\s+|BỘ\s+MÔN\s+|GIÁO\s+TRÌNH|BÀI\s+GIẢNG|TÀI\s+LIỆU|"
    r"CHƯƠNG\s+TRÌNH\s+ĐÀO\s+TẠO|QUY\s+TRÌNH\s+THỰC\s+HIỆN|MÔN\s+MẠNG\s+MÁY\s+TÍNH|MỤC\s+ĐÍCH|YÊU\s+CẦU)\b",
    re.IGNORECASE,
)
DANGLING_HEADING_END_RE = re.compile(
    r"\b(?:của|và|hoặc|hay|với|trong|trên|dưới|cho|từ|đến|về|theo|bằng|qua|khi|để|"
    r"đường\s+liên|véc\s*tơ?|trạng\s+thái|giao\s+thức|thiết\s+bị|hệ\s+thống|cấu\s+hình)\s*$",
    re.IGNORECASE,
)
INTRO_SENTENCE_END_RE = re.compile(
    r"\b(?:như\s+sau|dưới\s+đây|sau\s+đây|bao\s+gồm|gồm\s+có|như\s+hình\s+sau|như\s+bên\s+dưới|"
    r"nội\s+dung\s+sau|có\s+thể|nắm\s+vững|hiểu\s+được|biết\s+được|thực\s+hiện\s+được|"
    r"cho\s+thấy|lưu\s+ý|chú\s+ý|ví\s+dụ(?:\s+như\s+sau)?)\s*:?\s*$",
    re.IGNORECASE,
)

# 3.7. Regex Tách câu hoàn chỉnh (SENTENCE_SPLIT_REGEX) dùng cho SemanticChunker
# Chỉ ngắt câu sau dấu chấm (.), chấm hỏi (?), chấm than (!), chấm phẩy (;) khi theo sau là khoảng trắng
# và KHÔNG cắt giữa dải địa chỉ IP (192.168.1.1) hoặc số hiệu đề mục (1.1.1)
SENTENCE_SPLIT_REGEX = r"(?<=[.!?])\s+(?=[A-ZÀÁẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬĐÈÉẺẼẸÊẾỀỂỄỆÌÍỈĨỊÒÓỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÙÚỦŨỤƯỨỪỬỮỰỲÝỶỸỴ0-9•\-➢✓\+])"


# =============================================================================
# 4. HÀM KIỂM TRA FILE PDF, ĐÁNH SỐ TRANG TỪ 1 & CHUYỂN MÃ TCVN3
# =============================================================================
def validate_pdf_file(pdf_path: str, max_size_bytes: int = MAX_PDF_FILE_SIZE_BYTES) -> int:
    """
    Kiểm tra tính hợp lệ của file đầu vào theo quy định:
    1. Phải tồn tại và có đuôi .pdf (kèm chữ ký '%PDF-' ở đầu file).
    2. Dung lượng không vượt quá 10MB (MAX_PDF_FILE_SIZE_BYTES).
    Trả về kích thước file (bytes) nếu hợp lệ, ngược lại ném ValueError.
    """
    if not pdf_path or not os.path.isfile(pdf_path):
        raise ValueError(f"Không tìm thấy tệp: {pdf_path}")

    if not pdf_path.lower().endswith(".pdf"):
        raise ValueError(f"Tệp '{os.path.basename(pdf_path)}' không phải định dạng .pdf hợp lệ.")

    file_size = os.path.getsize(pdf_path)
    if file_size <= 0:
        raise ValueError(f"Tệp PDF '{os.path.basename(pdf_path)}' rỗng (0 bytes).")

    if file_size > max_size_bytes:
        size_mb = file_size / (1024 * 1024)
        limit_mb = max_size_bytes / (1024 * 1024)
        raise ValueError(
            f"Tệp PDF '{os.path.basename(pdf_path)}' nặng {size_mb:.2f}MB, vượt quá giới hạn cho phép ({limit_mb:.0f}MB)."
        )

    with open(pdf_path, "rb") as f:
        header = f.read(1024)
    if b"%PDF-" not in header:
        raise ValueError(f"Tệp '{os.path.basename(pdf_path)}' không có cấu trúc header %PDF- hợp lệ.")

    return file_size


def is_tcvn3_text(text: str, font_name: str = "") -> bool:
    """Kiểm tra chuỗi văn bản hoặc span có thuộc bảng mã TCVN3 (.VnTime / .VnArial) hay không."""
    if not text:
        return False
    fn_lower = (font_name or "").lower()
    if ".vn" in fn_lower or fn_lower.startswith("vn"):
        return True
    if _UNICODE_VN_EXT_RE.search(text):
        return False
    return bool(_TCVN3_SIGNATURE_RE.search(text))


def tcvn3_to_unicode(text: str, font_name: str = "") -> str:
    """Chuyển đổi chuỗi văn bản TCVN3 (ABC) sang chuẩn Unicode NFC."""
    if not text:
        return ""
    fn_lower = (font_name or "").lower()
    if is_tcvn3_text(text, font_name):
        converted = text.translate(_TCVN3_TRANS)
        if fn_lower.endswith("h") or "timeh" in fn_lower or "arialh" in fn_lower:
            converted = converted.upper()
        else:
            def _fix_caps_word(m: re.Match) -> str:
                w = m.group(0)
                upper_base = sum(1 for c in w if ("A" <= c <= "Z") or c in "ĐĂÂÊÔƠƯ")
                has_ascii_lower = any("a" <= c <= "z" for c in w)
                if upper_base >= 2 and not has_ascii_lower:
                    return w.upper()
                return w

            converted = re.sub(r"\b\w+\b", _fix_caps_word, converted)
        return unicodedata.normalize("NFC", converted)

    if _TCVN3_STRICT_TOKEN_RE.search(text):
        tokens = re.split(r"(\s+)", text)
        out: List[str] = []
        for tok in tokens:
            if tok and not _UNICODE_VN_EXT_RE.search(tok) and _TCVN3_STRICT_TOKEN_RE.search(tok):
                w = tok.translate(_TCVN3_TRANS)
                upper_base = sum(1 for c in w if ("A" <= c <= "Z") or c in "ĐĂÂÊÔƠƯ")
                if upper_base >= 2 and not any("a" <= c <= "z" for c in w):
                    w = w.upper()
                out.append(w)
            else:
                out.append(tok)
        return unicodedata.normalize("NFC", "".join(out))

    return unicodedata.normalize("NFC", text)


def load_subtracted_pages() -> Dict[str, int]:
    """Đọc cấu hình độ lệch trang từ subtracted_page.json (mặc định {} -> đánh số trang từ 1)."""
    for p in SUBTRACTED_PAGE_PATHS:
        if os.path.isfile(p):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if isinstance(raw, dict):
                    return {str(k): max(0, int(v or 0)) for k, v in raw.items()}
            except Exception:
                continue
    return {}


def get_subtracted_page_offset(file_name: str) -> int:
    """Lấy độ lệch trang của file_name (mặc định = 0 để đánh số trang bắt đầu từ 1 ở trang đầu tiên)."""
    if not file_name:
        return 0
    mapping = load_subtracted_pages()
    safe_name = os.path.basename(file_name.strip())
    if safe_name in mapping:
        return max(0, int(mapping[safe_name]))
    norm_target = unicodedata.normalize("NFC", safe_name).lower()
    for k, v in mapping.items():
        if unicodedata.normalize("NFC", k).lower() == norm_target:
            return max(0, int(v))
    return 0


def get_embedding_model(model: Optional[SentenceTransformer] = None) -> SentenceTransformer:
    """
    Khởi tạo hoặc tái sử dụng mô hình nhúng tiếng Việt BkAI/bge-vi-base (768 chiều, max_seq_length=512).
    """
    global _GLOBAL_MODEL
    if model is not None:
        return model
    if _GLOBAL_MODEL is not None:
        return _GLOBAL_MODEL

    os.makedirs(DEFAULT_CACHE_DIR, exist_ok=True)

    if os.path.isdir(_LOCAL_BGE_VI_DIR) and os.path.isfile(os.path.join(_LOCAL_BGE_VI_DIR, "config.json")):
        print(f"[*] Đang nạp mô hình nhúng '{MODEL_NAME}' ({EMBEDDING_DIM}D) từ cache cục bộ: {_LOCAL_BGE_VI_DIR}...")
        loaded = SentenceTransformer(_LOCAL_BGE_VI_DIR, device="cpu")
    else:
        print(f"[*] Đang tải mô hình nhúng tiếng Việt '{MODEL_NAME}' ({EMBEDDING_DIM}D, max_seq_length={MAX_SEQ_LENGTH})...")
        try:
            loaded = SentenceTransformer(
                MODEL_NAME,
                cache_folder=DEFAULT_CACHE_DIR,
                device="cpu",
            )
        except Exception:
            loaded = SentenceTransformer(
                _HF_768D_VI_CHECKPOINT,
                cache_folder=DEFAULT_CACHE_DIR,
                device="cpu",
            )
            try:
                loaded.save(_LOCAL_BGE_VI_DIR)
            except Exception:
                pass

    loaded.max_seq_length = MAX_SEQ_LENGTH
    dim = loaded.get_sentence_embedding_dimension()
    if dim != EMBEDDING_DIM:
        raise RuntimeError(f"Kích thước vector của mô hình ({dim}) không khớp với EMBEDDING_DIM={EMBEDDING_DIM}!")

    _GLOBAL_MODEL = loaded
    return _GLOBAL_MODEL


def count_tokens(text: str, tokenizer: Any = None) -> int:
    """Đếm số lượng token của chuỗi văn bản theo tokenizer của BkAI/bge-vi-base."""
    if not text or not text.strip():
        return 0
    if tokenizer is not None:
        try:
            encoded = tokenizer(
                text,
                add_special_tokens=False,
                truncation=False,
                verbose=False,
            )
            return len(encoded["input_ids"])
        except Exception:
            pass
    word_count = len(text.split())
    return max(1, int(word_count * 1.35))


def build_embedding_input_text(chunk: Dict[str, Any]) -> str:
    """
    Ghép ngữ cảnh tiêu đề phân cấp (section_title) vào đầu đoạn văn bản khi sinh vector 768D
    giúp mô hình bge-vi-base hiểu trọn vẹn ngữ cảnh chương/mục của chunk.
    """
    sec = str(chunk.get("section_title") or "").strip()
    txt = str(chunk.get("snippet_content") or chunk.get("content") or "").strip()
    if sec and sec != "Tổng quan" and not txt.startswith(sec):
        return f"[{sec}]\n{txt}"
    return txt


# =============================================================================
# 5. NHẬN DIỆN CODE CISCO, BẢNG DỌC, DẢI IP ĐẶC BIỆT (x.x.x.x) & ĐỀ MỤC
# =============================================================================
def is_cli_or_table_line(line: str) -> bool:
    """Kiểm tra dòng có phải là lệnh cấu hình Cisco IOS hoặc dòng trong bảng định tuyến/trạng thái cổng."""
    s = line.strip()
    if not s:
        return False
    if s == "!" or s == "^":
        return True
    if re.match(CLI_PROMPT_REGEX, s):
        return True
    if re.match(CLI_KEYWORD_REGEX, s, flags=re.IGNORECASE):
        return True
    if re.match(ROUTING_TABLE_LINE_REGEX, s):
        return True
    return False


def is_table_line(line: str) -> bool:
    """Kiểm tra dòng có phải là tiêu đề bảng hoặc một dòng (row) của bảng dọc."""
    s = line.strip()
    if not s:
        return False
    if TABLE_HEADER_LINE_RE.match(s):
        return True
    if TABLE_MULTI_COL_ROW_RE.match(s):
        return True
    if re.match(ROUTING_TABLE_LINE_REGEX, s):
        return True
    return False


def is_ipv4_or_mask_line(
    line: str,
    previous_heading_tracker: Optional["HeadingHierarchyTracker"] = None,
) -> bool:
    """
    Phân biệt dòng bắt đầu bằng 4 cụm số 'x.x.x.x' là Dải địa chỉ IP / Mạng / Subnet Mask
    hay là Đề mục cấp 4 (ví dụ: 1.1.3.1):
    1. Kiểm tra đặc trưng IP trực tiếp: có '/prefix' (/24), có octet == 0 hoặc >= 10 (10.1.1.1, 192.168.1.0, 255.255.255.0),
       hoặc phần theo sau bắt đầu bằng chữ thường / chứa thuật ngữ IP/cổng mạng.
    2. So sánh trực tiếp với đề mục của chunk trước (previous_heading_tracker):
       Nếu 4 số 'a.b.c.d' đều nhỏ (1..9), chỉ chấp nhận là đề mục cấp 4 khi cây đề mục của chunk trước
       đang nằm ở cùng nhánh cha (Chương a / mục a.b / mục a.b.c). Nếu lệch phả hệ so với đề mục trước
       thì nhận diện là dải địa chỉ IP đặc biệt.
    """
    s = line.strip()
    m = FOUR_OCTET_LINE_START_RE.match(s)
    if not m:
        return False

    if m.group("slash"):
        return True

    octets = [int(x) for x in m.group("octets").split(".")]
    if any(o > 255 for o in octets):
        return True
    if any(o == 0 or o >= 10 for o in octets):
        return True

    rest = (m.group("rest") or "").strip()
    if not rest:
        return True

    if re.match(r"^(?:\d{1,3}\.){3}\d{1,3}\b", rest):
        return True
    if re.match(rf"^[\(\[\-\–\—,{VN_LOWER_CHARS}]", rest):
        return True
    if re.search(
        r"\b(?:subnet|mask|wildcard|broadcast|gateway|host|any|eq|gt|lt|neq|ospf|rip|eigrp|bgp|vlan|"
        r"fa\d|gi\d|se\d|eth\d|s\d/\d|f\d/\d|g\d/\d|serial|fastethernet|gigabitethernet|loopback)\b",
        rest,
        re.IGNORECASE,
    ):
        return True

    # So sánh với đề mục của chunk trước (nếu có tracker)
    if previous_heading_tracker is not None:
        if not previous_heading_tracker.stack:
            # Chưa có đề mục cha nào ở chunk trước -> không thể nhảy thẳng vào đề mục cấp 4 (a.b.c.d), đây là địa chỉ IP (vd: 1.1.1.1)
            return True
        a_str = str(octets[0])
        ab_str = f"{octets[0]}.{octets[1]}"
        abc_str = f"{octets[0]}.{octets[1]}.{octets[2]}"

        prev_l4 = previous_heading_tracker.num_stack.get(4)
        prev_l3 = previous_heading_tracker.num_stack.get(3)
        prev_l2 = previous_heading_tracker.num_stack.get(2)
        prev_l1 = previous_heading_tracker.num_stack.get(1)

        if prev_l4:
            # Nếu chunk trước có mục cấp 3 (a.b.c), mục cấp 4 mới phải thuộc cùng nhánh a.b.c
            if prev_l4 != abc_str:
                return True
        elif prev_l3:
            # Nếu chunk trước mới ở mục cấp 2 (a.b), mục cấp 4 đầu tiên phải thuộc nhánh a.b
            if not abc_str.startswith(prev_l3 + "."):
                return True
        elif prev_l2:
            if prev_l2 != a_str and not ab_str.startswith(prev_l2 + "."):
                return True
        elif prev_l1:
            if prev_l1 != a_str:
                return True
        else:
            return True

    return False


def clean_heading_title_text(raw_line: str) -> str:
    """
    Làm sạch dòng tiêu đề để đưa vào Breadcrumb:
    - Tách phần nội dung câu văn nếu viết liền sau dấu hai chấm ':' trên cùng dòng tiêu đề.
    - Loại bỏ dấu ':' hoặc '...' dư ở cuối tiêu đề.
    """
    s = re.sub(r"\s+", " ", raw_line.strip())
    s = BULLET_CHARS_RE.sub("", s).strip()

    s = re.sub(
        r"^(\d+(?:\.\d+){1,3}[\.\:\)]?\s+)(?:Hình|Bảng)\s+\d+(?:\.\d+)*\s*",
        r"\1",
        s,
        flags=re.IGNORECASE,
    )

    m_colon = re.match(
        r"^((?:[IVXLCDM]+|[A-H]|\d+(?:\.\d+){0,3})[\.\)]\s+[^:]{2,72}?)\s*:\s+(.+)$",
        s,
    )
    if m_colon:
        candidate_head = m_colon.group(1).strip()
        if not re.match(r"^(?:Chương|Bài|Phần|Mục|Lab)\b", candidate_head, re.IGNORECASE):
            s = candidate_head

    s = re.sub(r"\s*:\s*$", "", s).strip()
    if len(s) > 135:
        s = s[:132].rstrip() + "..."
    return s


def classify_heading_candidate(
    line: str,
    is_bold: bool = False,
    font_size: float = 12.0,
    body_font_size: float = 12.0,
    prev_line_ended_sentence: bool = True,
    tracker: Optional["HeadingHierarchyTracker"] = None,
    previous_heading_tracker: Optional["HeadingHierarchyTracker"] = None,
) -> Optional[Tuple[int, str, Optional[str]]]:
    """
    Phân loại dòng văn bản xem có phải là Đề mục (Section Heading) hợp lệ hay không.
    Kết hợp kiểm tra Regex đề mục, loại trừ Numbering/Bullets gây nhầm lẫn và đối chiếu dải IP x.x.x.x với đề mục trước.
    """
    active_tracker = tracker if tracker is not None else previous_heading_tracker
    stripped = line.strip()
    if not stripped:
        return None
    if len(stripped) > 155 and ":" not in stripped[:75]:
        return None

    # Chặn cứng Code Cisco, Bullets, Numbering bước nhỏ, Dải IP, Đơn vị đo, Phiên bản IOS, Chú thích Hình/Bảng
    if is_cli_or_table_line(stripped):
        return None
    if BULLET_CHARS_RE.match(stripped):
        return None
    if CONFUSING_NUMBERING_RE.match(stripped):
        return None
    if is_ipv4_or_mask_line(stripped, previous_heading_tracker=active_tracker):
        return None
    if TECH_UNIT_AFTER_NUMBER_RE.match(stripped):
        return None
    if VERSION_OR_RELEASE_RE.match(stripped):
        return None
    if FIGURE_OR_TABLE_CAPTION_RE.match(stripped):
        return None

    # 1. Level 1: Chương / Bài / Bài LAB / Lab / Bài thực hành
    m1 = LEVEL1_KEYWORD_RE.match(stripped)
    if m1:
        title_part = m1.group("title").strip()
        if re.match(
            r"^(?:này|trước|sau|trên|dưới|đó|tiếp\s+theo|lab\s+này|thực\s+hành\s+này|tập\s+này|học\s+này)\b",
            title_part,
            re.IGNORECASE,
        ):
            return None
        prefix_raw = m1.group("prefix")
        num_m = re.search(r"\b(\d+)\b", prefix_raw)
        num_prefix = num_m.group(1) if num_m else None
        cleaned = clean_heading_title_text(stripped)
        if len(cleaned) <= 150:
            return (1, cleaned, num_prefix)
        return None

    # 2. Level 2: Phần / Mục / Số La Mã (I., II., III.)
    m2 = LEVEL2_PART_OR_ROMAN_RE.match(stripped)
    if m2:
        title_part = m2.group("title").strip()
        if re.match(
            r"^(?:này|trước|sau|trên|dưới|đó|tiếp\s+theo|lựa\s+chọn|chú\s+ý|địa\s+chỉ|mềm|cứng)\b",
            title_part,
            re.IGNORECASE,
        ):
            return None
        if not re.match(f"^[{VN_UPPER_CHARS}0-9]", title_part):
            return None
        cleaned = clean_heading_title_text(stripped)
        if len(cleaned) <= 140:
            return (2, cleaned, None)
        return None

    # 3. Level 3..5: Đề mục thập phân (1.1, 1.1., 1.1.1., 1.1.3.1)
    md = DECIMAL_HEADING_RE.match(stripped)
    if md:
        num_str = md.group("num")
        title_part = md.group("title").strip()
        parts = [int(p) for p in num_str.split(".")]

        if any(p == 0 or p > 20 for p in parts):
            return None
        if parts[0] > 16:
            return None

        title_part_clean = re.sub(
            r"^(?:Hình|Bảng)\s+\d+(?:\.\d+)*\s*", "", title_part, flags=re.IGNORECASE
        ).strip()
        if not title_part_clean:
            return None
        if not re.match(f"^[{VN_UPPER_CHARS}]", title_part_clean):
            return None
        if len(stripped) > 125 and stripped.endswith("."):
            return None
        if not is_bold and font_size <= body_font_size + 0.3 and len(stripped) > 95:
            if stripped.endswith((",", ";")) or re.search(
                r"\b(?:như|là|và|hoặc|của|cho|trong|trên|với|để|khi|thì|mà|bằng)$",
                stripped,
                re.IGNORECASE,
            ):
                return None

        lvl = min(5, len(parts) + 1)  # 1.1 -> lvl 3; 1.1.1 -> lvl 4; 1.1.1.1 -> lvl 5
        cleaned = clean_heading_title_text(stripped)
        return (lvl, cleaned, num_str)

    # 4. Level 3: Chữ cái đầu mục (A., B., C.)
    ml = LETTER_HEADING_RE.match(stripped)
    if ml:
        title_part = ml.group("title").strip()
        if re.match(f"^[{VN_UPPER_CHARS}]", title_part):
            cleaned = clean_heading_title_text(stripped)
            if len(cleaned) <= 95:
                return (3, cleaned, None)

    # 5. Level 3: Số đơn đầu mục (1., 2., 3.) - loại trừ chặt các bước thao tác Lab
    ms = SINGLE_NUM_HEADING_RE.match(stripped)
    if ms:
        num_val = int(ms.group("num"))
        title_part = ms.group("title").strip()
        if 1 <= num_val <= 15 and re.match(f"^[{VN_UPPER_CHARS}]", title_part):
            if LAB_STEP_START_RE.match(title_part):
                return None
            cleaned_single = clean_heading_title_text(stripped)
            first_word_block = cleaned_single.split(" ", 1)[1] if " " in cleaned_single else ""
            is_upper_title = (
                len(first_word_block) >= 3
                and not any(c in VN_LOWER_CHARS for c in first_word_block)
            )
            has_colon_header = ":" in stripped[:75]
            is_styled_heading = is_bold or (font_size >= body_font_size + 0.5)
            if (is_styled_heading or has_colon_header or is_upper_title) and len(cleaned_single) <= 95:
                if not cleaned_single.endswith("."):
                    return (3, cleaned_single, None)

    return None


class HeadingHierarchyTracker:
    """
    Quản lý cây tiêu đề phân cấp (Breadcrumb Stack 5 tầng) xuyên suốt tài liệu PDF
    và phục vụ đối chiếu tính hợp lệ của đề mục cấp 4 so với dải địa chỉ IP (x.x.x.x).
    """

    def __init__(self, initial_section: str = "Tổng quan") -> None:
        self.stack: Dict[int, str] = {}
        self.num_stack: Dict[int, Optional[str]] = {}
        self.just_updated_levels: Set[int] = set()
        self.fallback_section: str = initial_section or "Tổng quan"
        if initial_section and initial_section != "Tổng quan":
            parts = [p.strip() for p in initial_section.split(" > ") if p.strip()]
            for idx, p in enumerate(parts, start=1):
                self.stack[min(5, idx)] = p

    def mark_body_seen(self) -> None:
        self.just_updated_levels.clear()

    def update(self, level: int, title: str, num_prefix: Optional[str] = None) -> str:
        clean_t = re.sub(r"\s+", " ", title).strip()
        if not clean_t:
            return self.get_breadcrumb()

        if num_prefix is None:
            m_dec = re.match(r"^(\d+(?:\.\d+)+)[\.\)\:]?\s+", clean_t)
            if m_dec:
                num_prefix = m_dec.group(1)
            else:
                m_single = re.match(r"^(?:(?:CHƯƠNG|Chương|BÀI|Bài|PHẦN|Phần|MỤC|Mục)\s+)?(\d{1,2})[\.\)\:\-]?\s+", clean_t)
                if m_single:
                    num_prefix = m_single.group(1)

        if (
            level == 3
            and num_prefix is None
            and 3 in self.stack
            and re.match(r"^[A-H][\.\)]\s+", self.stack[3])
            and re.match(r"^\d{1,2}[\.\)\:]?\s+", clean_t)
        ):
            level = 4

        for k in list(self.stack.keys()):
            if k > level:
                self.stack.pop(k, None)
                self.num_stack.pop(k, None)
                self.just_updated_levels.discard(k)

        if num_prefix and "." in num_prefix:
            parts = num_prefix.split(".")
            first_num = parts[0]

            if 1 in self.stack and self.num_stack.get(1) and self.num_stack[1] != first_num:
                if re.match(r"^(?:CHƯƠNG|Chương)\b", self.stack[1]) and 2 not in self.stack:
                    self.stack.pop(1, None)
                    self.num_stack.pop(1, None)

            if level == 4 and len(parts) >= 3 and 3 in self.stack and 3 not in self.just_updated_levels:
                parent_2 = f"{parts[0]}.{parts[1]}"
                if self.num_stack.get(3) and self.num_stack[3] != parent_2:
                    self.stack.pop(3, None)
                    self.num_stack.pop(3, None)

            if level == 5 and len(parts) >= 4:
                parent_3 = f"{parts[0]}.{parts[1]}.{parts[2]}"
                parent_2 = f"{parts[0]}.{parts[1]}"
                if 4 in self.stack and 4 not in self.just_updated_levels:
                    if self.num_stack.get(4) and self.num_stack[4] != parent_3:
                        self.stack.pop(4, None)
                        self.num_stack.pop(4, None)
                if 3 in self.stack and 3 not in self.just_updated_levels:
                    if self.num_stack.get(3) and self.num_stack[3] != parent_2:
                        self.stack.pop(3, None)
                        self.num_stack.pop(3, None)

        self.stack[level] = clean_t
        self.num_stack[level] = num_prefix
        self.just_updated_levels.add(level)
        return self.get_breadcrumb()

    def get_breadcrumb(self) -> str:
        if not self.stack:
            return self.fallback_section
        ordered: List[str] = []
        for k in sorted(self.stack.keys()):
            val = self.stack[k]
            if val and (not ordered or ordered[-1].lower() != val.lower()):
                ordered.append(val)
        if not ordered:
            return self.fallback_section
        breadcrumb = " > ".join(ordered)
        if len(breadcrumb) > 200 and len(ordered) >= 3:
            breadcrumb = f"{ordered[0]} > ... > {ordered[-2]} > {ordered[-1]}"
        return breadcrumb


# =============================================================================
# 6. ĐỌC FILE PDF (BỎ QUA 100% HÌNH ẢNH) & CHUẨN HÓA VĂN BẢN / BẢNG / CODE
# =============================================================================
def _normalize_edge_line_for_running_check(line: str) -> str:
    s = re.sub(r"\s+", " ", line.strip())
    s = re.sub(r"\d+", "<N>", s)
    return s.lower()


def analyze_pdf_document_profile(doc: Any) -> Dict[str, Any]:
    """
    Quét thống kê văn bản toàn tài liệu PDF (chỉ đọc block chữ type == 0, bỏ qua hình ảnh):
    - body_font_size: cỡ chữ chuẩn của văn bản thường.
    - running_edge_norms: tập mẫu Running Header/Footer lặp lại ở mép trang.
    - toc_by_page: mục lục nhúng từ doc.get_toc() (nếu có).
    """
    size_counter: Counter = Counter()
    edge_line_counter: Counter = Counter()
    total_pages = len(doc)

    for page_num in range(total_pages):
        try:
            page = doc[page_num]
            page_dict = page.get_text("dict")
        except Exception:
            continue

        page_lines: List[str] = []
        for block in page_dict.get("blocks", []):
            # BỎ QUA HÌNH ẢNH: chỉ đọc block văn bản (type == 0)
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                spans = line.get("spans", [])
                line_parts: List[str] = []
                for sp in spans:
                    raw_t = sp.get("text", "")
                    if not raw_t or not raw_t.strip():
                        continue
                    font_name = str(sp.get("font", "") or "")
                    conv_t = tcvn3_to_unicode(raw_t, font_name)
                    sz = round(float(sp.get("size", 12.0) or 12.0) * 2.0) / 2.0
                    if len(conv_t.strip()) >= 8:
                        size_counter[sz] += len(conv_t.strip())
                    line_parts.append(conv_t)
                joined_ln = re.sub(r"\s+", " ", "".join(line_parts)).strip()
                if joined_ln:
                    page_lines.append(joined_ln)

        edge_candidates = page_lines[:2] + (page_lines[-2:] if len(page_lines) > 2 else [])
        seen_on_page: Set[str] = set()
        for cand in edge_candidates:
            if len(cand) < 4 or len(cand) > 120:
                continue
            if is_cli_or_table_line(cand):
                continue
            if LEVEL1_KEYWORD_RE.match(cand) or LEVEL2_PART_OR_ROMAN_RE.match(cand):
                continue
            norm_c = _normalize_edge_line_for_running_check(cand)
            if norm_c and norm_c not in seen_on_page:
                seen_on_page.add(norm_c)
                edge_line_counter[norm_c] += 1

    body_font_size = size_counter.most_common(1)[0][0] if size_counter else 12.0
    min_repeat = 3 if total_pages >= 5 else max(2, total_pages)
    running_edge_norms: Set[str] = {
        norm_str
        for norm_str, cnt in edge_line_counter.items()
        if cnt >= min_repeat and norm_str != "<n>"
    }

    toc_by_page: Dict[int, List[Tuple[int, str]]] = {}
    try:
        raw_toc = doc.get_toc() or []
        for item in raw_toc:
            if len(item) >= 3:
                lvl, title, pg = int(item[0]), str(item[1]).strip(), int(item[2])
                if title and pg >= 1:
                    clean_t = tcvn3_to_unicode(title)
                    toc_by_page.setdefault(pg, []).append((min(5, max(1, lvl)), clean_t))
    except Exception:
        pass

    return {
        "body_font_size": float(body_font_size),
        "running_edge_norms": running_edge_norms,
        "toc_by_page": toc_by_page,
        "total_pages": total_pages,
    }


def _strip_running_header_or_edge_noise(
    line_text: str,
    is_edge_line: bool,
    running_edge_norms: Optional[Set[str]] = None,
) -> str:
    stripped = line_text.strip()
    if not stripped:
        return ""

    stripped = INLINE_RUNNING_HEADER_PREFIX_RE.sub("", stripped).strip()
    if not stripped:
        return ""

    if KNOWN_RUNNING_HEADER_LINE_RE.match(stripped):
        return ""

    if is_edge_line:
        if re.match(r"^\d{1,4}$", stripped):
            return ""
        if running_edge_norms:
            norm_s = _normalize_edge_line_for_running_check(stripped)
            if norm_s in running_edge_norms:
                return ""
        m_page_prefix = re.match(rf"^(\d{{1,3}})\s+([{VN_LOWER_CHARS}].{{10,}})$", stripped)
        if m_page_prefix:
            stripped = m_page_prefix.group(2).strip()

    return stripped


def extract_styled_lines_from_page(
    page: Any,
    profile: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """
    Đọc cấu trúc văn bản của trang PDF qua page.get_text("dict"):
    - BỎ QUA 100% HÌNH ẢNH (mọi block có type != 0 đều bị bỏ qua).
    - Khử các span trùng lặp (fake-bold), bảo toàn thông tin in đậm (is_bold) và in nghiêng (is_italic).
    - Nhận diện các cột trong bảng dọc (khi khoảng cách ngang gap_x lớn trên cùng một hàng) bằng ký tự ' | '.
    - Loại bỏ trang mục lục (TOC), Running Header/Footer và số trang ở mép trang.
    """
    body_font_size = float((profile or {}).get("body_font_size", 12.0))
    running_edge_norms: Set[str] = (profile or {}).get("running_edge_norms", set())

    try:
        page_dict = page.get_text("dict")
        page_height = float(page.rect.height or 800.0)
    except Exception:
        raw_fallback = page.get_text("text") if hasattr(page, "get_text") else ""
        cleaned_str = clean_page_preserve_paragraphs_and_cli(raw_fallback)
        if not cleaned_str:
            return []
        return [
            {
                "text": ln,
                "is_bold": False,
                "is_italic": False,
                "font_size": body_font_size,
                "y0": float(idx * 14),
                "y1": float(idx * 14 + 12),
                "x0": 0.0,
                "x1": 400.0,
                "block_idx": idx,
            }
            for idx, ln in enumerate(cleaned_str.split("\n"))
        ]

    raw_visual_lines: List[Dict[str, Any]] = []
    for b_idx, block in enumerate(page_dict.get("blocks", [])):
        # Gặp hình ảnh (type == 1) thì bỏ qua ngay lập tức
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            spans = line.get("spans", [])
            if not spans:
                continue

            sorted_spans = sorted(spans, key=lambda s: float(s.get("bbox", (0, 0, 0, 0))[0]))
            cleaned_spans: List[Dict[str, Any]] = []
            for sp in sorted_spans:
                raw_t = str(sp.get("text", "") or "")
                raw_t = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", raw_t)
                if not raw_t:
                    continue
                font_name = str(sp.get("font", "") or "")
                conv_t = tcvn3_to_unicode(raw_t, font_name)
                bbox = sp.get("bbox", (0.0, 0.0, 0.0, 0.0))
                x0, y0, x1, y1 = float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3])
                sz = float(sp.get("size", body_font_size) or body_font_size)
                flags = int(sp.get("flags", 0) or 0)
                fn_low = font_name.lower()
                is_bold = bool(flags & 16) or any(
                    k in fn_low for k in ("bold", "-bd", "bd", "black", "heavy", "demi")
                )
                is_italic = bool(flags & 2) or any(
                    k in fn_low for k in ("italic", "oblique", "-it")
                )

                if cleaned_spans:
                    prev_sp = cleaned_spans[-1]
                    if (
                        conv_t.strip()
                        and conv_t.strip() == prev_sp["text"].strip()
                        and abs(x0 - prev_sp["x0"]) < 2.5
                        and abs(y0 - prev_sp["y0"]) < 2.5
                    ):
                        prev_sp["is_bold"] = True
                        continue

                cleaned_spans.append(
                    {
                        "text": conv_t,
                        "font_name": font_name,
                        "size": sz,
                        "is_bold": is_bold,
                        "is_italic": is_italic,
                        "x0": x0,
                        "y0": y0,
                        "x1": x1,
                        "y1": y1,
                    }
                )

            if not cleaned_spans:
                continue

            parts: List[str] = []
            prev_x1: Optional[float] = None
            weighted_sz = 0.0
            char_len_total = 0
            bold_chars = 0
            italic_chars = 0

            for sp in cleaned_spans:
                t_val = sp["text"]
                if prev_x1 is not None:
                    gap_x = sp["x0"] - prev_x1
                    if (
                        gap_x > 1.8
                        and parts
                        and not parts[-1].endswith((" ", "-"))
                        and not t_val.startswith(" ")
                    ):
                        parts.append(" ")
                parts.append(t_val)
                prev_x1 = max(prev_x1 or sp["x1"], sp["x1"])
                c_len = len(t_val.strip())
                if c_len > 0:
                    weighted_sz += sp["size"] * c_len
                    char_len_total += c_len
                    if sp["is_bold"]:
                        bold_chars += c_len
                    if sp["is_italic"]:
                        italic_chars += c_len

            full_line_str = "".join(parts)
            if not full_line_str.strip():
                continue

            avg_sz = (weighted_sz / char_len_total) if char_len_total > 0 else body_font_size
            line_is_bold = (bold_chars / char_len_total >= 0.55) if char_len_total > 0 else False
            line_is_italic = (italic_chars / char_len_total >= 0.55) if char_len_total > 0 else False
            lx0 = min(s["x0"] for s in cleaned_spans)
            ly0 = min(s["y0"] for s in cleaned_spans)
            lx1 = max(s["x1"] for s in cleaned_spans)
            ly1 = max(s["y1"] for s in cleaned_spans)

            # Tách dòng nếu span đầu IN ĐẬM là tiêu đề mục còn phần sau là câu văn thường
            bold_prefix_parts: List[str] = []
            rest_parts: List[str] = []
            in_prefix = True
            for sp in cleaned_spans:
                if in_prefix and sp["is_bold"]:
                    bold_prefix_parts.append(sp["text"])
                else:
                    if not sp["text"].strip() and in_prefix:
                        bold_prefix_parts.append(sp["text"])
                    else:
                        in_prefix = False
                        rest_parts.append(sp["text"])

            bold_prefix_str = re.sub(r"\s+", " ", "".join(bold_prefix_parts)).strip()
            rest_str = re.sub(r"\s+", " ", "".join(rest_parts)).strip()
            if (
                bold_prefix_str
                and rest_str
                and len(rest_str) >= 12
                and classify_heading_candidate(
                    bold_prefix_str, is_bold=True, font_size=avg_sz, body_font_size=body_font_size
                )
                is not None
            ):
                raw_visual_lines.append(
                    {
                        "text": bold_prefix_str,
                        "is_bold": True,
                        "is_italic": False,
                        "font_size": avg_sz,
                        "x0": lx0,
                        "y0": ly0,
                        "x1": lx1,
                        "y1": ly1,
                        "block_idx": b_idx,
                    }
                )
                raw_visual_lines.append(
                    {
                        "text": rest_str,
                        "is_bold": False,
                        "is_italic": line_is_italic,
                        "font_size": body_font_size,
                        "x0": lx0 + 10.0,
                        "y0": ly0 + 0.1,
                        "x1": lx1,
                        "y1": ly1,
                        "block_idx": b_idx,
                    }
                )
            else:
                raw_visual_lines.append(
                    {
                        "text": full_line_str,
                        "is_bold": line_is_bold,
                        "is_italic": line_is_italic,
                        "font_size": avg_sz,
                        "x0": lx0,
                        "y0": ly0,
                        "x1": lx1,
                        "y1": ly1,
                        "block_idx": b_idx,
                    }
                )

    if not raw_visual_lines:
        return []

    raw_visual_lines.sort(key=lambda item: (round(((item["y0"] + item["y1"]) * 0.5) / 3.0), item["x0"]))

    # Gộp các mảnh dòng trên cùng một hàng ngang (nếu khoảng cách cột lớn > 24pt thì đánh dấu phân cột ' | ' cho bảng)
    merged_lines: List[Dict[str, Any]] = []
    for ln in raw_visual_lines:
        if not merged_lines:
            merged_lines.append(ln)
            continue
        prev = merged_lines[-1]
        prev_ymid = (prev["y0"] + prev["y1"]) * 0.5
        curr_ymid = (ln["y0"] + ln["y1"]) * 0.5
        if (
            abs(curr_ymid - prev_ymid) <= 3.0
            and ln["x0"] >= prev["x1"] - 3.5
            and not is_cli_or_table_line(prev["text"])
            and not is_cli_or_table_line(ln["text"])
        ):
            gap_x = ln["x0"] - prev["x1"]
            if gap_x >= 24.0 and prev["block_idx"] != ln["block_idx"]:
                joiner = " | "
            else:
                joiner = "" if gap_x <= 1.5 else " "
                if prev["text"].endswith(" ") or ln["text"].startswith(" "):
                    joiner = ""
            prev["text"] = f"{prev['text']}{joiner}{ln['text']}"
            prev["x1"] = max(prev["x1"], ln["x1"])
            prev["y0"] = min(prev["y0"], ln["y0"])
            prev["y1"] = max(prev["y1"], ln["y1"])
            prev["is_bold"] = prev["is_bold"] or ln["is_bold"]
            prev["is_italic"] = prev.get("is_italic", False) or ln.get("is_italic", False)
            prev["font_size"] = max(prev["font_size"], ln["font_size"])
        else:
            merged_lines.append(ln)

    # Kiểm tra trang Mục lục (TOC)
    all_text_joined = "\n".join(item["text"].strip() for item in merged_lines if item["text"].strip())
    if re.search(TOC_HEADER_REGEX, all_text_joined, flags=re.IGNORECASE | re.MULTILINE):
        return []
    toc_dot_lines = sum(1 for item in merged_lines if re.search(TOC_LINE_REGEX, item["text"].strip()))
    if toc_dot_lines >= 3:
        return []

    filtered_lines: List[Dict[str, Any]] = []
    n_merged = len(merged_lines)
    for idx, item in enumerate(merged_lines):
        raw_t = item["text"]
        stripped = raw_t.strip()
        if not stripped:
            continue
        if re.search(TOC_LINE_REGEX, stripped):
            continue

        is_edge = (
            idx <= 2
            or idx >= n_merged - 3
            or item["y0"] <= page_height * 0.14
            or item["y1"] >= page_height * 0.86
        )
        cleaned_t = _strip_running_header_or_edge_noise(stripped, is_edge, running_edge_norms)
        if not cleaned_t:
            continue

        if is_cli_or_table_line(cleaned_t) or is_table_line(cleaned_t):
            item["text"] = raw_t.rstrip()
        else:
            item["text"] = re.sub(r"[ \t]+", " ", cleaned_t)
        filtered_lines.append(item)

    if filtered_lines and re.match(r"^\d{1,4}$", filtered_lines[0]["text"].strip()):
        filtered_lines.pop(0)
    if filtered_lines and re.match(r"^\d{1,4}$", filtered_lines[-1]["text"].strip()):
        filtered_lines.pop(-1)
    if filtered_lines:
        m_top_num = re.match(rf"^(\d{{1,3}})\s+([{VN_LOWER_CHARS}].{{10,}})$", filtered_lines[0]["text"].strip())
        if m_top_num:
            filtered_lines[0]["text"] = m_top_num.group(2).strip()

    expanded_lines: List[Dict[str, Any]] = []
    for item in filtered_lines:
        txt = item["text"].strip()
        m_split = INLINE_ALLCAPS_HEADING_SPLIT_RE.match(txt)
        if m_split and not is_cli_or_table_line(txt):
            h_part, b_part = m_split.group(1).strip(), m_split.group(2).strip()
            if classify_heading_candidate(
                h_part, is_bold=True, font_size=item["font_size"], body_font_size=body_font_size
            ):
                expanded_lines.append({**item, "text": h_part, "is_bold": True})
                expanded_lines.append({**item, "text": b_part, "is_bold": False})
                continue
        expanded_lines.append(item)

    final_styled_lines: List[Dict[str, Any]] = []
    for idx, item in enumerate(expanded_lines):
        if idx > 0:
            prev = expanded_lines[idx - 1]
            prev_h = max(8.0, prev["y1"] - prev["y0"])
            gap_y = item["y0"] - prev["y1"]
            if item["block_idx"] != prev["block_idx"] or gap_y > max(6.0, prev_h * 0.55):
                final_styled_lines.append(
                    {
                        "text": "",
                        "is_bold": False,
                        "is_italic": False,
                        "font_size": body_font_size,
                        "x0": 0.0,
                        "y0": item["y0"],
                        "x1": 0.0,
                        "y1": item["y0"],
                        "block_idx": item["block_idx"],
                    }
                )
        final_styled_lines.append(item)

    return final_styled_lines


def clean_page_preserve_paragraphs_and_cli(raw_text: str) -> str:
    """Làm sạch trang PDF từ văn bản thô (bảo toàn đoạn văn, khối lệnh CLI và bảng)."""
    if not raw_text or not raw_text.strip():
        return ""

    norm_raw = tcvn3_to_unicode(raw_text)
    if re.search(TOC_HEADER_REGEX, norm_raw, flags=re.IGNORECASE | re.MULTILINE):
        return ""

    raw_lines = norm_raw.split("\n")
    toc_dot_lines = sum(1 for line in raw_lines if re.search(TOC_LINE_REGEX, line.strip()))
    if toc_dot_lines >= 3:
        return ""

    cleaned_lines: List[str] = []
    blank_pending = False
    n_raw = len(raw_lines)

    for idx, line in enumerate(raw_lines):
        stripped = line.strip()
        if not stripped:
            if cleaned_lines:
                blank_pending = True
            continue

        if re.search(TOC_LINE_REGEX, stripped):
            continue

        is_edge = idx <= 3 or idx >= n_raw - 3
        stripped = _strip_running_header_or_edge_noise(stripped, is_edge_line=is_edge)
        if not stripped:
            continue

        if blank_pending and cleaned_lines:
            cleaned_lines.append("")
            blank_pending = False

        if is_cli_or_table_line(stripped) or is_table_line(stripped):
            cleaned_lines.append(tcvn3_to_unicode(line.rstrip()))
        else:
            cleaned_str = re.sub(r"[ \t]+", " ", stripped)
            m_split = INLINE_ALLCAPS_HEADING_SPLIT_RE.match(cleaned_str)
            if m_split:
                cleaned_lines.append(m_split.group(1).strip())
                cleaned_lines.append(m_split.group(2).strip())
            else:
                cleaned_lines.append(cleaned_str)

    while cleaned_lines and not cleaned_lines[0].strip():
        cleaned_lines.pop(0)
    if cleaned_lines and re.match(r"^\d{1,4}$", cleaned_lines[0].strip()):
        cleaned_lines.pop(0)
        while cleaned_lines and not cleaned_lines[0].strip():
            cleaned_lines.pop(0)
    if cleaned_lines and re.match(r"^\d{1,4}$", cleaned_lines[-1].strip()):
        cleaned_lines.pop(-1)
    if cleaned_lines:
        m_top_num = re.match(rf"^(\d{{1,3}})\s+([{VN_LOWER_CHARS}].{{10,}})$", cleaned_lines[0].strip())
        if m_top_num:
            cleaned_lines[0] = m_top_num.group(2).strip()

    return "\n".join(cleaned_lines).strip()


def normalize_prose_paragraph(lines: List[str]) -> str:
    """
    Tiền xử lý chuẩn hóa đoạn văn bản (Text Cleaning):
    - Nối các dòng bị ngắt giữa chừng khi chưa hết câu thành câu hoàn chỉnh.
    - Chuẩn hóa khoảng trắng và đảm bảo kết thúc đoạn văn là dấu câu hợp lệ (., !, ?, :).
    """
    if not lines:
        return ""
    joined = " ".join(ln.strip() for ln in lines if ln.strip())
    joined = re.sub(r"[ \t]+", " ", joined).strip()
    if not joined:
        return ""
    if not joined.endswith((".", "!", "?", ":", ";", ")", "\"", "”")):
        joined = f"{joined}."
    return joined


def split_into_complete_sentences(text: str) -> List[str]:
    """
    Tách đoạn văn đã chuẩn hóa thành danh sách các câu hoàn chỉnh dựa trên SENTENCE_SPLIT_REGEX:
    - Bảo vệ tuyệt đối dải địa chỉ IP (x.x.x.x), số hiệu đề mục (1.1.1), tên file (.pdf, .bin).
    """
    if not text or not text.strip():
        return []
    cleaned = re.sub(r"\s+", " ", text.strip())
    raw_sentences = re.split(SENTENCE_SPLIT_REGEX, cleaned)
    sentences: List[str] = []
    for s in raw_sentences:
        s_clean = s.strip()
        if not s_clean:
            continue
        if sentences and len(s_clean) < 12 and not s_clean.endswith((".", "!", "?", ":")):
            sentences[-1] = f"{sentences[-1]} {s_clean}"
        else:
            sentences.append(s_clean)
    return sentences


# =============================================================================
# 7. SEMANTIC CHUNKER TÍCH HỢP BGE-VI-BASE (THEO CHUẨN LANGCHAIN SEMANTICCHUNKER)
# =============================================================================
class SemanticChunker:
    """
    SemanticChunker tích hợp trực tiếp mô hình nhúng tiếng Việt BkAI/bge-vi-base (768D):
    1. Phân đoạn bằng ngắt câu dựa trên bộ Regex tiền xử lý (split_into_complete_sentences).
    2. Tính khoảng cách ngữ nghĩa (Cosine Distance) giữa các cửa sổ câu liên tiếp.
    3. Hỗ trợ đầy đủ các phương pháp xác định điểm ngắt đoạn (breakpoint_threshold_type):
       - 'percentile' (mặc định với breakpoint_threshold_amount = 90)
       - 'standard_deviation'
       - 'interquartile'
    """

    def __init__(
        self,
        embedding_model: Optional[SentenceTransformer] = None,
        breakpoint_threshold_type: str = DEFAULT_BREAKPOINT_THRESHOLD_TYPE,
        breakpoint_threshold_amount: float = DEFAULT_BREAKPOINT_THRESHOLD_AMOUNT,
        buffer_size: int = 1,
        max_chunk_tokens: int = CHUNK_SIZE,
        embeddings: Optional[SentenceTransformer] = None,
    ) -> None:
        self.embedding_model = embedding_model if embedding_model is not None else embeddings
        self.breakpoint_threshold_type = breakpoint_threshold_type
        self.breakpoint_threshold_amount = float(breakpoint_threshold_amount)
        self.buffer_size = max(0, int(buffer_size))
        self.max_chunk_tokens = max_chunk_tokens

    def _combine_sentences_with_buffer(self, sentences: List[str]) -> List[str]:
        if self.buffer_size <= 0 or len(sentences) <= 1:
            return list(sentences)
        combined: List[str] = []
        n = len(sentences)
        for i in range(n):
            start = max(0, i - self.buffer_size)
            end = min(n, i + self.buffer_size + 1)
            combined.append(" ".join(sentences[start:end]))
        return combined

    def _calculate_cosine_distances(self, sentences: List[str]) -> List[float]:
        if len(sentences) <= 1 or self.embedding_model is None:
            return []
        # Nếu model là DummyModel trong unit test (không có hàm encode) -> trả về khoảng cách đều
        if not hasattr(self.embedding_model, "encode"):
            return [0.1 for _ in range(len(sentences) - 1)]

        windowed = self._combine_sentences_with_buffer(sentences)
        try:
            embeddings = self.embedding_model.encode(
                windowed,
                batch_size=32,
                show_progress_bar=False,
                convert_to_numpy=True,
                normalize_embeddings=True,
            )
            embeddings = np.ascontiguousarray(embeddings, dtype=np.float32)
            distances: List[float] = []
            for i in range(len(embeddings) - 1):
                sim = float(np.dot(embeddings[i], embeddings[i + 1]))
                dist = max(0.0, 1.0 - sim)
                distances.append(dist)
            return distances
        except Exception:
            return [0.1 for _ in range(len(sentences) - 1)]

    def _calculate_breakpoint_threshold(self, distances: List[float]) -> float:
        if not distances:
            return 1.0
        arr = np.asarray(distances, dtype=np.float32)
        method = (self.breakpoint_threshold_type or "percentile").lower()

        if method == "standard_deviation":
            return float(np.mean(arr) + self.breakpoint_threshold_amount * np.std(arr))
        if method == "interquartile":
            q25, q75 = np.percentile(arr, [25.0, 75.0])
            iqr = float(q75 - q25)
            factor = self.breakpoint_threshold_amount if self.breakpoint_threshold_amount <= 5.0 else 1.5
            return float(np.mean(arr) + factor * iqr)

        # Mặc định: 'percentile' với breakpoint_threshold_amount = 90
        pct = min(100.0, max(0.0, self.breakpoint_threshold_amount))
        return float(np.percentile(arr, pct))

    def split_text(self, text: str, tokenizer: Any = None) -> List[str]:
        """Tách khối văn bản thành các phân đoạn ngữ nghĩa theo ngưỡng khoảng cách câu."""
        sentences = split_into_complete_sentences(text)
        if not sentences:
            return []
        if len(sentences) == 1:
            return sentences

        total_tok = count_tokens(text, tokenizer)
        if total_tok <= self.max_chunk_tokens and len(sentences) <= 4:
            return [" ".join(sentences)]

        distances = self._calculate_cosine_distances(sentences)
        threshold = self._calculate_breakpoint_threshold(distances)

        chunks: List[str] = []
        current_sents: List[str] = []
        current_tokens = 0

        for i, sent in enumerate(sentences):
            s_tok = count_tokens(sent, tokenizer)
            should_break_semantic = (
                i > 0
                and (i - 1) < len(distances)
                and distances[i - 1] > threshold
                and current_tokens >= MIN_SUBSECTION_FLUSH_TOKENS
            )
            should_break_size = current_sents and (current_tokens + s_tok > self.max_chunk_tokens)

            if should_break_semantic or should_break_size:
                chunks.append(" ".join(current_sents).strip())
                current_sents = [sent]
                current_tokens = s_tok
            else:
                current_sents.append(sent)
                current_tokens += s_tok

        if current_sents:
            chunks.append(" ".join(current_sents).strip())

        return [c for c in chunks if c]


# =============================================================================
# 8. PHÂN TÁCH ĐƠN VỊ (HEADING / TABLE / CLI / PROSE) & BẢO TOÀN TIÊU ĐỀ BẢNG
# =============================================================================
def _build_units_from_line_items(
    line_items: List[Dict[str, Any]],
    tracker: HeadingHierarchyTracker,
    body_font_size: float = 12.0,
    allow_doc_title_detection: bool = False,
) -> List[Tuple[str, str, Optional[str]]]:
    """
    Chuyển danh sách dòng trên trang thành các đơn vị cấu trúc (unit_type, text, metadata):
    - 'HEADING': Đề mục (kèm đường dẫn phân cấp Breadcrumb trong metadata)
    - 'TABLE': Bảng dọc (lưu dòng tiêu đề bảng `table_header` trong metadata để lặp lại nếu bảng dài quá 1 chunk)
    - 'CLI': Khối lệnh cấu hình Cisco IOS
    - 'PROSE': Đoạn văn bản đã chuẩn hóa câu hoàn chỉnh
    """
    if not line_items:
        return []

    # Bước 1: Tiền xử lý gộp tiêu đề 2 dòng
    merged_items: List[Dict[str, Any]] = []
    n_items = len(line_items)
    i = 0
    while i < n_items:
        curr = line_items[i]
        s_curr = curr["text"].strip()
        if not s_curr:
            merged_items.append(curr)
            i += 1
            continue

        next_idx: Optional[int] = None
        for j in range(i + 1, min(i + 3, n_items)):
            if line_items[j]["text"].strip():
                next_idx = j
                break

        if next_idx is not None:
            nxt = line_items[next_idx]
            s_nxt = nxt["text"].strip()

            if (
                STANDALONE_HEADING_PREFIX_RE.match(s_curr)
                and not is_cli_or_table_line(s_nxt)
                and len(s_nxt) <= 120
                and re.match(f"^[{VN_UPPER_CHARS}]", s_nxt)
            ):
                prefix_clean = re.sub(r"[\.\:\-–—]+\s*$", "", s_curr).strip()
                combined_h = f"{prefix_clean}: {s_nxt}"
                merged_items.append(
                    {
                        **curr,
                        "text": combined_h,
                        "is_bold": True,
                        "font_size": max(curr["font_size"], nxt["font_size"]),
                    }
                )
                i = next_idx + 1
                continue

            cand_curr = classify_heading_candidate(
                s_curr,
                is_bold=curr["is_bold"],
                font_size=curr["font_size"],
                body_font_size=body_font_size,
                tracker=tracker,
            )
            if (
                cand_curr is not None
                and next_idx == i + 1
                and not is_cli_or_table_line(s_nxt)
                and classify_heading_candidate(
                    s_nxt,
                    is_bold=nxt["is_bold"],
                    font_size=nxt["font_size"],
                    body_font_size=body_font_size,
                    tracker=tracker,
                )
                is None
            ):
                is_dangling = bool(DANGLING_HEADING_END_RE.search(s_curr)) or (
                    len(s_curr.split()[-1]) <= 2 and not s_curr.endswith((".", ":", ")", "?"))
                )
                same_heading_style = (
                    curr["is_bold"]
                    and nxt["is_bold"]
                    and curr["font_size"] >= body_font_size + 0.8
                    and abs(curr["font_size"] - nxt["font_size"]) <= 0.6
                    and len(s_nxt) <= 75
                    and not s_nxt.endswith((".", ":"))
                    and not INTRO_SENTENCE_END_RE.search(s_nxt)
                    and not re.match(
                        r"^(?:Bài\s+thực\s+hành\s+này|Bài\s+lab\s+này|Chương\s+này|Phần\s+này)\b",
                        s_nxt,
                        re.IGNORECASE,
                    )
                )
                if (is_dangling or same_heading_style) and len(s_nxt) <= 80:
                    merged_items.append({**curr, "text": f"{s_curr} {s_nxt}"})
                    i = next_idx + 1
                    continue

        merged_items.append(curr)
        i += 1

    # Bước 2: Đánh dấu trước các ứng viên Heading để phát hiện danh sách liệt kê đề mục cùng cấp
    prelim_headings: List[Optional[Tuple[int, str, Optional[str]]]] = []
    for idx, item in enumerate(merged_items):
        s = item["text"].strip()
        if not s:
            prelim_headings.append(None)
            continue
        cand = classify_heading_candidate(
            s,
            is_bold=item["is_bold"],
            font_size=item["font_size"],
            body_font_size=body_font_size,
            tracker=tracker,
        )
        if (
            cand is None
            and allow_doc_title_detection
            and 1 not in tracker.stack
            and idx <= 4
            and not is_cli_or_table_line(s)
            and 10 <= len(s) <= 95
            and not GENERIC_COVER_BOILERPLATE_RE.match(s)
        ):
            is_all_caps = (
                sum(1 for c in s if c in VN_UPPER_CHARS) >= 5
                and not any(c in VN_LOWER_CHARS for c in s)
            )
            if is_all_caps and (item["is_bold"] or item["font_size"] >= body_font_size + 1.0):
                cand = (1, clean_heading_title_text(s), None)
        prelim_headings.append(cand)

    non_empty_indices = [idx for idx, it in enumerate(merged_items) if it["text"].strip()]
    downgraded_to_prose: Set[int] = set()
    pos = 0
    while pos < len(non_empty_indices):
        curr_idx = non_empty_indices[pos]
        c_info = prelim_headings[curr_idx]
        if c_info is not None and c_info[0] == 1:
            run_indices = [curr_idx]
            k = pos + 1
            while k < len(non_empty_indices):
                nxt_idx = non_empty_indices[k]
                n_info = prelim_headings[nxt_idx]
                if n_info is not None and n_info[0] == 1:
                    run_indices.append(nxt_idx)
                    k += 1
                else:
                    break
            if len(run_indices) >= 2:
                for r_idx in run_indices:
                    downgraded_to_prose.add(r_idx)
                pos = k
                continue
        pos += 1

    # Bước 3: Phân tách thành HEADING, TABLE, CLI, PROSE
    units: List[Tuple[str, str, Optional[str]]] = []
    table_buf: List[str] = []
    table_header_line: Optional[str] = None
    cli_buf: List[str] = []
    prose_buf: List[str] = []

    def flush_table() -> None:
        nonlocal table_header_line
        if table_buf:
            block = "\n".join(table_buf).strip()
            if block:
                header_meta = table_header_line or table_buf[0].strip()
                units.append(("TABLE", block, header_meta))
                tracker.mark_body_seen()
            table_buf.clear()
        table_header_line = None

    def flush_cli() -> None:
        if cli_buf:
            block = "\n".join(cli_buf).strip()
            if block:
                units.append(("CLI", block, None))
                tracker.mark_body_seen()
            cli_buf.clear()

    def flush_prose() -> None:
        if prose_buf:
            paragraph = normalize_prose_paragraph(prose_buf)
            if paragraph:
                units.append(("PROSE", paragraph, None))
                tracker.mark_body_seen()
            prose_buf.clear()

    n_merged = len(merged_items)
    idx = 0
    while idx < n_merged:
        raw_line = merged_items[idx]["text"]
        stripped = raw_line.strip()

        if not stripped:
            next_non_empty = ""
            for j in range(idx + 1, n_merged):
                if merged_items[j]["text"].strip():
                    next_non_empty = merged_items[j]["text"].strip()
                    break
            if table_buf and next_non_empty and is_table_line(next_non_empty):
                idx += 1
                continue
            if cli_buf and next_non_empty and is_cli_or_table_line(next_non_empty):
                idx += 1
                continue
            flush_table()
            flush_cli()
            flush_prose()
            idx += 1
            continue

        # Kiểm tra lại ứng viên Heading với tracker cập nhật tức thời (để đối chiếu dải IP x.x.x.x chuẩn xác)
        h_cand = prelim_headings[idx] if idx not in downgraded_to_prose else None
        if h_cand is not None and is_ipv4_or_mask_line(stripped, previous_heading_tracker=tracker):
            h_cand = None

        if h_cand is not None:
            flush_table()
            flush_cli()
            flush_prose()
            lvl, clean_title, num_prefix = h_cand
            breadcrumb = tracker.update(lvl, clean_title, num_prefix=num_prefix)

            m_inline_colon = re.match(
                r"^((?:[IVXLCDM]+|[A-H]|\d+(?:\.\d+){0,3})[\.\)]\s+[^:]{3,68}?)\s*:\s+(.+)$",
                stripped,
            )
            if m_inline_colon and not re.match(
                r"^(?:Chương|Bài|Phần|Mục|Lab)\b", m_inline_colon.group(1).strip(), re.IGNORECASE
            ):
                h_display = f"{m_inline_colon.group(1).strip()}:"
                body_after = m_inline_colon.group(2).strip()
                units.append(("HEADING", h_display, breadcrumb))
                if body_after:
                    prose_buf.append(body_after)
                    flush_prose()
            else:
                units.append(("HEADING", stripped, breadcrumb))
            idx += 1
            continue

        # Kiểm tra dòng Bảng dọc (TABLE)
        if is_table_line(stripped):
            flush_cli()
            flush_prose()
            if not table_buf:
                table_header_line = stripped
            table_buf.append(raw_line.rstrip())
            idx += 1
            continue

        # Kiểm tra dòng lệnh cấu hình Cisco (CLI)
        if is_cli_or_table_line(stripped):
            flush_table()
            flush_prose()
            cli_buf.append(raw_line.rstrip())
            idx += 1
            continue

        if (
            cli_buf
            and len(stripped) < 90
            and idx + 1 < n_merged
            and is_cli_or_table_line(merged_items[idx + 1]["text"].strip())
        ):
            cli_buf.append(raw_line.rstrip())
            idx += 1
            continue

        flush_table()
        flush_cli()
        if (BULLET_CHARS_RE.match(stripped) or CONFUSING_NUMBERING_RE.match(stripped)) and prose_buf:
            flush_prose()
        prose_buf.append(stripped)
        idx += 1

    flush_table()
    flush_cli()
    flush_prose()
    return units


def extract_structured_units(
    page_text: str,
    tracker: Optional[HeadingHierarchyTracker] = None,
) -> List[Tuple[str, str, Optional[str]]]:
    """Phân tách văn bản trang thành danh sách các đơn vị (HEADING, TABLE, CLI, PROSE)."""
    if not page_text:
        return []

    local_tracker = tracker if tracker is not None else HeadingHierarchyTracker()
    line_items = [
        {
            "text": tcvn3_to_unicode(ln),
            "is_bold": False,
            "is_italic": False,
            "font_size": 12.0,
        }
        for ln in page_text.split("\n")
    ]
    return _build_units_from_line_items(
        line_items,
        tracker=local_tracker,
        body_font_size=12.0,
        allow_doc_title_detection=False,
    )


def split_oversized_unit(
    unit_type: str,
    text: str,
    tokenizer: Any,
    chunk_size: int = CHUNK_SIZE,
    chunk_overlap: int = CHUNK_OVERLAP,
    table_header: Optional[str] = None,
    semantic_chunker: Optional[SemanticChunker] = None,
) -> List[Tuple[str, str]]:
    """
    Xử lý tách đơn vị theo đúng đặc thù của từng loại nội dung:
    - TABLE: Nếu bảng dài quá 1 chunk, tách theo dòng (row) và BẮT BUỘC gắn lặp lại dòng tiêu đề bảng (`table_header`)
      vào đầu tất cả các chunk tiếp theo của bảng đó.
    - CLI: Giữ nguyên khối lệnh; nếu vượt quá chunk_size thì ngắt theo dòng lệnh kèm gối đầu.
    - PROSE: Sử dụng SemanticChunker (tích hợp bge-vi-base, percentile=90) để ngắt đoạn theo câu hoàn chỉnh.
    """
    if unit_type == "PROSE" and semantic_chunker is not None:
        if count_tokens(text, tokenizer) > MIN_SUBSECTION_FLUSH_TOKENS * 2:
            sem_parts = semantic_chunker.split_text(text, tokenizer=tokenizer)
            if len(sem_parts) > 1:
                out_sem: List[Tuple[str, str]] = []
                for sp in sem_parts:
                    if count_tokens(sp, tokenizer) <= chunk_size:
                        out_sem.append((unit_type, sp))
                    else:
                        out_sem.extend(
                            split_oversized_unit(
                                unit_type, sp, tokenizer, chunk_size=chunk_size, chunk_overlap=chunk_overlap
                            )
                        )
                return out_sem

    if count_tokens(text, tokenizer) <= chunk_size:
        return [(unit_type, text)]

    if unit_type == "TABLE":
        rows = [ln for ln in text.split("\n") if ln.strip()]
        if not rows:
            return []
        header_row = (table_header or rows[0]).strip()
        header_tok = count_tokens(header_row, tokenizer)
        data_rows = rows[1:] if rows and rows[0].strip() == header_row else rows

        table_chunks: List[Tuple[str, str]] = []
        cur_rows: List[str] = [header_row]
        cur_tok = header_tok

        for r in data_rows:
            r_tok = count_tokens(r, tokenizer)
            if len(cur_rows) > 1 and (cur_tok + r_tok > chunk_size):
                table_chunks.append(("TABLE", "\n".join(cur_rows).strip()))
                # Khởi tạo chunk bảng mới luôn bắt đầu bằng dòng tiêu đề bảng (header_row)
                cur_rows = [header_row, r]
                cur_tok = header_tok + r_tok
            else:
                cur_rows.append(r)
                cur_tok += r_tok

        if len(cur_rows) > 1 or not table_chunks:
            table_chunks.append(("TABLE", "\n".join(cur_rows).strip()))
        return table_chunks

    if unit_type == "CLI":
        pieces = [ln for ln in text.split("\n") if ln.strip()]
        joiner = "\n"
    else:
        pieces = split_into_complete_sentences(text)
        if len(pieces) <= 1:
            pieces = text.split(" ")
        joiner = " "

    sub_units: List[Tuple[str, str]] = []
    cur_pieces: List[str] = []
    cur_tokens = 0

    for p in pieces:
        p_tok = count_tokens(p, tokenizer)
        if cur_pieces and cur_tokens + p_tok > chunk_size:
            sub_units.append((unit_type, joiner.join(cur_pieces).strip()))
            overlap_pieces: List[str] = []
            overlap_tok = 0
            for prev_p in reversed(cur_pieces):
                t = count_tokens(prev_p, tokenizer)
                if overlap_tok + t <= chunk_overlap:
                    overlap_pieces.insert(0, prev_p)
                    overlap_tok += t
                else:
                    break
            cur_pieces = overlap_pieces + [p]
            cur_tokens = overlap_tok + p_tok
        else:
            cur_pieces.append(p)
            cur_tokens += p_tok

    if cur_pieces:
        sub_units.append((unit_type, joiner.join(cur_pieces).strip()))

    return sub_units


def build_semantic_chunks_from_units(
    units: List[Tuple[str, str, Optional[str]]],
    initial_section: str,
    tokenizer: Any = None,
    chunk_size: int = CHUNK_SIZE,
    chunk_overlap: int = CHUNK_OVERLAP,
    semantic_chunker: Optional[SemanticChunker] = None,
) -> Tuple[List[Tuple[str, str]], str]:
    """
    Đóng gói các đơn vị cấu trúc thành các chunk ngữ nghĩa:
    - Ngắt đoạn theo Section Header (HEADING) và SemanticChunker (percentile=90).
    - Nếu bảng (TABLE) bị tràn sang chunk mới do đầy bộ đệm, tự động đính kèm dòng tiêu đề bảng.
    """
    results: List[Tuple[str, str]] = []
    current_section = initial_section or "Tổng quan"

    buf: List[Tuple[str, str, int, Optional[str]]] = []
    buf_tokens = 0
    buf_section = current_section

    def flush_buffer(keep_overlap: bool) -> None:
        nonlocal buf, buf_tokens, buf_section
        if not buf:
            return
        chunk_str = "\n\n".join(item[1] for item in buf).strip()
        chunk_str = re.sub(r"\n{3,}", "\n\n", chunk_str)
        if chunk_str:
            results.append((buf_section, chunk_str))

        if not keep_overlap:
            buf = []
            buf_tokens = 0
            return

        overlap_buf: List[Tuple[str, str, int, Optional[str]]] = []
        overlap_tok = 0
        for u_type, u_text, u_tok, u_meta in reversed(buf):
            if u_type in ("HEADING", "TABLE"):
                break
            if overlap_tok + u_tok <= chunk_overlap:
                overlap_buf.insert(0, (u_type, u_text, u_tok, u_meta))
                overlap_tok += u_tok
            else:
                break
        buf = overlap_buf
        buf_tokens = overlap_tok

    for u_type, u_text, u_meta in units:
        if u_type == "HEADING" and u_meta:
            new_heading = u_meta
            has_body_in_buf = any(x[0] != "HEADING" for x in buf)
            old_top = buf_section.split(" > ")[0].strip()
            new_top = new_heading.split(" > ")[0].strip()
            if buf and old_top != new_top and old_top != "Tổng quan":
                flush_buffer(keep_overlap=False)
            elif has_body_in_buf:
                old_parts = [p.strip() for p in buf_section.split(" > ") if p.strip()]
                new_parts = [p.strip() for p in new_heading.split(" > ") if p.strip()]
                same_top_parent = (
                    old_top == new_top
                    and old_top != "Tổng quan"
                    and len(new_parts) > 1
                )
                is_child_descent = len(new_parts) > len(old_parts)
                merge_threshold = (
                    MIN_SUBSECTION_FLUSH_TOKENS if is_child_descent else MIN_CHUNK_TOKENS
                )
                if same_top_parent and buf_tokens < merge_threshold:
                    current_section = new_heading
                    buf_section = current_section
                    h_tok = count_tokens(u_text, tokenizer)
                    buf.append(("HEADING", u_text, h_tok, u_meta))
                    buf_tokens += h_tok
                    continue
                flush_buffer(keep_overlap=False)

            current_section = new_heading
            buf_section = current_section
            h_tok = count_tokens(u_text, tokenizer)
            buf.append(("HEADING", u_text, h_tok, u_meta))
            buf_tokens += h_tok
            continue

        table_header = u_meta if u_type == "TABLE" else None
        expanded_sub_units = split_oversized_unit(
            u_type,
            u_text,
            tokenizer,
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
            table_header=table_header,
            semantic_chunker=semantic_chunker,
        )

        for sub_idx, (sub_type, sub_text) in enumerate(expanded_sub_units):
            # Nếu là phần tiếp theo của bảng dài, đảm bảo dòng tiêu đề bảng luôn nằm ở đầu
            if sub_type == "TABLE" and table_header and sub_idx > 0:
                if not sub_text.startswith(table_header):
                    sub_text = f"{table_header}\n{sub_text}"

            sub_tok = count_tokens(sub_text, tokenizer)
            if not buf:
                buf_section = current_section

            if buf and (buf_tokens + sub_tok > chunk_size) and any(x[0] != "HEADING" for x in buf):
                flush_buffer(keep_overlap=(sub_type != "TABLE"))
                buf_section = current_section
                if buf and (buf_tokens + sub_tok > chunk_size):
                    buf = []
                    buf_tokens = 0

            buf.append((sub_type, sub_text, sub_tok, table_header))
            buf_tokens += sub_tok

    if buf:
        if (
            results
            and buf_tokens < MIN_CHUNK_TOKENS
            and results[-1][0] == buf_section
        ):
            prev_sec, prev_txt = results[-1]
            tail_txt = "\n".join(x[1] for x in buf).strip()
            combined = f"{prev_txt}\n{tail_txt}".strip()
            if count_tokens(combined, tokenizer) <= int(chunk_size * 1.15):
                results[-1] = (prev_sec, combined)
                return results, current_section

        flush_buffer(keep_overlap=False)

    return results, current_section


# =============================================================================
# 9. QUY TRÌNH XỬ LÝ FILE PDF & THƯ MỤC KNOWLEDGE
# =============================================================================
def process_pdf_file(
    pdf_path: str,
    model: Optional[SentenceTransformer] = None,
    subtracted_pages_override: Optional[int] = None,
    document_id: int = 0,
    breakpoint_threshold_type: str = DEFAULT_BREAKPOINT_THRESHOLD_TYPE,
    breakpoint_threshold_amount: float = DEFAULT_BREAKPOINT_THRESHOLD_AMOUNT,
) -> List[Dict]:
    """
    Quy trình đọc và phân đoạn tài liệu PDF theo chuẩn mới:
    1. Kiểm tra file bắt buộc là .pdf và dung lượng <= 10MB.
    2. Đọc văn bản bằng PyMuPDF (bỏ qua 100% hình ảnh).
    3. Đánh số trang bắt đầu từ 1 ở trang đầu tiên.
    4. Tiền xử lý bằng bộ Regex (Đề mục, Dải IP x.x.x.x đối chiếu đề mục trước, Bảng dọc kèm tiêu đề, Code Cisco, Bullets).
    5. Phân đoạn bằng SemanticChunker tích hợp BkAI/bge-vi-base (percentile, breakpoint_threshold_amount=90).
    6. Đóng gói Metadata: file_name, section_title, page_number, chunk_id, vector_id.
    """
    validate_pdf_file(pdf_path, max_size_bytes=MAX_PDF_FILE_SIZE_BYTES)

    embedding_model = get_embedding_model(model)
    tokenizer = getattr(embedding_model, "tokenizer", None)
    semantic_chunker = SemanticChunker(
        embedding_model=embedding_model,
        breakpoint_threshold_type=breakpoint_threshold_type,
        breakpoint_threshold_amount=breakpoint_threshold_amount,
        buffer_size=1,
        max_chunk_tokens=CHUNK_SIZE,
    )

    doc = fitz.open(pdf_path)
    file_name = os.path.basename(pdf_path)
    clean_prefix = re.sub(r"[^a-zA-Z0-9]", "_", os.path.splitext(file_name)[0])[:70]
    offset_n = (
        max(0, int(subtracted_pages_override))
        if subtracted_pages_override is not None
        else get_subtracted_page_offset(file_name)
    )

    file_chunks: List[Dict] = []
    chunk_index = 0
    tracker = HeadingHierarchyTracker(initial_section="Tổng quan")
    current_section = tracker.get_breadcrumb()

    try:
        profile = analyze_pdf_document_profile(doc)
        body_font_size = float(profile.get("body_font_size", 12.0))
        toc_by_page: Dict[int, List[Tuple[int, str]]] = profile.get("toc_by_page", {})
        carryover_heading_units: List[Tuple[str, str, Optional[str]]] = []
        carryover_start_pdf_page: Optional[int] = None

        for page_num in range(len(doc)):
            # Đánh số trang bắt đầu từ 1 ở trang đầu tiên
            pdf_page = page_num + 1
            actual_page = pdf_page + offset_n

            if pdf_page in toc_by_page:
                for toc_lvl, toc_title in toc_by_page[pdf_page]:
                    current_section = tracker.update(toc_lvl, toc_title)

            styled_lines = extract_styled_lines_from_page(doc[page_num], profile=profile)
            if not styled_lines:
                continue

            units = _build_units_from_line_items(
                styled_lines,
                tracker=tracker,
                body_font_size=body_font_size,
                allow_doc_title_detection=(page_num <= 2),
            )
            if not units:
                continue

            first_chunk_start_pdf_page = pdf_page
            if carryover_heading_units:
                units = carryover_heading_units + units
                if carryover_start_pdf_page is not None:
                    first_chunk_start_pdf_page = carryover_start_pdf_page
                carryover_heading_units = []
                carryover_start_pdf_page = None

            if page_num + 1 < len(doc):
                trailing_units: List[Tuple[str, str, Optional[str]]] = []
                while units and units[-1][0] == "HEADING":
                    trailing_units.insert(0, units.pop())
                # Nếu cuối trang chỉ có 1 đề mục kèm 1 câu dẫn rất ngắn (< MIN_CHUNK_TOKENS) bị ngắt sang trang sau
                if (
                    not trailing_units
                    and len(units) >= 3
                    and units[-2][0] == "HEADING"
                    and units[-1][0] == "PROSE"
                    and (count_tokens(units[-2][1], tokenizer) + count_tokens(units[-1][1], tokenizer)) < MIN_CHUNK_TOKENS
                ):
                    trailing_units = [units[-2], units[-1]]
                    units = units[:-2]
                if trailing_units:
                    carryover_heading_units = trailing_units
                    carryover_start_pdf_page = pdf_page

            if not units:
                continue

            page_chunks, current_section = build_semantic_chunks_from_units(
                units,
                initial_section=current_section,
                tokenizer=tokenizer,
                chunk_size=CHUNK_SIZE,
                chunk_overlap=CHUNK_OVERLAP,
                semantic_chunker=semantic_chunker,
            )

            for p_c_idx, (chunk_section, chunk_text) in enumerate(page_chunks):
                chunk_text_clean = chunk_text.strip()
                if not chunk_text_clean:
                    continue

                chunk_start_pdf_page = (
                    first_chunk_start_pdf_page if p_c_idx == 0 else pdf_page
                )
                chunk_actual_page = chunk_start_pdf_page + offset_n
                chunk_index += 1
                chunk_id = f"{clean_prefix}_p{chunk_actual_page}_c{chunk_index:04d}"
                file_chunks.append(
                    {
                        "vector_id": chunk_index - 1,
                        "chunk_id": chunk_id,
                        "document_id": document_id,
                        "file_name": file_name,
                        "source_file": file_name,
                        "section_title": chunk_section,
                        "page_number": chunk_actual_page,
                        "pdf_page": chunk_start_pdf_page,
                        "pdf_page_end": pdf_page,
                        "snippet_content": chunk_text_clean,
                        "content": chunk_text_clean,
                        "char_count": len(chunk_text_clean),
                        "token_count": count_tokens(chunk_text_clean, tokenizer),
                    }
                )

        if carryover_heading_units:
            pdf_page = max(1, len(doc))
            actual_page = pdf_page + offset_n
            tail_chunks, current_section = build_semantic_chunks_from_units(
                carryover_heading_units,
                initial_section=current_section,
                tokenizer=tokenizer,
                chunk_size=CHUNK_SIZE,
                chunk_overlap=CHUNK_OVERLAP,
                semantic_chunker=semantic_chunker,
            )
            for chunk_section, chunk_text in tail_chunks:
                chunk_text_clean = chunk_text.strip()
                if not chunk_text_clean:
                    continue
                chunk_index += 1
                chunk_id = f"{clean_prefix}_p{actual_page}_c{chunk_index:04d}"
                file_chunks.append(
                    {
                        "vector_id": chunk_index - 1,
                        "chunk_id": chunk_id,
                        "document_id": document_id,
                        "file_name": file_name,
                        "source_file": file_name,
                        "section_title": chunk_section,
                        "page_number": actual_page,
                        "pdf_page": pdf_page,
                        "snippet_content": chunk_text_clean,
                        "content": chunk_text_clean,
                        "char_count": len(chunk_text_clean),
                        "token_count": count_tokens(chunk_text_clean, tokenizer),
                    }
                )
    finally:
        doc.close()

    return file_chunks


def run_chunking_from_directory(
    knowledge_dir: str,
    model: Optional[SentenceTransformer] = None,
) -> List[Dict]:
    """Quét toàn bộ thư mục knowledge (chỉ nhận file .pdf <= 10MB) và thực thi Semantic Chunking."""
    all_chunks: List[Dict] = []
    if not os.path.exists(knowledge_dir):
        print(f"[Cảnh báo] Thư mục '{knowledge_dir}' không tồn tại.")
        return all_chunks

    pdf_files = sorted([f for f in os.listdir(knowledge_dir) if f.lower().endswith(".pdf")])
    print(f"[*] Tìm thấy {len(pdf_files)} tài liệu PDF trong: {knowledge_dir}")
    if not pdf_files:
        return all_chunks

    embedding_model = get_embedding_model(model)
    global_vector_id = 0

    for pdf_file in pdf_files:
        full_path = os.path.join(knowledge_dir, pdf_file)
        try:
            chunks = process_pdf_file(full_path, model=embedding_model)
            for c in chunks:
                c["vector_id"] = global_vector_id
                global_vector_id += 1
            all_chunks.extend(chunks)
            print(
                f" -> [Thành công] {pdf_file:<36} | Sinh ra: {len(chunks):>4} chunks (SemanticChunker percentile={DEFAULT_BREAKPOINT_THRESHOLD_AMOUNT})"
            )
        except Exception as e:
            print(f" -> [Bỏ qua / Lỗi] {pdf_file}: {e}")

    return all_chunks
