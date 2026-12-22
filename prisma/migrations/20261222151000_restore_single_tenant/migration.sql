ALTER TABLE "AppRecord" DROP CONSTRAINT "AppRecord_tenantId_fkey";
ALTER TABLE "AppRecord" DROP CONSTRAINT "AppRecord_pkey";
DROP INDEX "AppRecord_tenantId_collection_idx";
ALTER TABLE "AppRecord" DROP COLUMN "tenantId";
ALTER TABLE "AppRecord" ADD CONSTRAINT "AppRecord_pkey" PRIMARY KEY ("collection", "id");
CREATE INDEX "AppRecord_collection_idx" ON "AppRecord"("collection");

DROP TABLE "TenantMembership";
DROP TABLE "Tenant";
