import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import { useTranslation } from "../../lib/i18n";

import { ResponsiveSheet } from "../../components/ResponsiveSheet";
import { PinterestIntegrationPanel } from "./PinterestIntegrationPanel";

export function PinterestBoardsSheet({
  open,
  onClose,
  onOpenCollection,
}: {
  open: boolean;
  onClose: () => void;
  onOpenCollection?: (collectionId: string) => void;
}) {
  const { t } = useTranslation();

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title={t("Доски Pinterest")}
      maxWidth="sm"
      footer={
        <Stack direction="row" justifyContent="flex-end" sx={{ width: "100%" }}>
          <Button variant="text" onClick={onClose}>
            {t("Закрыть")}
          </Button>
        </Stack>
      }
    >
      <PinterestIntegrationPanel
        returnTo="/collections"
        compact
        onOpenCollection={
          onOpenCollection
            ? (cid) => {
                onClose();
                onOpenCollection(cid);
              }
            : undefined
        }
      />
    </ResponsiveSheet>
  );
}
