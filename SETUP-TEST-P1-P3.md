# SOPPulse P1–P3: Setup & Uji Fitur

## Setelah pembaruan kode

1. Buka SOPPulse dan masuk sebagai SPV.
2. Buka panel konfigurasi Firebase pada dashboard SPV.
3. Di kartu **Rules**, tekan **Salin**.
4. Buka Firebase Console → Realtime Database → Rules.
5. Tempel seluruh Rules yang disalin, lalu tekan **Publish**.
6. Muat ulang SOPPulse. Lakukan pengujian dengan akun SPV dan akun karyawan yang sudah berstatus approved.

> Perubahan kode saja tidak dapat menerbitkan Firebase Security Rules ke proyek Firebase milik pengguna. Langkah Publish harus dilakukan oleh pemilik proyek Firebase.

> Setelah perubahan aturan keamanan, wajib salin ulang seluruh **Firebase Rules** dari panel Pengaturan SOPPulse dan Publish di Firebase Console. Aturan yang tersimpan di Firebase tidak berubah otomatis saat file HTML diperbarui. Sampai Rules baru dipublikasikan, jangan anggap pembatasan akses terbaru sudah aktif.

## Arsip harian cloud
- Saat SPV menjalankan **Hari baru**, snapshot harian disimpan ke node `soppulse_archives_v1/daily/YYYY-MM-DD` sebelum data hari aktif direset.
- Ekspor **Arsip JSON** menyertakan arsip harian dari Firebase (saat admin terhubung) serta arsip lokal perangkat.
- Data arsip cloud hanya dapat dibaca dan ditulis oleh SPV/Admin.

## Fitur yang ditambahkan

### P1 — Riwayat operasional
- Kalender penanda tanggal yang memiliki catatan absensi atau pengajuan.
- Filter riwayat absensi berdasarkan rentang tanggal.
- Riwayat pengajuan karyawan.
- Audit trail SPV berdasarkan log operasional yang tersimpan.
- Ekspor riwayat ke CSV (Excel) dan cetak/simpan PDF.

### P1 — Shift Management System
- SPV/Admin menetapkan PIC per bulan dari akun karyawan yang sudah approved.
- SPV/Admin dapat mencabut penugasan PIC; akses PIC dibatasi pada bulan yang ditetapkan.
- PIC dapat mengunduh template CSV, mengisi jadwal, mengimpor, memvalidasi, dan menyimpan draft.
- PIC tidak dapat mengubah aturan shift atau menerbitkan/mengunci jadwal.
- SPV/Admin tetap memegang kendali aturan shift, review akhir, publish, dan lock.
- SPV/Admin dapat mengoreksi tanggal, kode shift, jam, dan catatan pada tabel review sebelum menyimpan draft.
- Validasi ulang dilakukan setelah koreksi dan sebelum publish; duplikat, tanggal di luar bulan, ID tidak dikenal, kode shift tidak sah, dan jam yang tidak sesuai aturan ditolak.
- Riwayat revisi per bulan mulai dicatat saat draft lama ditimpa atau jadwal dipublish.
- Validasi yang menemukan kesalahan akan menahan penyimpanan draft dan publish.
- Setelah pembaruan, salin ulang Firebase Rules dari panel Analitik dan Publish di Firebase Console agar izin PIC aktif.

### P2 — Operasional karyawan
- SPV menetapkan jadwal shift per karyawan dan tanggal.
- Karyawan melihat jadwal hariannya.
- Notifikasi Firebase dibuat saat pengajuan karyawan disetujui atau ditolak.
- Pengingat check-in/check-out melalui notifikasi browser.
- Ekspor jadwal ke CSV dan cetak/simpan PDF.

### P3 — Pengembangan karyawan
- Pusat pengumuman untuk SPV dan karyawan.
- Profil karyawan yang sudah tersedia tetap dipertahankan.

## Batasan yang perlu diketahui

- Pengingat browser berjalan ketika SOPPulse masih terbuka pada browser dan izin notifikasi sudah diberikan; ini bukan push notification server ketika browser ditutup.
- Ekspor CSV dapat dibuka dengan Microsoft Excel atau aplikasi spreadsheet sejenis.
- PDF dibuat melalui dialog cetak browser; pilih **Save as PDF**.
- Audit trail hanya dapat menampilkan kejadian yang memang tersimpan di Firebase. Log lama yang tidak pernah tersimpan tidak dapat direkonstruksi.

## Checklist uji manual

- [ ] SPV/Admin dapat menetapkan PIC untuk bulan tertentu dan mencabut penugasannya.
- [ ] PIC hanya dapat membuka dan menyimpan draft pada bulan penugasannya.
- [ ] PIC tidak dapat mengubah aturan shift atau menekan Publish.
- [ ] Jadwal dengan kesalahan validasi tidak dapat disimpan sebagai draft atau dipublish.
- [ ] SPV/Admin dapat mengoreksi jadwal pada tabel review, menyimpan draft, meninjau riwayat revisi, menerbitkan, dan mengunci jadwal.
- [ ] SPV dapat membuka menu Operasional.
- [ ] SPV dapat menyimpan jadwal untuk tanggal dan karyawan yang dipilih.
- [ ] Karyawan hanya melihat jadwal milik ID karyawannya.
- [ ] Karyawan dapat melihat notifikasi setelah SPV menyetujui/menolak pengajuan baru.
- [ ] Pengumuman yang dibuat SPV terlihat di akun karyawan.
- [ ] CSV jadwal dan riwayat dapat dibuka di spreadsheet.
- [ ] Dialog cetak dapat menyimpan tampilan sebagai PDF.
- [ ] Pengingat muncul saat browser terbuka dan izin notifikasi diberikan.
- [ ] Riwayat absensi, pengajuan, dan audit trail sesuai hak akses.
- [ ] Ulangi pemeriksaan pada lebar layar ponsel dan desktop.
