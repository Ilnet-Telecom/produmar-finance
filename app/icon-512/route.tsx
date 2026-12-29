import { brandIcon } from "@/lib/og-icon";

// Ícone 512x512 do manifest (PWA/Android). Servido em /icon-512.

export function GET() {
  return brandIcon(512);
}
