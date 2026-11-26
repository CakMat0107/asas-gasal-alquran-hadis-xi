# Asesmen Gasal Al-Qur'an Hadis XI

Aplikasi ujian web statis untuk peserta didik kelas XI. Soal dan respons menggunakan asesmen Google Form yang disiapkan.

## Jalankan lokal

Untuk menguji pengiriman jawaban secara lokal, gunakan Vercel CLI dari direktori repository:

```powershell
npx vercel dev
```

## Hosting di Vercel

Repository ini terhubung ke project Vercel dan branch `main` akan memicu deployment otomatis. Tidak diperlukan build command atau framework preset; gunakan root directory repository.

Ujian menampilkan satu soal per halaman dengan panel navigasi 1-45, status belum/selesai/ragu, dan penyimpanan progres lokal. Semua soal wajib dijawab sebelum respons dapat dikirim.

Endpoint Vercel mengambil metadata sesi Google Forms yang diperlukan, lalu meneruskan jawaban ke form. Jawaban tidak disimpan oleh endpoint; Google Forms tetap menjadi tempat penyimpanan respons dan nilai.
