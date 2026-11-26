-- AlterEnum: ubah nilai Sentiment ke bahasa Inggris (api-contract v1.2)
BEGIN;
CREATE TYPE "Sentiment_new" AS ENUM ('positive', 'negative');
ALTER TABLE "feedbacks"
  ALTER COLUMN "sentiment" TYPE "Sentiment_new"
  USING (
    CASE "sentiment"::text
      WHEN 'positif' THEN 'positive'::"Sentiment_new"
      WHEN 'negatif' THEN 'negative'::"Sentiment_new"
      ELSE NULL
    END
  );
ALTER TYPE "Sentiment" RENAME TO "Sentiment_old";
ALTER TYPE "Sentiment_new" RENAME TO "Sentiment";
DROP TYPE "Sentiment_old";
COMMIT;