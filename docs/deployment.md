# Panduan Deploy & Operasional Cloud Run — `javara-events-api`

> Panduan operasional rinci untuk deploy `javara-events-api` ke Google Cloud Platform (`asah-a26-cs286`, region `asia-southeast2`).
> Untuk ringkasan singkat dan pengembangan lokal, lihat [README.md](../README.md). Untuk status aktual resource yang terpasang saat ini, lihat [javara-events-pm/aktual/infra-gcp.md](https://github.com/ASAH-A26-CS286/javara-events-pm/blob/main/aktual/infra-gcp.md).
> **Aturan keamanan:** Jangan pernah menuliskan nilai secret, password, token bot, atau connection string produksi di dokumen atau repository.

---

## 1. Strategi Build Multi-Stage & Pemisahan Migrasi

[Dockerfile](../Dockerfile) membangun dua target dari satu berkas yang sama melalui [cloudbuild.yaml](../cloudbuild.yaml):

| Image di Artifact Registry (`cloud-run-source-deploy`) | Target Docker         | Dijalankan Sebagai                                       | Fungsi                                              |
| :----------------------------------------------------- | :-------------------- | :------------------------------------------------------- | :-------------------------------------------------- |
| `javara-events-api:<sha>`                              | `runtime` _(default)_ | Cloud Run **Service** (`javara-events-api`, port `8080`) | Menjalankan server Express (`node dist/index.js`)   |
| `javara-events-api-migrate:<sha>`                      | `migrate`             | Cloud Run **Job** (`javara-events-api-migrate`)          | Menjalankan `npx prisma migrate deploy` lalu keluar |

**Alasan migrasi dipisah dari startup container:** Cloud Run dapat menyalakan beberapa instance secara bersamaan saat _scale-out_. Menjalankan migrasi dari job terpisah sebelum deploy service mencegah _race condition_ skema database dan memastikan kegagalan migrasi tidak memengaruhi revisi API yang sedang aktif.

---

## 2. Prasyarat GCP, Service Account, & Secret Manager

### Identitas & Service Account (Least-Privilege)

- **Project ID:** `asah-a26-cs286` · **Region:** `asia-southeast2` · **Registry:** `asia-southeast2-docker.pkg.dev/asah-a26-cs286/cloud-run-source-deploy`
- **Service Account Runtime:** `javara-events-api@asah-a26-cs286.iam.gserviceaccount.com`
  - Izin minimal: `roles/secretmanager.secretAccessor` hanya pada secret yang diperlukan, `roles/storage.objectAdmin` hanya pada bucket `javara-events-content`, dan `roles/iam.serviceAccountTokenCreator` pada dirinya sendiri (untuk menandatangani Signed URL v4).
- **Service Account Dev Lokal:** `javara-events-api-dev@asah-a26-cs286.iam.gserviceaccount.com` (dipakai lewat ADC _impersonation_ tanpa JSON key statis untuk menguji GCS pada bucket `javara-events-content-dev`):
  ```bash
  gcloud auth application-default login \
    --impersonate-service-account=javara-events-api-dev@asah-a26-cs286.iam.gserviceaccount.com
  ```

### Daftar Secret di Secret Manager (Nama Saja)

| Nama Secret GCP           | Dipetakan ke Env Var      | Status / Kegunaan                                                                      |
| :------------------------ | :------------------------ | :------------------------------------------------------------------------------------- |
| `database-url`            | `DATABASE_URL`            | Wajib — connection string Neon PostgreSQL direct (TLS)                                 |
| `jwt-secret`              | `JWT_SECRET`              | Wajib — kunci penandatangan JWT admin HS256                                            |
| `internal-api-key`        | `AI_INTERNAL_API_KEY`     | Wajib — header `X-API-Key` ke `javara-events-ai`                                       |
| `internal-job-key`        | `INTERNAL_JOB_KEY`        | Wajib — header `X-Internal-Job-Key` dari Cloud Scheduler                               |
| `telegram-bot-token`      | `TELEGRAM_BOT_TOKEN`      | Opsional (untuk fitur Bot) — token BotFather `@javara_events_a26_bot`                  |
| `telegram-webhook-secret` | `TELEGRAM_WEBHOOK_SECRET` | Opsional (untuk fitur Bot) — header `X-Telegram-Bot-Api-Secret-Token` webhook Telegram |

> **Catatan:** Password akun admin awal (`ADMIN_PASSWORD`) hanya diteruskan sementara saat menjalankan `npm run db:seed:admin` dan **tidak** disimpan permanen di Secret Manager. Sebelum memasang dua secret Telegram di Langkah 3, buat secret-nya terlebih dahulu dan berikan izin `roles/secretmanager.secretAccessor` kepada SA `javara-events-api@asah-a26-cs286.iam.gserviceaccount.com`:
>
> ```bash
> for SECRET in telegram-bot-token telegram-webhook-secret; do
>   gcloud secrets create "${SECRET}" --project=asah-a26-cs286 --labels=service=api
>   gcloud secrets add-iam-policy-binding "${SECRET}" \
>     --project=asah-a26-cs286 \
>     --member="serviceAccount:javara-events-api@asah-a26-cs286.iam.gserviceaccount.com" \
>     --role="roles/secretmanager.secretAccessor"
> done
> # Lalu unggah nilainya lewat: printf '%s' '<NILAI>' | gcloud secrets versions add <SECRET> --project=asah-a26-cs286 --data-file=-
> ```

---

## 3. Urutan Deploy Produksi

Pastikan berada di commit `main` yang bersih dan lolos CI sebelum menjalankan langkah berikut:

```bash
P=asah-a26-cs286
R=asia-southeast2
AR=cloud-run-source-deploy
SA=javara-events-api@${P}.iam.gserviceaccount.com
TAG=$(git rev-parse --short HEAD)
IMAGE_BASE=${R}-docker.pkg.dev/${P}/${AR}
```

### Langkah 1 — Build & Push Image Bertag Commit SHA

```bash
gcloud builds submit \
  --project="${P}" \
  --config=cloudbuild.yaml \
  --substitutions="_TAG=${TAG}"
```

### Langkah 2 — Jalankan Migrasi Skema (Cloud Run Job)

```bash
gcloud run jobs deploy javara-events-api-migrate \
  --project="${P}" \
  --region="${R}" \
  --image="${IMAGE_BASE}/javara-events-api-migrate:${TAG}" \
  --service-account="${SA}" \
  --set-secrets="DATABASE_URL=database-url:latest"

gcloud run jobs execute javara-events-api-migrate \
  --project="${P}" \
  --region="${R}" \
  --wait
```

### Langkah 3 — Deploy Service `javara-events-api`

Perintah dasar (aman dijalankan walaupun secret Telegram belum dibuat; endpoint webhook Telegram otomatis _fail-closed_ `503`):

```bash
gcloud run deploy javara-events-api \
  --project="${P}" \
  --region="${R}" \
  --image="${IMAGE_BASE}/javara-events-api:${TAG}" \
  --service-account="${SA}" \
  --port=8080 \
  --cpu=1 \
  --memory=512Mi \
  --concurrency=80 \
  --timeout=300 \
  --cpu-boost \
  --min-instances=0 \
  --max-instances=2 \
  --allow-unauthenticated \
  --set-env-vars="NODE_ENV=production,AI_SERVICE_URL=https://javara-events-ai-ks6ykc5vqa-et.a.run.app,GCS_BUCKET=javara-events-content,WEB_BASE_URL=https://asah-a26-cs286.web.app" \
  --set-secrets="DATABASE_URL=database-url:latest,JWT_SECRET=jwt-secret:latest,AI_INTERNAL_API_KEY=internal-api-key:latest,INTERNAL_JOB_KEY=internal-job-key:latest"
```

Setelah secret `telegram-bot-token` dan `telegram-webhook-secret` dibuat serta diberi `secretAccessor`, tambahkan variabel Telegram pada `--set-env-vars` dan `--set-secrets` (selalu kirim seluruh daftar karena flag tersebut menggantikan daftar lama):

```bash
--set-env-vars="NODE_ENV=production,AI_SERVICE_URL=https://javara-events-ai-ks6ykc5vqa-et.a.run.app,GCS_BUCKET=javara-events-content,WEB_BASE_URL=https://asah-a26-cs286.web.app,TELEGRAM_BOT_USERNAME=javara_events_a26_bot" \
--set-secrets="DATABASE_URL=database-url:latest,JWT_SECRET=jwt-secret:latest,AI_INTERNAL_API_KEY=internal-api-key:latest,INTERNAL_JOB_KEY=internal-job-key:latest,TELEGRAM_BOT_TOKEN=telegram-bot-token:latest,TELEGRAM_WEBHOOK_SECRET=telegram-webhook-secret:latest"
```

_(Opsional: tambahkan `TELEGRAM_ADMIN_GROUP_CHAT_ID=<id-grup>` pada `--set-env-vars` bila eskalasi grup admin Telegram diaktifkan.)_

### Langkah 4 — Smoke Test Pasca-Deploy

```bash
API_URL="https://javara-events-api-ks6ykc5vqa-et.a.run.app"
curl -fsS "${API_URL}/api/v1/health"
curl -fsS "${API_URL}/api/v1/docs/openapi.json" | head -c 200
curl -fsS "${API_URL}/api/v1/events" | head -c 200
```

### Langkah 5 — Registrasi Webhook Telegram & Cloud Scheduler

1. **Daftarkan Webhook Telegram** (cukup sekali saat URL atau secret berubah):
   ```bash
   curl -fsS -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{
       "url": "https://javara-events-api-ks6ykc5vqa-et.a.run.app/api/v1/telegram/webhook",
       "secret_token": "<TELEGRAM_WEBHOOK_SECRET>"
     }'
   ```
2. **Buat 2 Job Cloud Scheduler** (zona waktu `Asia/Jakarta`, mis. pukul `09:00 WIB` setiap hari) setelah `cloudscheduler.googleapis.com` aktif:
   - `javara-reminder-h1`: `POST ${API_URL}/api/v1/internal/jobs/reminder-h1` dengan header `X-Internal-Job-Key: <INTERNAL_JOB_KEY>`
   - `javara-feedback-h1`: `POST ${API_URL}/api/v1/internal/jobs/feedback-h1` dengan header `X-Internal-Job-Key: <INTERNAL_JOB_KEY>`

---

## 4. Seeding Awal & Backfill Sentimen

- **Seed data sintetis (320 event, registrations, attendances, feedbacks):** [Dockerfile](../Dockerfile) dan [cloudbuild.yaml](../cloudbuild.yaml) sengaja hanya membangun target `runtime` dan `migrate` (bukan target `seed`). Untuk seeding awal database produksi dari mesin developer, salin 4 CSV bersih dari `javara-events-data` lalu jalankan `npm run db:seed:sync` diikuti `npm run db:seed` dengan `DATABASE_URL` target. Skrip bersifat idempoten (`upsert`).
- **Seed akun admin awal:** Jalankan `npm run db:seed:admin` dengan env sementara `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, dan opsional `ADMIN_NAME` (tanpa menyimpan password di repository maupun Secret Manager permanen).
- **Backfill sentimen feedback:** Setelah `javara-events-ai` memuat model sentimen nyata, jalankan `npm run db:backfill:sentiment` (mendukung `--dry-run`, `--batch-size=100`, `--limit=N`, dan `--force`).

---

## 5. Rollback & Rotasi Secret

- **Rollback revisi Cloud Run:**
  ```bash
  gcloud run revisions list --project="${P}" --region="${R}" --service=javara-events-api
  gcloud run services update-traffic javara-events-api \
    --project="${P}" --region="${R}" --to-revisions="<NAMA_REVISI_SEBELUMNYA>=100"
  ```
- **Rotasi secret:** Tambahkan versi baru di Secret Manager (`gcloud secrets versions add <nama-secret> --data-file=-`), lalu deploy revisi baru atau restart layanan agar revisi Cloud Run mengambil versi `:latest`.
- **Catatan biaya:** Selalu pertahankan `--min-instances=0` agar tidak membebani kuota gratis tim.
