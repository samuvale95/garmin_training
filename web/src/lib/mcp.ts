/** What a Passo token lets an assistant do and how to hand it over: said once, shown in
 * Impostazioni and in «Il tuo assistente». The permissions mirror the scopes in
 * `training_plan/api/mcp_server.py`. */
import type { McpScope } from "./types";

export const MCP_PERMISSIONS: Record<McpScope, { label: string; sub: string }> = {
  read: { label: "Leggere programmi, sedute e bozze", sub: "Non cambia nulla" },
  write: { label: "Creare e convalidare bozze", sub: "Da YAML o da sedute; il calendario non cambia" },
  activate: { label: "Attivare bozze convalidate", sub: "Solo se non rimuovono sedute: le altre le confermi qui" },
};

export const MCP_SCOPES = Object.keys(MCP_PERMISSIONS) as McpScope[];
export const MCP_DEFAULT_SCOPES: McpScope[] = ["read", "write"];

/** The token never goes into a configuration file: every client reads it from here. */
export const MCP_ENV = "PASSO_MCP_TOKEN";
export const MCP_PLACEHOLDER = "IL_TUO_CODICE";

export const mcpExport = (token = MCP_PLACEHOLDER) => `export ${MCP_ENV}="${token}"`;

export type McpClient = "claude" | "codex" | "gemini";

export interface McpRecipe {
  value: McpClient;
  label: string;
  name: string;
  file: string;
  config: string;
  docs: string;
}

export function mcpRecipes(url: string): McpRecipe[] {
  const header = `Bearer \${${MCP_ENV}}`;
  const json = (connection: object) => JSON.stringify({ mcpServers: { passo: connection } }, null, 2);
  return [
    { value: "claude", label: "Claude", name: "Claude Code", file: ".mcp.json", config: json({ type: "http", url, headers: { Authorization: header } }), docs: "https://code.claude.com/docs/en/mcp" },
    { value: "codex", label: "Codex", name: "Codex", file: "~/.codex/config.toml", config: `[mcp_servers.passo]\nurl = ${JSON.stringify(url)}\nbearer_token_env_var = "${MCP_ENV}"`, docs: "https://learn.chatgpt.com/docs/extend/mcp?surface=cli" },
    { value: "gemini", label: "Gemini", name: "Gemini CLI", file: "~/.gemini/settings.json", config: json({ httpUrl: url, headers: { Authorization: header } }), docs: "https://geminicli.com/docs/tools/mcp-server/" },
  ];
}
