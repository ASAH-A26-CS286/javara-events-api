# javara-events-api

[![CI](https://github.com/ASAH-A26-CS286/javara-events-api/actions/workflows/ci.yml/badge.svg)](https://github.com/ASAH-A26-CS286/javara-events-api/actions/workflows/ci.yml)

Back-End REST API untuk platform manajemen event, pendaftaran peserta, generator konten promosi AI, chatbot multi-kanal, pengingat & feedback Telegram, serta analitik dashboard **Javara Events**.

> Bagian dari **Javara Events** (Capstone Asah 2026, Tim **A26-CS286**):
> [web](https://github.com/ASAH-A26-CS286/javara-events-web) · [api](https://github.com/ASAH-A26-CS286/javara-events-api) · [ai](https://github.com/ASAH-A26-CS286/javara-events-ai) · [data](https://github.com/ASAH-A26-CS286/javara-events-data) · Live API: [Cloud Run](https://javara-events-api-ks6ykc5vqa-et.a.run.app/api/v1/health) · Swagger: [/api/v1/docs](https://javara-events-api-ks6ykc5vqa-et.a.run.app/api/v1/docs) · PIC: **Bardana (Back-End)**

---

## 1. Masalah & Solusi

Pengelolaan event di Javara Store Kemang maupun lokasi mitra sebelumnya tersebar secara manual sehingga menyulitkan pencatatan pendaftar, presensi, pembuatan materi promosi, pengingat peserta, dan evaluasi pasca-event. `javara-events-api` menjadi tulang punggung terpusat berbasis Kontrak API yang menyimpan seluruh data operasional di PostgreSQL, mengorkestrasi layanan AI (`javara-events-ai`), mengelola aset poster di Google Cloud Storage, mengotomasi interaksi Bot Telegram, dan menyajikan metrik performa event bagi admin.

---

## 2. Tech Stack

- **Runtime & Bahasa:** Node.js `>= 24`, TypeScript 7, Express 5
- **Database & ORM:** PostgreSQL 16 (lokal) / Neon PostgreSQL (produksi), Prisma 7 (`@prisma/adapter-pg`, `pg`)
- **Validasi & Dokumentasi:** Joi 18, OpenAPI 3 + `swagger-ui-express`
- **Cloud & Integrasi:** Google Cloud Storage (`@google-cloud/storage`, Signed URL v4), Google Cloud Run & Cloud Scheduler, Telegram Bot API, HTTP Bridge ke `javara-events-ai`
- **Kualitas Kode & Pengujian:** Prettier, `oxlint` (`--type-aware --deny-warnings`), Husky + `lint-staged`, `node:test` + `tsx`, GitHub Actions CI

Arsitektur lengkap 8 komponen sistem dan ERD 8 tabel database terdokumentasi di [docs/architecture.md](docs/architecture.md).

---

## 3. Menjalankan Secara Lokal

### Prasyarat

- **Node.js `>= 24`** (lihat `engines` di [package.json](package.json))
- **Docker** (untuk PostgreSQL 16 lokal via [docker-compose.yml](docker-compose.yml)) atau instance PostgreSQL siap pakai
- Salinan lokal repo [`javara-events-data`](https://github.com/ASAH-A26-CS286/javara-events-data) jika ingin menjalankan seeding data sintetis

### Instalasi, Database, & Seeding

```bash
# 1. Instal dependensi dan siapkan berkas environment
npm install
cp .env.example .env

# 2. Jalankan PostgreSQL 16 lokal (port 5432)
docker compose up -d

# 3. Generate Prisma client dan terapkan migrasi skema
npx prisma generate
npx prisma migrate dev

# 4. Salin 4 CSV bersih dari javara-events-data lalu jalankan seed (opsional)
npm run db:seed:sync -- ../javara-events-data/data/clean
npm run db:seed

# 5. Buat akun admin awal untuk login panel admin (set ADMIN_EMAIL & ADMIN_PASSWORD di .env/shell)
npm run db:seed:admin

# 6. Jalankan server pengembangan (default http://localhost:3000)
npm run dev
```

> **Alur data seed antar-repo:** Berkas `prisma/seed-data/*.csv` di-gitignore agar tidak menduplikasi aset repo data. Jalankan `npm run db:seed:sync` (atau set `SEED_SOURCE_DIR`) untuk menyalin `events_clean.csv`, `registrations_clean.csv`, `attendances_clean.csv`, dan `feedbacks_clean.csv` dari `javara-events-data/data/clean/`. Jika salah satu berkas belum ada, `npm run db:seed` akan langsung gagal di awal dengan daftar berkas yang hilang.

### Variabel Environment

Lihat contoh lengkap di [.env.example](.env.example). Jangan pernah menyimpan kredensial asli di repository.

| Variabel                                      |   Wajib    | Default / Keterangan                                                                |
| :-------------------------------------------- | :--------: | :---------------------------------------------------------------------------------- |
| `PORT`                                        |  Opsional  | `3000` (lokal), `8080` di Cloud Run                                                 |
| `NODE_ENV`                                    |  Opsional  | `development` atau `production`                                                     |
| `DATABASE_URL`                                | **Wajib**  | Connection string PostgreSQL / Neon                                                 |
| `JWT_SECRET`                                  | **Wajib**  | Kunci penandatangan JWT admin HS256 (server gagal boot bila kosong)                 |
| `AI_SERVICE_URL`                              | **Wajib**  | URL `javara-events-ai` (default `http://localhost:8000`)                            |
| `AI_INTERNAL_API_KEY`                         | **Wajib**  | Header `X-API-Key` untuk memanggil `javara-events-ai`                               |
| `GCS_BUCKET`                                  | Fitur GCS  | Nama bucket GCS (`javara-events-content-dev` / `javara-events-content`)             |
| `WEB_BASE_URL`                                |  Opsional  | URL Front-End (`https://asah-a26-cs286.web.app`) untuk tautan di pesan              |
| `TELEGRAM_BOT_TOKEN`                          | Fitur Bot  | Token bot dari BotFather                                                            |
| `TELEGRAM_BOT_USERNAME`                       | Fitur Bot  | Username bot tanpa `@` (mis. `javara_events_a26_bot`) untuk deep-link               |
| `TELEGRAM_WEBHOOK_SECRET`                     | Fitur Bot  | Verifikasi header `X-Telegram-Bot-Api-Secret-Token` pada webhook                    |
| `TELEGRAM_ADMIN_GROUP_CHAT_ID`                |  Opsional  | ID grup Telegram tujuan eskalasi intent `hubungi_admin`                             |
| `INTERNAL_JOB_KEY`                            | Fitur Jobs | Verifikasi header `X-Internal-Job-Key` (endpoint job fail-closed `503` bila kosong) |
| `SEED_SOURCE_DIR`                             | Skrip CLI  | Path alternatif folder `data/clean` milik `javara-events-data` untuk `db:seed:sync` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Skrip CLI  | Dipakai khusus oleh `npm run db:seed:admin` (password min. 8 karakter)              |

---

## 4. Penggunaan (Endpoint & Swagger)

Dokumentasi interaktif **OpenAPI 3 / Swagger UI** tersedia di:

- **Lokal:** `http://localhost:3000/api/v1/docs` · JSON: `http://localhost:3000/api/v1/docs/openapi.json`
- **Produksi (Cloud Run):** `https://javara-events-api-ks6ykc5vqa-et.a.run.app/api/v1/docs` _(rincian parameter query seperti `page`/`limit` dan skema respons selalu mengikuti spesifikasi OpenAPI terbaru di `/api/v1/docs`)_

### Ringkasan Endpoint API

| Grup              | Metode & Path                                                                              | Akses                     | Fungsi                                                                           |
| :---------------- | :----------------------------------------------------------------------------------------- | :------------------------ | :------------------------------------------------------------------------------- |
| **Health & Docs** | `GET /api/v1/health`                                                                       | Publik                    | Health check layanan                                                             |
|                   | `GET /api/v1/docs` · `GET /api/v1/docs/openapi.json`                                       | Publik                    | Swagger UI & skema OpenAPI 3                                                     |
| **Auth Admin**    | `POST /api/v1/auth/login`                                                                  | Publik (rate-limited)     | Login admin → token Bearer JWT (24 jam)                                          |
|                   | `GET /api/v1/auth/me`                                                                      | Bearer JWT                | Profil admin aktif                                                               |
| **Events**        | `GET /api/v1/events` · `GET /api/v1/events/:eventId`                                       | Publik                    | Daftar & detail event (termasuk `registrations_count`)                           |
|                   | `POST /api/v1/events` · `PATCH /api/v1/events/:eventId` · `DELETE /api/v1/events/:eventId` | Bearer JWT                | Buat, perbarui status/detail, dan hapus event                                    |
| **Pendaftaran**   | `POST /api/v1/events/:eventId/registrations`                                               | Publik                    | Daftar event (cegah kontak ganda `409`, hasilkan deep-link Telegram bila opt-in) |
|                   | `GET /api/v1/events/:eventId/registrations` · `GET .../:registrationId`                    | Bearer JWT                | Daftar & detail pendaftar per event                                              |
| **Kehadiran**     | `GET /api/v1/events/:eventId/attendances` · `GET .../:registrationId`                      | Bearer JWT                | Daftar & detail presensi per event                                               |
|                   | `POST /api/v1/events/:eventId/attendances` · `PATCH .../:registrationId`                   | Bearer JWT                | Catat / ubah status kehadiran peserta                                            |
| **Promo & AI**    | `GET /api/v1/events/:eventId/promo-drafts`                                                 | Bearer JWT                | Riwayat draft promosi + Signed URL 15 menit                                      |
|                   | `POST /api/v1/events/:eventId/promo-drafts/generate`                                       | Bearer JWT (rate-limited) | Generate caption + gambar `4:5` & `9:16` → upload GCS                            |
|                   | `PATCH /api/v1/promo-drafts/:draftId`                                                      | Bearer JWT                | Sunting caption tersimpan                                                        |
|                   | `GET /api/v1/promo-drafts/:draftId/download?ratio=4:5\|9:16`                               | Bearer JWT                | Buat ulang Signed URL unduh PNG                                                  |
|                   | `POST /api/v1/promo-drafts/:draftId/retry-image`                                           | Bearer JWT (rate-limited) | Ulangi generate/upload gambar gagal (maks 3×/draft)                              |
|                   | `POST /api/v1/ai/generate-caption` · `POST /api/v1/ai/generate-image`                      | Bearer JWT (rate-limited) | Bridge langsung ke endpoint generator AI                                         |
| **Dashboard**     | `GET /api/v1/dashboard/summary`                                                            | Bearer JWT                | Agregasi KPI, perbandingan lokasi, tren bulanan WIB, & daftar event              |
|                   | `GET /api/v1/feedbacks` · `GET /api/v1/events/:eventId/feedbacks`                          | Bearer JWT                | Daftar feedback terpaginasi + ringkasan sentimen                                 |
| **Chat Web**      | `POST /api/v1/chat`                                                                        | Publik (10/mnt)           | Widget Tanya Javara → AI `/chat` + pencatatan `chat_logs`                        |
| **Telegram**      | `POST /api/v1/telegram/webhook`                                                            | Secret Token              | Webhook bot (`/start`, `/stop`, feedback H+1, chatbot & eskalasi)                |
| **Scheduler**     | `POST /api/v1/internal/jobs/reminder-h1`                                                   | Internal Job Key          | Kirim pengingat H-1 harian (idempoten)                                           |
|                   | `POST /api/v1/internal/jobs/feedback-h1`                                                   | Internal Job Key          | Kirim permintaan feedback H+1 bagi peserta hadir (idempoten)                     |

### Format Standar Respons

- **Sukses:** `{ "success": true, "message": "...", "data": { ... } }`
- **Error:** `{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [...] } }`
- **Catatan Rumus Dashboard:** Event berstatus `draft` dan `cancelled` selalu dikecualikan. `fill_rate` memakai semua event aktif (`published`, `ongoing`, `completed`), sedangkan `attendance_rate`, `achievement_rate`, dan `no_show_rate` hanya mengagregasi event `completed` agar event mendatang tidak menurunkan KPI. `positive_feedback_rate` mengecualikan feedback `unclassified` (`sentiment = null`).

---

## 5. Alur Telegram & Penyimpanan Gambar (GCS)

### 5.1 Alur Bot Telegram (`@javara_events_a26_bot`)

Seluruh update masuk lewat `POST /api/v1/telegram/webhook` (hanya memproses chat `private`; header `X-Telegram-Bot-Api-Secret-Token` wajib cocok, dan endpoint otomatis _fail-closed_ `503` jika secret Telegram belum dipasang di lingkungan produksi — lihat status aktif di [`javara-events-pm/aktual/infra-gcp.md`](https://github.com/ASAH-A26-CS286/javara-events-pm/blob/main/aktual/infra-gcp.md)):

1. **Penautan & Opt-Out:** Saat peserta mendaftar dengan `telegram_opt_in = true`, API mengeluarkan deep-link `https://t.me/<bot>?start=<token>`. Perintah `/start <token>` menautkan `chat_id` ke `telegram_links` dan menghapus token satu pakai. Perintah `/stop` menonaktifkan opt-in & menghapus tautan.
2. **Pengingat H-1 (`reminder-h1`):** Dipicu harian oleh Cloud Scheduler. Memilih peserta bertautan dengan `reminded_at IS NULL` pada event `published`/`ongoing` besok (WIB), mengirim pengingat satu kali, dan menandai `reminded_at`. Jika satu peserta memblokir bot (`403`), kegagalan dicatat di ringkasan error tanpa menghentikan pengiriman ke peserta lain.
3. **Feedback H+1 (`feedback-h1`) & Tangkap Balasan:** Dipicu harian bagi peserta yang **hadir** (`is_attended = true`) pada event kemarin (WIB) dan belum pernah dikirimi survei. API mengaktifkan `awaiting_feedback = true` selama **48 jam**. Balasan teks pertama peserta dalam 48 jam disimpan ke `feedbacks`, diklasifikasi sentimennya melalui `POST /predict-sentiment` (fallback aman ke `sentiment = null` bila AI error), tidak diteruskan ke chatbot, lalu mode feedback ditutup kembali.
4. **Chatbot Telegram & Eskalasi Admin:** Pesan teks bebas di luar sesi feedback dikenai batas **10 pesan/menit per `chat_id`**, diteruskan ke `javara-events-ai` `/chat` beserta konteks event & registrasi peserta, lalu dicatat ke `chat_logs` (`channel = telegram`). Bila respons AI menandai `escalate_to_admin = true`, pesan beserta nama tampilan peserta diteruskan ke `TELEGRAM_ADMIN_GROUP_CHAT_ID`.

### 5.2 Alur Penyimpanan Gambar GCS & Signed URL

- **Validasi ketat sebelum upload ([src/lib/storage.ts](src/lib/storage.ts)):** Wajib MIME `image/png`, ukuran `<= 5 MB`, signature biner PNG valid, dan dimensi IHDR tepat **`1080×1350` (`4:5`)** atau **`1080×1920` (`9:16`)**.
- **Struktur objek:** Bucket privat (`javara-events-content` di produksi, `javara-events-content-dev` di lokal via ADC impersonation) dengan path standar `drafts/{eventId}/{draftId}-{4x5|9x16}.png`.
- **Akses baca aman:** Front-End tidak pernah mengakses bucket secara publik; pratinjau maupun unduhan memakai **Signed URL v4** dengan masa berlaku **15 menit**.
- **Ketahanan & batas kuota:** Maksimal **10 generate/event/hari (WIB)**. Jika upload salah satu atau kedua gambar gagal, caption tetap tersimpan di `promo_drafts` dengan status rasio gagal `failed`, dan admin dapat mengulang lewat `POST /api/v1/promo-drafts/:draftId/retry-image` hingga **3× per draft**.

---

## 6. Pengujian & Kualitas Kode

| Skrip                                       | Fungsi                                                                |
| :------------------------------------------ | :-------------------------------------------------------------------- |
| `npm run format` / `npm run format:check`   | Format / cek format kode dengan Prettier                              |
| `npm run lint` / `npm run lint:fix`         | Lint type-aware dengan `oxlint` (`--deny-warnings`)                   |
| `npm run typecheck`                         | Type-check `src/`, `prisma/*.ts`, `prisma.config.ts` (`tsc --noEmit`) |
| `npm run check`                             | Gabungan `format:check` + `lint` + `typecheck`                        |
| `npm test`                                  | Jalankan seluruh unit test (`node:test` + `tsx`)                      |
| `npm run build`                             | Generate Prisma client + kompilasi TypeScript ke `dist/`              |
| `npm run db:seed:sync`                      | Salin 4 CSV bersih dari `javara-events-data/data/clean/`              |
| `npm run db:seed` / `npm run db:seed:admin` | Seed data sintetis / buat akun admin awal                             |
| `npm run db:backfill:sentiment`             | Backfill klasifikasi sentimen batch (≤100 item/batch) ke AI service   |
| `npm run db:migrate:deploy`                 | Terapkan migrasi Prisma di lingkungan produksi                        |

- **Ringkasan bukti pengujian:** **127 test (45 suite)** di 11 file [tests/](tests/), semuanya lulus bila PostgreSQL lokal aktif:
  - **121 unit test** tanpa database. Semua dependensi luar (Prisma, AI, GCS, Telegram) diganti fake.
  - **6 test integrasi** daftar pendaftar (filter `is_attended`, ringkasan, `telegram_status`) yang memakai PostgreSQL sungguhan lewat `DATABASE_URL`. Jika database tidak bisa dihubungi, keenamnya otomatis di-skip.
  - **Cakupan:** autentikasi admin, serializer event, paginasi, pendaftaran dan daftar pendaftar, penautan Telegram, chatbot web dan rate limiter, promo draft dan retry GCS, dashboard dan feedback (WIB), backfill sentimen, webhook Telegram dan scheduler jobs, serta skrip salin/validasi seed.
- **CI otomatis ([.github/workflows/ci.yml](.github/workflows/ci.yml)):** Menjalankan `prisma generate`, `format:check`, `lint`, `typecheck`, `npm test`, dan `build` pada setiap PR dan push ke `main`. CI belum memakai service PostgreSQL, jadi di CI 121 test berjalan dan 6 test integrasi di-skip. Pre-commit hook (Husky + `lint-staged`) memeriksa format dan tipe sebelum commit lokal.

---

## 7. Deploy

Deploy produksi dijalankan di **Google Cloud Run** (`asah-a26-cs286`, `asia-southeast2`) menggunakan [Dockerfile](Dockerfile) multi-stage dan [cloudbuild.yaml](cloudbuild.yaml) yang menghasilkan dua image bertag commit SHA:

- `javara-events-api:<sha>` (target `runtime`, port `8080`, `min-instances=0`) → Cloud Run **Service**
- `javara-events-api-migrate:<sha>` (target `migrate`) → Cloud Run **Job** (`prisma migrate deploy`, dipisah agar beberapa instance tidak berebut migrasi saat _scale-out_)

Deploy rutin (service dan job sudah ada) cukup lewat [deploy.sh](deploy.sh):

```bash
git switch main && git pull
DRY_RUN=1 ./deploy.sh   # cek prasyarat dan tampilkan perintahnya saja
./deploy.sh             # build 2 image -> job migrate -> deploy service -> smoke test
```

Skrip hanya mau jalan dari `origin/main` yang bersih dan CI-nya hijau, meng-upload `git archive HEAD` (file yang tidak di-track tidak ikut), dan men-tag kedua image dengan SHA commit. Yang diganti hanya image service dan job, sedangkan env, secret, service account, dan resource tetap seperti di Cloud Run. Di akhir, skrip mencetak perintah rollback ke revisi sebelumnya.

Panduan operasional lengkap (least-privilege Service Account, daftar Secret Manager, perintah `gcloud run deploy` penuh, seeding produksi, registrasi webhook Telegram, Cloud Scheduler, rollback, dan rotasi secret) tersedia di **[docs/deployment.md](docs/deployment.md)**.

---

## 8. Struktur Folder

```text
javara-events-api/
├── .github/workflows/ci.yml   # Pipeline CI (format, oxlint, typecheck, test, build)
├── docs/
│   ├── architecture.md        # Arsitektur 8 komponen sistem & ERD 8 tabel
│   └── deployment.md          # Panduan deploy & operasional Cloud Run
├── prisma/
│   ├── migrations/            # Riwayat migrasi PostgreSQL
│   ├── seed-data/             # Tujuan 4 CSV bersih dari javara-events-data (di-gitignore)
│   ├── schema.prisma          # Skema 8 tabel & 5 enum
│   ├── seed-utils.ts          # Validasi & utilitas salin CSV seed
│   ├── sync-seed-data.ts      # CLI `npm run db:seed:sync`
│   ├── seed.ts                # CLI `npm run db:seed` (idempoten)
│   ├── seed-admin.ts          # CLI `npm run db:seed:admin`
│   └── backfill-sentiment.ts  # CLI `npm run db:backfill:sentiment`
├── src/
│   ├── config/                # Konfigurasi environment (env.ts)
│   ├── constants/             # Enum domain & katalog kode error standar
│   ├── controllers/           # Handler HTTP per domain
│   ├── docs/                  # Spesifikasi OpenAPI 3 (openapi.ts)
│   ├── lib/                   # Prisma client, password scrypt, GCS storage, validator, response
│   ├── middlewares/           # Auth JWT, rate limiter, API/Job key, error handler
│   ├── routes/                # Definisi rute Express `/api/v1/*`
│   ├── services/              # Logika bisnis & integrasi AI/Telegram/GCS/Dashboard
│   ├── validators/            # Skema validasi Joi
│   ├── app.ts                 # Perakitan aplikasi Express
│   └── index.ts               # Entrypoint server
├── tests/                     # 127 test (45 suite) berbasis node:test
├── Dockerfile                 # Multi-stage build (runtime & migrate)
├── cloudbuild.yaml            # Konfigurasi Cloud Build
└── docker-compose.yml         # PostgreSQL 16 untuk pengembangan lokal
```

---

## 9. Sumber Data, Aset & Lisensi

### Sumber Data Seed

Seluruh data awal pada `prisma/seed-data/` berasal dari output bersih repository [`javara-events-data`](https://github.com/ASAH-A26-CS286/javara-events-data) (`data/clean/{events,registrations,attendances,feedbacks}_clean.csv`) yang disalin melalui `npm run db:seed:sync`.

### Lisensi Library Open-Source Utama

| Paket                                                         | Peran                                     | Lisensi      |
| :------------------------------------------------------------ | :---------------------------------------- | :----------- |
| `express`, `cors`, `express-rate-limit`, `swagger-ui-express` | Server HTTP, CORS, rate limit, Swagger UI | MIT          |
| `prisma`, `@prisma/client`, `@prisma/adapter-pg`              | ORM & migrasi PostgreSQL                  | Apache-2.0   |
| `pg`, `dotenv`                                                | Driver PostgreSQL & env loader            | MIT          |
| `joi`                                                         | Validasi skema request                    | BSD-3-Clause |
| `@google-cloud/storage`                                       | Upload PNG & Signed URL v4 GCS            | Apache-2.0   |
| `typescript`                                                  | Kompiler bahasa                           | Apache-2.0   |
| `oxlint`, `prettier`, `husky`, `tsx`                          | Linter, formatter, git hooks, runner TS   | MIT          |

---

## 10. Keterbatasan

- **Data Sintetis:** Seluruh data awal event (320 event), pendaftaran, kehadiran, dan feedback yang di-seed ke database merupakan **data sintetis** yang disusun untuk kebutuhan pengembangan dan pengujian capstone. Angka pada dashboard performa, hasil klasifikasi sentimen, maupun temuan analitik **tidak dapat diklaim sebagai data operasional aktual Javara**.
- **Sentimen Seed Awal:** Saat seeding awal (`npm run db:seed`), kolom `feedbacks.sentiment` sengaja diisi `null` agar diklasifikasikan oleh layanan model sentimen (`npm run db:backfill:sentiment`). Sebelum backfill dijalankan, `positive_feedback_rate` bernilai `null`.
- **Rate Limiter In-Memory:** Pembatas laju untuk login, chat web, chat Telegram, dan generator promosi saat ini berjalan di memori proses. Cocok untuk skala demo/instance tunggal Cloud Run; untuk _scale-out_ multi-instance skala produksi, penyimpanan state rate limiter perlu dipindahkan ke Redis/Memorystore.
- **Status Aktivasi Telegram & Cloud Scheduler di Produksi:** Seluruh kode webhook Telegram (`/api/v1/telegram/webhook`) dan endpoint job harian (`reminder-h1`, `feedback-h1`) sudah selesai dan lulus uji unit dengan pengaman _fail-closed_ (`503` jika secret kosong). Aktivasi penuh di Cloud Run (pembuatan secret `telegram-bot-token`/`telegram-webhook-secret`, registrasi webhook, dan pembuatan 2 job Cloud Scheduler) mengikuti tahapan pada [docs/deployment.md](docs/deployment.md) dan status terkininya dicatat di [`infra-gcp.md`](https://github.com/ASAH-A26-CS286/javara-events-pm/blob/main/aktual/infra-gcp.md).
- **Deploy Manual Terkendali:** CI otomatis sudah aktif di GitHub Actions, sedangkan CD ke Cloud Run belum diotomatiskan (masih dieksekusi manual melalui `gcloud` sesuai [docs/deployment.md](docs/deployment.md)).
