CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Tenant_slug_key" ON "Tenant"("slug");

CREATE TABLE "TenantMembership" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TenantMembership_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TenantMembership_userId_key" ON "TenantMembership"("userId");
CREATE UNIQUE INDEX "TenantMembership_email_key" ON "TenantMembership"("email");

INSERT INTO "Tenant" ("id", "name", "slug", "updatedAt")
VALUES ('default', 'InsurePhelo', 'insurephelo', CURRENT_TIMESTAMP);

ALTER TABLE "AppRecord" ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT 'default';

ALTER TABLE "AppRecord" DROP CONSTRAINT "AppRecord_pkey";
ALTER TABLE "AppRecord" ADD CONSTRAINT "AppRecord_pkey" PRIMARY KEY ("tenantId", "collection", "id");
DROP INDEX "AppRecord_collection_idx";
CREATE INDEX "AppRecord_tenantId_collection_idx" ON "AppRecord"("tenantId", "collection");

ALTER TABLE "TenantMembership" ADD CONSTRAINT "TenantMembership_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AppRecord" ADD CONSTRAINT "AppRecord_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
