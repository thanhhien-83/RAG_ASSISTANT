Lệnh build:
docker compose up -d --build ai-engine
docker compose up -d --build backend
docker compose up -d --build frontend

Lệnh chạy indexing:
nếu cần xóa bản cũ đi:
docker exec -it cisco_rag_ai rm -f /app/cisco_knowledge.index /app/chunks_metadata.pkl
docker exec -i cisco_rag_mysql mysql -u cisco_admin -pcisco_secure_password rag_assistant -e "TRUNCATE TABLE chunks;"

docker exec -it cisco_rag_ai python indexing_pipeline.py && docker restart cisco_rag_ai

Mở Cisco RAG Assistant - AI Engine: http://localhost:8008/docs
Chat thuần LLM (không có RAG): http://localhost:8008/direct-chat
Chạy tra cứu chunk: C:\Users\Admin\Desktop\RAG_ASSTANT\ai-engine\chunk_viewer.html

Cách khắc phục để IDE hết báo đỏ
Chọn 1 trong 2 cách dưới đây:

Cách 1: Copy node_modules từ Docker ra máy thật (Khuyên dùng - Không cần cài Node.js trên máy)
Chạy lệnh sau tại thư mục gốc RAG_ASSISTANT để lấy toàn bộ node_modules mà container đã cài đặt ra thư mục backend trên Windows:

DOS
docker exec cisco_rag_backend sh -c "find /app/node_modules -type l -delete"
docker cp cisco_rag_backend:/app/node_modules ./backend/

Sau khi copy xong:

Nhấn tổ hợp phím Ctrl + Shift + P trong IDE.

Gõ tìm kiếm: TypeScript: Restart TS Server rồi nhấn Enter.


Test api: docker exec cisco_rag_backend npm run test:api



Vấn đề: Tiêu đề của đoạn chunk là không được chính xác tuyệt đối. Có file như quan_tri_mang.pdf thì lấy tiêu đề có tỉ lệ đúng khá tốt, còn các file khác thì có lúc đúng lúc sai. Vấn đề này là do phần đọc file và xác định cấu trúc file pdf. Cụ thể nằm trong file chunking_pipeline.py và indexing_pipeline.py


Vấn đề áp dụng cho cả 2 loại phiên (cấu hình và troubleshooting): Đối với các câu tra cứu liên quan đến lĩnh vực công nghệ thông tin hoặc các ngành gần với mạng máy tính,...Trường hợp này thường sẽ bị trả lời các câu trả lời không đủ thông tin, lý do là câu hỏi không thực sự phù hợp với kiến thức trong kho tri thức.
Biểu hiện là: Vẫn tìm thấy các vector tương đồng, vẫn trích nguồn tài liệu như bình thường, nhưng các phần dữ liệu cần thiết để hiển thị thì không có theo format của phiên cấu hình.
Ví dụ người dùng hỏi: 
câu 1: xây dựng 1 website cần làm gì, Hệ thống vẫn đưa ra câu trả lời, tuy nhiên không đủ dữ liệu, vẫn đưa ra nguồn Quản trị mạng.pdf, Trang: 84.
câu 2: RSA là gì, thuộc phần nào trong môn an toàn và bảo mật thông tin. Hệ thống vẫn đưa ra câu trả lời, vẫn trích đủ 3 nguồn tài liệu với độ tương đồng rất cao. Tuy nhiên thì câu trả lời của hệ thống không có nội dung.
Theo tao sẽ đề xuất hướng xử lý gồm 2 pha:
Pha 1: Xác định, phân loại chính xác lĩnh vực, mong muốn mà người dùng muốn hỏi? Sẽ gồm 3 loại: Lĩnh vực khác biệt (đã làm rất tốt), lĩnh vực khác xa (thuộc công nghệ thông tin nhưng không liên quan đến mạng, chưa làm tốt, giồng như câu hỏi về RSA bên trên), lĩnh vực gần (có liên quan 1 chút, hoặc tìm thấy 1 chút trong tài liệu, đây là loại dễ nhầm nhất, và đang xử lý chưa tốt)

Pha 2: Kiểm tra xem nguồn tài liệu có chứa các thông tin cần hiển thị không. Sẽ gồm các loại sau: Không chứa dữ liệu theo format cần hiển thị ( bất kỳ pha 1 xác định lĩnh vực gì thì đều fallback luôn), Chứa ít dữ liệu theo format hiển thị (nếu pha 1 xác định ra lĩnh vực gần thì chỉ hiện thị các phần có dữ liệu, phần không có dữ liệu thì không hiển thị, lúc này, lúc này không cần tuân theo format mà có gì thì trả lời cái đấy; pha 1 xác định ra lĩnh vực khác biệt hoặc lĩnh vực xa thì fallback luôn).

Về format trả lời: Chỉ sử dụng khi pha 1 xác định được người dùng có mong muốn tra cứu cấu hình (đừng bắt vào chữ "cấu hình" mà hãy hiểu ý đồ của câu hỏi), còn các trường hợp khác thì trả lời nhưng bình thường (tức là có dữ liệu gì thì trả lời cái đó nhưng phải theo trình tự dễ nhìn và logic).


