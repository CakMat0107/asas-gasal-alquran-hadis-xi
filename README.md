# Asesmen Gasal Al-Qur'an Hadis XI

Aplikasi ujian web statis untuk peserta didik kelas XI. Soal dan respons menggunakan asesmen Google Form yang disiapkan.

## Jalankan lokal

Jalankan server HTTP dari direktori repository, lalu buka `http://localhost:8000`:

```powershell
python -m http.server 8000
```

## Hosting di Vercel

Repository ini terhubung ke project Vercel dan branch `main` akan memicu deployment otomatis. Tidak diperlukan build command atau framework preset; gunakan root directory repository.

Ujian menampilkan satu soal per halaman dengan panel navigasi 1-45, status belum/selesai/ragu, dan penyimpanan progres lokal. Semua soal wajib dijawab sebelum respons dapat dikirim.

Jawaban dikirim langsung oleh browser ke Google Forms. Uji satu respons terlebih dahulu untuk memastikan formulir tetap menerima kiriman.
