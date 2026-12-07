-- Dữ liệu giả lập cho DB development, chạy SAU khi server khởi tạo schema.
-- mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u root < Database/seed_demo.sql
-- Chỉ dùng tài khoản demo đã cấu hình; v2 dùng lại bản băm demo cho hồ sơ mẫu. Không tạo cấu hình nhận tiền.
USE quanly_nhatro;
SET NAMES utf8mb4;

-- Dấu phiên bản giúp chạy lại không ghi đè các thao tác đã thực hiện trên mẫu.
CREATE TABLE IF NOT EXISTS demo_seed_version (
    phien_ban VARCHAR(40) PRIMARY KEY,
    ap_dung_luc DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP PROCEDURE IF EXISTS quanlytro_seed_demo_v1;
DELIMITER $$
CREATE PROCEDURE quanlytro_seed_demo_v1()
seeder: BEGIN
    DECLARE v_owner, v_manager, v_reception, v_staff, v_tenant INT;
    DECLARE v_a, v_b, v_reverse, v_assigned INT;
    DECLARE v_101, v_102, v_201, v_b101, v_b102, v_contract, v_booking INT;
    DECLARE v_suspended TINYINT;
    DECLARE v_month, v_start DATE;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;
    INSERT IGNORE INTO demo_seed_version (phien_ban) VALUES ('realistic-v1');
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
        IF EXISTS (SELECT 1 FROM khu_tro WHERE ten_khu_tro='Khu A - An Cư [Mẫu]') THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Tên khu A mẫu đã có nhưng chưa được đánh dấu seed; không ghi chồng.';
        END IF;
        INSERT INTO khu_tro (ten_khu_tro,dia_chi)
        VALUES ('Khu A - An Cư [Mẫu]','Đường nội bộ số 1, khu dân cư An Cư (địa chỉ giả lập)');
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

    IF EXISTS (SELECT 1 FROM khu_tro WHERE ten_khu_tro='Khu B - Bình An [Mẫu]') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Tên khu B mẫu đã có nhưng chưa được đánh dấu seed; không ghi chồng.';
    END IF;
    INSERT INTO khu_tro (ten_khu_tro,dia_chi)
    VALUES ('Khu B - Bình An [Mẫu]','Đường nội bộ số 2, khu dân cư Bình An (địa chỉ giả lập)');
    SET v_b=LAST_INSERT_ID();

    -- UNIQUE (khu_tro_id,so_phong) chặn trùng trong khu; số phòng được lặp ở khu khác.
    INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da,trang_thai,mo_ta) VALUES
        (v_a,'M101',2500000,2,'Trong','[Mẫu v1] Phòng 22 m², gác lửng; giá và tiện ích minh họa.'),
        (v_a,'M102',2700000,3,'Trong','[Mẫu v1] Phòng 25 m², có cửa sổ; sẵn sàng xem phòng.'),
        (v_a,'M201',2400000,2,'BaoTri','[Mẫu v1] Đang kiểm tra điện, chưa nhận khách.'),
        (v_b,'M101',2600000,2,'Trong','[Mẫu v1] Phòng 24 m², bếp riêng.'),
        (v_b,'M102',2800000,3,'Trong','[Mẫu v1] Phòng 27 m², có ban công.'),
        (v_b,'M201',2900000,3,'Trong','[Mẫu v1] Phòng 28 m², khu phơi chung.');
    SELECT id INTO v_101 FROM phong WHERE khu_tro_id=v_a AND so_phong='M101';
    SELECT id INTO v_102 FROM phong WHERE khu_tro_id=v_a AND so_phong='M102';
    SELECT id INTO v_201 FROM phong WHERE khu_tro_id=v_a AND so_phong='M201';
    SELECT id INTO v_b101 FROM phong WHERE khu_tro_id=v_b AND so_phong='M101';
    SELECT id INTO v_b102 FROM phong WHERE khu_tro_id=v_b AND so_phong='M102';
    SET v_month=CAST(DATE_FORMAT(CURDATE(),'%Y-%m-01') AS DATE);
    SET v_start=v_month - INTERVAL 2 MONTH;

    -- Chỉ dùng khách demo sẵn có và chưa có phòng/giao dịch đang tiếp diễn.
    SELECT t.id INTO v_tenant FROM tai_khoan t JOIN ho_so_khach_thue h ON h.tai_khoan_id=t.id
    WHERE t.ten_dang_nhap='100000000001' AND t.vai_tro='KhachThue' AND t.bi_khoa=0
        AND h.cccd=t.ten_dang_nhap AND h.phong_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM hop_dong d WHERE d.nguoi_dai_dien_id=t.id AND d.trang_thai IN ('HieuLuc','ChoNhanPhong'))
        AND NOT EXISTS (SELECT 1 FROM dat_lich_xem_phong b WHERE b.tai_khoan_id=t.id)
    FOR UPDATE;
    IF v_tenant IS NOT NULL THEN
        INSERT INTO dat_lich_xem_phong
            (phong_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,tao_luc,tai_khoan_id,chuyen_thue_luc,xac_nhan_boi)
        SELECT v_101,t.ho_ten,h.so_dien_thoai,v_start-INTERVAL 7 DAY+INTERVAL 10 HOUR,'DaDuyet',
            v_start-INTERVAL 8 DAY,v_tenant,v_start-INTERVAL 7 DAY+INTERVAL 12 HOUR,v_owner
        FROM tai_khoan t JOIN ho_so_khach_thue h ON h.tai_khoan_id=t.id WHERE t.id=v_tenant;
        SET v_booking=LAST_INSERT_ID();
        INSERT INTO lich_kiem_tra (phong_id,dat_lich_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,nhan_vien_id,ket_qua)
        SELECT phong_id,id,ho_ten,so_dien_thoai,thoi_gian,'HoanThanh',v_staff,
            '[Mẫu v1] Đã xem thực tế, kiểm tra thiết bị; khách đồng ý thuê.' FROM dat_lich_xem_phong WHERE id=v_booking;
        INSERT INTO hop_dong
            (phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,tien_coc,trang_thai,ghi_chu,ngay_tao,dat_lich_id)
        VALUES (v_101,v_tenant,v_start,v_start+INTERVAL 1 YEAR,2500000,2500000,'HieuLuc',
            '[Mẫu v1] Đã bàn giao; không phải hợp đồng pháp lý thực tế.',v_start-INTERVAL 6 DAY,v_booking);
        SET v_contract=LAST_INSERT_ID();
        INSERT INTO hop_dong_dieu_khoan
            (hop_dong_id,phien_ban,noi_dung,nguoi_gui_id,gui_luc,han_phan_hoi,phan_hoi,phan_hoi_boi,phan_hoi_luc)
        VALUES (v_contract,1,'[Mẫu v1] Thuê 12 tháng, 2.500.000 đồng/tháng; cọc 2.500.000 đồng. Điện minh họa 3.500 đồng/kWh, nước 15.000 đồng/m³, vệ sinh 30.000 đồng/tháng. Không dùng để thanh toán thực tế.',
            v_owner,v_start-INTERVAL 6 DAY+INTERVAL 9 HOUR,v_start+INTERVAL 1 DAY,
            'DongY',v_tenant,v_start-INTERVAL 6 DAY+INTERVAL 12 HOUR);
        INSERT INTO hop_dong_tien_coc (hop_dong_id,so_tien,ghi_nhan_boi,ghi_nhan_luc)
        VALUES (v_contract,2500000,v_owner,v_start-INTERVAL 5 DAY+INTERVAL 10 HOUR);
        INSERT INTO ma_nhan_phong (hop_dong_id,da_su_dung,ngay_tao)
        VALUES (v_contract,1,v_start-INTERVAL 5 DAY+INTERVAL 11 HOUR);
        UPDATE phong SET trang_thai='DaThue' WHERE id=v_101;
        UPDATE ho_so_khach_thue SET phong_id=v_101 WHERE tai_khoan_id=v_tenant;
        INSERT INTO lich_su_cu_tru (tai_khoan_khach_id,phong_id,khu_tro_id,loai_bien_dong,ghi_chu,nguoi_thuc_hien_id,thoi_diem)
        VALUES (v_tenant,v_101,v_a,'NhanPhong','[Mẫu v1] Đã bàn giao sau đồng ý điều khoản và đủ cọc.',v_tenant,v_start+INTERVAL 14 HOUR);

        INSERT INTO chi_so_dien_nuoc
            (phong_id,ky_cuoc,dien_cu,dien_moi,nuoc_cu,nuoc_moi,gia_dien,gia_nuoc,hinh_thuc_nuoc,ghi_chu,ngay_ghi)
        VALUES (v_101,DATE_FORMAT(v_start,'%Y-%m'),1200,1292,120,124,3500,15000,'Khoi','[Mẫu v1] Chỉ số chốt cuối kỳ.',v_start+INTERVAL 1 MONTH),
            (v_101,DATE_FORMAT(v_start+INTERVAL 1 MONTH,'%Y-%m'),1292,1394,124,129,3500,15000,'Khoi','[Mẫu v1] Chỉ số kế tiếp liên tục.',v_month);
        INSERT INTO hoa_don
            (phong_id,ky_cuoc,tien_phong,tien_dien,tien_nuoc,phi_khac,tong_tien,trang_thai,ngay_dong,nguoi_thu_id,ghi_chu)
        VALUES (v_101,DATE_FORMAT(v_start,'%Y-%m'),2500000,322000,60000,30000,2912000,'DaThu',v_start+INTERVAL 1 MONTH+INTERVAL 3 DAY,v_owner,
                '[Mẫu v1] Vệ sinh 30.000 đồng; thu tiền mặt giả lập, không có giao dịch ngân hàng.'),
            (v_101,DATE_FORMAT(v_start+INTERVAL 1 MONTH,'%Y-%m'),2500000,357000,75000,30000,2962000,'ChuaThu',NULL,NULL,
                '[Mẫu v1] Vệ sinh 30.000 đồng; chưa thu, không tạo mã thanh toán.');
    END IF;

    -- Khách xem phòng giả lập; không tạo tài khoản và không gửi thông báo ra ngoài.
    INSERT INTO dat_lich_xem_phong (phong_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai) VALUES
        (v_102,'Nguyễn Minh Anh [Mẫu]','0000000101',CURDATE()+INTERVAL 1 DAY+INTERVAL 14 HOUR,'ChoDuyet'),
        (v_b101,'Trần Hoài Nam [Mẫu]','0000000102',CURDATE()+INTERVAL 2 DAY+INTERVAL 10 HOUR,'DaDuyet');
    INSERT INTO lich_kiem_tra (phong_id,dat_lich_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,nhan_vien_id)
    SELECT phong_id,id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,IF(phong_id=v_b101,v_staff,NULL)
    FROM dat_lich_xem_phong WHERE phong_id IN (v_102,v_b101);

    INSERT INTO su_co (phong_id,nguoi_bao_cao_id,muc_do,trang_thai,mo_ta,ket_qua,tao_luc,xu_ly_xong_luc) VALUES
        (IF(v_tenant IS NULL,v_102,v_101),COALESCE(v_tenant,v_manager),'Cao','DangXuLy',
            '[Mẫu v1] Nước rò tại khớp nối dưới bồn rửa, đã khóa van nhánh.',
            'Đã tiếp nhận, hẹn thợ thay khớp nối trong ngày.',NOW()-INTERVAL 1 DAY,NULL),
        (v_201,v_manager,'TrungBinh','Moi','[Mẫu v1] Ổ cắm có dấu hiệu lỏng; phòng đã tạm ngừng đón khách để kiểm tra.',NULL,NOW()-INTERVAL 2 HOUR,NULL),
        (v_102,v_manager,'Thap','DaXuLy','[Mẫu v1] Bản lề cửa phát tiếng kêu khi mở.',
            'Đã siết vít, tra dầu và kiểm tra đóng mở bình thường.',NOW()-INTERVAL 3 DAY,NOW()-INTERVAL 2 DAY);
    INSERT INTO de_xuat (loai,noi_dung,nguoi_gui_id,khu_tro_id,trang_thai,nguoi_duyet_id,phan_hoi,tao_luc) VALUES
        ('SuaChuaLon','[Mẫu v1] Kiểm tra và thay cụm ổ cắm M201; dự toán 450.000 đồng, chờ chủ trọ phê duyệt trước khi thuê thợ.',
            v_manager,v_a,'ChoDuyet',NULL,NULL,NOW()-INTERVAL 2 HOUR),
        ('MuaSam','[Mẫu v1] Bổ sung hai đèn sạc tại hành lang; dự toán 600.000 đồng, chưa đặt mua.',
            v_manager,v_a,'DaDuyet',v_owner,'Đồng ý dự toán; lấy hóa đơn khi mua, chưa ghi nhận chi tiền.',NOW()-INTERVAL 2 DAY),
        ('SuaGia','[Mẫu v1] Đề nghị điều chỉnh giá M102 cho khách thuê mới; không thay đổi hợp đồng đang hiệu lực.',
            v_manager,v_a,'TuChoi',v_owner,'Giữ giá niêm yết hiện tại; chưa điều chỉnh.',NOW()-INTERVAL 4 DAY);
    COMMIT;
