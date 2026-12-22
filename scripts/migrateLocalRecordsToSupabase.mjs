import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const sourceUrl = process.env.SOURCE_DATABASE_URL;
if (!sourceUrl) throw new Error('Set SOURCE_DATABASE_URL to the existing local PostgreSQL database.');
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the Supabase PostgreSQL connection.');

const source = new PrismaClient({ datasources: { db: { url: sourceUrl } } });
const destination = new PrismaClient();

try {
  await destination.tenant.upsert({
    where: { id: 'default' },
    create: { id: 'default', name: 'InsurePhelo', slug: 'insurephelo' },
    update: {},
  });
  const records = await source.$queryRaw`SELECT "collection", "id", "data", "createdAt", "updatedAt" FROM "AppRecord" ORDER BY "collection" ASC, "id" ASC`;
  const before = await destination.appRecord.count();
  const copied = await destination.appRecord.createMany({
    data: records.map(({ collection, id, data, createdAt, updatedAt }) => ({ tenantId: 'default', collection, id, data, createdAt, updatedAt })),
    skipDuplicates: true,
  });

  const sourceKeys = records.map(({ collection, id }) => ({ collection, id }));
  let verified = 0;
  for (let offset = 0; offset < sourceKeys.length; offset += 250) {
    const batch = sourceKeys.slice(offset, offset + 250);
    verified += await destination.appRecord.count({ where: { tenantId: 'default', OR: batch } });
  }
  const after = await destination.appRecord.count();
  if (verified !== records.length) {
    throw new Error(`Migration verification failed: verified ${verified} of ${records.length} source records.`);
  }
  console.log(JSON.stringify({ sourceRecords: records.length, copied: copied.count, alreadyPresent: records.length - copied.count, verified, destinationBefore: before, destinationAfter: after }));
} finally {
  await Promise.all([source.$disconnect(), destination.$disconnect()]);
}
