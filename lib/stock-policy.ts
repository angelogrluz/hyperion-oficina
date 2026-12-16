import { isServiceArticle } from "@/lib/domain";
import { isServiceKind } from "@/lib/line-kinds";

/** Parts move stock. Labour, services, and articles in a service family do not — even if the line was stored as a part. */
export function lineMovesStock(line: {
  kind?: string | null;
  articleId?: string | null;
  family?: string | null;
  ref?: string | null;
}) {
  if (!line.articleId) return false;
  if (line.kind && isServiceKind(line.kind)) return false;
  if (isServiceArticle(line)) return false;
  return true;
}
