-- Dữ liệu giả lập cho DB development, chạy SAU khi server khởi tạo schema.
-- mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u root < Database/seed_demo.sql
-- Chỉ dùng tài khoản phát triển đã cấu hình; không tạo cấu hình nhận tiền hay gửi email.
USE quanly_nhatro;
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Dấu khởi tạo nội bộ, không gắn mã seed vào dữ liệu nghiệp vụ.
CREATE TABLE IF NOT EXISTS development_seed_state (
    id TINYINT PRIMARY KEY,
    ap_dung_luc DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (id=1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP PROCEDURE IF EXISTS quanlytro_seed_development;
DELIMITER $$
CREATE PROCEDURE quanlytro_seed_development()
seeder: BEGIN
    DECLARE v_owner, v_manager, v_reception, v_staff, v_tenant INT;
    DECLARE v_a, v_b, v_reverse, v_assigned INT;
    DECLARE v_101, v_102, v_201, v_b101, v_b102, v_contract, v_booking INT;
    DECLARE v_suspended TINYINT;
    DECLARE v_month, v_start, v_period DATE;
    DECLARE v_i, v_j, v_room, v_site INT;
    DECLARE v_price BIGINT;
    DECLARE v_cccd CHAR(12);
    DECLARE v_phone VARCHAR(15);
    DECLARE v_name VARCHAR(100);
    DECLARE v_room_name VARCHAR(20);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;
    IF EXISTS (SELECT 1 FROM information_schema.tables
        WHERE table_schema=DATABASE() AND table_name='demo_seed_version')
        AND NOT EXISTS (SELECT 1 FROM development_seed_state WHERE id=1) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Đã có seed cũ; cần kiểm tra và chuyển đổi riêng, không nạp chồng.';
    END IF;
    INSERT IGNORE INTO development_seed_state (id) VALUES (1);
    IF ROW_COUNT() = 0 THEN
        COMMIT;
        LEAVE seeder;
    END IF;

    SELECT id INTO v_owner FROM tai_khoan WHERE ten_dang_nhap='chutro' AND vai_tro='ChuTro' AND bi_khoa=0 FOR UPDATE;
    SELECT id,khu_tro_id INTO v_manager,v_a FROM tai_khoan WHERE ten_dang_nhap='quanly' AND vai_tro='QuanLy' AND bi_khoa=0 FOR UPDATE;
    SELECT id INTO v_reception FROM tai_khoan WHERE ten_dang_nhap='letan' AND vai_tro='LeTan' AND bi_khoa=0 FOR UPDATE;
    SELECT id INTO v_staff FROM tai_khoan WHERE ten_dang_nhap='nhanvien' AND vai_tro='NhanVien' AND bi_khoa=0 FOR UPDATE;
    IF v_owner IS NULL OR v_manager IS NULL OR v_reception IS NULL OR v_staff IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Thiếu tài khoản demo đúng vai trò; không tự tạo hay thay mật khẩu.';
    END IF;

    IF (SELECT COUNT(*) FROM khu_tro WHERE quan_ly_tai_khoan_id=v_manager) > 1 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Quản lý đang liên kết nhiều khu; dừng seed để tránh đổi phân công.';
    END IF;
    SELECT id INTO v_reverse FROM khu_tro WHERE quan_ly_tai_khoan_id=v_manager FOR UPDATE;
    IF v_a IS NOT NULL AND v_reverse IS NOT NULL AND v_a<>v_reverse THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Hai chiều phân công quản lý mâu thuẫn; không tự chọn khu thay thế.';
    END IF;
    SET v_a=COALESCE(v_a,v_reverse);
    IF v_a IS NULL THEN
        IF EXISTS (SELECT 1 FROM khu_tro WHERE ten_khu_tro='Nhà trọ An Cư') THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Tên nhà trọ An Cư đã tồn tại nhưng chưa có dấu khởi tạo; không ghi chồng.';
        END IF;
        INSERT INTO khu_tro (ten_khu_tro,dia_chi)
        VALUES ('Nhà trọ An Cư','Lô 12, đường số 3, khu dân cư An Cư, Đà Nẵng');
        SET v_a=LAST_INSERT_ID();
    END IF;
    SELECT quan_ly_tai_khoan_id,bi_ngung_hoat_dong INTO v_assigned,v_suspended FROM khu_tro WHERE id=v_a FOR UPDATE;
    IF v_suspended<>0 OR (v_assigned IS NOT NULL AND v_assigned<>v_manager)
        OR EXISTS (SELECT 1 FROM tai_khoan WHERE khu_tro_id=v_a AND id<>v_manager) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Khu đã ngừng hoạt động hoặc có quản lý khác; giữ nguyên và dừng seed.';
    END IF;
    -- Chỉ bổ sung phía còn thiếu, không chuyển khu hoặc thay người quản lý.
    UPDATE khu_tro SET quan_ly_tai_khoan_id=v_manager WHERE id=v_a AND quan_ly_tai_khoan_id IS NULL;
    UPDATE tai_khoan SET khu_tro_id=v_a WHERE id=v_manager AND khu_tro_id IS NULL;

    IF EXISTS (SELECT 1 FROM khu_tro WHERE ten_khu_tro='Nhà trọ Bình An') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Tên nhà trọ Bình An đã tồn tại nhưng chưa có dấu khởi tạo; không ghi chồng.';
    END IF;
    INSERT INTO khu_tro (ten_khu_tro,dia_chi)
    VALUES ('Nhà trọ Bình An','Lô 24, đường số 5, khu dân cư Bình An, Đà Nẵng');
    SET v_b=LAST_INSERT_ID();

    -- UNIQUE (khu_tro_id,so_phong) chặn trùng trong khu; số phòng được lặp ở khu khác.
    INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da,trang_thai,mo_ta) VALUES
        (v_a,'101',2500000,2,'Trong','Phòng 22 m², gác lửng; có bếp và chỗ để xe.'),
        (v_a,'102',2700000,3,'Trong','Phòng 25 m², có cửa sổ; sẵn sàng xem phòng.'),
        (v_a,'201',2400000,2,'BaoTri','Đang kiểm tra điện, chưa nhận khách.'),
        (v_b,'101',2600000,2,'Trong','Phòng 24 m², bếp riêng.'),
        (v_b,'102',2800000,3,'Trong','Phòng 27 m², có ban công.'),
        (v_b,'201',2900000,3,'Trong','Phòng 28 m², khu phơi chung.');
    SELECT id INTO v_101 FROM phong WHERE khu_tro_id=v_a AND so_phong='101';
    SELECT id INTO v_102 FROM phong WHERE khu_tro_id=v_a AND so_phong='102';
    SELECT id INTO v_201 FROM phong WHERE khu_tro_id=v_a AND so_phong='201';
    SELECT id INTO v_b101 FROM phong WHERE khu_tro_id=v_b AND so_phong='101';
    SELECT id INTO v_b102 FROM phong WHERE khu_tro_id=v_b AND so_phong='102';
    SET v_month=CAST(DATE_FORMAT(CURDATE(),'%Y-%m-01') AS DATE);
    SET v_start=v_month - INTERVAL 2 MONTH;

    IF NOT EXISTS (SELECT 1 FROM tai_khoan t JOIN ho_so_khach_thue h ON h.tai_khoan_id=t.id
        WHERE t.ten_dang_nhap='100000000001' AND t.vai_tro='KhachThue'
          AND t.bi_khoa=0 AND h.cccd=t.ten_dang_nhap) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Thiếu hồ sơ khách thuê phát triển hợp lệ; không tiếp tục tạo dữ liệu.';
    END IF;

    -- Chỉ dùng khách demo sẵn có và chưa có phòng/giao dịch đang tiếp diễn.
    SELECT t.id INTO v_tenant FROM tai_khoan t JOIN ho_so_khach_thue h ON h.tai_khoan_id=t.id
    WHERE t.ten_dang_nhap='100000000001' AND t.vai_tro='KhachThue' AND t.bi_khoa=0
        AND h.cccd=t.ten_dang_nhap AND h.phong_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM hop_dong d WHERE d.nguoi_dai_dien_id=t.id AND d.trang_thai IN ('HieuLuc','ChoNhanPhong'))
        AND NOT EXISTS (SELECT 1 FROM dat_lich_xem_phong b WHERE b.tai_khoan_id=t.id)
    FOR UPDATE;
    IF v_tenant IS NOT NULL THEN
        UPDATE ho_so_khach_thue SET email='tenant@example.test' WHERE tai_khoan_id=v_tenant AND email IS NULL;
        INSERT INTO dat_lich_xem_phong
            (phong_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,tao_luc,tai_khoan_id,chuyen_thue_luc,xac_nhan_boi,email)
        SELECT v_101,t.ho_ten,h.so_dien_thoai,v_start-INTERVAL 7 DAY+INTERVAL 10 HOUR,'HoanThanh',
            v_start-INTERVAL 8 DAY,v_tenant,v_start-INTERVAL 7 DAY+INTERVAL 12 HOUR,v_reception,h.email
        FROM tai_khoan t JOIN ho_so_khach_thue h ON h.tai_khoan_id=t.id WHERE t.id=v_tenant;
        SET v_booking=LAST_INSERT_ID();
        INSERT INTO lich_kiem_tra (phong_id,dat_lich_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,nhan_vien_id,ket_qua)
        SELECT phong_id,id,ho_ten,so_dien_thoai,thoi_gian,'HoanThanh',v_staff,
            'Đã xem thực tế, kiểm tra thiết bị; khách đồng ý thuê.' FROM dat_lich_xem_phong WHERE id=v_booking;
        INSERT INTO hop_dong
            (phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,tien_coc,trang_thai,ghi_chu,ngay_tao,dat_lich_id)
        VALUES (v_101,v_tenant,v_start,v_start+INTERVAL 1 YEAR,2500000,2500000,'HieuLuc',
            'Đã bàn giao phòng và kiểm kê thiết bị.',v_start-INTERVAL 6 DAY,v_booking);
        SET v_contract=LAST_INSERT_ID();
        INSERT INTO hop_dong_dieu_khoan
            (hop_dong_id,phien_ban,noi_dung,nguoi_gui_id,gui_luc,han_phan_hoi,phan_hoi,phan_hoi_boi,phan_hoi_luc)
        VALUES (v_contract,1,'Thuê 12 tháng, 2.500.000 đồng/tháng; cọc 2.500.000 đồng. Điện 3.500 đồng/kWh, nước 15.000 đồng/m³, vệ sinh 30.000 đồng/tháng.',
            v_owner,v_start-INTERVAL 6 DAY+INTERVAL 9 HOUR,v_start+INTERVAL 1 DAY,
            'DongY',v_tenant,v_start-INTERVAL 6 DAY+INTERVAL 12 HOUR);
        INSERT INTO hop_dong_tien_coc (hop_dong_id,so_tien,ghi_nhan_boi,ghi_nhan_luc)
        VALUES (v_contract,2500000,v_owner,v_start-INTERVAL 5 DAY+INTERVAL 10 HOUR);
        INSERT INTO ma_nhan_phong (hop_dong_id,da_su_dung,ngay_tao)
        VALUES (v_contract,1,v_start-INTERVAL 5 DAY+INTERVAL 11 HOUR);
        UPDATE phong SET trang_thai='DaThue' WHERE id=v_101;
        UPDATE ho_so_khach_thue SET phong_id=v_101 WHERE tai_khoan_id=v_tenant;
        INSERT INTO lich_su_cu_tru (tai_khoan_khach_id,phong_id,khu_tro_id,loai_bien_dong,ghi_chu,nguoi_thuc_hien_id,thoi_diem)
        VALUES (v_tenant,v_101,v_a,'NhanPhong','Đã bàn giao sau đồng ý điều khoản và đủ cọc.',v_tenant,v_start+INTERVAL 14 HOUR);

        INSERT INTO chi_so_dien_nuoc
            (phong_id,ky_cuoc,dien_cu,dien_moi,nuoc_cu,nuoc_moi,gia_dien,gia_nuoc,hinh_thuc_nuoc,ghi_chu,ngay_ghi)
        VALUES (v_101,DATE_FORMAT(v_start,'%Y-%m'),1200,1292,120,124,3500,15000,'Khoi','Chỉ số chốt cuối kỳ.',v_start+INTERVAL 1 MONTH),
            (v_101,DATE_FORMAT(v_start+INTERVAL 1 MONTH,'%Y-%m'),1292,1394,124,129,3500,15000,'Khoi','Chỉ số kế tiếp liên tục.',v_month);
        INSERT INTO hoa_don
            (phong_id,ky_cuoc,tien_phong,tien_dien,tien_nuoc,phi_khac,tong_tien,trang_thai,ngay_dong,nguoi_thu_id,phuong_thuc_thu,ghi_chu)
        VALUES (v_101,DATE_FORMAT(v_start,'%Y-%m'),2500000,322000,60000,30000,2912000,'DaThu',v_start+INTERVAL 1 MONTH+INTERVAL 3 DAY,v_reception,'TienMat',
                'Vệ sinh 30.000 đồng; đã thu tiền mặt.'),
            (v_101,DATE_FORMAT(v_start+INTERVAL 1 MONTH,'%Y-%m'),2500000,357000,75000,30000,2962000,'ChuaThu',NULL,NULL,NULL,
                'Vệ sinh 30.000 đồng; chờ thanh toán.');
    END IF;

    -- Lịch xem phòng minh họa dùng thông tin liên hệ giả lập thuộc miền .test.
    INSERT INTO dat_lich_xem_phong (phong_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,email) VALUES
        (v_102,'Nguyễn Minh Anh','0912345601',CURDATE()+INTERVAL 1 DAY+INTERVAL 14 HOUR,'ChoDuyet','minhanh@example.test'),
        (v_b101,'Trần Hoài Nam','0912345602',CURDATE()+INTERVAL 2 DAY+INTERVAL 10 HOUR,'DaDuyet','hoainam@example.test');
    INSERT INTO lich_kiem_tra (phong_id,dat_lich_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,nhan_vien_id)
    SELECT phong_id,id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,IF(phong_id=v_b101,v_staff,NULL)
    FROM dat_lich_xem_phong WHERE phong_id IN (v_102,v_b101);

    INSERT INTO su_co (phong_id,nguoi_bao_cao_id,muc_do,trang_thai,mo_ta,ket_qua,tao_luc,xu_ly_xong_luc) VALUES
        (IF(v_tenant IS NULL,v_102,v_101),COALESCE(v_tenant,v_manager),'Cao','DangXuLy',
            'Nước rò tại khớp nối dưới bồn rửa, đã khóa van nhánh.',
            'Đã tiếp nhận, hẹn thợ thay khớp nối trong ngày.',NOW()-INTERVAL 1 DAY,NULL),
        (v_201,v_manager,'TrungBinh','Moi','Ổ cắm có dấu hiệu lỏng; phòng đã tạm ngừng đón khách để kiểm tra.',NULL,NOW()-INTERVAL 2 HOUR,NULL),
        (v_102,v_manager,'Thap','DaXuLy','Bản lề cửa phát tiếng kêu khi mở.',
            'Đã siết vít, tra dầu và kiểm tra đóng mở bình thường.',NOW()-INTERVAL 3 DAY,NOW()-INTERVAL 2 DAY);
    INSERT INTO de_xuat (loai,noi_dung,nguoi_gui_id,khu_tro_id,trang_thai,nguoi_duyet_id,phan_hoi,tao_luc) VALUES
        ('SuaChuaLon','Kiểm tra và thay cụm ổ cắm 201; dự toán 450.000 đồng, chờ chủ trọ phê duyệt trước khi thuê thợ.',
            v_manager,v_a,'ChoDuyet',NULL,NULL,NOW()-INTERVAL 2 HOUR),
        ('MuaSam','Bổ sung hai đèn sạc tại hành lang; dự toán 600.000 đồng, chưa đặt mua.',
            v_manager,v_a,'DaDuyet',v_owner,'Đồng ý dự toán; lấy hóa đơn khi mua, chưa ghi nhận chi tiền.',NOW()-INTERVAL 2 DAY),
        ('SuaGia','Đề nghị điều chỉnh giá 102 cho khách thuê mới; không thay đổi hợp đồng đang hiệu lực.',
            v_manager,v_a,'TuChoi',v_owner,'Giữ giá niêm yết hiện tại; chưa điều chỉnh.',NOW()-INTERVAL 4 DAY);
    SET v_month=CAST(DATE_FORMAT(CURDATE(),'%Y-%m-01') AS DATE);
    SET v_i=1;
    WHILE v_i<=24 DO
        SET v_site=IF(MOD(v_i,2)=1,v_a,v_b);
        SET v_room_name=CAST(201+CEILING(v_i/2) AS CHAR);
        SET v_price=IF(MOD(v_i,2)=1,2300000+MOD(v_i DIV 2,3)*100000,2500000+MOD(v_i DIV 2,3)*100000);
        INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da,trang_thai,mo_ta)
        VALUES (v_site,v_room_name,v_price,3,IF(v_i IN (11,23),'BaoTri','Trong'),
            'Phòng 25 m², có cửa sổ, bếp riêng và chỗ để xe.');
        SET v_room=LAST_INSERT_ID();

        IF v_i<=6 THEN
            SET v_start=IF(v_i=6,CURDATE()+INTERVAL 5 DAY,v_month-INTERVAL 6 MONTH);
            SET v_cccd=CONCAT('90000000000',v_i);
            SET v_phone=CONCAT('090000020',v_i);
            SET v_name=ELT(v_i,'Nguyễn Thị Mai','Trần Văn Hùng','Lê Thị Thu','Phạm Quốc Bảo','Hoàng Thị Lan','Võ Minh Tuấn');
            -- Trùng danh tính thì rollback, không nhận nhầm tài khoản đã có và không đổi mật khẩu.
            IF EXISTS (SELECT 1 FROM tai_khoan WHERE ten_dang_nhap=v_cccd)
                OR EXISTS (SELECT 1 FROM ho_so_khach_thue WHERE cccd=v_cccd) THEN
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Đã tồn tại tài khoản hoặc hồ sơ thuê trùng dữ liệu; giữ nguyên và dừng seed.';
            END IF;
            INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,ngay_tao)
            SELECT v_cccd,mat_khau_hash,v_name,'KhachThue',v_start-INTERVAL 9 DAY
            FROM tai_khoan WHERE ten_dang_nhap='100000000001' AND vai_tro='KhachThue';
            SET v_tenant=LAST_INSERT_ID();
            INSERT INTO ho_so_khach_thue (tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan,phong_id,da_dang_ky_tam_tru,ngay_tao,email)
            VALUES (v_tenant,v_cccd,DATE_ADD('1995-01-15',INTERVAL v_i MONTH),v_phone,
                ELT(v_i,'Quảng Nam','Đà Nẵng','Quảng Ngãi','Huế','Bình Định','Quảng Nam'),
                IF(v_i<6,v_room,NULL),0,v_start-INTERVAL 9 DAY,CONCAT('tenant',v_i,'@example.test'));
            INSERT INTO dat_lich_xem_phong
                (phong_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,tao_luc,tai_khoan_id,chuyen_thue_luc,xac_nhan_boi,so_nguoi,email)
            VALUES (v_room,v_name,v_phone,v_start-INTERVAL 7 DAY+INTERVAL 10 HOUR,'HoanThanh',
                v_start-INTERVAL 8 DAY,v_tenant,v_start-INTERVAL 7 DAY+INTERVAL 12 HOUR,v_reception,IF(v_i<6,1,2),CONCAT('tenant',v_i,'@example.test'));
            SET v_booking=LAST_INSERT_ID();
            INSERT INTO lich_kiem_tra (phong_id,dat_lich_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,nhan_vien_id,ket_qua)
            VALUES (v_room,v_booking,v_name,v_phone,v_start-INTERVAL 7 DAY+INTERVAL 10 HOUR,
                'HoanThanh',v_staff,'Đã xem phòng, đối chiếu CCCD và đồng ý thuê.');
            INSERT INTO hop_dong
                (phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,tien_coc,trang_thai,ghi_chu,ngay_tao,dat_lich_id,so_nguoi)
            VALUES (v_room,v_tenant,v_start,v_start+INTERVAL 1 YEAR,v_price,v_price,IF(v_i<6,'HieuLuc','ChoNhanPhong'),
                'Thuê phòng 12 tháng; thanh toán tiền thuê vào ngày 5 hằng tháng.',v_start-INTERVAL 6 DAY,v_booking,IF(v_i<6,1,2));
            SET v_contract=LAST_INSERT_ID();
            INSERT INTO hop_dong_dieu_khoan
                (hop_dong_id,phien_ban,noi_dung,nguoi_gui_id,gui_luc,han_phan_hoi,phan_hoi,phan_hoi_boi,phan_hoi_luc)
            VALUES (v_contract,1,CONCAT('Giá thuê ',v_price,' đồng/tháng; cọc ',v_price,
                ' đồng; số người ',IF(v_i<6,1,2),'; điện 3.500 đồng/kWh, nước 15.000 đồng/m³, vệ sinh 30.000 đồng/tháng.'),
                v_owner,v_start-INTERVAL 6 DAY+INTERVAL 9 HOUR,v_start+INTERVAL 1 DAY,
                IF(v_i<6,'DongY',NULL),IF(v_i<6,v_tenant,NULL),IF(v_i<6,v_start-INTERVAL 6 DAY+INTERVAL 12 HOUR,NULL));
            IF v_i<6 THEN
                INSERT INTO hop_dong_tien_coc (hop_dong_id,so_tien,ghi_nhan_boi,ghi_nhan_luc)
                VALUES (v_contract,v_price,v_owner,v_start-INTERVAL 5 DAY+INTERVAL 10 HOUR);
                INSERT INTO ma_nhan_phong (hop_dong_id,da_su_dung,ngay_tao)
                VALUES (v_contract,1,v_start+INTERVAL 14 HOUR);
                UPDATE phong SET trang_thai='DaThue' WHERE id=v_room;
                INSERT INTO lich_su_cu_tru (tai_khoan_khach_id,phong_id,khu_tro_id,loai_bien_dong,ghi_chu,nguoi_thuc_hien_id,thoi_diem)
                VALUES (v_tenant,v_room,v_site,'NhanPhong','Bàn giao sau đồng ý và đủ cọc.',v_tenant,v_start+INTERVAL 14 HOUR);

                SET v_j=0;
                WHILE v_j<6 DO
                    SET v_period=DATE_ADD(v_start,INTERVAL v_j MONTH);
                    INSERT INTO chi_so_dien_nuoc
                        (phong_id,ky_cuoc,dien_cu,dien_moi,nuoc_cu,nuoc_moi,gia_dien,gia_nuoc,hinh_thuc_nuoc,ghi_chu,ngay_ghi)
                    VALUES (v_room,DATE_FORMAT(v_period,'%Y-%m'),
                        1000+v_j*(60+v_i*5),1000+(v_j+1)*(60+v_i*5),
                        100+v_j*(3+v_i),100+(v_j+1)*(3+v_i),3500,15000,'Khoi',
                        'Chỉ số chốt liên tục theo kỳ.',v_period+INTERVAL 1 MONTH);
                    INSERT INTO hoa_don
                        (phong_id,ky_cuoc,tien_phong,tien_dien,tien_nuoc,phi_khac,tong_tien,trang_thai,ngay_dong,nguoi_thu_id,phuong_thuc_thu,ghi_chu)
                    VALUES (v_room,DATE_FORMAT(v_period,'%Y-%m'),v_price,(60+v_i*5)*3500,(3+v_i)*15000,30000,
                        v_price+(60+v_i*5)*3500+(3+v_i)*15000+30000,IF(v_j<5,'DaThu','ChuaThu'),
                        IF(v_j<5,v_period+INTERVAL 1 MONTH+INTERVAL 3 DAY,NULL),IF(v_j<5,v_reception,NULL),IF(v_j<5,'TienMat',NULL),
                        'Tiền thuê, điện nước và vệ sinh theo kỳ.');
                    SET v_j=v_j+1;
                END WHILE;
            END IF;
        END IF;
        SET v_i=v_i+1;
    END WHILE;

    SET v_i=7;
    WHILE v_i<=9 DO
        SET v_site=IF(MOD(v_i,2)=1,v_a,v_b);
        SELECT id INTO v_room FROM phong WHERE khu_tro_id=v_site AND so_phong=CAST(201+CEILING(v_i/2) AS CHAR);
        SET v_name=ELT(v_i-6,'Phan Gia Hân','Đặng Minh Khoa','Bùi Thị Hạnh');
        SET v_phone=CONCAT('090000030',v_i-6);
        INSERT INTO dat_lich_xem_phong (phong_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,so_nguoi,email)
        VALUES (v_room,v_name,v_phone,CURDATE()+INTERVAL (v_i-6) DAY+INTERVAL 14 HOUR,IF(v_i=7,'ChoDuyet','DaDuyet'),v_i-6,CONCAT('visitor',v_i-6,'@example.test'));
        SET v_booking=LAST_INSERT_ID();
        INSERT INTO lich_kiem_tra (phong_id,dat_lich_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,nhan_vien_id)
        VALUES (v_room,v_booking,v_name,v_phone,CURDATE()+INTERVAL (v_i-6) DAY+INTERVAL 14 HOUR,
            IF(v_i=7,'ChoDuyet','DaDuyet'),IF(v_i=7,NULL,v_staff));
        SET v_i=v_i+1;
    END WHILE;

    SET v_i=1;
    WHILE v_i<=5 DO
        SET v_site=IF(MOD(v_i,2)=1,v_a,v_b);
        SELECT id INTO v_room FROM phong WHERE khu_tro_id=v_site AND so_phong=CAST(201+CEILING(v_i/2) AS CHAR);
        SELECT id INTO v_tenant FROM tai_khoan WHERE ten_dang_nhap=CONCAT('90000000000',v_i);
        INSERT INTO su_co (phong_id,nguoi_bao_cao_id,muc_do,trang_thai,mo_ta,ket_qua,tao_luc,xu_ly_xong_luc)
        VALUES (v_room,v_tenant,ELT(v_i,'Thap','TrungBinh','Cao','KhanCap','TrungBinh'),
            ELT(v_i,'Moi','DangXuLy','DaXuLy','DaXuLy','Moi'),
            CONCAT(ELT(v_i,'Bản lề cửa kêu.','Vòi nước rò, đã khóa van.','Đèn phòng nhấp nháy.','Ổ cắm nóng, đã ngắt điện nhánh.','Trần thấm nước sau mưa.')),
            IF(v_i IN (3,4),'Đã thay linh kiện và kiểm tra hoạt động an toàn.',NULL),
            NOW()-INTERVAL (v_i+1) DAY,IF(v_i IN (3,4),NOW()-INTERVAL v_i DAY,NULL));
        SET v_i=v_i+1;
    END WHILE;
    INSERT INTO de_xuat (loai,noi_dung,nguoi_gui_id,khu_tro_id,trang_thai,nguoi_duyet_id,phan_hoi,tao_luc) VALUES
        ('SuaChuaLon','Sơn lại hành lang, dự toán 2.400.000 đồng; chưa chi.',v_manager,v_a,'ChoDuyet',NULL,NULL,NOW()-INTERVAL 3 HOUR),
        ('MuaSam','Hai bình chữa cháy, dự toán 900.000 đồng; chưa chi.',v_manager,v_a,'DaDuyet',v_owner,'Đồng ý dự toán, giữ hóa đơn khi mua.',NOW()-INTERVAL 2 DAY),
        ('Khac','Đổi biển số phòng; chưa thực hiện.',v_manager,v_a,'TuChoi',v_owner,'Giữ biển số hiện tại.',NOW()-INTERVAL 6 DAY);
    COMMIT;
END$$
DELIMITER ;
CALL quanlytro_seed_development();
DROP PROCEDURE quanlytro_seed_development;
SELECT 'Đã khởi tạo dữ liệu phát triển; chạy lại giữ nguyên dữ liệu đã thao tác.' AS ket_qua;
