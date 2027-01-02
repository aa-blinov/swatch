import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import LinkOffOutlinedIcon from "@mui/icons-material/LinkOffOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import RefreshIcon from "@mui/icons-material/Refresh";
import SearchIcon from "@mui/icons-material/Search";
import SyncIcon from "@mui/icons-material/Sync";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Collapse from "@mui/material/Collapse";
import Divider from "@mui/material/Divider";
import FormControlLabel from "@mui/material/FormControlLabel";
import InputAdornment from "@mui/material/InputAdornment";
import LinearProgress from "@mui/material/LinearProgress";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import i18n, { useTranslation } from "../../lib/i18n";

import { del, get, patch, post } from "../../lib/api";
import { pluralRu } from "../../lib/format";
import { toast, toastError } from "../../lib/hooks";
import { useUndoDelete } from "../../lib/useUndoDelete";

export interface PinterestLinkItem {
  id: string;
  board_id: string;
  board_name: string;
  board_privacy: string;
  board_url: string;
  collection_id: string;
  collection_name: string;
  collection_archived: boolean;
  auto_sync: boolean;
  last_synced_at: string | null;
  last_sync_count: number;
  last_error: string;
  sync_in_progress?: boolean;
  source?: "public_url" | "oauth";
}

export interface PinterestStatusResponse {
  configured: boolean;
  redirect_uri: string;
  connected: boolean;
  username: string;
  account_type: string;
  last_error: string;
  links: PinterestLinkItem[];
}

export interface PinterestBoardItem {
  id: string;
  name: string;
  description: string;
  privacy: string;
  pin_count: number;
  cover_url: string | null;
  board_url: string;
  linked_collection_id: string | null;
  link_id: string | null;
  auto_sync: boolean;
  last_synced_at: string | null;
}

interface SyncResponse {
  link_id: string;
  collection_id: string;
  added: number;
  skipped: number;
  has_more: boolean;
  queued?: boolean;
  sync_in_progress?: boolean;
  last_synced_at: string | null;
}

