"""Generate a readable Vietnamese PDF fixture; requires reportlab and a Unicode font."""
import os
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

font_path = os.environ.get("TV3_PDF_FONT", "C:/Windows/Fonts/times.ttf")
pdfmetrics.registerFont(TTFont("ContractFont", font_path))
folder = Path(__file__).parent / "fixtures"
folder.mkdir(exist_ok=True)
target = folder / "FAKE-C-004.pdf"
document = SimpleDocTemplate(str(target), pagesize=(210 * mm, 297 * mm),
    leftMargin=25 * mm, rightMargin=20 * mm, topMargin=20 * mm, bottomMargin=20 * mm,
    title="Hợp đồng mẫu FAKE-C-004 - Thiết kế website", author="TV3 Demo")
body = ParagraphStyle("body", fontName="ContractFont", fontSize=12, leading=17,
    alignment=TA_JUSTIFY, spaceAfter=8)
heading = ParagraphStyle("heading", parent=body, fontSize=14, leading=20, spaceBefore=10)
center = ParagraphStyle("center", parent=body, alignment=TA_CENTER)
story = []
def paragraph(text, style=body):
    story.append(Paragraph(text, style))

paragraph("DỮ LIỆU MẪU — CHỈ DÙNG KIỂM THỬ CHỨC NĂNG KÝ", center)
paragraph("HỢP ĐỒNG DỊCH VỤ THIẾT KẾ WEBSITE", ParagraphStyle("title", parent=center, fontSize=17, leading=23))
paragraph("Số hợp đồng: FAKE-C-004", center)
paragraph("Văn bản minh họa cho hai bên đọc, kiểm tra thứ tự ký và xác minh tính toàn vẹn. Không sử dụng làm giao dịch thật.")
paragraph("Điều 1. Các bên tham gia", heading)
paragraph("Bên mua: Nova An Business JSC (mã tổ chức B010). Người ký trong môi trường thử: Nguyễn Văn An; tài khoản owner@novaan.vn.")
paragraph("Nhà cung cấp: Phú Minh (mã tổ chức S015). Người ký trong môi trường thử: Vũ Thanh Hà; tài khoản supplier@phuminh.vn.")
paragraph("Điều 2. Phạm vi dịch vụ", heading)
paragraph("Nhà cung cấp thực hiện một website giới thiệu doanh nghiệp, gồm trang chủ, giới thiệu, danh sách dịch vụ và trang liên hệ. Website hiển thị phù hợp trên máy tính và điện thoại. Bộ sản phẩm bàn giao gồm mã nguồn, hướng dẫn chạy và biên bản bàn giao.")
paragraph("Các hạng mục thanh toán trực tuyến, kết nối kho hàng và hệ thống kế toán không thuộc phạm vi mẫu này. Hai bên cần thống nhất riêng trước khi bổ sung công việc.")
paragraph("Điều 3. Giá trị và tiến độ", heading)
paragraph("Giá trị hợp đồng mẫu: 1.000.000 đồng. Thời gian thực hiện minh họa từ ngày 01/11/2026 đến ngày 31/12/2026. Hợp đồng có một mốc thanh toán chiếm 100% giá trị, hạn bàn giao ngày 01/12/2026.")
paragraph("Điều 4. Hồ sơ và điều kiện thanh toán", heading)
paragraph("Đối với fixture kỹ thuật hiện tại, nhà cung cấp nộp chứng từ bàn giao theo loại DELIVERY_NOTE. Chủ hợp đồng bên mua kiểm tra và phê duyệt theo cấu hình DEFAULT. Khoản 1.000.000 đồng chỉ được xem xét chi khi các điều kiện của mốc đã đạt và không còn yếu tố chặn theo bộ luật áp dụng.")
paragraph("Việc ký hợp đồng không tự động chuyển tiền. Mọi thao tác ngân hàng hoặc chữ ký trong môi trường này đều là mô phỏng phục vụ học tập.")
paragraph("Điều 5. Trách nhiệm của các bên", heading)
paragraph("Nhà cung cấp bàn giao sản phẩm và hồ sơ đúng phạm vi đã thống nhất, phản hồi yêu cầu sửa lỗi. Bên mua cung cấp nội dung cần thiết, xem xét hồ sơ và ghi rõ lý do nếu chưa chấp thuận. Không bên nào tự ghi nhận phê duyệt thay cho bên còn lại.")
paragraph("Điều 6. Trình tự ký và bảo toàn văn bản", heading)
paragraph("Nguyễn Văn An ký lượt thứ nhất. Vũ Thanh Hà ký lượt thứ hai. Người chưa đến lượt chỉ được xem văn bản; nút ký được bật khi lượt trước hoàn tất. Mỗi chữ ký gắn với mã băm của đúng tệp PDF này. Tệp bị thay đổi phải được phát hiện và không tiếp tục ký như bản cũ.")
paragraph("Hai bên đọc nội dung trước khi bấm Ký xác nhận trên giao diện. Chữ ký mật mã và thông tin người ký được lưu trong hệ thống; bản PDF mẫu không tự chèn hình chữ ký sau mỗi lần bấm.")
paragraph("Điều 7. Xử lý thay đổi và bất đồng", heading)
paragraph("Nếu cần thay đổi nội dung sau khi ký, hai bên thực hiện quy trình thay đổi có lưu vết. Nếu có tranh chấp đối với mốc, khoản chi của mốc phải chờ xử lý theo luật. Không sửa trực tiếp quyết định hoặc nhật ký để bỏ qua điều kiện.")
paragraph("XÁC NHẬN CỦA CÁC BÊN", center)
cells = [[Paragraph("ĐẠI DIỆN BÊN MUA", center), Paragraph("ĐẠI DIỆN NHÀ CUNG CẤP", center)],
    [Paragraph("Nguyễn Văn An<br/>Lượt ký 1", center), Paragraph("Vũ Thanh Hà<br/>Lượt ký 2", center)]]
table = Table(cells, colWidths=[82 * mm, 82 * mm])
table.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 1), (-1, 1), 14)]))
story.extend([Spacer(1, 5 * mm), table])
def footer(canvas, doc):
    canvas.setFont("ContractFont", 9)
    canvas.setFillColor(colors.grey)
    canvas.drawString(25 * mm, 12 * mm, "FAKE-C-004 | Tài liệu kiểm thử, không dùng cho giao dịch thật")
    canvas.drawRightString(190 * mm, 12 * mm, str(doc.page))
document.build(story, onFirstPage=footer, onLaterPages=footer)
print(target)
