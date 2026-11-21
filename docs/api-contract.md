# Kontrak API — Javara Event Management & AI-Powered Promotional Content

- **ID Tim:** A26-CS286
- **Referensi WBS:** 1.1.3 (PJ: Bardana · Pendukung: Naufal, Aminadab, Krisna · Sinkronisasi FE: Farrel, DS: Zaky)
- **Versi:** v1.0-draft (21 November 2026)
- **Status:** Menunggu review & kesepakatan tim (target final: 23 November 2026)

---

## 1. Konvensi Umum & Keamanan

### 1.1 Base URL
| Layanan | Lokal (Development) | Production (Cloud Run) |
| :--- | :--- | :--- |
| **Back-End (`javara-events-api`)** | `http://localhost:3000/api/v1` | `https://<be-cloud-run-url>/api/v1` |
| **AI Service (`javara-events-ai`)** | `http://localhost:8000` | `https://<ai-cloud-run-url>` |

> **Catatan Arsitektur:** *Front-End* dan Telegram **tidak pernah** memanggil `javara-events-ai` maupun `javara-events-slm` secara langsung. Seluruh permintaan ke AI melalui *Back-End* Express, dan `javara-events-slm` (Ollama) hanya dapat dipanggil secara internal oleh `javara-events-ai`.

### 1.2 Autentikasi & Header Wajib
| Jalur Komunikasi | Header | Keterangan |
| :--- | :--- | :--- |
| **FE ke BE (Endpoint Admin)** | `Authorization: Bearer <jwt_token>` | Wajib untuk semua endpoint manajemen event, pendaftar, kehadiran, generator promosi, dan dashboard admin. |
| **BE ke AI Service** | `X-API-Key: <AI_INTERNAL_API_KEY>` | Wajib untuk semua endpoint AI kecuali `GET /health`. Permintaan tanpa key atau key salah ditolak dengan HTTP `401`. |
| **Telegram ke BE (Webhook)** | `X-Telegram-Bot-Api-Secret-Token: <secret>` | Verifikasi keaslian payload webhook Telegram. |
| **Cloud Scheduler ke BE (Internal Job)** | `X-Internal-Job-Key: <INTERNAL_JOB_KEY>` | Melindungi endpoint job harian reminder H-1 dan feedback H+1. |

### 1.3 Format Response Standar

**Response Sukses (Back-End `/api/v1/...`)**
```json
{
  "success": true,
  "message": "Data berhasil diambil",
  "data": {},
  "meta": {
    "timestamp": "2026-11-21T08:00:00.000Z"
  }
}
```

