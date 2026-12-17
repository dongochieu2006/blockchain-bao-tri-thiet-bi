# Sổ bảo trì thiết bị — xác nhận giao dịch bằng MetaMask

Phiên bản này giữ sổ nghiệp vụ và dữ liệu mẫu trên trình duyệt. Khi ghi một **phiếu mới**, MetaMask yêu cầu xác nhận giao dịch gửi mã băm phiếu tới hợp đồng `ReceiptAnchor` trên Hardhat Localhost. Dữ liệu chi tiết, kho và nhân sự vẫn lưu ở trình duyệt; các phiếu mẫu cũ không tự có bằng chứng trên Hardhat.

## Chuẩn bị

- Node.js 22, Visual Studio Code, tiện ích Live Server và tiện ích MetaMask.
- Chỉ sử dụng tài khoản thử của Hardhat và mạng cục bộ. Không nhập seed phrase hay khóa ví thật vào ứng dụng.

## Chạy trên Windows

1. Giải nén dự án và mở thư mục trong VS Code.
2. Mở Terminal trong VS Code, chạy `npm ci` (lần đầu cần Internet).
3. Chạy `npm run node` và để cửa sổ terminal này mở. Mạng Hardhat chạy tại `http://127.0.0.1:8545`, chain ID `31337`.
4. Mở **terminal thứ hai** trong cùng thư mục, chạy `npm run deploy`. Lệnh triển khai hợp đồng thử và tự cập nhật `chain-config.js`.
5. Trong MetaMask, thêm hoặc chọn mạng Hardhat Localhost với RPC URL `http://127.0.0.1:8545`, chain ID `31337`, ký hiệu `ETH`. Chọn một tài khoản thử được Hardhat cấp ETH thử. Nếu cần nhập tài khoản thử, sử dụng một tài khoản do chính terminal Hardhat hiển thị, tuyệt đối không dùng ví chứa tài sản thật.
6. Trong VS Code, bấm chuột phải `index.html` → **Open with Live Server**. Mở trang bằng trình duyệt có tiện ích MetaMask và kết nối ví.
7. Vào **Phiếu bảo trì → Thêm phiếu**, điền thông tin và bấm **Ghi phiếu**. MetaMask sẽ hiện yêu cầu giao dịch. Kiểm tra mạng là Hardhat Localhost rồi xác nhận. Khi giao dịch thành công, phiếu hiển thị mã giao dịch và mã băm.

### Tự cấp ETH thử cho tài khoản đang dùng (tùy chọn)

Nếu dùng tài khoản MetaMask riêng thay vì tài khoản mẫu Hardhat, tạo tệp `.hardhat-local-wallet.json` trong thư mục dự án, thay địa chỉ ví mẫu bằng **địa chỉ công khai** của tài khoản đó:

```json
{"address":"0x0000000000000000000000000000000000000001"}
```

Khi chạy `npm run deploy`, chương trình kiểm tra node Hardhat tại localhost, rồi cấp 1 ETH thử nếu số dư tài khoản dưới 0,01 ETH. Tệp này được bỏ qua khi tải lên GitHub. Không đưa khóa riêng hoặc cụm từ khôi phục vào tệp. Đây là ETH thử, không có giá trị thật. Nếu khởi động lại node, số dư và bằng chứng của phiên cũ bị xóa; cần triển khai lại.

Nếu từ chối trong MetaMask, phiếu và kho không thay đổi. Nếu mất kết nối sau khi gửi, dùng **Khôi phục phiếu chờ**. Ứng dụng sẽ yêu cầu kết nối lại ví nếu cần; phải chọn đúng tài khoản đã tạo yêu cầu. Trước khi thử lại, kiểm tra trạng thái giao dịch trong ví. Phiếu chờ là dữ liệu của yêu cầu trước, không nhất thiết trùng với nội dung đang nhập trong biểu mẫu.

## Xử lý các lỗi thường gặp

- **Không đủ phí mạng hoặc nút xác nhận bị khóa:** kiểm tra đúng mạng Hardhat Localhost và số dư ETH thử của đúng tài khoản. Các tài khoản thử do Hardhat tạo đã được cấp sẵn ETH trên mạng thử. Nếu dùng tài khoản khác, tài khoản đó cần được cấp ETH thử trong cùng phiên mạng; không mua hay gửi ETH thật để chạy bài thực hành.
- **Nonce too high / too low:** sau khi khởi động lại node, mạng thử bắt đầu lại nhưng MetaMask có thể vẫn nhớ nonce cũ. Xem trạng thái giao dịch trong MetaMask trước, rồi khôi phục phiếu chờ. Nếu thông báo của ứng dụng nêu nonce mạng đang chờ, đối chiếu và dùng chức năng sửa nonce của MetaMask cho giao dịch đó trên Hardhat Localhost. Không đặt cố định một số nonce cho các giao dịch khác. Hướng dẫn của MetaMask: https://support.metamask.com/configure/transactions/how-to-customize-a-transaction-nonce/
- Nếu giao dịch từ phiên node cũ không còn tìm thấy, không thể tự coi đó là giao dịch mới thành công. Cần đối chiếu phiếu và giao dịch trước khi thực hiện tiếp. Không xóa dữ liệu trình duyệt để xử lý phiếu chờ.

## Giới hạn của bản thử

- Node Hardhat chỉ chạy trên máy của bạn và dữ liệu mạng bị mất khi dừng node. Sau khi khởi động lại, chạy lại `npm run deploy` và tải lại trang; bằng chứng của phiên mạng trước không còn trong node mới.
- Sổ và phiếu mẫu lưu trong localStorage theo địa chỉ/cổng Live Server; chúng không tự xuất hiện trên thiết bị khác. Giữ cùng địa chỉ Live Server để tiếp tục xem dữ liệu cũ.
- Hợp đồng `ReceiptAnchor` là bản thử không có phân quyền theo người dùng. Địa chỉ ví gửi giao dịch được ghi lại, nhưng chưa xác thực danh tính ngoài đời và chưa thay thế hệ thống quản trị nhiều người.
- Ký phiếu bằng chữ ký EIP-712 là một thao tác riêng với giao dịch ghi bằng chứng. Phí gas trong Hardhat là ETH thử, không phải ETH thật.

## Kiểm thử

Chạy `npm test` để kiểm tra ghi thành công, ví từ chối, khôi phục, sai mạng, trùng mã phiếu, thông báo nonce, kết nối lại ví và cấp ETH thử có giới hạn. Kết quả mô phỏng không thay thế việc tự kiểm tra với tiện ích MetaMask thật.