Có 1 vấn đề phiên cấu hình:
hiện tại nó chỉ trả lời cho 1 câu hỏi độc lập;
ví dụ:
câu 1: cấu hình vlan
câu 2: chi tiết hơn được không
Thì khi này nó không trả lời được câu 2 do không xác định được lĩnh vực. Vậy nên cần cho AI đọc lịch sử chat của 3 lần trước để nó hiểu (AI phải biết được là câu hỏi hiện tại có liên quan gì đến các lịch sử hỏi đáp trước đấy không). Chứ nếu chỉ trả lời 1 câu hỏi không có sự liên kết với câu đằng trước thì không ổn.


Vấn đề phiên troubleshooting:
Đặc thù của phiên này là cho phép suy đoán, vì không phải lúc nào cũng có trong tài liệu. Bản chất nó là sự cố mà. Dựa vào kiến thức để đưa ra suy đoán hướng giải quyết.

Pha 1:
Bước 1 - Người dùng mô tả triệu chứng: Kỹ sư mạng nhập các biểu hiện bất thường quan sát được trên hệ thống.
Bước 2 – Hệ thống phân tích và phân loại lỗi: Trợ lý bóc tách các thực thể mạng, ánh xạ vào mô hình tham chiếu OSI/TCP-IP để xác định phân vùng sự cố thuộc tầng liên kết dữ liệu L2 (VLAN, Trunking), tầng mạng L3 (Routing, OSPF, NAT), hay tầng dịch vụ ứng dụng hạ tầng (DHCP, DNS).
Pha 2:
Bước 3 - Hệ thống yêu cầu thông tin bổ sung: Nhận diện các dữ kiện còn thiếu, AI chủ động đặt các câu hỏi khoanh vùng như loại thiết bị, dải IP cấp phát hoặc sơ đồ kết nối vật lý nhằm thu hẹp phạm vi nghi vấn.
Bước 4 - Hệ thống hướng dẫn lệnh kiểm tra: Hệ thống trích xuất từ kho tri thức RAG và cung cấp chính xác các lệnh kiểm tra trạng thái không gây gián đoạn dịch vụ. 
Pha 3:
Bước 5 - Hệ thống phân tích và xác định nguyên nhân gốc rễ: Sau khi người dùng cung cấp kết quả đầu ra (output) của câu lệnh kiểm tra, AI so khớp với các chỉ số lỗi điển hình trong cơ sở tri thức để chỉ ra nguyên nhân cụ thể gây lỗi. 
Bước 6 - Hệ thống đề xuất danh sách phương án khắc phục: Thay vì chỉ đưa ra một khối văn bản chỉ dẫn chung chung, hệ thống xây dựng một danh sách các hành động khắc phục cụ thể được sắp xếp theo mức độ ưu tiên từ ít xâm lấn đến can thiệp sâu, kèm câu lệnh CLI và kịch bản hoàn tác cho từng hành động.
Pha 4:
Bước 7 - Người dùng tích chọn phương án đã thực hiện và nhập kết quả phản hồi:
•	Giao diện cung cấp bảng checklist tương tác trực tiếp tương ứng với danh sách phương án AI đã đề xuất ở Bước 6. Người dùng thực tế đã can thiệp vào thiết bị phương án nào sẽ tích chọn vào phương án đó.
•	Bên cạnh mỗi mục tích chọn là ô nhập liệu (Text Field) để người dùng dán kết quả kiểm tra hoặc mô tả hiện trạng sau thao tác.
•	Giá trị kỹ thuật: Cơ chế này giúp hệ thống nắm chắc tình trạng thao tác thực tế tại hiện trường, ghi nhận chính xác các phương án đã thử nghiệm nhưng không hiệu quả để loại trừ khỏi không gian chẩn đoán, triệt tiêu hoàn toàn rủi ro thao tác lan man hoặc sửa đi sửa lại một lỗi nhiều lần mà không đem lại kết quả. Khi lỗi chưa được giải quyết dứt điểm, hệ thống sẽ dựa trực tiếp vào các mục đã bị loại trừ này để chuyển hướng sang giả định lỗi tiếp theo.


Hiện tại hệ thống đang chặn suy đoán đối với phiên troubleshooting.



LÀM SẠCH HỆ THỐNG:
Đi từ tổng thể đến chi tiết.
Về hiển thị:
1. Xác định lại các màu chủ đạo (cho cả 2 chế độ) cho đẹp hơn, hài hòa hơn. Màu header, footer, màu nền, màu chữ, màu icon, ...

2. Xác định lại phông chữ, cỡ chứ, kiểu chữ sao cho đẹp và phù hợp.

3. Bố cục resposive. Hiển thị tốt trên máy tính, ipad, điện thoại.

Về từng trang:
1. Trang đăng nhập: Giao diện đơn điệu quá, Cho form đăng nhập/đăng ký sang bên phải, bên trái để hiện logo/icon to đùng để làm điểm nhấn.

2. Trang chat: Phần lịch sử phiên hội thoại ở chế độ sáng bị mờ, khó nhìn, chỗ +Phiên mới đừng tô nền. Phần ô nhập, hiện tại mới hiện thị 1 dòng, hãy cho lên tối đa có chiều cao 3 dòng, nếu nhiều quá thì hiển thị thanh croll nhỏ nhỏ trong ô input đó luôn.

3. Trang documents: Bỏ dòng n = +0 trang đầu đã xóa; Không tô nền ở tiêu đề

4. Trang admin: Không tô nền ở tiêu đề, chỉ hiển thị các tài liệu hiện có trong hệ thống; có nút xem chi tiết ở từng đánh giá trong top 10; Phần quan lý người dùng cho thêm ô search để tìm kiếm user cho nhanh.