import { prisma } from "@/lib/prisma";
import { getServices, invalidateServices } from "@/lib/services-cache";
import {
  toServiceView,
  CATEGORY_ENUM,
  PROTOCOL_ENUM,
} from "@/lib/service-mapper";
import { parsePublicUrl } from "@/types/service";
import { normalizeRepoUrl } from "@/lib/repo-url";
import { normalizeSubdomain } from "@/lib/subdomain";

export async function GET() {
  invalidateServices(); // page load / refresh always reads the DB; only the background polls reuse the copy
  const services = await getServices();
  return Response.json(services.map(toServiceView));
}

export async function POST(request: Request) {
  const body = await request.json();

  const name = String(body.name ?? "").trim();
  const rawIp = String(body.ip ?? "").trim();
  const rawBase = body.baseUrl ? String(body.baseUrl).trim() : "";
  const derived = rawBase ? parsePublicUrl(rawBase) : null;

  const ip = derived ? derived.ip : rawIp.toLowerCase() === "null" ? "" : rawIp;
  const port = derived ? derived.port : Number(body.port);
  const category = CATEGORY_ENUM[String(body.category ?? "")];
  const protocol = derived
    ? (PROTOCOL_ENUM[derived.protocol] ?? "HTTPS")
    : (PROTOCOL_ENUM[String(body.protocol ?? "HTTP")] ?? "HTTP");

  if (!name || (!ip && !derived) || ip.toLowerCase() === "null" || !Number.isInteger(port) || port <= 0 || !category) {
    return Response.json(
      { error: "name, a valid ip or public URL, a valid port, and a valid category are required" },
      { status: 400 }
    );
  }
  // Sanitize healthcheck: strip stray "/null" segments that create .../null/api/health
  const rawHealth = body.healthcheck ? String(body.healthcheck).trim() : "/api/health";
  const healthcheck = rawHealth.replace(/\/null/g, "") || "/api/health";
  const baseUrl = derived ? derived.baseUrl : rawBase && rawBase.toLowerCase() !== "null" ? rawBase.replace(/\/null/g, "") : null;

  const tagNames = Array.isArray(body.tags)
    ? body.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
    : [];

  const rawRepo = body.repoUrl == null ? "" : String(body.repoUrl).trim();
  const repoUrl = normalizeRepoUrl(rawRepo);
  if (rawRepo && !repoUrl) {
    return Response.json(
      { error: "repoUrl must be a github.com/owner/repo URL" },
      { status: 400 }
    );
  }

  const rawWorkerRepo =
    body.workerRepoUrl == null ? "" : String(body.workerRepoUrl).trim();
  const workerRepoUrl = normalizeRepoUrl(rawWorkerRepo);
  if (rawWorkerRepo && !workerRepoUrl) {
    return Response.json(
      { error: "workerRepoUrl must be a github.com/owner/repo URL" },
      { status: 400 }
    );
  }

  const rawSubdomain = body.subdomain == null ? "" : String(body.subdomain).trim();
  const subdomain = normalizeSubdomain(rawSubdomain);
  if (rawSubdomain && !subdomain) {
    return Response.json(
      { error: "subdomain must be a valid domain like exim.example.com" },
      { status: 400 }
    );
  }

  const service = await prisma.service.create({
    data: {
      name,
      ip,
      port,
      category,
      protocol,
      description: body.description ? String(body.description).trim() : null,
      healthcheck,
      baseUrl,
      repoUrl,
      workerRepoUrl,
      subdomain,
      isLarge: Boolean(body.isLarge),
      tags: {
        connectOrCreate: tagNames.map((t: string) => ({
          where: { name: t },
          create: { name: t },
        })),
      },
    },
    include: { tags: true },
  });

  invalidateServices();
  return Response.json(toServiceView(service), { status: 201 });
}