# Asesmen Gasal Al-Qur'an Hadis XI

Aplikasi CBT untuk peserta didik kelas XI. Jawaban tetap dikirim ke Google Forms, sedangkan Supabase menyimpan progres sementara agar guru dapat memantau peserta aktif.

## Jalankan lokal

Jalankan Vercel development server dari direktori repository:

```powershell
npx vercel dev
```

## Siapkan Supabase dan Vercel

1. Buat project Supabase terpisah.
2. Jalankan `supabase/setup.sql` melalui SQL Editor Supabase.
3. Tambahkan environment variables berikut di Vercel, lalu redeploy:

   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `MONITORING_SESSION_SECRET`
   - `ADMIN_PASSWORD`
   - `ADMIN_SESSION_SECRET`

Gunakan kata sandi dashboard minimal 16 karakter dan secret sesi acak minimal 32 karakter. Jangan commit service-role key atau kata sandi ke repository. Gunakan key `service_role` hanya sebagai environment variable server-side Vercel.

Peserta memilih kelas lalu nama, memeriksa identitas, kemudian mulai ujian. Dashboard guru tersedia di `/admin.html` dan dilindungi kata sandi. Daftar nama tidak memerlukan kode akses dan dapat dilihat melalui aplikasi, sesuai keputusan pengelola.

Dashboard menampilkan peserta yang memperbarui progres dalam 90 detik terakhir. Progres yang disimpan hanya nomor soal, jumlah terjawab, jumlah ragu, serta nama/kelas; isi jawaban tidak disimpan oleh Supabase. Catatan sesi dihapus setelah pengiriman berhasil. Sesi yang terbengkalai dibersihkan saat dashboard diperbarui atau sesi baru dimulai jika sudah tidak aktif lebih dari 10 menit. Jawaban tetap diteruskan ke Google Forms melalui Vercel.
