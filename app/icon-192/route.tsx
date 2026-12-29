import { brandIcon } from "@/lib/og-icon";

// Ícone 192x192 do manifest (PWA/Android). Servido em /icon-192.

export function GET() {
  return brandIcon(192);
}