**Response Error Standar (Berlaku untuk BE dan AI Service)**
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Pesan error yang jelas dan aman ditampilkan atau dicatat",
    "details": [
      {
        "field": "contact",
        "reason": "Format kontak tidak valid"
      }
    ]
  },
  "meta": {
    "timestamp": "2026-11-21T08:00:00.000Z"
  }
}
```

### 1.4 Konvensi Tipe Data
- **Format Tanggal & Waktu:** ISO 8601 UTC (`YYYY-MM-DDTHH:mm:ssZ`), misal `2026-12-05T03:00:00Z` (tampilan lokal WIB di sisi FE/bot).
- **Penamaan Field JSON:** `snake_case` pada seluruh payload BE dan AI Service agar konsisten antara PostgreSQL/Prisma, Python/FastAPI, dan dataset Data Science.
- **Enum Lokasi Event (`location_type`):** `javara_store_kemang` | `partner_location`
- **Enum Status Event (`status`):** `draft` | `published` | `ongoing` | `completed` | `cancelled`
- **Enum Kanal Chat (`channel`):** `web` | `telegram`
- **Enum Sentimen (`sentiment`):** `positif` | `negatif`

---

## 2. Kontrak BE <-> AI Service (`javara-events-ai`)

Semua endpoint di bawah ini memerlukan header `X-API-Key` (kecuali `GET /health`) dan `Content-Type: application/json`.

### 2.1 Health Check
- **Endpoint:** `GET /health`
- **Response `200 OK`:**
```json
{
  "status": "ok",
  "service": "javara-events-ai",
  "models_loaded": {
    "intent": true,
    "sentiment": true,
    "rag_index": true
  },
  "timestamp": "2026-11-21T08:00:00Z"
}
```

---

### 2.2 Klasifikasi Intent Chatbot (Main Quest — WBS 6)
- **Endpoint:** `POST /predict-intent`
- **Timeout Rekomendasi di BE:** 5 detik

**Request Body**
```json
{
  "text": "min acara masak weekend ini jam berapa ya di kemang?"
}
```

**Response `200 OK`**
```json
{
  "intent": "tanya_event",
  "confidence": 0.91,
  "is_confident": true,
  "threshold": 0.60,
  "model_used": "tfidf-linear-svm-v1",
  "scores": {
    "tanya_event": 0.91,
    "cara_daftar": 0.04,
    "info_javara": 0.03,
    "hubungi_admin": 0.01,
    "di_luar_konteks": 0.01
  }
}
```
> **Aturan Nilai:**
> - Daftar 5 intent valid: `tanya_event`, `cara_daftar`, `info_javara`, `hubungi_admin`, `di_luar_konteks`.
> - Jika `confidence < threshold`, maka `is_confident` bernilai `false` dan sistem mengarahkan ke klarifikasi atau `di_luar_konteks`.

---

### 2.3 Klasifikasi Sentimen Feedback Peserta (Side Quest — WBS 9)
- **Endpoint:** `POST /predict-sentiment`
- **Timeout Rekomendasi di BE:** 5 detik
- **Penggunaan:** Dipanggil real-time saat peserta membalas pesan feedback H+1 di Telegram (WBS 4.7.9), serta lewat skrip *backfill* untuk data seed (WBS 4.4.1).

**Request Body (Single)**
```json
{
  "text": "Workshopnya seru banget, chefnya ramah dan bahan pangannya menarik!",
  "event_id": "evt_001"
}
```

**Response `200 OK`**
```json
{
  "sentiment": "positif",
  "confidence": 0.94,
  "model_used": "tfidf-logreg-sentiment-v1",
  "label": "Hasil klasifikasi model AI"
}
```

*(Opsional untuk efisiensi backfill data seed)*
- **Endpoint:** `POST /predict-sentiment/batch`
- **Request Body:** `{ "items": [{ "id": "fb_001", "text": "..." }] }`
- **Response `200 OK`:** `{ "results": [{ "id": "fb_001", "sentiment": "positif", "confidence": 0.94 }], "model_used": "tfidf-logreg-sentiment-v1" }`

---

### 2.4 Generator Caption Promosi (Main Quest — WBS 7)
- **Endpoint:** `POST /generate-caption`
- **Timeout Rekomendasi di BE:** 25 detik
- **Fallback Chain (dikelola AI Service):** Gemini (teks) -> Claude -> Caption template dari data event.

**Request Body**
```json
{
  "event": {
    "id": "evt_001",
    "title": "Workshop Fermentasi Pangan Nusantara",
    "theme": "Kuliner & Fermentasi",
    "description": "Belajar membuat olahan fermentasi alami dari bahan lokal Indonesia.",
    "scheduled_at": "2026-12-05T03:00:00Z",
    "location_type": "javara_store_kemang",
    "location_name": "Javara Store Kemang, Jakarta Selatan",
    "collaborator": "Chef Budi & Komunitas Pangan Lokal",
    "target_participants": 30,
    "registration_url": "https://javara-events.web.app/events/evt_001"
  },
  "is_regenerate": false,
  "attempt": 1
}
```

**Response `200 OK`**
```json
{
  "caption": "Penasaran bagaimana bahan lokal Indonesia diolah menjadi pangan fermentasi yang kaya rasa? Yuk ikuti Workshop Fermentasi Pangan Nusantara bersama Chef Budi & Komunitas Pangan Lokal di Javara Store Kemang...",
  "model_used": "gemini-2.5-flash",
  "fallback_used": false,
  "disclaimer": "Draft AI — wajib ditinjau",
  "latency_ms": 1820
}
```

---

### 2.5 Generator Gambar Promosi 4:5 & 9:16 (Main Quest — WBS 7)
- **Endpoint:** `POST /generate-image`
- **Timeout Rekomendasi di BE:** 45 detik
- **Fallback Chain (dikelola AI Service):** Gemini Image (utama) -> Gemini Image (cadangan) -> Background default; seluruh hasil ditempel teks event (judul, tanggal, lokasi, kolaborator) menggunakan Pillow.

**Request Body**
```json
{
  "event": {
    "id": "evt_001",
    "title": "Workshop Fermentasi Pangan Nusantara",
    "theme": "Kuliner & Fermentasi",
    "scheduled_at": "2026-12-05T03:00:00Z",
    "location_type": "javara_store_kemang",
    "location_name": "Javara Store Kemang, Jakarta Selatan",
    "collaborator": "Chef Budi & Komunitas Pangan Lokal"
  },
  "ratios": ["4:5", "9:16"],
  "is_regenerate": false
}
```

**Response `200 OK`**
```json
{
  "images": [
    {
      "ratio": "4:5",
      "mime_type": "image/png",
      "width": 1080,
      "height": 1350,
      "image_base64": "<base64-encoded-png>"
    },
    {
      "ratio": "9:16",
      "mime_type": "image/png",
      "width": 1080,
      "height": 1920,
      "image_base64": "<base64-encoded-png>"
    }
  ],
  "model_used": "imagen-3 / gemini-image",
  "fallback_used": false,
  "disclaimer": "Draft AI — wajib ditinjau",
  "latency_ms": 6420
}
```
> **Alur di Back-End (WBS 4.5.2 – 4.5.5):**
> 1. BE memvalidasi `mime_type === "image/png"` dan ukuran hasil decode maksimal `5 MB` per gambar.
> 2. BE mengunggah kedua gambar ke Cloud Storage privat dengan pola path: `drafts/{eventId}/{draftId}-4x5.png` dan `drafts/{eventId}/{draftId}-9x16.png`.
> 3. Jika upload ke Cloud Storage gagal, caption tetap tersimpan di `promo_drafts`, status gambar dicatat `"failed"`, dan admin dapat mengulang generate gambar.

---

### 2.6 Chatbot "Tanya Javara" (Main Quest Intent + Side Quest RAG/SLM — WBS 6 & 8)
- **Endpoint:** `POST /chat`
- **Timeout Rekomendasi di BE:** 30 detik (memberi ruang batas waktu SLM sekitar 20 detik + fallback Gemini).
- **Konteks Event:** Back-End mengirimkan konteks event di setiap request sehingga `javara-events-ai` tidak perlu mengakses database.

**Request Body**
```json
{
  "message": "Apa aja produk unggulan di Javara Store Kemang?",
  "channel": "web",
  "session_id": "anon_web_8921a",
  "telegram_chat_id": null,
  "event_context": {
    "current_event": {
      "id": "evt_001",
      "title": "Workshop Fermentasi Pangan Nusantara",
      "theme": "Kuliner & Fermentasi",
      "scheduled_at": "2026-12-05T03:00:00Z",
      "location_type": "javara_store_kemang",
      "location_name": "Javara Store Kemang, Jakarta Selatan",
      "collaborator": "Chef Budi",
      "status": "published",
      "registration_url": "https://javara-events.web.app/events/evt_001"
    },
    "registered_events": [],
    "upcoming_events": [
      {
        "id": "evt_001",
        "title": "Workshop Fermentasi Pangan Nusantara",
        "scheduled_at": "2026-12-05T03:00:00Z",
        "location_name": "Javara Store Kemang, Jakarta Selatan",
        "registration_url": "https://javara-events.web.app/events/evt_001"
      }
    ]
  }
}
```
> **Catatan Kanal:**
> - Pada kanal `web`: `current_event` diisi event yang sedang dibuka peserta (jika di halaman detail event) atau `null` (jika di halaman daftar event); `registered_events` bernilai `[]`.
> - Pada kanal `telegram`: `telegram_chat_id` diisi ID chat peserta; `registered_events` diisi daftar event yang didaftarkan oleh akun Telegram tersebut; `current_event` bernilai `null`.

**Response `200 OK`**
```json
{
  "reply": "Javara Store Kemang menghadirkan berbagai produk pangan natural, organik, dan artisan Indonesia seperti rempah, madu hutan, beras warisan, serta ruang pengalaman Javara Culture. Yuk mampir juga ke event terdekat kami: Workshop Fermentasi Pangan Nusantara pada 5 Desember 2026!",
  "intent": "info_javara",
  "confidence": 0.89,
  "route": "rag",
  "model_used": "javara-slm-qwen-3b",
  "fallback_used": false,
  "escalate_to_admin": false,
  "latency_ms": 4120
}
```
> **Aturan Routing & Escalation:**
> - `tanya_event` -> dijawab dari `event_context` tanpa LLM (`route: "event_context"`, `model_used: "rule-based"`).
> - `cara_daftar` -> dijawab template + tautan pendaftaran (`route: "template"`).
> - `info_javara` -> RAG + SLM self-host -> fallback Gemini -> fallback template (`route: "rag"`).
> - `hubungi_admin` -> jika `channel: "telegram"`, `escalate_to_admin: true` (BE meneruskan pesan ke grup Telegram admin); jika `channel: "web"`, `escalate_to_admin: false` dan `reply` mengarahkan pengguna ke bot Telegram (WBS 4.8.1).
> - `di_luar_konteks` -> penolakan sopan tanpa LLM (`route: "out_of_scope"`).

---

## 3. Kontrak API Data Dashboard & Feedback (BE <-> FE / DS — WBS 4.6)

Semua endpoint dashboard memerlukan `Authorization: Bearer <jwt_token>`.

### 3.1 Agregasi Metrik & Tren Performa Event (WBS 4.6.1)
- **Endpoint:** `GET /api/v1/dashboard/summary`
- **Query Parameters (semua opsional):**
  - `location_type`: `all` | `javara_store_kemang` | `partner_location` (default: `all`)
  - `start_date`: `YYYY-MM-DD`
  - `end_date`: `YYYY-MM-DD`
  - `theme`: string (misal `Kuliner & Fermentasi`)

**Definisi Metrik (Selaras WBS 5.3.1):**
- $\text{fill\_rate} = \frac{\text{total\_registrations}}{\text{target\_participants}}$ (jika target 0, hasil `null`)
- $\text{attendance\_rate} = \frac{\text{total\_attendances}}{\text{total\_registrations}}$ (jika pendaftar 0, hasil `null`)
- $\text{achievement\_rate} = \frac{\text{total\_attendances}}{\text{target\_participants}}$ (jika target 0, hasil `null`)
- $\text{no\_show\_rate} = 1 - \text{attendance\_rate}$
- $\text{positive\_feedback\_rate} = \frac{\text{total\_positive\_feedbacks}}{\text{total\_feedbacks}}$ (jika total feedback 0, hasil `null`)

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Ringkasan performa event berhasil diambil",
  "data": {
    "is_synthetic_data": true,
    "data_label": "Data synthetic",
    "filters_applied": {
      "location_type": "all",
      "start_date": "2026-01-01",
      "end_date": "2026-12-31",
      "theme": null
    },
    "kpi": {
      "total_events": 300,
      "total_target": 9000,
      "total_registrations": 7650,
      "total_attendances": 6502,
      "fill_rate": 0.85,
      "attendance_rate": 0.85,
      "achievement_rate": 0.7224,
      "no_show_rate": 0.15,
      "total_feedbacks": 1240,
      "positive_feedback_rate": 0.82
    },
    "location_comparison": [
      {
        "location_type": "javara_store_kemang",
        "total_events": 180,
        "fill_rate": 0.88,
        "attendance_rate": 0.87,
        "achievement_rate": 0.7656,
        "positive_feedback_rate": 0.85
      },
      {
        "location_type": "partner_location",
        "total_events": 120,
        "fill_rate": 0.80,
        "attendance_rate": 0.82,
        "achievement_rate": 0.656,
        "positive_feedback_rate": 0.78
      }
    ],
    "trends": [
      {
        "period": "2026-10",
        "total_events": 25,
        "total_target": 750,
        "total_registrations": 640,
        "total_attendances": 550,
        "fill_rate": 0.8533,
        "attendance_rate": 0.8594,
        "achievement_rate": 0.7333,
        "positive_feedback_rate": 0.84
      }
    ],
    "events": [
      {
        "event_id": "evt_001",
        "title": "Workshop Fermentasi Pangan Nusantara",
        "theme": "Kuliner & Fermentasi",
        "location_type": "javara_store_kemang",
        "scheduled_at": "2026-12-05T03:00:00Z",
        "target_participants": 30,
        "registrations_count": 28,
        "attendances_count": 25,
        "fill_rate": 0.9333,
        "attendance_rate": 0.8929,
        "achievement_rate": 0.8333,
        "positive_feedback_rate": 0.90
      }
    ]
  }
}
```

