import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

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

function CopyBox({
  label,
  value,
  copyValue,
  multiline = false,
  monospace = true,
  copyLabel,
  onCopy,
}: {
  label?: string;
  value: string;
  copyValue?: string;
  multiline?: boolean;
  monospace?: boolean;
  copyLabel: string;
  onCopy: (text: string) => void;
}) {
  const theme = useTheme();
  const monoFont = "ui-monospace, SFMono-Regular, Menlo, monospace";

  return (
    <Box
      sx={{
        p: 1.25,
        borderRadius: "12px",
        bgcolor: theme.md3.surfaceContainerLow,
        border: `1px solid ${theme.md3.outlineVariant}`,
        minWidth: 0,
        maxWidth: "100%",
      }}
    >
      {label && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.75 }}>
          {label}
        </Typography>
      )}
      <Stack
        direction={multiline ? "column" : { xs: "column", sm: "row" }}
        spacing={1}
        alignItems={multiline ? "stretch" : { xs: "stretch", sm: "center" }}
        sx={{ minWidth: 0 }}
      >
        {multiline ? (
          <Box
            component="pre"
            sx={{
              m: 0,
              p: 1,
              borderRadius: "8px",
              bgcolor: theme.md3.surfaceContainer,
              overflowX: "auto",
              maxWidth: "100%",
              fontFamily: monospace ? monoFont : "inherit",
              fontSize: "0.75rem",
              lineHeight: 1.45,
            }}
          >
            {value}
          </Box>
        ) : (
          <Typography
            variant="body2"
            sx={{
              flex: 1,
              minWidth: 0,
              fontFamily: monospace ? monoFont : "inherit",
              fontSize: monospace ? "0.8125rem" : "0.875rem",
              overflowWrap: "anywhere",
            }}
          >
            {value}
          </Typography>
        )}
        <Button
          size="small"
          variant="outlined"
          startIcon={<ContentCopyOutlinedIcon sx={{ fontSize: 16 }} />}
          onClick={() => onCopy(copyValue ?? value)}
          sx={{
            flexShrink: 0,
            whiteSpace: "nowrap",
            minHeight: 36,
            alignSelf: multiline ? "flex-end" : { xs: "flex-start", sm: "center" },
          }}
        >
          {copyLabel}
        </Button>
      </Stack>
    </Box>
  );
}

function StepRow({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: ReactNode;
}) {
  const theme = useTheme();

  return (
    <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ minWidth: 0 }}>
      <Box
        sx={{
          width: 24,
          height: 24,
          borderRadius: "999px",
          bgcolor: theme.md3.primaryContainer,
          color: theme.md3.onPrimaryContainer,
          fontWeight: 700,
          fontSize: "0.75rem",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          mt: 0.15,
        }}
      >
        {number}
      </Box>
      <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
          {title}
        </Typography>
        {children}
      </Stack>
    </Stack>
  );
}

