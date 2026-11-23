# Kontrak API — Javara Event Management & AI-Powered Promotional Content

- **ID Tim:** A26-CS286
- **Referensi WBS:** 1.1.3 (PJ: Bardana · Pendukung: Naufal, Aminadab, Krisna · Sinkronisasi FE: Farrel, DS: Zaky)
- **Versi:** v1.1-draft (24 November 2026)
- **Status:** Menunggu review & kesepakatan tim (target final awal: 23 November 2026)
- **Perubahan v1.1:** aturan umum BE ↔ AI (format error, anggaran waktu, `X-Request-Id`, mode mock, WIB) di §2.0; status per rasio di `/generate-image`; skema `session_id`, `registered_events`, dan nilai `route` di `/chat`; penanganan feedback yang gagal diklasifikasi; detail endpoint BE yang memanggil AI (§4.1); pemetaan error AI → BE (§5.2); kode `AI_SERVICE_UNAVAILABLE` menggantikan `AI_QUOTA_EXCEEDED`; pertanyaan konfirmasi baru (§6 poin 5). Bagian yang ditandai **(usulan v1.1)** belum final sampai disepakati.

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
| **BE ke AI Service (Tracing)** *(usulan v1.1)* | `X-Request-Id: <uuid-v4>` | Dibuat BE per request masuk dan diteruskan ke AI service. AI service mencatatnya di log dan mengembalikannya di header respons. BE menyimpannya di `chat_logs` / `promo_drafts` untuk penelusuran error lintas layanan. |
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
- **Format Tanggal & Waktu:** ISO 8601 UTC (`YYYY-MM-DDTHH:mm:ssZ`), misal `2026-12-05T03:00:00Z`. Payload API selalu UTC; teks yang **dibaca manusia** ditulis dalam WIB (`Asia/Jakarta`, UTC+7). Aturan ini berlaku untuk FE, bot Telegram, **dan teks buatan AI service** (caption, teks yang ditempel di gambar, balasan `/chat`). Contoh: `2026-12-05T03:00:00Z` ditulis "Sabtu, 5 Desember 2026 pukul 10.00 WIB".
- **Penamaan Field JSON:** `snake_case` pada seluruh payload BE dan AI Service agar konsisten antara PostgreSQL/Prisma, Python/FastAPI, dan dataset Data Science.
- **Enum Lokasi Event (`location_type`):** `javara_store_kemang` | `partner_location`
- **Enum Status Event (`status`):** `draft` | `published` | `ongoing` | `completed` | `cancelled`
- **Enum Kanal Chat (`channel`):** `web` | `telegram`
- **Enum Sentimen (`sentiment`):** `positif` | `negatif`

---

## 2. Kontrak BE <-> AI Service (`javara-events-ai`)

Semua endpoint di bawah ini memerlukan header `X-API-Key` (kecuali `GET /health`) dan `Content-Type: application/json`.

### 2.0 Aturan Umum BE ↔ AI Service *(usulan v1.1)*

**a. Format error.** Seluruh error dari `javara-events-ai` memakai format standar §1.3, termasuk error validasi. FastAPI secara bawaan mengembalikan `{"detail": [...]}` untuk error validasi, sehingga AI service **wajib** memasang exception handler untuk `RequestValidationError` dan `HTTPException`. Daftar `error.code` dari AI service dan cara BE menerjemahkannya ada di §5.2.

**b. Kuota habis bukan error.** Pada endpoint yang punya rantai fallback (`/generate-caption`, `/generate-image`, dan `/chat` route `rag`), kuota habis, error, atau timeout provider eksternal ditangani di dalam AI service. Hasilnya dilaporkan lewat `fallback_used: true` dan `model_used` (mis. `template`) dengan HTTP `200`. AI service hanya mengembalikan error bila seluruh rantai, termasuk langkah template/background default, gagal.

