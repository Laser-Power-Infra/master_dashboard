// Outside-office link: the hostname is stored per service (Service.subdomain) and edited in the
// Deploy / Edit form. The Cloudflare Tunnel + Access routes behind these hostnames are managed
// outside this repo (infrastructure/cloudflare/m15_setup.py is not in master_dashboard), so a
// hostname saved here must be created there too, or the link will not resolve.
import type { ServiceItem } from "@/types/service";
import { subdomainUrl } from "@/lib/subdomain";

/** Public HTTPS link for a service that has an outside-office hostname, or null if it has none. */
export function remoteUrlFor(service: Pick<ServiceItem, "subdomain">): string | null {
  return subdomainUrl(service.subdomain);
}