export function McpIntegrationPanel() {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();

  const origin = typeof window !== "undefined" ? window.location.origin : "https://lapka.blinov.monster";
  const mcpUrl = `${origin}/mcp`;
  const claudeCodeCmd = `claude mcp add --transport http lapka ${mcpUrl}`;

  const tokensQuery = useQuery({
    queryKey: ["mcp-tokens"],
    queryFn: () => get<McpTokenRow[]>("/api/v1/mcp/tokens"),
  });

  const [mode, setMode] = useState<"claude" | "advanced">("claude");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<McpTokenRow | null>(null);
  const [revoking, setRevoking] = useState(false);

  const handleCopy = (text: string) => {
    void copyText(text, t("mcp.copied"), t("mcp.copyFailed"));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = name.trim() || "Cursor / Codex";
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
  const tokenCliCmd = created
    ? `claude mcp add --transport http lapka ${mcpUrl} --header "Authorization: Bearer ${created.token}"`
    : "";
  const tokenJsonConfig = created
    ? JSON.stringify(
        {
          mcpServers: {
            lapka: {
              type: "http",
              url: mcpUrl,
              headers: {
                Authorization: `Bearer ${created.token}`,
              },
            },
          },
        },
        null,
        2,
      )
    : "";

  return (
    <Stack spacing={2} sx={{ minWidth: 0 }}>
      <Typography variant="body2" color="text.secondary">
        {t("mcp.intro")}
      </Typography>

      {/* Переключатель сценариев */}
      <Box
        role="group"
        sx={{
          bgcolor: theme.md3.surfaceContainer,
          p: 0.5,
          borderRadius: "14px",
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 0.5,
        }}
      >
        {(
          [
            ["claude", t("mcp.tabClaude")],
            ["advanced", t("mcp.tabAdvanced")],
          ] as const
        ).map(([key, label]) => {
          const active = mode === key;
          return (
            <Button
              key={key}
              type="button"
              size="small"
              aria-pressed={active}
              onClick={() => setMode(key)}
              sx={{
                minHeight: 40,
                borderRadius: "10px",
                px: 1,
                fontWeight: active ? 600 : 500,
                fontSize: "0.8125rem",
                lineHeight: 1.2,
                textTransform: "none",
                bgcolor: active ? theme.palette.background.paper : "transparent",
                color: active ? "text.primary" : "text.secondary",
                boxShadow: active ? theme.shadows[1] : "none",
                "&:hover": {
                  bgcolor: active ? theme.palette.background.paper : theme.md3.surfaceContainerHigh,
                },
              }}
            >
              {label}
            </Button>
          );
        })}
      </Box>

      {mode === "claude" ? (
        <Stack spacing={2} sx={{ minWidth: 0 }}>
          <Alert severity="info" sx={{ borderRadius: "12px" }}>
            {t("mcp.oauthNoTokenNote")}
          </Alert>

          <StepRow number={1} title={t("mcp.step1Title")}>
            <CopyBox value={mcpUrl} copyLabel={t("mcp.copy")} onCopy={handleCopy} />
          </StepRow>

          <StepRow number={2} title={t("mcp.step2Title")}>
            <Typography variant="body2" color="text.secondary">
              {t("mcp.step2Body")}
            </Typography>
          </StepRow>

          <StepRow number={3} title={t("mcp.step3Title")}>
            <Typography variant="body2" color="text.secondary">
              {t("mcp.step3Body")}
            </Typography>
          </StepRow>

          <CopyBox
            label={t("mcp.tryTitle")}
            value={t("mcp.tryPromptDisplay")}
            copyValue={t("mcp.tryPromptCopy")}
            monospace={false}
            copyLabel={t("mcp.copy")}
            onCopy={handleCopy}
          />
        </Stack>
      ) : (
        <Stack spacing={2} sx={{ minWidth: 0 }}>
          <CopyBox
            label={t("mcp.serverUrlLabel")}
            value={mcpUrl}
            copyLabel={t("mcp.copy")}
            onCopy={handleCopy}
          />

          <Stack spacing={1} sx={{ minWidth: 0 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {t("mcp.claudeCodeTitle")}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t("mcp.claudeCodeHint")}
            </Typography>
            <CopyBox value={claudeCodeCmd} copyLabel={t("mcp.copy")} onCopy={handleCopy} />
          </Stack>

          <Divider />

          {/* Выпуск личного токена */}
          <Stack component="form" spacing={1.25} onSubmit={handleCreate} sx={{ minWidth: 0 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {t("mcp.personalTokenTitle")}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t("mcp.personalTokenHint")}
            </Typography>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
              <TextField
                size="small"
                fullWidth
                label={t("mcp.tokenNameLabel")}
                placeholder="Cursor / Codex"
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
              sx={{
                borderRadius: "12px",
                "& .MuiAlert-message": { width: "100%", minWidth: 0 },
              }}
            >
              <Stack spacing={1.25} sx={{ minWidth: 0 }}>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t("mcp.copyNowTitle")}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t("mcp.copyNowNote")}
                  </Typography>
                </Box>
                <CopyBox
                  label={t("mcp.snippetToken")}
                  value={created.token}
                  copyLabel={t("mcp.copy")}
                  onCopy={handleCopy}
                />
                <CopyBox
                  label={t("mcp.snippetCli")}
                  value={tokenCliCmd}
                  copyLabel={t("mcp.copy")}
                  onCopy={handleCopy}
                />
                <CopyBox
                  label={t("mcp.snippetJson")}
                  value={tokenJsonConfig}
                  multiline
                  copyLabel={t("mcp.copy")}
                  onCopy={handleCopy}
                />
              </Stack>
            </Alert>
          )}
        </Stack>
      )}

      <Divider />

      {/* Активные подключения и токены */}
      <Stack spacing={1} sx={{ minWidth: 0 }}>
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