**c. Anggaran waktu.** AI service harus mengembalikan respons (termasuk hasil fallback terakhir) **sebelum** timeout BE habis. Caranya: AI service menerapkan batas waktu total internal (*deadline*) = timeout BE − 3 detik. Rincian per langkah di bawah adalah usulan dan disesuaikan setelah uji cold start Cloud Run & Ollama.

| Endpoint | Timeout BE | Deadline AI | Rincian langkah (usulan) |
| :--- | :--- | :--- | :--- |
| `/predict-intent`, `/predict-sentiment` | 5 s | 4 s | Model lokal, tanpa fallback |
| `/predict-sentiment/batch` | 60 s | 57 s | Maks 100 item per request |
| `/generate-caption` | 25 s | 22 s | Gemini 10 s → Claude 10 s → template (instan) |
| `/generate-image` | 45 s | 42 s | Kedua rasio diproses paralel; per rasio: Gemini utama 18 s → Gemini cadangan 18 s → background default; Pillow ≤ 3 s |
| `/chat` | 30 s | 27 s | Intent < 1 s; route `rag`: SLM 17 s → Gemini 8 s → template |

**d. Retry di BE.** BE **tidak** mengulang otomatis `/generate-caption`, `/generate-image`, dan `/chat` (biaya kuota & pengguna sedang menunggu). `/predict-sentiment` boleh diulang 1× untuk `502`/`504`; jika tetap gagal, lihat penanganan di §2.3.

**e. Stateless.** AI service tidak menyimpan state antar-request dan tidak mengakses database. Semua konteks yang dibutuhkan (data event, urutan generate, konteks chat) dikirim BE di setiap request.

**f. Mode mock (WBS 6.1.1).** Selama model asli belum siap, AI service dapat berjalan dalam mode mock yang mengembalikan respons statis sesuai kontrak ini dengan `model_used: "mock"`. Bentuk respons mock wajib identik dengan respons asli agar BE tidak perlu diubah saat mock diganti.

**g. Header tracing.** AI service mencatat `X-Request-Id` dari BE di setiap baris log dan mengembalikannya di header respons (§1.2).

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
> - Jika `confidence < threshold`, maka `is_confident` bernilai `false` dan `/chat` menjawab dengan klarifikasi (`route: "clarification"`, lihat §2.6).
> - `text`: string 1–500 karakter setelah di-*trim* *(usulan v1.1)*.
> - BE **tidak** memanggil `/predict-intent` dalam alur produksi, karena klasifikasi intent sudah dilakukan di dalam `/chat`. Endpoint ini dipakai untuk uji/evaluasi model dan demo *(usulan v1.1)*.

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

> **Aturan Nilai *(usulan v1.1)*:**
> - `text`: string 1–1.000 karakter setelah di-*trim*. Teks kosong ditolak `422 VALIDATION_ERROR`.
> - `event_id` opsional dan hanya dipakai untuk log; tidak memengaruhi hasil klasifikasi.
> - `label` bersifat informatif dan tidak disimpan BE; label UI "Hasil klasifikasi model AI" diatur BE/FE (§3.2).
> - `/predict-sentiment/batch`: maks 100 item per request; urutan `results` mengikuti `items`.

