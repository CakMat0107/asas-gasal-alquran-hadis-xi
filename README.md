# Asesmen Gasal Al-Qur'an Hadis XI

Aplikasi CBT untuk peserta didik kelas XI. Situs statis di-host oleh GitHub Pages; Supabase Edge Function meneruskan jawaban ke Google Forms dan menyimpan progres sementara untuk pemantauan peserta.

## Konfigurasi GitHub

GitHub Pages harus menggunakan source **GitHub Actions**. Workflow `pages.yml` membangun situs dan membuat `api-config.js` saat deploy.

Atur repository **Settings → Secrets and variables → Actions**:

**Variables**

- `SUPABASE_URL` — URL project Supabase.
- `SUPABASE_PUBLISHABLE_KEY` — publishable key Supabase; key ini akan disertakan pada bundle publik situs.
- `SUPABASE_PROJECT_REF` — project reference Supabase (bagian sebelum `.supabase.co`).

**Secret**

- `SUPABASE_ACCESS_TOKEN` — access token untuk workflow yang men-deploy Edge Function.

## Konfigurasi Supabase

1. Jalankan `supabase/setup.sql` melalui SQL Editor jika tabel pemantauan belum dibuat.
2. Tambahkan secrets untuk Edge Function di Supabase **Project Settings → Edge Functions → Secrets**:
   - `MONITORING_SESSION_SECRET` — nilai acak minimal 32 karakter.
   - `ADMIN_PASSWORD` — kata sandi dashboard minimal 16 karakter.
   - `ADMIN_SESSION_SECRET` — nilai acak minimal 32 karakter.
   - `EXAM_ALLOWED_ORIGINS` (opsional) — origin tambahan dipisah koma untuk pengujian lokal.
3. `SUPABASE_SERVICE_ROLE_KEY` tersedia sebagai environment bawaan Edge Functions. Jika tidak tersedia pada project, tambahkan sebagai secret Edge Function. Jangan masukkan service-role key ke GitHub Pages, repository, atau browser.
4. Setelah variables/secrets GitHub dan secrets Supabase siap, jalankan workflow **Deploy Supabase Edge Function** sekali dari tab Actions. Perubahan berikutnya pada fungsi akan men-deploy ulang secara otomatis. Workflow Pages berjalan pada setiap push ke `main`.

Origin Pages produksi yang diizinkan secara default adalah `https://cakmat0107.github.io`. API memakai token sesi bertanda tangan yang disimpan per tab browser; cookie lintas-domain tidak digunakan.

## Alur aplikasi

Peserta memilih kelas dan nama, memeriksa identitas, kemudian mulai ujian. Dashboard guru tersedia di `/admin.html` dan dilindungi kata sandi. Daftar nama dapat dilihat melalui aplikasi tanpa kode akses, sesuai keputusan pengelola.

Dashboard menampilkan peserta yang memperbarui progres dalam 90 detik terakhir. Supabase hanya menyimpan nomor soal, jumlah terjawab, jumlah ragu, serta nama/kelas—bukan isi jawaban. Catatan sesi dihapus setelah pengiriman berhasil. Sesi yang tidak aktif lebih dari 10 menit dibersihkan saat dashboard diperbarui atau sesi baru dimulai. Jawaban dikirim ke Google Forms oleh Edge Function dan tidak disimpan sebagai salinan oleh aplikasi.
