/**
 * KỊCH BẢN KIỂM THỬ TỰ ĐỘNG TOÀN BỘ API BACKEND - CISCO RAG ASSISTANT
 * Chạy lệnh: node test-all-apis.js
 */

const axios = require('axios');

const BASE_URL = process.env.API_BASE_URL || 'http://localhost:3000/api';

const client = axios.create({
  baseURL: BASE_URL,
  timeout: 120000,
  validateStatus: () => true, // Không tự throw lỗi để tự kiểm tra status code
});

let passedCount = 0;
let failedCount = 0;

function logStep(stepNumber, title) {
  console.log(`\n======================================================================`);
  console.log(`[TEST ${stepNumber}] ${title}`);
  console.log(`======================================================================`);
}

function assertStatus(res, expectedStatuses, stepName) {
  const allowed = Array.isArray(expectedStatuses)
    ? expectedStatuses
    : [expectedStatuses];
  if (allowed.includes(res.status)) {
    passedCount++;
    console.log(`✅ PASS (${res.status}): ${stepName}`);
    return true;
  } else {
    failedCount++;
    console.error(
      `❌ FAIL (${res.status}, kỳ vọng ${allowed.join('/')}): ${stepName}`,
    );
    console.error('   Chi tiết phản hồi:', JSON.stringify(res.data, null, 2));
    return false;
  }
}

