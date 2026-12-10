-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "subdomain" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Service_subdomain_key" ON "Service"("subdomain");

-- Backfill the links that used to be hardcoded in lib/remote-access.ts (office server dashboards).
-- One row per port (oldest wins) so the unique index cannot be violated by duplicate ip:port rows.
UPDATE "Service" s
SET "subdomain" = m.host
FROM (VALUES
  (7777, 'portal.gmdalui.co.in'),
  (3126, 'tender-exec.gmdalui.co.in'),
  (3995, 'exim.gmdalui.co.in'),
  (4173, 'enquiry.gmdalui.co.in'),
  (4555, 'bom.gmdalui.co.in'),
  (4570, 'gmd-quotation.gmdalui.co.in'),
  (5123, 'inspection.gmdalui.co.in'),
  (6002, 'email-dash.gmdalui.co.in'),
  (6004, 'invoice.gmdalui.co.in'),
  (6010, 'transport.gmdalui.co.in'),
  (6011, 'ceebuild.gmdalui.co.in'),
  (6321, 'sheets.gmdalui.co.in')
) AS m(port, host)
WHERE s."id" = (
  SELECT x."id" FROM "Service" x
  WHERE btrim(x."ip") = '192.168.1.190' AND x."port" = m.port
  ORDER BY x."createdAt", x."id"
  LIMIT 1
);
