# Face Login (Next.js + face-api.js)

Sistem login sederhana berbasis pengenalan wajah dengan liveness detection interaktif
(kedip mata / senyum / geleng kepala), dibangun dengan Next.js (App Router) + face-api.js.

## Cara menjalankan

```bash
npm install
npm run dev
```

Buka http://localhost:3000. Izinkan akses kamera saat diminta browser.

Model face-api.js (`tiny_face_detector`, `face_landmark_68`, `face_recognition`) sudah
disertakan di `public/models/` sehingga tidak perlu download tambahan.

## Alur pemakaian

1. **Daftar**: pilih tab "Daftar", isi username, klik mulai. Sistem akan:
   - Kalibrasi ± 1 detik (menangkap kondisi wajah netral sebagai baseline)
   - Memberi 2 tantangan acak (kedip / senyum / geleng kepala), harus diselesaikan
     berurutan dalam 7 detik per tantangan
   - Setelah lolos, mengambil *face descriptor* (128 angka) dan menyimpannya
     terkait username tersebut
2. **Login**: pilih tab "Login", lalu lakukan proses yang sama (tanpa username).
   Descriptor hasil capture dibandingkan (Euclidean distance) dengan semua descriptor
   yang tersimpan; jika jaraknya di bawah threshold, login berhasil dan cookie sesi
   `session_user` di-set.

## Struktur penting

- `components/FaceAuth.tsx` — komponen utama: kamera, deteksi wajah, state machine liveness
- `lib/liveness.ts` — perhitungan EAR (blink), rasio lebar mulut (smile), offset hidung (head turn)
- `lib/db.ts` — penyimpanan user (file JSON) + fungsi Euclidean distance
- `app/api/register/route.ts`, `app/api/login/route.ts` — API route

## ⚠️ Catatan keamanan (baca sebelum pakai di produksi)

Implementasi ini dibuat **sederhana untuk pembelajaran/prototype**, bukan untuk produksi:

- **Liveness detection berbasis heuristik landmark 2D** (EAR, rasio mulut, offset hidung)
  relatif mudah dilewati dengan video replay attack (memutar video orang lain yang sedang
  kedip/senyum/menoleh di depan kamera). Untuk keamanan produksi, gunakan:
  - Layanan liveness khusus yang sudah teruji (mis. AWS Rekognition Liveness, Azure Face
    Liveness, FaceTec, iProov), yang mendeteksi kedalaman 3D, tekstur kulit, refleksi layar, dll.
  - Atau minimal, verifikasi ulang seluruh proses liveness **di server** dari beberapa
    frame mentah, jangan hanya percaya flag `livenessVerified` dari client (di kode ini,
    flag tersebut dikirim apa adanya dari client — mudah dipalsukan lewat DevTools/API call langsung).
- **Penyimpanan descriptor wajah** memakai file JSON polos (`data/users.json`) — untuk
  produksi gunakan database sungguhan dengan enkripsi at-rest, karena data biometrik
  tergolong data sensitif (di Indonesia diatur oleh UU PDP).
- **Sesi** memakai cookie sederhana tanpa tanda tangan — untuk produksi pakai JWT
  bertanda tangan atau session store yang sudah teruji.
- **Threshold matching** (`MATCH_THRESHOLD = 0.55` di `app/api/login/route.ts`) perlu
  diuji dengan data nyata; terlalu longgar berisiko false-accept, terlalu ketat
  bikin user asli gagal login terus.
- Tidak ada rate-limiting / anti brute-force pada endpoint login — tambahkan sebelum
  dipakai serius.

## Mengganti pendekatan ke Cloud API

Jika nanti butuh keamanan lebih tinggi, bagian yang perlu diganti hanya
`components/FaceAuth.tsx` (capture descriptor) dan endpoint API — logika UI/alur
tantangan liveness bisa dipertahankan strukturnya, tinggal sumber verifikasinya
dipindah ke layanan cloud.