END$$
DELIMITER ;
CALL quanlytro_seed_demo_v1();
DROP PROCEDURE quanlytro_seed_demo_v1;

-- v2 chỉ bổ sung bản ghi có nhãn mẫu; mỗi phiên bản áp dụng nguyên tử đúng một lần.
DROP PROCEDURE IF EXISTS quanlytro_seed_demo_v2;
DELIMITER $$
CREATE PROCEDURE quanlytro_seed_demo_v2()
seeder: BEGIN
    DECLARE v_owner, v_manager, v_staff, v_a, v_b, v_site INT;
    DECLARE v_i, v_j, v_room, v_tenant, v_booking, v_contract INT;
    DECLARE v_month, v_start, v_period DATE;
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
    INSERT IGNORE INTO demo_seed_version (phien_ban) VALUES ('realistic-v2');
    IF ROW_COUNT()=0 THEN
        COMMIT;
        LEAVE seeder;
    END IF;
    SELECT id INTO v_owner FROM tai_khoan WHERE ten_dang_nhap='chutro' AND vai_tro='ChuTro' AND bi_khoa=0;
    SELECT id,khu_tro_id INTO v_manager,v_a FROM tai_khoan WHERE ten_dang_nhap='quanly' AND vai_tro='QuanLy' AND bi_khoa=0;
    SELECT id INTO v_staff FROM tai_khoan WHERE ten_dang_nhap='nhanvien' AND vai_tro='NhanVien' AND bi_khoa=0;
    SELECT id INTO v_b FROM khu_tro WHERE ten_khu_tro='Khu B - Bình An [Mẫu]' AND bi_ngung_hoat_dong=0;
    IF v_owner IS NULL OR v_manager IS NULL OR v_staff IS NULL OR v_a IS NULL OR v_b IS NULL
        OR NOT EXISTS (SELECT 1 FROM khu_tro WHERE id=v_a AND bi_ngung_hoat_dong=0 AND quan_ly_tai_khoan_id=v_manager)
        OR NOT EXISTS (SELECT 1 FROM tai_khoan WHERE ten_dang_nhap='100000000001' AND vai_tro='KhachThue' AND bi_khoa=0) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Thiếu tài khoản hoặc phân công demo hợp lệ; dừng seed v2.';
    END IF;

    SET v_month=CAST(DATE_FORMAT(CURDATE(),'%Y-%m-01') AS DATE);
    SET v_i=1;
    WHILE v_i<=24 DO
        SET v_site=IF(MOD(v_i,2)=1,v_a,v_b);
        SET v_room_name=CONCAT('D',200+CEILING(v_i/2));
        SET v_price=IF(MOD(v_i,2)=1,2300000+MOD(v_i DIV 2,3)*100000,2500000+MOD(v_i DIV 2,3)*100000);
        INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da,trang_thai,mo_ta)
        VALUES (v_site,v_room_name,v_price,3,IF(v_i IN (11,23),'BaoTri','Trong'),
            '[Mẫu v2] Phòng giả lập để xem danh sách và thống kê, không phải tin cho thuê thật.');
        SET v_room=LAST_INSERT_ID();

        IF v_i<=6 THEN
            SET v_start=IF(v_i=6,CURDATE()+INTERVAL 5 DAY,v_month-INTERVAL 6 MONTH);
            SET v_cccd=CONCAT('90000000000',v_i);
            SET v_phone=CONCAT('000000020',v_i);
            SET v_name=CONCAT(ELT(v_i,'Nguyễn Thị Mai','Trần Văn Hùng','Lê Thị Thu','Phạm Quốc Bảo','Hoàng Thị Lan','Võ Minh Tuấn'),' [Mẫu v2]');
            -- Trùng danh tính thì rollback, không nhận nhầm tài khoản đã có và không đổi mật khẩu.
            IF EXISTS (SELECT 1 FROM tai_khoan WHERE ten_dang_nhap=v_cccd)
                OR EXISTS (SELECT 1 FROM ho_so_khach_thue WHERE cccd=v_cccd) THEN
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Danh tính mẫu v2 đã tồn tại; giữ nguyên và dừng seed.';
            END IF;
            INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,ngay_tao)
            SELECT v_cccd,mat_khau_hash,v_name,'KhachThue',v_start-INTERVAL 9 DAY
            FROM tai_khoan WHERE ten_dang_nhap='100000000001' AND vai_tro='KhachThue';
            SET v_tenant=LAST_INSERT_ID();
            INSERT INTO ho_so_khach_thue (tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan,phong_id,da_dang_ky_tam_tru,ngay_tao)
            VALUES (v_tenant,v_cccd,DATE_ADD('1995-01-15',INTERVAL v_i MONTH),v_phone,
                ELT(v_i,'Quảng Nam','Đà Nẵng','Quảng Ngãi','Huế','Bình Định','Quảng Nam'),
                IF(v_i<6,v_room,NULL),0,v_start-INTERVAL 9 DAY);
            INSERT INTO dat_lich_xem_phong
                (phong_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,tao_luc,tai_khoan_id,chuyen_thue_luc,xac_nhan_boi,so_nguoi)
            VALUES (v_room,v_name,v_phone,v_start-INTERVAL 7 DAY+INTERVAL 10 HOUR,'DaDuyet',
                v_start-INTERVAL 8 DAY,v_tenant,v_start-INTERVAL 7 DAY+INTERVAL 12 HOUR,v_owner,IF(v_i<6,1,2));
            SET v_booking=LAST_INSERT_ID();
            INSERT INTO lich_kiem_tra (phong_id,dat_lich_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,nhan_vien_id,ket_qua)
            VALUES (v_room,v_booking,v_name,v_phone,v_start-INTERVAL 7 DAY+INTERVAL 10 HOUR,
                'HoanThanh',v_staff,'[Mẫu v2] Đã xem phòng, đối chiếu CCCD và đồng ý thuê.');
            INSERT INTO hop_dong
                (phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,tien_coc,trang_thai,ghi_chu,ngay_tao,dat_lich_id,so_nguoi)
            VALUES (v_room,v_tenant,v_start,v_start+INTERVAL 1 YEAR,v_price,v_price,IF(v_i<6,'HieuLuc','ChoNhanPhong'),
                '[Mẫu v2] Hợp đồng giả lập, không dùng làm hợp đồng pháp lý.',v_start-INTERVAL 6 DAY,v_booking,IF(v_i<6,1,2));
            SET v_contract=LAST_INSERT_ID();
            INSERT INTO hop_dong_dieu_khoan
                (hop_dong_id,phien_ban,noi_dung,nguoi_gui_id,gui_luc,han_phan_hoi,phan_hoi,phan_hoi_boi,phan_hoi_luc)
            VALUES (v_contract,1,CONCAT('[Mẫu v2] Giá thuê ',v_price,' đồng/tháng; cọc ',v_price,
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
                VALUES (v_tenant,v_room,v_site,'NhanPhong','[Mẫu v2] Bàn giao sau đồng ý và đủ cọc.',v_tenant,v_start+INTERVAL 14 HOUR);

                SET v_j=0;
                WHILE v_j<6 DO
                    SET v_period=DATE_ADD(v_start,INTERVAL v_j MONTH);
                    INSERT INTO chi_so_dien_nuoc
                        (phong_id,ky_cuoc,dien_cu,dien_moi,nuoc_cu,nuoc_moi,gia_dien,gia_nuoc,hinh_thuc_nuoc,ghi_chu,ngay_ghi)
                    VALUES (v_room,DATE_FORMAT(v_period,'%Y-%m'),
                        1000+v_j*(60+v_i*5),1000+(v_j+1)*(60+v_i*5),
                        100+v_j*(3+v_i),100+(v_j+1)*(3+v_i),3500,15000,'Khoi',
                        '[Mẫu v2] Chỉ số chốt liên tục theo kỳ.',v_period+INTERVAL 1 MONTH);
                    INSERT INTO hoa_don
                        (phong_id,ky_cuoc,tien_phong,tien_dien,tien_nuoc,phi_khac,tong_tien,trang_thai,ngay_dong,nguoi_thu_id,ghi_chu)
                    VALUES (v_room,DATE_FORMAT(v_period,'%Y-%m'),v_price,(60+v_i*5)*3500,(3+v_i)*15000,30000,
                        v_price+(60+v_i*5)*3500+(3+v_i)*15000+30000,IF(v_j<5,'DaThu','ChuaThu'),
                        IF(v_j<5,v_period+INTERVAL 1 MONTH+INTERVAL 3 DAY,NULL),IF(v_j<5,v_owner,NULL),
                        '[Mẫu v2] Chỉ mô phỏng thu tiền mặt, không giao dịch ngân hàng.');
                    SET v_j=v_j+1;
                END WHILE;
            END IF;
        END IF;
        SET v_i=v_i+1;
    END WHILE;

    SET v_i=7;
    WHILE v_i<=9 DO
        SET v_site=IF(MOD(v_i,2)=1,v_a,v_b);
        SELECT id INTO v_room FROM phong WHERE khu_tro_id=v_site AND so_phong=CONCAT('D',200+CEILING(v_i/2));
        SET v_name=CONCAT(ELT(v_i-6,'Phan Gia Hân','Đặng Minh Khoa','Bùi Thị Hạnh'),' [Mẫu v2]');
        SET v_phone=CONCAT('000000030',v_i-6);
        INSERT INTO dat_lich_xem_phong (phong_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,so_nguoi)
        VALUES (v_room,v_name,v_phone,CURDATE()+INTERVAL (v_i-6) DAY+INTERVAL 14 HOUR,IF(v_i=7,'ChoDuyet','DaDuyet'),v_i-6);
        SET v_booking=LAST_INSERT_ID();
        INSERT INTO lich_kiem_tra (phong_id,dat_lich_id,ho_ten,so_dien_thoai,thoi_gian,trang_thai,nhan_vien_id)
        VALUES (v_room,v_booking,v_name,v_phone,CURDATE()+INTERVAL (v_i-6) DAY+INTERVAL 14 HOUR,
            IF(v_i=7,'ChoDuyet','DaDuyet'),IF(v_i=7,NULL,v_staff));
        SET v_i=v_i+1;
    END WHILE;

    SET v_i=1;
    WHILE v_i<=5 DO
        SET v_site=IF(MOD(v_i,2)=1,v_a,v_b);
        SELECT id INTO v_room FROM phong WHERE khu_tro_id=v_site AND so_phong=CONCAT('D',200+CEILING(v_i/2));
        SELECT id INTO v_tenant FROM tai_khoan WHERE ten_dang_nhap=CONCAT('90000000000',v_i);
        INSERT INTO su_co (phong_id,nguoi_bao_cao_id,muc_do,trang_thai,mo_ta,ket_qua,tao_luc,xu_ly_xong_luc)
        VALUES (v_room,v_tenant,ELT(v_i,'Thap','TrungBinh','Cao','KhanCap','TrungBinh'),
            ELT(v_i,'Moi','DangXuLy','DaXuLy','DaXuLy','Moi'),
            CONCAT('[Mẫu v2] ',ELT(v_i,'Bản lề cửa kêu.','Vòi nước rò, đã khóa van.','Đèn phòng nhấp nháy.','Ổ cắm nóng, đã ngắt điện nhánh.','Trần thấm nước sau mưa.')),
            IF(v_i IN (3,4),'[Mẫu v2] Đã thay linh kiện và kiểm tra hoạt động an toàn.',NULL),
            NOW()-INTERVAL (v_i+1) DAY,IF(v_i IN (3,4),NOW()-INTERVAL v_i DAY,NULL));
        SET v_i=v_i+1;
    END WHILE;
    INSERT INTO de_xuat (loai,noi_dung,nguoi_gui_id,khu_tro_id,trang_thai,nguoi_duyet_id,phan_hoi,tao_luc) VALUES
        ('SuaChuaLon','[Mẫu v2] Sơn lại hành lang, dự toán 2.400.000 đồng; chưa chi.',v_manager,v_a,'ChoDuyet',NULL,NULL,NOW()-INTERVAL 3 HOUR),
        ('MuaSam','[Mẫu v2] Hai bình chữa cháy, dự toán 900.000 đồng; chưa chi.',v_manager,v_a,'DaDuyet',v_owner,'Đồng ý dự toán, giữ hóa đơn khi mua.',NOW()-INTERVAL 2 DAY),
        ('Khac','[Mẫu v2] Đổi biển số phòng; chưa thực hiện.',v_manager,v_a,'TuChoi',v_owner,'Giữ biển số hiện tại.',NOW()-INTERVAL 6 DAY);
    COMMIT;
END$$
DELIMITER ;
CALL quanlytro_seed_demo_v2();
DROP PROCEDURE quanlytro_seed_demo_v2;
SELECT 'Dữ liệu mẫu v2 đã có; chạy lại không ghi đè dữ liệu đã thao tác.' AS ket_qua;