async function runAllTests() {
  console.log(`🚀 BẮT ĐẦU KIỂM THỬ TOÀN BỘ API TẠI: ${BASE_URL}`);
  const uniqueSuffix = Date.now().toString().slice(-6);
  const testUsername = `neteng_${uniqueSuffix}`;
  const testEmail = `neteng_${uniqueSuffix}@cisco.local`;
  const testGmail = `cisco.gmail.${uniqueSuffix}@gmail.com`;
  const testPassword = 'CiscoPassword@123';

  let accessToken = '';
  let registeredUserId = 1;
  let googleUserId = null;
  let createdDocId = null;
  let configConvId = null;
  let troubleConvId = null;
  let assistantMessageId = null;

  try {
    // =========================================================================
    // 1. POST /api/auth/register - Đăng ký tài khoản mới
    // =========================================================================
    logStep(1, 'POST /api/auth/register (Đăng ký tài khoản kỹ sư mạng)');
    const regRes = await client.post('/auth/register', {
      username: testUsername,
      password: testPassword,
      email: testEmail,
      full_name: 'Kỹ sư Mạng Kiểm thử',
      role: 'USER',
    });
    if (assertStatus(regRes, [200, 201], 'Đăng ký tài khoản mới')) {
      registeredUserId = regRes.data.user_id;
      console.log('   -> user_id vừa tạo:', registeredUserId);
    }

    // =========================================================================
    // 2. POST /api/auth/login - Đăng nhập bằng username & password
    // =========================================================================
    logStep(2, 'POST /api/auth/login (Đăng nhập tài khoản chuẩn)');
    const loginRes = await client.post('/auth/login', {
      username: testUsername,
      password: testPassword,
    });
    if (assertStatus(loginRes, [200, 201], 'Đăng nhập lấy JWT access_token')) {
      accessToken = loginRes.data.access_token;
      console.log('   -> Đã nhận JWT Token, is_online =', loginRes.data.user?.is_online);
    }

    // =========================================================================
    // 3. POST /api/auth/google - Đăng nhập bằng Gmail (Lưu vào bảng users)
    // =========================================================================
    logStep(3, 'POST /api/auth/google (Đăng nhập bằng Gmail & tự động lưu vào bảng users)');
    const googleRes = await client.post('/auth/google', {
      email: testGmail,
      full_name: 'Kỹ sư Cisco Gmail',
    });
    if (assertStatus(googleRes, [200, 201], 'Đăng nhập bằng Gmail')) {
      googleUserId = googleRes.data.user?.user_id;
      console.log(
        `   -> Tài khoản Gmail đã lưu vào users: user_id=${googleUserId}, email=${googleRes.data.user?.email}`,
      );
    }

    // =========================================================================
    // 4. GET /api/auth/me - Lấy thông tin cá nhân qua JWT
    // =========================================================================
    logStep(4, 'GET /api/auth/me (Kiểm tra hồ sơ qua Bearer Token)');
    const meRes = await client.get('/auth/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (assertStatus(meRes, 200, 'Xác thực JWT và lấy thông tin hồ sơ')) {
      console.log('   -> Hồ sơ hiện tại:', JSON.stringify(meRes.data));
    }

    // =========================================================================
    // 5. POST /api/documents - Insert bản ghi tài liệu mới vào bảng documents
    // =========================================================================
    logStep(5, 'POST /api/documents (Insert bản ghi tài liệu mới)');
    const createDocRes = await client.post('/documents', {
      user_id: registeredUserId,
      file_name: `Cisco_OSPF_Guide_${uniqueSuffix}.pdf`,
      file_path: `/app/knowledge/Cisco_OSPF_Guide_${uniqueSuffix}.pdf`,
      file_size: 2048576,
      total_pages: 45,
      is_indexed: true,
    });
    if (assertStatus(createDocRes, [200, 201], 'Thêm bản ghi tài liệu vào bảng documents')) {
      createdDocId = createDocRes.data.document_id;
      console.log('   -> document_id vừa tạo:', createdDocId);
    }

    // =========================================================================
    // 6. GET /api/documents - Lấy danh sách tài liệu trong bảng documents
    // =========================================================================
    logStep(6, 'GET /api/documents (Lấy danh sách tài liệu kỹ thuật PDF)');
    const getDocsRes = await client.get('/documents');
    if (assertStatus(getDocsRes, 200, 'Lấy danh sách tài liệu')) {
      console.log(`   -> Tổng số tài liệu trả về: ${getDocsRes.data.length}`);
    }

    // =========================================================================
    // 7. POST /api/chat/conversations - Tạo phiên hội thoại mới
    // =========================================================================
    logStep(7, 'POST /api/chat/conversations (Tạo phiên Tra cứu cấu hình & Xử lý sự cố)');
    const createConv1 = await client.post('/chat/conversations', {
      user_id: registeredUserId,
      title: 'Tra cứu cấu hình OSPF ban đầu',
      sessionType: 'CONFIG_LOOKUP',
    });
    if (assertStatus(createConv1, [200, 201], 'Tạo phiên CONFIG_LOOKUP')) {
      configConvId = createConv1.data.conversation_id;
      console.log('   -> conversation_id (CONFIG_LOOKUP):', configConvId);
    }

    const createConv2 = await client.post('/chat/conversations', {
      user_id: registeredUserId,
      title: 'Sự cố mất kết nối OSPF Neighbor',
      sessionType: 'TROUBLESHOOTING',
    });
    if (assertStatus(createConv2, [200, 201], 'Tạo phiên TROUBLESHOOTING')) {
      troubleConvId = createConv2.data.conversation_id;
      console.log('   -> conversation_id (TROUBLESHOOTING):', troubleConvId);
    }

    // =========================================================================
    // 8. PATCH /api/chat/conversations/:id - Đổi tên phiên hội thoại
    // =========================================================================
    logStep(8, 'PATCH /api/chat/conversations/:id (Sửa đổi tên phiên hội thoại)');
    const renameRes = await client.patch(`/chat/conversations/${configConvId}`, {
      title: 'Tra cứu cấu hình OSPF Single Area (Đã đổi tên)',
    });
    if (assertStatus(renameRes, 200, 'Đổi tên phiên hội thoại')) {
      console.log('   -> Tên mới:', renameRes.data.title);
    }

    // =========================================================================
    // 9. GET /api/chat/conversations?user_id=... - Lấy danh sách phiên theo user_id
    // =========================================================================
    logStep(9, 'GET /api/chat/conversations?user_id=... (Lấy danh sách phiên theo user_id)');
    const listConvRes = await client.get('/chat/conversations', {
      params: { user_id: registeredUserId },
    });
    if (assertStatus(listConvRes, 200, 'Lấy danh sách phiên theo user_id')) {
      console.log(
        `   -> Số phiên của user_id=${registeredUserId}: ${listConvRes.data.length}`,
      );
    }

    // =========================================================================
    // 10. POST /api/chat/conversations/:id/query - Tra cứu cấu hình RAG
    // =========================================================================
    logStep(10, 'POST /api/chat/conversations/:id/query (Tra cứu cấu hình qua AI Engine)');
    const queryRes = await client.post(
      `/chat/conversations/${configConvId}/query`,
      {
        query: 'Cách cấu hình địa chỉ IP cho cổng GigabitEthernet 0/0 trên Router Cisco?',
      },
    );
    if (assertStatus(queryRes, [200, 201], 'Tra cứu cấu hình RAG')) {
      assistantMessageId = queryRes.data.assistant_message?.message_id;
      console.log('   -> retrieval_status:', queryRes.data.retrieval_status);
      console.log('   -> assistant message_id:', assistantMessageId);
      console.log(
        '   -> Số lượng Snapshot Citations đã lưu:',
        queryRes.data.assistant_message?.citations?.length || 0,
      );
    }

    // =========================================================================
    // 11. POST /api/chat/conversations/:id/troubleshoot - Xử lý sự cố 4 Pha
    // =========================================================================
    logStep(
      11,
      'POST /api/chat/conversations/:id/troubleshoot (Kiểm thử State Machine 4 Pha)',
    );
    // Pha 1
    const phase1Res = await client.post(
      `/chat/conversations/${troubleConvId}/troubleshoot`,
      {
        phase: 1,
        symptom: 'Hai Router R1 và R2 kết nối trực tiếp qua cổng g0/0 nhưng không ping được nhau.',
      },
    );
    assertStatus(phase1Res, [200, 201], 'Troubleshoot Pha 1 (Bước 1 -> Bước 2, 3)');

    // Pha 2
    const phase2Res = await client.post(
      `/chat/conversations/${troubleConvId}/troubleshoot`,
      {
        phase: 2,
        symptom: 'Hai Router R1 và R2 kết nối trực tiếp qua cổng g0/0 nhưng không ping được nhau.',
        additionalContext: 'Đèn tín hiệu trên cổng GigabitEthernet 0/0 của R1 đang tắt.',
      },
    );
    assertStatus(phase2Res, [200, 201], 'Troubleshoot Pha 2 (Bước 3 -> Bước 4)');

    // Pha 3
    const phase3Res = await client.post(
      `/chat/conversations/${troubleConvId}/troubleshoot`,
      {
        phase: 3,
        symptom: 'Hai Router R1 và R2 kết nối trực tiếp qua cổng g0/0 nhưng không ping được nhau.',
        checkOutput:
          'GigabitEthernet0/0   192.168.1.1   YES manual administratively down down',
      },
    );
    assertStatus(phase3Res, [200, 201], 'Troubleshoot Pha 3 (Bước 5 -> Bước 6, 7)');

    // Pha 4
    const phase4Res = await client.post(
      `/chat/conversations/${troubleConvId}/troubleshoot`,
      {
        phase: 4,
        symptom: 'Hai Router R1 và R2 kết nối trực tiếp qua cổng g0/0 nhưng không ping được nhau.',
        remediationResults: 'Đã vào interface g0/0 gõ lệnh no shutdown, ping thông 100%.',
      },
    );
    if (assertStatus(phase4Res, [200, 201], 'Troubleshoot Pha 4 (Bước 7 -> Đóng phiên)')) {
      console.log(
        '   -> Trạng thái phiên sau Pha 4:',
        phase4Res.data.conversation_status,
      );
      if (!assistantMessageId) {
        assistantMessageId = phase4Res.data.assistant_message?.message_id;
      }
    }

    // =========================================================================
    // 12. GET /api/chat/conversations/:id/messages - Lấy lịch sử tin nhắn
    // =========================================================================
    logStep(12, 'GET /api/chat/conversations/:id/messages (Lấy lịch sử tin nhắn kèm citations)');
    const historyRes = await client.get(
      `/chat/conversations/${troubleConvId}/messages`,
    );
    if (assertStatus(historyRes, 200, 'Lấy lịch sử tin nhắn của phiên')) {
      console.log(
        `   -> Tổng số tin nhắn trong phiên #${troubleConvId}: ${historyRes.data.messages?.length}`,
      );
    }

    // =========================================================================
    // 13. POST /api/feedbacks - Đánh giá chất lượng câu trả lời AI
    // =========================================================================
    if (assistantMessageId) {
      logStep(13, 'POST /api/feedbacks (Đánh giá LIKE/DISLIKE cho câu trả lời AI)');
      const fbRes = await client.post('/feedbacks', {
        messageId: assistantMessageId,
        rating: 'LIKE',
        comment: 'Câu trả lời và lệnh CLI rất chính xác, đúng tài liệu Cisco.',
      });
      if (assertStatus(fbRes, [200, 201], 'Gửi feedback đánh giá tin nhắn AI')) {
        console.log('   -> feedback_id vừa lưu:', fbRes.data.feedback_id);
      }
    }

    // =========================================================================
    // 14. GET /api/admin/stats - Tổng quan thông số hệ thống
    // =========================================================================
    logStep(14, 'GET /api/admin/stats (Tổng quan thông số hệ thống & Top thống kê)');
    const statsRes = await client.get('/admin/stats');
    if (assertStatus(statsRes, 200, 'Lấy thống kê tổng quan hệ thống')) {
      console.log('   -> Bộ đếm (Counters):', JSON.stringify(statsRes.data.counters));
      console.log(
        `   -> Số tài liệu trong bảng thống kê truy xuất: ${statsRes.data.document_retrievals?.length}`,
      );
      console.log(
        `   -> Số bản ghi trong Top 10 Feedback: ${statsRes.data.top_feedbacks?.length}`,
      );
    }

    // =========================================================================
    // 15. GET /api/users & PATCH /api/users/:id/lock - Quản lý Lock/Unlock User
    // =========================================================================
    logStep(15, 'GET /api/users & PATCH /api/users/:id/lock (Lock & Unlock người dùng)');
    const usersRes = await client.get('/users');
    if (assertStatus(usersRes, 200, 'Lấy danh sách người dùng')) {
      console.log(`   -> Tổng số tài khoản hiện có: ${usersRes.data.length}`);
    }

    if (googleUserId) {
      // Khóa (Lock) tài khoản Gmail vừa tạo
      const lockRes = await client.patch(`/users/${googleUserId}/lock`, {
        is_active: false,
      });
      if (assertStatus(lockRes, 200, 'Khóa (Lock) tài khoản người dùng')) {
        console.log('   -> Trạng thái sau khi Lock:', lockRes.data.user?.is_active);
      }

      // Thử đăng nhập lại khi đang bị khóa -> Phải bị chặn (403 Forbidden)
      const blockedLoginRes = await client.post('/auth/google', {
        email: testGmail,
      });
      assertStatus(
        blockedLoginRes,
        403,
        'Chặn đăng nhập khi tài khoản đang bị Lock (403 Forbidden)',
      );

      // Mở khóa (Unlock) lại tài khoản
      const unlockRes = await client.patch(`/users/${googleUserId}/lock`, {
        is_active: true,
      });
      if (assertStatus(unlockRes, 200, 'Mở khóa (Unlock) tài khoản người dùng')) {
        console.log('   -> Trạng thái sau khi Unlock:', unlockRes.data.user?.is_active);
      }
    }

    // =========================================================================
    // 16. DELETE /api/chat/conversations/:id - Xóa phiên hội thoại theo người dùng
    // =========================================================================
    if (configConvId) {
      logStep(
        16,
        'DELETE /api/chat/conversations/:id (Xóa phiên hội thoại theo đúng user_id sở hữu)',
      );
      // Thử xóa bằng user_id khác -> phải bị chặn 403 Forbidden
      const wrongUserDelRes = await client.delete(
        `/chat/conversations/${configConvId}`,
        { params: { user_id: 999999 } },
      );
      assertStatus(
        wrongUserDelRes,
        403,
        'Chặn xóa phiên nếu không đúng user_id sở hữu (403 Forbidden)',
      );

      // Xóa bằng đúng user_id của chủ sở hữu phiên
      const delConvRes = await client.delete(
        `/chat/conversations/${configConvId}`,
        { params: { user_id: registeredUserId } },
      );
      assertStatus(
        delConvRes,
        200,
        'Xóa phiên hội thoại thành công khi đúng user_id sở hữu',
      );
    }

    // =========================================================================
    // 17. DELETE /api/documents/:id - Xóa bản ghi tài liệu thử nghiệm
    // =========================================================================
    if (createdDocId) {
      logStep(17, 'DELETE /api/documents/:id (Xóa bản ghi tài liệu trong bảng documents)');
      const delDocRes = await client.delete(`/documents/${createdDocId}`);
      assertStatus(delDocRes, 200, 'Xóa bản ghi tài liệu thành công');
    }

    // =========================================================================
    // 18. POST /api/auth/logout - Đăng xuất tài khoản
    // =========================================================================
    logStep(18, 'POST /api/auth/logout (Đăng xuất & cập nhật is_online = false)');
    const logoutRes = await client.post(
      '/auth/logout',
      {},
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    assertStatus(logoutRes, [200, 201], 'Đăng xuất tài khoản thành công');
  } catch (err) {
    failedCount++;
    console.error('❌ Lỗi ngoại lệ khi chạy kịch bản test:', err.message);
  }

  console.log(`\n======================================================================`);
  console.log(
    `📊 KẾT QUẢ KIỂM THỬ: ${passedCount} PASS | ${failedCount} FAIL`,
  );
  console.log(`======================================================================\n`);
  process.exit(failedCount > 0 ? 1 : 0);
}

runAllTests();