> **Penanganan Gagal di BE *(usulan v1.1)*:**
> 1. Jika `/predict-sentiment` tetap gagal setelah 1× ulang, feedback **tetap disimpan** di `feedbacks` dengan `sentiment = null` dan `confidence = null`.
> 2. Bot tetap membalas terima kasih dan status menunggu feedback tetap dihapus. Peserta tidak perlu tahu bahwa klasifikasi gagal.
> 3. Feedback dengan `sentiment = null` diklasifikasi ulang oleh skrip backfill (WBS 4.4.1) memakai `/predict-sentiment/batch`.
> 4. Feedback yang belum terklasifikasi tidak dihitung pada penyebut `positive_feedback_rate` (§3.1).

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
> **Aturan Nilai *(usulan v1.1)*:**
> - `caption`: teks polos maks 2.200 karakter (batas caption Instagram), boleh berisi emoji dan hashtag. Waktu event ditulis dalam WIB (§1.4).
> - `model_used`: nama model teks Gemini atau Claude yang dipakai (ditetapkan di WBS 7.1.2), atau `template` bila jatuh ke caption template.
> - `is_regenerate: true` berarti event sudah punya draft sebelumnya; AI service wajib menghasilkan variasi yang berbeda (mis. sudut penyampaian lain atau temperature lebih tinggi).
> - `attempt` = urutan draft ke-n untuk event tersebut, dihitung BE. Nilai ini hanya dipakai untuk variasi dan log.
> - **Batas generate dihitung dan ditegakkan oleh BE** (§4.1a), bukan oleh AI service.
> - `registration_url` opsional.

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
      "status": "success",
      "mime_type": "image/png",
      "width": 1080,
      "height": 1350,
      "image_base64": "<base64-encoded-png>",
      "model_used": "gemini-2.5-flash-image",
      "fallback_used": false,
      "error": null
    },
    {
      "ratio": "9:16",
      "status": "success",
      "mime_type": "image/png",
      "width": 1080,
      "height": 1920,
      "image_base64": "<base64-encoded-png>",
      "model_used": "default-background",
      "fallback_used": true,
      "error": null
    }
  ],
  "disclaimer": "Draft AI — wajib ditinjau",
  "latency_ms": 6420
}
```
> **Aturan Nilai *(usulan v1.1)*:**
> - `ratios`: subset unik dari `["4:5", "9:16"]`, minimal 1. Satu rasio saja dipakai saat mengulang gambar yang gagal (§4.1b). Urutan `images` mengikuti `ratios`.
> - `model_used` dan `fallback_used` dicatat **per gambar**, karena tiap rasio bisa jatuh ke langkah fallback yang berbeda. `model_used` berisi nama model gambar Gemini (ditetapkan di WBS 7.2.2) atau `default-background`.
> - `status: "failed"` hanya jika seluruh rantai termasuk background default gagal untuk rasio tersebut. Pada item itu, `mime_type`, `width`, `height`, `image_base64`, dan `model_used` bernilai `null`, dan `error` berisi `{ "code": "IMAGE_PIPELINE_FAILED", "message": "..." }`.
> - HTTP `200` selama minimal satu rasio berhasil; jika semua rasio gagal → `500 INTERNAL_ERROR`.
> - Teks yang ditempel di gambar menulis waktu dalam WIB (§1.4).
> - Ukuran: maks 5 MB per gambar setelah decode, sehingga respons total ≈ ≤ 14 MB (base64 menambah ±33%). Ini masih di bawah batas respons Cloud Run 32 MiB, tetapi HTTP client BE (mis. axios) perlu menaikkan `maxContentLength`.

> **Alur di Back-End (WBS 4.5.2 – 4.5.5):**
> 1. Untuk setiap item `status: "success"`, BE memvalidasi `mime_type === "image/png"`, dimensi sesuai rasio, dan ukuran hasil decode maksimal `5 MB`.
> 2. BE mengunggah gambar yang lolos validasi ke Cloud Storage privat dengan pola path: `drafts/{eventId}/{draftId}-4x5.png` dan `drafts/{eventId}/{draftId}-9x16.png`.
> 3. Jika satu rasio gagal (status `failed` dari AI service, gagal validasi, atau upload ke Cloud Storage gagal), caption tetap tersimpan di `promo_drafts`, status rasio tersebut dicatat `"failed"`, dan admin dapat mengulangnya lewat `POST /api/v1/promo-drafts/:draftId/retry-image` (§4.1b).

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
  "session_id": "web_3f2b8c1e-7a4d-4e2b-9c11-5d0e6f7a8b9c",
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

> **Aturan Nilai Request *(usulan v1.1)*:**
> - `message`: string 1–500 karakter setelah di-*trim*. BE memvalidasi batas yang sama dengan Joi sebelum memanggil AI.
> - `session_id`: `web_<uuid-v4>` (kanal web; UUID dibuat FE, lihat §4.1d) atau `tg_<telegram_chat_id>` (kanal Telegram). Nilai ini hanya untuk log dan korelasi.
> - **Satu giliran (*single-turn*):** AI service tidak menerima dan tidak menyimpan riwayat percakapan; setiap pesan diproses mandiri. Balasan klarifikasi harus bisa dipahami tanpa konteks pesan sebelumnya (mis. meminta pengguna menulis ulang pertanyaan secara lengkap).
> - `upcoming_events`: event berstatus `published` dengan `scheduled_at` setelah waktu sekarang, diurutkan dari yang paling dekat, maks 5 item.
> - `registered_events` (hanya kanal `telegram`): event yang didaftarkan akun Telegram tersebut dengan status `published` atau `ongoing`, diurutkan dari yang paling dekat, maks 5 item. Bentuk item sama dengan `current_event`:

```json
"registered_events": [
  {
    "id": "evt_001",
    "title": "Workshop Fermentasi Pangan Nusantara",
    "theme": "Kuliner & Fermentasi",
    "scheduled_at": "2026-12-05T03:00:00Z",
    "location_type": "javara_store_kemang",
    "location_name": "Javara Store Kemang, Jakarta Selatan",
    "collaborator": "Chef Budi",
    "status": "published",
    "registration_url": "https://javara-events.web.app/events/evt_001"
  }
]
```

**Response `200 OK`**
```json
{
  "reply": "Javara Store Kemang menghadirkan berbagai produk pangan natural, organik, dan artisan Indonesia seperti rempah, madu hutan, beras warisan, serta ruang pengalaman Javara Culture. Yuk mampir juga ke event terdekat kami: Workshop Fermentasi Pangan Nusantara pada 5 Desember 2026!",
  "intent": "info_javara",
  "confidence": 0.89,
  "is_confident": true,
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
> - `hubungi_admin` -> `route: "escalate"`. Jika `channel: "telegram"`, `escalate_to_admin: true` (BE meneruskan pesan ke grup Telegram admin); jika `channel: "web"`, `escalate_to_admin: false` dan `reply` mengarahkan pengguna ke bot Telegram (WBS 4.8.1).
> - `di_luar_konteks` -> penolakan sopan tanpa LLM (`route: "out_of_scope"`).
> - `is_confident: false` (confidence di bawah ambang) -> `route: "clarification"` tanpa LLM. `intent` tetap berisi intent dengan skor tertinggi, dan `reply` meminta pengguna memperjelas pertanyaan sambil menyebut topik yang bisa dibantu *(usulan v1.1)*.

> **Aturan Nilai Response *(usulan v1.1)*:**
> - `route`: `event_context` | `template` | `rag` | `escalate` | `out_of_scope` | `clarification`.
> - `model_used`: `rule-based` | `template` | nama SLM (mis. `javara-slm-qwen-3b`) | nama model Gemini | `mock`.
> - Jika route `rag` jatuh ke jawaban template, `route` tetap `rag`, `model_used: "template"`, dan `fallback_used: true`.
> - `reply`: teks polos tanpa Markdown/HTML, maks 1.000 karakter, boleh berisi baris baru. Waktu ditulis dalam WIB (§1.4). BE mengirimnya ke Telegram **tanpa** `parse_mode`.
> - `latency_ms`: total waktu proses di AI service.
> - Seluruh metadata log (`intent`, `confidence`, `is_confident`, `route`, `model_used`, `fallback_used`, `latency_ms`) dikembalikan di respons ini, lalu BE yang menyimpannya ke `chat_logs` (§4.1f). Dengan demikian, "log dikirim ke BE" pada WBS 6.4.2 berarti log dikembalikan lewat respons; AI service tidak memanggil BE.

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
- $\text{positive\_feedback\_rate} = \frac{\text{total\_positive\_feedbacks}}{\text{total\_feedbacks} - \text{unclassified\_feedbacks}}$ (jika penyebut 0, hasil `null`). Feedback dengan `sentiment = null` (gagal diklasifikasi, lihat §2.3) tidak dihitung pada penyebut, tetapi tetap tercatat di `total_feedbacks` dan `unclassified_feedbacks` *(usulan v1.1)*.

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
      "unclassified_feedbacks": 0,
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
  - `sentiment`: `positif` | `negatif` | `belum_terklasifikasi` (feedback dengan `sentiment = null`; item tersebut memiliki `sentiment` dan `confidence` bernilai `null`) *(usulan v1.1)*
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
      "belum_terklasifikasi": 0,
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
| **Promo Drafts** | `POST /api/v1/promo-drafts/:draftId/retry-image` | Admin | 4.5.5 | Ulang generate + upload gambar untuk rasio berstatus `failed` pada draft yang sama *(usulan v1.1)* |
| **Chat Web** | `POST /api/v1/chat` | Publik (Rate-limited) | 4.8.1 | Widget chat "Tanya Javara" anonim -> BE kirim konteks event ke AI `/chat` -> log ke `chat_logs` |
| **Telegram** | `POST /api/v1/telegram/webhook` | Telegram Secret | 4.7.2 | Penautan `/start <token>`, `/stop`, balasan feedback H+1, & penerusan pesan ke `/chat` |
| **Jobs** | `POST /api/v1/internal/jobs/reminder-h1` | Internal Job Key | 4.7.5 | Trigger Cloud Scheduler harian untuk reminder H-1 |
| **Jobs** | `POST /api/v1/internal/jobs/feedback-h1` | Internal Job Key | 4.7.8 | Trigger Cloud Scheduler harian untuk permintaan feedback H+1 |

### 4.1 Detail Endpoint BE yang Memanggil AI Service *(usulan v1.1)*

#### a. `POST /api/v1/events/:eventId/promo-drafts/generate`
- **Request Body:** kosong (`{}`). BE mengambil data event dari database lalu menyusun payload `/generate-caption` dan `/generate-image`.
- **Alur:**
  1. Cek batas generate: maks **10 draft per event per hari (WIB)**, dihitung dari `promo_drafts`. Jika terlampaui → `429 GENERATE_LIMIT_EXCEEDED`.
  2. Panggil `/generate-caption` dan `/generate-image` (`ratios: ["4:5", "9:16"]`) secara **paralel**. `is_regenerate` = `true` jika event sudah punya draft; `attempt` = jumlah draft event tersebut + 1.
  3. Caption wajib ada. Jika `/generate-caption` gagal (error/timeout), draft tidak disimpan, hasil gambar dibuang, dan BE mengembalikan error sesuai §5.2.
  4. Jika caption berhasil, draft disimpan. Setiap rasio gambar yang gagal berstatus `failed` dan dapat diulang lewat endpoint (b).
  5. Generate ulang selalu membuat draft baru; draft lama tetap menjadi riwayat (WBS 4.5.3).
- **Response `201 Created`:**
```json
{
  "success": true,
  "message": "Draft promosi berhasil dibuat",
  "data": {
    "id": "drf_014",
    "event_id": "evt_001",
    "attempt": 2,
    "caption": "Penasaran bagaimana bahan lokal Indonesia diolah menjadi pangan fermentasi yang kaya rasa?...",
    "caption_model_used": "gemini-2.5-flash",
    "caption_fallback_used": false,
    "images": [
      {
        "ratio": "4:5",
        "status": "success",
        "model_used": "gemini-2.5-flash-image",
        "fallback_used": false,
        "error_code": null,
        "signed_url": "https://storage.googleapis.com/<bucket>/drafts/evt_001/drf_014-4x5.png?X-Goog-Signature=...",
        "signed_url_expires_at": "2026-12-01T08:15:00Z"
      },
      {
        "ratio": "9:16",
        "status": "failed",
        "model_used": "gemini-2.5-flash-image",
        "fallback_used": false,
        "error_code": "UPLOAD_FAILED",
        "signed_url": null,
        "signed_url_expires_at": null
      }
    ],
    "disclaimer": "Draft AI — wajib ditinjau",
    "created_at": "2026-12-01T08:00:00Z"
  },
  "meta": {
    "timestamp": "2026-12-01T08:00:00.000Z"
  }
}
```
> `images[].error_code`: `AI_IMAGE_FAILED` (item `failed` dari AI service) | `INVALID_IMAGE` (gagal validasi tipe/ukuran/dimensi) | `UPLOAD_FAILED` (gagal upload ke Cloud Storage) | `AI_SERVICE_ERROR` / `AI_SERVICE_TIMEOUT` / `AI_SERVICE_UNAVAILABLE` (panggilan `/generate-image` gagal seluruhnya).

#### b. `POST /api/v1/promo-drafts/:draftId/retry-image`
- **Request Body (opsional):** `{ "ratios": ["9:16"] }`. Jika tidak dikirim, semua rasio berstatus `failed` pada draft tersebut diulang.
- Hanya rasio berstatus `failed` yang boleh diulang; rasio `success` → `422 VALIDATION_ERROR`.
- Memperbarui draft yang sama (tidak membuat draft baru) dan tidak dihitung ke batas 10 draft per hari, tetapi dibatasi maks **3 percobaan ulang per draft** (`429 GENERATE_LIMIT_EXCEEDED`).
- **Response `200 OK`:** objek draft yang sama seperti (a).

#### c. Data yang disimpan ke `promo_drafts` (acuan WBS 4.1.2 & 4.4.3)
`event_id`, `event_snapshot` (payload event yang dikirim ke AI service), `attempt`, `caption_original` (hasil AI), `caption` (versi suntingan admin via `PATCH`), `caption_model_used`, `caption_fallback_used`, `caption_latency_ms`, per rasio (`4x5`, `9x16`): `image_path`, `image_status` (`pending` | `success` | `failed`), `image_error_code`, `image_model_used`, `image_fallback_used`; serta `image_latency_ms`, `image_retry_count`, `request_id`, `created_by` (ID admin), `created_at`, `updated_at`. Nama kolom final mengikuti skema Prisma (WBS 4.1.2).

#### d. `POST /api/v1/chat` (kanal web)
**Request Body**
```json
{
  "message": "Apa aja produk unggulan di Javara Store Kemang?",
  "session_id": "3f2b8c1e-7a4d-4e2b-9c11-5d0e6f7a8b9c",
  "event_id": "evt_001"
}
```
- `message`: wajib, 1–500 karakter setelah di-*trim*.
- `session_id`: wajib, UUID v4 yang dibuat FE sekali per sesi tab browser (disimpan di `sessionStorage`). BE meneruskannya ke AI service sebagai `web_<uuid>`.
- `event_id`: opsional; diisi saat pengguna berada di halaman detail event. BE menyusun `current_event` dan `upcoming_events` dari database. FE tidak pernah mengirim data event secara langsung.
- Rate limit: maks 10 pesan per menit per IP dan per `session_id` → `429 RATE_LIMIT_EXCEEDED`.

**Response `200 OK`**
```json
{
  "success": true,
  "message": "Balasan chatbot berhasil dibuat",
  "data": {
    "reply": "Javara Store Kemang menghadirkan berbagai produk pangan natural, organik, dan artisan Indonesia...",
    "session_id": "3f2b8c1e-7a4d-4e2b-9c11-5d0e6f7a8b9c"
  },
  "meta": {
    "timestamp": "2026-12-01T08:00:00.000Z"
  }
}
```
- Jika AI service gagal, BE mengembalikan error sesuai §5.2 dan FE menampilkan status gagal (WBS 3.2.6).

#### e. Kanal Telegram (via `POST /api/v1/telegram/webhook`)
- Pesan teks biasa (bukan perintah, bukan balasan saat status menunggu feedback) diteruskan ke `/chat` dengan `channel: "telegram"`, `session_id: "tg_<chat_id>"`, dan `registered_events` dari `telegram_links` → `registrations`.
- Jika `escalate_to_admin: true`, BE meneruskan pesan beserta nama tampilan Telegram ke grup admin, lalu mengirim `reply` ke peserta.
- Jika AI service gagal (§5.2), BE mengirim pesan tetap ke peserta: *"Maaf, layanan sedang sibuk. Coba lagi beberapa saat lagi ya."* BE tetap membalas webhook Telegram dengan HTTP `200`, dan error dicatat di `chat_logs.error_code`.

#### f. Data yang disimpan ke `chat_logs`
`channel`, `session_id`, `telegram_chat_id`, `message`, `reply`, `intent`, `confidence`, `is_confident`, `route`, `model_used`, `fallback_used`, `escalate_to_admin`, `latency_ms` (dari AI service), `error_code` (jika gagal), `request_id`, `created_at`. Seluruh metadata diambil dari respons `/chat` (§2.6).

---

## 5. Standar Kode HTTP & Penanganan Error

### 5.1 Kode Error Back-End (BE -> FE)

| HTTP Status | `error.code` | Penyebab | Penanganan di BE / FE |
| :--- | :--- | :--- | :--- |
| `400` | `BAD_REQUEST` | JSON rusak atau parameter query tidak valid | Tampilkan pesan spesifik ke pengguna |
| `401` | `UNAUTHORIZED` | Token JWT / `X-API-Key` / secret webhook kosong atau salah | Arahkan admin ke halaman login (FE) atau tolak request (AI/Webhook) |
| `403` | `FORBIDDEN` | Akses tidak diizinkan untuk resource terkait | Tampilkan pesan akses ditolak |
| `404` | `NOT_FOUND` | `eventId`, `draftId`, atau `registrationId` tidak ditemukan | Tampilkan pesan data tidak ditemukan |
| `409` | `DUPLICATE_REGISTRATION` | Kontak sudah terdaftar pada event yang sama | Tampilkan pesan "Kontak ini sudah terdaftar di event ini" |
| `422` | `VALIDATION_ERROR` | Input gagal validasi Joi / Pydantic (kolom wajib kosong, `target_participants` tidak valid, teks chat terlalu panjang) | Sorot kolom yang salah dengan `error.details` |
| `429` | `RATE_LIMIT_EXCEEDED` | Terlalu banyak request di `POST /api/v1/chat` | Tampilkan pesan untuk menunggu sejenak |
| `429` | `GENERATE_LIMIT_EXCEEDED` | Batas generate draft per event per hari atau batas ulang gambar per draft tercapai (§4.1) *(usulan v1.1)* | Tampilkan pesan batas generate tercapai & kapan bisa dicoba lagi |
| `502` | `AI_SERVICE_ERROR` | `javara-events-ai` mengembalikan error tidak terduga | Catat log + kembalikan pesan ramah agar UI tidak crash |
| `503` | `AI_SERVICE_UNAVAILABLE` | AI service tidak bisa dihubungi atau model belum siap. Menggantikan `AI_QUOTA_EXCEEDED`, karena kuota habis ditangani lewat fallback di AI service (§2.0b) *(usulan v1.1)* | Tampilkan pesan layanan AI sedang sibuk & tombol coba lagi |
| `504` | `AI_SERVICE_TIMEOUT` | AI service / SLM melewati batas timeout | Tampilkan pesan waktu tunggu habis & opsi coba ulang |
| `500` | `INTERNAL_SERVER_ERROR` | Kesalahan tak terduga di server | Jangan bocorkan stack trace ke client |

### 5.2 Pemetaan Error AI Service -> Back-End *(usulan v1.1)*

AI service hanya mengembalikan `error.code` berikut (format §1.3). BE menerjemahkannya sebelum diteruskan ke FE atau Telegram, dan **tidak pernah** meneruskan error mentah AI service.

| Kondisi di AI Service | HTTP & `error.code` dari AI | Respons BE ke FE | Respons BE ke Telegram | Log di BE |
| :--- | :--- | :--- | :--- | :--- |
| `X-API-Key` kosong/salah | `401 UNAUTHORIZED` | `502 AI_SERVICE_ERROR` (bukan `401`, agar admin tidak dilempar ke halaman login) | Pesan "layanan sedang sibuk" | `error`: salah konfigurasi key |
| Payload tidak sesuai kontrak | `422 VALIDATION_ERROR` | `502 AI_SERVICE_ERROR` | Pesan "layanan sedang sibuk" | `error` + `error.details`. Ini bug BE, karena input pengguna sudah divalidasi Joi dengan batas yang sama |
| Model / indeks RAG belum dimuat | `503 MODEL_NOT_READY` | `503 AI_SERVICE_UNAVAILABLE` | Pesan "layanan sedang sibuk" | `warn` |
| Error tak terduga, termasuk seluruh rantai fallback gagal | `500 INTERNAL_ERROR` | `502 AI_SERVICE_ERROR` | Pesan "layanan sedang sibuk" | `error` |
| Respons tidak datang sebelum timeout BE (§2.0c) | — | `504 AI_SERVICE_TIMEOUT` | Pesan "layanan sedang sibuk" | `warn` + endpoint & durasi |
| Koneksi gagal (DNS, `ECONNREFUSED`, TLS) | — | `503 AI_SERVICE_UNAVAILABLE` | Pesan "layanan sedang sibuk" | `error` |

> Pengecualian: pada `/predict-sentiment` yang dipicu balasan feedback Telegram, error **tidak** diteruskan ke peserta. Feedback tetap disimpan dengan `sentiment = null` (§2.3). Pada `promo-drafts/generate`, error `/generate-image` tidak menggagalkan request; rasio terkait dicatat `failed` (§4.1a).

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
5. **Keputusan baru v1.1 yang perlu disepakati:**
   - **Aminadab & Naufal (AI service):** exception handler agar error mengikuti format §1.3 dan daftar `error.code` di §5.2; deadline internal = timeout BE − 3 detik beserta rincian per langkah (§2.0c); status, `model_used`, dan `fallback_used` per rasio di `/generate-image`; nilai `route` baru `escalate` dan `clarification`; `reply` berupa teks polos maks 1.000 karakter; kewajiban menulis waktu dalam WIB di caption, gambar, dan balasan chat; mode mock dengan `model_used: "mock"`; pengembalian header `X-Request-Id`.
   - **Aminadab:** apakah metadata di respons `/chat` cukup untuk memenuhi "log dikirim ke BE" di WBS 6.4.2, sehingga AI service tidak perlu memanggil BE?
   - **Krisna:** feedback yang gagal diklasifikasi disimpan dengan `sentiment = null` dan tidak dihitung pada penyebut `positive_feedback_rate`. Apakah ini perlu dicerminkan di Kontrak Data 1.1.4?
   - **Farrel:** endpoint baru `POST /api/v1/promo-drafts/:draftId/retry-image`; bentuk respons draft dengan status per rasio (§4.1a); `session_id` berupa UUID v4 yang dibuat FE di `sessionStorage`; kode error baru `GENERATE_LIMIT_EXCEEDED` dan `AI_SERVICE_UNAVAILABLE` (menggantikan `AI_QUOTA_EXCEEDED`); nilai filter `belum_terklasifikasi` di panel feedback.
   - **Semua:** angka batas usulan, yaitu pesan chat 500 karakter, teks feedback 1.000 karakter, batch sentimen 100 item, 10 draft per event per hari, 3 kali ulang gambar per draft, dan rate limit chat 10 pesan/menit.