function extractPinterestUrls(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const matches = trimmed.match(/https?:\/\/\S+/gi);
    const candidates = matches
      ? matches.map((m) => m.replace(/[.,);>\]"']+$/, ""))
      : [trimmed];
    for (const c of candidates) {
      if (!c) continue;
      if (/(?:pinterest\.|pin\.it)/i.test(c) || matches) {
        if (!seen.has(c)) {
          seen.add(c);
          out.push(c);
        }
      } else if (!seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
  }
  return out;
}

export async function syncPinterestLinkLoop(
  linkId: string,
  onProgress?: (addedTotal: number) => void,
): Promise<{ added: number; collectionId: string }> {
  let totalAdded = 0;
  let collectionId = "";
  for (let i = 0; i < 20; i++) {
    const res = await post<SyncResponse>(`/api/v1/pinterest/links/${linkId}/sync`, {});
    totalAdded += Number(res.added || 0);
    collectionId = res.collection_id || collectionId;
    onProgress?.(totalAdded);
    if (!res.has_more) break;
  }
  return { added: totalAdded, collectionId };
}

function formatSyncTime(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString("ru-KZ", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function pinCountLabel(n: number): string {
  return i18n.language === "en" ? `${n} ${n === 1 ? "pin" : "pins"}` : `${n} ${pluralRu(n, "пин", "пина", "пинов")}`;
}

export function PinterestIntegrationPanel({
  returnTo,
  onOpenCollection,
  compact = false,
}: {
  returnTo: string;
  onOpenCollection?: (collectionId: string) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const qc = useQueryClient();
  const { isPending: isUnlinkPending, scheduleDelete } = useUndoDelete();

  const [publicUrl, setPublicUrl] = useState("");
  const [publicBusy, setPublicBusy] = useState(false);
  const [publicError, setPublicError] = useState("");
  const [showOAuthSetup, setShowOAuthSetup] = useState(false);

  const [authBusy, setAuthBusy] = useState(false);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [linkingBoardId, setLinkingBoardId] = useState<string | null>(null);
  const [syncingLinkId, setSyncingLinkId] = useState<string | null>(null);
  const [syncProgressCount, setSyncProgressCount] = useState(0);
  const [boardQuery, setBoardQuery] = useState("");
  const [linkedQuery, setLinkedQuery] = useState("");
  const [syncAllBusy, setSyncAllBusy] = useState(false);

  const statusQ = useQuery({
    queryKey: ["pinterest-status"],
    queryFn: () => get<PinterestStatusResponse>("/api/v1/pinterest/status"),
    refetchInterval: (q) =>
      q.state.data?.links?.some((lk) => lk.sync_in_progress) ? 3000 : false,
  });

  const boardsQ = useQuery({
    queryKey: ["pinterest-boards"],
    queryFn: () => get<PinterestBoardItem[]>("/api/v1/pinterest/boards"),
    enabled: Boolean(statusQ.data?.connected),
    retry: false,
  });

  const status = statusQ.data;
  const visibleLinks = useMemo(
    () => (status?.links || []).filter((lk) => !isUnlinkPending(`pin-link:${lk.id}`)),
    [status?.links, isUnlinkPending],
  );
  const filteredVisibleLinks = useMemo(() => {
    const q = linkedQuery.trim().toLocaleLowerCase();
    if (!q) return visibleLinks;
    return visibleLinks.filter((lk) =>
      `${lk.board_name} ${lk.collection_name}`.toLocaleLowerCase().includes(q),
    );
  }, [visibleLinks, linkedQuery]);
  const prevSyncSignatureRef = useRef<string>("");
  useEffect(() => {
    const sig = visibleLinks
      .map((lk) => `${lk.id}:${lk.sync_in_progress ? 1 : 0}:${lk.last_synced_at || ""}:${lk.last_sync_count}`)
      .join("|");
    if (prevSyncSignatureRef.current && prevSyncSignatureRef.current !== sig) {
      void qc.invalidateQueries({ queryKey: ["collections"] });
      void qc.invalidateQueries({ queryKey: ["collections-feed"] });
      for (const lk of visibleLinks) {
        if (!lk.sync_in_progress && lk.last_synced_at) {
          void qc.invalidateQueries({ queryKey: ["collection", lk.collection_id] });
        }
      }
    }
    prevSyncSignatureRef.current = sig;
  }, [visibleLinks, qc]);
  const linkedBoardIds = useMemo(
    () => new Set(visibleLinks.map((lk) => lk.board_id)),
    [visibleLinks],
  );
  const anySyncInProgress = useMemo(
    () => visibleLinks.some((lk) => lk.sync_in_progress),
    [visibleLinks],
  );

  const unlinkedBoards = useMemo(() => {
    const all = (boardsQ.data || []).filter((b) => !linkedBoardIds.has(b.id));
    const q = boardQuery.trim().toLocaleLowerCase();
    if (!q) return all;
    return all.filter((b) => b.name.toLocaleLowerCase().includes(q));
  }, [boardsQ.data, linkedBoardIds, boardQuery]);

  const connectPublicBoard = async () => {
    const urls = extractPinterestUrls(publicUrl);
    if (!urls.length) {
      setPublicError(t("Вставьте ссылку на публичную доску Pinterest"));
      return;
    }
    setPublicError("");
    setPublicBusy(true);
    const createdList: PinterestLinkItem[] = [];
    const failedLines: string[] = [];
    let lastErrorMessage = "";
    try {
      for (const url of urls) {
        try {
          const created = await post<PinterestLinkItem>("/api/v1/pinterest/public-links", {
            url,
            auto_sync: true,
          });
          createdList.push(created);
        } catch (e) {
          failedLines.push(url);
          lastErrorMessage =
            e instanceof Error && e.message
              ? e.message
              : t("Не удалось подключить доску — проверьте, что она публичная и ссылка верная.");
        }
      }
      if (createdList.length > 0) {
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["pinterest-status"] }),
          qc.invalidateQueries({ queryKey: ["collections"] }),
          qc.invalidateQueries({ queryKey: ["collections-feed"] }),
        ]);
        toast(
          createdList.length === 1
            ? t("Доска «{{name}}» добавлена — пины загружаются в фоне", {
                name: createdList[0].board_name,
              })
            : t("Добавлено досок: {{count}} — пины загружаются в фоне", {
                count: createdList.length,
              }),
        );
      }
      setPublicUrl(failedLines.join("\n"));
      if (failedLines.length > 0) {
        setPublicError(
          failedLines.length === 1
            ? lastErrorMessage
            : t("Не удалось подключить {{count}} из {{total}}. Проверьте оставшиеся ссылки.", {
                count: failedLines.length,
                total: urls.length,
              }),
        );
      }
    } finally {
      setPublicBusy(false);
    }
  };

  const startOAuth = async () => {
    setAuthBusy(true);
    try {
      const res = await post<{ authorize_url: string }>("/api/v1/pinterest/oauth/start", {
        return_to: returnTo,
      });
      window.location.assign(res.authorize_url);
    } catch (e) {
      toastError(e, t("Не удалось начать подключение Pinterest"));
      setAuthBusy(false);
    }
  };

  const disconnect = async () => {
    setDisconnectBusy(true);
    try {
      await post("/api/v1/pinterest/disconnect", {});
      qc.removeQueries({ queryKey: ["pinterest-boards"] });
      await qc.invalidateQueries({ queryKey: ["pinterest-status"] });
      toast(t("Аккаунт Pinterest отключён. Ваши идеи и фото сохранены."));
    } catch (e) {
      toastError(e, t("Не удалось отключить Pinterest"));
    } finally {
      setDisconnectBusy(false);
    }
  };

  const copyRedirectUri = async (uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      toast(t("Redirect URI скопирован"));
    } catch {
      toast(t("Не удалось скопировать адрес"), "error");
    }
  };

  const runSync = async (linkId: string) => {
    setSyncingLinkId(linkId);
    setSyncProgressCount(0);
    try {
      const queuedRes = await post<SyncResponse>(`/api/v1/pinterest/links/${linkId}/sync`, {
        background: true,
      });
      if (queuedRes.queued) {
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["pinterest-status"] }),
          qc.invalidateQueries({ queryKey: ["collections"] }),
          ...(queuedRes.collection_id
            ? [qc.invalidateQueries({ queryKey: ["collection", queuedRes.collection_id] })]
            : []),
        ]);
        toast(t("Синхронизация запущена в фоне"));
        return;
      }
      const res = await syncPinterestLinkLoop(linkId, (n) => setSyncProgressCount(n));
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["pinterest-status"] }),
        qc.invalidateQueries({ queryKey: ["pinterest-boards"] }),
        qc.invalidateQueries({ queryKey: ["collections"] }),
        ...(res.collectionId ? [qc.invalidateQueries({ queryKey: ["collection", res.collectionId] })] : []),
      ]);
      toast(
        res.added > 0
          ? t("Загружено новых: {{count}}", { count: pinCountLabel(res.added) })
          : t("Новых пинов на доске нет"),
      );
    } catch (e) {
      toastError(e, t("Не удалось синхронизировать доску"));
      await qc.invalidateQueries({ queryKey: ["pinterest-status"] });
    } finally {
      setSyncingLinkId(null);
      setSyncProgressCount(0);
    }
  };

  const runSyncAll = async () => {
    setSyncAllBusy(true);
    try {
      await post<{ queued?: number }>("/api/v1/pinterest/sync-all", {
        force: true,
        background: true,
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["pinterest-status"] }),
        qc.invalidateQueries({ queryKey: ["collections"] }),
        qc.invalidateQueries({ queryKey: ["collections-feed"] }),
      ]);
      toast(t("Фоновая синхронизация запущена для всех досок"));
    } catch (e) {
      toastError(e, t("Не удалось запустить синхронизацию"));
    } finally {
      setSyncAllBusy(false);
    }
  };

  const linkBoard = async (board: PinterestBoardItem) => {
    setLinkingBoardId(board.id);
    try {
      const created = await post<PinterestLinkItem>("/api/v1/pinterest/links", {
        board_id: board.id,
        board_name: board.name,
        board_privacy: board.privacy,
        board_url: board.board_url,
        auto_sync: true,
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["pinterest-status"] }),
        qc.invalidateQueries({ queryKey: ["pinterest-boards"] }),
        qc.invalidateQueries({ queryKey: ["collections"] }),
        qc.invalidateQueries({ queryKey: ["collections-feed"] }),
        qc.invalidateQueries({ queryKey: ["collection", created.collection_id] }),
      ]);
      toast(t("Доска «{{name}}» добавлена — пины загружаются в фоне", { name: board.name }));
    } catch (e) {
      toastError(e, t("Не удалось подключить доску"));
    } finally {
      setLinkingBoardId(null);
    }
  };

  const toggleAutoSync = async (link: PinterestLinkItem, nextVal: boolean) => {
    try {
      await patch(`/api/v1/pinterest/links/${link.id}`, { auto_sync: nextVal });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["pinterest-status"] }),
        qc.invalidateQueries({ queryKey: ["pinterest-boards"] }),
        qc.invalidateQueries({ queryKey: ["collections"] }),
        qc.invalidateQueries({ queryKey: ["collection", link.collection_id] }),
      ]);
    } catch (e) {
      toastError(e, t("Не удалось обновить настройку"));
    }
  };

  const unlinkBoard = (link: PinterestLinkItem) => {
    scheduleDelete({
      key: `pin-link:${link.id}`,
      message: t("Доска «{{name}}» отвязана. Идея сохранена.", { name: link.board_name }),
      commit: async () => {
        await del(`/api/v1/pinterest/links/${link.id}`);
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["pinterest-status"] }),
          qc.invalidateQueries({ queryKey: ["pinterest-boards"] }),
          qc.invalidateQueries({ queryKey: ["collections"] }),
          qc.invalidateQueries({ queryKey: ["collections-feed"] }),
          qc.invalidateQueries({ queryKey: ["collection", link.collection_id] }),
        ]);
      },
    });
  };

  if (statusQ.isPending) {
    return (
      <Stack spacing={1.5}>
        <Skeleton height={28} width="55%" />
        <Skeleton variant="rectangular" height={64} sx={{ borderRadius: "12px" }} />
      </Stack>
    );
  }

  if (statusQ.isError || !status) {
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={() => void statusQ.refetch()}>
            {t("common.retry")}
          </Button>
        }
      >
        {t("Не удалось проверить статус интеграции с Pinterest")}
      </Alert>
    );
  }

  const allBoardsCount = (boardsQ.data || []).length;

  return (
    <Stack spacing={2.5}>
      {/* Основной сценарий без настроек: публичная доска по ссылке */}
      <Stack spacing={1.5}>
        <TextField
          label={t("Ссылки на публичные доски Pinterest")}
          placeholder={t("https://pin.it/… (можно несколько, каждую с новой строки)")}
          value={publicUrl}
          multiline
          minRows={1}
          maxRows={4}
          onChange={(e) => {
            setPublicUrl(e.target.value);
            if (publicError) setPublicError("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !publicUrl.includes("\n") && !publicBusy && publicUrl.trim()) {
              e.preventDefault();
              void connectPublicBoard();
            }
          }}
          error={Boolean(publicError)}
          helperText={
            publicError ||
            t("Вставьте одну или несколько ссылок (каждую с новой строки) — доски сразу появятся в «Идеях», а пины загрузятся в фоне.")
          }
          size="small"
          fullWidth
        />
        {publicBusy && (
          <Stack spacing={0.5}>
            <LinearProgress sx={{ height: 6, borderRadius: 99 }} />
            <Typography variant="caption" color="text.secondary">
              {t("Проверяем доски и ставим в очередь…")}
            </Typography>
          </Stack>
        )}
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <Button
            variant="contained"
            disabled={publicBusy || !publicUrl.trim()}
            startIcon={publicBusy ? <CircularProgress size={16} color="inherit" /> : undefined}
            onClick={() => void connectPublicBoard()}
          >
            {publicBusy ? t("Подключаем…") : t("Подключить")}
          </Button>
        </Stack>
      </Stack>

      {/* Общий список подключённых досок (и по ссылке, и через OAuth) */}
      {visibleLinks.length > 0 && (
        <Stack spacing={1.25}>
          <Divider />
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {`${t("Подключённые доски")} (${visibleLinks.length})`}
            </Typography>
            {visibleLinks.length >= 2 && (
              <Button
                size="small"
                variant="text"
                disabled={syncAllBusy || anySyncInProgress}
                startIcon={syncAllBusy ? <CircularProgress size={14} color="inherit" /> : <SyncIcon fontSize="small" />}
                onClick={() => void runSyncAll()}
                sx={{ whiteSpace: "nowrap" }}
              >
                {t("Обновить все")}
              </Button>
            )}
          </Stack>
          {visibleLinks.length > 5 && (
            <TextField
              size="small"
              data-draft="off"
              placeholder={t("Поиск среди подключённых досок…")}
              value={linkedQuery}
              onChange={(e) => setLinkedQuery(e.target.value)}
              fullWidth
              slotProps={{
                htmlInput: { "aria-label": t("Поиск среди подключённых досок…") },
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" color="action" />
                    </InputAdornment>
                  ),
                },
              }}
            />
          )}
          {filteredVisibleLinks.map((lk) => {
            const isSyncing = syncingLinkId === lk.id || Boolean(lk.sync_in_progress);
            const syncTime = formatSyncTime(lk.last_synced_at);
            const isPublicLink = lk.source === "public_url" || lk.board_id.startsWith("public:");
            return (
              <Box
                key={lk.id}
                sx={{
                  p: 1.5,
                  borderRadius: "12px",
                  bgcolor: theme.md3.surfaceContainerLow,
                }}
              >
                <Stack spacing={1}>
                  <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap>
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                        {lk.board_name}
                      </Typography>
                      {lk.board_privacy === "SECRET" ? (
                        <Chip
                          size="small"
                          icon={<LockOutlinedIcon sx={{ fontSize: "14px !important" }} />}
                          label={t("Секретная")}
                          sx={{ height: 22, fontSize: "0.7rem", bgcolor: theme.md3.surfaceContainerHigh }}
                        />
                      ) : isPublicLink ? (
                        <Chip
                          size="small"
                          label={t("По ссылке")}
                          sx={{ height: 22, fontSize: "0.7rem", bgcolor: theme.md3.surfaceContainerHigh }}
                        />
                      ) : null}
                    </Stack>
                    <FormControlLabel
                      control={
                        <Switch
                          size="small"
                          checked={lk.auto_sync}
                          onChange={(e) => void toggleAutoSync(lk, e.target.checked)}
                        />
                      }
                      label={
                        <Typography variant="caption" color="text.secondary">
                          {t("Автосинхронизация")}
                        </Typography>
                      }
                      sx={{ m: 0 }}
                    />
                  </Stack>

                  <Typography variant="caption" color="text.secondary">
                    {lk.sync_in_progress
                      ? t("Синхронизируется в фоне…")
                      : lk.last_synced_at
                        ? t("Обновлено {{date}}, добавлено: {{count}}", {
                            date: syncTime,
                            count: pinCountLabel(lk.last_sync_count),
                          })
                        : t("Ожидает первой синхронизации")}
                  </Typography>

                  {lk.last_error && (
                    <Typography variant="caption" color="error">
                      {lk.last_error}
                    </Typography>
                  )}

                  {isSyncing && !publicBusy && (
                    <Stack spacing={0.5}>
                      <LinearProgress sx={{ height: 6, borderRadius: 99 }} />
                      <Typography variant="caption" color="text.secondary">
                        {syncProgressCount > 0 && syncingLinkId === lk.id
                          ? t("Загружено: {{count}}…", { count: pinCountLabel(syncProgressCount) })
                          : t("Синхронизируется в фоне…")}
                      </Typography>
                    </Stack>
                  )}

                  <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                    {onOpenCollection && (
                      <Button
                        size="small"
                        variant="text"
                        startIcon={<OpenInNewIcon fontSize="small" />}
                        onClick={() => onOpenCollection(lk.collection_id)}
                      >
                        {t("Открыть")}
                      </Button>
                    )}
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={isSyncing || Boolean(linkingBoardId) || publicBusy}
                      startIcon={isSyncing ? <CircularProgress size={14} color="inherit" /> : <SyncIcon fontSize="small" />}
                      onClick={() => void runSync(lk.id)}
                    >
                      {t("Синхронизировать")}
                    </Button>
                    <Button
                      size="small"
                      variant="text"
                      color="inherit"
                      disabled={isSyncing}
                      startIcon={<LinkOffOutlinedIcon fontSize="small" />}
                      onClick={() => unlinkBoard(lk)}
                    >
                      {t("Отвязать")}
                    </Button>
                  </Stack>
                </Stack>
              </Box>
            );
          })}
          {filteredVisibleLinks.length === 0 && linkedQuery.trim() && (
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 1.5 }}>
              {t("Ничего не найдено")}
            </Typography>
          )}
        </Stack>
      )}

      {/* Дополнительный сценарий для секретных досок: официальный OAuth */}
      <Divider />
      {status.connected ? (
        <Stack spacing={2}>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            justifyContent="space-between"
            alignItems={{ xs: "stretch", sm: "center" }}
            spacing={1.25}
          >
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Chip
                size="small"
                icon={<CheckCircleOutlineIcon />}
                label={t("Подключено")}
                color="success"
                variant="outlined"
              />
              {status.username && (
                <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                  @{status.username}
                </Typography>
              )}
            </Stack>
            <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
              <Button
                size="small"
                variant="outlined"
                startIcon={<RefreshIcon fontSize="small" />}
                disabled={boardsQ.isFetching}
                onClick={() => void boardsQ.refetch()}
                sx={{ whiteSpace: "nowrap" }}
              >
                {t("Обновить список")}
              </Button>
              <Button
                size="small"
                variant="text"
                color="inherit"
                disabled={disconnectBusy}
                onClick={() => void disconnect()}
                sx={{ whiteSpace: "nowrap" }}
              >
                {t("Отключить")}
              </Button>
            </Stack>
          </Stack>

          {status.last_error && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" disabled={authBusy} onClick={() => void startOAuth()}>
                  {t("Войти заново")}
                </Button>
              }
            >
              {status.last_error}
            </Alert>
          )}

          <Stack spacing={1.25}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {t("Выберите доску для «Идей»")}
            </Typography>

            {boardsQ.isPending ? (
              <Stack spacing={1}>
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} variant="rectangular" height={58} sx={{ borderRadius: "12px" }} />
                ))}
              </Stack>
            ) : boardsQ.isError ? (
              <Alert
                severity="error"
                action={
                  <Button color="inherit" size="small" disabled={authBusy} onClick={() => void startOAuth()}>
                    {t("Войти заново")}
                  </Button>
                }
              >
                {boardsQ.error instanceof Error && boardsQ.error.message
                  ? boardsQ.error.message
                  : t("Не удалось загрузить доски Pinterest")}
              </Alert>
            ) : unlinkedBoards.length === 0 && !boardQuery.trim() ? (
              <Typography variant="body2" color="text.secondary">
                {allBoardsCount === 0
                  ? t("В этом аккаунте Pinterest пока нет досок.")
                  : t("Все доступные доски уже подключены к разделу «Идеи».")}
              </Typography>
            ) : (
              <>
                {allBoardsCount > 6 && (
                  <TextField
                    size="small"
                    placeholder={t("Поиск доски…")}
                    value={boardQuery}
                    onChange={(e) => setBoardQuery(e.target.value)}
                    fullWidth
                    slotProps={{
                      htmlInput: { "aria-label": t("Поиск доски…") },
                      input: {
                        startAdornment: (
                          <InputAdornment position="start">
                            <SearchIcon fontSize="small" color="action" />
                          </InputAdornment>
                        ),
                      },
                    }}
                  />
                )}
                <Stack spacing={1} sx={{ maxHeight: compact ? "46dvh" : undefined, overflowY: compact ? "auto" : undefined, pr: compact ? 0.25 : 0 }}>
                  {unlinkedBoards.map((board) => {
                    const isLinking = linkingBoardId === board.id;
                    return (
                      <Box
                        key={board.id}
                        sx={{
                          p: 1.25,
                          borderRadius: "12px",
                          bgcolor: theme.md3.surfaceContainerLow,
                        }}
                      >
                        <Stack direction="row" spacing={1.25} alignItems="center" justifyContent="space-between">
                          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
                            {board.cover_url ? (
                              <Box
                                component="img"
                                src={board.cover_url}
                                alt={board.name}
                                referrerPolicy="no-referrer"
                                sx={{
                                  width: 48,
                                  height: 48,
                                  borderRadius: "10px",
                                  objectFit: "cover",
                                  flexShrink: 0,
                                  bgcolor: theme.md3.surfaceContainer,
                                }}
                              />
                            ) : (
                              <Box
                                sx={{
                                  width: 48,
                                  height: 48,
                                  borderRadius: "10px",
                                  flexShrink: 0,
                                  bgcolor: theme.md3.surfaceContainer,
                                }}
                              />
                            )}
                            <Box sx={{ minWidth: 0 }}>
                              <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                                <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                                  {board.name}
                                </Typography>
                                {board.privacy === "SECRET" && (
                                  <Chip
                                    size="small"
                                    icon={<LockOutlinedIcon sx={{ fontSize: "13px !important" }} />}
                                    label={t("Секретная")}
                                    sx={{ height: 20, fontSize: "0.6875rem", bgcolor: theme.md3.surfaceContainerHigh }}
                                  />
                                )}
                              </Stack>
                              <Typography variant="caption" color="text.secondary">
                                {pinCountLabel(board.pin_count)}
                              </Typography>
                            </Box>
                          </Stack>
                          <Button
                            size="small"
                            variant="contained"
                            disabled={Boolean(linkingBoardId) || Boolean(syncingLinkId) || publicBusy}
                            startIcon={isLinking ? <CircularProgress size={14} color="inherit" /> : undefined}
                            onClick={() => void linkBoard(board)}
                            sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
                          >
                            {isLinking ? t("Загрузка…") : t("В идеи")}
                          </Button>
                        </Stack>
                      </Box>
                    );
                  })}
                  {unlinkedBoards.length === 0 && boardQuery.trim() && (
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 2 }}>
                      {t("Ничего не найдено")}
                    </Typography>
                  )}
                </Stack>
              </>
            )}
          </Stack>
        </Stack>
      ) : status.configured ? (
        <Stack spacing={1.5}>
          <Typography variant="body2" color="text.secondary">
            {t("Для секретных досок (требуется бесплатный бизнес-аккаунт Pinterest) войдите через официальный вход Pinterest.")}
          </Typography>
          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button
              variant="outlined"
              disabled={authBusy}
              startIcon={authBusy ? <CircularProgress size={16} color="inherit" /> : undefined}
              onClick={() => void startOAuth()}
            >
              {authBusy ? t("Переход в Pinterest…") : t("Войти через Pinterest")}
            </Button>
          </Stack>
        </Stack>
      ) : (
        <Stack spacing={1}>
          <Box sx={{ display: "flex", justifyContent: "flex-start" }}>
            <Button
              size="small"
              variant="text"
              color="inherit"
              endIcon={
                <ExpandMoreIcon
                  sx={{
                    fontSize: 18,
                    transform: showOAuthSetup ? "rotate(180deg)" : "none",
                    transition: "transform var(--sw-fast) var(--sw-ease)",
                  }}
                />
              }
              onClick={() => setShowOAuthSetup((v) => !v)}
              sx={{ px: 0.5, ml: -0.5, color: "text.secondary" }}
            >
              {t("Нужны секретные доски? Настроить вход через Pinterest")}
            </Button>
          </Box>
          <Collapse in={showOAuthSetup}>
            <Stack spacing={1.5} sx={{ pt: 1 }}>
              <Stack spacing={0.75} component="ol" sx={{ m: 0, pl: 2.5, color: "text.primary" }}>
                <Typography component="li" variant="body2">
                  {t("Создайте приложение на developers.pinterest.com и получите App ID и App secret.")}
                </Typography>
                <Typography component="li" variant="body2">
                  {t("Добавьте адрес возврата (Redirect URI) ниже в настройках приложения Pinterest.")}
                </Typography>
                <Typography component="li" variant="body2">
                  {t("Задайте переменные PINTEREST_CLIENT_ID и PINTEREST_CLIENT_SECRET в переменных окружения Dokploy (или backend .env).")}
                </Typography>
              </Stack>
              <TextField
                label={t("Redirect URI")}
                value={status.redirect_uri}
                size="small"
                fullWidth
                slotProps={{ input: { readOnly: true } }}
              />
              <Stack direction="row" spacing={1} justifyContent="flex-end">
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<ContentCopyIcon fontSize="small" />}
                  onClick={() => void copyRedirectUri(status.redirect_uri)}
                >
                  {t("Скопировать Redirect URI")}
                </Button>
              </Stack>
            </Stack>
          </Collapse>
        </Stack>
      )}
    </Stack>
  );
}