---

### 3.2 Daftar Feedback Peserta & Panel Sentimen (WBS 4.6.2 & 3.5.2)
- **Endpoint:** `GET /api/v1/feedbacks` (atau per event: `GET /api/v1/events/:eventId/feedbacks`)
- **Query Parameters (opsional):**
  - `event_id`: string
  - `sentiment`: `positif` | `negatif`
  - `limit`: integer (default: `20`, maks: `100`)
  - `page`: integer (default: `1`)

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Daftar feedback berhasil diambil",
  "data": {
    "classification_label": "Hasil klasifikasi model AI",
    "summary": {
      "total": 40,
      "positif": 34,
      "negatif": 6,
      "positive_feedback_rate": 0.85
    },
    "items": [
      {
        "id": "fb_102",
        "event_id": "evt_001",
        "event_title": "Workshop Fermentasi Pangan Nusantara",
        "text": "Ruangan agak panas dan mulai sedikit terlambat dari jadwal.",
        "sentiment": "negatif",
        "confidence": 0.88,
        "created_at": "2026-12-06T04:15:00Z"
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total_items": 40,
      "total_pages": 2
    }
  }
}
```

---

## 4. Ringkasan Endpoint Inti Back-End (`/api/v1/...`)

Untuk sinkronisasi dengan *Front-End* (Farrel), Telegram, dan Cloud Scheduler:

| Domain | Method & Endpoint | Akses | WBS | Keterangan |
| :--- | :--- | :--- | :--- | :--- |
| **Health** | `GET /api/v1/health` | Publik | 4.1.1 | Status layanan BE |
| **Auth** | `POST /api/v1/auth/login` | Publik | 4.3.1 | Login admin -> JWT |
| **Events** | `GET /api/v1/events` | Publik / Admin | 4.2.1 | Daftar event (filter status, tema, lokasi) |
| **Events** | `GET /api/v1/events/:eventId` | Publik / Admin | 4.2.1 | Detail satu event |
| **Events** | `POST /api/v1/events` | Admin | 4.2.1 | Buat event baru |
| **Events** | `PATCH /api/v1/events/:eventId` | Admin | 4.2.1 | Perbarui data atau status event |
| **Events** | `DELETE /api/v1/events/:eventId` | Admin | 4.2.1 | Hapus event (hanya jika belum ada pendaftar / soft delete) |
| **Pendaftaran** | `POST /api/v1/events/:eventId/registrations` | Publik | 4.2.2 | Daftar event + cegah ganda + opsi opt-in Telegram (mengembalikan deep link jika opt-in) |
| **Pendaftaran** | `GET /api/v1/events/:eventId/registrations` | Admin | 4.2.2 | Daftar pendaftar + status kehadiran per event |
| **Kehadiran** | `PATCH /api/v1/events/:eventId/attendances/:registrationId` | Admin | 4.2.3 | Tandai/batalkan kehadiran aktual peserta |
| **Promo Drafts** | `POST /api/v1/events/:eventId/promo-drafts/generate` | Admin | 4.4.2 | Trigger generate caption + gambar 4:5 & 9:16 via AI Service + simpan ke GCS & DB |
| **Promo Drafts** | `GET /api/v1/events/:eventId/promo-drafts` | Admin | 4.4.3 | Riwayat draft promosi + signed URL berumur 15 menit |
| **Promo Drafts** | `PATCH /api/v1/promo-drafts/:draftId` | Admin | 4.4.3 | Simpan suntingan caption oleh admin |
| **Promo Drafts** | `GET /api/v1/promo-drafts/:draftId/download` | Admin | 4.5.4 | Hasilkan signed URL baru (15 menit) untuk pratinjau/unduh PNG (`?ratio=4:5` atau `9:16`) |
| **Chat Web** | `POST /api/v1/chat` | Publik (Rate-limited) | 4.8.1 | Widget chat "Tanya Javara" anonim -> BE kirim konteks event ke AI `/chat` -> log ke `chat_logs` |
| **Telegram** | `POST /api/v1/telegram/webhook` | Telegram Secret | 4.7.2 | Penautan `/start <token>`, `/stop`, balasan feedback H+1, & penerusan pesan ke `/chat` |
| **Jobs** | `POST /api/v1/internal/jobs/reminder-h1` | Internal Job Key | 4.7.5 | Trigger Cloud Scheduler harian untuk reminder H-1 |
| **Jobs** | `POST /api/v1/internal/jobs/feedback-h1` | Internal Job Key | 4.7.8 | Trigger Cloud Scheduler harian untuk permintaan feedback H+1 |

---

## 5. Standar Kode HTTP & Penanganan Error

| HTTP Status | `error.code` | Penyebab | Penanganan di BE / FE |
| :--- | :--- | :--- | :--- |
| `400` | `BAD_REQUEST` | JSON rusak atau parameter query tidak valid | Tampilkan pesan spesifik ke pengguna |
| `401` | `UNAUTHORIZED` | Token JWT / `X-API-Key` / secret webhook kosong atau salah | Arahkan admin ke halaman login (FE) atau tolak request (AI/Webhook) |
| `403` | `FORBIDDEN` | Akses tidak diizinkan untuk resource terkait | Tampilkan pesan akses ditolak |
| `404` | `NOT_FOUND` | `eventId`, `draftId`, atau `registrationId` tidak ditemukan | Tampilkan pesan data tidak ditemukan |
| `409` | `DUPLICATE_REGISTRATION` | Kontak sudah terdaftar pada event yang sama | Tampilkan pesan "Kontak ini sudah terdaftar di event ini" |
| `422` | `VALIDATION_ERROR` | Input gagal validasi Joi / Pydantic (kolom wajib kosong, `target_participants` tidak valid, teks chat terlalu panjang) | Sorot kolom yang salah dengan `error.details` |
| `429` | `RATE_LIMIT_EXCEEDED` | Terlalu banyak request di `POST /api/v1/chat` atau batas generate promosi tercapai | Tampilkan pesan untuk menunggu sejenak |
| `502` | `AI_SERVICE_ERROR` | `javara-events-ai` mengembalikan error tidak terduga | Catat log + kembalikan pesan ramah agar UI tidak crash |
| `503` | `AI_QUOTA_EXCEEDED` | Kuota API eksternal habis dan fallback gagal | Tampilkan pesan layanan AI sedang sibuk & tombol coba lagi |
| `504` | `AI_SERVICE_TIMEOUT` | AI service / SLM melewati batas timeout | Tampilkan pesan waktu tunggu habis & opsi coba ulang |
| `500` | `INTERNAL_SERVER_ERROR` | Kesalahan tak terduga di server | Jangan bocorkan stack trace ke client |

---

## 6. Poin Konfirmasi untuk Tim (Sebelum Final 23 Nov)

1. **Untuk Krisna (Data Science — WBS 1.1.4):**
   - Apakah enum `location_type` (`javara_store_kemang` | `partner_location`) dan `status` event di atas sudah cocok dengan Kontrak Data dataset synthetic v1?
   - Apakah ada kolom tambahan di tabel `events`, `registrations`, `attendances`, atau `feedbacks` yang dibutuhkan untuk EDA/dashboard (misal `is_synthetic`, `registered_at`, atau format kontak)?
2. **Untuk Aminadab (AI Engineer — WBS 6.2.1 & 6.1.1):**
   - Apakah struktur `event_context` pada `POST /chat` (`current_event`, `registered_events`, `upcoming_events`) sudah cukup untuk menjawab intent `tanya_event` dan ajakan event terdekat pada RAG?
   - Apakah format output `POST /predict-intent` dan `POST /predict-sentiment` (termasuk opsi `/batch` untuk backfill) sudah sesuai dengan rencana FastAPI di `javara-events-ai`?
3. **Untuk Naufal (AI Engineer — WBS 7.3.1 & 8.2):**
   - Untuk `POST /generate-image`, apakah nyaman mengembalikan `image_base64` per rasio (`4:5` dan `9:16`) dalam satu respons JSON agar BE bisa langsung validasi dan upload ke Cloud Storage?
   - Apakah batas timeout BE (`25s` caption, `45s` gambar, `30s` chat/SLM) sudah aman terhadap cold start Cloud Run & Ollama?
4. **Untuk Farrel (Front-End) & Zaky (Data Science):**
   - Apakah struktur respons `GET /api/v1/dashboard/summary` dan `GET /api/v1/feedbacks` sudah mencakup seluruh kebutuhan grafik, filter, dan panel feedback di UI?