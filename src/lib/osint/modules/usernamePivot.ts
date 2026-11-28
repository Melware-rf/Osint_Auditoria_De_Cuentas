import type { OsintEvidence, OsintModule } from "../types";
import { fetchJsonWithTimeout } from "../utils";

export function extractAliasCandidate(localPart: string): string | null {
  const base = localPart.split("+")[0].trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,38}$/.test(base)) {
    return null;
  }
  return base;
}

interface DevToUser {
  username?: string;
  name?: string;
  profile_image?: string;
  twitter_username?: string;
  github_username?: string;
}

interface DockerHubUser {
  username?: string;
  full_name?: string;
  date_joined?: string;
}

interface NpmSearchResponse {
  total?: number;
  objects?: Array<{ package?: { name?: string } }>;
}

export const usernamePivotModule: OsintModule = {
  id: "username-pivot",
  name: "Correlación por Alias (Dev.to / Docker / npm)",
  category: "developer",
  description:
    "Busca coincidencias públicas del alias previo al @ en Dev.to, DockerHub y npm (confianza media: un alias puede pertenecer a otra persona).",
  sourceUrl: "https://developers.forem.com/api",
  async run(ctx) {
    const alias = extractAliasCandidate(ctx.localPart);
    if (!alias) {
      return {
        status: "not_found",
        confidence: "low",
        summary: "El prefijo del correo no tiene formato de alias válido.",
        evidence: [],
      };
    }

    const [devtoRes, dockerRes, npmRes] = await Promise.all([
      fetchJsonWithTimeout<DevToUser>(
        `https://dev.to/api/users/by_username?url=${encodeURIComponent(alias)}`,
        {},
        5000
      ),
      fetchJsonWithTimeout<DockerHubUser>(
        `https://hub.docker.com/v2/users/${encodeURIComponent(alias)}/`,
        {},
        5000
      ),
      fetchJsonWithTimeout<NpmSearchResponse>(
        `https://registry.npmjs.org/-/v1/search?text=maintainer:${encodeURIComponent(
          alias
        )}&size=1`,
        {},
        5000
      ),
    ]);

    const evidence: OsintEvidence[] = [];
    let avatarUrl: string | undefined;
    let firstProfileUrl: string | undefined;

    if (devtoRes.ok && devtoRes.data?.username) {
      const url = `https://dev.to/${devtoRes.data.username}`;
      firstProfileUrl = firstProfileUrl || url;
      avatarUrl = avatarUrl || devtoRes.data.profile_image;
      evidence.push({
        label: "Dev.to (alias)",
        value: `@${devtoRes.data.username}${
          devtoRes.data.name ? ` (${devtoRes.data.name})` : ""
        }`,
        url,
      });
    }

    if (dockerRes.ok && dockerRes.data?.username) {
      const url = `https://hub.docker.com/u/${dockerRes.data.username}`;
      firstProfileUrl = firstProfileUrl || url;
      evidence.push({
        label: "DockerHub (alias)",
        value: dockerRes.data.username,
        url,
      });
    }

    if (npmRes.ok && (npmRes.data?.total ?? 0) > 0) {
      const url = `https://www.npmjs.com/~${alias}`;
      firstProfileUrl = firstProfileUrl || url;
      evidence.push({
        label: "npm (mantenedor)",
        value: `${npmRes.data?.total} paquete(s)`,
        url,
      });
    }

    if (evidence.length === 0) {
      return {
        status: "not_found",
        confidence: "medium",
        summary: `No se hallaron perfiles públicos para el alias "${alias}" en Dev.to, DockerHub ni npm.`,
        evidence: [{ label: "Alias evaluado", value: alias }],
      };
    }

    return {
      status: "found",
      confidence: "medium",
      summary: `Se encontraron ${evidence.length} coincidencia(s) por alias "${alias}" (verificar manualmente si corresponde al mismo titular).`,
      profileUrl: firstProfileUrl,
      avatarUrl,
      evidence,
    };
  },
};
