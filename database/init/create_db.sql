-- =============================================================================
-- KHỞI TẠO CƠ SỞ DỮ LIỆU
-- Đề tài: Trợ lý quản trị mạng hỗ trợ tra cứu cấu hình và xử lý sự cố bằng RAG
-- =============================================================================
CREATE DATABASE IF NOT EXISTS `rag_assistant`
CHARACTER SET utf8mb4 
COLLATE utf8mb4_unicode_ci;

USE `rag_assistant`;

-- =============================================================================
-- 1. BẢNG USERS (Tài khoản người dùng và Quản trị viên)
-- =============================================================================
CREATE TABLE IF NOT EXISTS `users` (
    `user_id` INT AUTO_INCREMENT PRIMARY KEY,
    `username` VARCHAR(50) NOT NULL UNIQUE,
    `password_hash` VARCHAR(255) NOT NULL,
    `email` VARCHAR(100) NOT NULL UNIQUE,
    `full_name` VARCHAR(100) NOT NULL,
    `role` ENUM('ADMIN', 'USER') NOT NULL DEFAULT 'USER',
    `is_active` BOOLEAN NOT NULL DEFAULT TRUE,
    `is_online` BOOLEAN NOT NULL DEFAULT FALSE,
    `last_online` DATETIME NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- 2. BẢNG DOCUMENTS (Tài liệu kỹ thuật nguồn PDF)
-- =============================================================================
CREATE TABLE IF NOT EXISTS `documents` (
    `document_id` INT AUTO_INCREMENT PRIMARY KEY,
    `user_id` INT NOT NULL,
    `file_name` VARCHAR(255) NOT NULL,
    `file_path` VARCHAR(500) NOT NULL,
    `file_size` INT NOT NULL COMMENT 'Kich thuoc tep tinh bang byte',
    `total_pages` INT NOT NULL,
    `is_indexed` BOOLEAN NOT NULL DEFAULT FALSE,
    `uploaded_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT `fk_documents_user` FOREIGN KEY (`user_id`) 
        REFERENCES `users` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- 3. BẢNG CHUNKS (Danh mục phân đoạn tri thức hiện hành trong kho)
-- =============================================================================
CREATE TABLE IF NOT EXISTS `chunks` (
    `chunk_id` VARCHAR(100) NOT NULL PRIMARY KEY COMMENT 'Ma dinh danh logic duy nhat cua phan doan', M
    `document_id` INT NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT `fk_chunks_document` FOREIGN KEY (`document_id`) 
        REFERENCES `documents` (`document_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- 4. BẢNG CONVERSATIONS (Phiên tra cứu cấu hình và chẩn đoán sự cố)
-- =============================================================================
CREATE TABLE IF NOT EXISTS `conversations` (
    `conversation_id` INT AUTO_INCREMENT PRIMARY KEY,
    `user_id` INT NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `session_type` ENUM('CONFIG_LOOKUP', 'TROUBLESHOOTING') NOT NULL DEFAULT 'CONFIG_LOOKUP',
    `status` ENUM('ACTIVE', 'CLOSED') NOT NULL DEFAULT 'ACTIVE',
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_conversations_user` FOREIGN KEY (`user_id`) 
        REFERENCES `users` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- 5. BẢNG MESSAGES (Bản ghi tương tác & Trạng thái xử lý sự cố 7 bước)
-- =============================================================================
CREATE TABLE IF NOT EXISTS `messages` (
    `message_id` INT AUTO_INCREMENT PRIMARY KEY,
    `conversation_id` INT NOT NULL,
    `sender` ENUM('USER', 'ASSISTANT') NOT NULL,
    `content` TEXT NOT NULL COMMENT 'Truy van goc hoac mo ta trieu chung loi o Buoc 1',
    `diagnosis` TEXT NULL COMMENT 'Phan loai loi theo tang mang o Buoc 2',
    `content_bonus` TEXT NULL COMMENT 'Thong tin hien truong bo sung o Buoc 3',
    `cli_commands` TEXT NULL COMMENT 'Khoi lenh kiem tra hoac cau hinh CLI o Buoc 4',
    `check_output` TEXT NULL COMMENT 'Log output lenh kiem tra do User dan o Buoc 5',
    `remediation_plans` TEXT NULL COMMENT 'Danh sach checklist phuong an khac phuc o Buoc 6',
    `remediation_results` TEXT NULL COMMENT 'Ket qua thao tac checklist thuc te do User nhap o Buoc 7',
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT `fk_messages_conversation` FOREIGN KEY (`conversation_id`) 
        REFERENCES `conversations` (`conversation_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- 6. BẢNG CITATIONS (Ảnh chụp trích dẫn nguồn - Snapshot Citation Pattern)
-- Lưu ý: Không dùng khóa ngoại tới bảng chunks để bảo vệ toàn vẹn lịch sử tra cứu
-- =============================================================================
CREATE TABLE IF NOT EXISTS `citations` (
    `citation_id` INT AUTO_INCREMENT PRIMARY KEY,
    `message_id` INT NOT NULL,
    `chunk_id` VARCHAR(100) NOT NULL COMMENT 'Chuoi dinh danh logic cua chunk tai thoi diem sinh cau tra loi',
    `source_file` VARCHAR(255) NOT NULL,
    `page_number` INT NOT NULL,
    `section_title` VARCHAR(1023) NOT NULL,
    `snippet_content` TEXT NOT NULL COMMENT 'Doan van ban trich dan lam bang chung doi chieu',
    `similarity_score` FLOAT NOT NULL,
    CONSTRAINT `fk_citations_message` FOREIGN KEY (`message_id`) 
        REFERENCES `messages` (`message_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- 7. BẢNG FEEDBACKS (Đánh giá chất lượng câu trả lời từ người dùng)
-- =============================================================================
CREATE TABLE IF NOT EXISTS `feedbacks` (
    `feedback_id` INT AUTO_INCREMENT PRIMARY KEY,
    `message_id` INT NOT NULL UNIQUE COMMENT 'Moi tin nhan AI chi nhan toi da 1 luot danh gia',
    `user_id` INT NOT NULL,
    `rating` ENUM('LIKE', 'DISLIKE') NOT NULL,
    `comment` TEXT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT `fk_feedbacks_message` FOREIGN KEY (`message_id`) 
        REFERENCES `messages` (`message_id`) ON DELETE CASCADE,
    CONSTRAINT `fk_feedbacks_user` FOREIGN KEY (`user_id`) 
        REFERENCES `users` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- TẠO CHỈ MỤC (INDEXES) TỐI ƯU HÓA TRUY VẤN
-- =============================================================================
CREATE INDEX `idx_conversations_user` ON `conversations` (`user_id`);
CREATE INDEX `idx_messages_conversation` ON `messages` (`conversation_id`);
CREATE INDEX `idx_citations_message` ON `citations` (`message_id`);
CREATE INDEX `idx_chunks_document` ON `chunks` (`document_id`);
