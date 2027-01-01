import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { del, get, post } from "../../lib/api";
import { dateRu } from "../../lib/format";
import { toast, toastError } from "../../lib/hooks";
import { useTranslation } from "../../lib/i18n";

type McpTokenRow = {
  id: string;
  name: string;
  kind: "personal" | "oauth" | string;
  token_prefix: string;
  client_id?: string | null;
  scope?: string;
  created_at?: string | null;
  last_used_at?: string | null;
  expires_at?: string | null;
};

type CreatedToken = {
  id: string;
  name: string;
  token: string;
  token_prefix: string;
};

async function copyText(text: string, okMessage: string, errMessage: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMessage, "success");
  } catch {
    toast(errMessage, "error");
  }
}

export function McpIntegrationPanel() {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();

  const origin = typeof window !== "undefined" ? window.location.origin : "https://studio.blinov.monster";
  const mcpUrl = `${origin}/mcp`;
  const claudeCodeCmd = `claude mcp add --transport http swatch ${mcpUrl}`;

  const tokensQuery = useQuery({
    queryKey: ["mcp-tokens"],
    queryFn: () => get<McpTokenRow[]>("/api/v1/mcp/tokens"),
  });

  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<McpTokenRow | null>(null);
  const [revoking, setRevoking] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = name.trim() || "Claude Code";
    setCreating(true);
    try {
      const res = await post<CreatedToken>("/api/v1/mcp/tokens", { name: label });
      setCreated(res);
      setName("");
      await qc.invalidateQueries({ queryKey: ["mcp-tokens"] });
      toast(t("mcp.tokenCreated"), "success");
    } catch (err) {
      toastError(err, t("common.error"));
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await del(`/api/v1/mcp/tokens/${revokeTarget.id}`);
      if (created?.id === revokeTarget.id) setCreated(null);
      setRevokeTarget(null);
      await qc.invalidateQueries({ queryKey: ["mcp-tokens"] });
      toast(t("mcp.tokenRevoked"), "success");
    } catch (err) {
      toastError(err, t("common.error"));
    } finally {
      setRevoking(false);
    }
  };

  const rows = tokensQuery.data || [];

  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {t("mcp.intro")}
      </Typography>

      {/* URL сервера */}
      <Box
        sx={{
          p: 1.5,
          borderRadius: "12px",
          bgcolor: theme.md3.surfaceContainerLow,
          border: `1px solid ${theme.md3.outlineVariant}`,
        }}
      >
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
          {t("mcp.serverUrlLabel")}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography
            variant="body2"
            sx={{
              flex: 1,
              minWidth: 0,
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: "0.8125rem",
              overflowWrap: "anywhere",
            }}
          >
            {mcpUrl}
          </Typography>
          <IconButton
            size="small"
            aria-label={t("mcp.copyUrl")}
            onClick={() => void copyText(mcpUrl, t("mcp.copied"), t("mcp.copyFailed"))}
          >
            <ContentCopyOutlinedIcon fontSize="small" />
          </IconButton>
        </Stack>
      </Box>

      {/* Подсказки по подключению */}
      <Stack spacing={1}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
          {t("mcp.connectTitle")}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          <strong>Claude.ai / Claude Desktop / Mobile:</strong> {t("mcp.claudeAppHint")}
        </Typography>
        <Box
          sx={{
            px: 1.5,
            py: 1,
            borderRadius: "12px",
            bgcolor: theme.md3.surfaceContainer,
            display: "flex",
            alignItems: "center",
            gap: 1,
          }}
        >
          <Typography
            variant="caption"
            sx={{
              flex: 1,
              minWidth: 0,
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: "0.75rem",
              overflowWrap: "anywhere",
            }}
          >
            {claudeCodeCmd}
          </Typography>
          <IconButton
            size="small"
            aria-label={t("mcp.copyCommand")}
            onClick={() => void copyText(claudeCodeCmd, t("mcp.copied"), t("mcp.copyFailed"))}
          >
            <ContentCopyOutlinedIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Box>
      </Stack>

      <Divider />

      {/* Выпуск личного токена */}
      <Stack component="form" spacing={1.25} onSubmit={handleCreate}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
          {t("mcp.personalTokenTitle")}
        </Typography>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
          <TextField
            size="small"
            fullWidth
            label={t("mcp.tokenNameLabel")}
            placeholder="Claude Code"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button
            type="submit"
            variant="contained"
            disabled={creating}
            sx={{ flexShrink: 0, whiteSpace: "nowrap", minHeight: 40 }}
          >
            {t("mcp.createToken")}
          </Button>
        </Stack>
      </Stack>

      {created && (
        <Alert
          severity="warning"
          sx={{ borderRadius: "12px", "& .MuiAlert-message": { width: "100%", minWidth: 0 } }}
        >
          <Stack spacing={0.75}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {t("mcp.copyNowTitle")}
            </Typography>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1}
              alignItems={{ xs: "stretch", sm: "center" }}
            >
              <Typography
                variant="caption"
                sx={{
                  flex: 1,
                  minWidth: 0,
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  fontSize: "0.75rem",
                  overflowWrap: "anywhere",
                }}
              >
                {created.token}
              </Typography>
              <Button
                size="small"
                variant="outlined"
                startIcon={<ContentCopyOutlinedIcon sx={{ fontSize: 16 }} />}
                onClick={() => void copyText(created.token, t("mcp.copied"), t("mcp.copyFailed"))}
                sx={{ flexShrink: 0, whiteSpace: "nowrap", alignSelf: { xs: "flex-start", sm: "center" } }}
              >
                {t("mcp.copy")}
              </Button>
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {t("mcp.copyNowNote")}
            </Typography>
          </Stack>
        </Alert>
      )}

      {/* Активные подключения и токены */}
      <Stack spacing={1}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
          {t("mcp.activeConnectionsTitle")}
        </Typography>
        {tokensQuery.isPending ? (
          <Typography variant="body2" color="text.secondary">
            {t("Загрузка…")}
          </Typography>
        ) : rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {t("mcp.noTokens")}
          </Typography>
        ) : (
          <Stack spacing={1}>
            {rows.map((tok) => (
              <Stack
                key={tok.id}
                direction="row"
                alignItems="center"
                spacing={1}
                sx={{
                  p: 1.25,
                  borderRadius: "12px",
                  bgcolor: theme.md3.surfaceContainerLow,
                  border: `1px solid ${theme.md3.outlineVariant}`,
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                      {tok.name}
                    </Typography>
                    <Chip
                      size="small"
                      label={tok.kind === "oauth" ? "OAuth" : t("mcp.kindToken")}
                      sx={{
                        height: 20,
                        fontSize: "0.6875rem",
                        fontWeight: 600,
                        bgcolor: tok.kind === "oauth" ? theme.md3.primaryContainer : theme.md3.surfaceContainer,
                        color: tok.kind === "oauth" ? theme.md3.onPrimaryContainer : theme.md3.onSurface,
                      }}
                    />
                  </Stack>
                  <Typography
                    variant="caption"
                    className="tabular-nums"
                    color="text.secondary"
                    sx={{ display: "block", mt: 0.25 }}
                  >
                    {tok.token_prefix}…, {t("mcp.createdAt")} {tok.created_at ? dateRu(tok.created_at) : "—"}
                    {tok.last_used_at ? `, ${t("mcp.lastUsedAt")} ${dateRu(tok.last_used_at)}` : ""}
                  </Typography>
                </Box>
                <Button
                  size="small"
                  color="error"
                  variant="outlined"
                  startIcon={<DeleteOutlineIcon sx={{ fontSize: 16 }} />}
                  disabled={revoking && revokeTarget?.id === tok.id}
                  onClick={() => setRevokeTarget(tok)}
                  sx={{ flexShrink: 0, whiteSpace: "nowrap", minHeight: 36 }}
                >
                  {t("mcp.revoke")}
                </Button>
              </Stack>
            ))}
          </Stack>
        )}
      </Stack>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title={t("mcp.revokeConfirmTitle")}
        text={revokeTarget ? t("mcp.revokeConfirmText", { name: revokeTarget.name }) : ""}
        confirmLabel={t("mcp.revoke")}
        destructive
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => void handleRevoke()}
      />
    </Stack>
  );
}
