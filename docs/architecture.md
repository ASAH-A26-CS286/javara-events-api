# Arsitektur Sistem & Skema Database — Javara Events

> Dokumen ini menjelaskan arsitektur sistem dan skema database **Javara Events** untuk Capstone Asah 2026 Tim **A26-CS286**.
> Selaras dengan Kontrak API, skema aktual [prisma/schema.prisma](../prisma/schema.prisma), dan peta infrastruktur [javara-events-pm/aktual/infra-gcp.md](https://github.com/ASAH-A26-CS286/javara-events-pm/blob/main/aktual/infra-gcp.md).

---

## 1. Gambaran Umum Arsitektur (8 Komponen)

Sistem **Javara Events** dibagi menjadi layanan modular yang terpisah antara antarmuka pengguna, orkestrasi bisnis & data, layanan AI/ML, serta infrastruktur cloud terkelola di Google Cloud Platform (`asah-a26-cs286`, region `asia-southeast2` Jakarta) dan Neon PostgreSQL.

```mermaid
flowchart LR
  subgraph Client["Pengguna & Kanal Eksternal"]
    FE["Front-End Web<br/>React + Vite (Firebase Hosting)"]
    TG["Telegram Bot API<br/>@javara_events_a26_bot"]
    CS["Cloud Scheduler<br/>Cron Harian WIB"]
  end

  subgraph Core["Back-End & Data"]
    API["Back-End API<br/>Express 5 + Prisma 7<br/>(Cloud Run: javara-events-api)"]
    MIG["Cloud Run Job<br/>javara-events-api-migrate"]
    DB[("Neon PostgreSQL<br/>8 Tabel Relasional")]
    GCS[("Cloud Storage (GCS)<br/>javara-events-content")]
  end

  subgraph AIStack["Layanan AI & Model"]
    AI["AI Service<br/>FastAPI (Cloud Run: javara-events-ai)"]
    SLM["SLM Service<br/>Ollama gemma4:e2b<br/>(Cloud Run Privat: javara-events-slm)"]
    GEM["Gemini API<br/>Caption, Gambar, Fallback RAG"]
    KB[("ChromaDB<br/>Knowledge Base Javara")]
  end

  FE -- "REST HTTPS /api/v1<br/>(Publik & Bearer JWT)" --> API
  TG -- "Webhook HTTPS<br/>(X-Telegram-Bot-Api-Secret-Token)" --> API
  API -- "Bot API sendMessage" --> TG
  CS -- "POST /internal/jobs/*<br/>(X-Internal-Job-Key)" --> API

  API -- "Prisma PG Adapter" --> DB
  MIG -- "prisma migrate deploy" --> DB
  API -- "Upload PNG & Signed URL v4" --> GCS
  FE -. "Pratinjau & Unduh PNG (15 mnt)" .-> GCS

  API -- "REST Internal<br/>(X-API-Key + X-Request-Id)" --> AI
  AI -- "GCP ID Token (Privat)" --> SLM
  AI -- "HTTPS API Key" --> GEM
  AI -- "Retrieval RAG" --> KB
```

### Ringkasan 8 Komponen Sistem

|  #  | Komponen                              | Teknologi & Lokasi                                                                           | Peran Utama                                                                                                                                          | Autentikasi / Proteksi                                                            |
| :-: | :------------------------------------ | :------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------- |
|  1  | **Front-End (`javara-events-web`)**   | React + Vite + TypeScript · Firebase Hosting (`https://asah-a26-cs286.web.app`)              | Portal publik peserta (daftar event, RSVP, widget chat) & panel admin (CRUD event, presensi, generator promosi, dashboard & feedback)                | Publik + JWT sesi admin di klien                                                  |
|  2  | **Back-End (`javara-events-api`)**    | Node.js 24 + Express 5 + TypeScript + Prisma 7 · Cloud Run `javara-events-api` (port `8080`) | Orkestrasi bisnis, validasi Joi, persistensi PostgreSQL, integrasi AI/GCS/Telegram, agregasi KPI dashboard, dan dokumentasi Swagger `/api/v1/docs`   | Publik (event/RSVP/chat) · Bearer JWT HS256 (admin) · Secret token (webhook/jobs) |
|  3  | **AI Service (`javara-events-ai`)**   | Python + FastAPI · Cloud Run `javara-events-ai`                                              | Klasifikasi intent (5 kelas), klasifikasi sentimen (`positive`/`negative`), routing chatbot + RAG, serta generator caption & gambar (`4:5` & `9:16`) | Header `X-API-Key` (`INTERNAL_API_KEY`)                                           |
|  4  | **SLM Service (`javara-events-slm`)** | Ollama (`gemma4:e2b`) · Cloud Run privat `javara-events-slm` (4 vCPU, 8 GiB)                 | Generator utama RAG `info_javara` yang di-host mandiri tanpa ketergantungan penuh ke API eksternal                                                   | Privat — hanya invoker SA `javara-events-ai` via GCP ID Token                     |
|  5  | **Database (Neon PostgreSQL)**        | PostgreSQL terkelola (Neon) · migrasi via Cloud Run Job `javara-events-api-migrate`          | Penyimpanan tunggal sumber kebenaran (_source of truth_) untuk 8 entitas operasional & log AI                                                        | Connection string di Secret Manager (`database-url`), TLS                         |
|  6  | **Object Storage (GCS)**              | Google Cloud Storage · `javara-events-content` (prod) / `javara-events-content-dev` (dev)    | Penyimpanan poster PNG promosi rasio `4:5` (`1080×1350`) dan `9:16` (`1080×1920`) pada path `drafts/{eventId}/{draftId}-{4x5\|9x16}.png`             | Bucket privat · akses baca lewat Signed URL v4 (masa berlaku 15 menit)            |
|  7  | **Telegram Bot API**                  | Bot `@javara_events_a26_bot` · Webhook ke `/api/v1/telegram/webhook`                         | Penautan akun peserta (`/start <token>`), opt-out (`/stop`), pengingat H-1, survei feedback H+1, dan chatbot Telegram + eskalasi ke grup admin       | Header `X-Telegram-Bot-Api-Secret-Token` + filter chat `private`                  |
|  8  | **Cloud Scheduler**                   | Google Cloud Scheduler (`asia-southeast2`, zona waktu `Asia/Jakarta`)                        | Memicu job harian pengingat H-1 (`reminder-h1`) dan permintaan feedback H+1 (`feedback-h1`) secara idempoten                                         | Header `X-Internal-Job-Key` (fail-closed `503` jika secret belum dikonfigurasi)   |

---

## 2. Alur Integrasi & Data Antar-Layanan

### 2.1 Pendaftaran Peserta & Penautan Telegram

1. Peserta mendaftar lewat `POST /api/v1/events/:eventId/registrations` tanpa login.
2. Back-End memvalidasi format nama/kontak, memastikan event berstatus `published`/`ongoing`, dan menegakkan keunikan `(event_id, user_contact)` (`409 DUPLICATE_REGISTRATION` bila ganda).
3. Jika `telegram_opt_in = true`, Back-End menghasilkan `telegram_link_token` acak unik dan mengembalikan deep-link `https://t.me/<TELEGRAM_BOT_USERNAME>?start=<token>`.
4. Saat peserta menekan **Start** di Telegram, webhook menyimpan pasangan `(registration_id, chat_id)` ke `telegram_links` lalu menghapus token satu pakai.

### 2.2 Generator Konten Promosi AI & Penyimpanan GCS

1. Admin memicu `POST /api/v1/events/:eventId/promo-drafts/generate` (dibatasi maks **10 generate/event/hari WIB** dan rate limit 10 permintaan/menit/admin).
2. Back-End mengirim snapshot metadata event ke `javara-events-ai` (`/generate-caption` dan `/generate-image` untuk rasio `4:5` & `9:16`) dengan header `X-API-Key` dan `X-Request-Id`.
3. Back-End memvalidasi setiap buffer gambar (MIME `image/png`, ukuran ≤ 5 MB, signature PNG + dimensi IHDR exact `1080×1350` untuk `4:5` dan `1080×1920` untuk `9:16`), lalu mengunggahnya ke GCS.
4. Jika salah satu atau kedua gambar gagal diunggah, caption **tetap disimpan** di `promo_drafts` dengan status rasio gagal `failed`; admin dapat mengulang lewat `POST /api/v1/promo-drafts/:draftId/retry-image` (maks **3× retry/draft**).
5. Pratinjau dan unduh gambar memakai Signed URL v4 sementara (berlaku **15 menit**), baik langsung pada respons draft maupun lewat `GET /api/v1/promo-drafts/:draftId/download?ratio=4:5|9:16`.

### 2.3 Chatbot Multi-Kanal (Web & Telegram) + Eskalasi Admin

1. Pertanyaan dari widget web (`POST /api/v1/chat`) maupun chat privat Telegram (`POST /api/v1/telegram/webhook`) dikenai rate limit **10 pesan/menit** (per IP & `session_id` untuk web; per `chat_id` untuk Telegram).
2. Back-End menyusun `event_context` dari event aktif di PostgreSQL (dan daftar event terdaftar bila dari Telegram) lalu memanggil `POST /chat` pada `javara-events-ai`.
3. AI Service mengklasifikasikan intent (`tanya_event`, `cara_daftar`, `info_javara`, `hubungi_admin`, `di_luar_konteks`), melakukan routing (RAG `SLM → Gemini → template` untuk `info_javara`), dan mengembalikan jawaban + metadata (`intent`, `confidence`, `route`, `model_used`, `fallback_used`, `escalate_to_admin`).
4. Back-End mencatat seluruh percakapan (termasuk kasus error) ke `chat_logs`. Khusus kanal Telegram, jika `escalate_to_admin = true` dan `TELEGRAM_ADMIN_GROUP_CHAT_ID` diset, pesan peserta beserta nama tampilan diteruskan ke grup admin.

### 2.4 Pengingat H-1 & Siklus Feedback H+1 → Sentimen → Dashboard

1. **Job Reminder H-1 (`POST /api/v1/internal/jobs/reminder-h1`):** Mencari pendaftar dengan `telegram_opt_in = true`, punya `telegram_links`, `reminded_at IS NULL`, pada event berstatus `published`/`ongoing` yang dijadwalkan besok (tanggal kalender WIB). Pengiriman idempoten (`reminded_at` langsung ditandai setelah terkirim) dan kegagalan per peserta (mis. bot diblokir `403`) dicatat tanpa menghentikan batch.
2. **Job Feedback H+1 (`POST /api/v1/internal/jobs/feedback-h1`):** Mencari peserta yang **hadir** (`attendances.is_attended = true`), punya `telegram_links`, `feedback_requested_at IS NULL`, pada event kemarin (WIB). Setelah pesan terkirim, `telegram_links.awaiting_feedback = true` dan `feedback_expires_at = now + 48 jam`.
3. **Tangkap Balasan Feedback:** Pesan teks bebas pertama dari peserta dalam jendela 48 jam ditangkap sebagai feedback (tidak diteruskan ke chatbot), diklasifikasikan sentimennya lewat `POST /predict-sentiment` pada `javara-events-ai` (bila AI gagal, tetap tersimpan dengan `sentiment = null` agar bisa di-backfill lewat `npm run db:backfill:sentiment`), lalu `awaiting_feedback` dimatikan agar pesan berikutnya kembali ke chatbot normal.
4. **Agregasi Dashboard (`GET /api/v1/dashboard/summary`):** Mengagregasi KPI, perbandingan lokasi, tren bulanan WIB, dan daftar event untuk status aktif (`published`, `ongoing`, `completed`; `draft` & `cancelled` dikecualikan). Khusus metrik berbasis kehadiran (`attendance_rate`, `achievement_rate`, `no_show_rate`), pembilang & penyebut hanya mengambil event berstatus `completed`.

### 2.5 Alur Data Antar-Repository

- **`javara-events-data` → `javara-events-api`:** 4 berkas CSV bersih (`events_clean.csv`, `registrations_clean.csv`, `attendances_clean.csv`, `feedbacks_clean.csv`) disalin dari `javara-events-data/data/clean/` ke `prisma/seed-data/` (di-gitignore) lewat `npm run db:seed:sync`, lalu dimuat ke PostgreSQL lewat `npm run db:seed` (`is_synthetic = true`, `feedbacks.sentiment = null` menunggu backfill AI).
- **`javara-events-data` → `javara-events-ai`:** Dokumen knowledge base disalin dari `javara-events-data/data/knowledge-base/` ke `javara-events-ai` untuk diindeks ke ChromaDB.

---

## 3. Skema Database (8 Tabel & 5 Enum)

Sumber kebenaran skema berada di [prisma/schema.prisma](../prisma/schema.prisma) dan dimigrasikan melalui folder [prisma/migrations](../prisma/migrations).

### 3.1 Entity-Relationship Diagram (ERD)

> **Catatan:** Diagram di bawah menampilkan kolom inti setiap tabel agar mudah dibaca (ringkas). Kolom metadata audit tambahan pada `promo_drafts` (seperti `*_error_code`, `*_model_used`, `*_fallback_used`, `image_latency_ms`, dan `request_id`) terdokumentasi lengkap pada [prisma/schema.prisma](../prisma/schema.prisma).

```mermaid
erDiagram
  events ||--o{ registrations : "memiliki"
  events ||--o{ attendances : "mencatat"
  events ||--o{ feedbacks : "menerima"
  events ||--o{ promo_drafts : "menghasilkan"
  events ||--o{ chat_logs : "konteks opsional"

  registrations ||--o| attendances : "presensi 1:1"
  registrations ||--o| feedbacks : "ulasan 1:1"
  registrations ||--o| telegram_links : "tautan bot 1:1"

  admins ||--o{ promo_drafts : "dibuat oleh"

  events {
    uuid id PK
    string title
    string theme
    text description
    datetime scheduled_at
    LocationType location_type
    string location_name
    string collaborator
    int target_participants
    EventStatus status
    boolean is_synthetic
    datetime created_at
    datetime updated_at
  }

  registrations {
    uuid id PK
    uuid event_id FK
    string user_name
    string user_contact
    boolean telegram_opt_in
    string telegram_link_token UK
    datetime reminded_at
    datetime feedback_requested_at
    datetime registered_at
  }

  attendances {
    uuid id PK
    uuid registration_id FK,UK
    uuid event_id FK
    boolean is_attended
    datetime attended_at
    string marked_by
  }

  feedbacks {
    uuid id PK
    uuid registration_id FK,UK
    uuid event_id FK
    text feedback_text
    Sentiment sentiment
    float confidence
    datetime submitted_at
  }

  promo_drafts {
    uuid id PK
    uuid event_id FK
    json event_snapshot
    int attempt
    text caption_original
    text caption
    string caption_model_used
    boolean caption_fallback_used
    int caption_latency_ms
    string image_4x5_path
    ImageStatus image_4x5_status
    string image_9x16_path
    ImageStatus image_9x16_status
    int image_retry_count
    uuid created_by FK
    datetime created_at
    datetime updated_at
  }

  admins {
    uuid id PK
    string email UK
    string password_hash
    string name
    datetime created_at
    datetime updated_at
  }

  telegram_links {
    uuid id PK
    uuid registration_id FK,UK
    string chat_id
    string telegram_username
    boolean awaiting_feedback
    datetime feedback_expires_at
    datetime linked_at
    datetime updated_at
  }

  chat_logs {
    uuid id PK
    ChatChannel channel
    string session_id
    string telegram_chat_id
    uuid event_id FK
    text message
    text reply
    string intent
    float confidence
    boolean is_confident
    string route
    string model_used
    boolean fallback_used
    boolean escalate_to_admin
    int latency_ms
    string error_code
    string request_id
    datetime created_at
  }
```

### 3.2 Daftar Enum PostgreSQL

| Enum           | Nilai                                                     | Penggunaan                                                                                     |
| :------------- | :-------------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| `LocationType` | `javara_store_kemang`, `partner_location`                 | Klasifikasi lokasi event (`events.location_type`)                                              |
| `EventStatus`  | `draft`, `published`, `ongoing`, `completed`, `cancelled` | Siklus hidup event (`events.status`)                                                           |
| `Sentiment`    | `positive`, `negative`                                    | Hasil klasifikasi sentimen feedback (`feedbacks.sentiment`, nullable bila belum diklasifikasi) |
| `ImageStatus`  | `pending`, `success`, `failed`                            | Status upload gambar `4:5` dan `9:16` di `promo_drafts`                                        |
| `ChatChannel`  | `web`, `telegram`                                         | Kanal asal percakapan di `chat_logs`                                                           |

### 3.3 Ringkasan Tabel, Constraint, & Indeks

| Tabel            | Primary Key & Unique Constraint                                       | Relasi & Perilaku Hapus                                                                                          | Indeks Utama                                           |
| :--------------- | :-------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------- |
| `events`         | `id` (UUID / ID seed `EVT-...`)                                       | Induk bagi `registrations`, `attendances`, `feedbacks`, `promo_drafts` (`CASCADE`), dan `chat_logs` (`SET NULL`) | `(status, scheduled_at)`, `(location_type)`, `(theme)` |
| `registrations`  | `id`; `UNIQUE(event_id, user_contact)`; `UNIQUE(telegram_link_token)` | `event_id → events.id` (`CASCADE`)                                                                               | `(event_id)`                                           |
| `attendances`    | `id`; `UNIQUE(registration_id)`                                       | `registration_id → registrations.id` (`CASCADE`), `event_id → events.id` (`CASCADE`)                             | `(event_id, is_attended)`                              |
| `feedbacks`      | `id`; `UNIQUE(registration_id)`                                       | `registration_id → registrations.id` (`CASCADE`), `event_id → events.id` (`CASCADE`)                             | `(event_id, sentiment)`                                |
| `promo_drafts`   | `id`                                                                  | `event_id → events.id` (`CASCADE`), `created_by → admins.id` (`SET NULL`)                                        | `(event_id, created_at)`                               |
| `admins`         | `id`; `UNIQUE(email)`                                                 | Induk opsional bagi `promo_drafts.created_by`                                                                    | `email` (unik)                                         |
| `telegram_links` | `id`; `UNIQUE(registration_id)`                                       | `registration_id → registrations.id` (`CASCADE`)                                                                 | `(chat_id, awaiting_feedback)`                         |
| `chat_logs`      | `id`                                                                  | `event_id → events.id` (`SET NULL`)                                                                              | `(channel, created_at)`, `(session_id)`                |

---

## 4. Ringkasan Keamanan & Kendali Beban

- **Password Admin:** Di-hash dengan `crypto.scrypt` + salt acak per akun dan dibandingkan menggunakan `crypto.timingSafeEqual` ([src/lib/password.ts](../src/lib/password.ts)).
- **Token Admin:** JWT HS256 (berlaku 24 jam, atau 7 hari bila login dengan `remember_me: true`) ditandatangani dengan `JWT_SECRET` wajib-isi (server menolak boot bila kosong).
- **Rate Limiting:**
  - Login admin (`POST /api/v1/auth/login`): dibatasi per IP untuk menahan brute-force.
  - Chat web (`POST /api/v1/chat`): maks **10 pesan/menit** per IP dan per `session_id` (sliding window berkapasitas memori terbatas).
  - Chat Telegram: maks **10 pesan/menit** per `chat_id` (hanya memproses chat `private`; grup/channel diabaikan).
  - Generator promosi: maks **10 permintaan/menit/admin** dan **10 draft/event/hari (WIB)**; retry gambar maks **3×/draft**.
- **Prinsip Least-Privilege GCP:** Service account runtime Cloud Run `javara-events-api` hanya memiliki izin baca pada secret yang dibutuhkan, akses objek hanya pada bucket `javara-events-content`, serta `serviceAccountTokenCreator` pada dirinya sendiri untuk menandatangani Signed URL v4 tanpa menyimpan file JSON key statis.
